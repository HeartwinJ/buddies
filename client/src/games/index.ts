import type { GameComponent } from './types.ts';
import { Boomtown } from './Boomtown.tsx';
import { Checkers } from './Checkers.tsx';
import { Dots } from './Dots.tsx';
import { Draw } from './Draw.tsx';
import { FindMatch } from './FindMatch.tsx';
import { FourInARow } from './FourInARow.tsx';
import { Gomoku } from './Gomoku.tsx';
import { Jigsaw } from './Jigsaw.tsx';
import { Mancala } from './Mancala.tsx';
import { OddOneOut } from './OddOneOut.tsx';
import { Quiz } from './Quiz.tsx';
import { Reversi } from './Reversi.tsx';
import { SeaBattle } from './SeaBattle.tsx';
import { TicTacToe } from './TicTacToe.tsx';

/** Map of game id → React component. Add one line per game (keep alphabetical to ease merges). */
export const GAME_COMPONENTS: Record<string, GameComponent> = {
  boomtown: Boomtown,
  checkers: Checkers,
  dots: Dots,
  draw: Draw,
  findmatch: FindMatch,
  fourinarow: FourInARow,
  gomoku: Gomoku,
  jigsaw: Jigsaw,
  mancala: Mancala,
  oddoneout: OddOneOut,
  quiz: Quiz,
  reversi: Reversi,
  seabattle: SeaBattle,
  tictactoe: TicTacToe,
};
