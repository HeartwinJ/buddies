import type { GameModule, PlayerId } from './types.ts';

/**
 * Chess with the full FIDE rules: legal move generation (pins, checks), castling, en passant, promotion,
 * checkmate, stalemate, threefold repetition, the fifty-move rule, insufficient material, draw offers and
 * resignation. Seat 0 plays white.
 *
 * Squares are indexed r * 8 + c with r = 0 the 8th rank (black's back rank, top of white's view) and c = 0
 * the a-file. Pieces use FEN letters: uppercase white (PNBRQK), lowercase black.
 */

export type Color = 'w' | 'b';
/** FEN piece letter, e.g. 'P' (white pawn) or 'q' (black queen). */
export type Piece = string;
export type Promo = 'q' | 'r' | 'b' | 'n';

export interface Move {
  from: number;
  to: number;
  promo?: Promo;
}

export interface Position {
  board: (Piece | null)[];
  turn: Color;
  /** Castling rights as a FEN field subset ('KQkq', '' when none). */
  castling: string;
  /** En-passant target square (the square the pawn skipped), or null. */
  ep: number | null;
  /** Half-moves since the last capture or pawn move. */
  halfmove: number;
  fullmove: number;
}

export interface PlayedMove {
  san: string;
  from: number;
  to: number;
}

export type EndReason =
  | 'checkmate'
  | 'stalemate'
  | 'repetition'
  | 'fifty'
  | 'material'
  | 'agreement'
  | 'resign';

export interface ChessState {
  seats: PlayerId[];
  pos: Position;
  /** Every move played, in order. */
  history: PlayedMove[];
  /** Position keys since the start (for threefold repetition). */
  keys: string[];
  /** Pieces captured by each seat (the opponent's pieces they took), in capture order. */
  captured: [Piece[], Piece[]];
  /** Seat with a pending draw offer, or null. */
  drawOffer: 0 | 1 | null;
  winner: 0 | 1 | null;
  draw: boolean;
  endReason: EndReason | null;
}

export type ChessAction =
  | { type: 'move'; from: number; to: number; promo?: Promo }
  | { type: 'offerDraw' }
  | { type: 'acceptDraw' }
  | { type: 'declineDraw' }
  | { type: 'resign' };

export interface ChessView extends ChessState {
  /** Seat to move. */
  turn: 0 | 1;
  /** Legal moves for the side to move (empty once the game is over). */
  moves: Move[];
  /** Square of the king in check, or null. */
  check: number | null;
}

const FILES = 'abcdefgh';
export const sqName = (i: number) => `${FILES[i % 8]}${8 - Math.floor(i / 8)}`;
export const sqIndex = (name: string) => (8 - Number(name[1])) * 8 + FILES.indexOf(name[0]);

export const colorOf = (p: Piece): Color => (p === p.toUpperCase() ? 'w' : 'b');
const typeOf = (p: Piece) => p.toLowerCase();
const inside = (r: number, c: number) => r >= 0 && r < 8 && c >= 0 && c < 8;

const KNIGHT = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
const KING = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
const ROOK = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const BISHOP = [[-1, -1], [-1, 1], [1, -1], [1, 1]];

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export function parseFen(fen: string): Position {
  const [placement, turn, castling, ep, half, full] = fen.trim().split(/\s+/);
  const board: (Piece | null)[] = [];
  for (const row of placement.split('/')) {
    for (const ch of row) {
      if (/\d/.test(ch)) for (let k = 0; k < Number(ch); k++) board.push(null);
      else board.push(ch);
    }
  }
  if (board.length !== 64) throw new Error('Bad FEN');
  return {
    board,
    turn: turn === 'b' ? 'b' : 'w',
    castling: castling && castling !== '-' ? castling : '',
    ep: ep && ep !== '-' ? sqIndex(ep) : null,
    halfmove: Number(half ?? 0) || 0,
    fullmove: Number(full ?? 1) || 1,
  };
}

export function toFen(pos: Position): string {
  const rows: string[] = [];
  for (let r = 0; r < 8; r++) {
    let row = '';
    let empty = 0;
    for (let c = 0; c < 8; c++) {
      const p = pos.board[r * 8 + c];
      if (!p) empty++;
      else {
        if (empty) row += empty;
        empty = 0;
        row += p;
      }
    }
    if (empty) row += empty;
    rows.push(row);
  }
  return `${rows.join('/')} ${pos.turn} ${pos.castling || '-'} ${pos.ep !== null ? sqName(pos.ep) : '-'} ${pos.halfmove} ${pos.fullmove}`;
}

/** Whether square `sq` is attacked by any piece of colour `by`. */
export function attacked(board: (Piece | null)[], sq: number, by: Color): boolean {
  const r = Math.floor(sq / 8);
  const c = sq % 8;
  const is = (rr: number, cc: number, types: string) => {
    if (!inside(rr, cc)) return false;
    const p = board[rr * 8 + cc];
    return !!p && colorOf(p) === by && types.includes(typeOf(p));
  };
  // Pawns: a white pawn attacks upwards (towards r - 1), so it sits one row below the target.
  const pr = by === 'w' ? r + 1 : r - 1;
  if (is(pr, c - 1, 'p') || is(pr, c + 1, 'p')) return true;
  for (const [dr, dc] of KNIGHT) if (is(r + dr, c + dc, 'n')) return true;
  for (const [dr, dc] of KING) if (is(r + dr, c + dc, 'k')) return true;
  const ray = (dirs: number[][], types: string) => {
    for (const [dr, dc] of dirs) {
      let rr = r + dr, cc = c + dc;
      while (inside(rr, cc)) {
        const p = board[rr * 8 + cc];
        if (p) {
          if (colorOf(p) === by && types.includes(typeOf(p))) return true;
          break;
        }
        rr += dr;
        cc += dc;
      }
    }
    return false;
  };
  return ray(ROOK, 'rq') || ray(BISHOP, 'bq');
}

export const kingSquare = (board: (Piece | null)[], color: Color) => board.indexOf(color === 'w' ? 'K' : 'k');
export const inCheck = (pos: Position) => {
  const k = kingSquare(pos.board, pos.turn);
  return k >= 0 && attacked(pos.board, k, pos.turn === 'w' ? 'b' : 'w');
};

/** Pseudo-legal moves (may leave the king in check), castling already checked for attacked squares. */
function pseudoMoves(pos: Position): Move[] {
  const { board, turn } = pos;
  const enemy: Color = turn === 'w' ? 'b' : 'w';
  const out: Move[] = [];
  const add = (from: number, to: number) => {
    const p = board[from]!;
    const tr = Math.floor(to / 8);
    if (typeOf(p) === 'p' && (tr === 0 || tr === 7)) {
      for (const promo of ['q', 'r', 'b', 'n'] as Promo[]) out.push({ from, to, promo });
    } else out.push({ from, to });
  };
  for (let from = 0; from < 64; from++) {
    const p = board[from];
    if (!p || colorOf(p) !== turn) continue;
    const r = Math.floor(from / 8);
    const c = from % 8;
    const t = typeOf(p);
    if (t === 'p') {
      const dir = turn === 'w' ? -1 : 1;
      const startRow = turn === 'w' ? 6 : 1;
      const r1 = r + dir;
      if (inside(r1, c) && !board[r1 * 8 + c]) {
        add(from, r1 * 8 + c);
        const r2 = r + 2 * dir;
        if (r === startRow && !board[r2 * 8 + c]) add(from, r2 * 8 + c);
      }
      for (const dc of [-1, 1]) {
        const cc = c + dc;
        if (!inside(r1, cc)) continue;
        const to = r1 * 8 + cc;
        const q = board[to];
        if ((q && colorOf(q) === enemy) || to === pos.ep) add(from, to);
      }
    } else if (t === 'n' || t === 'k') {
      for (const [dr, dc] of t === 'n' ? KNIGHT : KING) {
        const rr = r + dr, cc = c + dc;
        if (!inside(rr, cc)) continue;
        const q = board[rr * 8 + cc];
        if (!q || colorOf(q) === enemy) out.push({ from, to: rr * 8 + cc });
      }
    } else {
      const dirs = t === 'r' ? ROOK : t === 'b' ? BISHOP : [...ROOK, ...BISHOP];
      for (const [dr, dc] of dirs) {
        let rr = r + dr, cc = c + dc;
        while (inside(rr, cc)) {
          const q = board[rr * 8 + cc];
          if (q && colorOf(q) === turn) break;
          out.push({ from, to: rr * 8 + cc });
          if (q) break;
          rr += dr;
          cc += dc;
        }
      }
    }
  }
  // Castling: rights, empty squares between, king not in check and not passing through / landing on attack.
  const home = turn === 'w' ? 60 : 4;
  const [kSide, qSide] = turn === 'w' ? ['K', 'Q'] : ['k', 'q'];
  const rook = turn === 'w' ? 'R' : 'r';
  if (board[home] === (turn === 'w' ? 'K' : 'k') && (pos.castling.includes(kSide) || pos.castling.includes(qSide))) {
    if (!attacked(board, home, enemy)) {
      if (
        pos.castling.includes(kSide) &&
        board[home + 3] === rook &&
        !board[home + 1] &&
        !board[home + 2] &&
        !attacked(board, home + 1, enemy) &&
        !attacked(board, home + 2, enemy)
      ) {
        out.push({ from: home, to: home + 2 });
      }
      if (
        pos.castling.includes(qSide) &&
        board[home - 4] === rook &&
        !board[home - 1] &&
        !board[home - 2] &&
        !board[home - 3] &&
        !attacked(board, home - 1, enemy) &&
        !attacked(board, home - 2, enemy)
      ) {
        out.push({ from: home, to: home - 2 });
      }
    }
  }
  return out;
}

const CORNER_RIGHT: Record<number, string> = { 63: 'K', 56: 'Q', 7: 'k', 0: 'q' };

/** Plays a move on a copy of the position (no legality check). Returns the new position and the captured piece. */
export function makeMove(pos: Position, m: Move): { pos: Position; captured: Piece | null } {
  const board = pos.board.slice();
  const p = board[m.from]!;
  const t = typeOf(p);
  let captured = board[m.to];
  board[m.to] = p;
  board[m.from] = null;
  if (t === 'p' && m.to === pos.ep && !captured) {
    // En passant: the captured pawn sits beside the moving pawn (same row as `from`).
    const victim = Math.floor(m.from / 8) * 8 + (m.to % 8);
    captured = board[victim];
    board[victim] = null;
  }
  if (t === 'p' && (m.to < 8 || m.to >= 56)) {
    const promo = m.promo ?? 'q';
    board[m.to] = colorOf(p) === 'w' ? promo.toUpperCase() : promo;
  }
  if (t === 'k' && Math.abs(m.to - m.from) === 2) {
    // Castling: move the rook too.
    if (m.to > m.from) {
      board[m.from + 1] = board[m.from + 3];
      board[m.from + 3] = null;
    } else {
      board[m.from - 1] = board[m.from - 4];
      board[m.from - 4] = null;
    }
  }
  let castling = pos.castling;
  if (t === 'k') castling = castling.replace(colorOf(p) === 'w' ? /[KQ]/g : /[kq]/g, '');
  for (const sq of [m.from, m.to]) if (CORNER_RIGHT[sq]) castling = castling.replace(CORNER_RIGHT[sq], '');
  const ep = t === 'p' && Math.abs(m.to - m.from) === 16 ? (m.from + m.to) / 2 : null;
  return {
    pos: {
      board,
      turn: pos.turn === 'w' ? 'b' : 'w',
      castling,
      ep,
      halfmove: t === 'p' || captured ? 0 : pos.halfmove + 1,
      fullmove: pos.turn === 'b' ? pos.fullmove + 1 : pos.fullmove,
    },
    captured: captured ?? null,
  };
}

/** All legal moves for the side to move. */
export function legalMoves(pos: Position): Move[] {
  return pseudoMoves(pos).filter((m) => {
    const next = makeMove(pos, m).pos;
    const k = kingSquare(next.board, pos.turn);
    return k < 0 || !attacked(next.board, k, next.turn);
  });
}

/** Leaf-node count of the legal move tree to `depth` (move-generator correctness check). */
export function perft(pos: Position, depth: number): number {
  if (depth === 0) return 1;
  const moves = legalMoves(pos);
  if (depth === 1) return moves.length;
  let n = 0;
  for (const m of moves) n += perft(makeMove(pos, m).pos, depth - 1);
  return n;
}

/** Repetition key: placement, side to move, castling rights and a *usable* en-passant square. */
export function positionKey(pos: Position): string {
  let ep = '-';
  if (pos.ep !== null && legalMoves(pos).some((m) => m.to === pos.ep && typeOf(pos.board[m.from]!) === 'p')) ep = sqName(pos.ep);
  return `${toFen(pos).split(' ')[0]} ${pos.turn} ${pos.castling || '-'} ${ep}`;
}

/** Neither side can possibly checkmate: K v K, K+minor v K, or only same-coloured bishops besides kings. */
export function insufficientMaterial(board: (Piece | null)[]): boolean {
  const others: { t: string; sq: number }[] = [];
  board.forEach((p, sq) => {
    if (p && typeOf(p) !== 'k') others.push({ t: typeOf(p), sq });
  });
  if (others.length === 0) return true;
  if (others.length === 1 && (others[0].t === 'b' || others[0].t === 'n')) return true;
  if (others.every((o) => o.t === 'b')) {
    const shade = (sq: number) => (Math.floor(sq / 8) + (sq % 8)) % 2;
    return others.every((o) => shade(o.sq) === shade(others[0].sq));
  }
  return false;
}

/** Standard algebraic notation for a legal move `m` in `pos`. */
export function toSan(pos: Position, m: Move, legal = legalMoves(pos)): string {
  const p = pos.board[m.from]!;
  const t = typeOf(p);
  let san: string;
  if (t === 'k' && Math.abs(m.to - m.from) === 2) san = m.to > m.from ? 'O-O' : 'O-O-O';
  else {
    const capture = !!pos.board[m.to] || (t === 'p' && m.to === pos.ep);
    if (t === 'p') {
      san = `${capture ? `${FILES[m.from % 8]}x` : ''}${sqName(m.to)}`;
      if (m.promo) san += `=${m.promo.toUpperCase()}`;
    } else {
      const rivals = legal.filter((o) => o.to === m.to && o.from !== m.from && pos.board[o.from] === p);
      let dis = '';
      if (rivals.length) {
        const sameFile = rivals.some((o) => o.from % 8 === m.from % 8);
        const sameRank = rivals.some((o) => Math.floor(o.from / 8) === Math.floor(m.from / 8));
        if (!sameFile) dis = FILES[m.from % 8];
        else if (!sameRank) dis = String(8 - Math.floor(m.from / 8));
        else dis = sqName(m.from);
      }
      san = `${t.toUpperCase()}${dis}${capture ? 'x' : ''}${sqName(m.to)}`;
    }
  }
  const next = makeMove(pos, m).pos;
  if (inCheck(next)) san += legalMoves(next).length === 0 ? '#' : '+';
  return san;
}

const seatOf = (c: Color): 0 | 1 => (c === 'w' ? 0 : 1);

/** Sets winner/draw if the position after a move ends the game. */
function judge(state: ChessState) {
  const pos = state.pos;
  const legal = legalMoves(pos);
  if (legal.length === 0) {
    if (inCheck(pos)) {
      state.winner = (1 - seatOf(pos.turn)) as 0 | 1;
      state.endReason = 'checkmate';
    } else {
      state.draw = true;
      state.endReason = 'stalemate';
    }
    return;
  }
  const key = state.keys.at(-1)!;
  if (state.keys.filter((k) => k === key).length >= 3) {
    state.draw = true;
    state.endReason = 'repetition';
  } else if (pos.halfmove >= 100) {
    state.draw = true;
    state.endReason = 'fifty';
  } else if (insufficientMaterial(pos.board)) {
    state.draw = true;
    state.endReason = 'material';
  }
}

/** Plays a legal move on the game state (records SAN, captures, repetition key) and judges the result. */
function play(state: ChessState, m: Move) {
  const legal = legalMoves(state.pos);
  const san = toSan(state.pos, m, legal);
  const mover = seatOf(state.pos.turn);
  const { pos, captured } = makeMove(state.pos, m);
  state.pos = pos;
  if (captured) state.captured[mover].push(captured);
  state.history.push({ san, from: m.from, to: m.to });
  state.keys.push(positionKey(pos));
  state.drawOffer = null;
  judge(state);
}

export const END_TEXT: Record<EndReason, string> = {
  checkmate: 'Checkmate',
  stalemate: 'Stalemate',
  repetition: 'Draw by threefold repetition',
  fifty: 'Draw by the fifty-move rule',
  material: 'Draw — insufficient material',
  agreement: 'Draw agreed',
  resign: 'Resigned',
};

const PROMOS = ['q', 'r', 'b', 'n'];

/** A fresh game state from a FEN (tests use custom positions). */
export function stateFromFen(players: PlayerId[], fen = START_FEN): ChessState {
  const pos = parseFen(fen);
  return {
    seats: players.slice(0, 2),
    pos,
    history: [],
    keys: [positionKey(pos)],
    captured: [[], []],
    drawOffer: null,
    winner: null,
    draw: false,
    endReason: null,
  };
}

export const chess: GameModule<ChessState, ChessAction, ChessView> = {
  meta: {
    id: 'chess',
    name: 'Chess',
    description: 'The classic. Checkmate the king to win.',
    icon: '♟️',
    minPlayers: 2,
    maxPlayers: 2,
  },

  setup({ players }) {
    return stateFromFen(players);
  },

  action(state, playerId, action) {
    if (chess.result(state)) return { error: 'Game is over' };
    const seat = state.seats.indexOf(playerId);
    if (seat === -1) return { error: 'You are not playing' };
    const type = action?.type;

    if (type === 'resign') {
      state.winner = (1 - seat) as 0 | 1;
      state.endReason = 'resign';
      return { state };
    }
    if (type === 'offerDraw') {
      if (state.drawOffer === seat) return { error: 'You already offered a draw' };
      if (state.drawOffer !== null) {
        // Both sides want a draw.
        state.draw = true;
        state.endReason = 'agreement';
        return { state };
      }
      state.drawOffer = seat as 0 | 1;
      return { state };
    }
    if (type === 'acceptDraw' || type === 'declineDraw') {
      if (state.drawOffer === null || state.drawOffer === seat) return { error: 'No draw offer to answer' };
      if (type === 'acceptDraw') {
        state.draw = true;
        state.endReason = 'agreement';
      }
      state.drawOffer = null;
      return { state };
    }
    if (type !== 'move') return { error: 'Unknown action' };

    if (seat !== seatOf(state.pos.turn)) return { error: 'Not your turn' };
    const { from, to, promo } = action;
    const sq = (n: unknown) => Number.isInteger(n) && (n as number) >= 0 && (n as number) < 64;
    if (!sq(from) || !sq(to)) return { error: 'Invalid move' };
    if (promo !== undefined && !PROMOS.includes(promo as string)) return { error: 'Invalid promotion piece' };
    const legal = legalMoves(state.pos).filter((m) => m.from === from && m.to === to);
    if (!legal.length) {
      const p = state.pos.board[from];
      if (p && colorOf(p) === state.pos.turn && inCheck(state.pos)) return { error: 'You must get out of check' };
      return { error: 'Illegal move' };
    }
    const isPromo = legal[0].promo !== undefined;
    if (isPromo && promo === undefined) return { error: 'Choose a piece to promote to' };
    play(state, isPromo ? { from, to, promo } : { from, to });
    return { state };
  },

  view(state) {
    const over = !!chess.result(state);
    const k = kingSquare(state.pos.board, state.pos.turn);
    return {
      ...state,
      turn: seatOf(state.pos.turn),
      moves: over ? [] : legalMoves(state.pos),
      check: inCheck(state.pos) ? k : null,
    };
  },

  result(state) {
    if (state.draw) return { winners: [], draw: true, summary: END_TEXT[state.endReason ?? 'agreement'] };
    if (state.winner !== null) {
      const summary = state.endReason === 'resign' ? `${state.winner === 0 ? 'Black' : 'White'} resigned` : END_TEXT[state.endReason ?? 'checkmate'];
      return { winners: [state.seats[state.winner]], summary };
    }
    return null;
  },

  turnTimer: {
    waiting(state) {
      return { player: state.seats[seatOf(state.pos.turn)], key: String(state.history.length) };
    },
    timeout(state, player, random) {
      if (state.seats[seatOf(state.pos.turn)] !== player) return { error: 'Not their turn' };
      const legal = legalMoves(state.pos);
      if (!legal.length) return { error: 'No legal moves' };
      play(state, legal[Math.floor(random() * legal.length)]);
      return { state };
    },
  },
};
