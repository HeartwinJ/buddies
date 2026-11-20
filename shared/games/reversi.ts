import type { GameModule, PlayerId } from './types.ts';

/** Seat index owning a square. Seat 0 plays black and moves first; seat 1 plays white. */
export type Disc = 0 | 1 | null;

export const SIZE = 8;

export interface ReversiLastMove {
  seat: 0 | 1;
  cell: number;
  /** Squares flipped by this move, ordered by distance from `cell`. */
  flips: number[];
}

export interface ReversiState {
  seats: PlayerId[];
  board: Disc[];
  turn: 0 | 1;
  /** Increments on every placed disc, so clients can tell a new move apart. */
  moveNo: number;
  lastMove: ReversiLastMove | null;
  /** Seat that had no legal move and was skipped after the last move, if any. */
  passed: 0 | 1 | null;
  over: boolean;
}

export type ReversiAction = { type: 'place'; cell: number };

export interface ReversiView extends ReversiState {
  /** Disc count per seat. */
  counts: [number, number];
  /** Legal squares for the player to move (empty once the game is over). */
  valid: number[];
}

const DIRS: [number, number][] = [
  [-1, -1], [-1, 0], [-1, 1],
  [0, -1], [0, 1],
  [1, -1], [1, 0], [1, 1],
];

/** Squares that placing `seat` at `cell` would flip (empty if the move is illegal). */
export function flipsFor(board: Disc[], cell: number, seat: 0 | 1): number[] {
  if (board[cell] !== null) return [];
  const r0 = Math.floor(cell / SIZE);
  const c0 = cell % SIZE;
  const out: number[] = [];
  for (const [dr, dc] of DIRS) {
    const line: number[] = [];
    let r = r0 + dr;
    let c = c0 + dc;
    while (r >= 0 && r < SIZE && c >= 0 && c < SIZE && board[r * SIZE + c] === 1 - seat) {
      line.push(r * SIZE + c);
      r += dr;
      c += dc;
    }
    if (line.length && r >= 0 && r < SIZE && c >= 0 && c < SIZE && board[r * SIZE + c] === seat) out.push(...line);
  }
  const dist = (i: number) => Math.max(Math.abs(Math.floor(i / SIZE) - r0), Math.abs((i % SIZE) - c0));
  return out.sort((a, b) => dist(a) - dist(b));
}

export function validMoves(board: Disc[], seat: 0 | 1): number[] {
  const out: number[] = [];
  for (let i = 0; i < SIZE * SIZE; i++) if (flipsFor(board, i, seat).length) out.push(i);
  return out;
}

export function countDiscs(board: Disc[]): [number, number] {
  let a = 0;
  let b = 0;
  for (const d of board) {
    if (d === 0) a++;
    else if (d === 1) b++;
  }
  return [a, b];
}

export function initialBoard(): Disc[] {
  const board: Disc[] = Array(SIZE * SIZE).fill(null);
  // Standard opening: white on d4/e5, black on e4/d5.
  board[3 * SIZE + 3] = 1;
  board[4 * SIZE + 4] = 1;
  board[3 * SIZE + 4] = 0;
  board[4 * SIZE + 3] = 0;
  return board;
}

export const reversi: GameModule<ReversiState, ReversiAction, ReversiView> = {
  meta: {
    id: 'reversi',
    name: 'Reversi',
    description: 'Outflank and flip your opponent’s discs. Most discs wins.',
    icon: '⚪',
    minPlayers: 2,
    maxPlayers: 2,
  },

  setup({ players }) {
    return {
      seats: players.slice(0, 2),
      board: initialBoard(),
      turn: 0,
      moveNo: 0,
      lastMove: null,
      passed: null,
      over: false,
    };
  },

  action(state, playerId, action) {
    if (state.over) return { error: 'Game is over' };
    const seat = state.seats.indexOf(playerId);
    if (seat === -1) return { error: 'You are not playing' };
    if (seat !== state.turn) return { error: 'Not your turn' };
    if (action?.type !== 'place') return { error: 'Unknown action' };
    const { cell } = action;
    if (!Number.isInteger(cell) || cell < 0 || cell >= SIZE * SIZE) return { error: 'Invalid square' };
    if (state.board[cell] !== null) return { error: 'That square is taken' };
    const me = seat as 0 | 1;
    const flips = flipsFor(state.board, cell, me);
    if (!flips.length) return { error: 'That move doesn’t flip anything' };

    state.board[cell] = me;
    for (const i of flips) state.board[i] = me;
    state.moveNo++;
    state.lastMove = { seat: me, cell, flips };
    state.passed = null;

    const other = (1 - me) as 0 | 1;
    if (validMoves(state.board, other).length) {
      state.turn = other;
    } else if (validMoves(state.board, me).length) {
      state.turn = me;
      state.passed = other;
    } else {
      state.over = true;
    }
    return { state };
  },

  view(state) {
    return {
      ...state,
      counts: countDiscs(state.board),
      valid: state.over ? [] : validMoves(state.board, state.turn),
    };
  },

  result(state) {
    if (!state.over) return null;
    const [a, b] = countDiscs(state.board);
    if (a === b) return { winners: [], draw: true, summary: `${a}–${b}` };
    const win = a > b ? 0 : 1;
    return { winners: [state.seats[win]], summary: `${Math.max(a, b)}–${Math.min(a, b)} on discs` };
  },
};
