import type { ComponentType } from 'react';
import type { GameProps } from './types.ts';
import { Dots } from './Dots.tsx';
import { FourInARow } from './FourInARow.tsx';
import { Gomoku } from './Gomoku.tsx';
import { TicTacToe } from './TicTacToe.tsx';

/** Map of game id → React component. Add one line per game (keep alphabetical to ease merges). */
export const GAME_COMPONENTS: Record<string, ComponentType<GameProps<any>>> = {
  dots: Dots,
  fourinarow: FourInARow,
  gomoku: Gomoku,
  tictactoe: TicTacToe,
};
