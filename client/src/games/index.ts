import type { GameComponent } from './types.ts';
import { Jigsaw } from './Jigsaw.tsx';
import { TicTacToe } from './TicTacToe.tsx';

/** Map of game id → React component. Add one line per game (keep alphabetical to ease merges). */
export const GAME_COMPONENTS: Record<string, GameComponent> = {
  jigsaw: Jigsaw,
  tictactoe: TicTacToe,
};
