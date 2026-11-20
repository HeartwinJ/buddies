import type { GameModule, PlayerId } from './types.ts';

type Cell = 0 | 1 | null; // seat index

export const GOMOKU_SIZES = [15, 19] as const;

export interface GomokuState {
  seats: PlayerId[];
  size: number;
  /** Row-major intersections: index = y * size + x. */
  board: Cell[];
  turn: 0 | 1;
  /** Stones of the winning run (5 or more), if any. */
  winLine: number[] | null;
  lastMove: number | null;
  moves: number;
}

export type GomokuAction = { type: 'place'; x: number; y: number };

export interface GomokuView extends GomokuState {}

const DIRS: [number, number][] = [
  [1, 0], // horizontal
  [0, 1], // vertical
  [1, 1], // diagonal
  [1, -1], // anti-diagonal
];

/** Run of 5+ same-seat stones through (x, y) (freestyle: overlines count), or null. */
function runThrough(state: GomokuState, x: number, y: number): number[] | null {
  const { board, size } = state;
  const seat = board[y * size + x];
  if (seat === null) return null;
  for (const [dx, dy] of DIRS) {
    const run = [y * size + x];
    for (const sign of [1, -1]) {
      let cx = x + dx * sign;
      let cy = y + dy * sign;
      while (cx >= 0 && cx < size && cy >= 0 && cy < size && board[cy * size + cx] === seat) {
        run.push(cy * size + cx);
        cx += dx * sign;
        cy += dy * sign;
      }
    }
    if (run.length >= 5) return run.sort((a, b) => a - b);
  }
  return null;
}

export const gomoku: GameModule<GomokuState, GomokuAction, GomokuView> = {
  meta: {
    id: 'gomoku',
    name: 'Gomoku',
    description: 'Place stones on a big board. First to five in a row wins.',
    icon: '⚫',
    minPlayers: 2,
    maxPlayers: 2,
    options: [
      {
        key: 'size',
        label: 'Board',
        type: 'select',
        choices: GOMOKU_SIZES.map((n) => ({ value: n, label: `${n}×${n}` })),
        default: 15,
      },
    ],
  },

  setup({ players, options }) {
    const size = (GOMOKU_SIZES as readonly number[]).includes(Number(options.size)) ? Number(options.size) : 15;
    return {
      seats: players.slice(0, 2),
      size,
      board: Array(size * size).fill(null),
      turn: 0,
      winLine: null,
      lastMove: null,
      moves: 0,
    };
  },

  action(state, playerId, action) {
    if (gomoku.result(state)) return { error: 'Game is over' };
    const seat = state.seats.indexOf(playerId);
    if (seat === -1) return { error: 'You are not playing' };
    if (seat !== state.turn) return { error: 'Not your turn' };
    if (action?.type !== 'place') return { error: 'Unknown action' };
    const { x, y } = action;
    const { size } = state;
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= size || y >= size) {
      return { error: 'Off the board' };
    }
    const idx = y * size + x;
    if (state.board[idx] !== null) return { error: 'That point is taken' };
    state.board[idx] = seat as 0 | 1;
    state.lastMove = idx;
    state.moves++;
    state.winLine = runThrough(state, x, y);
    if (!state.winLine) state.turn = (1 - state.turn) as 0 | 1;
    return { state };
  },

  view(state) {
    return state;
  },

  result(state) {
    if (state.winLine) {
      const winner = state.seats[state.board[state.winLine[0]] as number];
      return { winners: [winner], summary: state.winLine.length > 5 ? `${state.winLine.length} in a row!` : 'Five in a row!' };
    }
    if (state.moves >= state.size * state.size) return { winners: [], draw: true, summary: 'Board full' };
    return null;
  },
};
