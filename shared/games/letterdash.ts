import type { ActionReturn, GameModule, GameResult, PlayerId } from './types.ts';
import { LETTER_DASH_CATEGORIES } from './letterdash-categories.ts';

/**
 * Letter Dash: a fill-in-the-categories race for 2–12 players.
 *
 * Every round draws a letter and a handful of categories. Everyone writes one answer per category that starts
 * with the letter before the clock runs out (or until everyone presses Done). Then all answers are revealed per
 * category: players can vote to throw out answers they don't accept (a majority of the other players rejects
 * one), identical answers cancel each other out, and every unique valid answer scores a point (two with the
 * optional alliteration bonus). Highest total after the last round wins.
 *
 * Phases per round: intro (letter is drawn) → fill (typing, timer) → review (votes, timer) → results → next round.
 *
 * Hidden information: during intro nobody sees the letter or categories; during fill each player only sees their
 * own answers (others only show as "done"). Everything is revealed at review.
 */

export const LD_INTRO_MS = 3_500;
export const LD_REVIEW_MS = 90_000;
export const LD_RESULTS_MS = 15_000;
export const LD_CATS = 8;
export const LD_MAX_ANSWER = 40;
export const LD_TIMES = [60, 90, 120];
export const LD_ROUNDS = [2, 3, 5, 8];

/** Letters left out by default: too few everyday words start with them. */
export const LD_HARD_LETTERS = ['Q', 'U', 'V', 'X', 'Y', 'Z'];
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

/** Deadlines need wall-clock time in setup/action/leave hooks; tests may replace `clock.now`. */
export const clock = { now: () => Date.now() };

export type Phase = 'intro' | 'fill' | 'review' | 'results' | 'over';

/**
 * ok: scores · empty: left blank · letter: doesn't start with the letter · rejected: voted out ·
 * dup: someone else wrote the same thing.
 */
export type Verdict = 'ok' | 'empty' | 'letter' | 'rejected' | 'dup';

export interface Cell {
  player: PlayerId;
  text: string;
  verdict: Verdict;
  points: number;
  /** Alliteration bonus applied (only with the bonus option). */
  bonus: boolean;
  /** Players voting to reject this answer. */
  votes: PlayerId[];
}

export interface RoundRecord {
  round: number;
  letter: string;
  points: Record<PlayerId, number>;
}

export interface LetterDashState {
  phase: Phase;
  round: number;
  rounds: number;
  fillMs: number;
  allLetters: boolean;
  bonus: boolean;
  /** Players taking part in the current round, in seat order. */
  players: PlayerId[];
  /** Joined mid-round: they play from the next round. */
  waiting: PlayerId[];
  scores: Record<PlayerId, number>;
  letter: string;
  categories: string[];
  usedLetters: string[];
  usedCats: string[];
  answers: Record<PlayerId, string[]>;
  done: PlayerId[];
  /** `${category index}:${player}` → players voting to reject that answer. */
  votes: Record<string, PlayerId[]>;
  ready: PlayerId[];
  deadline: number | null;
  history: RoundRecord[];
}

export interface LetterDashView {
  phase: Phase;
  round: number;
  rounds: number;
  fillMs: number;
  bonus: boolean;
  allLetters: boolean;
  /** Null during the intro. */
  letter: string | null;
  categories: string[] | null;
  deadline: number | null;
  players: PlayerId[];
  waiting: PlayerId[];
  scores: Record<PlayerId, number>;
  done: PlayerId[];
  ready: PlayerId[];
  /** Your own answers while filling in (null for spectators / outside the fill phase). */
  mine: string[] | null;
  /** Per category, every player's answer with its verdict (review, results and game over only). */
  board: Cell[][] | null;
  history: RoundRecord[];
}

export type LetterDashAction =
  | { t: 'answer'; i: number; text: string }
  | { t: 'done'; answers?: string[] }
  | { t: 'edit' }
  | { t: 'vote'; c: number; target: PlayerId; reject: boolean }
  | { t: 'ready' };

// ---------- answers ----------

const ARTICLES = /^(the|a|an) /;
/** Small words ignored when checking for alliteration. */
const SMALL = new Set(['of', 'and', 'in', 'on', 'to', 'for', 'with', 'at', 'by', 'or', 'the', 'a', 'an', 'n']);

/** Lowercase, strip accents/punctuation, collapse whitespace. */
export function normalizeAnswer(s: string): string {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[-_/&+]/g, ' ')
    .replace(/[^a-z0-9 ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Key used to spot duplicates: normalized, leading article dropped, spaces removed, simple plural folded. */
export function answerKey(s: string): string {
  let k = normalizeAnswer(s).replace(ARTICLES, '').replace(/ /g, '');
  if (k.length > 3 && k.endsWith('s') && !k.endsWith('ss')) k = k.slice(0, -1);
  return k;
}

/** Does the answer start with the letter (also accepted after a leading "the/a/an")? */
export function startsWithLetter(text: string, letter: string): boolean {
  const n = normalizeAnswer(text);
  const l = letter.toLowerCase();
  return n.startsWith(l) || n.replace(ARTICLES, '').startsWith(l);
}

/** Two or more significant words, all starting with the letter. */
export function isAlliterative(text: string, letter: string): boolean {
  const l = letter.toLowerCase();
  const words = normalizeAnswer(text)
    .split(' ')
    .filter((w) => w && !SMALL.has(w));
  return words.length >= 2 && words.every((w) => w.startsWith(l));
}

const cleanText = (v: unknown): string | null =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, LD_MAX_ANSWER) : null;

/** Scores the current round: per category, a cell for every player (in seat order). */
export function judgeRound(s: LetterDashState): Cell[][] {
  const others = Math.max(1, s.players.length - 1);
  return s.categories.map((_, c) => {
    const cells: Cell[] = s.players.map((player) => {
      const text = s.answers[player]?.[c] ?? '';
      const votes = s.votes[`${c}:${player}`] ?? [];
      let verdict: Verdict = 'ok';
      if (!normalizeAnswer(text)) verdict = 'empty';
      else if (!startsWithLetter(text, s.letter)) verdict = 'letter';
      else if (votes.length * 2 > others) verdict = 'rejected';
      return { player, text, verdict, points: 0, bonus: false, votes: [...votes] };
    });
    const counts = new Map<string, number>();
    for (const cell of cells) if (cell.verdict === 'ok') counts.set(answerKey(cell.text), (counts.get(answerKey(cell.text)) ?? 0) + 1);
    for (const cell of cells) {
      if (cell.verdict !== 'ok') continue;
      if ((counts.get(answerKey(cell.text)) ?? 0) > 1) {
        cell.verdict = 'dup';
        continue;
      }
      cell.bonus = s.bonus && isAlliterative(cell.text, s.letter);
      cell.points = cell.bonus ? 2 : 1;
    }
    return cells;
  });
}

// ---------- flow ----------

function pickLetter(s: LetterDashState, random: () => number): string {
  const pool = ALPHABET.filter((l) => s.allLetters || !LD_HARD_LETTERS.includes(l));
  let fresh = pool.filter((l) => !s.usedLetters.includes(l));
  if (fresh.length === 0) {
    s.usedLetters = [];
    fresh = pool;
  }
  const l = fresh[Math.floor(random() * fresh.length)];
  s.usedLetters.push(l);
  return l;
}

function pickCategories(s: LetterDashState, random: () => number): string[] {
  let fresh = LETTER_DASH_CATEGORIES.filter((c) => !s.usedCats.includes(c));
  if (fresh.length < LD_CATS) {
    s.usedCats = [];
    fresh = [...LETTER_DASH_CATEGORIES];
  }
  const out: string[] = [];
  while (out.length < LD_CATS) {
    const i = Math.floor(random() * fresh.length);
    out.push(fresh.splice(i, 1)[0]);
  }
  s.usedCats.push(...out);
  return out;
}

function startRound(s: LetterDashState, t: number, random: () => number) {
  s.players.push(...s.waiting.filter((p) => !s.players.includes(p)));
  s.waiting = [];
  for (const p of s.players) s.scores[p] ??= 0;
  s.round++;
  s.phase = 'intro';
  s.letter = pickLetter(s, random);
  s.categories = pickCategories(s, random);
  s.answers = Object.fromEntries(s.players.map((p) => [p, Array(LD_CATS).fill('')]));
  s.done = [];
  s.votes = {};
  s.ready = [];
  s.deadline = t + LD_INTRO_MS;
}

function startReview(s: LetterDashState, t: number) {
  s.phase = 'review';
  s.ready = [];
  s.deadline = t + LD_REVIEW_MS;
}

function finishReview(s: LetterDashState, t: number) {
  const board = judgeRound(s);
  const points: Record<PlayerId, number> = Object.fromEntries(s.players.map((p) => [p, 0]));
  for (const cells of board) for (const cell of cells) points[cell.player] += cell.points;
  for (const p of s.players) s.scores[p] = (s.scores[p] ?? 0) + points[p];
  s.history.push({ round: s.round, letter: s.letter, points });
  s.ready = [];
  if (s.round >= s.rounds) return gameOver(s);
  s.phase = 'results';
  s.deadline = t + LD_RESULTS_MS;
}

function gameOver(s: LetterDashState) {
  s.phase = 'over';
  s.deadline = null;
  s.ready = [];
}

/** Moves on when every current player is done (fill) or ready (review / results). */
function checkAll(s: LetterDashState, t: number, random: () => number) {
  if (s.players.length === 0) return;
  if (s.phase === 'fill' && s.players.every((p) => s.done.includes(p))) startReview(s, t);
  else if (s.phase === 'review' && s.players.every((p) => s.ready.includes(p))) finishReview(s, t);
  else if (s.phase === 'results' && s.players.every((p) => s.ready.includes(p))) startRound(s, t, random);
}

const choice = (v: unknown, list: number[], def: number) => (list.includes(Number(v)) ? Number(v) : def);

// ---------- module ----------

export const letterdash: GameModule<LetterDashState, LetterDashAction, LetterDashView> = {
  meta: {
    id: 'letterdash',
    name: 'Letter Dash',
    description: 'One letter, eight categories, one clock. Unique answers score — matching ones cancel out.',
    icon: '🔤',
    minPlayers: 2,
    maxPlayers: 12,
    joinMidGame: true,
    options: [
      {
        key: 'time',
        label: 'Time to write',
        type: 'select',
        choices: LD_TIMES.map((v) => ({ value: v, label: `${v} s` })),
        default: 90,
      },
      {
        key: 'rounds',
        label: 'Rounds',
        type: 'select',
        choices: LD_ROUNDS.map((v) => ({ value: v, label: `${v} rounds` })),
        default: 3,
      },
      {
        key: 'letters',
        label: 'Letters',
        type: 'select',
        choices: [
          { value: 'easy', label: 'Skip hard letters' },
          { value: 'all', label: 'Whole alphabet' },
        ],
        default: 'easy',
      },
      {
        key: 'bonus',
        label: 'Alliteration bonus',
        type: 'select',
        choices: [
          { value: 'off', label: 'Off' },
          { value: 'on', label: 'On (2 points)' },
        ],
        default: 'off',
      },
    ],
  },

  setup({ players, options, random }) {
    const s: LetterDashState = {
      phase: 'intro',
      round: 0,
      rounds: choice(options.rounds, LD_ROUNDS, 3),
      fillMs: choice(options.time, LD_TIMES, 90) * 1000,
      allLetters: options.letters === 'all',
      bonus: options.bonus === 'on',
      players: [...players],
      waiting: [],
      scores: Object.fromEntries(players.map((p) => [p, 0])),
      letter: '',
      categories: [],
      usedLetters: [],
      usedCats: [],
      answers: {},
      done: [],
      votes: {},
      ready: [],
      deadline: null,
      history: [],
    };
    startRound(s, clock.now(), random);
    return s;
  },

  action(s, pid, a, random): ActionReturn<LetterDashState> {
    if (s.phase === 'over') return { error: 'The game is over' };
    if (!s.players.includes(pid)) {
      return { error: s.waiting.includes(pid) ? 'You’ll join in from the next round' : 'You are watching this game' };
    }
    const t = clock.now();
    const type = (a as { t?: unknown })?.t;
    switch (type) {
      case 'answer': {
        if (s.phase !== 'fill') return { error: 'Not writing right now' };
        if (s.done.includes(pid)) return { error: 'You already pressed Done' };
        const { i, text } = a as { i?: unknown; text?: unknown };
        const clean = cleanText(text);
        if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= LD_CATS || clean === null) return { error: 'Bad answer' };
        s.answers[pid][i] = clean;
        // Typing only changes your own view, which your client already shows.
        return { state: s, skipView: true };
      }
      case 'done': {
        if (s.phase !== 'fill') return { error: 'Not writing right now' };
        const list = (a as { answers?: unknown }).answers;
        if (list !== undefined) {
          if (!Array.isArray(list) || list.length !== LD_CATS) return { error: 'Bad answers' };
          const clean = list.map(cleanText);
          if (clean.some((x) => x === null)) return { error: 'Bad answers' };
          s.answers[pid] = clean as string[];
        }
        if (!s.done.includes(pid)) s.done.push(pid);
        checkAll(s, t, random);
        return { state: s };
      }
      case 'edit': {
        if (s.phase !== 'fill') return { error: 'Not writing right now' };
        s.done = s.done.filter((p) => p !== pid);
        return { state: s };
      }
      case 'vote': {
        if (s.phase !== 'review') return { error: 'Voting happens during the review' };
        const { c, target, reject } = a as { c?: unknown; target?: unknown; reject?: unknown };
        if (typeof c !== 'number' || !Number.isInteger(c) || c < 0 || c >= s.categories.length) return { error: 'Bad category' };
        if (typeof target !== 'string' || !s.players.includes(target)) return { error: 'Unknown player' };
        if (typeof reject !== 'boolean') return { error: 'Bad vote' };
        if (target === pid) return { error: 'You can’t vote on your own answer' };
        const text = s.answers[target]?.[c] ?? '';
        if (!normalizeAnswer(text) || !startsWithLetter(text, s.letter)) return { error: 'That answer already scores nothing' };
        const key = `${c}:${target}`;
        const votes = (s.votes[key] ?? []).filter((p) => p !== pid);
        if (reject) votes.push(pid);
        if (votes.length) s.votes[key] = votes;
        else delete s.votes[key];
        return { state: s };
      }
      case 'ready': {
        if (s.phase !== 'review' && s.phase !== 'results') return { error: 'Nothing to wait for' };
        if (!s.ready.includes(pid)) s.ready.push(pid);
        checkAll(s, t, random);
        return { state: s };
      }
      default:
        return { error: 'Unknown action' };
    }
  },

  view(s, pid): LetterDashView {
    const me = pid && s.players.includes(pid) ? pid : null;
    const hidden = s.phase === 'intro';
    const revealed = s.phase === 'review' || s.phase === 'results' || (s.phase === 'over' && s.categories.length > 0);
    return {
      phase: s.phase,
      round: s.round,
      rounds: s.rounds,
      fillMs: s.fillMs,
      bonus: s.bonus,
      allLetters: s.allLetters,
      letter: hidden ? null : s.letter,
      categories: hidden ? null : s.categories,
      deadline: s.deadline,
      players: s.players,
      waiting: s.waiting,
      scores: s.scores,
      done: s.done,
      ready: s.ready,
      mine: me && s.phase === 'fill' ? [...(s.answers[me] ?? [])] : null,
      board: revealed ? judgeRound(s) : null,
      history: s.history,
    };
  },

  result(s): GameResult | null {
    if (s.phase !== 'over') return null;
    if (s.players.length === 0) return { winners: [], draw: true, summary: 'Everyone left' };
    const best = Math.max(...s.players.map((p) => s.scores[p] ?? 0));
    const winners = s.players.filter((p) => (s.scores[p] ?? 0) === best);
    const pts = `${best} point${best === 1 ? '' : 's'}`;
    if (winners.length === s.players.length && s.players.length > 1) return { winners: [], draw: true, summary: `Everyone tied on ${pts}` };
    return { winners, summary: pts };
  },

  playerJoined(s, pid) {
    if (s.phase === 'over' || s.players.includes(pid) || s.waiting.includes(pid)) return { state: s };
    s.scores[pid] ??= 0;
    if (s.phase === 'intro') {
      // The round hasn't really started yet: jump straight in.
      s.players.push(pid);
      s.answers[pid] = Array(LD_CATS).fill('');
    } else s.waiting.push(pid);
    return { state: s };
  },

  playerLeft(s, pid) {
    if (s.phase === 'over') return { state: s };
    s.waiting = s.waiting.filter((p) => p !== pid);
    if (!s.players.includes(pid)) return { state: s };
    s.players = s.players.filter((p) => p !== pid);
    s.done = s.done.filter((p) => p !== pid);
    s.ready = s.ready.filter((p) => p !== pid);
    delete s.answers[pid];
    for (const key of Object.keys(s.votes)) {
      const [, target] = key.split(/:(.*)/s);
      const votes = s.votes[key].filter((p) => p !== pid);
      if (target === pid || votes.length === 0) delete s.votes[key];
      else s.votes[key] = votes;
    }
    if (s.players.length + s.waiting.length < 2) {
      s.players.push(...s.waiting);
      s.waiting = [];
      gameOver(s);
      return { state: s };
    }
    if (s.players.length === 0) {
      // Only late joiners are left: start a fresh round with them.
      startRound(s, clock.now(), () => 0.5);
      return { state: s };
    }
    checkAll(s, clock.now(), () => 0.5);
    return { state: s };
  },

  nextTick(s) {
    return s.phase === 'over' ? null : s.deadline;
  },

  tick(s, t, random) {
    if (s.deadline == null || t < s.deadline) return { state: s };
    switch (s.phase) {
      case 'intro':
        s.phase = 'fill';
        s.deadline = t + s.fillMs;
        break;
      case 'fill':
        startReview(s, t);
        break;
      case 'review':
        finishReview(s, t);
        break;
      case 'results':
        startRound(s, t, random);
        break;
    }
    return { state: s };
  },
};
