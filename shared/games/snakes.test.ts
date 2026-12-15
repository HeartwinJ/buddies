import { describe, it, expect, vi, afterEach } from 'vitest';
import { turnClockOf, withTurnTimer } from './turntimer.ts';
import {
  AUTO_ROLL_MS,
  CLASSIC,
  HISTORY,
  boardProblem,
  cellOf,
  computeMove,
  jumpAt,
  randomBoard,
  rowOf,
  seededRandom,
  snakes,
  type Board,
  type SnakesState,
} from './snakes.ts';
import { isError, type ActionReturn } from './types.ts';

const P = ['alice', 'bob', 'carol'];
/** A random() that makes rollDie return `n`. */
const die = (n: number) => () => (n - 1) / 6 + 0.01;
/** Deterministic Park–Miller PRNG. */
const lcg = (seed = 7) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const fresh = (options: Record<string, string | number> = {}, players = P) =>
  snakes.setup({ players, options, random: lcg(11) });
const roll = (s: SnakesState, who: string, n: number) => snakes.action(s, who, { type: 'roll' }, die(n));
const EMPTY: Board = { ladders: [], snakes: [] };
const errOf = <S>(r: ActionReturn<S>) => (isError(r) ? r.error : null);

afterEach(() => {
  vi.useRealTimers();
});

describe('board geometry (boustrophedon)', () => {
  it('row 1 runs left → right', () => {
    expect(cellOf(1)).toEqual({ row: 0, col: 0 });
    expect(cellOf(10)).toEqual({ row: 0, col: 9 });
  });
  it('row 2 runs right → left', () => {
    expect(cellOf(11)).toEqual({ row: 1, col: 9 });
    expect(cellOf(20)).toEqual({ row: 1, col: 0 });
  });
  it('100 is top-left', () => {
    expect(cellOf(21)).toEqual({ row: 2, col: 0 });
    expect(cellOf(100)).toEqual({ row: 9, col: 0 });
  });
  it('every square has its own cell', () => {
    const seen = new Set<string>();
    for (let n = 1; n <= 100; n++) seen.add(JSON.stringify(cellOf(n)));
    expect(seen.size).toBe(100);
  });
  it('consecutive squares are always neighbours', () => {
    for (let n = 1; n < 100; n++) {
      const a = cellOf(n),
        b = cellOf(n + 1);
      expect(Math.abs(a.row - b.row) + Math.abs(a.col - b.col)).toBe(1);
    }
  });
  it('rowOf matches cellOf', () => {
    expect(rowOf(1)).toBe(0);
    expect(rowOf(10)).toBe(0);
    expect(rowOf(11)).toBe(1);
    expect(rowOf(100)).toBe(9);
  });
  it('jumpAt finds ladders, snakes, or null', () => {
    expect(jumpAt(CLASSIC, 4)).toEqual({ from: 4, to: 14 });
    expect(jumpAt(CLASSIC, 16)).toEqual({ from: 16, to: 6 });
    expect(jumpAt(CLASSIC, 2)).toBeNull();
  });
});

describe('classic board', () => {
  it('classic board is valid', () => {
    expect(boardProblem(CLASSIC)).toBeNull();
  });
  it('classic board: 9 ladders, 10 snakes', () => {
    expect(CLASSIC.ladders).toHaveLength(9);
    expect(CLASSIC.snakes).toHaveLength(10);
  });
});

describe('setup and options', () => {
  it('everyone starts off the board, seat 0 first', () => {
    const s = fresh();
    expect(s.pos).toEqual([0, 0, 0]);
    expect(s.turn).toBe(0);
    expect(s.winner).toBeNull();
  });
  it('defaults: any finish, six again, classic board', () => {
    const s = fresh();
    expect(s.finish).toBe('any');
    expect(s.sixAgain).toBe(true);
    expect(s.seed).toBeNull();
    expect(s.board).toEqual(CLASSIC);
  });
  it('board is a copy, not the shared CLASSIC object', () => {
    const s = fresh();
    expect(s.board.ladders).not.toBe(CLASSIC.ladders);
    expect(s.board.ladders[0]).not.toBe(CLASSIC.ladders[0]);
  });
  it('finish options', () => {
    expect(fresh({ finish: 'exact' }).finish).toBe('exact');
    expect(fresh({ finish: 'bounce' }).finish).toBe('bounce');
  });
  it('bad finish option falls back to any', () => {
    expect(fresh({ finish: 'nope' }).finish).toBe('any');
  });
  it('six bonus can be turned off', () => {
    expect(fresh({ six: 'no' }).sixAgain).toBe(false);
  });
  it('random board uses the given seed (case-insensitive)', () => {
    const r = fresh({ board: 'random', seed: 'Hello42' });
    expect(r.seed).toBe('hello42');
    expect(r.board).toEqual(randomBoard('hello42'));
  });
  it('blank seed → generated seed, reproducible', () => {
    const g = fresh({ board: 'random', seed: '' });
    expect(g.seed).toMatch(/^[a-z0-9]{5}$/);
    expect(g.board).toEqual(randomBoard(g.seed!));
  });
  it('missing (non-string) seed → generated seed', () => {
    const g = fresh({ board: 'random', seed: 42 });
    expect(g.seed).toMatch(/^[a-z0-9]{5}$/);
  });
  it('invalid seed is replaced', () => {
    expect(fresh({ board: 'random', seed: 'bad seed!' }).seed).not.toBe('bad seed!');
  });
  it('seed ignored on the classic board', () => {
    expect(fresh({ seed: 'abc' }).seed).toBeNull();
  });
  it('view omits server-only fields', () => {
    const v = snakes.view(fresh(), 'alice');
    expect(v).not.toHaveProperty('turnAt');
    expect(snakes.view(fresh(), null)).not.toHaveProperty('turnAt');
  });
  it('at most 6 seats', () => {
    expect(fresh({}, ['a', 'b', 'c', 'd', 'e', 'f', 'g']).seats).toHaveLength(6);
  });
  it('meta player limits', () => {
    expect(snakes.meta.minPlayers).toBe(2);
    expect(snakes.meta.maxPlayers).toBe(6);
  });
});

describe('validation', () => {
  const s = fresh();
  it('out-of-turn roll rejected', () => {
    expect(errOf(roll(s, 'bob', 3))).toBe('Not your turn');
  });
  it('non-player rejected', () => {
    expect(errOf(roll(s, 'mallory', 3))).toBe('You are not playing');
  });
  it('bad action rejected', () => {
    expect(errOf(snakes.action(s, 'alice', { type: 'move' } as any, die(3)))).toBe('Unknown action');
    expect(errOf(snakes.action(s, 'alice', null as any, die(3)))).toBe('Unknown action');
  });
  it('rejected actions change nothing', () => {
    expect(s.moveNo).toBe(0);
  });
});

describe('movement, ladders and snakes on the classic board', () => {
  const s = fresh();
  it('roll 3 from start → square 3, turn passes', () => {
    expect(isError(roll(s, 'alice', 3))).toBe(false);
    expect(s.pos[0]).toBe(3);
    expect(s.turn).toBe(1);
  });
  it('move records step path', () => {
    const m = s.moves.at(-1)!;
    expect(m.path).toEqual([1, 2, 3]);
    expect(m.from).toBe(0);
    expect(m.roll).toBe(3);
    expect(m.jump).toBeNull();
    expect(m.no).toBe(1);
  });
  it('ladder 4 → 14 climbed', () => {
    expect(isError(roll(s, 'bob', 4))).toBe(false);
    expect(s.pos[1]).toBe(14);
    expect(s.moves.at(-1)!.jump).toEqual({ from: 4, to: 14 });
  });
  it('ladder on square 1 → 38', () => {
    expect(isError(roll(s, 'carol', 1))).toBe(false);
    expect(s.pos[2]).toBe(38);
  });
  it('snake 16 → 6', () => {
    s.pos[0] = 13;
    expect(isError(roll(s, 'alice', 3))).toBe(false);
    expect(s.pos[0]).toBe(6);
    expect(s.moves.at(-1)!.jump).toEqual({ from: 16, to: 6 });
  });
  it('path ends on the snake head', () => {
    expect(s.moves.at(-1)!.path).toEqual([14, 15, 16]);
  });
  it('rolls counted per player', () => {
    expect(s.rolls[0]).toBe(2);
    expect(s.rolls[1]).toBe(1);
  });
  it('the turn wraps around back to seat 0', () => {
    expect(s.turn).toBe(1);
    roll(s, 'bob', 2);
    roll(s, 'carol', 2);
    expect(s.turn).toBe(0);
  });
  it('a random() of exactly 1 still rolls a six', () => {
    const t = fresh({ six: 'no' });
    snakes.action(t, 'alice', { type: 'roll' }, () => 0.99999999);
    expect(t.moves[0].roll).toBe(6);
  });
});

describe('sixes', () => {
  it('six → roll again', () => {
    const s = fresh();
    expect(isError(roll(s, 'alice', 6))).toBe(false);
    expect(s.turn).toBe(0);
    expect(s.moves.at(-1)!.again).toBe(true);
    // then the turn passes
    expect(isError(roll(s, 'alice', 2))).toBe(false);
    expect(s.turn).toBe(1);
  });
  it('no bonus when the option is off', () => {
    const t = fresh({ six: 'no' });
    expect(isError(roll(t, 'alice', 6))).toBe(false);
    expect(t.turn).toBe(1);
    expect(t.moves.at(-1)!.again).toBe(false);
  });
});

describe('finishing rules (pure)', () => {
  it('any: overshoot still reaches 100', () => {
    const a = computeMove(EMPTY, 'any', 97, 5);
    expect(a.to).toBe(100);
    expect(a.path).toEqual([98, 99, 100]);
    expect(a.blocked).toBe(false);
  });
  it('exact: overshoot stays put', () => {
    const e = computeMove(EMPTY, 'exact', 97, 5);
    expect(e.to).toBe(97);
    expect(e.blocked).toBe(true);
    expect(e.path).toHaveLength(0);
  });
  it('exact: exact roll wins', () => {
    expect(computeMove(EMPTY, 'exact', 97, 3).to).toBe(100);
  });
  it('bounce: 97 + 5 → 100 then back to 98', () => {
    const b = computeMove(EMPTY, 'bounce', 97, 5);
    expect(b.to).toBe(98);
    expect(b.bounced).toBe(true);
    expect(b.path).toEqual([98, 99, 100, 99, 98]);
  });
  it('bounce: landing on a snake after bouncing still slides', () => {
    const bs = computeMove(CLASSIC, 'bounce', 97, 5);
    expect(bs.to).toBe(78);
    expect(bs.jump).toEqual({ from: 98, to: 78 });
  });
  it('exact: 98 + 2 wins', () => {
    expect(computeMove(CLASSIC, 'exact', 98, 2).to).toBe(100);
  });
  it('ladder 80 → 100 wins', () => {
    expect(computeMove(CLASSIC, 'any', 78, 2).to).toBe(100);
  });
});

describe('winning ends the game', () => {
  const s = fresh({ finish: 'exact' });
  it('exact: blocked roll passes the turn', () => {
    s.pos[0] = 97;
    expect(isError(roll(s, 'alice', 5))).toBe(false);
    expect(s.pos[0]).toBe(97);
    expect(s.moves.at(-1)!.blocked).toBe(true);
    expect(s.turn).toBe(1);
  });
  it('exact six onto 100 wins', () => {
    s.pos[1] = 94;
    expect(isError(roll(s, 'bob', 6))).toBe(false);
    expect(s.winner).toBe(1);
    expect(s.pos[1]).toBe(100);
  });
  it('no extra roll after winning', () => {
    expect(s.moves.at(-1)!.again).toBe(false);
    expect(s.moves.at(-1)!.won).toBe(true);
    expect(s.turn).toBe(1);
  });
  it('result names the winner', () => {
    const r = snakes.result(s)!;
    expect(r.winners).toEqual(['bob']);
    expect(r.summary).toBe('Reached 100 in 1 roll');
  });
  it('plural summary for several rolls', () => {
    const t = fresh({ six: 'no' });
    roll(t, 'alice', 2);
    roll(t, 'bob', 2);
    roll(t, 'carol', 2);
    t.pos[0] = 97;
    roll(t, 'alice', 3);
    expect(snakes.result(t)!.summary).toBe('Reached 100 in 2 rolls');
  });
  it('no rolls after the game is over', () => {
    expect(errOf(roll(s, 'carol', 3))).toBe('Game is over');
  });
  it('no result mid-game', () => {
    expect(snakes.result(fresh())).toBeNull();
  });
});

describe('history cap', () => {
  it('only the latest moves are kept', () => {
    const s = fresh({ six: 'no' });
    for (let i = 0; i < 40; i++) roll(s, P[s.turn], 1 + (i % 2));
    expect(s.moves).toHaveLength(HISTORY);
    expect(s.moves).toHaveLength(24);
    expect(s.moves.at(-1)!.no).toBe(s.moveNo);
  });
});

describe('auto-roll for disconnected players', () => {
  const s = fresh();
  let at = 0;
  it('no timer while everyone is here', () => {
    expect(snakes.nextTick!(s)).toBeNull();
  });
  it('timer set when the player to move is away', () => {
    snakes.playerDisconnected!(s, 'alice');
    at = snakes.nextTick!(s)!;
    expect(at).toBe(s.turnAt + AUTO_ROLL_MS);
  });
  it('no auto-roll before the deadline', () => {
    snakes.tick!(s, at - 1, die(2));
    expect(s.moveNo).toBe(0);
  });
  it('auto-roll at the deadline', () => {
    snakes.tick!(s, at, die(2));
    expect(s.moveNo).toBe(1);
    expect(s.pos[0]).toBe(2);
    expect(s.moves[0].auto).toBe(true);
    expect(s.turn).toBe(1);
    expect(s.turnAt).toBe(at);
  });
  it("no timer on a present player's turn", () => {
    expect(snakes.nextTick!(s)).toBeNull();
  });
  it("tick does nothing on a present player's turn", () => {
    snakes.tick!(s, at + 10 * AUTO_ROLL_MS, die(2));
    expect(s.moveNo).toBe(1);
  });
  it('reconnect clears away', () => {
    snakes.playerReconnected!(s, 'alice');
    expect(s.away).toHaveLength(0);
  });
  it('disconnect is idempotent and ignores non-players', () => {
    const t = fresh();
    snakes.playerDisconnected!(t, 'bob');
    snakes.playerDisconnected!(t, 'bob');
    snakes.playerDisconnected!(t, 'mallory');
    expect(t.away).toEqual(['bob']);
  });
  it('disconnecting on your turn pushes turnAt forward to now', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const t = fresh();
    expect(t.turnAt).toBe(1_000_000);
    vi.setSystemTime(1_005_000);
    snakes.playerDisconnected!(t, 'alice');
    expect(t.turnAt).toBe(1_005_000);
    expect(snakes.nextTick!(t)).toBe(1_005_000 + AUTO_ROLL_MS);
  });
  it("disconnecting off-turn leaves turnAt alone", () => {
    vi.useFakeTimers();
    vi.setSystemTime(2_000_000);
    const t = fresh();
    vi.setSystemTime(2_005_000);
    snakes.playerDisconnected!(t, 'bob');
    expect(t.turnAt).toBe(2_000_000);
  });
  it('no timer once the game is over', () => {
    const t = fresh();
    t.pos[0] = 97;
    roll(t, 'alice', 3);
    snakes.playerDisconnected!(t, 'alice');
    expect(snakes.nextTick!(t)).toBeNull();
  });
});

describe('random boards', () => {
  it('same seed → same board', () => {
    expect(randomBoard('abc')).toEqual(randomBoard('abc'));
  });
  it('different seed → different board', () => {
    expect(randomBoard('abc')).not.toEqual(randomBoard('abd'));
  });
  it('falls back to the classic board when no fair layout can be generated', () => {
    // With Math.imul pinned to 0 the PRNG returns 0 forever: every candidate is the same blocked
    // 1→11 ladder, so all 500 attempts come up short.
    // (A plain override rather than a spy: the generator calls it about a million times.)
    const imul = Math.imul;
    Math.imul = () => 0;
    try {
      expect(seededRandom('x')()).toBe(0);
      expect(randomBoard('stuck')).toBe(CLASSIC);
    } finally {
      Math.imul = imul;
    }
  });
  it('seededRandom is deterministic and in [0, 1)', () => {
    const a = seededRandom('x'),
      b = seededRandom('x');
    for (let i = 0; i < 50; i++) {
      const v = a();
      expect(v).toBe(b());
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
  it('2000 random boards are valid (no chains, nothing on 1/100, 8+ of each, each spans rows, no flat diagonals); generator never needs the classic fallback', () => {
    let bad = 0;
    let fallback = 0;
    for (let i = 0; i < 2000; i++) {
      const b = randomBoard('s' + i.toString(36));
      if (b === CLASSIC) fallback++;
      if (boardProblem(b)) bad++;
      for (const j of [...b.ladders, ...b.snakes]) if (j.from === 1 || j.to === 1 || j.from === 100 || j.to === 100) bad++;
      if (b.ladders.length < 8 || b.snakes.length < 8) bad++;
      for (const j of [...b.ladders, ...b.snakes]) if (Math.abs(cellOf(j.from).col - cellOf(j.to).col) > 4) bad++;
      for (const j of [...b.ladders, ...b.snakes]) if (Math.floor((j.from - 1) / 10) === Math.floor((j.to - 1) / 10)) bad++;
    }
    expect(bad).toBe(0);
    expect(fallback).toBe(0);
  });
  it('shared endpoint rejected', () => {
    expect(boardProblem({ ladders: [{ from: 5, to: 30 }], snakes: [{ from: 30, to: 2 }] })).toBe('square 30 used twice');
  });
  it('downward ladder rejected', () => {
    expect(boardProblem({ ladders: [{ from: 8, to: 5 }], snakes: [] })).toBe('ladder 8→5 goes down');
  });
  it('upward snake rejected', () => {
    expect(boardProblem({ ladders: [], snakes: [{ from: 5, to: 8 }] })).toBe('snake 5→8 goes up');
  });
  it('out-of-range squares rejected', () => {
    expect(boardProblem({ ladders: [{ from: 0, to: 8 }], snakes: [] })).toBe('square 0 out of range');
    expect(boardProblem({ ladders: [{ from: 5, to: 101 }], snakes: [] })).toBe('square 101 out of range');
    expect(boardProblem({ ladders: [{ from: 2.5, to: 8 }], snakes: [] })).toBe('square 2.5 out of range');
  });
  it('snake on 100 rejected', () => {
    expect(boardProblem({ ladders: [], snakes: [{ from: 100, to: 50 }] })).toBe('snake on 100');
  });
  it('wall of six snake heads rejected', () => {
    const wall = { ladders: [], snakes: [90, 91, 92, 93, 94, 95].map((h, k) => ({ from: h, to: 10 + k * 11 })) };
    expect(boardProblem(wall)).toBe('six snake heads in a row');
  });
});

describe('random playouts', () => {
  it('600 random games all finish and positions stay in range', () => {
    const rnd = lcg(7);
    for (let g = 0; g < 600; g++) {
      const finish = (['any', 'exact', 'bounce'] as const)[g % 3];
      const s = fresh({ finish, board: g % 2 ? 'random' : 'classic', seed: `g${g}` }, P.slice(0, 2 + (g % 2)));
      let guard = 0;
      let problems = 0;
      while (s.winner === null && guard++ < 5000) {
        const r = snakes.action(s, s.seats[s.turn], { type: 'roll' }, rnd);
        if (isError(r)) problems++;
        const m = s.moves.at(-1)!;
        if (s.pos.some((p) => p < 0 || p > 100)) problems++;
        if (m.roll < 1 || m.roll > 6) problems++;
        if (!m.blocked && m.path.length === 0) problems++;
      }
      expect(problems).toBe(0);
      expect(s.winner).not.toBeNull();
    }
  });
});

describe('turn timer (option)', () => {
  it('timer: out of time → rolled automatically, next player on the clock', () => {
    const T = withTurnTimer(snakes);
    const s = T.setup({ players: P, options: { turnTimer: 30 }, random: lcg(3) });
    const c = turnClockOf(s)!;
    // timer: first player is on the clock
    expect(c.player).toBe('alice');
    expect(c.deadline).not.toBeNull();
    expect(c.deadline).toBeDefined();
    const r = T.tick!(s, c.deadline!, die(3));
    expect(isError(r)).toBe(false);
    expect(s.moveNo).toBe(1);
    expect(s.moves[0].auto).toBe(true);
    expect(s.pos[0]).toBe(3);
    // timer: next player is on the clock
    expect(c.player).toBe('bob');
    expect(c.strikes.alice).toBe(1);
  });
  it('timer off by default; disconnected players are still auto-rolled', () => {
    const T = withTurnTimer(snakes);
    const off = T.setup({ players: P, options: {}, random: lcg(3) });
    expect(turnClockOf(off)).toBeFalsy();
    expect(T.nextTick!(off)).toBeNull();
    T.playerDisconnected!(off, 'alice');
    expect(T.nextTick!(off)).not.toBeNull();
  });
  it('waiting names the player to move and the move number; null after a win', () => {
    const s = fresh();
    expect(snakes.turnTimer!.waiting(s)).toEqual({ player: 'alice', key: '0' });
    roll(s, 'alice', 2);
    expect(snakes.turnTimer!.waiting(s)).toEqual({ player: 'bob', key: '1' });
    s.pos[1] = 97;
    roll(s, 'bob', 3);
    expect(snakes.turnTimer!.waiting(s)).toBeNull();
  });
  it('timeout rolls for the current player', () => {
    const s = fresh();
    const r = snakes.turnTimer!.timeout(s, 'alice', die(5));
    expect(isError(r)).toBe(false);
    expect(s.pos[0]).toBe(5);
    expect(s.moves[0].auto).toBe(true);
  });
});
