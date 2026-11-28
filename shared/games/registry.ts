import type { GameMeta, GameModule } from './types.ts';
import { backgammon } from './backgammon.ts';
import { bingo } from './bingo.ts';
import { blackjack } from './blackjack.ts';
import { blastzone } from './blastzone.ts';
import { boomtown } from './boomtown.ts';
import { checkers } from './checkers.ts';
import { chess } from './chess.ts';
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
import { snakes } from './snakes.ts';
import { tictactoe } from './tictactoe.ts';
import { tierclash } from './tierclash.ts';
import { trails } from './trails.ts';
import { withTurnTimer } from './turntimer.ts';
import { yacht } from './yacht.ts';

/**
 * All playable games, in lobby display order (imports above stay alphabetical).
 * Games with a `turnTimer` spec get the optional turn timer (see turntimer.ts).
 */
export const GAMES: GameModule[] = ([
  // Party games for the whole group
  jigsaw,
  draw,
  oddoneout,
  quiz,
  findmatch,
  mindmeld,
  onascale,
  letterdash,
  emojiriddle,
  fakeout,
  tierclash,
  nightfall,
  bingo,
  // Real-time arcade
  trails,
  blastzone,
  // Board & dice
  ludo,
  boomtown,
  snakes,
  yacht,
  liarsdice,
  // Cards
  gofish,
  rummy,
  president,
  poker,
  crazyeights,
  hearts,
  blackjack,
  memory,
  // Two-player classics
  chess,
  checkers,
  backgammon,
  fourinarow,
  tictactoe,
  dots,
  reversi,
  gomoku,
  mancala,
  morris,
  seabattle,
] as GameModule[]).map((g) => withTurnTimer(g));

export const GAME_BY_ID: Record<string, GameModule> = Object.fromEntries(GAMES.map((g) => [g.meta.id, g]));

export const GAME_METAS: GameMeta[] = GAMES.map((g) => g.meta);

export function defaultOptions(meta: GameMeta): Record<string, string | number> {
  return Object.fromEntries((meta.options ?? []).map((o) => [o.key, o.default]));
}
