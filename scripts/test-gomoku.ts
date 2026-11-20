// Unit tests for the Gomoku module. Run: npx tsx scripts/test-gomoku.ts
import { gomoku, type GomokuState } from '../shared/games/gomoku.ts';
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
const fresh = (size: number | string = 15) => gomoku.setup({ players: P, options: { size }, random: Math.random });

/** Alternate moves starting with seat 0. Each move is [x, y]. */
function play(moves: [number, number][], s: GomokuState = fresh()) {
  for (const [x, y] of moves) {
    const r = gomoku.action(s, s.seats[s.turn], { type: 'place', x, y }, Math.random);
    if (isError(r)) throw new Error(`move ${x},${y}: ${r.error}`);
    s = r.state;
  }
  return s;
}
/** Interleave alice's moves with bob's filler moves. */
function interleave(a: [number, number][], b: [number, number][]) {
  const out: [number, number][] = [];
  a.forEach((m, i) => {
    out.push(m);
    if (i < a.length - 1) out.push(b[i]);
  });
  return out;
}
const far: [number, number][] = [[0, 14], [2, 14], [4, 14], [6, 14], [8, 14], [10, 14]];

// options
ok(fresh().size === 15 && fresh().board.length === 225, 'default 15x15');
ok(fresh(19).size === 19 && fresh(19).board.length === 361, '19x19 option');
ok(fresh(7).size === 15, 'invalid size falls back to 15');

// wins in every direction
const lines: Record<string, [number, number][]> = {
  horizontal: [[3, 5], [4, 5], [5, 5], [6, 5], [7, 5]],
  vertical: [[9, 1], [9, 2], [9, 3], [9, 4], [9, 5]],
  diagonal: [[2, 2], [3, 3], [4, 4], [5, 5], [6, 6]],
  'anti-diagonal': [[10, 2], [9, 3], [8, 4], [7, 5], [6, 6]],
};
for (const [name, line] of Object.entries(lines)) {
  const s = play(interleave(line, far));
  const r = gomoku.result(s);
  ok(r?.winners[0] === 'alice' && s.winLine?.length === 5, `${name} five wins`);
  ok(line.every(([x, y]) => s.winLine!.includes(y * 15 + x)), `${name} win line marks the stones`);
}

// four is not a win
{
  const s = play(interleave([[3, 5], [4, 5], [5, 5], [6, 5]], far));
  ok(gomoku.result(s) === null && s.winLine === null, 'four is not a win');
}

// overline (6) counts in freestyle
{
  const s = play(interleave([[1, 7], [2, 7], [3, 7], [5, 7], [6, 7], [4, 7]], far));
  ok(gomoku.result(s)?.winners[0] === 'alice' && s.winLine?.length === 6, 'six in a row wins (freestyle)');
}

// blocked by opponent stone: not a win
{
  // alice 0..3 and 5 on row 0, bob at 4
  const s = play([[0, 0], [4, 0], [1, 0], [10, 10], [2, 0], [11, 10], [3, 0], [12, 10], [5, 0]]);
  ok(gomoku.result(s) === null, 'line broken by opponent is not a win');
}

// edges of the board on 19x19
{
  const s = play(interleave([[14, 18], [15, 18], [16, 18], [17, 18], [18, 18]], far), fresh(19));
  ok(gomoku.result(s)?.winners[0] === 'alice', 'win along the edge on 19x19');
}

// second player wins
{
  const s = play([[0, 0], [5, 5], [0, 2], [6, 5], [0, 4], [7, 5], [0, 6], [8, 5], [0, 8], [9, 5]]);
  ok(gomoku.result(s)?.winners[0] === 'bob', 'second player wins');
  ok(s.lastMove === 5 * 15 + 9, 'last move tracked');
}

// illegal moves
{
  const s = play([[7, 7]]);
  const bad = (pid: string, a: unknown, msg: string) => ok(isError(gomoku.action(s, pid, a as any, Math.random)), msg);
  bad('alice', { type: 'place', x: 0, y: 0 }, 'out of turn rejected');
  bad('carol', { type: 'place', x: 0, y: 0 }, 'non-player rejected');
  bad('bob', { type: 'place', x: 7, y: 7 }, 'occupied point rejected');
  bad('bob', { type: 'place', x: 15, y: 0 }, 'x out of bounds rejected');
  bad('bob', { type: 'place', x: 0, y: -1 }, 'y out of bounds rejected');
  bad('bob', { type: 'place', x: 0.5, y: 0 }, 'fractional rejected');
  bad('bob', { type: 'place', x: '1', y: 1 }, 'string coordinate rejected');
  bad('bob', { type: 'drop', col: 1 }, 'unknown action rejected');
  bad('bob', undefined, 'missing action rejected');
  ok(s.moves === 1 && s.turn === 1, 'rejected actions do not change state');
  const won = play(interleave(lines.horizontal, far));
  ok(isError(gomoku.action(won, 'bob', { type: 'place', x: 0, y: 0 }, Math.random)), 'move after win rejected');
}

// draw on full board (constructed; result() only looks at the move count / win line)
{
  const s = fresh();
  // Pattern with no five in any direction: rows shift a 2-on/2-off pattern.
  for (let y = 0; y < 15; y++)
    for (let x = 0; x < 15; x++) s.board[y * 15 + x] = (Math.floor((x + 2 * (y % 2) + Math.floor(y / 2)) / 2) % 2) as 0 | 1;
  s.moves = 225;
  const r = gomoku.result(s);
  ok(r?.draw === true && r.winners.length === 0, 'full board without five is a draw');
  ok(isError(gomoku.action(s, s.seats[s.turn], { type: 'place', x: 0, y: 0 }, Math.random)), 'move after draw rejected');
}

if (failures) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log('\nall gomoku tests passed');
