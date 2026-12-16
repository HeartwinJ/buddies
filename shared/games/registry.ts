import type { GameMeta, GameModule } from './types.ts';
import { backgammon } from './backgammon.ts';
import { bingo } from './bingo.ts';
import { blackjack } from './blackjack.ts';
import { blastzone } from './blastzone.ts';
import { boomtown } from './boomtown.ts';
import { checkers } from './checkers.ts';
import { chess } from './chess.ts';
import { codewords } from './codewords.ts';
import { cornerstone } from './cornerstone.ts';
import { crazyeights } from './crazyeights.ts';
import { dots } from './dots.ts';
import { draw } from './draw.ts';
import { emojiriddle } from './emojiriddle.ts';
import { fakeout } from './fakeout.ts';
import { findmatch } from './findmatch.ts';
import { fourinarow } from './fourinarow.ts';
import { gofish } from './gofish.ts';
import { gomoku } from './gomoku.ts';
import { hearts } from './hearts.ts';
import { jigsaw } from './jigsaw.ts';
import { letterdash } from './letterdash.ts';
import { liarsdice } from './liarsdice.ts';
import { literature } from './literature.ts';
import { ludo } from './ludo.ts';
import { mancala } from './mancala.ts';
import { memory } from './memory.ts';
import { mindmeld } from './mindmeld.ts';
import { morris } from './morris.ts';
import { nightfall } from './nightfall.ts';
import { oddoneout } from './oddoneout.ts';
import { onascale } from './onascale.ts';
import { poker } from './poker.ts';
import { president } from './president.ts';
import { quiz } from './quiz.ts';
import { reversi } from './reversi.ts';
import { rummy } from './rummy.ts';
import { seabattle } from './seabattle.ts';
import { shortfuse } from './shortfuse.ts';
import { snakes } from './snakes.ts';
import { sudoku } from './sudoku.ts';
import { tictactoe } from './tictactoe.ts';
import { tierclash } from './tierclash.ts';
import { trails } from './trails.ts';
import { withTurnTimer } from './turntimer.ts';
import { yacht } from './yacht.ts';

export interface GameGroup {
  id: string;
  label: string;
  games: GameModule[];
}

/**
 * All playable games by kind, in lobby display order (imports above stay alphabetical).
 * Games with a `turnTimer` spec get the optional turn timer (see turntimer.ts).
 */
export const GAME_GROUPS: GameGroup[] = (
  [
    {
      id: 'party',
      label: 'Party',
      games: [jigsaw, sudoku, draw, shortfuse, codewords, oddoneout, quiz, findmatch, mindmeld, onascale, letterdash, emojiriddle, fakeout, tierclash, nightfall, bingo],
    },
    { id: 'arcade', label: 'Arcade', games: [trails, blastzone] },
    { id: 'board', label: 'Board & dice', games: [ludo, boomtown, cornerstone, snakes, yacht, liarsdice] },
    { id: 'cards', label: 'Cards', games: [gofish, literature, rummy, president, poker, crazyeights, hearts, blackjack, memory] },
    {
      id: 'classics',
      label: 'Two-player classics',
      games: [chess, checkers, backgammon, fourinarow, tictactoe, dots, reversi, gomoku, mancala, morris, seabattle],
    },
  ] as { id: string; label: string; games: GameModule[] }[]
).map((g) => ({ ...g, games: g.games.map((m) => withTurnTimer(m)) }));

/** All playable games, in lobby display order. */
export const GAMES: GameModule[] = GAME_GROUPS.flatMap((g) => g.games);

/** Group id for every game id. */
export const GROUP_OF: Record<string, string> = Object.fromEntries(GAME_GROUPS.flatMap((g) => g.games.map((m) => [m.meta.id, g.id])));

export const GAME_BY_ID: Record<string, GameModule> = Object.fromEntries(GAMES.map((g) => [g.meta.id, g]));

export const GAME_METAS: GameMeta[] = GAMES.map((g) => g.meta);

export function defaultOptions(meta: GameMeta): Record<string, string | number> {
  return Object.fromEntries((meta.options ?? []).map((o) => [o.key, o.default]));
}
