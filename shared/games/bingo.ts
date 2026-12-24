import type { ActionContext, ActionReturn, GameModule, GameResult, PlayerId } from './types.ts';
import { canManage } from '../roles.ts';

/**
 * Bingo: classic 75-ball bingo for 1–12 players. Each player gets 1–3 unique 5×5 cards (B 1–15, I 16–30,
 * N 31–45 with a free centre, G 46–60, O 61–75). Balls are called automatically every few seconds or by the
 * host. Players daub called numbers themselves (or let auto-daub do it) and shout "Bingo!"; the server checks
 * the claim against their daubs (which can only ever be called numbers). A false claim locks the caller out of
 * claiming for a few seconds. Everyone who completes the pattern on the same ball shares the win: after the
 * first good claim there is a short grace window with no new balls.
 *
 * Hidden information: the order of the remaining balls is never sent. Other players' cards are private until
 * they win.
 */

export const LETTERS = ['B', 'I', 'N', 'G', 'O'] as const;
export const FREE = 0;
export const CENTER = 12;
export const START_MS = 5_000;
/** After the first good claim: others completing on the same ball can still claim. */
export const GRACE_MS = 4_000;
export const LOCK_MS = 8_000;
/** After the last ball, how long players have to claim before the game ends with no winner. */
export const DRY_MS = 20_000;
export const RECENT = 5;

/** Deadlines need wall-clock time in setup/action/leave hooks; tests may replace `clock.now`. */
export const clock = { now: () => Date.now() };

export type Pattern = 'line' | 'corners' | 'full';
export type Phase = 'starting' | 'calling' | 'grace' | 'over';

export interface Win {
  player: PlayerId;
  card: number;
  /** Winning cell indices (row-major, 0–24). */
  cells: number[];
  /** Ball count at the time of the claim. */
  ball: number;
}

export interface FeedItem {
  kind: 'bingo' | 'false';
  player: PlayerId;
  ball: number;
}

export interface BingoState {
  players: PlayerId[];
  cardsPer: number;
  /** Per player: cards as 25 numbers (row-major), FREE in the centre. */
  cards: Record<PlayerId, number[][]>;
  /** Per player per card: daubed cell indices. Ignored with auto-daub. */
  daubs: Record<PlayerId, number[][]>;
  bag: number[];
  called: number[];
  auto: boolean;
  intervalMs: number;
  pattern: Pattern;
  autoDaub: boolean;
  phase: Phase;
  deadline: number | null;
  lockedUntil: Record<PlayerId, number>;
  wins: Win[];
  feed: FeedItem[];
  /** PRNG state for dealing late joiners' cards (playerJoined gets no random source). */
  seed: number;
}

export type BingoAction = { type: 'daub'; card: number; cell: number } | { type: 'bingo' } | { type: 'call' };

export interface BingoView {
  phase: Phase;
  deadline: number | null;
  auto: boolean;
  intervalMs: number;
  pattern: Pattern;
  autoDaub: boolean;
  seated: boolean;
  /** Your cards (empty for spectators). */
  cards: number[][];
  /** Your daubed cell indices per card (auto-daub: the called ones). */
  daubs: number[][];
  called: number[];
  /** Most recent first. */
  recent: number[];
  remaining: number;
  lockedUntil: number | null;
  wins: Win[];
  /** Winning players' cards, revealed with their win. */
  winCards: Record<string, number[]>;
  feed: FeedItem[];
  players: PlayerId[];
}

// ---------- helpers ----------

export const letterOf = (n: number) => LETTERS[Math.min(4, Math.floor((n - 1) / 15))];
export const ballLabel = (n: number) => `${letterOf(n)} ${n}`;

function pickDistinct(lo: number, hi: number, k: number, random: () => number): number[] {
  const pool = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
  const out: number[] = [];
  for (let i = 0; i < k; i++) {
    const j = Math.min(pool.length - 1, Math.floor(random() * pool.length));
    out.push(pool.splice(j, 1)[0]);
  }
  return out;
}

/** A random 75-ball card: column c holds 5 distinct numbers from c*15+1 … c*15+15, centre free. */
export function makeCard(random: () => number): number[] {
  const cells = new Array<number>(25).fill(FREE);
  for (let c = 0; c < 5; c++) {
    const nums = pickDistinct(c * 15 + 1, c * 15 + 15, 5, random);
    for (let r = 0; r < 5; r++) if (r * 5 + c !== CENTER) cells[r * 5 + c] = nums[r];
  }
  return cells;
}

export function shuffle<T>(arr: T[], random: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(random() * (i + 1)));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const LINES: number[][] = (() => {
  const l: number[][] = [];
  for (let r = 0; r < 5; r++) l.push([0, 1, 2, 3, 4].map((c) => r * 5 + c));
  for (let c = 0; c < 5; c++) l.push([0, 1, 2, 3, 4].map((r) => r * 5 + c));
  l.push([0, 6, 12, 18, 24], [4, 8, 12, 16, 20]);
  return l;
})();

export function patternSets(p: Pattern): number[][] {
  if (p === 'corners') return [[0, 4, 20, 24]];
  if (p === 'full') return [Array.from({ length: 25 }, (_, i) => i)];
  return LINES;
}

/** The first completed pattern on a card given its marked cells (the free centre always counts), or null. */
export function findWin(marked: Iterable<number>, pattern: Pattern): number[] | null {
  const m = new Set(marked);
  m.add(CENTER);
  return patternSets(pattern).find((set) => set.every((i) => m.has(i))) ?? null;
}

/** Cells of `card` whose numbers have been called (plus the free centre). */
export function calledCells(card: number[], called: Iterable<number>): number[] {
  const c = new Set(called);
  return card.map((n, i) => (n === FREE || c.has(n) ? i : -1)).filter((i) => i >= 0);
}

function marksOf(s: BingoState, pid: PlayerId, card: number): number[] {
  if (s.autoDaub) return calledCells(s.cards[pid][card], s.called);
  return s.daubs[pid]?.[card] ?? [];
}

/** Small deterministic PRNG (mulberry32) whose state lives in the game state. */
function seededRandom(s: BingoState): () => number {
  return () => {
    s.seed = (s.seed + 0x6d2b79f5) >>> 0;
    let t = s.seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const num = (v: unknown, choices: number[], d: number) => (choices.includes(Number(v)) ? Number(v) : d);

function dealCards(s: BingoState, pid: PlayerId, random: () => number) {
  const seen = new Set(Object.values(s.cards).flat().map((c) => c.join(',')));
  const cards: number[][] = [];
  while (cards.length < s.cardsPer) {
    const c = makeCard(random);
    const key = c.join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    cards.push(c);
  }
  s.cards[pid] = cards;
  s.daubs[pid] = cards.map(() => []);
}

function callBall(s: BingoState, now: number) {
  const n = s.bag.shift();
  if (n != null) s.called.push(n);
  if (s.bag.length === 0) s.deadline = now + DRY_MS;
  else s.deadline = s.auto ? now + s.intervalMs : null;
}

function end(s: BingoState) {
  s.phase = 'over';
  s.deadline = null;
}

// ---------- module ----------

export const bingo: GameModule<BingoState, BingoAction, BingoView> = {
  meta: {
    id: 'bingo',
    name: 'Bingo',
    description: 'Classic 75-ball bingo. Daub your card as the balls drop and shout Bingo first!',
    icon: '🎱',
    minPlayers: 1,
    maxPlayers: 12,
    joinMidGame: true,
    options: [
      {
        key: 'pattern',
        label: 'To win',
        type: 'select',
        choices: [
          { value: 'line', label: 'A line (row, column or diagonal)' },
          { value: 'corners', label: 'Four corners' },
          { value: 'full', label: 'Full house' },
        ],
        default: 'line',
      },
      {
        key: 'cards',
        label: 'Cards each',
        type: 'select',
        choices: [
          { value: 1, label: '1' },
          { value: 2, label: '2' },
          { value: 3, label: '3' },
        ],
        default: 1,
      },
      {
        key: 'caller',
        label: 'Caller',
        type: 'select',
        choices: [
          { value: 'auto', label: 'Automatic' },
          { value: 'host', label: 'Host calls' },
        ],
        default: 'auto',
      },
      {
        key: 'speed',
        label: 'Ball every',
        type: 'select',
        choices: [
          { value: 4, label: '4s' },
          { value: 6, label: '6s' },
          { value: 8, label: '8s' },
        ],
        default: 6,
        showIf: { caller: ['auto'] },
      },
      {
        key: 'autoDaub',
        label: 'Auto-daub',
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
    const pattern: Pattern = options.pattern === 'corners' || options.pattern === 'full' ? options.pattern : 'line';
    const s: BingoState = {
      players: [...players],
      cardsPer: num(options.cards, [1, 2, 3], 1),
      cards: {},
      daubs: {},
      bag: shuffle(
        Array.from({ length: 75 }, (_, i) => i + 1),
        random,
      ),
      called: [],
      auto: options.caller !== 'host',
      intervalMs: num(options.speed, [4, 6, 8], 6) * 1000,
      pattern,
      autoDaub: options.autoDaub === 'on',
      phase: 'starting',
      deadline: clock.now() + START_MS,
      lockedUntil: {},
      wins: [],
      feed: [],
      seed: Math.floor(random() * 2 ** 32) >>> 0,
    };
    for (const p of players) dealCards(s, p, random);
    return s;
  },

  action(s, pid, a, _random, ctx?: ActionContext): ActionReturn<BingoState> {
    if (s.phase === 'over') return { error: 'The game is over' };
    const now = clock.now();
    switch (a?.type) {
      case 'call': {
        if (s.auto) return { error: 'Balls are called automatically' };
        if (!canManage(ctx, pid)) return { error: 'Only the host calls the balls' };
        if (s.phase !== 'calling') return { error: s.phase === 'grace' ? 'Checking for more winners…' : 'Not started yet' };
        if (s.bag.length === 0) return { error: 'No balls left' };
        callBall(s, now);
        return { state: s };
      }
      case 'daub': {
        if (!s.cards[pid]) return { error: 'You have no card' };
        if (s.autoDaub) return { error: 'Auto-daub is on' };
        const card = Number(a.card);
        const cell = Number(a.cell);
        if (!Number.isInteger(card) || card < 0 || card >= s.cards[pid].length) return { error: 'No such card' };
        if (!Number.isInteger(cell) || cell < 0 || cell > 24 || cell === CENTER) return { error: 'Pick a number' };
        const marks = s.daubs[pid][card];
        if (marks.includes(cell)) {
          s.daubs[pid][card] = marks.filter((i) => i !== cell);
        } else {
          if (!s.called.includes(s.cards[pid][card][cell])) return { error: 'That number hasn’t been called' };
          marks.push(cell);
        }
        return { state: s };
      }
      case 'bingo': {
        if (!s.cards[pid]) return { error: 'You have no card' };
        if (s.phase === 'starting') return { error: 'No balls yet!' };
        if (s.wins.some((w) => w.player === pid)) return { error: 'You already have bingo' };
        const lock = s.lockedUntil[pid] ?? 0;
        if (now < lock) return { error: `Easy! You can call again in ${Math.ceil((lock - now) / 1000)}s` };
        const ball = s.called.length;
        for (let c = 0; c < s.cards[pid].length; c++) {
          const cells = findWin(marksOf(s, pid, c), s.pattern);
          if (cells) {
            s.wins.push({ player: pid, card: c, cells, ball });
            s.feed.push({ kind: 'bingo', player: pid, ball });
            s.feed = s.feed.slice(-20);
            if (s.phase === 'calling') {
              s.phase = 'grace';
              s.deadline = now + GRACE_MS;
            }
            return { state: s, events: [{ to: 'all', data: { kind: 'bingo', player: pid } }] };
          }
        }
        s.lockedUntil[pid] = now + LOCK_MS;
        s.feed.push({ kind: 'false', player: pid, ball });
        s.feed = s.feed.slice(-20);
        return { state: s, events: [{ to: 'all', data: { kind: 'false', player: pid } }] };
      }
      default:
        return { error: 'Unknown action' };
    }
  },

  view(s, pid): BingoView {
    const seated = !!pid && !!s.cards[pid];
    const winners = new Set(s.wins.map((w) => w.player));
    return {
      phase: s.phase,
      deadline: s.deadline,
      auto: s.auto,
      intervalMs: s.intervalMs,
      pattern: s.pattern,
      autoDaub: s.autoDaub,
      seated,
      cards: seated ? s.cards[pid!].map((c) => [...c]) : [],
      daubs: seated ? s.cards[pid!].map((_, i) => [...marksOf(s, pid!, i)]) : [],
      called: [...s.called],
      recent: s.called.slice(-RECENT).reverse(),
      remaining: s.bag.length,
      lockedUntil: seated && (s.lockedUntil[pid!] ?? 0) > 0 ? s.lockedUntil[pid!] : null,
      wins: s.wins.map((w) => ({ ...w, cells: [...w.cells] })),
      winCards: Object.fromEntries(s.wins.filter((w) => winners.has(w.player) && s.cards[w.player]).map((w) => [`${w.player}:${w.card}`, [...s.cards[w.player][w.card]]])),
      feed: s.feed.map((f) => ({ ...f })),
      players: [...s.players],
    };
  },

  result(s): GameResult | null {
    if (s.phase !== 'over') return null;
    const winners = [...new Set(s.wins.map((w) => w.player))];
    if (!winners.length) return { winners: [], draw: true, summary: 'No bingo this time' };
    const ball = s.wins[0].ball;
    const what = s.pattern === 'full' ? 'Full house' : s.pattern === 'corners' ? 'Four corners' : 'Bingo';
    return { winners, summary: `${what} on ball ${ball}${winners.length > 1 ? ` — ${winners.length} winners!` : '!'}` };
  },

  playerJoined(s, pid) {
    if (s.phase === 'over' || s.cards[pid]) return { state: s };
    s.players.push(pid);
    dealCards(s, pid, seededRandom(s));
    return { state: s };
  },

  playerLeft(s, pid) {
    if (!s.players.includes(pid)) return { state: s };
    s.players = s.players.filter((p) => p !== pid);
    if (s.phase === 'over') return { state: s };
    if (!s.wins.some((w) => w.player === pid)) {
      delete s.cards[pid];
      delete s.daubs[pid];
    }
    if (s.players.length === 0) end(s);
    return { state: s };
  },

  nextTick(s) {
    return s.phase === 'over' ? null : s.deadline;
  },

  tick(s, now) {
    if (s.phase === 'over' || s.deadline == null) return { error: 'No timer' };
    if (now < s.deadline) return { error: 'Not yet' };
    if (s.phase === 'grace') {
      end(s);
    } else if (s.bag.length === 0) {
      end(s);
    } else if (s.phase === 'starting') {
      s.phase = 'calling';
      callBall(s, now);
    } else {
      callBall(s, now);
    }
    return { state: s };
  },
};
