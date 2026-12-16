import type { ActionReturn, GameEvent, GameModule, PlayerId } from './types.ts';
import { FUSE_CATEGORIES, category } from './shortfuse-categories.ts';
import { match, normalize, type Compiled, type Tier } from './shortfuse-match.ts';

/**
 * Short Fuse: name things in a category.
 *
 * Fuse (2+ players, default): one player holds the fuse. Type an answer that fits the category and hasn't been
 * said yet to pass it on to the next player. The fuse burns for a hidden time; whoever holds it when it pops
 * loses a life and a new category comes up. Last one with lives left wins. Naming the category's hidden gem
 * wins a life back.
 *
 * Deep Dive (1+ players): everyone gets the same category and a minute to name as many answers as they can.
 * Rarer answers score more, an answer nobody else found scores a bonus point, and the hidden gem is worth 10.
 * Answers that aren't on the list go to a quick vote. Highest total after the last round wins.
 */

export const clock = { now: () => Date.now() };

export const INTRO_MS = 3_000;
export const POP_MS = 4_000;
/** A pass never leaves the next player less than this long. */
export const FUSE_FLOOR_MS = 5_000;
export const FUSES = {
  short: [6_000, 15_000],
  normal: [10_000, 25_000],
  long: [15_000, 40_000],
} as const;
export const REVIEW_MS = 40_000;
export const RESULTS_MS = 12_000;
export const GEM_POINTS = 10;
export const UNIQUE_BONUS = 1;
export const MAX_TEXT = 40;
export const MAX_UNLISTED = 20;

export type Mode = 'fuse' | 'dive';
export type Phase = 'intro' | 'play' | 'pop' | 'review' | 'results' | 'over';

export interface Said {
  /** Answer id within the category, or -1 for an unlisted answer accepted by vote. */
  id: number;
  text: string;
  tier: Tier;
  by: PlayerId;
  gem: boolean;
}

export interface Unlisted {
  text: string;
  /** Who voted to accept it. */
  yes: PlayerId[];
}

export interface FuseState {
  mode: Mode;
  phase: Phase;
  players: PlayerId[];
  /** Fuse with one player: play until you run out of lives (otherwise, last one standing). */
  solo: boolean;
  /** Category ids used this game (and the previous one), so they don't repeat. */
  usedCats: string[];
  cat: string;
  deadline: number | null;
  roundStart: number;

  // ----- fuse -----
  maxLives: number;
  lives: Record<PlayerId, number>;
  holder: PlayerId | null;
  /** When the fuse pops (never sent to clients). */
  fuseEnd: number;
  fuseRange: readonly [number, number];
  said: Said[];
  /** The last pop: who, and the gem they could have found. */
  popped: { player: PlayerId; gem: string; answers: number } | null;
  /** Players knocked out, in order. */
  outOrder: PlayerId[];
  /** Answers each player has passed the fuse with, all game. */
  answered: Record<PlayerId, number>;

  // ----- dive -----
  round: number;
  rounds: number;
  diveMs: number;
  found: Record<PlayerId, Said[]>;
  unlisted: Record<PlayerId, Unlisted[]>;
  ready: PlayerId[];
  scores: Record<PlayerId, number>;
  roundPoints: Record<PlayerId, number>;
}

export type FuseAction =
  | { type: 'answer'; text: string }
  | { type: 'typing'; text: string }
  | { type: 'withdraw'; text: string }
  | { type: 'vote'; owner: PlayerId; text: string; yes: boolean }
  | { type: 'ready' };

export interface FuseView {
  mode: Mode;
  phase: Phase;
  players: PlayerId[];
  catName: string;
  catSize: number;
  deadline: number | null;
  roundStart: number;
  maxLives: number;
  lives: Record<PlayerId, number>;
  holder: PlayerId | null;
  said: Said[];
  popped: { player: PlayerId; gem: string; answers: number } | null;
  outOrder: PlayerId[];
  answered: Record<PlayerId, number>;
  round: number;
  rounds: number;
  /** Dive: your own finds while diving; everyone's once the round is over. */
  found: Record<PlayerId, Said[]>;
  /** Dive: how many answers each player has so far. */
  counts: Record<PlayerId, number>;
  unlisted: Record<PlayerId, Unlisted[]>;
  ready: PlayerId[];
  scores: Record<PlayerId, number>;
  roundPoints: Record<PlayerId, number>;
  /** Dive, after the round: the gem and a few rare answers nobody found. */
  reveal: { gem: string; missed: string[] } | null;
}

const cat = (s: FuseState): Compiled => category(s.cat)!;
const alive = (s: FuseState) => s.players.filter((p) => s.lives[p] > 0);

/** Points for an answer in Deep Dive (before the unique bonus). */
export const tierPoints = (tier: Tier, gem: boolean) => tier + (gem ? GEM_POINTS : 0);

function pickCategory(s: FuseState, random: () => number) {
  let pool = FUSE_CATEGORIES.filter((c) => !s.usedCats.includes(c.id));
  if (!pool.length) {
    s.usedCats = s.usedCats.slice(-1);
    pool = FUSE_CATEGORIES.filter((c) => !s.usedCats.includes(c.id));
  }
  const c = pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
  s.cat = c.id;
  s.usedCats.push(c.id);
}

const fuseLength = (s: FuseState, random: () => number) => s.fuseRange[0] + Math.floor(random() * (s.fuseRange[1] - s.fuseRange[0]));

/** The next player with lives left after `p` in seat order (p itself if nobody else). */
function nextAlive(s: FuseState, p: PlayerId): PlayerId {
  const n = s.players.length;
  const at = s.players.indexOf(p);
  for (let k = 1; k <= n; k++) {
    const q = s.players[(at + k) % n];
    if (s.lives[q] > 0) return q;
  }
  return p;
}

function startIntro(s: FuseState, random: () => number) {
  pickCategory(s, random);
  s.phase = 'intro';
  s.deadline = clock.now() + INTRO_MS;
  s.said = [];
  if (s.mode === 'dive') {
    s.round++;
    s.found = Object.fromEntries(s.players.map((p) => [p, []]));
    s.unlisted = Object.fromEntries(s.players.map((p) => [p, []]));
    s.ready = [];
    s.roundPoints = {};
  }
}

function startPlay(s: FuseState, random: () => number) {
  const now = clock.now();
  s.phase = 'play';
  s.roundStart = now;
  if (s.mode === 'fuse') {
    s.deadline = null;
    s.fuseEnd = now + fuseLength(s, random);
  } else s.deadline = now + s.diveMs;
}

function fuseOver(s: FuseState) {
  const left = alive(s);
  return s.solo ? left.length === 0 : left.length <= 1;
}

function pop(s: FuseState): GameEvent[] {
  const p = s.holder!;
  s.lives[p] = Math.max(0, s.lives[p] - 1);
  if (s.lives[p] === 0) s.outOrder.push(p);
  const c = cat(s);
  s.popped = { player: p, gem: c.answers[c.gem].display, answers: s.said.length };
  s.phase = 'pop';
  s.deadline = clock.now() + POP_MS;
  return [{ to: 'all', data: { t: 'pop', p, out: s.lives[p] === 0 } }];
}

/** Dive: score the round (listed finds, accepted unlisted answers, unique bonus). */
function scoreDive(s: FuseState) {
  const others = s.players.length - 1;
  // Accepted unlisted answers join the finds as uncommon answers.
  for (const p of s.players)
    for (const u of s.unlisted[p] ?? [])
      if (others > 0 && u.yes.length * 2 > others) s.found[p].push({ id: -1, text: u.text, tier: 2, by: p, gem: false });
  const key = (a: Said) => (a.id >= 0 ? `#${a.id}` : `~${normalize(a.text)}`);
  const finders = new Map<string, number>();
  for (const p of s.players) for (const a of s.found[p]) finders.set(key(a), (finders.get(key(a)) ?? 0) + 1);
  for (const p of s.players) {
    let pts = 0;
    for (const a of s.found[p]) pts += tierPoints(a.tier, a.gem) + (others > 0 && finders.get(key(a)) === 1 ? UNIQUE_BONUS : 0);
    s.roundPoints[p] = pts;
    s.scores[p] = (s.scores[p] ?? 0) + pts;
  }
}

function endDive(s: FuseState) {
  const anyUnlisted = s.players.length > 1 && s.players.some((p) => s.unlisted[p]?.length);
  s.ready = [];
  if (anyUnlisted && s.phase === 'play') {
    s.phase = 'review';
    s.deadline = clock.now() + REVIEW_MS;
    return;
  }
  scoreDive(s);
  s.phase = 'results';
  s.deadline = clock.now() + RESULTS_MS;
}

/** Dive: everyone (still here) is ready → move on early. */
function allReady(s: FuseState) {
  return s.players.length > 0 && s.players.every((p) => s.ready.includes(p));
}

export const shortfuse: GameModule<FuseState, FuseAction, FuseView> = {
  meta: {
    id: 'shortfuse',
    name: 'Short Fuse',
    description: 'Name something in the category and pass the fuse before it pops. Or dive for the rarest answers.',
    icon: '🧨',
    minPlayers: 1,
    maxPlayers: 12,
    joinMidGame: true,
    lateJoiners: 'watch',
    options: [
      {
        key: 'mode',
        label: 'Mode',
        type: 'select',
        choices: [
          { value: 'fuse', label: 'Fuse: pass it before it pops' },
          { value: 'dive', label: 'Deep Dive: find the rarest answers' },
        ],
        default: 'fuse',
      },
      {
        key: 'lives',
        label: 'Lives',
        type: 'select',
        choices: [
          { value: 1, label: '1' },
          { value: 2, label: '2' },
          { value: 3, label: '3' },
        ],
        default: 3,
        showIf: { mode: ['fuse'] },
      },
      {
        key: 'fuse',
        label: 'Fuse',
        type: 'select',
        choices: [
          { value: 'short', label: 'Short (6–15 s)' },
          { value: 'normal', label: 'Normal (10–25 s)' },
          { value: 'long', label: 'Long (15–40 s)' },
        ],
        default: 'normal',
        showIf: { mode: ['fuse'] },
      },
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
        showIf: { mode: ['dive'] },
      },
      {
        key: 'time',
        label: 'Time per round',
        type: 'select',
        choices: [
          { value: 45, label: '45 seconds' },
          { value: 60, label: '1 minute' },
          { value: 90, label: '90 seconds' },
        ],
        default: 60,
        showIf: { mode: ['dive'] },
      },
    ],
  },

  setup({ players, options, random, previous }) {
    const mode: Mode = options.mode === 'dive' ? 'dive' : 'fuse';
    const maxLives = [1, 2, 3].includes(Number(options.lives)) ? Number(options.lives) : 3;
    const prev = previous as FuseState | undefined;
    const s: FuseState = {
      mode,
      phase: 'intro',
      players: [...players],
      solo: players.length <= 1,
      usedCats: prev?.usedCats ? [...prev.usedCats] : [],
      cat: '',
      deadline: null,
      roundStart: 0,
      maxLives,
      lives: Object.fromEntries(players.map((p) => [p, maxLives])),
      holder: players[0] ?? null,
      fuseEnd: 0,
      fuseRange: FUSES[options.fuse as keyof typeof FUSES] ?? FUSES.normal,
      said: [],
      popped: null,
      outOrder: [],
      answered: Object.fromEntries(players.map((p) => [p, 0])),
      round: 0,
      rounds: [3, 5, 8].includes(Number(options.rounds)) ? Number(options.rounds) : 5,
      diveMs: ([45, 60, 90].includes(Number(options.time)) ? Number(options.time) : 60) * 1000,
      found: {},
      unlisted: {},
      ready: [],
      scores: Object.fromEntries(players.map((p) => [p, 0])),
      roundPoints: {},
    };
    startIntro(s, random);
    return s;
  },

  action(s, playerId, action) {
    if (s.phase === 'over') return { error: 'Game is over' };
    if (!s.players.includes(playerId)) return { error: 'You are not playing' };
    const text = typeof (action as { text?: unknown })?.text === 'string' ? (action as { text: string }).text.slice(0, MAX_TEXT) : '';

    switch (action?.type) {
      case 'typing': {
        if (s.mode !== 'fuse' || s.phase !== 'play' || s.holder !== playerId) return { state: s, skipView: true };
        return { state: s, skipView: true, events: [{ to: 'others', data: { t: 'typing', p: playerId, text } }] };
      }
      case 'answer': {
        if (s.phase !== 'play') return { error: 'Not now' };
        if (!normalize(text)) return { state: s, skipView: true };
        const c = cat(s);
        const hit = match(c, text);
        if (s.mode === 'fuse') {
          if (s.holder !== playerId) return { error: 'It’s not your fuse' };
          const miss = (why: string): ActionReturn<FuseState> => ({ state: s, skipView: true, events: [{ to: 'all', data: { t: 'miss', p: playerId, text, why } }] });
          if (!hit) return miss('unknown');
          if (s.said.some((a) => a.id === hit.id)) return miss('used');
          const gem = hit.id === c.gem;
          s.said.push({ id: hit.id, text: hit.display, tier: hit.tier, by: playerId, gem });
          s.answered[playerId] = (s.answered[playerId] ?? 0) + 1;
          if (gem && s.lives[playerId] < s.maxLives) s.lives[playerId]++;
          s.holder = nextAlive(s, playerId);
          const now = clock.now();
          s.fuseEnd = Math.max(s.fuseEnd, now + FUSE_FLOOR_MS);
          return { state: s, events: [{ to: 'all', data: { t: 'hit', p: playerId, text: hit.display, tier: hit.tier, gem } }] };
        }
        // Deep Dive.
        const mine = s.found[playerId];
        if (!hit) {
          const list = s.unlisted[playerId];
          const n = normalize(text);
          if (list.some((u) => normalize(u.text) === n)) return { state: s, skipView: true, events: [{ to: playerId, data: { t: 'dup', text } }] };
          if (list.length >= MAX_UNLISTED) return { error: 'That’s enough unlisted answers' };
          list.push({ text: text.trim(), yes: [] });
          return { state: s, events: [{ to: playerId, data: { t: 'unlisted', text: text.trim() } }] };
        }
        if (mine.some((a) => a.id === hit.id)) return { state: s, skipView: true, events: [{ to: playerId, data: { t: 'dup', text: hit.display } }] };
        const gem = hit.id === c.gem;
        mine.push({ id: hit.id, text: hit.display, tier: hit.tier, by: playerId, gem });
        return { state: s, events: [{ to: playerId, data: { t: 'hit', p: playerId, text: hit.display, tier: hit.tier, gem } }] };
      }
      case 'withdraw': {
        if (s.mode !== 'dive' || s.phase !== 'play') return { error: 'Not now' };
        s.unlisted[playerId] = s.unlisted[playerId].filter((u) => u.text !== text);
        return { state: s };
      }
      case 'vote': {
        if (s.phase !== 'review') return { error: 'Not now' };
        const { owner, yes } = action;
        if (owner === playerId) return { error: 'You can’t vote on your own answer' };
        const u = s.unlisted[owner]?.find((x) => x.text === text);
        if (!u) return { error: 'No such answer' };
        u.yes = u.yes.filter((p) => p !== playerId);
        if (yes) u.yes.push(playerId);
        return { state: s };
      }
      case 'ready': {
        if (s.mode !== 'dive' || (s.phase !== 'play' && s.phase !== 'review')) return { error: 'Not now' };
        if (!s.ready.includes(playerId)) s.ready.push(playerId);
        if (allReady(s)) {
          if (s.phase === 'review') {
            s.phase = 'results';
            scoreDive(s);
            s.ready = [];
            s.deadline = clock.now() + RESULTS_MS;
          } else endDive(s);
        }
        return { state: s };
      }
      default:
        return { error: 'Unknown action' };
    }
  },

  view(s, playerId) {
    const c = cat(s);
    const diving = s.mode === 'dive' && s.phase === 'play';
    const found: Record<PlayerId, Said[]> = {};
    const unlisted: Record<PlayerId, Unlisted[]> = {};
    for (const p of s.players) {
      if (!diving || p === playerId) {
        found[p] = s.found[p] ?? [];
        unlisted[p] = s.unlisted[p] ?? [];
      }
    }
    let reveal: FuseView['reveal'] = null;
    if (s.mode === 'dive' && (s.phase === 'results' || s.phase === 'over')) {
      const got = new Set(s.players.flatMap((p) => (s.found[p] ?? []).map((a) => a.id)));
      const missed = c.answers.filter((a) => a.tier === 3 && a.id !== c.gem && !got.has(a.id)).map((a) => a.display);
      reveal = { gem: c.answers[c.gem].display, missed: missed.slice(0, 8) };
    }
    return {
      mode: s.mode,
      phase: s.phase,
      players: s.players,
      catName: c.name,
      catSize: c.answers.length,
      deadline: s.deadline,
      roundStart: s.roundStart,
      maxLives: s.maxLives,
      lives: s.lives,
      holder: s.holder,
      said: s.said,
      popped: s.popped,
      outOrder: s.outOrder,
      answered: s.answered,
      round: s.round,
      rounds: s.rounds,
      found,
      counts: Object.fromEntries(s.players.map((p) => [p, (s.found[p]?.length ?? 0) + (s.unlisted[p]?.length ?? 0)])),
      unlisted,
      ready: s.ready,
      scores: s.scores,
      roundPoints: s.roundPoints,
      reveal,
    };
  },

  result(s) {
    if (s.phase !== 'over') return null;
    if (s.mode === 'fuse') {
      const left = alive(s);
      if (s.solo) {
        const n = s.answered[s.players[0]] ?? 0;
        return { winners: [], summary: `${n} answer${n === 1 ? '' : 's'} before the last pop` };
      }
      if (!left.length) return { winners: [], draw: true, summary: 'Everyone popped' };
      return { winners: left, summary: 'Last one standing' };
    }
    const best = Math.max(0, ...s.players.map((p) => s.scores[p] ?? 0));
    const winners = s.players.filter((p) => (s.scores[p] ?? 0) === best);
    const line = [...s.players]
      .sort((a, b) => (s.scores[b] ?? 0) - (s.scores[a] ?? 0))
      .map((p) => s.scores[p] ?? 0)
      .join(' · ');
    if (s.players.length > 1 && winners.length === s.players.length) return { winners: [], draw: true, summary: `Level on ${best}` };
    return { winners, summary: `${best} point${best === 1 ? '' : 's'}${s.players.length > 1 ? ` · ${line}` : ''}` };
  },

  nextTick(s) {
    if (s.phase === 'over') return null;
    if (s.phase === 'play' && s.mode === 'fuse') return s.fuseEnd;
    return s.deadline;
  },

  tick(s, now, random) {
    switch (s.phase) {
      case 'intro':
        if (now < s.deadline!) return { state: s, skipView: true };
        startPlay(s, random);
        return { state: s };
      case 'play':
        if (s.mode === 'fuse') {
          if (now < s.fuseEnd) return { state: s, skipView: true };
          return { state: s, events: pop(s) };
        }
        if (now < s.deadline!) return { state: s, skipView: true };
        endDive(s);
        return { state: s };
      case 'pop': {
        if (now < s.deadline!) return { state: s, skipView: true };
        if (fuseOver(s)) {
          s.phase = 'over';
          s.deadline = null;
          return { state: s };
        }
        s.holder = nextAlive(s, s.popped!.player);
        startIntro(s, random);
        return { state: s };
      }
      case 'review':
        if (now < s.deadline!) return { state: s, skipView: true };
        scoreDive(s);
        s.ready = [];
        s.phase = 'results';
        s.deadline = now + RESULTS_MS;
        return { state: s };
      default: {
        // results
        if (now < s.deadline!) return { state: s, skipView: true };
        if (s.round >= s.rounds) {
          s.phase = 'over';
          s.deadline = null;
          return { state: s };
        }
        startIntro(s, random);
        return { state: s };
      }
    }
  },

  playerLeft(s, playerId) {
    const wasHolder = s.holder === playerId;
    const next = wasHolder ? nextAlive(s, playerId) : s.holder;
    s.players = s.players.filter((p) => p !== playerId);
    delete s.lives[playerId];
    s.ready = s.ready.filter((p) => p !== playerId);
    for (const list of Object.values(s.unlisted)) for (const u of list) u.yes = u.yes.filter((p) => p !== playerId);
    if (s.phase === 'over') return { state: s };
    if (!s.players.length) {
      s.phase = 'over';
      s.deadline = null;
      return { state: s };
    }
    if (s.mode === 'fuse') {
      s.holder = next === playerId ? (alive(s)[0] ?? null) : next;
      if (fuseOver(s) && s.phase !== 'pop') {
        s.phase = 'over';
        s.deadline = null;
      }
      return { state: s };
    }
    if ((s.phase === 'play' || s.phase === 'review') && allReady(s)) {
      if (s.phase === 'review') {
        scoreDive(s);
        s.ready = [];
        s.phase = 'results';
        s.deadline = clock.now() + RESULTS_MS;
      } else endDive(s);
    }
    return { state: s };
  },
};
