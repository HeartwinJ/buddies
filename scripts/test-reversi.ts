// Unit tests for the Reversi module. Run: npx tsx scripts/test-reversi.ts
import { reversi, flipsFor, validMoves, initialBoard, SIZE, type Disc, type ReversiState } from '../shared/games/reversi.ts';
import { isError } from '../shared/games/types.ts';

let failed = 0;
const ok = (cond: unknown, msg: string) => {
  if (cond) console.log('ok -', msg);
  else {
    failed++;
    console.error('FAIL -', msg);
  }
};
const at = (r: number, c: number) => r * SIZE + c;
const P = ['alice', 'bob'];
const fresh = () => reversi.setup({ players: P, options: {}, random: Math.random });
const emptyBoard = (): Disc[] => Array(SIZE * SIZE).fill(null);
const withBoard = (board: Disc[], turn: 0 | 1 = 0): ReversiState => ({ ...fresh(), board, turn });

// Opening
{
  const s = fresh();
  const v = reversi.view(s, 'alice');
  ok(v.counts[0] === 2 && v.counts[1] === 2, 'opening has 2 discs each');
  ok(JSON.stringify([...v.valid].sort((a, b) => a - b)) === JSON.stringify([at(2, 3), at(3, 2), at(4, 5), at(5, 4)].sort((a, b) => a - b)), 'black has the 4 standard opening moves');
  ok(s.turn === 0, 'seat 0 (black) moves first');
}

// Flips in all 8 directions at once
{
  const b = emptyBoard();
  const centre = at(3, 3);
  const dirs = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
  for (const [dr, dc] of dirs) {
    b[at(3 + dr, 3 + dc)] = 1;
    b[at(3 + 2 * dr, 3 + 2 * dc)] = 0;
  }
  const flips = flipsFor(b, centre, 0);
  ok(flips.length === 8, 'flipsFor finds all 8 directions');
  const s = withBoard(b);
  const r = reversi.action(s, 'alice', { type: 'place', cell: centre }, Math.random);
  ok(!isError(r), 'move in all 8 directions accepted');
  ok(dirs.every(([dr, dc]) => s.board[at(3 + dr, 3 + dc)] === 0), 'all 8 neighbours flipped to black');
  ok(s.lastMove?.flips.length === 8 && s.lastMove.cell === centre, 'lastMove records flips');
}

// Each direction individually, with multi-disc runs
{
  const dirs = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
  for (const [dr, dc] of dirs) {
    const b = emptyBoard();
    const r0 = dr === 0 ? 3 : dr > 0 ? 0 : 7;
    const c0 = dc === 0 ? 3 : dc > 0 ? 0 : 7;
    // run of 3 white then a black anchor
    for (let k = 1; k <= 3; k++) b[at(r0 + k * dr, c0 + k * dc)] = 1;
    b[at(r0 + 4 * dr, c0 + 4 * dc)] = 0;
    const f = flipsFor(b, at(r0, c0), 0);
    ok(f.length === 3, `direction (${dr},${dc}) flips a run of 3`);
  }
}

// No anchor => no flip; does not wrap around edges
{
  const b = emptyBoard();
  b[at(0, 7)] = 1; // white at end of row 0
  b[at(1, 0)] = 0; // black at start of row 1 (adjacent index, different row)
  ok(flipsFor(b, at(0, 6), 0).length === 0, 'no wrap-around across rows');
  b[at(0, 5)] = 1;
  ok(flipsFor(b, at(0, 4), 0).length === 0, 'run without anchor flips nothing');
}

// Validation
{
  const s = fresh();
  ok(isError(reversi.action(s, 'bob', { type: 'place', cell: at(2, 3) }, Math.random)), 'out-of-turn rejected');
  ok(isError(reversi.action(s, 'carol', { type: 'place', cell: at(2, 3) }, Math.random)), 'non-player rejected');
  ok(isError(reversi.action(s, 'alice', { type: 'place', cell: 64 }, Math.random)), 'out-of-bounds rejected');
  ok(isError(reversi.action(s, 'alice', { type: 'place', cell: 1.5 }, Math.random)), 'non-integer rejected');
  ok(isError(reversi.action(s, 'alice', { type: 'place', cell: at(3, 3) }, Math.random)), 'occupied rejected');
  ok(isError(reversi.action(s, 'alice', { type: 'place', cell: at(0, 0) }, Math.random)), 'non-flipping move rejected');
  ok(isError(reversi.action(s, 'alice', { type: 'nope' } as any, Math.random)), 'unknown action rejected');
  ok(isError(reversi.action(s, 'alice', null as any, Math.random)), 'null action rejected');
  const r = reversi.action(s, 'alice', { type: 'place', cell: at(2, 3) }, Math.random);
  ok(!isError(r) && s.turn === 1 && s.board[at(3, 3)] === 0, 'legal opening move flips d4 and passes turn');
}

// Auto-pass, then end detection
{
  const b = emptyBoard();
  b[at(0, 0)] = 0;
  b[at(0, 1)] = 1;
  b[at(7, 0)] = 0;
  b[at(7, 1)] = 1;
  const s = withBoard(b, 0);
  ok(!isError(reversi.action(s, 'alice', { type: 'place', cell: at(0, 2) }, Math.random)), 'black plays c1 (flips b1)');
  ok(validMoves(s.board, 1).length === 0, 'white has no moves');
  ok(s.passed === 1 && s.turn === 0 && !s.over, 'white auto-passes, black to move again');
  ok(reversi.result(s) === null, 'no result yet');
  ok(!isError(reversi.action(s, 'alice', { type: 'place', cell: at(7, 2) }, Math.random)), 'black moves again');
  ok(s.over && s.passed === null, 'neither can move: game over');
  const res = reversi.result(s);
  ok(res && res.winners[0] === 'alice' && !res.draw, 'black wins on discs');
  ok(isError(reversi.action(s, 'bob', { type: 'place', cell: at(5, 5) }, Math.random)), 'moves after game over rejected');
  ok(reversi.view(s, null).valid.length === 0, 'no valid moves shown after end');
}

// Draw and white win on a full board
{
  const s = fresh();
  s.board = Array.from({ length: 64 }, (_, i) => (i < 32 ? 0 : 1)) as Disc[];
  s.over = true;
  ok(reversi.result(s)?.draw === true, '32–32 is a draw');
  s.board[0] = 1;
  ok(reversi.result(s)?.winners[0] === 'bob', '31–33 white wins');
}

// Random playouts: invariants hold, game always terminates
{
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let g = 0; g < 200; g++) {
    const s = fresh();
    let guard = 0;
    while (!s.over && guard++ < 100) {
      const v = reversi.view(s, null);
      if (!v.valid.length) throw new Error('player to move has no valid moves but game not over');
      const cell = v.valid[Math.floor(rnd() * v.valid.length)];
      const r = reversi.action(s, P[s.turn], { type: 'place', cell }, rnd);
      if (isError(r)) throw new Error(r.error);
    }
    if (!s.over) throw new Error('game did not end');
    if (validMoves(s.board, 0).length || validMoves(s.board, 1).length) throw new Error('ended with moves left');
  }
  ok(true, '200 random games end correctly');
}

if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
console.log('all reversi tests passed');
