import type { ComponentType } from 'react';
import type { GameProps } from './types.ts';
import { Mancala } from './Mancala.tsx';
import { Reversi } from './Reversi.tsx';
import { TicTacToe } from './TicTacToe.tsx';

/** Map of game id → React component. Add one line per game (keep alphabetical to ease merges). */
export const GAME_COMPONENTS: Record<string, ComponentType<GameProps<any>>> = {
  mancala: Mancala,
  reversi: Reversi,
  tictactoe: TicTacToe,
};
