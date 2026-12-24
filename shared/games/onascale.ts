import type { ActionContext, ActionReturn, GameModule, GameResult, PlayerId } from './types.ts';
import { canManage } from '../roles.ts';
import { SPECTRA } from './onascale-spectra.ts';

/**
 * On a Scale: a clue-and-guess party game for 3–12 players.
 * Each turn one player (rotating) sees a spectrum with two opposite ends and a secret target from 1 to 10.
 * They give a one-line clue; everyone else places a guess on the 1–10 scale at the same time. Guessers score by
 * closeness (exact 3, one off 2, two off 1); the clue-giver scores the guessers' average, rounded.
 *
 * Hidden information: view() hides the target from everyone but the clue-giver, and everyone else's guess until
 * the reveal (only who has guessed).
 */

export const REVEAL_MS = 12_000;
export const CLUE_MAX = 60;
export const MIN = 1;
export const MAX = 10;

/** Deadlines need wall-clock time in setup/action/leave hooks; tests may replace `clock.now`. */
export const clock = { now: () => Date.now() };

export type Phase = 'clue' | 'guess' | 'reveal' | 'over';
/** scored: normal turn · noclue: the clue-giver ran out of time · left: the clue-giver left. */
export type Outcome = 'scored' | 'noclue' | 'left';

export interface TurnSummary {
  turn: number;
  giver: PlayerId;
  left: string;
  right: string;
  target: number;
  clue: string | null;
  guesses: Record<PlayerId, number>;
  points: Record<PlayerId, number>;
  outcome: Outcome;
}

interface Turn {
  giver: PlayerId;
  spectrum: number;
  target: number;
  clue: string | null;
  /** Who guesses this turn (everyone seated at the start of the turn except the giver). */
  guessers: PlayerId[];
  guesses: Record<PlayerId, number>;
  points: Record<PlayerId, number>;
  outcome: Outcome | null;
}

export interface ScaleState {
  clueMs: number;
  guessMs: number;
  players: PlayerId[];
  waiting: PlayerId[];
  scores: Record<PlayerId, number>;
  /** Clue-givers still to come, in order. */
  queue: PlayerId[];
  turn: number;
  phase: Phase;
  deadline: number | null;
  t: Turn;
  ready: PlayerId[];
  history: TurnSummary[];
  usedSpectra: number[];
  endedEarly: boolean;
}

export type ScaleAction =
  | { type: 'clue'; text: string }
  | { type: 'guess'; value: number }
  | { type: 'ready'; ready?: boolean }
  | { type: 'skip' };

export interface ScaleView {
  phase: Phase;
  turn: number;
  totalTurns: number;
  deadline: number | null;
  phaseMs: number;
  role: 'giver' | 'guesser' | 'waiting' | 'spectator';
  giver: PlayerId;
  left: string;
  right: string;
  /** Only for the clue-giver, and for everyone at the reveal. */
  target: number | null;
  clue: string | null;
  guessers: PlayerId[];
  /** Who has guessed (not what) until the reveal. */
  guessed: PlayerId[];
  myGuess: number | null;
  /** Everyone's guesses, only at the reveal. */
  guesses: Record<PlayerId, number> | null;
  points: Record<PlayerId, number> | null;
  outcome: Outcome | null;
  ready: PlayerId[];
  players: PlayerId[];
  waiting: PlayerId[];
  scores: Record<PlayerId, number>;
  history: TurnSummary[];
  endedEarly: boolean;
}

// ---------- helpers ----------

export function cleanText(s: unknown): string {
  return String(s ?? '').replace(/\s+/g, ' ').trim();
}

/** Guess points by distance from the target: exact 3, one off 2, two off 1. */
export function closeness(guess: number, target: number): number {
  return Math.max(0, 3 - Math.abs(guess - target));
}

const num = (v: unknown, choices: number[], d: number) => (choices.includes(Number(v)) ? Number(v) : d);

function allIn(list: PlayerId[], everyone: PlayerId[]) {
  return everyone.every((p) => list.includes(p));
}

function pickSpectrum(s: ScaleState, random: () => number): number {
  let pool = SPECTRA.map((_, i) => i).filter((i) => !s.usedSpectra.includes(i));
  if (pool.length === 0) {
    s.usedSpectra = [];
    pool = SPECTRA.map((_, i) => i);
  }
  const i = pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
  s.usedSpectra.push(i);
  return i;
}

function startTurn(s: ScaleState, random: () => number, now: number) {
  // Newcomers guess from this turn on and get one clue turn of their own at the end.
  for (const p of s.waiting) {
    if (s.players.includes(p)) continue;
    s.players.push(p);
    s.queue.push(p);
    s.scores[p] ??= 0;
  }
  s.waiting = [];
  s.queue = s.queue.filter((p) => s.players.includes(p));
  const giver = s.queue.shift();
  if (!giver || s.players.length < 2) {
    if (giver || s.queue.length) s.endedEarly = true;
    s.phase = 'over';
    s.deadline = null;
    s.ready = [];
    return;
  }
  s.turn++;
  s.t = {
    giver,
    spectrum: pickSpectrum(s, random),
    target: MIN + Math.min(MAX - MIN, Math.floor(random() * (MAX - MIN + 1))),
    clue: null,
    guessers: s.players.filter((p) => p !== giver),
    guesses: {},
    points: {},
    outcome: null,
  };
  s.ready = [];
  s.phase = 'clue';
  s.deadline = now + s.clueMs;
}

function finishTurn(s: ScaleState, outcome: Outcome, now: number) {
  const t = s.t;
  t.outcome = outcome;
  const pts: Record<PlayerId, number> = {};
  if (outcome === 'scored') {
    const scored = t.guessers.filter((p) => p in t.guesses);
    for (const p of t.guessers) pts[p] = p in t.guesses ? closeness(t.guesses[p], t.target) : 0;
    const avg = scored.length ? scored.reduce((n, p) => n + pts[p], 0) / scored.length : 0;
    if (s.players.includes(t.giver)) pts[t.giver] = Math.round(avg);
  }
  t.points = pts;
  for (const [p, n] of Object.entries(pts)) s.scores[p] = (s.scores[p] ?? 0) + n;
  const [left, right] = SPECTRA[t.spectrum];
  s.history.push({
    turn: s.turn,
    giver: t.giver,
    left,
    right,
    target: t.target,
    clue: t.clue,
    guesses: { ...t.guesses },
    points: { ...pts },
    outcome,
  });
  s.phase = 'reveal';
  s.ready = [];
  s.deadline = now + REVEAL_MS;
}

function maybeFinishGuessing(s: ScaleState, now: number) {
  if (s.phase === 'guess' && allIn(Object.keys(s.t.guesses), s.t.guessers)) finishTurn(s, 'scored', now);
}

function phaseLength(s: ScaleState): number {
  return s.phase === 'clue' ? s.clueMs : s.phase === 'guess' ? s.guessMs : s.phase === 'reveal' ? REVEAL_MS : 0;
}

// ---------- module ----------

export const onascale: GameModule<ScaleState, ScaleAction, ScaleView> = {
  meta: {
    id: 'onascale',
    name: 'On a Scale',
    description: 'One clue, a secret spot between two extremes. Slide your guess as close as you can.',
    icon: '🎚️',
    minPlayers: 3,
    maxPlayers: 12,
    joinMidGame: true,
    options: [
      {
        key: 'laps',
        label: 'Clues each',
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
          { value: 45, label: '45s' },
          { value: 60, label: '60s' },
          { value: 90, label: '90s' },
        ],
        default: 60,
      },
      {
        key: 'guessSecs',
        label: 'Guess timer',
        type: 'select',
        choices: [
          { value: 20, label: '20s' },
          { value: 30, label: '30s' },
          { value: 45, label: '45s' },
        ],
        default: 30,
      },
    ],
  },

  setup({ players, options, random, previous }) {
    const laps = num(options.laps, [1, 2, 3], 2);
    const prev = previous as Partial<ScaleState> | undefined;
    const s: ScaleState = {
      clueMs: num(options.clueSecs, [45, 60, 90], 60) * 1000,
      guessMs: num(options.guessSecs, [20, 30, 45], 30) * 1000,
      players: [...players],
      waiting: [],
      scores: Object.fromEntries(players.map((p) => [p, 0])),
      queue: Array.from({ length: laps }, () => players).flat(),
      turn: 0,
      phase: 'clue',
      deadline: null,
      t: undefined as unknown as Turn,
      ready: [],
      history: [],
      // Rematches skip the spectrums the last game used (while there are enough fresh ones).
      usedSpectra: Array.isArray(prev?.usedSpectra) ? prev.usedSpectra.filter((i) => Number.isInteger(i)) : [],
      endedEarly: false,
    };
    if (SPECTRA.length - s.usedSpectra.length < s.queue.length) s.usedSpectra = [];
    startTurn(s, random, clock.now());
    return s;
  },

  action(s, pid, a, random, ctx?: ActionContext): ActionReturn<ScaleState> {
    if (s.phase === 'over') return { error: 'The game is over' };
    const now = clock.now();
    const t = s.t;
    switch (a?.type) {
      case 'clue': {
        if (s.phase !== 'clue') return { error: 'Not the clue phase' };
        if (pid !== t.giver) return { error: 'You’re not giving the clue' };
        const text = cleanText(a.text);
        if (!text) return { error: 'Type a clue' };
        if (text.length > CLUE_MAX) return { error: `Keep it short (${CLUE_MAX} characters max)` };
        if (/\d/.test(text)) return { error: 'No numbers in the clue!' };
        t.clue = text;
        s.phase = 'guess';
        s.deadline = now + s.guessMs;
        maybeFinishGuessing(s, now);
        return { state: s };
      }
      case 'guess': {
        if (s.phase !== 'guess') return { error: 'Not guessing now' };
        if (!t.guessers.includes(pid)) return { error: pid === t.giver ? 'You gave the clue — sit tight' : 'You’re not guessing this turn' };
        const v = Number(a.value);
        if (!Number.isInteger(v) || v < MIN || v > MAX) return { error: `Pick a number from ${MIN} to ${MAX}` };
        t.guesses[pid] = v;
        maybeFinishGuessing(s, now);
        return { state: s };
      }
      case 'ready': {
        if (s.phase !== 'reveal') return { error: 'Nothing to get ready for' };
        if (!s.players.includes(pid)) return { error: 'You’re not in this game' };
        const want = a.ready ?? !s.ready.includes(pid);
        s.ready = s.ready.filter((p) => p !== pid);
        if (want) s.ready.push(pid);
        if (allIn(s.ready, s.players)) startTurn(s, random, now);
        return { state: s };
      }
      case 'skip': {
        if (!canManage(ctx, pid)) return { error: 'Only the host can skip' };
        if (s.phase !== 'reveal') return { error: 'Can’t skip now' };
        startTurn(s, random, now);
        return { state: s };
      }
      default:
        return { error: 'Unknown action' };
    }
  },

  view(s, pid): ScaleView {
    const t = s.t;
    const revealed = s.phase === 'reveal' || s.phase === 'over';
    let role: ScaleView['role'] = 'spectator';
    if (pid && pid === t.giver && s.players.includes(pid)) role = 'giver';
    else if (pid && t.guessers.includes(pid)) role = 'guesser';
    else if (pid && (s.waiting.includes(pid) || s.players.includes(pid))) role = 'waiting';
    const [left, right] = SPECTRA[t.spectrum];
    return {
      phase: s.phase,
      turn: s.turn,
      totalTurns: s.turn + (s.phase === 'over' ? 0 : s.queue.filter((p) => s.players.includes(p)).length + s.waiting.length),
      deadline: s.deadline,
      phaseMs: phaseLength(s),
      role,
      giver: t.giver,
      left,
      right,
      target: revealed || role === 'giver' ? t.target : null,
      clue: t.clue,
      guessers: [...t.guessers],
      guessed: t.guessers.filter((p) => p in t.guesses),
      myGuess: pid && pid in t.guesses ? t.guesses[pid] : null,
      guesses: revealed ? { ...t.guesses } : null,
      points: revealed ? { ...t.points } : null,
      outcome: revealed ? t.outcome : null,
      ready: [...s.ready],
      players: [...s.players],
      waiting: [...s.waiting],
      scores: { ...s.scores },
      history: s.history.map((h) => ({ ...h, guesses: { ...h.guesses }, points: { ...h.points } })),
      endedEarly: s.endedEarly,
    };
  },

  result(s): GameResult | null {
    if (s.phase !== 'over') return null;
    const ranked = [...s.players, ...s.waiting.filter((p) => !s.players.includes(p))];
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
    s.queue = s.queue.filter((p) => p !== pid);
    s.ready = s.ready.filter((p) => p !== pid);
    if (s.phase === 'over' || !wasPlayer) return { state: s };
    const now = clock.now();
    const t = s.t;
    if (s.players.length + s.waiting.length < 2) {
      s.endedEarly = true;
      s.phase = 'over';
      s.deadline = null;
      return { state: s };
    }
    if (s.phase === 'reveal') {
      // Starting the next turn needs randomness: let the timer do it right away.
      if (allIn(s.ready, s.players)) s.deadline = now;
      return { state: s };
    }
    if (pid === t.giver) {
      finishTurn(s, 'left', now);
      return { state: s };
    }
    t.guessers = t.guessers.filter((p) => p !== pid);
    delete t.guesses[pid];
    if (t.guessers.length === 0) finishTurn(s, 'scored', now);
    else maybeFinishGuessing(s, now);
    return { state: s };
  },

  nextTick(s) {
    return s.phase === 'over' ? null : s.deadline;
  },

  tick(s, now, random) {
    if (s.phase === 'over' || s.deadline == null) return { error: 'No timer' };
    if (now < s.deadline) return { error: 'Not yet' };
    if (s.phase === 'clue') finishTurn(s, 'noclue', now);
    else if (s.phase === 'guess') finishTurn(s, 'scored', now);
    else startTurn(s, random, now);
    return { state: s };
  },
};
