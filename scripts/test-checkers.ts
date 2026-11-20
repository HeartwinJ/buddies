// Unit tests for the Checkers module. Run: npx tsx scripts/test-checkers.ts
import { checkers, N, QUIET_LIMIT, legalMoves, type CheckersState, type Piece } from '../shared/games/checkers.ts';
import { isError } from '../shared/games/types.ts';

let failed = 0;
const ok = (c: unknown, m: string) => {
  if (c) console.log('ok -', m);
  else {
    failed++;
    console.error('FAIL -', m);
  }
};
const A = 'alice', B = 'bob';
const at = (r: number, c: number) => r * N + c;
const mk = (opts: Record<string, string> = {}) =>
  checkers.setup({ players: [A, B], options: { forcedCapture: 'on', drawRule: 'on', ...opts }, random: Math.random });
/** Empty board with the given pieces: [r, c, seat, king?]. */
function custom(pieces: [number, number, 0 | 1, boolean?][], opts: Record<string, string> = {}): CheckersState {
  const s = mk(opts);
  s.board = Array(N * N).fill(null);
  for (const [r, c, seat, k] of pieces) s.board[at(r, c)] = { s: seat, k: !!k } as Piece;
  return s;
}
const mv = (s: CheckersState, p: string, from: number, to: number) => checkers.action(s, p, { type: 'move', from, to }, Math.random);

// ---- setup ----
{
  const s = mk();
  ok(s.board.filter((p) => p?.s === 0).length === 12 && s.board.filter((p) => p?.s === 1).length === 12, '12 pieces each');
  ok(s.board.every((p, i) => !p || (Math.floor(i / N) + (i % N)) % 2 === 1), 'pieces on dark squares only');
  ok(legalMoves(s).length === 7, 'seat 0 has 7 opening moves');
  ok(isError(mv(s, B, at(2, 1), at(3, 0))), 'out-of-turn rejected');
  ok(isError(mv(s, A, at(5, 0), at(3, 2))), 'illegal jump over nothing rejected');
  ok(isError(mv(s, A, at(5, 0), at(6, 1))), 'cannot move onto occupied square');
  ok(isError(mv(s, A, at(5, 0), at(4, 0))), 'cannot move orthogonally');
  ok(!isError(mv(s, A, at(5, 0), at(4, 1))) && s.turn === 1, 'simple move ok, turn passes');
  ok(isError(mv(s, B, at(4, 1), at(3, 0))), 'cannot move opponent piece');
  ok(isError(checkers.action(s, 'carol', { type: 'move', from: 0, to: 9 }, Math.random)), 'spectator rejected');
}

// ---- men only move forward ----
{
  const s = custom([[4, 3, 0], [0, 1, 1]]);
  ok(isError(mv(s, A, at(4, 3), at(5, 2))), 'man cannot move backwards');
}

// ---- mandatory capture ----
{
  const s = custom([[5, 2, 0], [5, 6, 0], [4, 3, 1], [0, 1, 1]]);
  const r = mv(s, A, at(5, 6), at(4, 7));
  ok(isError(r) && /capture/i.test(r.error), 'non-capture rejected when a capture exists');
  ok(legalMoves(s).every((m) => m.cap !== undefined), 'only captures are legal');
  ok(!isError(mv(s, A, at(5, 2), at(3, 4))) && s.board[at(4, 3)] === null, 'capture removes jumped piece');
}
{
  const s = custom([[5, 2, 0], [5, 6, 0], [4, 3, 1], [0, 1, 1]], { forcedCapture: 'off' });
  ok(!isError(mv(s, A, at(5, 6), at(4, 7))), 'forced captures off: may decline capture');
}
{
  // Men cannot capture backwards.
  const s = custom([[3, 2, 0], [4, 3, 1], [0, 7, 1]]);
  ok(!legalMoves(s).some((m) => m.cap !== undefined), 'man cannot capture backwards');
}

// ---- multi-jump continuation ----
{
  const s = custom([[7, 0, 0], [6, 1, 1], [4, 3, 1], [2, 5, 1], [0, 7, 1]]);
  ok(!isError(mv(s, A, at(7, 0), at(5, 2))), 'first jump');
  ok(s.turn === 0 && s.chain === at(5, 2), 'chain continues, same player');
  ok(isError(mv(s, A, at(7, 0), at(6, 1))), 'other piece cannot move mid-chain');
  ok(isError(checkers.action(s, A, { type: 'endTurn' }, Math.random)), 'cannot end turn mid-chain with forced captures');
  ok(isError(mv(s, B, at(0, 7), at(1, 6))), 'opponent cannot move mid-chain');
  ok(!isError(mv(s, A, at(5, 2), at(3, 4))), 'second jump');
  ok(!isError(mv(s, A, at(3, 4), at(1, 6))), 'third jump');
  ok(s.turn === 1 && s.chain === null, 'chain ends when no more jumps');
  ok(s.lastMove?.path.length === 4 && s.lastMove.captured.length === 3, 'last move records whole path');
  ok(s.board.filter((p) => p?.s === 1).length === 1, 'three pieces captured, one left');
}
{
  const s = custom([[7, 0, 0], [6, 1, 1], [4, 3, 1], [0, 7, 1]], { forcedCapture: 'off' });
  mv(s, A, at(7, 0), at(5, 2));
  ok(s.chain === at(5, 2), 'chain with forced captures off');
  ok(!isError(checkers.action(s, A, { type: 'endTurn' }, Math.random)) && s.turn === 1, 'may end turn mid-chain when not forced');
}

// ---- crowning ----
{
  const s = custom([[1, 2, 0], [7, 0, 1]]);
  ok(!isError(mv(s, A, at(1, 2), at(0, 1))) && s.board[at(0, 1)]?.k === true, 'man reaching far row is crowned');
  const t = custom([[6, 3, 1], [2, 7, 0]]);
  t.turn = 1;
  mv(t, B, at(6, 3), at(7, 4));
  ok(t.board[at(7, 4)]?.k === true, 'seat 1 crowned on bottom row');
}
{
  // Crowning ends the turn even if more jumps would be available as a king.
  const s = custom([[2, 1, 0], [1, 2, 1], [1, 4, 1], [7, 6, 1]]);
  mv(s, A, at(2, 1), at(0, 3));
  ok(s.board[at(0, 3)]?.k && s.turn === 1 && s.chain === null, 'crowning ends the turn');
}

// ---- kings move backwards ----
{
  const s = custom([[3, 2, 0, true], [0, 7, 1]]);
  const tos = legalMoves(s).map((m) => m.to).sort((a, b) => a - b);
  ok(JSON.stringify(tos) === JSON.stringify([at(2, 1), at(2, 3), at(4, 1), at(4, 3)].sort((a, b) => a - b)), 'king moves in four directions');
  ok(!isError(mv(s, A, at(3, 2), at(4, 3))), 'king moves backwards');
  const k = custom([[2, 2, 0, true], [3, 3, 1], [0, 7, 1]]);
  ok(!isError(mv(k, A, at(2, 2), at(4, 4))) && k.board[at(3, 3)] === null, 'king captures backwards');
}

// ---- loss conditions ----
{
  const s = custom([[3, 2, 0], [2, 3, 1]]);
  s.board[at(2, 3)] = { s: 1, k: false };
  mv(s, A, at(3, 2), at(1, 4));
  const r = checkers.result(s);
  ok(r && r.winners[0] === A && /pieces/i.test(r.summary ?? ''), 'capturing last piece wins');
}
{
  // Seat 1's only man is blocked: at (6,1), with seat 0 pieces at (7,0) and (7,2).
  const s = custom([[7, 0, 0], [7, 2, 0], [5, 0, 0], [5, 2, 0], [4, 5, 0], [6, 1, 1]]);
  ok(!isError(mv(s, A, at(4, 5), at(3, 4))), 'A moves elsewhere');
  const r = checkers.result(s);
  ok(r && r.winners[0] === A && /no legal moves/i.test(r.summary ?? ''), 'player with no legal moves loses');
  ok(isError(mv(s, B, at(6, 1), at(7, 0))), 'no moves after game over');
}

// ---- draw rule ----
{
  const s = custom([[7, 0, 0, true], [0, 7, 1, true]]);
  let n = 0;
  const shuffle = [
    [A, at(7, 0), at(6, 1)], [B, at(0, 7), at(1, 6)],
    [A, at(6, 1), at(7, 0)], [B, at(1, 6), at(0, 7)],
  ] as const;
  while (!checkers.result(s) && n < 100) {
    const [p, f, t] = shuffle[n % 4];
    if (isError(mv(s, p, f, t))) break;
    n++;
  }
  const r = checkers.result(s);
  ok(r?.draw && n === QUIET_LIMIT, `draw after ${QUIET_LIMIT} quiet king moves (got ${n})`);
}
{
  const s = custom([[7, 0, 0, true], [5, 0, 0], [0, 7, 1, true], [2, 7, 1]]);
  for (let k = 0; k < 10; k++) {
    const [f, t] = k % 2 ? [at(6, 1), at(7, 0)] : [at(7, 0), at(6, 1)];
    mv(s, A, f, t);
    const [f2, t2] = k % 2 ? [at(1, 6), at(0, 7)] : [at(0, 7), at(1, 6)];
    mv(s, B, f2, t2);
  }
  ok(s.quiet === 20, 'quiet counter counts king moves');
  mv(s, A, at(5, 0), at(4, 1));
  ok(s.quiet === 0, 'man move resets counter');
}
{
  const s = custom([[7, 0, 0, true], [0, 7, 1, true]], { drawRule: 'off' });
  for (let k = 0; k < 60; k++) {
    const [f, t] = k % 2 ? [at(6, 1), at(7, 0)] : [at(7, 0), at(6, 1)];
    mv(s, A, f, t);
    const [f2, t2] = k % 2 ? [at(1, 6), at(0, 7)] : [at(0, 7), at(1, 6)];
    mv(s, B, f2, t2);
  }
  ok(checkers.result(s) === null, 'draw rule off: no draw');
}

// ---- view ----
{
  const s = mk();
  const v = checkers.view(s, null);
  ok(v.moves.length === 7 && v.board.length === 64, 'view includes legal moves');
}

if (failed) {
  console.error(`\n${failed} test(s) failed`);
  process.exit(1);
}
console.log('\nall checkers tests passed');
