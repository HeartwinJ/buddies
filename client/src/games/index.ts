import type { ComponentType } from 'react';
import type { GameProps } from './types.ts';
import { Checkers } from './Checkers.tsx';
import { SeaBattle } from './SeaBattle.tsx';
import { TicTacToe } from './TicTacToe.tsx';

/** Map of game id → React component. Add one line per game (keep alphabetical to ease merges). */
export const GAME_COMPONENTS: Record<string, ComponentType<GameProps<any>>> = {
  checkers: Checkers,
  seabattle: SeaBattle,
  tictactoe: TicTacToe,
};
