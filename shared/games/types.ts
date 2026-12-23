/**
 * Game plugin interface. Every game is a self-contained module implementing GameModule.
 * The server is authoritative: it calls setup/action/view and broadcasts results.
 * Modules must be deterministic given their inputs (use ctx.random, never Math.random).
 */

import type { RoomRoles } from '../roles.ts';

export type PlayerId = string;

interface GameOptionBase {
  key: string;
  label: string;
  /** Not rendered by the generic lobby controls (a game's own LobbyExtras component handles it). */
  hidden?: boolean;
  /**
   * Only show this option in the lobby while every listed option currently has one of the listed values,
   * e.g. `{ board: ['random'] }`. Hidden options keep their value and are still sent to setup.
   */
  showIf?: Record<string, (string | number)[]>;
}

export interface SelectOption extends GameOptionBase {
  type: 'select';
  choices: { value: string | number; label: string }[];
  default: string | number;
}

/** Free-form string, validated server-side against maxLength and (optionally) a regex pattern. */
export interface TextOption extends GameOptionBase {
  type: 'text';
  default: string;
  maxLength: number;
  /** Regex source the whole value must match, e.g. '^[a-z]+$'. */
  pattern?: string;
  /** Hint shown in the empty lobby field. */
  placeholder?: string;
}

export type GameOption = SelectOption | TextOption;

/** Returns the validated value for an option, or undefined if `v` is not acceptable. */
export function validOptionValue(o: GameOption, v: unknown): string | number | undefined {
  if (o.type === 'select') return o.choices.find((c) => c.value === v)?.value;
  if (typeof v !== 'string' || v.length > o.maxLength) return undefined;
  if (o.pattern && !new RegExp(o.pattern).test(v)) return undefined;
  return v;
}

/** Whether the lobby shows option `o`, given the room's current option values (see `showIf`). */
export function optionShown(o: GameOption, values: Record<string, string | number>): boolean {
  if (o.hidden) return false;
  return Object.entries(o.showIf ?? {}).every(([key, allowed]) => allowed.includes(values[key]));
}

export interface GameMeta {
  id: string;
  name: string;
  description: string;
  /** Emoji used as the card icon in the lobby. */
  icon: string;
  minPlayers: number;
  maxPlayers: number;
  options?: GameOption[];
  /** Players who join mid-game get added via playerJoined (e.g. co-op jigsaw). Otherwise they spectate. */
  joinMidGame?: boolean;
  /**
   * With joinMidGame: what happens to people who arrive mid-game. 'play' (default) seats them via playerJoined;
   * 'watch' leaves them as spectators until the next game (for games that only use joinMidGame so a leaver is
   * dropped via playerLeft instead of stopping the game, e.g. Boomtown).
   */
  lateJoiners?: 'play' | 'watch';
  /** With joinMidGame: the game goes on however many players leave, so removing someone needs no warning. */
  outlivesPlayers?: boolean;
  /** Ended games of this type keep their room alive longer and may be snapshotted to disk. */
  persistent?: boolean;
}

export interface SetupContext {
  /** Seated players in turn order. Rotated on each rematch so the starter alternates. */
  players: PlayerId[];
  options: Record<string, string | number>;
  random: () => number;
  /** On a rematch: the previous game's final state (same module), e.g. to avoid repeating content. */
  previous?: unknown;
}

export interface GameResult {
  /** Winning player ids; empty with draw=true for a draw. Co-op wins list everyone; a lost co-op game has no
   *  winners and no draw (shown as "Game over" with the summary). */
  winners: PlayerId[];
  draw?: boolean;
  /** Short human-readable line, e.g. "Four in a row!" */
  summary?: string;
}

/** Targeted one-off message for clients, delivered as the `game:event` socket event. */
export interface GameEvent {
  to: 'all' | 'others' | PlayerId;
  data: unknown;
}

export interface ActionOutcome<S> {
  state: S;
  events?: GameEvent[];
  /** Skip re-sending full views (for high-frequency actions like dragging). Default false. */
  skipView?: boolean;
}

export type ActionReturn<S> = ActionOutcome<S> | { error: string };

/** Room facts an action may need. For host-only controls such as "skip the timer", check `canManage(ctx, playerId)`. */
export interface ActionContext extends RoomRoles {}

export interface GameModule<S = any, A = any, V = any> {
  meta: GameMeta;
  setup(ctx: SetupContext): S;
  /** Apply a player's action. May mutate and return the same state object. */
  action(state: S, playerId: PlayerId, action: A, random: () => number, ctx?: ActionContext): ActionReturn<S>;
  /** What a given player is allowed to see. playerId is null/unseated for spectators. */
  view(state: S, playerId: PlayerId | null): V;
  result(state: S): GameResult | null;
  /** Optional hooks. */
  playerJoined?(state: S, playerId: PlayerId): ActionReturn<S>;
  playerLeft?(state: S, playerId: PlayerId): ActionReturn<S>;
  /** A seated player lost their last connection (they keep their seat for a grace period). E.g. release locks. */
  playerDisconnected?(state: S, playerId: PlayerId): ActionReturn<S>;
  /** A seated player who had disconnected is back (still within the grace period). */
  playerReconnected?(state: S, playerId: PlayerId): ActionReturn<S>;
  /**
   * Timers (round countdowns, reveal phases…). After every state change the server asks nextTick(state) for
   * the epoch-ms time at which tick() should run (null = no timer) and schedules exactly one timer.
   * tick() runs with the current time; it returns a new state like action() (events/skipView allowed).
   * Store deadlines in state as epoch ms; clients render countdowns with useCountdown() (client/src/games/common.tsx).
   */
  nextTick?(state: S): number | null;
  tick?(state: S, now: number, random: () => number): ActionReturn<S>;
  /**
   * Optional per-turn time limit (see turntimer.ts). When present, the registry wraps the module with
   * withTurnTimer(): a "Turn timer" lobby option is added (default Off) and, when it's on, the player being
   * waited on gets a countdown; when it runs out `timeout` plays a sensible default move for them.
   */
  turnTimer?: TurnTimerSpec<S>;
}

export interface TurnTimerSpec<S> {
  /**
   * Who the game is waiting on right now, or null (game over, simultaneous / already-timed phases…).
   * `key` identifies the decision: the countdown restarts whenever the player or the key changes.
   */
  waiting(state: S): { player: PlayerId; key: string } | null;
  /** The player ran out of time: make a fair default move for them (e.g. roll, check/fold, pass, random legal play). */
  timeout(state: S, player: PlayerId, random: () => number): ActionReturn<S>;
}

export function isError<S>(r: ActionReturn<S>): r is { error: string } {
  return 'error' in r;
}
