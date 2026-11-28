import { describe, it, expect } from 'vitest';
import {
  chess,
  insufficientMaterial,
  legalMoves,
  makeMove,
  parseFen,
  perft,
  sqIndex,
  sqName,
  START_FEN,
  stateFromFen,
  toFen,
  toSan,
  type ChessAction,
  type ChessState,
} from './chess.ts';
import { isError, type ActionReturn } from './types.ts';
import { withTurnTimer, startTurnClock, turnClockOf } from './turntimer.ts';

const W = 'white', B = 'black';
const rnd = () => 0.5;
const fresh = () => chess.setup({ players: [W, B], options: {}, random: rnd });
const errOf = (r: ActionReturn<ChessState>) => (isError(r) ? r.error : null);
const act = (s: ChessState, p: string, a: ChessAction) => chess.action(s, p, a, rnd);
/** Plays a move given in coordinate form like 'e2e4' or 'e7e8q', alternating players automatically. */
function mv(s: ChessState, uci: string) {
  const player = s.seats[s.pos.turn === 'w' ? 0 : 1];
  const r = act(s, player, { type: 'move', from: sqIndex(uci.slice(0, 2)), to: sqIndex(uci.slice(2, 4)), promo: (uci[4] as any) || undefined });
  if (isError(r)) throw new Error(`${uci}: ${r.error}`);
  return r.state;
}
const sans = (s: ChessState) => s.history.map((h) => h.san);

describe('perft (move generation correctness)', () => {
  const cases: [string, string, number[]][] = [
    ['start', START_FEN, [20, 400, 8902, 197281]],
    ['kiwipete', 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', [48, 2039, 97862]],
    ['position 3', '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', [14, 191, 2812, 43238]],
    ['position 4', 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', [6, 264, 9467]],
    ['position 5', 'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8', [44, 1486, 62379]],
  ];
  for (const [name, fen, counts] of cases) {
    it(`${name}`, () => {
      const pos = parseFen(fen);
      counts.forEach((n, d) => expect(perft(pos, d + 1)).toBe(n));
    }, 60_000);
  }
});

describe('FEN and squares', () => {
  it('round-trips FEN and square names', () => {
    expect(toFen(parseFen(START_FEN))).toBe(START_FEN);
    const k = 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R b KQkq e3 3 12';
    expect(toFen(parseFen(k))).toBe(k);
    expect(sqName(0)).toBe('a8');
    expect(sqName(63)).toBe('h1');
    expect(sqIndex('e4')).toBe(36);
    expect(() => parseFen('8/8 w - - 0 1')).toThrow();
    expect(parseFen('8/8/8/8/8/8/8/K6k b').fullmove).toBe(1);
  });
});

describe('setup and validation', () => {
  it('starts with white (seat 0) to move and 20 legal moves', () => {
    const s = chess.setup({ players: [W, B, 'c'], options: {}, random: rnd });
    expect(s.seats).toEqual([W, B]);
    const v = chess.view(s, W);
    expect(v.turn).toBe(0);
    expect(v.moves.length).toBe(20);
    expect(v.check).toBeNull();
    expect(chess.result(s)).toBeNull();
    expect(chess.meta).toMatchObject({ id: 'chess', minPlayers: 2, maxPlayers: 2 });
  });

  it('rejects bad actions', () => {
    const s = fresh();
    const e4 = { type: 'move', from: sqIndex('e2'), to: sqIndex('e4') } as const;
    expect(errOf(act(s, 'carol', e4))).toBe('You are not playing');
    expect(errOf(act(s, B, e4))).toBe('Not your turn');
    expect(errOf(act(s, W, { type: 'dance' } as any))).toBe('Unknown action');
    expect(errOf(act(s, W, undefined as any))).toBe('Unknown action');
    expect(errOf(act(s, W, { type: 'move', from: -1, to: 3 }))).toBe('Invalid move');
    expect(errOf(act(s, W, { type: 'move', from: 52, to: '36' } as any))).toBe('Invalid move');
    expect(errOf(act(s, W, { type: 'move', from: 52, to: 36, promo: 'k' } as any))).toBe('Invalid promotion piece');
    expect(errOf(act(s, W, { type: 'move', from: sqIndex('e2'), to: sqIndex('e5') }))).toBe('Illegal move');
    expect(errOf(act(s, W, { type: 'move', from: sqIndex('e7'), to: sqIndex('e5') }))).toBe('Illegal move');
    expect(isError(act(s, W, e4))).toBe(false);
    expect(s.pos.turn).toBe('b');
    expect(s.pos.ep).toBe(sqIndex('e3'));
    expect(sans(s)).toEqual(['e4']);
  });

  it('must get out of check', () => {
    const s = fresh();
    mv(s, 'e2e4'); mv(s, 'f7f6'); mv(s, 'd1h5');
    // Black is in check; a random pawn move doesn't help.
    expect(sans(s).at(-1)).toBe('Qh5+');
    expect(chess.view(s, B).check).toBe(sqIndex('e8'));
    expect(errOf(act(s, B, { type: 'move', from: sqIndex('a7'), to: sqIndex('a6') }))).toBe('You must get out of check');
    mv(s, 'g7g6');
  });
});

describe('special moves', () => {
  it('castles both sides and updates rights', () => {
    const s = stateFromFen([W, B], 'r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1');
    mv(s, 'e1g1');
    expect(s.pos.board[sqIndex('g1')]).toBe('K');
    expect(s.pos.board[sqIndex('f1')]).toBe('R');
    expect(s.pos.board[sqIndex('h1')]).toBeNull();
    expect(s.pos.castling).toBe('kq');
    mv(s, 'e8c8');
    expect(s.pos.board[sqIndex('c8')]).toBe('k');
    expect(s.pos.board[sqIndex('d8')]).toBe('r');
    expect(s.pos.castling).toBe('');
    expect(sans(s)).toEqual(['O-O', 'O-O-O']);
  });

  it('cannot castle out of, through or into check, through pieces, or without rights', () => {
    const can = (fen: string, to: string) => legalMoves(parseFen(fen)).some((m) => m.from === sqIndex('e1') && m.to === sqIndex(to));
    expect(can('4k3/8/8/8/8/8/8/R3K2R w KQ - 0 1', 'g1')).toBe(true);
    expect(can('4k3/8/8/8/8/8/8/R3K2R w KQ - 0 1', 'c1')).toBe(true);
    expect(can('4r1k1/8/8/8/8/8/8/R3K2R w KQ - 0 1', 'g1')).toBe(false); // in check
    expect(can('5rk1/8/8/8/8/8/8/R3K2R w KQ - 0 1', 'g1')).toBe(false); // through f1
    expect(can('6rk/8/8/8/8/8/8/R3K2R w KQ - 0 1', 'g1')).toBe(false); // into g1
    expect(can('3r2k1/8/8/8/8/8/8/R3K2R w KQ - 0 1', 'c1')).toBe(false); // through d1
    expect(can('1r4k1/8/8/8/8/8/8/R3K2R w KQ - 0 1', 'c1')).toBe(true); // b1 attacked is fine
    expect(can('4k3/8/8/8/8/8/8/RN2K1NR w KQ - 0 1', 'g1')).toBe(false); // blocked
    expect(can('4k3/8/8/8/8/8/8/RN2K2R w KQ - 0 1', 'c1')).toBe(false); // b1 blocked
    expect(can('4k3/8/8/8/8/8/8/R3K2R w Q - 0 1', 'g1')).toBe(false); // no right
    expect(can('4k3/8/8/8/8/8/8/R3K3 w KQ - 0 1', 'g1')).toBe(false); // rook missing
  });

  it('loses castling rights when the king or rooks move, or a rook is captured', () => {
    const s = stateFromFen([W, B], 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
    mv(s, 'a1a8'); // takes the a8 rook: both queenside rights gone
    expect(s.pos.castling).toBe('Kk');
    expect(s.captured[0]).toEqual(['r']);
    mv(s, 'e8d7');
    expect(s.pos.castling).toBe('K');
    mv(s, 'h1h2');
    expect(s.pos.castling).toBe('');
  });

  it('en passant, only immediately', () => {
    const s = fresh();
    mv(s, 'e2e4'); mv(s, 'a7a6'); mv(s, 'e4e5'); mv(s, 'd7d5');
    const ep = { type: 'move', from: sqIndex('e5'), to: sqIndex('d6') } as const;
    expect(chess.view(s, W).moves.some((m) => m.from === ep.from && m.to === ep.to)).toBe(true);
    mv(s, 'e5d6');
    expect(s.pos.board[sqIndex('d5')]).toBeNull();
    expect(s.captured[0]).toEqual(['p']);
    expect(sans(s).at(-1)).toBe('exd6');
    // Missed chance: f-pawn double step, white plays elsewhere, then it's gone.
    const t = fresh();
    mv(t, 'e2e4'); mv(t, 'a7a6'); mv(t, 'e4e5'); mv(t, 'f7f5'); mv(t, 'h2h3'); mv(t, 'a6a5');
    expect(legalMoves(t.pos).some((m) => m.from === sqIndex('e5') && m.to === sqIndex('f6'))).toBe(false);
  });

  it('en passant that would expose the king is illegal', () => {
    const pos = parseFen('8/8/8/K2pP2r/8/8/8/7k w - d6 0 1');
    expect(legalMoves(pos).some((m) => m.from === sqIndex('e5') && m.to === sqIndex('d6'))).toBe(false);
  });

  it('promotion requires a choice and promotes to that piece', () => {
    const s = stateFromFen([W, B], 'r6k/1P6/8/8/8/8/8/7K w - - 0 1');
    expect(errOf(act(s, W, { type: 'move', from: sqIndex('b7'), to: sqIndex('b8') }))).toBe('Choose a piece to promote to');
    mv(s, 'b7a8n');
    expect(s.pos.board[sqIndex('a8')]).toBe('N');
    expect(sans(s)).toEqual(['bxa8=N']);
    const t = stateFromFen([W, B], '7k/8/8/8/8/8/p7/7K b - - 0 1');
    mv(t, 'a2a1q');
    expect(t.pos.board[sqIndex('a1')]).toBe('q');
    expect(sans(t)).toEqual(['a1=Q+']);
    // makeMove defaults to a queen.
    expect(makeMove(parseFen('7k/P7/8/8/8/8/8/7K w - - 0 1'), { from: 8, to: 0 }).pos.board[0]).toBe('Q');
  });
});

describe('SAN', () => {
  it('disambiguates by file, rank or both', () => {
    const pos = parseFen('k7/8/8/8/8/8/4K3/R6R w - - 0 1');
    expect(toSan(pos, { from: sqIndex('a1'), to: sqIndex('d1') })).toBe('Rad1');
    const pos2 = parseFen('7k/8/8/R7/8/8/8/R3K3 w - - 0 1');
    expect(toSan(pos2, { from: sqIndex('a1'), to: sqIndex('a3') })).toBe('R1a3');
    const pos3 = parseFen('8/8/8/7k/8/Q1Q5/8/Q3K3 w - - 0 1');
    expect(toSan(pos3, { from: sqIndex('a3'), to: sqIndex('b2') })).toBe('Qa3b2');
    const pos4 = parseFen('k7/8/8/8/8/8/8/1N2KN2 w - - 0 1');
    expect(toSan(pos4, { from: sqIndex('b1'), to: sqIndex('d2') })).toBe('Nbd2');
    expect(toSan(pos4, { from: sqIndex('b1'), to: sqIndex('c3') })).toBe('Nc3');
  });
});

describe('endings', () => {
  it("fool's mate is checkmate", () => {
    const s = fresh();
    mv(s, 'f2f3'); mv(s, 'e7e5'); mv(s, 'g2g4'); mv(s, 'd8h4');
    expect(sans(s)).toEqual(['f3', 'e5', 'g4', 'Qh4#']);
    expect(chess.result(s)).toEqual({ winners: [B], summary: 'Checkmate' });
    expect(chess.view(s, W).moves).toEqual([]);
    expect(errOf(act(s, W, { type: 'move', from: 52, to: 36 }))).toBe('Game is over');
  });

  it('stalemate', () => {
    const s = stateFromFen([W, B], 'k7/8/1Q6/8/8/8/8/K7 w - - 0 1');
    mv(s, 'b6b5');
    expect(chess.result(s)).toBeNull();
    const t = stateFromFen([W, B], 'k7/8/2Q5/8/8/8/8/K7 w - - 0 1');
    mv(t, 'c6b6');
    expect(chess.result(t)).toEqual({ winners: [], draw: true, summary: 'Stalemate' });
  });

  it('threefold repetition', () => {
    const s = fresh();
    for (let i = 0; i < 2; i++) {
      mv(s, 'g1f3'); mv(s, 'g8f6'); mv(s, 'f3g1'); mv(s, 'f6g8');
    }
    expect(chess.result(s)).toEqual({ winners: [], draw: true, summary: 'Draw by threefold repetition' });
  });

  it('fifty-move rule', () => {
    const s = stateFromFen([W, B], 'k7/8/8/8/8/8/1R6/K7 w - - 99 80');
    mv(s, 'b2c2');
    expect(chess.result(s)?.summary).toBe('Draw by the fifty-move rule');
    // Checkmate on the 100th half-move still wins.
    const t = stateFromFen([W, B], 'k7/8/1K6/8/8/8/8/7R w - - 99 80');
    mv(t, 'h1h8');
    expect(chess.result(t)?.summary).toBe('Checkmate');
  });

  it('insufficient material', () => {
    const b = (fen: string) => parseFen(fen).board;
    expect(insufficientMaterial(b('k7/8/8/8/8/8/8/K7 w - - 0 1'))).toBe(true);
    expect(insufficientMaterial(b('k7/8/8/8/8/8/8/KB6 w - - 0 1'))).toBe(true);
    expect(insufficientMaterial(b('k7/8/8/8/8/8/8/KN6 w - - 0 1'))).toBe(true);
    expect(insufficientMaterial(b('kb6/8/8/8/8/8/8/K1B5 w - - 0 1'))).toBe(true); // bishops on same-shade squares (b8, c1)
    expect(insufficientMaterial(b('k1b5/8/8/8/8/8/8/K1B5 w - - 0 1'))).toBe(false); // c8 and c1 differ
    expect(insufficientMaterial(b('k7/8/8/8/8/8/8/KNN5 w - - 0 1'))).toBe(false);
    expect(insufficientMaterial(b('k7/8/8/8/8/8/P7/K7 w - - 0 1'))).toBe(false);
    const s = stateFromFen([W, B], 'k7/8/8/8/8/8/1r6/KB6 w - - 0 1');
    mv(s, 'a1b2');
    expect(chess.result(s)?.summary).toBe('Draw — insufficient material');
  });

  it('draw offers: offer, decline, accept, cancelled by a move, mutual', () => {
    const s = fresh();
    expect(errOf(act(s, W, { type: 'acceptDraw' }))).toBe('No draw offer to answer');
    expect(isError(act(s, W, { type: 'offerDraw' }))).toBe(false);
    expect(s.drawOffer).toBe(0);
    expect(errOf(act(s, W, { type: 'offerDraw' }))).toBe('You already offered a draw');
    expect(errOf(act(s, W, { type: 'acceptDraw' }))).toBe('No draw offer to answer');
    act(s, B, { type: 'declineDraw' });
    expect(s.drawOffer).toBeNull();
    act(s, W, { type: 'offerDraw' });
    mv(s, 'e2e4'); // any move clears a pending offer
    expect(s.drawOffer).toBeNull();
    act(s, B, { type: 'offerDraw' });
    act(s, W, { type: 'acceptDraw' });
    expect(chess.result(s)).toEqual({ winners: [], draw: true, summary: 'Draw agreed' });
    const t = fresh();
    act(t, B, { type: 'offerDraw' });
    act(t, W, { type: 'offerDraw' });
    expect(chess.result(t)?.summary).toBe('Draw agreed');
  });

  it('resignation', () => {
    const s = fresh();
    act(s, B, { type: 'resign' });
    expect(chess.result(s)).toEqual({ winners: [W], summary: 'Black resigned' });
    const t = fresh();
    act(t, W, { type: 'resign' });
    expect(chess.result(t)).toEqual({ winners: [B], summary: 'White resigned' });
  });
});

describe('view', () => {
  it('is the same for players and spectators (nothing hidden) and lists moves for the side to move', () => {
    const s = fresh();
    mv(s, 'e2e4');
    const a = chess.view(s, W), b = chess.view(s, B), c = chess.view(s, null);
    expect(a).toEqual(b);
    expect(a).toEqual(c);
    expect(a.turn).toBe(1);
    expect(a.moves.every((m) => s.pos.board[m.from] === s.pos.board[m.from]?.toLowerCase())).toBe(true);
    expect(JSON.parse(JSON.stringify(s))).toEqual(s);
  });
});

describe('turn timer', () => {
  it('waits on the side to move and plays a random legal move on timeout', () => {
    const s = fresh();
    expect(chess.turnTimer!.waiting(s)).toEqual({ player: W, key: '0' });
    expect(isError(chess.turnTimer!.timeout(s, B, rnd))).toBe(true);
    const r = chess.turnTimer!.timeout(s, W, () => 0);
    expect(isError(r)).toBe(false);
    expect(s.history.length).toBe(1);
    expect(chess.turnTimer!.waiting(s)).toEqual({ player: B, key: '1' });
    const mate = stateFromFen([W, B], 'k7/8/2Q5/8/8/8/8/K7 w - - 0 1');
    mv(mate, 'c6b6');
    mate.draw = false; // pretend not over to hit the no-moves branch
    expect(errOf(chess.turnTimer!.timeout(mate, B, rnd))).toBe('No legal moves');
  });

  it('wrapped module ticks a move after the deadline', () => {
    const mod = withTurnTimer(chess);
    const s = mod.setup({ players: [W, B], options: { turnTimer: 30 }, random: rnd });
    startTurnClock(chess, s, 30_000, 1000);
    const deadline = mod.nextTick!(s)!;
    expect(deadline).toBe(31_000);
    const r = mod.tick!(s, deadline, rnd);
    expect(isError(r)).toBe(false);
    expect(s.history.length).toBe(1);
    expect(turnClockOf(s)?.player).toBe(B);
  });
});
