// Unit tests for the Mancala (Kalah) module. Run: npx tsx scripts/test-mancala.ts
import { mancala, type MancalaState } from '../shared/games/mancala.ts';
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
const P = ['alice', 'bob'];
const fresh = (seeds: string | number = 4) => mancala.setup({ players: P, options: { seeds }, random: Math.random });
const withPits = (pits: number[], turn: 0 | 1 = 0): MancalaState => ({ ...fresh(), pits, turn });
const sow = (s: MancalaState, who: string, pit: number) => mancala.action(s, who, { type: 'sow', pit }, Math.random);

// Setup and options
{
  ok(eq(fresh().pits, [4, 4, 4, 4, 4, 4, 0, 4, 4, 4, 4, 4, 4, 0]), 'default 4 seeds per pit, empty stores');
  ok(fresh('6').pits[0] === 6 && fresh(3).pits[12] === 3, 'seed option 3/6 respected (string or number)');
  ok(fresh(99).pits[0] === 4 && fresh('x').pits[0] === 4, 'invalid seed option falls back to 4');
}

// Validation
{
  const s = fresh();
  ok(isError(sow(s, 'bob', 7)), 'out-of-turn rejected');
  ok(isError(sow(s, 'carol', 0)), 'non-player rejected');
  ok(isError(sow(s, 'alice', 7)), "can't sow from opponent's pit");
  ok(isError(sow(s, 'alice', 6)), "can't sow from a store");
  ok(isError(sow(s, 'alice', -1)) && isError(sow(s, 'alice', 14)) && isError(sow(s, 'alice', 2.5)), 'out-of-bounds rejected');
  ok(isError(mancala.action(s, 'alice', { type: 'x' } as any, Math.random)) && isError(mancala.action(s, 'alice', null as any, Math.random)), 'bad action rejected');
  s.pits[1] = 0;
  ok(isError(sow(s, 'alice', 1)), 'empty pit rejected');
}

// Plain sow passes the turn
{
  const s = fresh();
  ok(!isError(sow(s, 'alice', 0)), 'sow pit 0');
  ok(eq(s.pits, [0, 5, 5, 5, 5, 4, 0, 4, 4, 4, 4, 4, 4, 0]), 'seeds sown counter-clockwise one per pit');
  ok(s.turn === 1 && eq(s.lastMove?.path, [1, 2, 3, 4]) && s.lastMove?.pit === 0, 'turn passes; lastMove path recorded');
  ok(s.lastMove?.before[0] === 4, 'lastMove keeps the board before the move');
}

// Extra turn: last seed in own store
{
  const s = fresh();
  ok(!isError(sow(s, 'alice', 2)), 'sow pit 2 (4 seeds → ends in store)');
  ok(s.pits[6] === 1 && s.turn === 0 && s.lastMove?.extraTurn === true, 'extra turn for seat 0');
  ok(!isError(sow(s, 'alice', 5)), 'seat 0 moves again');
  ok(s.turn === 1 && s.lastMove?.extraTurn === false, 'then turn passes');
  // seat 1 extra turn
  const t = fresh();
  t.turn = 1;
  ok(!isError(sow(t, 'bob', 9)) && t.pits[13] === 1 && t.turn === 1, 'extra turn for seat 1 (store 13)');
}

// Capture
{
  //          0  1  2  3  4  5  S0 7  8  9 10 11 12 S1
  const s = withPits([0, 0, 1, 0, 2, 0, 0, 3, 5, 0, 0, 0, 0, 0], 0);
  ok(!isError(sow(s, 'alice', 2)), 'sow 1 seed into empty pit 3');
  // pit 3 is opposite 9 (empty) → no capture
  ok(s.lastMove?.capture === null && s.pits[3] === 1, 'no capture when opposite pit is empty');
  const d = withPits([1, 0, 0, 0, 2, 0, 0, 3, 0, 0, 0, 7, 0, 0], 0);
  ok(!isError(sow(d, 'alice', 0)), 'sow pit 0 into empty pit 1 opposite pit 11 (7 seeds)');
  ok(eq(d.lastMove?.capture, { pit: 1, opposite: 11, seeds: 8 }), 'capture recorded');
  ok(d.pits[1] === 0 && d.pits[11] === 0 && d.pits[6] === 8 && d.turn === 1, 'captured seeds moved to store, turn passes');
  // seat 1 capture: pit 7 (1 seed) → empty pit 8, opposite pit 4 holds 5
  const e = withPits([0, 0, 0, 0, 5, 1, 0, 1, 0, 0, 0, 0, 1, 0], 1);
  ok(!isError(sow(e, 'bob', 7)), 'seat 1 sows pit 7');
  ok(eq(e.lastMove?.capture, { pit: 8, opposite: 4, seeds: 6 }) && e.pits[13] === 6 && e.pits[4] === 0, 'seat 1 captures into store 13');
  // landing in an opponent's empty pit never captures
  const f = withPits([0, 0, 0, 0, 0, 3, 0, 0, 4, 0, 0, 0, 0, 0], 0);
  f.pits[0] = 1;
  ok(!isError(sow(f, 'alice', 5)) && f.lastMove?.capture === null, "no capture in opponent's pit");
}

// Store skipping
{
  // seat 0 sows 13 seeds from pit 0: goes 1..6 (store), 7..12, skips 13, back to 0
  const s = withPits([13, 1, 1, 1, 1, 1, 0, 1, 1, 1, 1, 1, 1, 0], 0);
  ok(!isError(sow(s, 'alice', 0)), 'sow 13 seeds around the board');
  ok(!s.lastMove!.path.includes(13), "seat 0 skips seat 1's store");
  ok(s.lastMove!.path.length === 13 && s.lastMove!.path.at(-1) === 0, 'lands back in the starting pit');
  ok(s.lastMove!.capture?.pit === 0 && s.lastMove!.capture.opposite === 12, 'lapping into the emptied start pit captures');
  const t = withPits([1, 1, 1, 1, 1, 1, 0, 1, 1, 1, 1, 1, 10, 0], 1);
  ok(!isError(sow(t, 'bob', 12)), 'seat 1 sows 10 from pit 12');
  ok(!t.lastMove!.path.includes(6) && t.pits[6] === 0, "seat 1 skips seat 0's store");
  ok(eq(t.lastMove!.path, [13, 0, 1, 2, 3, 4, 5, 7, 8, 9]), 'seat 1 path is 13,0..5,7..9');
  const total = t.pits.reduce((a, b) => a + b, 0);
  ok(total === 21, 'seed count conserved');
}

// End sweep
{
  //          0  1  2  3  4  5  S0  7  8  9 10 11 12 S1
  const s = withPits([0, 0, 0, 0, 0, 1, 10, 2, 0, 3, 0, 0, 1, 9], 0);
  ok(!isError(sow(s, 'alice', 5)), 'seat 0 plays its last seed into its store');
  ok(s.over && eq(s.lastMove?.sweep, [0, 6]), "seat 0's side empty: game ends, seat 1 sweeps its 6 seeds");
  ok(s.pits[6] === 11 && s.pits[13] === 15 && s.lastMove?.extraTurn === false, 'stores after sweep 11–15, no extra turn after end');
  ok(mancala.result(s)?.winners[0] === 'bob', 'most seeds wins');
  ok(isError(sow(s, 'alice', 0)), 'moves after game over rejected');
  // end because the opponent's side becomes empty via capture
  const c = withPits([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4, 0, 5], 0);
  c.pits[3] = 2; // keep seat 0 side non-empty
  ok(!isError(sow(c, 'alice', 0)), 'capture empties opponent side');
  ok(c.over && c.pits[6] === 7 && c.pits[13] === 5, 'game ends; seat 0 sweeps its remaining 2 seeds');
  const d = withPits([0, 0, 0, 0, 0, 0, 12, 0, 0, 0, 0, 0, 0, 12], 0);
  d.over = true;
  ok(mancala.result(d)?.draw === true, 'equal stores is a draw');
  ok(mancala.result(fresh()) === null, 'no result mid-game');
}

// Random playouts: conservation + termination
{
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let g = 0; g < 300; g++) {
    const n = [3, 4, 5, 6][g % 4];
    const s = fresh(n);
    let guard = 0;
    while (!s.over && guard++ < 500) {
      const mine = [0, 1, 2, 3, 4, 5].map((k) => s.turn * 7 + k).filter((i) => s.pits[i] > 0);
      if (!mine.length) throw new Error('player to move has no seeds but game not over');
      const r = sow(s, P[s.turn], mine[Math.floor(rnd() * mine.length)]);
      if (isError(r)) throw new Error(r.error);
      if (s.pits.reduce((a, b) => a + b, 0) !== n * 12) throw new Error('seeds not conserved');
    }
    if (!s.over) throw new Error('game did not end');
    if (s.pits[6] + s.pits[13] !== n * 12) throw new Error('seeds left on board after end');
  }
  ok(true, '300 random games conserve seeds and end with everything in stores');
}

if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
console.log('all mancala tests passed');
