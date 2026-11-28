import type { ActionReturn, GameModule, GameResult, PlayerId } from './types.ts';
import { PALETTE_SET, PHRASE_CATEGORIES } from './emojiriddle-content.ts';

/**
 * Emoji Riddles: one player (the describer) gets a secret phrase and spells it out using only emojis from the
 * in-game palette; everyone else races to type the phrase. The clue updates live as the describer builds it.
 *
 * Phases per turn: ready (describer sees the phrase, short countdown) → clue (guessing, timer, hints) → reveal,
 * then the next describer. After everyone has described `rounds` times the game is over.
 *
 * Scoring: correct guessers score by order (first gets the most); the describer scores when the first player
 * gets it and a little more for each further correct guesser.
 *
 * Hidden information: the phrase is only in the view of the describer, of players who already guessed it, and
 * of everyone once revealed. Near-miss notes are only shown to the player who typed them.
 */

export const ER_READY_MS = 4_000;
export const ER_REVEAL_MS = 6_000;
export const ER_TIMES = [60, 90, 120];
export const ER_ROUNDS = [1, 2, 3];
export const ER_MAX_CLUE = 24;
export const ER_MAX_GUESS = 60;
/** Fractions of the turn after which the hints appear: word lengths, then first letters. */
export const ER_HINT_AT = [0.4, 0.7];
export const ER_GUESS_POINTS = [10, 7, 5, 4];
export const ER_MIN_POINTS = 3;
export const ER_DESCRIBER_FIRST = 5;
export const ER_DESCRIBER_MORE = 2;
const GUESS_INTERVAL_MS = 300;
const FEED_MAX = 60;

/** Deadlines need wall-clock time in setup/action/leave hooks; tests may replace `clock.now`. */
export const clock = { now: () => Date.now() };

export type Phase = 'ready' | 'clue' | 'reveal' | 'over';
export type EndReason = 'all' | 'time' | 'left';

export type FeedEntry =
  | { id: number; kind: 'guess'; by: PlayerId; text: string }
  /** Near miss: only ever visible to `by`. */
  | { id: number; kind: 'close'; by: PlayerId; text: string }
  | { id: number; kind: 'correct'; by: PlayerId; points: number }
  | { id: number; kind: 'hint'; level: number }
  | { id: number; kind: 'turn'; by: PlayerId }
  | { id: number; kind: 'phrase'; phrase: string };

export interface EmojiRiddleState {
  phase: Phase;
  rounds: number;
  round: number;
  turnMs: number;
  category: string;
  /** Describing order. */
  order: PlayerId[];
  /** Joined mid-turn: they join from the next turn. */
  waiting: PlayerId[];
  cur: number;
  describer: PlayerId | null;
  scores: Record<PlayerId, number>;
  turnId: number;
  phrase: string;
  phraseCategory: string;
  skipped: boolean;
  clue: string[];
  /** Hints shown so far (0, 1 = word lengths, 2 = first letters). */
  hints: number;
  clueStart: number | null;
  deadline: number | null;
  guessed: PlayerId[];
  turnPoints: Record<PlayerId, number>;
  endReason: EndReason | null;
  used: string[];
  feed: FeedEntry[];
  feedSeq: number;
  lastGuessAt: Record<PlayerId, number>;
}

export interface EmojiRiddleView {
  phase: Phase;
  round: number;
  rounds: number;
  turnMs: number;
  order: PlayerId[];
  waiting: PlayerId[];
  describer: PlayerId | null;
  scores: Record<PlayerId, number>;
  turnId: number;
  /** The phrase — only for the describer, for players who guessed it, and for everyone at reveal / game over. */
  phrase: string | null;
  /** Category label of the current phrase. */
  phraseCategory: string;
  /** Hint pattern for guessers: "_" per hidden letter, " " between words; null before the first hint. */
  hint: string | null;
  hints: number;
  clue: string[];
  canSkip: boolean;
  deadline: number | null;
  guessed: PlayerId[];
  turnPoints: Record<PlayerId, number>;
  endReason: EndReason | null;
  feed: FeedEntry[];
}

export type EmojiRiddleAction = { t: 'clue'; clue: string[] } | { t: 'guess'; text: string } | { t: 'skip' };

// ---------- guess matching ----------

/** Lowercase, strip accents and punctuation, "&" → "and", drop articles, collapse whitespace. */
export function normalizeGuess(s: string): string {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((w) => w && w !== 'a' && w !== 'an' && w !== 'the')
    .join(' ');
}

/** Optimal-string-alignment distance (insert / delete / substitute / swap adjacent = 1), capped at `max + 1`. */
export function editDistance(a: string, b: string, max = 3): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return Math.min(max + 1, d[a.length][b.length]);
}

/** Typos forgiven for a phrase of this many letters. */
const allowance = (len: number) => (len <= 3 ? 0 : len <= 7 ? 1 : 2);

export function judgeGuess(guess: string, phrase: string): 'correct' | 'close' | 'wrong' {
  const g = normalizeGuess(guess).replace(/ /g, '');
  const p = normalizeGuess(phrase).replace(/ /g, '');
  if (!g) return 'wrong';
  if (g === p) return 'correct';
  const allow = allowance(p.length);
  const dist = editDistance(g, p, allow + 2);
  if (dist <= allow) return 'correct';
  if (p.length >= 5 && dist <= allow + 2) return 'close';
  return 'wrong';
}

/** Hint pattern: level 1 = word lengths, level 2 = first letter of every word. */
export function hintFor(phrase: string, level: number): string | null {
  if (level <= 0) return null;
  return phrase
    .split(' ')
    .map((w) => [...w].map((ch, i) => (!/[a-z0-9]/i.test(ch) ? ch : level >= 2 && i === 0 ? ch.toUpperCase() : '_')).join(''))
    .join(' ');
}

/** True if every token is an emoji from the palette. */
export function isEmojiClue(clue: unknown): clue is string[] {
  return Array.isArray(clue) && clue.length <= ER_MAX_CLUE && clue.every((x) => typeof x === 'string' && PALETTE_SET.has(x));
}

// ---------- flow ----------

const now = () => clock.now();

function pushFeed(s: EmojiRiddleState, e: Omit<FeedEntry, 'id'> & Record<string, unknown>) {
  s.feed.push({ ...e, id: ++s.feedSeq } as FeedEntry);
  if (s.feed.length > FEED_MAX) s.feed.splice(0, s.feed.length - FEED_MAX);
}

function pickPhrase(s: EmojiRiddleState, random: () => number): void {
  const cats = s.category === 'mixed' ? PHRASE_CATEGORIES : PHRASE_CATEGORIES.filter((c) => c.id === s.category);
  const all = cats.flatMap((c) => c.phrases.map((p) => ({ p, label: c.label })));
  let pool = all.filter((x) => !s.used.includes(x.p));
  if (pool.length === 0) {
    s.used = s.used.filter((p) => !all.some((x) => x.p === p));
    pool = all;
  }
  const pick = pool[Math.floor(random() * pool.length)];
  s.used.push(pick.p);
  s.phrase = pick.p;
  s.phraseCategory = pick.label;
}

function startTurn(s: EmojiRiddleState, t: number, random: () => number) {
  s.describer = s.order[s.cur];
  s.phase = 'ready';
  s.turnId++;
  pickPhrase(s, random);
  s.skipped = false;
  s.clue = [];
  s.hints = 0;
  s.clueStart = null;
  s.deadline = t + ER_READY_MS;
  s.guessed = [];
  s.turnPoints = {};
  s.endReason = null;
  pushFeed(s, { kind: 'turn', by: s.describer });
}

function endTurn(s: EmojiRiddleState, reason: EndReason, t: number) {
  s.phase = 'reveal';
  s.endReason = reason;
  s.deadline = t + ER_REVEAL_MS;
  pushFeed(s, { kind: 'phrase', phrase: s.phrase });
}

function gameOver(s: EmojiRiddleState) {
  s.phase = 'over';
  s.deadline = null;
}

function nextTurn(s: EmojiRiddleState, t: number, random: () => number) {
  for (const p of s.waiting) if (!s.order.includes(p)) s.order.push(p);
  s.waiting = [];
  for (const p of s.order) s.scores[p] ??= 0;
  if (s.order.length < 2) return gameOver(s);
  s.cur++;
  if (s.cur >= s.order.length) {
    s.cur = 0;
    s.round++;
  }
  if (s.round > s.rounds) {
    s.round = s.rounds;
    return gameOver(s);
  }
  startTurn(s, t, random);
}

const guessers = (s: EmojiRiddleState) => s.order.filter((p) => p !== s.describer);

function checkAllGuessed(s: EmojiRiddleState, t: number) {
  if (s.phase !== 'clue') return;
  const g = guessers(s);
  if (g.length > 0 && g.every((p) => s.guessed.includes(p))) endTurn(s, 'all', t);
}

const choice = (v: unknown, list: number[], def: number) => (list.includes(Number(v)) ? Number(v) : def);

function hintsDue(s: EmojiRiddleState, t: number): number {
  if (s.clueStart == null) return 0;
  const frac = (t - s.clueStart) / s.turnMs;
  return ER_HINT_AT.filter((f) => frac >= f).length;
}

// ---------- module ----------

export const emojiriddle: GameModule<EmojiRiddleState, EmojiRiddleAction, EmojiRiddleView> = {
  meta: {
    id: 'emojiriddle',
    name: 'Emoji Riddles',
    description: 'Spell out a secret phrase using nothing but emojis while everyone races to guess it.',
    icon: '😜',
    minPlayers: 2,
    maxPlayers: 12,
    joinMidGame: true,
    options: [
      {
        key: 'time',
        label: 'Time per turn',
        type: 'select',
        choices: ER_TIMES.map((v) => ({ value: v, label: `${v} s` })),
        default: 90,
      },
      {
        key: 'rounds',
        label: 'Rounds',
        type: 'select',
        choices: [
          { value: 1, label: 'Everyone describes once' },
          { value: 2, label: 'Everyone describes twice' },
          { value: 3, label: 'Everyone describes 3 times' },
        ],
        default: 1,
      },
      {
        key: 'category',
        label: 'Phrases',
        type: 'select',
        choices: [{ value: 'mixed', label: 'Everything' }, ...PHRASE_CATEGORIES.map((c) => ({ value: c.id, label: c.label }))],
        default: 'mixed',
      },
    ],
  },

  setup({ players, options, random }) {
    const category = PHRASE_CATEGORIES.some((c) => c.id === options.category) ? String(options.category) : 'mixed';
    const s: EmojiRiddleState = {
      phase: 'ready',
      rounds: choice(options.rounds, ER_ROUNDS, 1),
      round: 1,
      turnMs: choice(options.time, ER_TIMES, 90) * 1000,
      category,
      order: [...players],
      waiting: [],
      cur: -1,
      describer: null,
      scores: Object.fromEntries(players.map((p) => [p, 0])),
      turnId: 0,
      phrase: '',
      phraseCategory: '',
      skipped: false,
      clue: [],
      hints: 0,
      clueStart: null,
      deadline: null,
      guessed: [],
      turnPoints: {},
      endReason: null,
      used: [],
      feed: [],
      feedSeq: 0,
      lastGuessAt: {},
    };
    nextTurn(s, now(), random);
    return s;
  },

  action(s, pid, a, random): ActionReturn<EmojiRiddleState> {
    if (s.phase === 'over') return { error: 'The game is over' };
    if (!s.order.includes(pid)) {
      return { error: s.waiting.includes(pid) ? 'You’ll join in from the next turn' : 'You are watching this game' };
    }
    const t = now();
    const isDescriber = pid === s.describer;
    const type = (a as { t?: unknown })?.t;
    switch (type) {
      case 'clue': {
        if (!isDescriber) return { error: 'Only the describer builds the clue' };
        if (s.phase !== 'ready' && s.phase !== 'clue') return { error: 'The turn is over' };
        const clue = (a as { clue?: unknown }).clue;
        if (!Array.isArray(clue) || clue.length > ER_MAX_CLUE) return { error: `Clues can have up to ${ER_MAX_CLUE} emojis` };
        if (!isEmojiClue(clue)) return { error: 'Clues can only use emojis from the palette' };
        s.clue = [...clue];
        return { state: s };
      }
      case 'skip': {
        if (!isDescriber) return { error: 'Only the describer can skip' };
        if (s.phase !== 'ready' && s.phase !== 'clue') return { error: 'The turn is over' };
        if (s.skipped) return { error: 'You already skipped this turn' };
        if (s.guessed.length) return { error: 'Someone already guessed it' };
        pickPhrase(s, random);
        s.skipped = true;
        s.clue = [];
        return { state: s };
      }
      case 'guess': {
        if (s.phase !== 'clue') return { error: 'No guessing right now' };
        if (isDescriber) return { error: 'You are describing' };
        if (s.guessed.includes(pid)) return { error: 'You already got it' };
        const raw = (a as { text?: unknown }).text;
        if (typeof raw !== 'string') return { error: 'Bad guess' };
        const text = raw.replace(/\s+/g, ' ').trim().slice(0, ER_MAX_GUESS);
        if (!text) return { error: 'Type a guess' };
        if (t - (s.lastGuessAt[pid] ?? 0) < GUESS_INTERVAL_MS) return { error: 'Slow down a little' };
        s.lastGuessAt[pid] = t;
        const verdict = judgeGuess(text, s.phrase);
        if (verdict === 'correct') {
          const pts = ER_GUESS_POINTS[s.guessed.length] ?? ER_MIN_POINTS;
          const first = s.guessed.length === 0;
          s.guessed.push(pid);
          s.scores[pid] = (s.scores[pid] ?? 0) + pts;
          s.turnPoints[pid] = (s.turnPoints[pid] ?? 0) + pts;
          if (s.describer) {
            const d = first ? ER_DESCRIBER_FIRST : ER_DESCRIBER_MORE;
            s.scores[s.describer] = (s.scores[s.describer] ?? 0) + d;
            s.turnPoints[s.describer] = (s.turnPoints[s.describer] ?? 0) + d;
          }
          pushFeed(s, { kind: 'correct', by: pid, points: pts });
          checkAllGuessed(s, t);
        } else {
          pushFeed(s, { kind: verdict === 'close' ? 'close' : 'guess', by: pid, text });
        }
        return { state: s };
      }
      default:
        return { error: 'Unknown action' };
    }
  },

  view(s, pid): EmojiRiddleView {
    const me = pid && s.order.includes(pid) ? pid : null;
    const showPhrase =
      s.phase === 'reveal' ||
      s.phase === 'over' ||
      (!!me && (me === s.describer ? s.phase === 'ready' || s.phase === 'clue' : s.phase === 'clue' && s.guessed.includes(me)));
    return {
      phase: s.phase,
      round: s.round,
      rounds: s.rounds,
      turnMs: s.turnMs,
      order: s.order,
      waiting: s.waiting,
      describer: s.describer,
      scores: s.scores,
      turnId: s.turnId,
      phrase: showPhrase ? s.phrase : null,
      phraseCategory: s.phraseCategory,
      hint: s.phase === 'clue' ? hintFor(s.phrase, s.hints) : null,
      hints: s.hints,
      clue: s.clue,
      canSkip: !!me && me === s.describer && !s.skipped && s.guessed.length === 0 && (s.phase === 'ready' || s.phase === 'clue'),
      deadline: s.deadline,
      guessed: s.guessed,
      turnPoints: s.turnPoints,
      endReason: s.endReason,
      feed: s.feed.filter((e) => e.kind !== 'close' || e.by === me),
    };
  },

  result(s): GameResult | null {
    if (s.phase !== 'over') return null;
    const players = s.order;
    if (players.length === 0) return { winners: [], draw: true, summary: 'Everyone left' };
    const best = Math.max(...players.map((p) => s.scores[p] ?? 0));
    const winners = players.filter((p) => (s.scores[p] ?? 0) === best);
    if (winners.length === players.length && players.length > 1) return { winners: [], draw: true, summary: `Everyone tied with ${best} points` };
    return { winners, summary: `${best} points` };
  },

  playerJoined(s, pid) {
    if (s.phase === 'over' || s.order.includes(pid) || s.waiting.includes(pid)) return { state: s };
    s.scores[pid] ??= 0;
    if (s.phase === 'ready') s.order.push(pid);
    else s.waiting.push(pid);
    return { state: s };
  },

  playerLeft(s, pid) {
    if (s.phase === 'over') return { state: s };
    s.waiting = s.waiting.filter((p) => p !== pid);
    const i = s.order.indexOf(pid);
    if (i !== -1) {
      s.order.splice(i, 1);
      s.guessed = s.guessed.filter((p) => p !== pid);
      if (i <= s.cur) s.cur--;
    }
    const t = now();
    if (s.order.length + s.waiting.length < 2) {
      if (s.phase === 'ready' || s.phase === 'clue') endTurn(s, 'left', t);
      s.order.push(...s.waiting);
      s.waiting = [];
      gameOver(s);
      return { state: s };
    }
    if (i === -1) return { state: s };
    if (pid === s.describer && (s.phase === 'ready' || s.phase === 'clue')) endTurn(s, 'left', t);
    else if (s.order.length < 2 && (s.phase === 'ready' || s.phase === 'clue')) endTurn(s, 'left', t);
    else checkAllGuessed(s, t);
    return { state: s };
  },

  nextTick(s) {
    if (s.phase === 'over' || s.deadline == null) return null;
    if (s.phase === 'clue' && s.clueStart != null && s.hints < ER_HINT_AT.length) {
      return Math.min(s.deadline, s.clueStart + Math.ceil(s.turnMs * ER_HINT_AT[s.hints]));
    }
    return s.deadline;
  },

  tick(s, t, random) {
    if (s.phase === 'ready') {
      if (t < (s.deadline ?? 0)) return { state: s };
      s.phase = 'clue';
      s.clueStart = t;
      s.deadline = t + s.turnMs;
      return { state: s };
    }
    if (s.phase === 'clue') {
      if (t >= (s.deadline ?? 0)) {
        endTurn(s, 'time', t);
        return { state: s };
      }
      const due = hintsDue(s, t);
      while (s.hints < due) {
        s.hints++;
        pushFeed(s, { kind: 'hint', level: s.hints });
      }
      return { state: s };
    }
    if (s.phase === 'reveal') {
      if (t < (s.deadline ?? 0)) return { state: s };
      nextTurn(s, t, random);
    }
    return { state: s };
  },
};
