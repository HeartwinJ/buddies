import { describe, it, expect } from 'vitest';
import { turnClockOf, withTurnTimer } from './turntimer.ts';
import {
  BASE,
  HOME,
  capturesAt,
  colorsFor,
  isSafe,
  ludo,
  movableTokens,
  target,
  trackSquare,
  type LudoState,
} from './ludo.ts';
import { isError, type ActionReturn } from './types.ts';

const P = ['red', 'yellow'];
const P4 = ['a', 'b', 'c', 'd'];
/** Deterministic Park–Miller PRNG. */
const lcg = (seed = 7) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const fresh = (players = P, tokens: string | number = 4) => ludo.setup({ players, options: { tokens }, random: lcg(5) });
/** A random() that makes the die show `n`. */
const die = (n: number) => () => (n - 1) / 6 + 0.01;
const roll = (s: LudoState, who: string, n: number) => ludo.action(s, who, { type: 'roll' }, die(n));
const move = (s: LudoState, who: string, token: number) => ludo.action(s, who, { type: 'move', token }, lcg(9));
const errOf = <S>(r: ActionReturn<S>) => (isError(r) ? r.error : null);

describe('setup', () => {
  const s = fresh();
  it('2 players sit at opposite corners (red, yellow)', () => {
    expect(s.colors).toEqual([0, 2]);
  });
  it('3 and 4 player colours', () => {
    expect(fresh(['a', 'b', 'c']).colors).toEqual([0, 1, 2]);
    expect(fresh(P4).colors).toEqual([0, 1, 2, 3]);
    expect(colorsFor(4)).toEqual([0, 1, 2, 3]);
  });
  it('all tokens start in the yard', () => {
    expect(s.tokens).toEqual([
      [BASE, BASE, BASE, BASE],
      [BASE, BASE, BASE, BASE],
    ]);
  });
  it('token option (2 / invalid → 4)', () => {
    expect(fresh(P, '2').tokens[0]).toHaveLength(2);
    expect(fresh(P, 9).tokens[0]).toHaveLength(4);
  });
  it('seat 0 rolls first, no result', () => {
    expect(s.turn).toBe(0);
    expect(s.phase).toBe('roll');
    expect(ludo.result(s)).toBeNull();
  });
  it('at most 4 seats', () => {
    expect(fresh(['a', 'b', 'c', 'd', 'e']).seats).toEqual(P4);
    expect(ludo.meta.minPlayers).toBe(2);
    expect(ludo.meta.maxPlayers).toBe(4);
  });
  it('view is the full (public) state for players and spectators', () => {
    expect(ludo.view(s, 'red')).toBe(s);
    expect(ludo.view(s, null)).toBe(s);
  });
});

describe('track geometry', () => {
  it('start squares 13 apart', () => {
    expect([trackSquare(0, 0), trackSquare(1, 0), trackSquare(2, 0), trackSquare(3, 0)]).toEqual([0, 13, 26, 39]);
  });
  it('loop wraps at 52', () => {
    expect(trackSquare(1, 50)).toBe(11);
    expect(trackSquare(3, 13)).toBe(0);
  });
  it('yard / home column / home are off the loop', () => {
    expect(trackSquare(0, 51)).toBeNull();
    expect(trackSquare(0, BASE)).toBeNull();
    expect(trackSquare(0, HOME)).toBeNull();
  });
  it('safe squares and targets', () => {
    expect(isSafe(8)).toBe(true);
    expect(isSafe(9)).toBe(false);
    expect(target(BASE, 6)).toBe(0);
    expect(target(BASE, 5)).toBeNull();
    expect(target(HOME, 1)).toBeNull();
    expect(target(50, 6)).toBe(HOME);
    expect(target(51, 6)).toBeNull();
    expect(movableTokens([BASE, 3, HOME, 55], 1)).toEqual([1, 3]);
  });
  it('capturesAt ignores safe squares and the home column', () => {
    const s = fresh();
    s.tokens[1] = [34, 40, BASE, BASE];
    expect(capturesAt(s, 0, 8)).toEqual([]);
    expect(capturesAt(s, 0, 14)).toEqual([{ seat: 1, token: 1 }]);
    expect(capturesAt(s, 0, 52)).toEqual([]);
  });
});

describe('validation', () => {
  const s = fresh();
  it('out-of-turn roll rejected', () => {
    expect(errOf(roll(s, 'yellow', 3))).toBe('Not your turn');
  });
  it('non-player rejected', () => {
    expect(errOf(roll(s, 'zed', 3))).toBe('You are not playing');
  });
  it('move before rolling rejected', () => {
    expect(errOf(move(s, 'red', 0))).toBe('Roll the dice first');
  });
  it('bad action rejected', () => {
    expect(errOf(ludo.action(s, 'red', { type: 'x' } as any, lcg()))).toBe('Unknown action');
    expect(errOf(ludo.action(s, 'red', null as any, lcg()))).toBe('Unknown action');
  });
});

describe('leaving the yard needs a 6', () => {
  const s = fresh();
  it('roll a 4 with everything in the yard', () => {
    expect(isError(roll(s, 'red', 4))).toBe(false);
  });
  it('no move → turn passes', () => {
    expect(s.last?.pass).toBe('no-move');
    expect(s.turn).toBe(1);
    expect(s.phase).toBe('roll');
  });
  it('yellow rolls a 6', () => {
    expect(isError(roll(s, 'yellow', 6))).toBe(false);
  });
  it('equivalent yard tokens: one comes out automatically', () => {
    expect(s.tokens[1][0]).toBe(0);
    expect(s.last?.auto).toBe(true);
    expect(s.last?.move?.from).toBe(BASE);
  });
  it('a 6 earns another roll', () => {
    expect(s.turn).toBe(1);
    expect(s.phase).toBe('roll');
    expect(s.last?.bonus).toBe('six');
  });
  it('yellow rolls 3', () => {
    expect(isError(roll(s, 'yellow', 3))).toBe(false);
  });
  it('only one token can move: auto-moved, turn passes', () => {
    expect(s.tokens[1][0]).toBe(3);
    expect(s.last?.auto).toBe(true);
    expect(s.turn).toBe(0);
  });
});

describe('choosing between tokens', () => {
  const s = fresh();
  s.tokens[0] = [5, BASE, BASE, BASE];
  it('roll a 6 with one token out', () => {
    expect(isError(roll(s, 'red', 6))).toBe(false);
  });
  it('choice: move the token or bring one out', () => {
    expect(s.phase).toBe('move');
    expect(s.movable).toEqual([0, 1, 2, 3]);
    expect(s.dice).toBe(6);
    expect(s.last).toMatchObject({ roll: 6, move: null, pass: null, auto: false });
  });
  it("can't roll again before moving", () => {
    expect(errOf(roll(s, 'red', 2))).toBe('Move a token first');
  });
  it('invalid token rejected', () => {
    expect(errOf(move(s, 'red', 7))).toBe('That token can’t move');
    expect(errOf(move(s, 'red', 1.5))).toBe('That token can’t move');
  });
  it('bring token 2 out', () => {
    expect(isError(move(s, 'red', 2))).toBe(false);
  });
  it('token out, still red’s turn (rolled 6)', () => {
    expect(s.tokens[0]).toEqual([5, BASE, 0, BASE]);
    expect(s.phase).toBe('roll');
    expect(s.turn).toBe(0);
  });
  it('non-6: yard tokens are not movable', () => {
    expect(isError(roll(s, 'red', 2))).toBe(false);
    expect(s.phase).toBe('move');
    expect(s.movable).toEqual([0, 2]);
  });
  it('yard token rejected without a 6', () => {
    expect(errOf(move(s, 'red', 1))).toBe('That token can’t move');
  });
  it('move, turn passes', () => {
    expect(isError(move(s, 'red', 0))).toBe(false);
    expect(s.tokens[0][0]).toBe(7);
    expect(s.turn).toBe(1);
  });
});

describe('captures and safe squares', () => {
  it('red lands on yellow: sent back to the yard, capture earns another roll', () => {
    // Red at progress 10 (square 10); yellow (colour 2) at square 14 = progress 40.
    const s = fresh();
    s.tokens[0] = [10, 20, BASE, BASE];
    s.tokens[1] = [40, BASE, BASE, BASE];
    expect(isError(roll(s, 'red', 4))).toBe(false);
    expect(isError(move(s, 'red', 0))).toBe(false);
    // yellow token sent back to the yard
    expect(s.tokens[1][0]).toBe(BASE);
    expect(s.last?.captures).toEqual([{ seat: 1, token: 0, from: 40 }]);
    // capture earns another roll
    expect(s.turn).toBe(0);
    expect(s.last?.bonus).toBe('capture');
  });
  it('no capture on a safe square; tokens share it', () => {
    // Safe star square 8 (red progress 8; yellow progress 34)
    const t = fresh();
    t.tokens[0] = [5, 20, BASE, BASE];
    t.tokens[1] = [34, BASE, BASE, BASE];
    expect(isError(roll(t, 'red', 3))).toBe(false);
    expect(isError(move(t, 'red', 0))).toBe(false);
    expect(t.tokens[1][0]).toBe(34);
    expect(t.tokens[0][0]).toBe(8);
    expect(t.last?.captures).toHaveLength(0);
    expect(t.turn).toBe(1);
  });
  it('no capture on a start square', () => {
    const u = fresh();
    u.tokens[0] = [24, 30, BASE, BASE];
    u.tokens[1] = [0, BASE, BASE, BASE];
    roll(u, 'red', 2);
    move(u, 'red', 0);
    expect(u.tokens[1][0]).toBe(0);
    expect(u.tokens[0][0]).toBe(26);
  });
  it('red enters onto its start; yellow there is safe', () => {
    const v = fresh();
    v.tokens[0] = [BASE, BASE, BASE, BASE];
    v.tokens[1] = [26, BASE, BASE, BASE]; // yellow progress 26 = square 0 (red's start)
    roll(v, 'red', 6);
    expect(v.tokens[0][0]).toBe(0);
    expect(v.tokens[1][0]).toBe(26);
  });
  it('own tokens stack', () => {
    const w = fresh();
    w.tokens[0] = [10, 14, BASE, BASE];
    roll(w, 'red', 4);
    move(w, 'red', 0);
    expect(w.tokens[0].slice(0, 2)).toEqual([14, 14]);
    expect(w.last?.captures).toHaveLength(0);
  });
  it('every opponent token on the square is captured', () => {
    const x = fresh(P4);
    x.tokens[0] = [1, 30, BASE, BASE];
    x.tokens[1] = [44, BASE, BASE, BASE]; // green (13 + 44) % 52 = 5
    x.tokens[3] = [18, 18, BASE, BASE]; // blue (39 + 18) % 52 = 5
    roll(x, 'a', 4);
    move(x, 'a', 0);
    expect(x.last?.captures).toHaveLength(3);
    expect(x.tokens[1][0]).toBe(BASE);
    expect(x.tokens[3].slice(0, 2)).toEqual([BASE, BASE]);
  });
  it('moving into the home column', () => {
    const y = fresh();
    y.tokens[0] = [48, 20, BASE, BASE];
    y.tokens[1] = [BASE, BASE, BASE, BASE];
    roll(y, 'red', 5);
    move(y, 'red', 0);
    expect(y.tokens[0][0]).toBe(53);
    expect(y.last?.captures).toHaveLength(0);
  });
});

describe('exact roll to get home', () => {
  const s = fresh();
  s.tokens[0] = [53, BASE, BASE, BASE];
  it('overshooting home is not allowed', () => {
    roll(s, 'red', 5);
    expect(s.last?.pass).toBe('no-move');
    expect(s.tokens[0][0]).toBe(53);
    expect(s.turn).toBe(1);
  });
  it('exact roll gets home and earns another roll', () => {
    s.turn = 0;
    roll(s, 'red', 3);
    expect(s.tokens[0][0]).toBe(HOME);
    expect(s.last?.bonus).toBe('home');
    expect(s.turn).toBe(0);
  });
  it('not won with tokens left', () => {
    expect(ludo.result(s)).toBeNull();
  });
  it('finished tokens are never movable', () => {
    s.tokens[0][1] = 10;
    roll(s, 'red', 6);
    expect(s.phase).toBe('move');
    expect(s.movable).toEqual([1, 2, 3]);
  });
});

describe('three sixes forfeit the turn', () => {
  const s = fresh();
  s.tokens[0] = [10, 20, BASE, BASE];
  it('two 6s: still rolling', () => {
    roll(s, 'red', 6);
    move(s, 'red', 0);
    roll(s, 'red', 6);
    move(s, 'red', 0);
    expect(s.sixes).toBe(2);
    expect(s.turn).toBe(0);
  });
  it('third 6 forfeits the turn without moving', () => {
    roll(s, 'red', 6);
    expect(s.last?.pass).toBe('three-sixes');
    expect(s.turn).toBe(1);
    expect(s.tokens[0][0]).toBe(22);
  });
  it('six counter resets for the next player', () => {
    roll(s, 'yellow', 2);
    expect(s.sixes).toBe(0);
  });
  it('a 6 that can’t be used still gives another roll', () => {
    const t = fresh();
    t.tokens[0] = [HOME, 52, HOME, HOME];
    roll(t, 'red', 6);
    expect(t.last?.pass).toBe('no-move');
    expect(t.turn).toBe(0);
    expect(t.phase).toBe('roll');
  });
});

describe('winning', () => {
  const s = fresh(P4, 2);
  it('last token home wins', () => {
    s.tokens[2] = [HOME, 54];
    s.turn = 2;
    roll(s, 'c', 2);
    expect(s.winner).toBe(2);
    expect(ludo.result(s)).toEqual({ winners: ['c'], summary: 'All tokens home!' });
    expect(s.last?.bonus).toBeNull();
  });
  it('no moves after the game is over', () => {
    expect(errOf(roll(s, 'd', 3))).toBe('Game is over');
  });
  it('a winning six does not earn a bonus roll', () => {
    const t = fresh(P, 2);
    t.tokens[0] = [HOME, 50];
    roll(t, 'red', 6);
    expect(t.winner).toBe(0);
    expect(t.last?.bonus).toBeNull();
  });
  it('turn order skips seats whose tokens are all home', () => {
    const t = fresh(['a', 'b', 'c']);
    t.tokens[1] = [HOME, HOME, HOME, HOME];
    roll(t, 'a', 3); // nothing to move → passes, skipping b
    expect(t.turn).toBe(2);
  });
});

describe('random playouts', () => {
  it('200 random games end with a winner who has every token home', () => {
    const rnd = lcg(7);
    for (let g = 0; g < 200; g++) {
      const n = 2 + (g % 3);
      const s = fresh(P4.slice(0, n), g % 2 ? 2 : 4);
      let guard = 0;
      let problems = 0;
      while (s.winner === null && guard++ < 5000) {
        const who = s.seats[s.turn];
        const r =
          s.phase === 'roll' ? ludo.action(s, who, { type: 'roll' }, rnd) : move(s, who, s.movable[Math.floor(rnd() * s.movable.length)]);
        if (isError(r)) problems++;
        for (const toks of s.tokens) for (const p of toks) if (!(p === BASE || (p >= 0 && p <= HOME))) problems++;
        if (s.tokens.some((t) => t.length !== s.tokensPer)) problems++;
      }
      expect(problems).toBe(0);
      expect(s.winner).not.toBeNull();
      expect(s.tokens[s.winner!].every((p) => p === HOME)).toBe(true);
    }
  });
});

describe('turn timer (option)', () => {
  it('timer: rolls and moves for an absent player', () => {
    const T = withTurnTimer(ludo);
    const s = T.setup({ players: P, options: { tokens: 4, turnTimer: 60 }, random: lcg(3) });
    const c = turnClockOf(s)!;
    // timer: red is on the clock
    expect(c.player).toBe('red');
    expect(c.limit).toBe(60_000);
    T.tick!(s, c.deadline!, die(6));
    // timer: out of time → rolled a 6 and left the yard
    expect(s.tokens[0]).toContain(0);
    expect(s.turn).toBe(0);
    expect(s.phase).toBe('roll');
    // timer: the bonus roll gets a fresh clock
    expect(c.player).toBe('red');
    expect(c.strikes.red).toBe(1);
    s.tokens[0] = [0, 10, BASE, BASE];
    // red rolls a 3 with two tokens to choose from
    expect(isError(T.action(s, 'red', { type: 'roll' }, die(3)))).toBe(false);
    expect(s.phase).toBe('move');
    // timer: acting clears strikes
    expect(c.strikes.red).toBeFalsy();
    T.tick!(s, c.deadline!, lcg(13));
    // timer: out of time → a random movable token moved
    expect((s.tokens[0][0] === 3) !== (s.tokens[0][1] === 13)).toBe(true);
    expect(s.turn).toBe(1);
  });
  it('waiting: key changes with seq and phase; null after a win', () => {
    const s = fresh();
    expect(ludo.turnTimer!.waiting(s)).toEqual({ player: 'red', key: '0:roll' });
    s.tokens[0] = [5, BASE, BASE, BASE];
    roll(s, 'red', 6);
    expect(ludo.turnTimer!.waiting(s)).toEqual({ player: 'red', key: '1:move' });
    s.winner = 0;
    expect(ludo.turnTimer!.waiting(s)).toBeNull();
  });
  it('timeout: roll with nothing to move just passes', () => {
    const s = fresh();
    const r = ludo.turnTimer!.timeout(s, 'red', die(2));
    expect(isError(r)).toBe(false);
    expect(s.last?.pass).toBe('no-move');
    expect(s.turn).toBe(1);
  });
  it('timeout: an error from the roll is returned', () => {
    const s = fresh();
    s.winner = 1;
    expect(errOf(ludo.turnTimer!.timeout(s, 'red', die(2)))).toBe('Game is over');
  });
  it('timeout in the move phase moves a movable token', () => {
    const s = fresh();
    s.tokens[0] = [5, BASE, BASE, BASE];
    roll(s, 'red', 6);
    expect(s.phase).toBe('move');
    const r = ludo.turnTimer!.timeout(s, 'red', () => 0.999999);
    expect(isError(r)).toBe(false);
    expect(s.last?.move?.token).toBe(3);
    expect(s.tokens[0][3]).toBe(0);
  });
});
