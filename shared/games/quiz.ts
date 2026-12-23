import type { ActionReturn, GameModule, PlayerId } from './types.ts';
import { canManage } from '../roles.ts';

/**
 * Quick Quiz: multiple-choice trivia for 1–12 players, timed by the server (nextTick/tick).
 * Phases per question: ready (countdown) → question (answering) → reveal (results) → next question … → done.
 *
 * The question bank (quiz-questions.ts) is registered server-side with setQuizBank() so the answers are
 * never bundled into the client; view() only ever sends the current question, and the correct option
 * and everyone's picks only once the reveal starts.
 */

export const QUIZ_CATEGORIES = [
  { id: 'general', label: 'General knowledge', icon: '💡' },
  { id: 'science', label: 'Science & nature', icon: '🔬' },
  { id: 'geography', label: 'Geography', icon: '🌍' },
  { id: 'history', label: 'History', icon: '📜' },
  { id: 'food', label: 'Food & drink', icon: '🍲' },
  { id: 'animals', label: 'Animals', icon: '🦁' },
  { id: 'sport', label: 'Sport', icon: '🏉' },
  { id: 'music', label: 'Music', icon: '🎵' },
  { id: 'film', label: 'Film & TV', icon: '🎬' },
  { id: 'tech', label: 'Technology', icon: '💻' },
] as const;

export type QuizCategory = (typeof QUIZ_CATEGORIES)[number]['id'];
export type QuizDifficulty = 'easy' | 'hard';

export interface QuizQuestion {
  id: string;
  category: QuizCategory;
  difficulty: QuizDifficulty;
  text: string;
  /** 2–4 options. */
  options: string[];
  /** Index of the correct option. */
  answer: number;
}

export const QUIZ_COUNTS = [10, 15, 20] as const;
export const QUIZ_TIMES = [10, 15, 20] as const;

/** Phase lengths in ms. */
export const QUIZ_TIMING = {
  /** "Get ready" before the first question (a little longer, people are still settling in). */
  firstReady: 3000,
  ready: 2000,
  reveal: 5500,
  /** A tick this early (ms) is still accepted (timers can fire a hair early). */
  slack: 30,
} as const;

export const QUIZ_POINTS = { min: 500, max: 1000, streakStep: 100, streakCap: 300 } as const;

/** Streak bonus for the n-th consecutive correct answer: +100 from the 3rd, +200 for the 4th, capped at +300. */
export function streakBonus(streak: number): number {
  return streak >= 3 ? Math.min(QUIZ_POINTS.streakStep * (streak - 2), QUIZ_POINTS.streakCap) : 0;
}

/** Points for a correct answer given at `at`, linear from max at question start to min at the deadline. */
export function speedPoints(start: number, deadline: number, at: number): number {
  const span = Math.max(1, deadline - start);
  const f = Math.min(1, Math.max(0, (deadline - at) / span));
  return Math.round(QUIZ_POINTS.min + (QUIZ_POINTS.max - QUIZ_POINTS.min) * f);
}

let BANK: QuizQuestion[] = [];

/** Registers the question bank (server side only, see server/src/hooks.ts). */
export function setQuizBank(questions: QuizQuestion[]): void {
  BANK = questions;
}

export function quizBank(): QuizQuestion[] {
  return BANK;
}

// ---------- state ----------

interface PlayerRec {
  score: number;
  streak: number;
  correct: number;
  /** Left the room (kept so a returning player gets their score back). */
  left: boolean;
  /** Disconnected (still seated, grace period). Doesn't hold up an early reveal. */
  away: boolean;
  /** Order of arrival, for stable tie ordering. */
  seq: number;
}

interface StateQuestion {
  id: string;
  category: QuizCategory;
  difficulty: QuizDifficulty;
  text: string;
  options: string[];
  answer: number;
}

export type QuizPhase = 'intro' | 'ready' | 'question' | 'reveal' | 'done';

export interface QuizState {
  questions: StateQuestion[];
  timeMs: number;
  index: number;
  phase: QuizPhase;
  /** End of the current ready / question / reveal phase (epoch ms). */
  deadline: number | null;
  /** Current question's answering window (epoch ms), for speed scoring. */
  qStart: number;
  qEnd: number;
  players: Record<PlayerId, PlayerRec>;
  /** Players who may answer the current question (seated when it started). */
  eligible: PlayerId[];
  answers: Record<PlayerId, { pick: number; at: number }>;
  /** Everyone present has answered (question) / voted to move on (reveal): tick right away. */
  hurry: boolean;
  /** Players who pressed "Next" during this reveal. */
  nextVotes: PlayerId[];
  /** Results of the last revealed question. */
  last: { points: Record<PlayerId, number>; bonus: Record<PlayerId, number>; rankBefore: Record<PlayerId, number> } | null;
  notice: string | null;
  /** Question ids of this game and the previous one (used on rematch to avoid repeats). */
  recent: string[];
}

export type QuizAction = { type: 'answer'; choice: number } | { type: 'next' };

export interface QuizStanding {
  id: PlayerId;
  score: number;
  rank: number;
  /** Rank before the last revealed question (for ▲▼), null if they weren't ranked yet. */
  prevRank: number | null;
  streak: number;
  correct: number;
  away: boolean;
}

export interface QuizView {
  phase: QuizPhase;
  index: number;
  total: number;
  timeMs: number;
  deadline: number | null;
  /** Category/difficulty are shown from "Get ready"; text and options only once the question phase starts. */
  question: { category: QuizCategory; difficulty: QuizDifficulty; text: string | null; options: string[] | null } | null;
  eligible: PlayerId[];
  /** Who has locked an answer (not what). */
  answered: PlayerId[];
  /** Your own locked pick (null if none / spectator). */
  myPick: number | null;
  reveal: {
    answer: number;
    picks: Record<PlayerId, number>;
    counts: number[];
    points: Record<PlayerId, number>;
    bonus: Record<PlayerId, number>;
  } | null;
  standings: QuizStanding[];
  nextVotes: PlayerId[];
  /** Players whose "Next" vote is needed to skip the reveal. */
  nextNeeded: number;
  notice: string | null;
}

// ---------- helpers ----------

function shuffle<T>(arr: T[], random: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

const CATEGORY_IDS = new Set<string>(QUIZ_CATEGORIES.map((c) => c.id));
export const categoryLabel = (id: string) => QUIZ_CATEGORIES.find((c) => c.id === id)?.label ?? id;

/**
 * Picks `count` questions for the filters: matching questions first (unseen ones before recently used ones),
 * then topped up from the same category at any difficulty, then from anything. Returns the notice if topped up.
 */
export function pickQuestions(
  bank: QuizQuestion[],
  count: number,
  category: string,
  difficulty: string,
  recent: Set<string>,
  random: () => number,
): { picked: QuizQuestion[]; notice: string | null } {
  const tiers: ((q: QuizQuestion) => boolean)[] = [];
  const catOk = (q: QuizQuestion) => category === 'mixed' || q.category === category;
  const diffOk = (q: QuizQuestion) => difficulty === 'mixed' || q.difficulty === difficulty;
  tiers.push((q) => catOk(q) && diffOk(q));
  tiers.push(catOk);
  tiers.push(() => true);
  const picked: QuizQuestion[] = [];
  const taken = new Set<string>();
  let tierUsed = 0;
  for (let t = 0; t < tiers.length && picked.length < count; t++) {
    const pool = bank.filter((q) => !taken.has(q.id) && tiers[t](q));
    const fresh = shuffle(pool.filter((q) => !recent.has(q.id)), random);
    const seen = shuffle(pool.filter((q) => recent.has(q.id)), random);
    for (const q of [...fresh, ...seen]) {
      if (picked.length >= count) break;
      picked.push(q);
      taken.add(q.id);
      tierUsed = t;
    }
  }
  let notice: string | null = null;
  if (tierUsed > 0) {
    const what = [difficulty !== 'mixed' && tierUsed === 1 ? difficulty : '', category !== 'mixed' ? categoryLabel(category) : '']
      .filter(Boolean)
      .join(' ');
    notice = tierUsed === 1 ? `Not enough ${what} questions, so some others are mixed in` : `Not enough of those questions, so some others are mixed in`;
  }
  // Mix the top-up in rather than leaving it all at the end.
  return { picked: shuffle(picked, random), notice };
}

/** Players present right now (not left, not disconnected). */
function present(s: QuizState): PlayerId[] {
  return Object.keys(s.players).filter((id) => !s.players[id].left && !s.players[id].away);
}

/** Recomputes the "move on now" flag after answers, votes, joins and leaves. */
function updateHurry(s: QuizState) {
  if (s.phase === 'question') {
    const waiting = s.eligible.filter((id) => !s.players[id]?.left && !s.players[id]?.away);
    s.hurry = waiting.length > 0 && waiting.every((id) => s.answers[id]);
  } else if (s.phase === 'reveal') {
    const here = present(s);
    s.hurry = here.length > 0 && here.every((id) => s.nextVotes.includes(id));
  } else {
    s.hurry = false;
  }
}

/** Standard competition ranks (1, 1, 3…) by score over non-left players. */
function ranks(s: QuizState, scoreOf: (id: PlayerId) => number): Record<PlayerId, number> {
  const ids = Object.keys(s.players).filter((id) => !s.players[id].left);
  const out: Record<PlayerId, number> = {};
  for (const id of ids) out[id] = 1 + ids.filter((o) => scoreOf(o) > scoreOf(id)).length;
  return out;
}

function startReady(s: QuizState, now: number, ms: number) {
  s.phase = 'ready';
  s.deadline = now + ms;
  s.answers = {};
  s.nextVotes = [];
  s.hurry = false;
}

function startQuestion(s: QuizState, now: number) {
  s.phase = 'question';
  s.qStart = now;
  s.qEnd = now + s.timeMs;
  s.deadline = s.qEnd;
  s.eligible = Object.keys(s.players).filter((id) => !s.players[id].left);
  s.answers = {};
  s.hurry = false;
}

function startReveal(s: QuizState, now: number) {
  const q = s.questions[s.index];
  const rankBefore = ranks(s, (id) => s.players[id].score);
  const points: Record<PlayerId, number> = {};
  const bonus: Record<PlayerId, number> = {};
  for (const id of s.eligible) {
    const p = s.players[id];
    if (!p) continue;
    const a = s.answers[id];
    if (a && a.pick === q.answer) {
      p.streak++;
      p.correct++;
      bonus[id] = streakBonus(p.streak);
      points[id] = speedPoints(s.qStart, s.qEnd, a.at) + bonus[id];
      p.score += points[id];
    } else {
      p.streak = 0;
      points[id] = 0;
    }
  }
  s.last = { points, bonus, rankBefore };
  s.phase = 'reveal';
  s.deadline = now + QUIZ_TIMING.reveal;
  s.nextVotes = [];
  s.hurry = false;
}

// ---------- module ----------

export const quiz: GameModule<QuizState, QuizAction, QuizView> = {
  meta: {
    id: 'quiz',
    name: 'Quick Quiz',
    description: 'Fast multiple-choice trivia. Answer quickly for more points, keep a streak going.',
    icon: '❓',
    minPlayers: 1,
    maxPlayers: 12,
    joinMidGame: true,
    options: [
      { key: 'count', label: 'Questions', type: 'select', choices: QUIZ_COUNTS.map((n) => ({ value: n, label: String(n) })), default: 10 },
      { key: 'time', label: 'Time per question', type: 'select', choices: QUIZ_TIMES.map((n) => ({ value: n, label: `${n}s` })), default: 15 },
      {
        key: 'category',
        label: 'Category',
        type: 'select',
        choices: [{ value: 'mixed', label: 'Mixed' }, ...QUIZ_CATEGORIES.map((c) => ({ value: c.id, label: c.label }))],
        default: 'mixed',
      },
      {
        key: 'difficulty',
        label: 'Difficulty',
        type: 'select',
        choices: [
          { value: 'mixed', label: 'Mixed' },
          { value: 'easy', label: 'Easy' },
          { value: 'hard', label: 'Hard' },
        ],
        default: 'mixed',
      },
    ],
  },

  setup({ players, options, random, previous }) {
    const count = (QUIZ_COUNTS as readonly number[]).includes(Number(options.count)) ? Number(options.count) : 10;
    const time = (QUIZ_TIMES as readonly number[]).includes(Number(options.time)) ? Number(options.time) : 15;
    const category = CATEGORY_IDS.has(String(options.category)) ? String(options.category) : 'mixed';
    const difficulty = options.difficulty === 'easy' || options.difficulty === 'hard' ? options.difficulty : 'mixed';
    const prev = previous as Partial<QuizState> | undefined;
    const recent = new Set(Array.isArray(prev?.recent) ? prev.recent : []);
    const { picked, notice } = pickQuestions(BANK, count, category, difficulty, recent, random);
    const questions = picked.map((q) => {
      // Shuffle the options, tracking where the correct one lands (true/false always reads True, False).
      const tf = q.options.length === 2 && q.options.includes('True') && q.options.includes('False');
      const order = tf ? [q.options.indexOf('True'), q.options.indexOf('False')] : shuffle(q.options.map((_, i) => i), random);
      return {
        id: q.id,
        category: q.category,
        difficulty: q.difficulty,
        text: q.text,
        options: order.map((i) => q.options[i]),
        answer: order.indexOf(q.answer),
      };
    });
    const ids = questions.map((q) => q.id);
    const state: QuizState = {
      questions,
      timeMs: time * 1000,
      index: 0,
      phase: 'intro',
      deadline: null,
      qStart: 0,
      qEnd: 0,
      players: {},
      eligible: [],
      answers: {},
      hurry: false,
      nextVotes: [],
      last: null,
      notice: questions.length === 0 ? 'No questions available' : notice,
      recent: [...ids, ...[...recent].filter((id) => !ids.includes(id))].slice(0, 200),
    };
    players.forEach((id, i) => (state.players[id] = { score: 0, streak: 0, correct: 0, left: false, away: false, seq: i }));
    if (questions.length === 0) state.phase = 'done';
    return state;
  },

  action(state, playerId, action, _random, ctx) {
    const now = Date.now();
    const p = state.players[playerId];
    if (!p || p.left) return { error: 'You are not playing' };
    p.away = false;
    if (action?.type === 'answer') {
      if (state.phase !== 'question') return { error: 'Not accepting answers right now' };
      if (!state.eligible.includes(playerId)) return { error: 'You can answer from the next question' };
      if (state.answers[playerId]) return { error: 'You already answered' };
      const q = state.questions[state.index];
      const c = action.choice;
      if (!Number.isInteger(c) || c < 0 || c >= q.options.length) return { error: 'Invalid answer' };
      if (now > state.qEnd + 500) return { error: 'Too late' };
      state.answers[playerId] = { pick: c, at: Math.min(now, state.qEnd) };
      updateHurry(state);
      return { state };
    }
    if (action?.type === 'next') {
      if (state.phase !== 'reveal') return { error: 'Nothing to skip' };
      if (!state.nextVotes.includes(playerId)) state.nextVotes.push(playerId);
      updateHurry(state);
      // The host can skip ahead on their own; everyone else votes (all present players → skip).
      if (canManage(ctx, playerId)) state.hurry = true;
      return { state };
    }
    return { error: 'Unknown action' };
  },

  nextTick(state) {
    if (state.phase === 'done') return null;
    if (state.phase === 'intro' || state.hurry) return 0;
    return state.deadline;
  },

  tick(state, now) {
    if (state.phase === 'done') return { error: 'Game over' };
    if (state.phase !== 'intro' && !state.hurry && state.deadline != null && now < state.deadline - QUIZ_TIMING.slack) {
      return { error: 'Too early' };
    }
    switch (state.phase) {
      case 'intro':
        startReady(state, now, QUIZ_TIMING.firstReady);
        break;
      case 'ready':
        startQuestion(state, now);
        break;
      case 'question':
        startReveal(state, now);
        break;
      case 'reveal':
        if (state.index + 1 < state.questions.length) {
          state.index++;
          startReady(state, now, QUIZ_TIMING.ready);
        } else {
          state.phase = 'done';
          state.deadline = null;
          state.hurry = false;
        }
        break;
    }
    return { state };
  },

  view(state, playerId) {
    const q = state.questions[state.index];
    const showQ = state.phase === 'question' || state.phase === 'reveal';
    const revealed = state.phase === 'reveal';
    const score = (id: PlayerId) => state.players[id].score;
    const rankNow = ranks(state, score);
    const ids = Object.keys(state.players).filter((id) => !state.players[id].left);
    ids.sort((a, b) => score(b) - score(a) || state.players[a].seq - state.players[b].seq);
    const standings: QuizStanding[] = ids.map((id) => ({
      id,
      score: score(id),
      rank: rankNow[id],
      prevRank: state.last?.rankBefore[id] ?? null,
      streak: state.players[id].streak,
      correct: state.players[id].correct,
      away: state.players[id].away,
    }));
    let reveal: QuizView['reveal'] = null;
    if (revealed && q && state.last) {
      const picks: Record<PlayerId, number> = {};
      const counts = q.options.map(() => 0);
      for (const [id, a] of Object.entries(state.answers)) {
        picks[id] = a.pick;
        counts[a.pick]++;
      }
      reveal = { answer: q.answer, picks, counts, points: { ...state.last.points }, bonus: { ...state.last.bonus } };
    }
    const mine = playerId ? state.answers[playerId] : undefined;
    return {
      phase: state.phase,
      index: state.index,
      total: state.questions.length,
      timeMs: state.timeMs,
      deadline: state.deadline,
      question:
        q && state.phase !== 'intro' && state.phase !== 'done'
          ? {
              category: q.category,
              difficulty: q.difficulty,
              text: showQ ? q.text : null,
              options: showQ ? [...q.options] : null,
            }
          : null,
      eligible: state.phase === 'question' || revealed ? [...state.eligible] : [],
      answered: state.phase === 'question' || revealed ? Object.keys(state.answers) : [],
      myPick: mine && (state.phase === 'question' || revealed) ? mine.pick : null,
      reveal,
      standings,
      nextVotes: revealed ? [...state.nextVotes] : [],
      nextNeeded: revealed ? present(state).length : 0,
      notice: state.notice,
    };
  },

  result(state) {
    if (state.phase !== 'done') return null;
    const ids = Object.keys(state.players).filter((id) => !state.players[id].left);
    if (ids.length === 0) return { winners: [], draw: true, summary: 'Everyone left' };
    const best = Math.max(...ids.map((id) => state.players[id].score));
    const winners = ids.filter((id) => state.players[id].score === best);
    const pts = `${best.toLocaleString('en-US')} points`;
    if (winners.length > 1 && winners.length === ids.length) return { winners: [], draw: true, summary: `Everyone tied on ${pts}` };
    return { winners, summary: winners.length > 1 ? `Tied on ${pts}` : `Won with ${pts}` };
  },

  playerJoined(state, playerId) {
    const p = state.players[playerId];
    if (p) {
      p.left = false;
      p.away = false;
    } else {
      const seq = Object.keys(state.players).length;
      state.players[playerId] = { score: 0, streak: 0, correct: 0, left: false, away: false, seq };
    }
    updateHurry(state);
    return { state };
  },

  playerLeft(state, playerId) {
    return mark(state, playerId, 'left');
  },

  playerDisconnected(state, playerId) {
    return mark(state, playerId, 'away');
  },

  playerReconnected(state, playerId) {
    const p = state.players[playerId];
    if (p) p.away = false;
    updateHurry(state);
    return { state };
  },
};

function mark(state: QuizState, playerId: PlayerId, what: 'left' | 'away'): ActionReturn<QuizState> {
  const p = state.players[playerId];
  if (!p) return { state };
  p[what] = true;
  state.nextVotes = state.nextVotes.filter((id) => id !== playerId);
  updateHurry(state);
  return { state };
}
