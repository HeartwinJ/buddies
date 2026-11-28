import { describe, it, expect } from 'vitest';
import { checkers, N, QUIET_LIMIT, initialBoard, legalMoves, pieceMoves, type CheckersState, type Piece } from './checkers.ts';
import { isError, type ActionReturn } from './types.ts';

const A = 'alice', B = 'bob';
const at = (r: number, c: number) => r * N + c;
const rnd = () => 0.5;
const mk = (opts: Record<string, string> = {}) =>
  checkers.setup({ players: [A, B], options: { forcedCapture: 'on', drawRule: 'on', ...opts }, random: rnd });
/** Empty board with the given pieces: [r, c, seat, king?]. */
function custom(pieces: [number, number, 0 | 1, boolean?][], opts: Record<string, string> = {}): CheckersState {
  const s = mk(opts);
  s.board = Array(N * N).fill(null);
  for (const [r, c, seat, k] of pieces) s.board[at(r, c)] = { s: seat, k: !!k } as Piece;
  return s;
}
const mv = (s: CheckersState, p: string, from: number, to: number) => checkers.action(s, p, { type: 'move', from, to }, rnd);
const errOf = (r: ActionReturn<CheckersState>) => (isError(r) ? r.error : null);

describe('setup', () => {
  it('opening position and basic move validation', () => {
    const s = mk();
    // 12 pieces each
    expect(s.board.filter((p) => p?.s === 0).length).toBe(12);
    expect(s.board.filter((p) => p?.s === 1).length).toBe(12);
    // pieces on dark squares only
    expect(s.board.every((p, i) => !p || (Math.floor(i / N) + (i % N)) % 2 === 1)).toBe(true);
    // seat 0 has 7 opening moves
    expect(legalMoves(s).length).toBe(7);
    // out-of-turn rejected
    expect(errOf(mv(s, B, at(2, 1), at(3, 0)))).toBe('Not your turn');
    // illegal jump over nothing rejected
    expect(errOf(mv(s, A, at(5, 0), at(3, 2)))).toBe('Illegal move');
    // cannot move onto occupied square
    expect(errOf(mv(s, A, at(5, 0), at(6, 1)))).toBe('Illegal move');
    // cannot move orthogonally
    expect(errOf(mv(s, A, at(5, 0), at(4, 0)))).toBe('Illegal move');
    // simple move ok, turn passes
    expect(isError(mv(s, A, at(5, 0), at(4, 1)))).toBe(false);
    expect(s.turn).toBe(1);
    expect(s.lastMove).toEqual({ by: 0, path: [at(5, 0), at(4, 1)], captured: [] });
    // cannot move opponent piece (see the it.fails below for the misleading message)
    expect(isError(mv(s, B, at(4, 1), at(3, 0)))).toBe(true);
    expect(s.board[at(4, 1)]).toEqual({ s: 0, k: false });
    // spectator rejected
    expect(errOf(checkers.action(s, 'carol', { type: 'move', from: 0, to: 9 }, rnd))).toBe('You are not playing');
  });

  // Regression: moving an opponent's man used to be reported as a missed capture.
  it('moving an opponent piece is reported as an illegal move, not a missed capture', () => {
    const s = mk();
    mv(s, A, at(5, 0), at(4, 1));
    expect(legalMoves(s).some((m) => m.cap !== undefined)).toBe(false);
    expect(errOf(mv(s, B, at(4, 1), at(3, 0)))).toBe('Illegal move');
  });

  it('options default on; "off" turns them off; only two seats', () => {
    const d = checkers.setup({ players: [A, B, 'c'], options: {}, random: rnd });
    expect(d.forcedCapture).toBe(true);
    expect(d.drawRule).toBe(true);
    expect(d.seats).toEqual([A, B]);
    const o = mk({ forcedCapture: 'off', drawRule: 'off' });
    expect(o.forcedCapture).toBe(false);
    expect(o.drawRule).toBe(false);
    expect(checkers.meta.minPlayers).toBe(2);
    expect(checkers.meta.maxPlayers).toBe(2);
    expect(initialBoard()).toEqual(o.board);
  });

  it('rejects unknown and malformed actions', () => {
    const s = mk();
    expect(errOf(checkers.action(s, A, { type: 'dance' } as any, rnd))).toBe('Unknown action');
    expect(errOf(checkers.action(s, A, undefined as any, rnd))).toBe('Unknown action');
    expect(errOf(checkers.action(s, A, { type: 'move', from: 1.5, to: 2 }, rnd))).toBe('Invalid move');
    expect(errOf(checkers.action(s, A, { type: 'move', from: 40, to: '33' } as any, rnd))).toBe('Invalid move');
    expect(errOf(checkers.action(s, A, { type: 'endTurn' }, rnd))).toBe('Nothing to end');
  });

  it('pieceMoves on an empty square is empty', () => {
    expect(pieceMoves(Array(64).fill(null), 10)).toEqual({ steps: [], jumps: [] });
  });
});

describe('men only move forward', () => {
  it('man cannot move backwards', () => {
    const s = custom([[4, 3, 0], [0, 1, 1]]);
    expect(errOf(mv(s, A, at(4, 3), at(5, 2)))).toBe('Illegal move');
  });
});

describe('mandatory capture', () => {
  it('non-capture rejected when a capture exists; only captures legal; capture removes jumped piece', () => {
    const s = custom([[5, 2, 0], [5, 6, 0], [4, 3, 1], [0, 1, 1]]);
    const r = mv(s, A, at(5, 6), at(4, 7));
    expect(errOf(r)).toBe('You must capture when you can');
    expect(legalMoves(s).every((m) => m.cap !== undefined)).toBe(true);
    expect(isError(mv(s, A, at(5, 2), at(3, 4)))).toBe(false);
    expect(s.board[at(4, 3)]).toBeNull();
    expect(s.lastMove?.captured).toEqual([at(4, 3)]);
  });
  it('forced captures off: may decline capture', () => {
    const s = custom([[5, 2, 0], [5, 6, 0], [4, 3, 1], [0, 1, 1]], { forcedCapture: 'off' });
    expect(legalMoves(s).some((m) => m.cap === undefined)).toBe(true);
    expect(isError(mv(s, A, at(5, 6), at(4, 7)))).toBe(false);
  });
  it('man cannot capture backwards', () => {
    const s = custom([[3, 2, 0], [4, 3, 1], [0, 7, 1]]);
    expect(legalMoves(s).some((m) => m.cap !== undefined)).toBe(false);
  });
  it('cannot jump own pieces or off the board', () => {
    const own = custom([[5, 2, 0], [4, 3, 0], [0, 1, 1]]);
    expect(pieceMoves(own.board, at(5, 2)).jumps).toEqual([]);
    const edge = custom([[1, 1, 0], [0, 2, 1], [7, 0, 1]]);
    expect(pieceMoves(edge.board, at(1, 1)).jumps).toEqual([]);
  });
});

describe('multi-jump continuation', () => {
  it('a chain continues with the same piece until no jumps remain', () => {
    const s = custom([[7, 0, 0], [6, 1, 1], [4, 3, 1], [2, 5, 1], [0, 7, 1]]);
    // first jump
    expect(isError(mv(s, A, at(7, 0), at(5, 2)))).toBe(false);
    // chain continues, same player
    expect(s.turn).toBe(0);
    expect(s.chain).toBe(at(5, 2));
    // view lists only the chain's jumps
    expect(checkers.view(s, B).moves).toEqual([{ from: at(5, 2), to: at(3, 4), cap: at(4, 3) }]);
    // other piece cannot move mid-chain
    expect(errOf(mv(s, A, at(7, 0), at(6, 1)))).toBe('Keep jumping with the same piece');
    // cannot end turn mid-chain with forced captures
    expect(errOf(checkers.action(s, A, { type: 'endTurn' }, rnd))).toBe('You must keep jumping');
    // opponent cannot move mid-chain
    expect(errOf(mv(s, B, at(0, 7), at(1, 6)))).toBe('Not your turn');
    // a non-jump with the chain piece is illegal
    expect(errOf(mv(s, A, at(5, 2), at(4, 1)))).toBe('Illegal move');
    // second jump
    expect(isError(mv(s, A, at(5, 2), at(3, 4)))).toBe(false);
    // third jump
    expect(isError(mv(s, A, at(3, 4), at(1, 6)))).toBe(false);
    // chain ends when no more jumps
    expect(s.turn).toBe(1);
    expect(s.chain).toBeNull();
    // last move records whole path
    expect(s.lastMove?.path).toEqual([at(7, 0), at(5, 2), at(3, 4), at(1, 6)]);
    expect(s.lastMove?.captured.length).toBe(3);
    // three pieces captured, one left
    expect(s.board.filter((p) => p?.s === 1).length).toBe(1);
  });

  it('may end turn mid-chain when captures are not forced', () => {
    const s = custom([[7, 0, 0], [6, 1, 1], [4, 3, 1], [0, 7, 1]], { forcedCapture: 'off' });
    mv(s, A, at(7, 0), at(5, 2));
    // chain with forced captures off
    expect(s.chain).toBe(at(5, 2));
    expect(isError(checkers.action(s, A, { type: 'endTurn' }, rnd))).toBe(false);
    expect(s.turn).toBe(1);
    expect(s.chain).toBeNull();
  });

  it('a king chain keeps the quiet counter at 0 on each capture', () => {
    const s = custom([[7, 0, 0, true], [6, 1, 1], [4, 3, 1], [0, 7, 1]]);
    s.quiet = 7;
    mv(s, A, at(7, 0), at(5, 2));
    expect(s.quiet).toBe(0);
    expect(s.chain).toBe(at(5, 2));
    s.quiet = 3;
    mv(s, A, at(5, 2), at(3, 4));
    expect(s.quiet).toBe(0);
  });
});

describe('crowning', () => {
  it('man reaching far row is crowned; seat 1 crowned on bottom row', () => {
    const s = custom([[1, 2, 0], [7, 0, 1]]);
    expect(isError(mv(s, A, at(1, 2), at(0, 1)))).toBe(false);
    expect(s.board[at(0, 1)]?.k).toBe(true);
    const t = custom([[6, 3, 1], [2, 7, 0]]);
    t.turn = 1;
    mv(t, B, at(6, 3), at(7, 4));
    expect(t.board[at(7, 4)]?.k).toBe(true);
  });
  it('crowning ends the turn', () => {
    const s = custom([[2, 1, 0], [1, 2, 1], [1, 4, 1], [7, 6, 1]]);
    mv(s, A, at(2, 1), at(0, 3));
    expect(s.board[at(0, 3)]?.k).toBe(true);
    expect(s.turn).toBe(1);
    expect(s.chain).toBeNull();
  });
});

describe('kings move backwards', () => {
  it('king moves in four directions, backwards, and captures backwards', () => {
    const s = custom([[3, 2, 0, true], [0, 7, 1]]);
    const tos = legalMoves(s).map((m) => m.to).sort((a, b) => a - b);
    expect(tos).toEqual([at(2, 1), at(2, 3), at(4, 1), at(4, 3)].sort((a, b) => a - b));
    expect(isError(mv(s, A, at(3, 2), at(4, 3)))).toBe(false);
    const k = custom([[2, 2, 0, true], [3, 3, 1], [0, 7, 1]]);
    expect(isError(mv(k, A, at(2, 2), at(4, 4)))).toBe(false);
    expect(k.board[at(3, 3)]).toBeNull();
  });
});

describe('loss conditions', () => {
  it('capturing last piece wins', () => {
    const s = custom([[3, 2, 0], [2, 3, 1]]);
    mv(s, A, at(3, 2), at(1, 4));
    const r = checkers.result(s);
    expect(r?.winners).toEqual([A]);
    expect(r?.summary).toBe('No pieces left');
    expect(checkers.view(s, A).moves).toEqual([]);
  });
  it('player with no legal moves loses; no moves after game over', () => {
    // Seat 1's only man is blocked: at (6,1), with seat 0 pieces at (7,0) and (7,2).
    const s = custom([[7, 0, 0], [7, 2, 0], [5, 0, 0], [5, 2, 0], [4, 5, 0], [6, 1, 1]]);
    expect(isError(mv(s, A, at(4, 5), at(3, 4)))).toBe(false);
    const r = checkers.result(s);
    expect(r?.winners).toEqual([A]);
    expect(r?.summary).toBe('No legal moves left');
    expect(errOf(mv(s, B, at(6, 1), at(7, 0)))).toBe('Game is over');
  });
  it('seat 1 can win too', () => {
    const s = custom([[4, 3, 0], [3, 2, 1], [0, 7, 1]]);
    s.turn = 1;
    mv(s, B, at(3, 2), at(5, 4));
    expect(checkers.result(s)).toEqual({ winners: [B], summary: 'No pieces left' });
  });
  it('result falls back when no end reason is recorded', () => {
    const s = mk();
    s.draw = true;
    expect(checkers.result(s)).toEqual({ winners: [], draw: true, summary: 'Draw' });
    s.draw = false;
    s.winner = 1;
    expect(checkers.result(s)).toEqual({ winners: [B], summary: undefined });
    expect(checkers.result(mk())).toBeNull();
  });
});

describe('draw rule', () => {
  it(`draw after ${QUIET_LIMIT} quiet king moves`, () => {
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
    expect(r?.draw).toBe(true);
    expect(r?.summary).toBe(`${QUIET_LIMIT} moves without a capture or a man moving`);
    expect(n).toBe(QUIET_LIMIT);
  });
  it('quiet counter counts king moves; man move resets counter', () => {
    const s = custom([[7, 0, 0, true], [5, 0, 0], [0, 7, 1, true], [2, 7, 1]]);
    for (let k = 0; k < 10; k++) {
      const [f, t] = k % 2 ? [at(6, 1), at(7, 0)] : [at(7, 0), at(6, 1)];
      mv(s, A, f, t);
      const [f2, t2] = k % 2 ? [at(1, 6), at(0, 7)] : [at(0, 7), at(1, 6)];
      mv(s, B, f2, t2);
    }
    expect(s.quiet).toBe(20);
    mv(s, A, at(5, 0), at(4, 1));
    expect(s.quiet).toBe(0);
  });
  it('draw rule off: no draw', () => {
    const s = custom([[7, 0, 0, true], [0, 7, 1, true]], { drawRule: 'off' });
    for (let k = 0; k < 60; k++) {
      const [f, t] = k % 2 ? [at(6, 1), at(7, 0)] : [at(7, 0), at(6, 1)];
      mv(s, A, f, t);
      const [f2, t2] = k % 2 ? [at(1, 6), at(0, 7)] : [at(0, 7), at(1, 6)];
      mv(s, B, f2, t2);
    }
    expect(checkers.result(s)).toBeNull();
    expect(s.quiet).toBe(120);
  });
});

describe('view', () => {
  it('view includes legal moves (full information game, same for everyone)', () => {
    const s = mk();
    const v = checkers.view(s, null);
    expect(v.moves.length).toBe(7);
    expect(v.board.length).toBe(64);
    expect(checkers.view(s, A)).toEqual(v);
  });
});
