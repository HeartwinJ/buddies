import type { GameModule, PlayerId } from './types.ts';

export const COLS = 7;
export const ROWS = 6;

type Cell = 0 | 1 | null; // seat index

export interface FourInARowState {
  seats: PlayerId[];
  /** Row-major, row 0 is the top. index = row * COLS + col. */
  board: Cell[];
  turn: 0 | 1;
  /** Cells of the winning line (4 or more), if any. */
  winLine: number[] | null;
  /** Index of the most recently dropped disc. */
  lastMove: number | null;
  moves: number;
}

export type FourInARowAction = { type: 'drop'; col: number };

export interface FourInARowView extends FourInARowState {}

const DIRS: [number, number][] = [
  [0, 1], // horizontal
  [1, 0], // vertical
  [1, 1], // diagonal down-right
  [1, -1], // diagonal down-left
];

/** Lowest empty row in a column, or -1 if the column is full. */
export function landingRow(board: Cell[], col: number): number {
  for (let r = ROWS - 1; r >= 0; r--) if (board[r * COLS + col] === null) return r;
  return -1;
}

/** Same-seat line through (row, col) of length >= 4, or null. */
function lineThrough(board: Cell[], row: number, col: number): number[] | null {
  const seat = board[row * COLS + col];
  if (seat === null) return null;
  for (const [dr, dc] of DIRS) {
    const line = [row * COLS + col];
    for (const sign of [1, -1]) {
      let r = row + dr * sign;
      let c = col + dc * sign;
      while (r >= 0 && r < ROWS && c >= 0 && c < COLS && board[r * COLS + c] === seat) {
        line.push(r * COLS + c);
        r += dr * sign;
        c += dc * sign;
      }
    }
    if (line.length >= 4) return line.sort((a, b) => a - b);
  }
  return null;
}

export const fourinarow: GameModule<FourInARowState, FourInARowAction, FourInARowView> = {
  meta: {
    id: 'fourinarow',
    name: 'Four in a Row',
    description: 'Drop discs, connect four in any direction.',
    icon: '🔴',
    minPlayers: 2,
    maxPlayers: 2,
  },

  setup({ players }) {
    return {
      seats: players.slice(0, 2),
      board: Array(COLS * ROWS).fill(null),
      turn: 0,
      winLine: null,
      lastMove: null,
      moves: 0,
    };
  },

  action(state, playerId, action) {
    if (fourinarow.result(state)) return { error: 'Game is over' };
    const seat = state.seats.indexOf(playerId);
    if (seat === -1) return { error: 'You are not playing' };
    if (seat !== state.turn) return { error: 'Not your turn' };
    if (action?.type !== 'drop') return { error: 'Unknown action' };
    const { col } = action;
    if (!Number.isInteger(col) || col < 0 || col >= COLS) return { error: 'Invalid column' };
    const row = landingRow(state.board, col);
    if (row === -1) return { error: 'That column is full' };
    const idx = row * COLS + col;
    state.board[idx] = seat as 0 | 1;
    state.lastMove = idx;
    state.moves++;
    state.winLine = lineThrough(state.board, row, col);
    if (!state.winLine) state.turn = (1 - state.turn) as 0 | 1;
    return { state };
  },

  view(state) {
    return state;
  },

  result(state) {
    if (state.winLine) {
      const winner = state.seats[state.board[state.winLine[0]] as number];
      return { winners: [winner], summary: 'Four in a row!' };
    }
    if (state.board.every((c) => c !== null)) return { winners: [], draw: true, summary: 'Board full' };
    return null;
  },
};
