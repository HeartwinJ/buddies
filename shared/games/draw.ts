import type { ActionReturn, GameEvent, GameModule, GameResult, PlayerId } from './types.ts';
import { EASY_WORDS, HARD_WORDS, MEDIUM_WORDS } from './draw-words.ts';

/**
 * Draw & Guess: players take turns drawing a secret word while everyone else guesses it.
 *
 * Phases per turn: choose (drawer picks 1 of 3 words) → draw (guessing, hints, timer) → reveal (word + points),
 * then the next drawer. After every player has drawn `rounds` times the game is over.
 *
 * Strokes are relayed as events (skipView) and kept in state for the current turn; the view never contains
 * them — clients fetch the whole drawing with a `sync` action (on mount, reconnect, or when they detect a gap).
 * The secret word is only in the view of the drawer, of players who guessed it, and of everyone once revealed.
 */

// ---------- constants (shared with the client) ----------

export const CANVAS_W = 800;
export const CANVAS_H = 600;
/** Drawing palette. Colour index -1 is the eraser (paints the white background). */
export const COLORS = [
  '#1d1d1f', '#8a8a8e', '#e5383b', '#f77f00', '#fcbf49', '#7cc242',
  '#2a9d4b', '#4cc9f0', '#2f6fde', '#7b2cbf', '#f15bb5', '#8d5a3b',
];
export const ERASER = -1;
export const PAPER = '#ffffff';
/** Brush widths in logical canvas pixels. */
export const SIZES = [4, 9, 18, 34];

export const MAX_POINTS_PER_BATCH = 200;
export const MAX_POINTS_PER_STROKE = 1500;
export const MAX_POINTS_TOTAL = 20_000;
export const MAX_STROKES = 2000;
export const MAX_GUESS_LENGTH = 60;

export const CHOOSE_MS = 15_000;
export const REVEAL_MS = 5_000;
/** A drawer who disconnected mid-turn gets this long to come back before the turn is ended. */
export const DRAWER_AWAY_MS = 12_000;
const GUESS_INTERVAL_MS = 300;
const FEED_MAX = 80;
const DRAWER_POINTS = 25;
const FIRST_BONUS = 10;

// ---------- types ----------

export type Phase = 'choose' | 'draw' | 'reveal' | 'over';
export type RevealReason = 'time' | 'all' | 'left' | 'away';

export interface Stroke {
  id: number;
  /** Colour index into COLORS, or ERASER. */
  c: number;
  /** Size index into SIZES. */
  s: number;
  /** Flat [x0, y0, x1, y1, …] in logical canvas coordinates (integers). */
  p: number[];
  done: boolean;
}

export type FeedEntry =
  | { id: number; kind: 'guess'; by: PlayerId; text: string }
  /** Near miss: only ever visible to `by`. */
  | { id: number; kind: 'close'; by: PlayerId; text: string }
  | { id: number; kind: 'correct'; by: PlayerId }
  | { id: number; kind: 'drawing'; by: PlayerId }
  | { id: number; kind: 'word'; word: string };

export interface DrawState {
  phase: Phase;
  rounds: number;
  round: number;
  drawMs: number;
  difficulty: string;
  /** Drawing order (players currently in the game). */
  order: PlayerId[];
  /** Index into order of the current drawer (may be one before the next drawer after the drawer left). */
  cur: number;
  drawer: PlayerId | null;
  scores: Record<PlayerId, number>;
  /** Seated players whose connection dropped (they are skipped as drawers and don't block "everyone guessed"). */
  away: PlayerId[];
  drawerAwaySince: number | null;
  turnId: number;
  choices: string[];
  word: string | null;
  /** Indices into word of letters revealed as hints. */
  revealed: number[];
  deadline: number | null;
  drawStart: number | null;
  guessed: PlayerId[];
  turnPoints: Record<PlayerId, number>;
  revealReason: RevealReason | null;
  usedWords: string[];
  strokes: Stroke[];
  totalPoints: number;
  /** Bumped on every structural drawing change (stroke start/end, undo, clear); 0 at the start of a turn. */
  drawRev: number;
  feed: FeedEntry[];
  feedSeq: number;
  lastGuessAt: Record<PlayerId, number>;
}

export interface DrawView {
  phase: Phase;
  round: number;
  rounds: number;
  drawMs: number;
  order: PlayerId[];
  drawer: PlayerId | null;
  scores: Record<PlayerId, number>;
  away: PlayerId[];
  turnId: number;
  /** Your word choices (drawer, choose phase only). */
  choices: string[] | null;
  /** The word — only for the drawer, players who guessed it, and everyone during reveal / game over. */
  word: string | null;
  /** Hint pattern while drawing: same length as the word, "_" for hidden letters. */
  hint: string | null;
  deadline: number | null;
  guessed: PlayerId[];
  turnPoints: Record<PlayerId, number>;
  revealReason: RevealReason | null;
  feed: FeedEntry[];
  drawRev: number;
}

/** Events sent to clients (`game:event`). */
export type DrawEvent =
  | { t: 'start'; turn: number; rev: number; stroke: Stroke }
  | { t: 'pts'; turn: number; id: number; from: number; p: number[] }
  | { t: 'end'; turn: number; rev: number; id: number; p: number[] }
  | { t: 'undo'; turn: number; rev: number }
  | { t: 'clear'; turn: number; rev: number }
  | { t: 'sync'; turn: number; rev: number; strokes: Stroke[] };

// ---------- words ----------

/** Lowercase, strip accents and punctuation, hyphens/underscores → spaces, collapse whitespace. */
export function normalizeGuess(s: string): string {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[-_]/g, ' ')
    .replace(/[^a-z0-9 ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const compact = (s: string) => normalizeGuess(s).replace(/ /g, '');

/** Optimal-string-alignment distance (insert / delete / substitute / swap adjacent = 1). */
export function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

export function judgeGuess(guess: string, word: string): 'correct' | 'close' | 'wrong' {
  const g = compact(guess);
  const w = compact(word);
  if (!g) return 'wrong';
  if (g === w) return 'correct';
  if (w.length >= 5 && editDistance(g, w) === 1) return 'close';
  return 'wrong';
}

const isLetter = (ch: string) => ch !== ' ' && ch !== '-';

export function hintFor(word: string, revealed: number[]): string {
  return [...word].map((ch, i) => (!isLetter(ch) || revealed.includes(i) ? ch : '_')).join('');
}

/** How many letters may be revealed at most (never more than ~1/3). */
export function maxHints(word: string): number {
  return Math.floor([...word].filter(isLetter).length / 3);
}

/** Hint letters due at a given fraction of the drawing time: half of them at 50%, all of them at 75%. */
function hintsDue(word: string, frac: number): number {
  const max = maxHints(word);
  if (frac >= 0.75) return max;
  if (frac >= 0.5) return Math.ceil(max / 2);
  return 0;
}

function pickWords(s: DrawState, random: () => number): string[] {
  const used = new Set(s.usedWords);
  const from = (list: string[]) => {
    let pool = list.filter((w) => !used.has(w));
    if (pool.length === 0) pool = list;
    const w = pool[Math.floor(random() * pool.length)];
    used.add(w);
    return w;
  };
  const tiers =
    s.difficulty === 'easy'
      ? [EASY_WORDS, EASY_WORDS, EASY_WORDS]
      : s.difficulty === 'hard'
        ? [MEDIUM_WORDS, HARD_WORDS, HARD_WORDS]
        : [EASY_WORDS, MEDIUM_WORDS, HARD_WORDS];
  return tiers.map(from);
}

// ---------- helpers ----------

const now = () => Date.now();

function pushFeed(s: DrawState, e: Omit<FeedEntry, 'id'> & Record<string, unknown>) {
  s.feed.push({ ...e, id: ++s.feedSeq } as FeedEntry);
  if (s.feed.length > FEED_MAX) s.feed.splice(0, s.feed.length - FEED_MAX);
}

function startTurn(s: DrawState, t: number, random: () => number) {
  s.drawer = s.order[s.cur];
  s.phase = 'choose';
  s.turnId++;
  s.choices = pickWords(s, random);
  s.word = null;
  s.revealed = [];
  s.deadline = t + CHOOSE_MS;
  s.drawStart = null;
  s.guessed = [];
  s.turnPoints = {};
  s.revealReason = null;
  s.strokes = [];
  s.totalPoints = 0;
  s.drawRev = 0;
  s.drawerAwaySince = s.away.includes(s.drawer) ? t : null;
}

function beginDrawing(s: DrawState, word: string, t: number) {
  s.word = word;
  s.usedWords.push(word);
  s.choices = [];
  s.phase = 'draw';
  s.drawStart = t;
  s.deadline = t + s.drawMs;
  if (s.drawer && s.away.includes(s.drawer)) s.drawerAwaySince ??= t;
  if (s.drawer) pushFeed(s, { kind: 'drawing', by: s.drawer });
}

function endTurn(s: DrawState, reason: RevealReason, t: number) {
  s.phase = 'reveal';
  s.revealReason = reason;
  s.deadline = t + REVEAL_MS;
  s.drawerAwaySince = null;
  s.choices = [];
  if (s.word) pushFeed(s, { kind: 'word', word: s.word });
}

function gameOver(s: DrawState) {
  s.phase = 'over';
  s.deadline = null;
  s.drawerAwaySince = null;
  s.choices = [];
}

/** Move to the next drawer (skipping players who are away), or end the game after the last round. */
function nextTurn(s: DrawState, t: number, random: () => number) {
  if (s.order.length < 2) return gameOver(s);
  let idx = s.cur;
  let round = s.round;
  let fallback: { idx: number; round: number } | null = null;
  for (let tries = 0; tries < s.order.length; tries++) {
    idx++;
    if (idx >= s.order.length) {
      idx = 0;
      round++;
    }
    if (round > s.rounds) break;
    fallback ??= { idx, round };
    if (!s.away.includes(s.order[idx])) {
      fallback = { idx, round };
      break;
    }
  }
  if (!fallback) return gameOver(s);
  s.cur = fallback.idx;
  s.round = fallback.round;
  startTurn(s, t, random);
}

function guessers(s: DrawState): PlayerId[] {
  return s.order.filter((id) => id !== s.drawer && !s.away.includes(id));
}

function checkAllGuessed(s: DrawState, t: number) {
  if (s.phase !== 'draw') return;
  const g = guessers(s);
  if (g.length > 0 && g.every((id) => s.guessed.includes(id))) endTurn(s, 'all', t);
}

/** Mark a player as present again (any action from them proves they're connected). */
function markBack(s: DrawState, id: PlayerId) {
  if (!s.away.includes(id)) return;
  s.away = s.away.filter((x) => x !== id);
  if (id === s.drawer) s.drawerAwaySince = null;
}

const int = (v: unknown, lo: number, hi: number): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : null;

/** Validates a flat point array, clamps + rounds coordinates. Returns null if malformed. */
function cleanPoints(p: unknown, max: number): number[] | null {
  if (!Array.isArray(p) || p.length === 0 || p.length % 2 !== 0 || p.length > max * 2) return null;
  const out: number[] = new Array(p.length);
  for (let i = 0; i < p.length; i++) {
    const v = p[i];
    if (typeof v !== 'number' || !Number.isFinite(v)) return null;
    const lim = i % 2 === 0 ? CANVAS_W : CANVAS_H;
    out[i] = Math.round(Math.min(lim, Math.max(0, v)));
  }
  return out;
}

const relay = (data: DrawEvent): GameEvent[] => [{ to: 'others', data }];

// ---------- module ----------

type Action =
  | { t: 'sync' }
  | { t: 'pick'; i: number }
  | { t: 'guess'; text: string }
  | { t: 'start'; id: number; c: number; s: number; p: number[] }
  | { t: 'pts'; id: number; from: number; p: number[] }
  | { t: 'end'; id: number; p: number[] }
  | { t: 'undo' }
  | { t: 'clear' };

export const draw: GameModule<DrawState, Action, DrawView> = {
  meta: {
    id: 'draw',
    name: 'Draw & Guess',
    description: 'Take turns drawing a secret word while everyone races to guess it.',
    icon: '🎨',
    minPlayers: 2,
    maxPlayers: 12,
    joinMidGame: true,
    options: [
      {
        key: 'drawTime',
        label: 'Drawing time',
        type: 'select',
        choices: [60, 80, 100, 120].map((v) => ({ value: v, label: `${v} s` })),
        default: 80,
      },
      {
        key: 'rounds',
        label: 'Rounds',
        type: 'select',
        choices: [
          { value: 1, label: 'Everyone draws once' },
          { value: 2, label: 'Everyone draws twice' },
          { value: 3, label: 'Everyone draws 3 times' },
        ],
        default: 2,
      },
      {
        key: 'difficulty',
        label: 'Words',
        type: 'select',
        choices: [
          { value: 'easy', label: 'Easy' },
          { value: 'mixed', label: 'Mixed' },
          { value: 'hard', label: 'Hard' },
        ],
        default: 'mixed',
      },
    ],
  },

  setup({ players, options, random }) {
    const drawTime = [60, 80, 100, 120].includes(Number(options.drawTime)) ? Number(options.drawTime) : 80;
    const rounds = [1, 2, 3].includes(Number(options.rounds)) ? Number(options.rounds) : 2;
    const difficulty = ['easy', 'mixed', 'hard'].includes(String(options.difficulty)) ? String(options.difficulty) : 'mixed';
    const s: DrawState = {
      phase: 'choose',
      rounds,
      round: 1,
      drawMs: drawTime * 1000,
      difficulty,
      order: [...players],
      cur: -1,
      drawer: null,
      scores: Object.fromEntries(players.map((p) => [p, 0])),
      away: [],
      drawerAwaySince: null,
      turnId: 0,
      choices: [],
      word: null,
      revealed: [],
      deadline: null,
      drawStart: null,
      guessed: [],
      turnPoints: {},
      revealReason: null,
      usedWords: [],
      strokes: [],
      totalPoints: 0,
      drawRev: 0,
      feed: [],
      feedSeq: 0,
      lastGuessAt: {},
    };
    nextTurn(s, now(), random);
    return s;
  },

  action(s, pid, a, random): ActionReturn<DrawState> {
    const type = (a as { t?: unknown })?.t;
    if (type === 'sync') {
      // Also a "hello": proves this player is connected again.
      const wasAway = s.away.includes(pid);
      markBack(s, pid);
      const strokes = s.strokes.map((st) => ({ ...st, p: [...st.p] }));
      const data: DrawEvent = { t: 'sync', turn: s.turnId, rev: s.drawRev, strokes };
      return { state: s, events: [{ to: pid, data }], skipView: !wasAway };
    }
    if (s.phase === 'over') return { error: 'The game is over' };
    if (!s.order.includes(pid)) return { error: 'You are watching this game' };
    const wasAway = s.away.includes(pid);
    markBack(s, pid);
    const t = now();
    const isDrawer = pid === s.drawer;

    switch (type) {
      case 'pick': {
        if (!isDrawer || s.phase !== 'choose') return { error: 'Not your turn to pick' };
        const i = int((a as { i?: unknown }).i, 0, s.choices.length - 1);
        if (i === null) return { error: 'Bad choice' };
        beginDrawing(s, s.choices[i], t);
        return { state: s };
      }

      case 'guess': {
        if (s.phase !== 'draw' || !s.word) return { error: 'No guessing right now' };
        if (isDrawer) return { error: 'You are drawing' };
        if (s.guessed.includes(pid)) return { error: 'You already got it' };
        const raw = (a as { text?: unknown }).text;
        if (typeof raw !== 'string') return { error: 'Bad guess' };
        const text = raw.replace(/\s+/g, ' ').trim().slice(0, MAX_GUESS_LENGTH);
        if (!text) return { error: 'Type a guess' };
        if (t - (s.lastGuessAt[pid] ?? 0) < GUESS_INTERVAL_MS) return { error: 'Slow down a little' };
        s.lastGuessAt[pid] = t;
        const verdict = judgeGuess(text, s.word);
        if (verdict === 'correct') {
          const frac = Math.min(1, Math.max(0, ((s.deadline ?? t) - t) / s.drawMs));
          const pts = Math.round(50 + 50 * frac) + (s.guessed.length === 0 ? FIRST_BONUS : 0);
          s.guessed.push(pid);
          s.scores[pid] = (s.scores[pid] ?? 0) + pts;
          s.turnPoints[pid] = (s.turnPoints[pid] ?? 0) + pts;
          if (s.drawer) {
            s.scores[s.drawer] = (s.scores[s.drawer] ?? 0) + DRAWER_POINTS;
            s.turnPoints[s.drawer] = (s.turnPoints[s.drawer] ?? 0) + DRAWER_POINTS;
          }
          pushFeed(s, { kind: 'correct', by: pid });
          checkAllGuessed(s, t);
        } else {
          pushFeed(s, { kind: verdict === 'close' ? 'close' : 'guess', by: pid, text });
        }
        return { state: s };
      }

      case 'start':
      case 'pts':
      case 'end':
      case 'undo':
      case 'clear': {
        if (!isDrawer || s.phase !== 'draw') return { error: 'You can’t draw right now' };
        const turn = s.turnId;
        // Coming back from "away" changes the view (scoreboard), so don't skip it then.
        const skipView = !wasAway;
        if (type === 'undo') {
          const last = s.strokes.pop();
          if (!last) return { error: 'Nothing to undo' };
          s.totalPoints -= last.p.length / 2;
          s.drawRev++;
          return { state: s, events: relay({ t: 'undo', turn, rev: s.drawRev }), skipView };
        }
        if (type === 'clear') {
          s.strokes = [];
          s.totalPoints = 0;
          s.drawRev++;
          return { state: s, events: relay({ t: 'clear', turn, rev: s.drawRev }), skipView };
        }
        const id = int((a as { id?: unknown }).id, 0, 1e9);
        if (id === null) return { error: 'Bad stroke' };
        if (type === 'start') {
          const { c, s: size } = a as { c?: unknown; s?: unknown };
          const ci = int(c, ERASER, COLORS.length - 1);
          const si = int(size, 0, SIZES.length - 1);
          const p = cleanPoints((a as { p?: unknown }).p, 1);
          if (ci === null || si === null || !p) return { error: 'Bad stroke' };
          if (s.strokes.some((st) => st.id === id)) return { error: 'Bad stroke' };
          if (s.strokes.length >= MAX_STROKES || s.totalPoints + 1 > MAX_POINTS_TOTAL) {
            return { error: 'The canvas is full — undo or clear' };
          }
          const stroke: Stroke = { id, c: ci, s: si, p, done: false };
          s.strokes.push(stroke);
          s.totalPoints += 1;
          s.drawRev++;
          return { state: s, events: relay({ t: 'start', turn, rev: s.drawRev, stroke: { ...stroke, p: [...p] } }), skipView };
        }
        const stroke = s.strokes.find((st) => st.id === id);
        if (!stroke || stroke.done) return { error: 'Unknown stroke' };
        if (type === 'pts') {
          const from = int((a as { from?: unknown }).from, 1, MAX_POINTS_PER_STROKE);
          const p = cleanPoints((a as { p?: unknown }).p, MAX_POINTS_PER_BATCH);
          if (from === null || !p) return { error: 'Bad points' };
          // Replace anything from `from` on (a resend), append if a batch went missing (gap = straight line).
          const have = stroke.p.length / 2;
          const keep = Math.min(have, from);
          const room = Math.min(MAX_POINTS_PER_STROKE - keep, MAX_POINTS_TOTAL - (s.totalPoints - have + keep));
          if (room <= 0) return { error: 'Stroke too long' };
          const add = p.slice(0, room * 2);
          stroke.p.length = keep * 2;
          stroke.p.push(...add);
          s.totalPoints += keep + add.length / 2 - have;
          return { state: s, events: relay({ t: 'pts', turn, id, from: keep, p: add }), skipView };
        }
        // end: the full point list (makes the stroke whole even if volatile batches were dropped)
        const p = cleanPoints((a as { p?: unknown }).p, MAX_POINTS_PER_STROKE);
        if (!p) return { error: 'Bad points' };
        const have = stroke.p.length / 2;
        const room = Math.max(1, MAX_POINTS_TOTAL - (s.totalPoints - have));
        stroke.p = p.slice(0, room * 2);
        stroke.done = true;
        s.totalPoints += stroke.p.length / 2 - have;
        s.drawRev++;
        return { state: s, events: relay({ t: 'end', turn, rev: s.drawRev, id, p: [...stroke.p] }), skipView };
      }

      default:
        void random;
        return { error: 'Unknown action' };
    }
  },

  view(s, pid): DrawView {
    const me = pid && s.order.includes(pid) ? pid : null;
    const showWord =
      s.phase === 'reveal' || s.phase === 'over' || (!!me && s.phase === 'draw' && (me === s.drawer || s.guessed.includes(me)));
    return {
      phase: s.phase,
      round: s.round,
      rounds: s.rounds,
      drawMs: s.drawMs,
      order: s.order,
      drawer: s.drawer,
      scores: s.scores,
      away: s.away,
      turnId: s.turnId,
      choices: me && me === s.drawer && s.phase === 'choose' ? s.choices : null,
      word: showWord ? s.word : null,
      hint: s.phase === 'draw' && s.word ? hintFor(s.word, s.revealed) : null,
      deadline: s.deadline,
      guessed: s.guessed,
      turnPoints: s.turnPoints,
      revealReason: s.revealReason,
      feed: s.feed.filter((e) => e.kind !== 'close' || e.by === me),
      drawRev: s.drawRev,
    };
  },

  result(s): GameResult | null {
    if (s.phase !== 'over') return null;
    const players = s.order;
    if (players.length === 0) return { winners: [], draw: true, summary: 'Everyone left' };
    const best = Math.max(...players.map((id) => s.scores[id] ?? 0));
    const winners = players.filter((id) => (s.scores[id] ?? 0) === best);
    if (winners.length === players.length && players.length > 1) {
      return { winners: [], draw: true, summary: `Everyone tied with ${best} points` };
    }
    return { winners, summary: `${best} points` };
  },

  playerJoined(s, pid) {
    if (s.phase === 'over') return { state: s };
    markBack(s, pid);
    if (!s.order.includes(pid)) s.order.push(pid);
    s.scores[pid] ??= 0;
    return { state: s };
  },

  playerLeft(s, pid) {
    if (s.phase === 'over') return { state: s };
    const i = s.order.indexOf(pid);
    if (i === -1) return { state: s };
    s.order.splice(i, 1);
    s.away = s.away.filter((x) => x !== pid);
    if (i <= s.cur) s.cur--;
    const t = now();
    if (s.order.length < 2) {
      if (s.phase === 'choose' || s.phase === 'draw') endTurn(s, 'left', t);
      gameOver(s);
      return { state: s };
    }
    if (pid === s.drawer && (s.phase === 'choose' || s.phase === 'draw')) endTurn(s, 'left', t);
    else checkAllGuessed(s, t);
    return { state: s };
  },

  playerDisconnected(s, pid) {
    if (s.phase === 'over' || !s.order.includes(pid) || s.away.includes(pid)) return { state: s };
    s.away.push(pid);
    const t = now();
    if (pid === s.drawer && s.phase === 'draw') s.drawerAwaySince = t;
    checkAllGuessed(s, t);
    return { state: s };
  },

  nextTick(s) {
    if (s.phase === 'over' || s.deadline == null) return null;
    let at = s.deadline;
    if (s.phase === 'draw') {
      if (s.drawerAwaySince != null) at = Math.min(at, s.drawerAwaySince + DRAWER_AWAY_MS);
      if (s.word && s.drawStart != null && s.revealed.length < maxHints(s.word)) {
        const half = Math.ceil(maxHints(s.word) / 2);
        const frac = s.revealed.length < half ? 0.5 : 0.75;
        at = Math.min(at, s.drawStart + Math.ceil(s.drawMs * frac));
      }
    }
    return at;
  },

  tick(s, t, random) {
    if (s.phase === 'choose') {
      if (t < (s.deadline ?? 0)) return { state: s };
      beginDrawing(s, s.choices[Math.floor(random() * s.choices.length)] ?? s.choices[0], t);
      return { state: s };
    }
    if (s.phase === 'draw') {
      if (t >= (s.deadline ?? 0)) {
        endTurn(s, 'time', t);
        return { state: s };
      }
      if (s.drawerAwaySince != null && t >= s.drawerAwaySince + DRAWER_AWAY_MS) {
        endTurn(s, 'away', t);
        return { state: s };
      }
      if (s.word && s.drawStart != null) {
        const due = hintsDue(s.word, (t - s.drawStart) / s.drawMs);
        const hidden = [...s.word].map((ch, i) => (isLetter(ch) && !s.revealed.includes(i) ? i : -1)).filter((i) => i >= 0);
        while (s.revealed.length < due && hidden.length > 0) {
          s.revealed.push(hidden.splice(Math.floor(random() * hidden.length), 1)[0]);
        }
      }
      return { state: s };
    }
    if (s.phase === 'reveal') {
      if (t < (s.deadline ?? 0)) return { state: s };
      nextTurn(s, t, random);
      return { state: s };
    }
    return { state: s };
  },
};
