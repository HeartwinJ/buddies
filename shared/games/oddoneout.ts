import type { ActionContext, ActionReturn, GameModule, GameResult, PlayerId } from './types.ts';
import { canManage } from '../roles.ts';
import { CATEGORIES } from './oddoneout-words.ts';

/**
 * Odd One Out: a hidden-impostor word game for 3–12 players.
 * Each round everyone gets the same secret word from a category, except one player (the odd one) who gets
 * nothing (or, with the decoy option, a different word from the same category). Players take turns giving
 * one-word clues, discuss, vote for the odd one, and a caught odd one may still steal the round by guessing
 * the word.
 *
 * Hidden information: view() never shows who the odd one is, or the secret word to the odd one and to
 * spectators, before the vote is resolved.
 */

export const DEAL_MS = 10_000;
export const VOTE_MS = 30_000;
export const GUESS_MS = 30_000;
export const REVEAL_MS = 20_000;
export const CLUE_MAX = 24;
export const PASSED = '…(passed)';

/** Deadlines need wall-clock time in setup/action/leave hooks; tests may replace `clock.now`. */
export const clock = { now: () => Date.now() };

export type Phase = 'deal' | 'clues' | 'discuss' | 'vote' | 'guess' | 'reveal' | 'over';

/**
 * escaped: the vote picked someone else · tie: no one was caught · guessed: caught but guessed the word ·
 * caught: caught and wrong · left: the odd one left mid-round · aborted: too few players to finish the round.
 */
export type Outcome = 'escaped' | 'tie' | 'guessed' | 'caught' | 'left' | 'aborted';

export interface Clue {
  text: string;
  passed: boolean;
}

export interface RoundSummary {
  round: number;
  category: string;
  word: string;
  decoy: string | null;
  odd: PlayerId;
  accused: PlayerId | null;
  guess: string | null;
  outcome: Outcome;
  points: Record<PlayerId, number>;
}

interface Round {
  category: string;
  word: string;
  decoy: string | null;
  odd: PlayerId;
  /** Participants of this round in clue order. */
  order: PlayerId[];
  clues: Record<PlayerId, Clue[]>;
  /** Remaining clue turns; the head is the current one. */
  queue: { p: PlayerId; lap: number }[];
  ready: PlayerId[];
  votes: Record<PlayerId, PlayerId>;
  /** Set once the vote is resolved. */
  resolved: boolean;
  accused: PlayerId | null;
  guess: string | null;
  outcome: Outcome | null;
  points: Record<PlayerId, number>;
}

export interface OddState {
  rounds: number;
  laps: number;
  clueMs: number;
  discussMs: number;
  decoy: boolean;
  /** Everyone in the game, in seat order (round participants come from here). */
  players: PlayerId[];
  /** Joined mid-round; they spectate and join at the next round. */
  waiting: PlayerId[];
  scores: Record<PlayerId, number>;
  /** Odd ones so far this cycle (everyone gets a turn before anyone repeats). */
  pastOdd: PlayerId[];
  usedWords: string[];
  round: number;
  phase: Phase;
  deadline: number | null;
  r: Round;
  history: RoundSummary[];
  /** Set when the game ends early (too few players). */
  endedEarly: boolean;
}

export type OddAction =
  | { type: 'clue'; text: string }
  | { type: 'ready'; ready?: boolean }
  | { type: 'skip' }
  | { type: 'vote'; target: PlayerId }
  | { type: 'guess'; text: string };

export interface OddView {
  phase: Phase;
  round: number;
  rounds: number;
  laps: number;
  decoyMode: boolean;
  deadline: number | null;
  /** Full length of the current phase timer (for progress bars). */
  phaseMs: number;
  /** player: in this round · waiting: joined mid-round, plays from the next one · spectator: watching. */
  role: 'player' | 'waiting' | 'spectator';
  category: string;
  /** The word you were shown (a decoy looks just like a real word). Null for the odd one (no decoy) and spectators. */
  myWord: string | null;
  /** True when you know you're the odd one (no-decoy mode, or once revealed). */
  youAreOdd: boolean;
  order: PlayerId[];
  waiting: PlayerId[];
  clues: Record<PlayerId, Clue[]>;
  /** Whose clue turn it is (clue phase). */
  turn: PlayerId | null;
  lap: number;
  ready: PlayerId[];
  /** Who has voted (not for whom) until the vote is resolved. */
  voted: PlayerId[];
  myVote: PlayerId | null;
  /** From here on, only after the vote is resolved. */
  votes: Record<PlayerId, PlayerId> | null;
  resolved: boolean;
  accused: PlayerId | null;
  odd: PlayerId | null;
  /** The secret word: only in the reveal (and to round players, via myWord). */
  word: string | null;
  decoy: string | null;
  guess: string | null;
  outcome: Outcome | null;
  points: Record<PlayerId, number> | null;
  scores: Record<PlayerId, number>;
  history: RoundSummary[];
  endedEarly: boolean;
}

// ---------- helpers ----------

/** Lowercase, strip accents, keep only a–z and digits. */
export function normalize(s: string): string {
  return String(s ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function editDistance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

/** A guess matches when equal after normalising, or one edit away for words of 5+ letters. */
export function guessMatches(guess: string, word: string): boolean {
  const g = normalize(guess);
  const w = normalize(word);
  if (!g) return false;
  if (g === w) return true;
  return w.length >= 5 && editDistance(g, w) <= 1;
}

/** A clue may not be (or contain) the word itself, plurals included. */
export function clueUsesWord(clue: string, word: string): boolean {
  const w = normalize(word);
  if (!w) return false;
  const c = normalize(clue);
  if (c === w || c === `${w}s` || c === `${w}es`) return true;
  if (w.length >= 5 && c.includes(w)) return true;
  const tokens = String(clue).split(/[^\p{L}\p{N}]+/u).map(normalize).filter(Boolean);
  return tokens.some((t) => t === w || t === `${w}s` || t === `${w}es`);
}

export function cleanText(s: unknown): string {
  return String(s ?? '').replace(/\s+/g, ' ').trim();
}

const pick = <T,>(arr: T[], random: () => number): T => arr[Math.min(arr.length - 1, Math.floor(random() * arr.length))];
const num = (v: unknown, choices: number[], d: number) => (choices.includes(Number(v)) ? Number(v) : d);

function chooseOdd(s: OddState, random: () => number): PlayerId {
  let pool = s.players.filter((p) => !s.pastOdd.includes(p));
  if (pool.length === 0) {
    const last = s.history.length ? s.history[s.history.length - 1].odd : null;
    s.pastOdd = [];
    pool = s.players.filter((p) => p !== last);
    if (pool.length === 0) pool = [...s.players];
  }
  const odd = pick(pool, random);
  s.pastOdd.push(odd);
  return odd;
}

function chooseWord(s: OddState, random: () => number): { category: string; word: string; decoy: string } {
  const lastCat = s.history.length ? s.history[s.history.length - 1].category : null;
  const cats = CATEGORIES.filter((c) => c.name !== lastCat && c.words.some((w) => !s.usedWords.includes(w)));
  const cat = pick(cats.length ? cats : CATEGORIES, random);
  const fresh = cat.words.filter((w) => !s.usedWords.includes(w));
  const word = pick(fresh.length ? fresh : cat.words, random);
  const decoy = pick(cat.words.filter((w) => w !== word && !s.usedWords.includes(w)), random);
  s.usedWords.push(word);
  return { category: cat.name, word, decoy };
}

function startRound(s: OddState, random: () => number, now: number) {
  s.round++;
  const shift = (s.round - 1) % s.players.length;
  const order = [...s.players.slice(shift), ...s.players.slice(0, shift)];
  const odd = chooseOdd(s, random);
  const { category, word, decoy } = chooseWord(s, random);
  const queue: Round['queue'] = [];
  for (let lap = 0; lap < s.laps; lap++) for (const p of order) queue.push({ p, lap });
  s.r = {
    category,
    word,
    decoy: s.decoy ? decoy : null,
    odd,
    order,
    clues: Object.fromEntries(order.map((p) => [p, []])),
    queue,
    ready: [],
    votes: {},
    resolved: false,
    accused: null,
    guess: null,
    outcome: null,
    points: {},
  };
  for (const p of order) s.scores[p] ??= 0;
  s.phase = 'deal';
  s.deadline = now + DEAL_MS;
}

function startClues(s: OddState, now: number) {
  s.phase = 'clues';
  s.r.ready = [];
  if (s.r.queue.length === 0) startDiscuss(s, now);
  else s.deadline = now + s.clueMs;
}

function startDiscuss(s: OddState, now: number) {
  s.phase = 'discuss';
  s.r.ready = [];
  s.deadline = now + s.discussMs;
}

function startVote(s: OddState, now: number) {
  s.phase = 'vote';
  s.r.ready = [];
  s.r.votes = {};
  s.deadline = now + VOTE_MS;
}

/** Records the head turn's clue (or a pass) and moves on. */
function advanceClue(s: OddState, clue: Clue, now: number) {
  const t = s.r.queue.shift();
  if (t) s.r.clues[t.p][t.lap] = clue;
  if (s.r.queue.length === 0) startDiscuss(s, now);
  else s.deadline = now + s.clueMs;
}

function resolveVote(s: OddState, now: number) {
  const r = s.r;
  const tally: Record<PlayerId, number> = {};
  for (const [voter, target] of Object.entries(r.votes)) {
    if (r.order.includes(voter) && r.order.includes(target)) tally[target] = (tally[target] ?? 0) + 1;
  }
  const max = Math.max(0, ...Object.values(tally));
  const top = Object.keys(tally).filter((p) => tally[p] === max);
  r.resolved = true;
  if (max === 0 || top.length !== 1) return finishRound(s, 'tie', now);
  r.accused = top[0];
  if (r.accused !== r.odd) return finishRound(s, 'escaped', now);
  s.phase = 'guess';
  s.r.ready = [];
  s.deadline = now + GUESS_MS;
}

function finishRound(s: OddState, outcome: Outcome, now: number) {
  const r = s.r;
  r.resolved = true;
  r.outcome = outcome;
  const pts: Record<PlayerId, number> = Object.fromEntries(r.order.map((p) => [p, 0]));
  if (outcome === 'escaped' || outcome === 'tie' || outcome === 'guessed') {
    if (r.odd in pts) pts[r.odd] = 2;
  } else if (outcome === 'caught') {
    for (const p of r.order) if (p !== r.odd) pts[p] = 1 + (r.votes[p] === r.odd ? 1 : 0);
  }
  r.points = pts;
  for (const [p, n] of Object.entries(pts)) s.scores[p] = (s.scores[p] ?? 0) + n;
  s.history.push({
    round: s.round,
    category: r.category,
    word: r.word,
    decoy: r.decoy,
    odd: r.odd,
    accused: r.accused,
    guess: r.guess,
    outcome,
    points: pts,
  });
  s.phase = 'reveal';
  r.ready = [];
  s.deadline = now + REVEAL_MS;
}

function nextRound(s: OddState, random: () => number, now: number) {
  s.players = [...s.players, ...s.waiting.filter((p) => !s.players.includes(p))];
  s.waiting = [];
  if (s.round >= s.rounds || s.players.length < 3) {
    if (s.players.length < 3 && s.round < s.rounds) s.endedEarly = true;
    s.phase = 'over';
    s.deadline = null;
    return;
  }
  startRound(s, random, now);
}

/** Advance a phase that everyone can be "ready" in, or the host can skip. */
function advanceEarly(s: OddState, random: () => number, now: number) {
  if (s.phase === 'deal') startClues(s, now);
  else if (s.phase === 'discuss') startVote(s, now);
  else if (s.phase === 'reveal') nextRound(s, random, now);
}

function phaseLength(s: OddState): number {
  const lengths: Record<Phase, number> = { deal: DEAL_MS, clues: s.clueMs, discuss: s.discussMs, vote: VOTE_MS, guess: GUESS_MS, reveal: REVEAL_MS, over: 0 };
  return lengths[s.phase];
}

function allIn(list: PlayerId[], everyone: PlayerId[]) {
  return everyone.length > 0 && everyone.every((p) => list.includes(p));
}

// ---------- module ----------

export const oddoneout: GameModule<OddState, OddAction, OddView> = {
  meta: {
    id: 'oddoneout',
    name: 'Odd One Out',
    description: 'Everyone shares a secret word but one. Give clues, then find the odd one out.',
    icon: '🕵️',
    minPlayers: 3,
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
          { value: 7, label: '7' },
        ],
        default: 5,
      },
      {
        key: 'laps',
        label: 'Clue laps',
        type: 'select',
        choices: [
          { value: 1, label: '1' },
          { value: 2, label: '2' },
          { value: 3, label: '3' },
        ],
        default: 2,
      },
      {
        key: 'clueSecs',
        label: 'Clue timer',
        type: 'select',
        choices: [
          { value: 30, label: '30s' },
          { value: 45, label: '45s' },
          { value: 60, label: '60s' },
        ],
        default: 45,
      },
      {
        key: 'discussSecs',
        label: 'Discussion',
        type: 'select',
        choices: [
          { value: 60, label: '60s' },
          { value: 90, label: '90s' },
          { value: 120, label: '120s' },
        ],
        default: 90,
      },
      {
        key: 'decoy',
        label: 'Odd one gets a decoy word',
        type: 'select',
        choices: [
          { value: 'off', label: 'Off' },
          { value: 'on', label: 'On' },
        ],
        default: 'off',
      },
    ],
  },

  setup({ players, options, random }) {
    const s: OddState = {
      rounds: num(options.rounds, [3, 5, 7], 5),
      laps: num(options.laps, [1, 2, 3], 2),
      clueMs: num(options.clueSecs, [30, 45, 60], 45) * 1000,
      discussMs: num(options.discussSecs, [60, 90, 120], 90) * 1000,
      decoy: options.decoy === 'on',
      players: [...players],
      waiting: [],
      scores: Object.fromEntries(players.map((p) => [p, 0])),
      pastOdd: [],
      usedWords: [],
      round: 0,
      phase: 'deal',
      deadline: null,
      r: undefined as unknown as Round,
      history: [],
      endedEarly: false,
    };
    startRound(s, random, clock.now());
    return s;
  },

  action(s, pid, a, random, ctx?: ActionContext): ActionReturn<OddState> {
    if (s.phase === 'over') return { error: 'The game is over' };
    const now = clock.now();
    const r = s.r;
    const inRound = r.order.includes(pid);
    const isHost = canManage(ctx, pid);
    switch (a?.type) {
      case 'ready': {
        if (!['deal', 'discuss', 'reveal'].includes(s.phase)) return { error: 'Nothing to get ready for' };
        if (!inRound) return { error: 'You’re not in this round' };
        const want = a.ready ?? !r.ready.includes(pid);
        r.ready = r.ready.filter((p) => p !== pid);
        if (want) r.ready.push(pid);
        if (allIn(r.ready, r.order)) advanceEarly(s, random, now);
        return { state: s };
      }
      case 'skip': {
        if (!isHost) return { error: 'Only the host can skip' };
        if (!['deal', 'discuss', 'reveal'].includes(s.phase)) return { error: 'Can’t skip now' };
        advanceEarly(s, random, now);
        return { state: s };
      }
      case 'clue': {
        if (s.phase !== 'clues') return { error: 'Not the clue phase' };
        if (r.queue[0]?.p !== pid) return { error: 'Not your turn' };
        const text = cleanText(a.text);
        if (!text) return { error: 'Type a clue' };
        if (text.length > CLUE_MAX) return { error: `Keep it short (${CLUE_MAX} characters max)` };
        // Only the word this player was shown is checked: rejecting the real word for the odd one would leak it.
        const shown = pid === r.odd ? r.decoy : r.word;
        if (shown && clueUsesWord(text, shown)) return { error: 'You can’t say the secret word!' };
        advanceClue(s, { text, passed: false }, now);
        return { state: s };
      }
      case 'vote': {
        if (s.phase !== 'vote') return { error: 'Not voting yet' };
        if (!inRound) return { error: 'You’re not in this round' };
        const target = String(a.target ?? '');
        if (target === pid) return { error: 'You can’t vote for yourself' };
        if (!r.order.includes(target)) return { error: 'Pick a player in this round' };
        r.votes[pid] = target;
        if (allIn(Object.keys(r.votes), r.order)) resolveVote(s, now);
        return { state: s };
      }
      case 'guess': {
        if (s.phase !== 'guess') return { error: 'Not guessing now' };
        if (pid !== r.odd) return { error: 'Only the odd one guesses' };
        const text = cleanText(a.text).slice(0, 40);
        if (!text) return { error: 'Type your guess' };
        r.guess = text;
        finishRound(s, guessMatches(text, r.word) ? 'guessed' : 'caught', now);
        return { state: s };
      }
      default:
        return { error: 'Unknown action' };
    }
  },

  view(s, pid): OddView {
    const r = s.r;
    const revealed = s.phase === 'reveal' || s.phase === 'over';
    const role: OddView['role'] = pid && r.order.includes(pid) ? 'player' : pid && s.waiting.includes(pid) ? 'waiting' : 'spectator';
    const isOdd = role === 'player' && pid === r.odd;
    // The odd one is public once caught (guess phase) or at the reveal.
    const oddPublic = revealed || s.phase === 'guess';
    let myWord: string | null = null;
    if (role === 'player') myWord = isOdd ? r.decoy : r.word;
    const youAreOdd = isOdd && (!r.decoy || oddPublic);
    return {
      phase: s.phase,
      round: s.round,
      rounds: s.rounds,
      laps: s.laps,
      decoyMode: s.decoy,
      deadline: s.deadline,
      phaseMs: phaseLength(s),
      role,
      category: r.category,
      myWord,
      youAreOdd,
      order: [...r.order],
      waiting: [...s.waiting],
      clues: Object.fromEntries(r.order.map((p) => [p, r.clues[p].map((c) => ({ ...c }))])),
      turn: s.phase === 'clues' ? (r.queue[0]?.p ?? null) : null,
      lap: s.phase === 'clues' ? (r.queue[0]?.lap ?? 0) : 0,
      ready: [...r.ready],
      voted: s.phase === 'vote' || r.resolved ? Object.keys(r.votes).filter((p) => r.order.includes(p)) : [],
      myVote: pid ? (r.votes[pid] ?? null) : null,
      votes: r.resolved ? { ...r.votes } : null,
      resolved: r.resolved,
      accused: r.resolved ? r.accused : null,
      odd: oddPublic ? r.odd : null,
      word: revealed ? r.word : null,
      decoy: revealed ? r.decoy : null,
      guess: revealed ? r.guess : null,
      outcome: revealed ? r.outcome : null,
      points: revealed && r.outcome ? { ...r.points } : null,
      scores: { ...s.scores },
      history: s.history.map((h) => ({ ...h, points: { ...h.points } })),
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
    if (winners.length === ranked.length && ranked.length > 1) return { winners: [], draw: true, summary: `Everyone tied on ${pts}${early}` };
    return { winners, summary: `${winners.length > 1 ? 'Shared top score' : 'Top score'}: ${pts}${early}` };
  },

  playerJoined(s, pid) {
    if (s.phase === 'over' || s.players.includes(pid) || s.waiting.includes(pid)) return { state: s };
    s.waiting.push(pid);
    s.scores[pid] ??= 0;
    return { state: s };
  },

  playerLeft(s, pid) {
    s.waiting = s.waiting.filter((p) => p !== pid);
    const wasPlayer = s.players.includes(pid);
    s.players = s.players.filter((p) => p !== pid);
    if (s.phase === 'over' || !wasPlayer) return { state: s };
    const now = clock.now();
    const r = s.r;
    if (s.players.length + s.waiting.length < 3) {
      s.endedEarly = true;
      s.phase = 'over';
      s.deadline = null;
      return { state: s };
    }
    if (!r.order.includes(pid)) return { state: s };
    const midRound = s.phase !== 'reveal';
    r.order = r.order.filter((p) => p !== pid);
    const wasTurn = s.phase === 'clues' && r.queue[0]?.p === pid;
    r.queue = r.queue.filter((t) => t.p !== pid);
    r.ready = r.ready.filter((p) => p !== pid);
    delete r.votes[pid];
    for (const [v, t] of Object.entries(r.votes)) if (t === pid) delete r.votes[v];
    if (!midRound) {
      // Starting the next round needs randomness; let the timer do it right away.
      if (allIn(r.ready, r.order)) s.deadline = now;
      return { state: s };
    }
    if (pid === r.odd) {
      finishRound(s, 'left', now);
      return { state: s };
    }
    if (r.order.length < 3) {
      finishRound(s, 'aborted', now);
      return { state: s };
    }
    if (s.phase === 'clues') {
      if (r.queue.length === 0) startDiscuss(s, now);
      else if (wasTurn) s.deadline = now + s.clueMs;
    } else if (s.phase === 'deal' && allIn(r.ready, r.order)) {
      startClues(s, now);
    } else if (s.phase === 'discuss' && allIn(r.ready, r.order)) {
      startVote(s, now);
    } else if (s.phase === 'vote' && allIn(Object.keys(r.votes), r.order)) {
      resolveVote(s, now);
    }
    return { state: s };
  },

  nextTick(s) {
    return s.phase === 'over' ? null : s.deadline;
  },

  tick(s, now, random) {
    if (s.phase === 'over' || s.deadline == null) return { error: 'No timer' };
    if (now < s.deadline) return { error: 'Not yet' };
    switch (s.phase) {
      case 'deal':
        startClues(s, now);
        break;
      case 'clues':
        advanceClue(s, { text: PASSED, passed: true }, now);
        break;
      case 'discuss':
        startVote(s, now);
        break;
      case 'vote':
        resolveVote(s, now);
        break;
      case 'guess':
        finishRound(s, 'caught', now);
        break;
      case 'reveal':
        nextRound(s, random, now);
        break;
    }
    return { state: s };
  },
};
