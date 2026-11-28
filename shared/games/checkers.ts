import type { GameModule, PlayerId } from './types.ts';

/**
 * Checkers on an 8×8 board, dark squares only. Seat 0 starts at the bottom (rows 5–7) and moves up;
 * seat 1 starts at the top (rows 0–2) and moves down. Cells are indexed r * 8 + c.
 */

export const N = 8;

export interface Piece {
  /** Owning seat. */
  s: 0 | 1;
  /** Crowned. */
  k: boolean;
}

export interface Move {
  from: number;
  to: number;
  /** Cell of the jumped piece, for captures. */
  cap?: number;
}

export interface LastMove {
  by: 0 | 1;
  /** Every square the moving piece visited this turn, in order. */
  path: number[];
  captured: number[];
}

export interface CheckersState {
  seats: PlayerId[];
  board: (Piece | null)[];
  turn: 0 | 1;
  forcedCapture: boolean;
  drawRule: boolean;
  /** Piece that must keep jumping this turn (multi-jump in progress). */
  chain: number | null;
  /** Consecutive turns with no capture and no man moved (for the draw rule). */
  quiet: number;
  lastMove: LastMove | null;
  winner: 0 | 1 | null;
  draw: boolean;
  endReason: string | null;
}

export type CheckersAction = { type: 'move'; from: number; to: number } | { type: 'endTurn' };

export interface CheckersView extends CheckersState {
  /** Legal moves for the player to move (empty when the game is over). */
  moves: Move[];
}

export const QUIET_LIMIT = 40;
const dark = (r: number, c: number) => (r + c) % 2 === 1;
const inside = (r: number, c: number) => r >= 0 && r < N && c >= 0 && c < N;

export function initialBoard(): (Piece | null)[] {
  const b: (Piece | null)[] = Array(N * N).fill(null);
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      if (!dark(r, c)) continue;
      if (r <= 2) b[r * N + c] = { s: 1, k: false };
      else if (r >= 5) b[r * N + c] = { s: 0, k: false };
    }
  }
  return b;
}

function dirs(p: Piece): number[] {
  if (p.k) return [-1, 1];
  return [p.s === 0 ? -1 : 1];
}

/** Moves for the piece at `from`, ignoring the mandatory-capture rule. */
export function pieceMoves(board: (Piece | null)[], from: number): { steps: Move[]; jumps: Move[] } {
  const p = board[from];
  const steps: Move[] = [];
  const jumps: Move[] = [];
  if (!p) return { steps, jumps };
  const r = Math.floor(from / N);
  const c = from % N;
  for (const dr of dirs(p)) {
    for (const dc of [-1, 1]) {
      const r1 = r + dr, c1 = c + dc;
      if (!inside(r1, c1)) continue;
      const mid = board[r1 * N + c1];
      if (!mid) {
        steps.push({ from, to: r1 * N + c1 });
        continue;
      }
      const r2 = r + 2 * dr, c2 = c + 2 * dc;
      if (mid.s !== p.s && inside(r2, c2) && !board[r2 * N + c2]) {
        jumps.push({ from, to: r2 * N + c2, cap: r1 * N + c1 });
      }
    }
  }
  return { steps, jumps };
}

/** All legal moves for the side to move, honouring chains and (optionally) mandatory capture. */
export function legalMoves(state: Pick<CheckersState, 'board' | 'turn' | 'chain' | 'forcedCapture'>): Move[] {
  if (state.chain !== null) return pieceMoves(state.board, state.chain).jumps;
  const steps: Move[] = [];
  const jumps: Move[] = [];
  state.board.forEach((p, i) => {
    if (!p || p.s !== state.turn) return;
    const m = pieceMoves(state.board, i);
    steps.push(...m.steps);
    jumps.push(...m.jumps);
  });
  if (state.forcedCapture && jumps.length) return jumps;
  return [...jumps, ...steps];
}

function finishTurn(state: CheckersState) {
  state.chain = null;
  state.turn = (1 - state.turn) as 0 | 1;
  const next = state.turn;
  const pieces = state.board.some((p) => p?.s === next);
  if (!pieces) {
    state.winner = (1 - next) as 0 | 1;
    state.endReason = 'No pieces left';
  } else if (legalMoves(state).length === 0) {
    state.winner = (1 - next) as 0 | 1;
    state.endReason = 'No legal moves left';
  } else if (state.drawRule && state.quiet >= QUIET_LIMIT) {
    state.draw = true;
    state.endReason = `${QUIET_LIMIT} moves without a capture or a man moving`;
  }
}

export const checkers: GameModule<CheckersState, CheckersAction, CheckersView> = {
  meta: {
    id: 'checkers',
    name: 'Checkers',
    description: 'Jump, capture, crown. Clear the board to win.',
    icon: '🏁',
    minPlayers: 2,
    maxPlayers: 2,
    options: [
      {
        key: 'forcedCapture',
        label: 'Forced captures',
        type: 'select',
        choices: [
          { value: 'on', label: 'On' },
          { value: 'off', label: 'Off' },
        ],
        default: 'on',
      },
      {
        key: 'drawRule',
        label: `Draw after ${QUIET_LIMIT} quiet moves`,
        type: 'select',
        choices: [
          { value: 'on', label: 'On' },
          { value: 'off', label: 'Off' },
        ],
        default: 'on',
      },
    ],
  },

  setup({ players, options }) {
    return {
      seats: players.slice(0, 2),
      board: initialBoard(),
      turn: 0,
      forcedCapture: options.forcedCapture !== 'off',
      drawRule: options.drawRule !== 'off',
      chain: null,
      quiet: 0,
      lastMove: null,
      winner: null,
      draw: false,
      endReason: null,
    };
  },

  action(state, playerId, action) {
    if (checkers.result(state)) return { error: 'Game is over' };
    const seat = state.seats.indexOf(playerId);
    if (seat === -1) return { error: 'You are not playing' };
    if (seat !== state.turn) return { error: 'Not your turn' };

    if (action?.type === 'endTurn') {
      // Only possible mid-chain when captures aren't forced.
      if (state.chain === null) return { error: 'Nothing to end' };
      if (state.forcedCapture) return { error: 'You must keep jumping' };
      finishTurn(state);
      return { state };
    }
    if (action?.type !== 'move') return { error: 'Unknown action' };
    const { from, to } = action;
    if (!Number.isInteger(from) || !Number.isInteger(to)) return { error: 'Invalid move' };
    if (state.chain !== null && from !== state.chain) return { error: 'Keep jumping with the same piece' };
    const move = legalMoves(state).find((m) => m.from === from && m.to === to);
    if (!move) {
      // Hint only when it's a plain step of your own piece and a capture was available instead.
      const own = state.board[from]?.s === seat;
      const any =
        own &&
        state.chain === null &&
        state.forcedCapture &&
        legalMoves(state).some((m) => m.cap !== undefined) &&
        pieceMoves(state.board, from).steps.some((m) => m.to === to);
      return { error: any ? 'You must capture when you can' : 'Illegal move' };
    }

    const piece = state.board[from]!;
    const wasMan = !piece.k;
    state.board[to] = piece;
    state.board[from] = null;
    const continuing = state.chain !== null && state.lastMove?.by === seat;
    if (!continuing) state.lastMove = { by: seat as 0 | 1, path: [from], captured: [] };
    state.lastMove!.path.push(to);
    if (move.cap !== undefined) {
      state.board[move.cap] = null;
      state.lastMove!.captured.push(move.cap);
    }
    // Quiet-move counter: counts whole turns; reset by any capture or man move.
    if (!continuing) state.quiet = move.cap !== undefined || wasMan ? 0 : state.quiet + 1;
    else if (move.cap !== undefined) state.quiet = 0;

    const row = Math.floor(to / N);
    const crowned = !piece.k && ((piece.s === 0 && row === 0) || (piece.s === 1 && row === N - 1));
    if (crowned) piece.k = true;

    // Crowning ends the turn; otherwise a capture continues while more jumps exist.
    if (move.cap !== undefined && !crowned && pieceMoves(state.board, to).jumps.length) {
      state.chain = to;
    } else {
      finishTurn(state);
    }
    return { state };
  },

  view(state) {
    return { ...state, moves: checkers.result(state) ? [] : legalMoves(state) };
  },

  result(state) {
    if (state.draw) return { winners: [], draw: true, summary: state.endReason ?? 'Draw' };
    if (state.winner !== null) return { winners: [state.seats[state.winner]], summary: state.endReason ?? undefined };
    return null;
  },
};
