import type { GameModule, PlayerId } from './types.ts';

type Cell = 0 | 1 | null; // seat index

export interface TicTacToeState {
  seats: PlayerId[];
  board: Cell[];
  turn: 0 | 1;
  winLine: number[] | null;
}

export type TicTacToeAction = { type: 'place'; cell: number };

export interface TicTacToeView extends TicTacToeState {}

const LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
];

export const tictactoe: GameModule<TicTacToeState, TicTacToeAction, TicTacToeView> = {
  meta: {
    id: 'tictactoe',
    name: 'Tic-tac-toe',
    description: 'Three in a row. Quick and classic.',
    icon: '❌',
    minPlayers: 2,
    maxPlayers: 2,
  },

  setup({ players }) {
    return { seats: players.slice(0, 2), board: Array(9).fill(null), turn: 0, winLine: null };
  },

  action(state, playerId, action) {
    if (tictactoe.result(state)) return { error: 'Game is over' };
    const seat = state.seats.indexOf(playerId);
    if (seat === -1) return { error: 'You are not playing' };
    if (seat !== state.turn) return { error: 'Not your turn' };
    if (action?.type !== 'place') return { error: 'Unknown action' };
    const { cell } = action;
    if (!Number.isInteger(cell) || cell < 0 || cell > 8 || state.board[cell] !== null) {
      return { error: 'Invalid cell' };
    }
    state.board[cell] = seat as 0 | 1;
    state.winLine = LINES.find((l) => l.every((i) => state.board[i] === seat)) ?? null;
    state.turn = (1 - state.turn) as 0 | 1;
    return { state };
  },

  view(state) {
    return state;
  },

  result(state) {
    if (state.winLine) {
      const winner = state.seats[state.board[state.winLine[0]] as number];
      return { winners: [winner], summary: 'Three in a row!' };
    }
    if (state.board.every((c) => c !== null)) return { winners: [], draw: true, summary: 'Board full' };
    return null;
  },
};
