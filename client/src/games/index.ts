import type { ComponentType } from 'react';
import type { GameProps } from './types.ts';
import { Checkers } from './Checkers.tsx';
import { Dots } from './Dots.tsx';
import { FourInARow } from './FourInARow.tsx';
import { Gomoku } from './Gomoku.tsx';
import { Mancala } from './Mancala.tsx';
import { Reversi } from './Reversi.tsx';
import { SeaBattle } from './SeaBattle.tsx';
import { TicTacToe } from './TicTacToe.tsx';

/** Map of game id → React component. Add one line per game (keep alphabetical to ease merges). */
export const GAME_COMPONENTS: Record<string, ComponentType<GameProps<any>>> = {
  checkers: Checkers,
  dots: Dots,
  fourinarow: FourInARow,
  gomoku: Gomoku,
  mancala: Mancala,
  reversi: Reversi,
  seabattle: SeaBattle,
  tictactoe: TicTacToe,
};
