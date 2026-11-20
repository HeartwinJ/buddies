import type { GameMeta, GameModule } from './types.ts';
import { checkers } from './checkers.ts';
import { seabattle } from './seabattle.ts';
import { tictactoe } from './tictactoe.ts';

/** All playable games. Add one line per game (keep alphabetical by import name to ease merges). */
export const GAMES: GameModule[] = [
  checkers,
  seabattle,
  tictactoe,
];

export const GAME_BY_ID: Record<string, GameModule> = Object.fromEntries(GAMES.map((g) => [g.meta.id, g]));

export const GAME_METAS: GameMeta[] = GAMES.map((g) => g.meta);

export function defaultOptions(meta: GameMeta): Record<string, string | number> {
  return Object.fromEntries((meta.options ?? []).map((o) => [o.key, o.default]));
}
