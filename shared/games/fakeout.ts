import type { ActionContext, ActionReturn, GameModule, GameResult, PlayerId } from './types.ts';
import { canManage } from '../roles.ts';
import { PROMPTS } from './fakeout-prompts.ts';

/**
 * Fake Out: a bluffing trivia game for 3–12 players.
 * Each round shows a surprising-but-true fact with a blank. Everyone secretly writes a believable fake answer,
 * then all the fakes and the truth are shuffled together and everyone picks the one they think is real.
 * +2 for picking the truth, +1 for every player your fake fooled.
 *
 * Hidden information: view() never shows other players' fakes before the pick phase, never which option is the
 * truth or who wrote what before the reveal, and never who picked what before the reveal.
 */

/** Reveal: a short intro, then one option every REVEAL_STEP_MS, then time to read the scores. */
export const REVEAL_INTRO_MS = 1_500;
export const REVEAL_STEP_MS = 2_400;
export const REVEAL_OUTRO_MS = 9_000;
export const FAKE_MAX = 60;

/** Deadlines need wall-clock time in setup/action/leave hooks; tests may replace `clock.now`. */
export const clock = { now: () => Date.now() };

export type Phase = 'write' | 'pick' | 'reveal' | 'over';

export interface Choice {
  id: string;
  text: string;
  /** Who wrote this fake (several players can write the same thing). Empty for the truth. */
  authors: PlayerId[];
  truth: boolean;
}

export interface RoundSummary {
  round: number;
  prompt: string;
  answer: string;
  points: Record<PlayerId, number>;
  /** Players who found the truth. */
  found: PlayerId[];
}

interface Round {
  prompt: number;
  /** Participants this round, in seat order. */
  order: PlayerId[];
  fakes: Record<PlayerId, string>;
  /** Built when the pick phase starts (shuffled). */
  choices: Choice[];
  picks: Record<PlayerId, string>;
  ready: PlayerId[];
  points: Record<PlayerId, number>;
  /** Choice ids in reveal order: least-picked fakes first, the truth last. */
  revealOrder: string[];
}

export interface FakeState {
  rounds: number;
  writeMs: number;
  pickMs: number;
  players: PlayerId[];
  /** Joined mid-round: they watch and join at the next round. */
  waiting: PlayerId[];
  scores: Record<PlayerId, number>;
  used: number[];
  round: number;
  phase: Phase;
  deadline: number | null;
  /** Full length of the current phase's timer. */
  phaseMs: number;
  r: Round;
  history: RoundSummary[];
  endedEarly: boolean;
}

export type FakeAction =
  | { type: 'fake'; text: string }
  | { type: 'pick'; choice: string }
  | { type: 'ready'; ready?: boolean }
  | { type: 'skip' };

export interface ChoiceView {
  id: string;
  text: string;
  /** Your own fake (you can't pick it). */
  mine: boolean;
  /** Reveal only. */
  truth?: boolean;
  authors?: PlayerId[];
  pickedBy?: PlayerId[];
}

export interface FakeView {
  phase: Phase;
  round: number;
  rounds: number;
  deadline: number | null;
  phaseMs: number;
  role: 'player' | 'waiting' | 'spectator';
  prompt: string;
  order: PlayerId[];
  waiting: PlayerId[];
  /** Who has written a fake (write phase onwards). */
  wrote: PlayerId[];
  myFake: string | null;
  choices: ChoiceView[];
  /** Who has picked (not what) until the reveal. */
  picked: PlayerId[];
  myPick: string | null;
  ready: PlayerId[];
  /** Reveal only. */
  answer: string | null;
  revealOrder: string[];
  points: Record<PlayerId, number> | null;
  scores: Record<PlayerId, number>;
  history: RoundSummary[];
  endedEarly: boolean;
}

// ---------- helpers ----------

/** Lowercase, strip accents and punctuation, collapse spaces. */
export function normalize(s: string): string {
  return String(s ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const ARTICLES = new Set(['a', 'an', 'the', 'some']);

/** Comparable tokens: normalised words without articles, trailing plural "s" dropped. */
function tokens(s: string): string[] {
  return normalize(s)
    .split(' ')
    .filter((t) => t && !ARTICLES.has(t))
    .map(singular);
}

/** Rough English singular: "pebbles" → "pebble", "blushes" → "blush", "glass" stays. */
function singular(t: string): string {
  if (t.length <= 3 || !t.endsWith('s') || t.endsWith('ss')) return t;
  if (/(sh|ch|x|z|ss)es$/.test(t)) return t.slice(0, -2);
  return t.slice(0, -1);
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

/** Same answer for grouping identical fakes: equal comparable tokens. */
export function sameText(a: string, b: string): boolean {
  return tokens(a).join(' ') === tokens(b).join(' ');
}

/**
 * Whether a fake is (nearly) the true answer: equal after normalising, a small typo away, or containing every
 * word of the answer (e.g. "a tiny Pringles can" for "a Pringles can").
 */
export function tooClose(fake: string, answers: string[]): boolean {
  const f = tokens(fake);
  const fj = f.join('');
  if (!fj) return false;
  for (const ans of answers) {
    const a = tokens(ans);
    const aj = a.join('');
    if (!aj) continue;
    if (fj === aj) return true;
    if (aj.length >= 4 && !/[0-9]/.test(aj) && editDistance(fj, aj) <= (aj.length >= 8 ? 2 : 1)) return true;
    if (a.every((t) => f.includes(t))) return true;
  }
  return false;
}

export function cleanText(s: unknown): string {
  return String(s ?? '').replace(/\s+/g, ' ').trim();
}

const num = (v: unknown, choices: number[], d: number) => (choices.includes(Number(v)) ? Number(v) : d);

export function revealMs(choices: number): number {
  return REVEAL_INTRO_MS + REVEAL_STEP_MS * choices + REVEAL_OUTRO_MS;
}

function shuffle<T>(arr: T[], random: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(random() * (i + 1)));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function choosePrompt(s: FakeState, random: () => number): number {
  let pool = PROMPTS.map((_, i) => i).filter((i) => !s.used.includes(i));
  if (pool.length === 0) {
    s.used = [];
    pool = PROMPTS.map((_, i) => i);
  }
  const i = pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
  s.used.push(i);
  return i;
}

function setPhase(s: FakeState, phase: Phase, ms: number, now: number) {
  s.phase = phase;
  s.phaseMs = ms;
  s.deadline = phase === 'over' ? null : now + ms;
}

function startRound(s: FakeState, random: () => number, now: number) {
  s.round++;
  s.r = {
    prompt: choosePrompt(s, random),
    order: [...s.players],
    fakes: {},
    choices: [],
    picks: {},
    ready: [],
    points: {},
    revealOrder: [],
  };
  for (const p of s.players) s.scores[p] ??= 0;
  setPhase(s, 'write', s.writeMs, now);
}

function startPick(s: FakeState, random: () => number, now: number) {
  const r = s.r;
  const prompt = PROMPTS[r.prompt];
  const groups: { text: string; authors: PlayerId[] }[] = [];
  for (const p of r.order) {
    const text = r.fakes[p];
    if (!text) continue;
    const g = groups.find((x) => sameText(x.text, text));
    if (g) g.authors.push(p);
    else groups.push({ text, authors: [p] });
  }
  if (groups.length === 0) {
    // Nobody wrote anything: nothing to pick from, go straight to the answer.
    r.choices = [{ id: 'c0', text: prompt.a, authors: [], truth: true }];
    finishRound(s, now);
    return;
  }
  const all = shuffle([...groups.map((g) => ({ ...g, truth: false })), { text: prompt.a, authors: [] as PlayerId[], truth: true }], random);
  r.choices = all.map((c, i) => ({ id: `c${i}`, text: c.text, authors: c.authors, truth: c.truth }));
  r.picks = {};
  setPhase(s, 'pick', s.pickMs, now);
}

function finishRound(s: FakeState, now: number) {
  const r = s.r;
  const pts: Record<PlayerId, number> = Object.fromEntries(r.order.map((p) => [p, 0]));
  const truth = r.choices.find((c) => c.truth)!;
  const found: PlayerId[] = [];
  for (const [p, id] of Object.entries(r.picks)) {
    if (!r.order.includes(p)) continue;
    const c = r.choices.find((x) => x.id === id);
    if (!c) continue;
    if (c.truth) {
      pts[p] += 2;
      found.push(p);
    } else {
      for (const a of c.authors) if (a !== p && a in pts) pts[a] += 1;
    }
  }
  r.points = pts;
  for (const [p, n] of Object.entries(pts)) s.scores[p] = (s.scores[p] ?? 0) + n;
  const pickers = (id: string) => Object.values(r.picks).filter((x) => x === id).length;
  r.revealOrder = r.choices
    .filter((c) => !c.truth)
    .sort((a, b) => pickers(a.id) - pickers(b.id) || a.id.localeCompare(b.id))
    .map((c) => c.id)
    .concat(truth.id);
  s.history.push({ round: s.round, prompt: PROMPTS[r.prompt].q, answer: PROMPTS[r.prompt].a, points: pts, found });
  r.ready = [];
  setPhase(s, 'reveal', revealMs(r.choices.length), now);
}

function endGame(s: FakeState, early: boolean) {
  if (early) s.endedEarly = true;
  setPhase(s, 'over', 0, 0);
}

function nextRound(s: FakeState, random: () => number, now: number) {
  s.players = [...s.players, ...s.waiting.filter((p) => !s.players.includes(p))];
  s.waiting = [];
  if (s.players.length < 2) return endGame(s, s.round < s.rounds);
  if (s.round >= s.rounds) return endGame(s, false);
  startRound(s, random, now);
}

const allIn = (list: PlayerId[], everyone: PlayerId[]) => everyone.length > 0 && everyone.every((p) => list.includes(p));

/** After any change: move on when everyone who can act has acted. */
function settle(s: FakeState, random: () => number, now: number) {
  const r = s.r;
  if (s.phase === 'write' && allIn(Object.keys(r.fakes), r.order)) startPick(s, random, now);
  else if (s.phase === 'pick' && allIn(Object.keys(r.picks), r.order)) finishRound(s, now);
}

// ---------- module ----------

export const fakeout: GameModule<FakeState, FakeAction, FakeView> = {
  meta: {
    id: 'fakeout',
    name: 'Fake Out',
    description: 'Write fake answers to real trivia, then spot the truth among your friends’ fibs.',
    icon: '🤥',
    minPlayers: 3,
    maxPlayers: 12,
    joinMidGame: true,
    options: [
      {
        key: 'rounds',
        label: 'Rounds',
        type: 'select',
        choices: [
          { value: 5, label: '5' },
          { value: 7, label: '7' },
          { value: 10, label: '10' },
        ],
        default: 7,
      },
      {
        key: 'writeSecs',
        label: 'Writing time',
        type: 'select',
        choices: [
          { value: 45, label: '45s' },
          { value: 60, label: '60s' },
          { value: 90, label: '90s' },
        ],
        default: 60,
      },
      {
        key: 'pickSecs',
        label: 'Picking time',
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
    const prev = previous as Partial<FakeState> | undefined;
    const s: FakeState = {
      rounds: num(options.rounds, [5, 7, 10], 7),
      writeMs: num(options.writeSecs, [45, 60, 90], 60) * 1000,
      pickMs: num(options.pickSecs, [20, 30, 45], 30) * 1000,
      players: [...players],
      waiting: [],
      scores: Object.fromEntries(players.map((p) => [p, 0])),
      // Carry used prompts over on a rematch so the same facts don't come straight back.
      used: Array.isArray(prev?.used) ? prev.used.filter((i) => Number.isInteger(i) && i >= 0 && i < PROMPTS.length) : [],
      round: 0,
      phase: 'write',
      deadline: null,
      phaseMs: 0,
      r: undefined as unknown as Round,
      history: [],
      endedEarly: false,
    };
    startRound(s, random, clock.now());
    return s;
  },

  action(s, pid, a, random, ctx?: ActionContext): ActionReturn<FakeState> {
    if (s.phase === 'over') return { error: 'The game is over' };
    const now = clock.now();
    const r = s.r;
    const inRound = r.order.includes(pid);
    switch (a?.type) {
      case 'fake': {
        if (s.phase !== 'write') return { error: 'Writing time is over' };
        if (!inRound) return { error: 'You’re not in this round' };
        const text = cleanText(a.text);
        if (!text) return { error: 'Write a fake answer' };
        if (text.length > FAKE_MAX) return { error: `Keep it short (${FAKE_MAX} characters max)` };
        if (!tokens(text).join('')) return { error: 'Use some letters or numbers' };
        const p = PROMPTS[r.prompt];
        if (tooClose(text, [p.a, ...(p.alts ?? [])])) return { error: 'That’s too close to the truth — try another' };
        r.fakes[pid] = text;
        settle(s, random, now);
        return { state: s };
      }
      case 'pick': {
        if (s.phase !== 'pick') return { error: 'Not picking yet' };
        if (!inRound) return { error: 'You’re not in this round' };
        const c = r.choices.find((x) => x.id === a.choice);
        if (!c) return { error: 'Pick one of the answers' };
        if (c.authors.includes(pid)) return { error: 'You can’t pick your own answer' };
        r.picks[pid] = c.id;
        settle(s, random, now);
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
        if (s.phase === 'write') startPick(s, random, now);
        else if (s.phase === 'pick') finishRound(s, now);
        else nextRound(s, random, now);
        return { state: s };
      }
      default:
        return { error: 'Unknown action' };
    }
  },

  view(s, pid): FakeView {
    const r = s.r;
    const revealed = s.phase === 'reveal' || s.phase === 'over';
    const role: FakeView['role'] = pid && r.order.includes(pid) ? 'player' : pid && s.waiting.includes(pid) ? 'waiting' : 'spectator';
    const me = role === 'player' ? pid : null;
    const choices: ChoiceView[] =
      s.phase === 'write'
        ? []
        : r.choices.map((c) => {
            const v: ChoiceView = { id: c.id, text: c.text, mine: !!me && c.authors.includes(me) };
            if (revealed) {
              v.truth = c.truth;
              v.authors = [...c.authors];
              v.pickedBy = Object.keys(r.picks).filter((p) => r.picks[p] === c.id);
            }
            return v;
          });
    return {
      phase: s.phase,
      round: s.round,
      rounds: s.rounds,
      deadline: s.deadline,
      phaseMs: s.phaseMs,
      role,
      prompt: PROMPTS[r.prompt].q,
      order: [...r.order],
      waiting: [...s.waiting],
      wrote: r.order.filter((p) => p in r.fakes),
      myFake: me ? (r.fakes[me] ?? null) : null,
      choices,
      picked: s.phase === 'write' ? [] : r.order.filter((p) => p in r.picks),
      myPick: me ? (r.picks[me] ?? null) : null,
      ready: [...r.ready],
      answer: revealed ? PROMPTS[r.prompt].a : null,
      revealOrder: revealed ? [...r.revealOrder] : [],
      points: revealed ? { ...r.points } : null,
      scores: { ...s.scores },
      history: s.history.map((h) => ({ ...h, points: { ...h.points }, found: [...h.found] })),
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
    if (s.players.length + s.waiting.length < 2) {
      endGame(s, true);
      return { state: s };
    }
    const r = s.r;
    if (!r.order.includes(pid)) return { state: s };
    r.order = r.order.filter((p) => p !== pid);
    r.ready = r.ready.filter((p) => p !== pid);
    if (s.phase === 'write') {
      delete r.fakes[pid];
    } else if (s.phase === 'pick') {
      // Their fake stays on the board (others may already have picked it); it just scores for nobody.
      delete r.picks[pid];
    } else {
      // Reveal: starting the next round needs randomness; let the timer do it right away.
      if (allIn(r.ready, r.order)) s.deadline = now;
      return { state: s };
    }
    if (r.order.length === 0) {
      s.deadline = now;
      return { state: s };
    }
    // Settling needs randomness only to shuffle; let the timer handle the write → pick move.
    if (s.phase === 'write' && allIn(Object.keys(r.fakes), r.order)) s.deadline = now;
    else if (s.phase === 'pick' && allIn(Object.keys(r.picks), r.order)) finishRound(s, now);
    return { state: s };
  },

  nextTick(s) {
    return s.phase === 'over' ? null : s.deadline;
  },

  tick(s, now, random) {
    if (s.phase === 'over' || s.deadline == null) return { error: 'No timer' };
    if (now < s.deadline) return { error: 'Not yet' };
    if (s.r.order.length === 0 || s.phase === 'reveal') nextRound(s, random, now);
    else if (s.phase === 'write') startPick(s, random, now);
    else finishRound(s, now);
    return { state: s };
  },
};
