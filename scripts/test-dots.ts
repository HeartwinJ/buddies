// Unit tests for the Dots and Boxes module. Run: npx tsx scripts/test-dots.ts
import { dots, type DotsAction, type DotsState } from '../shared/games/dots.ts';
import { isError } from '../shared/games/types.ts';

let failures = 0;
const ok = (cond: unknown, msg: string) => {
  if (cond) console.log('ok -', msg);
  else {
    failures++;
    console.error('FAIL -', msg);
  }
};

const P = ['alice', 'bob'];
const fresh = (size: number | string = 3) => dots.setup({ players: P, options: { size }, random: Math.random });
const L = (dir: 'h' | 'v', r: number, c: number): DotsAction => ({ type: 'line', dir, r, c });

/** Each move is made by whoever's turn it is. */
function play(moves: DotsAction[], s: DotsState = fresh()) {
  for (const m of moves) {
    const r = dots.action(s, s.seats[s.turn], m, Math.random);
    if (isError(r)) throw new Error(`${m.dir}${m.r},${m.c}: ${r.error}`);
    s = r.state;
  }
  return s;
}

// setup and options
{
  const s = fresh(4);
  ok(s.n === 4 && s.h.length === 20 && s.v.length === 20 && s.boxes.length === 16, '4x4 setup sizes');
  ok(fresh(6).boxes.length === 36 && fresh(3).boxes.length === 9, '3x3 and 6x6 options');
  ok(fresh(9).n === 4 && fresh('x').n === 4, 'invalid size falls back to 4x4');
}

// turn passes when no box is completed
{
  const s = play([L('h', 0, 0)]);
  ok(s.turn === 1 && s.h[0] === 0, 'drawing a line passes the turn');
  ok(s.lastLine?.dir === 'h' && s.lastLine.r === 0 && s.lastLine.c === 0, 'last line tracked');
}

// completing a box scores and grants another turn
{
  // alice h0,0 · bob h1,0 · alice v0,0 · bob v0,1 completes box (0,0)
  const s = play([L('h', 0, 0), L('h', 1, 0), L('v', 0, 0), L('v', 0, 1)]);
  ok(s.boxes[0] === 1 && s.scores[1] === 1 && s.scores[0] === 0, 'completer (bob) owns the box');
  ok(s.turn === 1, 'completer moves again');
  ok(JSON.stringify(s.lastBoxes) === '[0]', 'lastBoxes reports the new box');
  // bob draws again without completing: turn passes back
  const s2 = play([L('h', 3, 2)], s);
  ok(s2.turn === 0 && s2.lastBoxes.length === 0, 'turn passes after a non-scoring extra move');
}

// one line completing two boxes at once
{
  // Boxes (0,0) and (0,1) share v0,1. Draw all other 6 edges first, then v0,1.
  const s = play([L('h', 0, 0), L('h', 0, 1), L('h', 1, 0), L('h', 1, 1), L('v', 0, 0), L('v', 0, 2), L('v', 0, 1)]);
  // 7th move is by alice (moves alternate: a b a b a b a)
  ok(s.boxes[0] === 0 && s.boxes[1] === 0 && s.scores[0] === 2, 'one line can complete two boxes');
  ok(s.turn === 0 && s.lastBoxes.length === 2, 'double-box completer moves again');
}

// illegal moves
{
  const s = play([L('h', 0, 0)]);
  const bad = (pid: string, a: unknown, msg: string) => ok(isError(dots.action(s, pid, a as any, Math.random)), msg);
  bad('alice', L('h', 1, 1), 'out of turn rejected');
  bad('carol', L('h', 1, 1), 'non-player rejected');
  bad('bob', L('h', 0, 0), 'redrawing a line rejected');
  bad('bob', L('h', 4, 0), 'h row out of bounds rejected');
  bad('bob', L('h', 0, 3), 'h col out of bounds rejected');
  bad('bob', L('v', 3, 0), 'v row out of bounds rejected');
  bad('bob', L('v', 0, 4), 'v col out of bounds rejected');
  bad('bob', L('v', -1, 0), 'negative index rejected');
  bad('bob', L('v', 0.5, 0), 'fractional index rejected');
  bad('bob', { type: 'line', dir: 'd', r: 0, c: 0 }, 'bad direction rejected');
  bad('bob', { type: 'line', dir: 'h', r: '1', c: 0 }, 'string index rejected');
  bad('bob', { type: 'drop', col: 0 }, 'unknown action rejected');
  bad('bob', null, 'null action rejected');
  ok(s.moves === 1 && s.turn === 1, 'rejected actions do not change state');
}

// full games: seeded random playouts; check invariants, winners and draws
{
  let seed = 4242;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const playout = (n: number) => {
    const s = fresh(n);
    while (!dots.result(s)) {
      const open: DotsAction[] = [];
      s.h.forEach((e, i) => e === null && open.push(L('h', Math.floor(i / n), i % n)));
      s.v.forEach((e, i) => e === null && open.push(L('v', Math.floor(i / (n + 1)), i % (n + 1))));
      const r = dots.action(s, s.seats[s.turn], open[Math.floor(rand() * open.length)], rand);
      if (isError(r)) throw new Error(r.error);
    }
    return s;
  };
  for (const n of [3, 4, 5, 6]) {
    const s = playout(n);
    const r = dots.result(s)!;
    ok(s.moves === 2 * n * (n + 1), `${n}x${n}: game ends after every line is drawn`);
    ok(s.scores[0] + s.scores[1] === n * n, `${n}x${n}: scores add up to the box count`);
    ok(s.boxes.filter((b) => b === 0).length === s.scores[0], `${n}x${n}: box owners match scores`);
    const expected = s.scores[0] === s.scores[1] ? null : s.seats[s.scores[0] > s.scores[1] ? 0 : 1];
    ok(expected === null ? r.draw === true : r.winners[0] === expected, `${n}x${n}: most boxes wins (${s.scores.join('-')})`);
    ok(isError(dots.action(s, s.seats[s.turn], L('h', 0, 0), rand)), `${n}x${n}: move after game end rejected`);
  }
  let tie: DotsState | null = null;
  for (let i = 0; i < 2000 && !tie; i++) {
    const s = playout(4);
    if (s.scores[0] === s.scores[1]) tie = s;
  }
  ok(tie !== null, 'found a tied 4x4 playout');
  if (tie) {
    const r = dots.result(tie)!;
    ok(r.draw === true && r.winners.length === 0, 'tie (8-8) is a draw');
  }
}

if (failures) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log('\nall dots-and-boxes tests passed');
