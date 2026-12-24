import type { ActionContext, ActionReturn, GameModule, GameResult, PlayerId } from './types.ts';
import { canManage } from '../roles.ts';

/**
 * Mind Meld: a co-operative word-sync game for 2–12 players.
 * Every round everyone secretly types a word at the same time. When the words are revealed, the group wins if
 * they all typed the same word; otherwise the next round everyone looks for a word that connects the words just
 * revealed, and the chain converges until it melds — or the shared lives run out.
 * Pairs mode (4+ players): players are split into pairs (a triple if the count is odd) that each run their own
 * chain; the game is won when every pair has synced.
 *
 * Hidden information: view() never shows what anyone typed this round until the round resolves (only who has
 * typed something); your own word is shown back to you.
 */

export const REVEAL_MS = 12_000;
export const WORD_MAX = 30;

/** Deadlines need wall-clock time in setup/action/leave hooks; tests may replace `clock.now`. */
export const clock = { now: () => Date.now() };

export type Phase = 'think' | 'reveal' | 'over';
export type Mode = 'all' | 'pairs';
/** synced: every chain melded · lives: ran out of lives · gaveup: the host called it · left: not enough players. */
export type EndReason = 'synced' | 'lives' | 'gaveup' | 'left';

export interface Step {
  round: number;
  /** What each chain member typed (null: nothing in time). */
  words: Record<PlayerId, string | null>;
  synced: boolean;
  /** The chain was short a player this round (someone left), so the miss cost no life. */
  short: boolean;
}

export interface Chain {
  id: number;
  members: PlayerId[];
  trail: Step[];
  /** Round in which this chain melded, or null. */
  syncedAt: number | null;
}

export interface MeldState {
  mode: Mode;
  /** null = unlimited. */
  maxLives: number | null;
  lives: number | null;
  roundMs: number;
  players: PlayerId[];
  /** Joined mid-round; they play from the next round. */
  waiting: PlayerId[];
  chains: Chain[];
  nextChainId: number;
  round: number;
  phase: Phase;
  deadline: number | null;
  /** This round's secret words (never in a view except your own). */
  subs: Record<PlayerId, string>;
  ready: PlayerId[];
  endReason: EndReason | null;
}

export type MeldAction = { type: 'word'; text: string } | { type: 'ready'; ready?: boolean } | { type: 'skip' } | { type: 'giveup' };

export interface MeldView {
  phase: Phase;
  round: number;
  mode: Mode;
  lives: number | null;
  maxLives: number | null;
  deadline: number | null;
  phaseMs: number;
  /** player: typing this round · synced: your chain already melded · waiting: plays from next round · spectator. */
  role: 'player' | 'synced' | 'waiting' | 'spectator';
  myChain: number | null;
  chains: Chain[];
  /** Who has typed a word this round (not what). */
  submitted: PlayerId[];
  /** Everyone who has to type this round. */
  active: PlayerId[];
  myWord: string | null;
  ready: PlayerId[];
  waiting: PlayerId[];
  endReason: EndReason | null;
}

// ---------- helpers ----------

export function cleanText(s: unknown): string {
  return String(s ?? '').replace(/\s+/g, ' ').trim();
}

/** Very simple English singular: berries → berry, boxes → box, cats → cat (but not glass, bus, iris). */
export function singular(w: string): string {
  if (w.length > 4 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (w.length > 4 && /(ches|shes|sses|xes|zes)$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !/(ss|us|is)$/.test(w)) return w.slice(0, -1);
  return w;
}

/** Comparison key: case, accents, punctuation, spacing and simple plurals don't matter ("Ice Creams" = "icecream"). */
export function wordKey(s: string): string {
  return String(s ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map(singular)
    .join('');
}

const num = (v: unknown, choices: number[], d: number) => (choices.includes(Number(v)) ? Number(v) : d);

/** Chains still trying to meld (a chain whose players all left is just history). */
const unsynced = (s: MeldState) => s.chains.filter((c) => c.syncedAt == null && c.members.length > 0);
const chainOf = (s: MeldState, p: PlayerId) => s.chains.find((c) => c.members.includes(p));
/** Players who type this round: members of chains that haven't melded yet. */
export function activePlayers(s: MeldState): PlayerId[] {
  return unsynced(s).flatMap((c) => c.members);
}

function allIn(list: PlayerId[], everyone: PlayerId[]) {
  return everyone.length > 0 && everyone.every((p) => list.includes(p));
}

function newChain(s: MeldState, members: PlayerId[]): Chain {
  const c: Chain = { id: s.nextChainId++, members, trail: [], syncedAt: null };
  s.chains.push(c);
  return c;
}

/** Seat everyone who joined mid-round. */
function seatWaiting(s: MeldState) {
  const w = s.waiting.filter((p) => !s.players.includes(p));
  s.waiting = [];
  const open = unsynced(s);
  if (open.length === 0 && w.length < 2) {
    // A lone newcomer with nobody to pair with keeps waiting.
    s.waiting = w;
    return;
  }
  s.players.push(...w);
  if (s.mode === 'all' && open[0]) {
    // Everyone together: there is only one chain.
    open[0].members.push(...w);
    return;
  }
  // Pairs: fill short chains first, pair the rest up, and a leftover joins the smallest open chain.
  for (const c of open) while (c.members.length < 2 && w.length) c.members.push(w.shift()!);
  while (w.length >= 2) newChain(s, w.splice(0, 2));
  if (w.length) {
    const smallest = [...unsynced(s)].sort((x, y) => x.members.length - y.members.length)[0];
    smallest.members.push(w[0]);
  }
}

function startRound(s: MeldState, now: number) {
  seatWaiting(s);
  s.round++;
  s.subs = {};
  s.ready = [];
  s.phase = 'think';
  s.deadline = now + s.roundMs;
}

function end(s: MeldState, reason: EndReason) {
  s.phase = 'over';
  s.deadline = null;
  s.ready = [];
  s.endReason = reason;
}

/** Reveal this round's words: chains that all typed the same word meld; any other miss costs one life. */
function resolve(s: MeldState, now: number) {
  let missed = false;
  for (const c of unsynced(s)) {
    const words: Record<PlayerId, string | null> = Object.fromEntries(c.members.map((p) => [p, s.subs[p] ?? null]));
    const keys = c.members.map((p) => (s.subs[p] ? wordKey(s.subs[p]) : ''));
    const short = c.members.length < 2;
    const synced = !short && keys.every((k) => k && k === keys[0]);
    c.trail.push({ round: s.round, words, synced, short });
    if (synced) c.syncedAt = s.round;
    else if (!short) missed = true;
  }
  s.subs = {};
  s.ready = [];
  if (missed && s.lives != null) s.lives = Math.max(0, s.lives - 1);
  if (unsynced(s).length === 0) return end(s, 'synced');
  if (s.lives === 0) return end(s, 'lives');
  s.phase = 'reveal';
  s.deadline = now + REVEAL_MS;
}

function maybeResolve(s: MeldState, now: number) {
  if (s.phase !== 'think') return;
  const act = activePlayers(s);
  if (act.length === 0 || allIn(Object.keys(s.subs), act)) resolve(s, now);
}

function phaseLength(s: MeldState): number {
  return s.phase === 'think' ? s.roundMs : s.phase === 'reveal' ? REVEAL_MS : 0;
}

// ---------- module ----------

export const mindmeld: GameModule<MeldState, MeldAction, MeldView> = {
  meta: {
    id: 'mindmeld',
    name: 'Mind Meld',
    description: 'Everyone types a word at once. Keep connecting the last words until you all think the same one.',
    icon: '🧠',
    minPlayers: 2,
    maxPlayers: 12,
    joinMidGame: true,
    options: [
      {
        key: 'mode',
        label: 'Play',
        type: 'select',
        choices: [
          { value: 'all', label: 'Everyone together' },
          { value: 'pairs', label: 'In pairs (4+ players)' },
        ],
        default: 'all',
      },
      {
        key: 'lives',
        label: 'Lives',
        type: 'select',
        choices: [
          { value: 5, label: '5' },
          { value: 8, label: '8' },
          { value: 0, label: 'Unlimited' },
        ],
        default: 5,
      },
      {
        key: 'secs',
        label: 'Typing time',
        type: 'select',
        choices: [
          { value: 20, label: '20s' },
          { value: 30, label: '30s' },
          { value: 45, label: '45s' },
          { value: 60, label: '60s' },
        ],
        default: 30,
      },
    ],
  },

  setup({ players, options, random }) {
    const livesOpt = num(options.lives, [5, 8, 0], 5);
    const mode: Mode = options.mode === 'pairs' && players.length >= 4 ? 'pairs' : 'all';
    const s: MeldState = {
      mode,
      maxLives: livesOpt || null,
      lives: livesOpt || null,
      roundMs: num(options.secs, [20, 30, 45, 60], 30) * 1000,
      players: [...players],
      waiting: [],
      chains: [],
      nextChainId: 1,
      round: 0,
      phase: 'think',
      deadline: null,
      subs: {},
      ready: [],
      endReason: null,
    };
    if (mode === 'all') newChain(s, [...players]);
    else {
      const order = [...players];
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
      while (order.length >= 2) newChain(s, order.splice(0, 2));
      if (order.length) s.chains[s.chains.length - 1].members.push(order[0]);
    }
    startRound(s, clock.now());
    return s;
  },

  action(s, pid, a, _random, ctx?: ActionContext): ActionReturn<MeldState> {
    if (s.phase === 'over') return { error: 'The game is over' };
    const now = clock.now();
    const isHost = canManage(ctx, pid);
    switch (a?.type) {
      case 'word': {
        if (s.phase !== 'think') return { error: 'Wait for the next round' };
        const c = chainOf(s, pid);
        if (!c || c.syncedAt != null) return { error: s.waiting.includes(pid) ? 'You play from the next round' : 'You’re not typing this round' };
        const text = cleanText(a.text);
        if (!text || !wordKey(text)) return { error: 'Type a word' };
        if (text.length > WORD_MAX) return { error: `Keep it short (${WORD_MAX} characters max)` };
        const key = wordKey(text);
        const used = c.trail.some((st) => Object.values(st.words).some((w) => w && wordKey(w) === key));
        if (used) return { error: 'That word is already in your chain — find a new one' };
        s.subs[pid] = text;
        maybeResolve(s, now);
        return { state: s };
      }
      case 'ready': {
        if (s.phase !== 'reveal') return { error: 'Nothing to get ready for' };
        if (!s.players.includes(pid)) return { error: 'You’re not in this game' };
        const want = a.ready ?? !s.ready.includes(pid);
        s.ready = s.ready.filter((p) => p !== pid);
        if (want) s.ready.push(pid);
        if (allIn(s.ready, s.players)) startRound(s, now);
        return { state: s };
      }
      case 'skip': {
        if (!isHost) return { error: 'Only the host can skip' };
        if (s.phase !== 'reveal') return { error: 'Can’t skip now' };
        startRound(s, now);
        return { state: s };
      }
      case 'giveup': {
        if (!isHost) return { error: 'Only the host can end the game' };
        end(s, 'gaveup');
        return { state: s };
      }
      default:
        return { error: 'Unknown action' };
    }
  },

  view(s, pid): MeldView {
    const c = pid ? chainOf(s, pid) : undefined;
    let role: MeldView['role'] = 'spectator';
    if (c) role = c.syncedAt != null ? 'synced' : 'player';
    else if (pid && (s.waiting.includes(pid) || s.players.includes(pid))) role = 'waiting';
    const active = s.phase === 'think' ? activePlayers(s) : [];
    return {
      phase: s.phase,
      round: s.round,
      mode: s.mode,
      lives: s.lives,
      maxLives: s.maxLives,
      deadline: s.deadline,
      phaseMs: phaseLength(s),
      role,
      myChain: c ? c.id : null,
      chains: s.chains.map((ch) => ({ ...ch, members: [...ch.members], trail: ch.trail.map((st) => ({ ...st, words: { ...st.words } })) })),
      submitted: active.filter((p) => p in s.subs),
      active,
      myWord: pid && s.phase === 'think' ? (s.subs[pid] ?? null) : null,
      ready: [...s.ready],
      waiting: [...s.waiting],
      endReason: s.endReason,
    };
  },

  result(s): GameResult | null {
    if (s.phase !== 'over') return null;
    const everyone = [...s.players, ...s.waiting.filter((p) => !s.players.includes(p))];
    const rounds = (n: number) => `${n} round${n === 1 ? '' : 's'}`;
    if (s.endReason === 'synced') {
      const total = s.chains.filter((c) => c.syncedAt != null).length;
      if (s.mode === 'all' || total === 1) return { winners: everyone, summary: `Mind meld in ${rounds(s.round)}!` };
      return { winners: everyone, summary: `All ${total} pairs melded — done in ${rounds(s.round)}` };
    }
    const melded = s.chains.filter((c) => c.syncedAt != null);
    const winners = melded.flatMap((c) => c.members).filter((p) => everyone.includes(p));
    const why = s.endReason === 'lives' ? 'Out of lives' : s.endReason === 'gaveup' ? 'Gave up' : 'Not enough players left';
    if (winners.length) return { winners, summary: `${why} — ${melded.length} of ${s.chains.length} pairs melded` };
    return { winners: [], summary: `${why} after ${rounds(s.round)} — no meld this time` };
  },

  playerJoined(s, pid) {
    if (s.phase === 'over' || s.players.includes(pid) || s.waiting.includes(pid)) return { state: s };
    s.waiting.push(pid);
    return { state: s };
  },

  playerLeft(s, pid) {
    s.waiting = s.waiting.filter((p) => p !== pid);
    s.ready = s.ready.filter((p) => p !== pid);
    delete s.subs[pid];
    const wasPlayer = s.players.includes(pid);
    s.players = s.players.filter((p) => p !== pid);
    if (s.phase === 'over' || !wasPlayer) return { state: s };
    const now = clock.now();
    for (const c of s.chains) c.members = c.members.filter((p) => p !== pid);
    // Chains nobody is left in are dropped, unless they have a trail to show.
    s.chains = s.chains.filter((c) => c.members.length > 0 || c.trail.length > 0);
    if (s.players.length + s.waiting.length < 2) {
      end(s, 'left');
      return { state: s };
    }
    for (const c of unsynced(s)) {
      if (c.members.length !== 1) continue;
      // A lone player: in pairs mode they join another open chain; otherwise a late joiner fills the gap next round.
      const target = unsynced(s)
        .filter((o) => o !== c)
        .sort((x, y) => y.members.length - x.members.length)[0];
      if (s.mode === 'pairs' && target) {
        target.members.push(c.members[0]);
        c.members = [];
      } else if (s.waiting.length === 0) {
        end(s, 'left');
        return { state: s };
      }
    }
    s.chains = s.chains.filter((c) => c.members.length > 0 || c.trail.length > 0);
    if (unsynced(s).length === 0) {
      if (s.mode === 'pairs' && s.waiting.length >= 2) {
        // Only newcomers are left to play: they start a fresh pair right away.
        startRound(s, now);
      } else {
        end(s, s.chains.every((c) => c.syncedAt != null) ? 'synced' : 'left');
      }
      return { state: s };
    }
    if (s.phase === 'think') maybeResolve(s, now);
    else if (s.phase === 'reveal' && allIn(s.ready, s.players)) startRound(s, now);
    return { state: s };
  },

  nextTick(s) {
    return s.phase === 'over' ? null : s.deadline;
  },

  tick(s, now) {
    if (s.phase === 'over' || s.deadline == null) return { error: 'No timer' };
    if (now < s.deadline) return { error: 'Not yet' };
    if (s.phase === 'think') resolve(s, now);
    else startRound(s, now);
    return { state: s };
  },
};
