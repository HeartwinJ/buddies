import type { GameMeta, GameModule } from './types.ts';
import { bingo } from './bingo.ts';
import { blackjack } from './blackjack.ts';
import { backgammon } from './backgammon.ts';
import { boomtown } from './boomtown.ts';
import { checkers } from './checkers.ts';
import { chess } from './chess.ts';
import { crazyeights } from './crazyeights.ts';
import { dots } from './dots.ts';
import { draw } from './draw.ts';
import { fakeout } from './fakeout.ts';
import { emojiriddle } from './emojiriddle.ts';
import { findmatch } from './findmatch.ts';
import { fourinarow } from './fourinarow.ts';
import { gofish } from './gofish.ts';
import { gomoku } from './gomoku.ts';
import { hearts } from './hearts.ts';
import { jigsaw } from './jigsaw.ts';
import { liarsdice } from './liarsdice.ts';
import { letterdash } from './letterdash.ts';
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
import { withTurnTimer } from './turntimer.ts';
import { yacht } from './yacht.ts';

/**
 * All playable games, in lobby display order (imports above stay alphabetical).
 * Games with a `turnTimer` spec get the optional turn timer (see turntimer.ts).
 */
export const GAMES: GameModule[] = ([
  jigsaw,
  draw,
  oddoneout,
  quiz,
  findmatch,
  ludo,
  boomtown,
  gofish,
  rummy,
  president,
  poker,
  fourinarow,
  tictactoe,
  dots,
  reversi,
  gomoku,
  mancala,
  seabattle,
  checkers,
  memory,
  snakes,
  mindmeld,
  onascale,
  chess,
  morris,
  liarsdice,
  crazyeights,
  nightfall,
  bingo,
  fakeout,
  tierclash,
  hearts,
  blackjack,
  backgammon,
  yacht,
  letterdash,
  emojiriddle,
] as GameModule[]).map((g) => withTurnTimer(g));

export const GAME_BY_ID: Record<string, GameModule> = Object.fromEntries(GAMES.map((g) => [g.meta.id, g]));

export const GAME_METAS: GameMeta[] = GAMES.map((g) => g.meta);

export function defaultOptions(meta: GameMeta): Record<string, string | number> {
  return Object.fromEntries((meta.options ?? []).map((o) => [o.key, o.default]));
}
