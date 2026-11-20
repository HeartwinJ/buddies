import type { ActionReturn, GameEvent, GameModule, PlayerId, SelectOption } from './types.ts';
import { isError } from './types.ts';

/**
 * Turn timers for turn-based games, built on the GameModule timer hooks (nextTick / tick).
 *
 * A game opts in by giving its module a `turnTimer` spec (who we're waiting on + what to do on timeout);
 * the registry wraps it with withTurnTimer(), which adds a "Turn timer" lobby option (default Off). When the
 * option is on, the clock lives in the game state under `turnClock` and restarts whenever the awaited player
 * or decision key changes. When it runs out, the game's `timeout` plays a default move for that player.
 * With the option Off the wrapper adds nothing to the state or the views, so behaviour is unchanged.
 *
 * Away players: after AWAY_AFTER timeouts in a row a player is marked away and gets only AWAY_LIMIT_MS per
 * turn until they act again; a disconnected player gets the short limit too. Any successful action by a
 * player clears their strikes.
 */

export const TURN_TIMER_KEY = 'turnTimer';
/** Seconds per turn offered in the lobby (0 = off). */
export const TURN_TIMER_CHOICES = [0, 30, 60, 90, 120];
/** Consecutive timeouts before a player is treated as away. */
export const AWAY_AFTER = 3;
/** Time limit per turn for away / disconnected players. */
export const AWAY_LIMIT_MS = 10_000;
/** A tick this early (ms) still counts (timers can fire a hair early). */
const SLACK = 50;

/** Wall-clock source for deadlines set inside action(); tests may replace `turnClockTime.now`. */
export const turnClockTime = { now: () => Date.now() };

export function turnTimerOption(): SelectOption {
  return {
    key: TURN_TIMER_KEY,
    label: 'Turn timer',
    type: 'select',
    choices: TURN_TIMER_CHOICES.map((v) => ({ value: v, label: v === 0 ? 'Off' : v < 120 ? `${v} seconds` : `${v / 60} minutes` })),
    default: 0,
  };
}

/** The per-turn limit in ms chosen in the lobby options (0 = off). */
export function turnTimerMs(options: Record<string, string | number> | undefined): number {
  const v = Number(options?.[TURN_TIMER_KEY]);
  return TURN_TIMER_CHOICES.includes(v) ? v * 1000 : 0;
}

export interface TurnClock {
  /** Full limit per turn (ms). */
  ms: number;
  player: PlayerId | null;
  key: string | null;
  /** Epoch ms when the current player runs out of time (null = not waiting on anyone). */
  deadline: number | null;
  /** The limit used for the current turn (shorter for away / disconnected players). */
  limit: number;
  /** Consecutive timeouts per player. */
  strikes: Record<PlayerId, number>;
  away: PlayerId[];
  offline: PlayerId[];
  /** The last timeout: who, and a counter so clients can react once. */
  lapsed: { player: PlayerId; n: number } | null;
}

/** What clients see (added to the game's view as `turnClock`). */
export interface TurnClockView {
  player: PlayerId | null;
  deadline: number | null;
  limit: number;
  away: PlayerId[];
  lapsed: { player: PlayerId; n: number } | null;
}

type Clocked = { turnClock?: TurnClock };
const clockOf = (s: unknown): TurnClock | undefined => (s && typeof s === 'object' ? (s as Clocked).turnClock : undefined);

/** Re-reads who the game is waiting on and restarts the countdown if that changed. */
function refresh<S>(spec: NonNullable<GameModule<S>['turnTimer']>, mod: GameModule<S>, s: S, now: number) {
  const c = clockOf(s);
  if (!c) return;
  const w = mod.result(s) ? null : spec.waiting(s);
  if (!w) {
    c.player = c.key = c.deadline = null;
    return;
  }
  if (w.player === c.player && w.key === c.key) return;
  c.player = w.player;
  c.key = w.key;
  c.limit = c.away.includes(w.player) || c.offline.includes(w.player) ? Math.min(c.ms, AWAY_LIMIT_MS) : c.ms;
  c.deadline = now + c.limit;
}

/** Applies a hook's outcome and refreshes the clock. */
function after<S>(mod: GameModule<S>, r: ActionReturn<S>, now: number): ActionReturn<S> {
  if (!isError(r) && mod.turnTimer) refresh(mod.turnTimer, mod, r.state, now);
  return r;
}

/** Puts a fresh turn clock of `ms` per turn on a game state (setup does this; tests use it on hand-built states). */
export function startTurnClock<S>(mod: GameModule<S, any, any>, s: S, ms: number, now = turnClockTime.now()): S {
  if (!mod.turnTimer || !s || typeof s !== 'object') return s;
  (s as Clocked).turnClock = { ms, player: null, key: null, deadline: null, limit: ms, strikes: {}, away: [], offline: [], lapsed: null };
  refresh(mod.turnTimer, mod, s, now);
  return s;
}

/** The turn clock on a game state (undefined when the timer is off). */
export const turnClockOf = (s: unknown): TurnClock | undefined => clockOf(s);

/**
 * Wraps a module that has a `turnTimer` spec (others are returned unchanged): adds the lobby option and
 * runs the clock through setup / action / hooks / nextTick / tick, and exposes it in views as `turnClock`.
 */
export function withTurnTimer<S, A, V>(mod: GameModule<S, A, V>): GameModule<S, A, V> {
  const spec = mod.turnTimer;
  if (!spec) return mod;
  const wrapped: GameModule<S, A, V> = {
    ...mod,
    meta: { ...mod.meta, options: [...(mod.meta.options ?? []), turnTimerOption()] },

    setup(ctx) {
      const s = mod.setup(ctx);
      const ms = turnTimerMs(ctx.options);
      if (ms > 0) startTurnClock(mod, s, ms);
      return s;
    },

    action(s, pid, a, random, ctx) {
      const r = mod.action(s, pid, a, random, ctx);
      const c = clockOf(s);
      if (!isError(r) && c) {
        // Acting shows they're here: clear their strikes and away flag.
        delete c.strikes[pid];
        c.away = c.away.filter((x) => x !== pid);
        refresh(spec, mod, r.state, turnClockTime.now());
      }
      return r;
    },

    view(s, pid) {
      const v = mod.view(s, pid);
      const c = clockOf(s);
      if (!c || !v || typeof v !== 'object') return v;
      const tc: TurnClockView = { player: c.player, deadline: c.deadline, limit: c.limit, away: c.away, lapsed: c.lapsed };
      return { ...v, turnClock: tc };
    },

    playerDisconnected(s, pid) {
      const c = clockOf(s);
      if (c && !c.offline.includes(pid)) {
        c.offline.push(pid);
        // Don't keep everyone waiting for the full limit on someone who's gone.
        if (c.player === pid && c.deadline != null) {
          const now = turnClockTime.now();
          c.deadline = Math.min(c.deadline, now + AWAY_LIMIT_MS);
          c.limit = Math.min(c.limit, AWAY_LIMIT_MS);
        }
      }
      return mod.playerDisconnected ? after(mod, mod.playerDisconnected(s, pid), turnClockTime.now()) : { state: s };
    },

    playerReconnected(s, pid) {
      const c = clockOf(s);
      if (c) c.offline = c.offline.filter((x) => x !== pid);
      return mod.playerReconnected ? after(mod, mod.playerReconnected(s, pid), turnClockTime.now()) : { state: s };
    },

    nextTick(s) {
      const inner = mod.nextTick?.(s) ?? null;
      const d = clockOf(s)?.deadline ?? null;
      if (inner == null) return d;
      return d == null ? inner : Math.min(inner, d);
    },

    tick(s, now, random) {
      let state = s;
      let changed = false;
      let skipView = true;
      const events: GameEvent[] = [];
      const take = (r: ActionReturn<S>) => {
        if (isError(r)) return false;
        state = r.state;
        changed = true;
        if (!r.skipView) skipView = false;
        if (r.events) events.push(...r.events);
        return true;
      };
      // The game's own timers (reveals, auctions, hand breaks…) first.
      const inner = mod.nextTick?.(state) ?? null;
      if (inner != null && now >= inner - SLACK && mod.tick) take(mod.tick(state, now, random));
      refresh(spec, mod, state, now);
      const c = clockOf(state);
      if (c?.player && c.deadline != null && now >= c.deadline - SLACK) {
        const pid = c.player;
        if (take(spec.timeout(state, pid, random))) {
          skipView = false;
          const strikes = (c.strikes[pid] ?? 0) + 1;
          c.strikes[pid] = strikes;
          if (strikes >= AWAY_AFTER && !c.away.includes(pid)) c.away.push(pid);
          c.lapsed = { player: pid, n: (c.lapsed?.n ?? 0) + 1 };
          refresh(spec, mod, state, now);
        } else {
          // No default move possible: stop the clock for this decision rather than retrying forever.
          c.deadline = null;
          changed = true;
          skipView = false;
        }
      }
      if (!changed) return { error: 'Nothing to do' };
      return { state, events: events.length ? events : undefined, skipView };
    },
  };
  if (mod.playerJoined) wrapped.playerJoined = (s, pid) => after(mod, mod.playerJoined!(s, pid), turnClockTime.now());
  if (mod.playerLeft) {
    wrapped.playerLeft = (s, pid) => {
      const c = clockOf(s);
      if (c) {
        c.away = c.away.filter((x) => x !== pid);
        c.offline = c.offline.filter((x) => x !== pid);
      }
      return after(mod, mod.playerLeft!(s, pid), turnClockTime.now());
    };
  }
  return wrapped;
}
