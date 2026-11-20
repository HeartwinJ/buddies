// Unit tests for the Snakes and Ladders module. Run: npx tsx scripts/test-snakes.ts
import { startTurnClock, turnClockOf, withTurnTimer } from '../shared/games/turntimer.ts';
import {
  AUTO_ROLL_MS,
  CLASSIC,
  boardProblem,
  cellOf,
  computeMove,
  randomBoard,
  snakes,
  type Board,
  type SnakesState,
} from '../shared/games/snakes.ts';
import { isError } from '../shared/games/types.ts';

let failed = 0;
const ok = (cond: unknown, msg: string) => {
  if (cond) console.log('ok -', msg);
  else {
    failed++;
    console.error('FAIL -', msg);
  }
};
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const P = ['alice', 'bob', 'carol'];
/** A random() that makes rollDie return `n`. */
const die = (n: number) => () => (n - 1) / 6 + 0.01;
const fresh = (options: Record<string, string | number> = {}, players = P) => snakes.setup({ players, options, random: Math.random });
const roll = (s: SnakesState, who: string, n: number) => snakes.action(s, who, { type: 'roll' }, die(n));
const EMPTY: Board = { ladders: [], snakes: [] };

// Board geometry (boustrophedon)
{
  ok(eq(cellOf(1), { row: 0, col: 0 }) && eq(cellOf(10), { row: 0, col: 9 }), 'row 1 runs left → right');
  ok(eq(cellOf(11), { row: 1, col: 9 }) && eq(cellOf(20), { row: 1, col: 0 }), 'row 2 runs right → left');
  ok(eq(cellOf(21), { row: 2, col: 0 }) && eq(cellOf(100), { row: 9, col: 0 }), '100 is top-left');
  const seen = new Set<string>();
  for (let n = 1; n <= 100; n++) seen.add(JSON.stringify(cellOf(n)));
  ok(seen.size === 100, 'every square has its own cell');
  let adjacent = true;
  for (let n = 1; n < 100; n++) {
    const a = cellOf(n),
      b = cellOf(n + 1);
    if (Math.abs(a.row - b.row) + Math.abs(a.col - b.col) !== 1) adjacent = false;
  }
  ok(adjacent, 'consecutive squares are always neighbours');
}

// Classic board
ok(boardProblem(CLASSIC) === null, 'classic board is valid');
ok(CLASSIC.ladders.length === 9 && CLASSIC.snakes.length === 10, 'classic board: 9 ladders, 10 snakes');

// Setup and options
{
  const s = fresh();
  ok(eq(s.pos, [0, 0, 0]) && s.turn === 0 && s.winner === null, 'everyone starts off the board, seat 0 first');
  ok(s.finish === 'any' && s.sixAgain && s.seed === null && eq(s.board, CLASSIC), 'defaults: any finish, six again, classic board');
  ok(fresh({ finish: 'exact' }).finish === 'exact' && fresh({ finish: 'bounce' }).finish === 'bounce', 'finish options');
  ok(fresh({ finish: 'nope' }).finish === 'any', 'bad finish option falls back to any');
  ok(!fresh({ six: 'no' }).sixAgain, 'six bonus can be turned off');
  const r = fresh({ board: 'random', seed: 'Hello42' });
  ok(r.seed === 'hello42' && eq(r.board, randomBoard('hello42')), 'random board uses the given seed (case-insensitive)');
  const g = fresh({ board: 'random', seed: '' });
  ok(
    typeof g.seed === 'string' && /^[a-z0-9]{5}$/.test(g.seed) && eq(g.board, randomBoard(g.seed)),
    'blank seed → generated seed, reproducible',
  );
  ok(fresh({ board: 'random', seed: 'bad seed!' }).seed !== 'bad seed!', 'invalid seed is replaced');
  ok(fresh({ seed: 'abc' }).seed === null, 'seed ignored on the classic board');
  ok(!('turnAt' in snakes.view(fresh(), 'alice')), 'view omits server-only fields');
  ok(fresh({}, ['a', 'b', 'c', 'd', 'e', 'f', 'g']).seats.length === 6, 'at most 6 seats');
}

// Validation
{
  const s = fresh();
  ok(isError(roll(s, 'bob', 3)), 'out-of-turn roll rejected');
  ok(isError(roll(s, 'mallory', 3)), 'non-player rejected');
  ok(
    isError(snakes.action(s, 'alice', { type: 'move' } as any, die(3))) && isError(snakes.action(s, 'alice', null as any, die(3))),
    'bad action rejected',
  );
  ok(s.moveNo === 0, 'rejected actions change nothing');
}

// Movement, ladders and snakes on the classic board
{
  const s = fresh();
  ok(!isError(roll(s, 'alice', 3)) && s.pos[0] === 3 && s.turn === 1, 'roll 3 from start → square 3, turn passes');
  const m = s.moves.at(-1)!;
  ok(eq(m.path, [1, 2, 3]) && m.from === 0 && m.roll === 3 && m.jump === null && m.no === 1, 'move records step path');
  ok(!isError(roll(s, 'bob', 4)) && s.pos[1] === 14 && eq(s.moves.at(-1)!.jump, { from: 4, to: 14 }), 'ladder 4 → 14 climbed');
  ok(!isError(roll(s, 'carol', 1)) && s.pos[2] === 38, 'ladder on square 1 → 38');
  s.pos[0] = 13;
  ok(!isError(roll(s, 'alice', 3)) && s.pos[0] === 6 && eq(s.moves.at(-1)!.jump, { from: 16, to: 6 }), 'snake 16 → 6');
  ok(eq(s.moves.at(-1)!.path, [14, 15, 16]), 'path ends on the snake head');
  ok(s.rolls[0] === 2 && s.rolls[1] === 1, 'rolls counted per player');
}

// Sixes
{
  const s = fresh();
  ok(!isError(roll(s, 'alice', 6)) && s.turn === 0 && s.moves.at(-1)!.again, 'six → roll again');
  ok(!isError(roll(s, 'alice', 2)) && s.turn === 1, 'then the turn passes');
  const t = fresh({ six: 'no' });
  ok(!isError(roll(t, 'alice', 6)) && t.turn === 1 && !t.moves.at(-1)!.again, 'no bonus when the option is off');
}

// Finishing rules (pure)
{
  const a = computeMove(EMPTY, 'any', 97, 5);
  ok(a.to === 100 && eq(a.path, [98, 99, 100]) && !a.blocked, 'any: overshoot still reaches 100');
  const e = computeMove(EMPTY, 'exact', 97, 5);
  ok(e.to === 97 && e.blocked && e.path.length === 0, 'exact: overshoot stays put');
  ok(computeMove(EMPTY, 'exact', 97, 3).to === 100, 'exact: exact roll wins');
  const b = computeMove(EMPTY, 'bounce', 97, 5);
  ok(b.to === 98 && b.bounced && eq(b.path, [98, 99, 100, 99, 98]), 'bounce: 97 + 5 → 100 then back to 98');
  const bs = computeMove(CLASSIC, 'bounce', 97, 5);
  ok(bs.to === 78 && eq(bs.jump, { from: 98, to: 78 }), 'bounce: landing on a snake after bouncing still slides');
  ok(computeMove(CLASSIC, 'exact', 98, 2).to === 100, 'exact: 98 + 2 wins');
  ok(computeMove(CLASSIC, 'any', 78, 2).to === 100, 'ladder 80 → 100 wins');
}

// Winning ends the game
{
  const s = fresh({ finish: 'exact' });
  s.pos[0] = 97;
  ok(!isError(roll(s, 'alice', 5)) && s.pos[0] === 97 && s.moves.at(-1)!.blocked && s.turn === 1, 'exact: blocked roll passes the turn');
  s.pos[1] = 94;
  ok(!isError(roll(s, 'bob', 6)) && s.winner === 1 && s.pos[1] === 100, 'exact six onto 100 wins');
  ok(!s.moves.at(-1)!.again && s.turn === 1, 'no extra roll after winning');
  const r = snakes.result(s)!;
  ok(eq(r.winners, ['bob']) && r.summary === 'Reached 100 in 1 roll', 'result names the winner');
  ok(isError(roll(s, 'carol', 3)), 'no rolls after the game is over');
  ok(snakes.result(fresh()) === null, 'no result mid-game');
}

// History cap
{
  const s = fresh({ six: 'no' });
  for (let i = 0; i < 40; i++) roll(s, P[s.turn], 1 + (i % 2));
  ok(s.moves.length === 24 && s.moves.at(-1)!.no === s.moveNo, 'only the latest moves are kept');
}

// Auto-roll for disconnected players
{
  const s = fresh();
  ok(snakes.nextTick!(s) === null, 'no timer while everyone is here');
  snakes.playerDisconnected!(s, 'alice');
  const at = snakes.nextTick!(s)!;
  ok(typeof at === 'number' && at >= s.turnAt + AUTO_ROLL_MS - 1, 'timer set when the player to move is away');
  snakes.tick!(s, at - 1, die(2));
  ok(s.moveNo === 0, 'no auto-roll before the deadline');
  snakes.tick!(s, at, die(2));
  ok(s.moveNo === 1 && s.pos[0] === 2 && s.moves[0].auto && s.turn === 1, 'auto-roll at the deadline');
  ok(snakes.nextTick!(s) === null, "no timer on a present player's turn");
  snakes.playerReconnected!(s, 'alice');
  ok(s.away.length === 0, 'reconnect clears away');
}

// Random boards
{
  ok(eq(randomBoard('abc'), randomBoard('abc')), 'same seed → same board');
  ok(!eq(randomBoard('abc'), randomBoard('abd')), 'different seed → different board');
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
  ok(bad === 0, '2000 random boards are valid (no chains, nothing on 1/100, 8+ of each, each spans rows, no flat diagonals)');
  ok(fallback === 0, 'generator never needs the classic fallback');
  ok(boardProblem({ ladders: [{ from: 5, to: 30 }], snakes: [{ from: 30, to: 2 }] }) !== null, 'shared endpoint rejected');
  ok(boardProblem({ ladders: [{ from: 8, to: 5 }], snakes: [] }) !== null, 'downward ladder rejected');
  const wall = { ladders: [], snakes: [90, 91, 92, 93, 94, 95].map((h, k) => ({ from: h, to: 10 + k * 11 })) };
  ok(boardProblem(wall) === 'six snake heads in a row', 'wall of six snake heads rejected');
}

// Random playouts terminate and positions stay in range
{
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let total = 0;
  for (let g = 0; g < 600; g++) {
    const finish = (['any', 'exact', 'bounce'] as const)[g % 3];
    const s = fresh({ finish, board: g % 2 ? 'random' : 'classic', seed: `g${g}` }, P.slice(0, 2 + (g % 2)));
    let guard = 0;
    while (s.winner === null && guard++ < 5000) {
      const r = snakes.action(s, s.seats[s.turn], { type: 'roll' }, rnd);
      if (isError(r)) throw new Error(r.error);
      const m = s.moves.at(-1)!;
      if (s.pos.some((p) => p < 0 || p > 100)) throw new Error('position out of range');
      if (m.roll < 1 || m.roll > 6) throw new Error('bad die');
      if (!m.blocked && m.path.length === 0) throw new Error('empty path');
    }
    if (s.winner === null) throw new Error('game did not end');
    total += s.moveNo;
  }
  ok(true, `600 random games all finish (avg ${Math.round(total / 600)} rolls)`);
}


// ---- turn timer (option) ----
{
  const T = withTurnTimer(snakes);
  const s = T.setup({ players: P, options: { turnTimer: 30 }, random: Math.random });
  const c = turnClockOf(s)!;
  ok(c.player === 'alice' && c.deadline != null, 'timer: first player is on the clock');
  const r = T.tick!(s, c.deadline!, die(3));
  ok(!isError(r) && s.moveNo === 1 && s.moves[0].auto && s.pos[0] === 3, 'timer: out of time → rolled automatically');
  ok(c.player === 'bob' && c.strikes.alice === 1, 'timer: next player is on the clock');
  const off = T.setup({ players: P, options: {}, random: Math.random });
  ok(!turnClockOf(off) && T.nextTick!(off) === null, 'timer off by default');
  T.playerDisconnected!(off, 'alice');
  ok(T.nextTick!(off) != null, 'timer off: disconnected players are still auto-rolled');
}

if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
console.log('all snakes tests passed');
