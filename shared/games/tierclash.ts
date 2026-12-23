import type { ActionContext, ActionReturn, GameModule, GameResult, PlayerId } from './types.ts';
import { canManage } from '../roles.ts';
import { CATEGORIES } from './tierclash-categories.ts';

/**
 * Tier Clash: a 2–12 player opinion game. Each round everyone privately sorts the same 8 items into tiers
 * S/A/B/C/D. At the reveal you see the group's average tier list next to everyone's own list. You score for
 * agreeing with the others: for each item, the closer your tier is to the average of everyone else's, the more
 * points (3 / 2 / 1 / 0). The single biggest outlier of the round earns its owner the "hottest take" badge.
 *
 * Hidden information: view() only shows your own tiers (and how many items each player has placed) until the
 * reveal.
 */

export const TIERS = ['S', 'A', 'B', 'C', 'D'] as const;
export const ITEMS_PER_ROUND = 8;
/** Unplaced items of a player who placed something count as this tier (B) when time runs out. */
export const DEFAULT_TIER = 2;
/** An outlier needs to be at least this many tiers away from the others to be a "hot take". */
export const HOT_MIN = 2;
export const REVEAL_MS = 30_000;

/** Deadlines need wall-clock time in setup/action/leave hooks; tests may replace `clock.now`. */
export const clock = { now: () => Date.now() };

export type Phase = 'rank' | 'reveal' | 'over';
export type Tier = 0 | 1 | 2 | 3 | 4;

export interface HotTake {
  player: PlayerId;
  item: number;
  tier: number;
  /** Everyone else's average tier for that item. */
  others: number;
}

export interface RoundResult {
  /** Players whose lists counted (placed at least one item), in seat order. */
  counted: PlayerId[];
  /** Final lists (unplaced items filled with DEFAULT_TIER). */
  lists: Record<PlayerId, number[]>;
  /** Everyone's average tier per item (0 = S … 4 = D), rounded to 2 decimals. */
  avg: number[];
  points: Record<PlayerId, number>;
  hot: HotTake | null;
}

export interface RoundSummary {
  round: number;
  category: string;
  hot: { player: PlayerId; item: string; tier: number } | null;
  points: Record<PlayerId, number>;
}

interface Round {
  cat: number;
  order: PlayerId[];
  tiers: Record<PlayerId, (number | null)[]>;
  locked: PlayerId[];
  ready: PlayerId[];
  result: RoundResult | null;
}

export interface TierState {
  rounds: number;
  rankMs: number;
  players: PlayerId[];
  waiting: PlayerId[];
  scores: Record<PlayerId, number>;
  badges: Record<PlayerId, number>;
  used: number[];
  round: number;
  phase: Phase;
  deadline: number | null;
  phaseMs: number;
  r: Round;
  history: RoundSummary[];
  endedEarly: boolean;
}

export type TierAction =
  | { type: 'place'; item: number; tier: number | null }
  | { type: 'lock'; locked?: boolean }
  | { type: 'ready'; ready?: boolean }
  | { type: 'skip' };

export interface TierView {
  phase: Phase;
  round: number;
  rounds: number;
  deadline: number | null;
  phaseMs: number;
  role: 'player' | 'waiting' | 'spectator';
  category: string;
  items: string[];
  order: PlayerId[];
  waiting: PlayerId[];
  /** Your own tiers (null = not placed yet). Null for non-players. */
  mine: (number | null)[] | null;
  /** How many items each player has placed (not where). */
  placed: Record<PlayerId, number>;
  locked: PlayerId[];
  ready: PlayerId[];
  /** Reveal only. */
  result: RoundResult | null;
  scores: Record<PlayerId, number>;
  badges: Record<PlayerId, number>;
  history: RoundSummary[];
  endedEarly: boolean;
}

// ---------- helpers ----------

const num = (v: unknown, choices: number[], d: number) => (choices.includes(Number(v)) ? Number(v) : d);
const allIn = (list: PlayerId[], everyone: PlayerId[]) => everyone.length > 0 && everyone.every((p) => list.includes(p));
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Points for one item, by distance (in tiers) from the others' average. */
export function itemPoints(diff: number): number {
  if (diff < 0.5) return 3;
  if (diff < 1.5) return 2;
  if (diff < 2.5) return 1;
  return 0;
}

/** Score a round: each player against the average of everyone else; find the hottest take. */
export function scoreRound(order: PlayerId[], tiers: Record<PlayerId, (number | null)[]>, nItems: number): RoundResult {
  const counted = order.filter((p) => (tiers[p] ?? []).some((t) => t != null));
  const lists: Record<PlayerId, number[]> = {};
  for (const p of counted) lists[p] = Array.from({ length: nItems }, (_, i) => tiers[p][i] ?? DEFAULT_TIER);
  const sum = Array.from({ length: nItems }, (_, i) => counted.reduce((n, p) => n + lists[p][i], 0));
  const avg = sum.map((s) => (counted.length ? round2(s / counted.length) : DEFAULT_TIER));
  const points: Record<PlayerId, number> = Object.fromEntries(order.map((p) => [p, 0]));
  let hot: HotTake | null = null;
  let hotDiff = HOT_MIN - 1e-9;
  if (counted.length >= 2) {
    for (const p of counted) {
      for (let i = 0; i < nItems; i++) {
        const others = (sum[i] - lists[p][i]) / (counted.length - 1);
        const diff = Math.abs(lists[p][i] - others);
        points[p] += itemPoints(diff);
        if (diff > hotDiff) {
          hotDiff = diff;
          hot = { player: p, item: i, tier: lists[p][i], others: round2(others) };
        }
      }
    }
  }
  return { counted, lists, avg, points, hot };
}

function chooseCategory(s: TierState, random: () => number): number {
  let pool = CATEGORIES.map((_, i) => i).filter((i) => !s.used.includes(i));
  if (pool.length === 0) {
    s.used = [];
    pool = CATEGORIES.map((_, i) => i);
  }
  const i = pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
  s.used.push(i);
  return i;
}

function setPhase(s: TierState, phase: Phase, ms: number, now: number) {
  s.phase = phase;
  s.phaseMs = ms;
  s.deadline = phase === 'over' ? null : now + ms;
}

function startRound(s: TierState, random: () => number, now: number) {
  s.round++;
  s.r = {
    cat: chooseCategory(s, random),
    order: [...s.players],
    tiers: Object.fromEntries(s.players.map((p) => [p, Array(ITEMS_PER_ROUND).fill(null)])),
    locked: [],
    ready: [],
    result: null,
  };
  for (const p of s.players) {
    s.scores[p] ??= 0;
    s.badges[p] ??= 0;
  }
  setPhase(s, 'rank', s.rankMs, now);
}

function finishRound(s: TierState, now: number) {
  const r = s.r;
  const res = scoreRound(r.order, r.tiers, ITEMS_PER_ROUND);
  r.result = res;
  for (const [p, n] of Object.entries(res.points)) s.scores[p] = (s.scores[p] ?? 0) + n;
  if (res.hot) s.badges[res.hot.player] = (s.badges[res.hot.player] ?? 0) + 1;
  const cat = CATEGORIES[r.cat];
  s.history.push({
    round: s.round,
    category: cat.name,
    hot: res.hot ? { player: res.hot.player, item: cat.items[res.hot.item], tier: res.hot.tier } : null,
    points: { ...res.points },
  });
  r.ready = [];
  setPhase(s, 'reveal', REVEAL_MS, now);
}

function endGame(s: TierState, early: boolean) {
  if (early) s.endedEarly = true;
  setPhase(s, 'over', 0, 0);
}

function nextRound(s: TierState, random: () => number, now: number) {
  s.players = [...s.players, ...s.waiting.filter((p) => !s.players.includes(p))];
  s.waiting = [];
  if (s.players.length < 2) return endGame(s, s.round < s.rounds);
  if (s.round >= s.rounds) return endGame(s, false);
  startRound(s, random, now);
}

// ---------- module ----------

export const tierclash: GameModule<TierState, TierAction, TierView> = {
  meta: {
    id: 'tierclash',
    name: 'Tier Clash',
    description: 'Sort 8 things from S to D in secret, then see who agrees with the group — and who has the hottest take.',
    icon: '🏆',
    minPlayers: 2,
    maxPlayers: 12,
    joinMidGame: true,
    options: [
      {
        key: 'rounds',
        label: 'Rounds',
        type: 'select',
        choices: [
          { value: 3, label: '3' },
          { value: 5, label: '5' },
          { value: 8, label: '8' },
        ],
        default: 5,
      },
      {
        key: 'rankSecs',
        label: 'Ranking time',
        type: 'select',
        choices: [
          { value: 60, label: '60s' },
          { value: 90, label: '90s' },
          { value: 120, label: '120s' },
        ],
        default: 90,
      },
    ],
  },

  setup({ players, options, random, previous }) {
    const prev = previous as Partial<TierState> | undefined;
    const s: TierState = {
      rounds: num(options.rounds, [3, 5, 8], 5),
      rankMs: num(options.rankSecs, [60, 90, 120], 90) * 1000,
      players: [...players],
      waiting: [],
      scores: Object.fromEntries(players.map((p) => [p, 0])),
      badges: Object.fromEntries(players.map((p) => [p, 0])),
      used: Array.isArray(prev?.used) ? prev.used.filter((i) => Number.isInteger(i) && i >= 0 && i < CATEGORIES.length) : [],
      round: 0,
      phase: 'rank',
      deadline: null,
      phaseMs: 0,
      r: undefined as unknown as Round,
      history: [],
      endedEarly: false,
    };
    startRound(s, random, clock.now());
    return s;
  },

  action(s, pid, a, random, ctx?: ActionContext): ActionReturn<TierState> {
    if (s.phase === 'over') return { error: 'The game is over' };
    const now = clock.now();
    const r = s.r;
    const inRound = r.order.includes(pid);
    switch (a?.type) {
      case 'place': {
        if (s.phase !== 'rank') return { error: 'Ranking is over' };
        if (!inRound) return { error: 'You’re not in this round' };
        if (r.locked.includes(pid)) return { error: 'Unlock your list to change it' };
        const item = a.item;
        if (!Number.isInteger(item) || item < 0 || item >= ITEMS_PER_ROUND) return { error: 'Unknown item' };
        const tier = a.tier;
        if (tier !== null && (!Number.isInteger(tier) || tier < 0 || tier >= TIERS.length)) return { error: 'Unknown tier' };
        r.tiers[pid][item] = tier;
        return { state: s };
      }
      case 'lock': {
        if (s.phase !== 'rank') return { error: 'Ranking is over' };
        if (!inRound) return { error: 'You’re not in this round' };
        const want = a.locked ?? !r.locked.includes(pid);
        if (want && r.tiers[pid].some((t) => t == null)) return { error: 'Place every item first' };
        r.locked = r.locked.filter((p) => p !== pid);
        if (want) r.locked.push(pid);
        if (allIn(r.locked, r.order)) finishRound(s, now);
        return { state: s };
      }
      case 'ready': {
        if (s.phase !== 'reveal') return { error: 'Nothing to get ready for' };
        if (!inRound) return { error: 'You’re not in this round' };
        const want = a.ready ?? !r.ready.includes(pid);
        r.ready = r.ready.filter((p) => p !== pid);
        if (want) r.ready.push(pid);
        if (allIn(r.ready, r.order)) nextRound(s, random, now);
        return { state: s };
      }
      case 'skip': {
        if (!canManage(ctx, pid)) return { error: 'Only the host can skip' };
        if (s.phase === 'rank') finishRound(s, now);
        else nextRound(s, random, now);
        return { state: s };
      }
      default:
        return { error: 'Unknown action' };
    }
  },

  view(s, pid): TierView {
    const r = s.r;
    const role: TierView['role'] = pid && r.order.includes(pid) ? 'player' : pid && s.waiting.includes(pid) ? 'waiting' : 'spectator';
    const cat = CATEGORIES[r.cat];
    const res = s.phase === 'rank' ? null : r.result;
    return {
      phase: s.phase,
      round: s.round,
      rounds: s.rounds,
      deadline: s.deadline,
      phaseMs: s.phaseMs,
      role,
      category: cat.name,
      items: [...cat.items],
      order: [...r.order],
      waiting: [...s.waiting],
      mine: role === 'player' ? [...r.tiers[pid!]] : null,
      placed: Object.fromEntries(r.order.map((p) => [p, r.tiers[p].filter((t) => t != null).length])),
      locked: [...r.locked],
      ready: [...r.ready],
      result: res
        ? {
            counted: [...res.counted],
            lists: Object.fromEntries(Object.entries(res.lists).map(([p, l]) => [p, [...l]])),
            avg: [...res.avg],
            points: { ...res.points },
            hot: res.hot ? { ...res.hot } : null,
          }
        : null,
      scores: { ...s.scores },
      badges: { ...s.badges },
      history: s.history.map((h) => ({ ...h, hot: h.hot ? { ...h.hot } : null, points: { ...h.points } })),
      endedEarly: s.endedEarly,
    };
  },

  result(s): GameResult | null {
    if (s.phase !== 'over') return null;
    const ranked = [...s.players, ...s.waiting];
    if (ranked.length === 0) return { winners: [], draw: true, summary: 'Everyone left' };
    const best = Math.max(...ranked.map((p) => s.scores[p] ?? 0));
    const winners = ranked.filter((p) => (s.scores[p] ?? 0) === best);
    const pts = `${best} point${best === 1 ? '' : 's'}`;
    const early = s.endedEarly ? ' (too few players left)' : '';
    if (winners.length === ranked.length && ranked.length > 1) return { winners: [], draw: true, summary: `Perfect harmony — everyone tied on ${pts}${early}` };
    return { winners, summary: `${winners.length > 1 ? 'Shared top score' : 'Most in tune with the group'}: ${pts}${early}` };
  },

  playerJoined(s, pid) {
    if (s.phase === 'over' || s.players.includes(pid) || s.waiting.includes(pid)) return { state: s };
    s.waiting.push(pid);
    s.scores[pid] ??= 0;
    s.badges[pid] ??= 0;
    return { state: s };
  },

  playerLeft(s, pid) {
    s.waiting = s.waiting.filter((p) => p !== pid);
    const wasPlayer = s.players.includes(pid);
    s.players = s.players.filter((p) => p !== pid);
    if (s.phase === 'over' || !wasPlayer) return { state: s };
    const now = clock.now();
    if (s.players.length + s.waiting.length < 2) {
      endGame(s, true);
      return { state: s };
    }
    const r = s.r;
    if (!r.order.includes(pid)) return { state: s };
    r.order = r.order.filter((p) => p !== pid);
    r.locked = r.locked.filter((p) => p !== pid);
    r.ready = r.ready.filter((p) => p !== pid);
    if (r.order.length === 0) {
      // Only late joiners left: let the timer start their round right away.
      s.deadline = now;
    } else if (s.phase === 'rank') {
      delete r.tiers[pid];
      if (allIn(r.locked, r.order)) finishRound(s, now);
    } else if (allIn(r.ready, r.order)) {
      s.deadline = now;
    }
    return { state: s };
  },

  nextTick(s) {
    return s.phase === 'over' ? null : s.deadline;
  },

  tick(s, now, random) {
    if (s.phase === 'over' || s.deadline == null) return { error: 'No timer' };
    if (now < s.deadline) return { error: 'Not yet' };
    if (s.phase === 'rank' && s.r.order.length > 0) finishRound(s, now);
    else nextRound(s, random, now);
    return { state: s };
  },
};
