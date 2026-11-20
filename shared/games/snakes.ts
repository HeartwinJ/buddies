import type { GameModule, PlayerId } from './types.ts';

/**
 * Snakes and Ladders on a 10×10 boustrophedon board: square 1 is bottom-left, row 1 runs left → right,
 * row 2 right → left, and so on up to 100 (top-left). Tokens start off the board (position 0).
 * The server rolls the die; every move is recorded step by step so clients can replay it.
 */
export const SIDE = 10;
export const LAST = SIDE * SIDE;
/** Moves kept in state for clients to replay / list. */
export const HISTORY = 24;
/** A disconnected player is rolled for automatically after this long (lets the previous move play out). */
export const AUTO_ROLL_MS = 6000;

export type FinishRule = 'any' | 'exact' | 'bounce';

export interface Jump {
  from: number;
  to: number;
}

export interface Board {
  ladders: Jump[];
  snakes: Jump[];
}

export interface SnakesMove {
  /** 1-based move counter (equals state.moveNo after this move). */
  no: number;
  seat: number;
  roll: number;
  from: number;
  /** Every square stepped on, in order (includes the walk back after a bounce). Empty when blocked. */
  path: number[];
  /** Overshot with the exact-roll rule: the token stays put. */
  blocked: boolean;
  /** Overshot with the bounce rule: the path turns around at 100. */
  bounced: boolean;
  /** Snake or ladder taken from the landing square. */
  jump: Jump | null;
  to: number;
  /** Rolled a six (with "six rolls again" on) — same player goes again. */
  again: boolean;
  won: boolean;
  /** Rolled automatically (a disconnected player, or the turn timer ran out). */
  auto: boolean;
}

export interface SnakesState {
  seats: PlayerId[];
  pos: number[];
  rolls: number[];
  turn: number;
  moveNo: number;
  moves: SnakesMove[];
  board: Board;
  /** Layout seed for random boards; null for the classic board. */
  seed: string | null;
  finish: FinishRule;
  sixAgain: boolean;
  winner: number | null;
  /** Seated players who are currently disconnected. */
  away: PlayerId[];
  /** When the current turn started (epoch ms), for the auto-roll timer. */
  turnAt: number;
}

export type SnakesAction = { type: 'roll' };
export type SnakesView = Omit<SnakesState, 'turnAt'>;

/** The classic Milton Bradley layout. */
export const CLASSIC: Board = {
  ladders: [
    { from: 1, to: 38 },
    { from: 4, to: 14 },
    { from: 9, to: 31 },
    { from: 21, to: 42 },
    { from: 28, to: 84 },
    { from: 36, to: 44 },
    { from: 51, to: 67 },
    { from: 71, to: 91 },
    { from: 80, to: 100 },
  ],
  snakes: [
    { from: 16, to: 6 },
    { from: 47, to: 26 },
    { from: 49, to: 11 },
    { from: 56, to: 53 },
    { from: 62, to: 19 },
    { from: 64, to: 60 },
    { from: 87, to: 24 },
    { from: 93, to: 73 },
    { from: 95, to: 75 },
    { from: 98, to: 78 },
  ],
};

/** Row (0 = bottom) and column (0 = left) of a square 1..100. */
export function cellOf(n: number): { row: number; col: number } {
  const row = Math.floor((n - 1) / SIDE);
  const k = (n - 1) % SIDE;
  return { row, col: row % 2 === 0 ? k : SIDE - 1 - k };
}

export const rowOf = (n: number) => Math.floor((n - 1) / SIDE);

export function jumpAt(board: Board, sq: number): Jump | null {
  return board.ladders.find((j) => j.from === sq) ?? board.snakes.find((j) => j.from === sq) ?? null;
}

// ---------- seeded random boards ----------

export const SEED_PATTERN = '^[A-Za-z0-9]{0,12}$';

function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** mulberry32: small deterministic PRNG, identical everywhere. */
export function seededRandom(seed: string): () => number {
  let a = hashSeed(seed);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Why a board is not acceptable, or null if it is fine. Used by the generator and the tests. */
export function boardProblem(b: Board): string | null {
  const ends = new Set<number>();
  for (const j of [...b.ladders, ...b.snakes]) {
    for (const sq of [j.from, j.to]) {
      if (!Number.isInteger(sq) || sq < 1 || sq > LAST) return `square ${sq} out of range`;
      if (ends.has(sq)) return `square ${sq} used twice`;
      ends.add(sq);
    }
  }
  for (const l of b.ladders) if (l.to <= l.from) return `ladder ${l.from}→${l.to} goes down`;
  for (const s of b.snakes) {
    if (s.to >= s.from) return `snake ${s.from}→${s.to} goes up`;
    if (s.from === LAST) return 'snake on 100';
  }
  // Six snake heads in a row would be a wall nobody can roll past.
  const heads = new Set(b.snakes.map((s) => s.from));
  for (let start = 1; start + 5 <= LAST; start++) {
    let all = true;
    for (let k = 0; k < 6 && all; k++) all = heads.has(start + k);
    if (all) return 'six snake heads in a row';
  }
  return null;
}

/** Do the straight segments between two jumps' squares intersect (or touch)? */
function crosses(a: Jump, b: Jump): boolean {
  const p = (n: number) => {
    const c = cellOf(n);
    return { x: c.col, y: c.row };
  };
  const [p1, p2, p3, p4] = [p(a.from), p(a.to), p(b.from), p(b.to)];
  const orient = (o: typeof p1, q: typeof p1, r: typeof p1) => Math.sign((q.x - o.x) * (r.y - o.y) - (q.y - o.y) * (r.x - o.x));
  const between = (o: typeof p1, q: typeof p1, r: typeof p1) =>
    Math.min(o.x, q.x) <= r.x && r.x <= Math.max(o.x, q.x) && Math.min(o.y, q.y) <= r.y && r.y <= Math.max(o.y, q.y);
  const d1 = orient(p3, p4, p1),
    d2 = orient(p3, p4, p2),
    d3 = orient(p1, p2, p3),
    d4 = orient(p1, p2, p4);
  if (d1 !== d2 && d3 !== d4 && d1 * d2 <= 0 && d3 * d4 <= 0) return true;
  return (
    (d1 === 0 && between(p3, p4, p1)) ||
    (d2 === 0 && between(p3, p4, p2)) ||
    (d3 === 0 && between(p1, p2, p3)) ||
    (d4 === 0 && between(p1, p2, p4))
  );
}

/**
 * A random but fair-ish layout: 8–9 ladders and 8–10 snakes, no shared endpoints (so no chains),
 * nothing on square 1 or 100, every snake/ladder spans 1–6 rows, ladders never cross. Same seed → same board.
 */
export function randomBoard(seed: string): Board {
  const rnd = seededRandom(seed.toLowerCase());
  const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
  for (let attempt = 0; attempt < 500; attempt++) {
    const used = new Set<number>([1, LAST]);
    const board: Board = { ladders: [], snakes: [] };
    const nL = int(8, 9);
    const nS = int(8, 10);
    let guard = 0;
    while ((board.ladders.length < nL || board.snakes.length < nS) && guard++ < 2000) {
      const ladder = board.ladders.length < nL && (board.snakes.length >= nS || rnd() < 0.5);
      // Pick the low end and a row span; snakes reach a bit further than ladders.
      // Mostly short ones, the odd long one.
      const span = 1 + Math.floor(rnd() ** 1.6 * (ladder ? 5 : 6));
      const lowRow = int(0, SIDE - 1 - span);
      const low = lowRow * SIDE + int(1, SIDE);
      const high = (lowRow + span) * SIDE + int(1, SIDE);
      if (used.has(low) || used.has(high)) continue;
      // Keep them fairly upright: no long flat diagonals across the board.
      if (Math.abs(cellOf(low).col - cellOf(high).col) > Math.min(4, span + 2)) continue;
      // Ladders never cross each other (snakes may wind over anything).
      if (ladder && board.ladders.some((l) => crosses(l, { from: low, to: high }))) continue;
      const j = ladder ? { from: low, to: high } : { from: high, to: low };
      (ladder ? board.ladders : board.snakes).push(j);
      used.add(low);
      used.add(high);
    }
    board.ladders.sort((a, b) => a.from - b.from);
    board.snakes.sort((a, b) => a.from - b.from);
    if (board.ladders.length === nL && board.snakes.length === nS && !boardProblem(board)) return board;
  }
  return CLASSIC;
}

// ---------- rules ----------

/** Pure move computation: where a token on `from` ends up after rolling `roll`. */
export function computeMove(board: Board, finish: FinishRule, from: number, roll: number) {
  const path: number[] = [];
  let blocked = false;
  let bounced = false;
  const target = from + roll;
  if (target <= LAST) {
    for (let s = from + 1; s <= target; s++) path.push(s);
  } else if (finish === 'any') {
    for (let s = from + 1; s <= LAST; s++) path.push(s);
  } else if (finish === 'exact') {
    blocked = true;
  } else {
    bounced = true;
    for (let s = from + 1; s <= LAST; s++) path.push(s);
    for (let s = LAST - 1; s >= LAST - (target - LAST); s--) path.push(s);
  }
  const land = path.length ? path[path.length - 1] : from;
  const jump = blocked ? null : jumpAt(board, land);
  const to = jump ? jump.to : land;
  return { path, blocked, bounced, jump, to };
}

function nextSeat(s: SnakesState): number {
  return (s.turn + 1) % s.seats.length;
}

function doRoll(s: SnakesState, roll: number, auto: boolean, now: number): void {
  const seat = s.turn;
  const from = s.pos[seat];
  const m = computeMove(s.board, s.finish, from, roll);
  const won = m.to === LAST;
  const again = !won && s.sixAgain && roll === 6;
  s.pos[seat] = m.to;
  s.rolls[seat]++;
  s.moveNo++;
  s.moves.push({ no: s.moveNo, seat, roll, from, ...m, again, won, auto });
  if (s.moves.length > HISTORY) s.moves.splice(0, s.moves.length - HISTORY);
  if (won) s.winner = seat;
  else if (!again) s.turn = nextSeat(s);
  s.turnAt = now;
}

const rollDie = (random: () => number) => 1 + Math.min(5, Math.floor(random() * 6));

export const snakes: GameModule<SnakesState, SnakesAction, SnakesView> = {
  meta: {
    id: 'snakes',
    name: 'Snakes and Ladders',
    description: 'Roll the die, climb the ladders, dodge the snakes — first to 100 wins.',
    icon: '🐍',
    minPlayers: 2,
    maxPlayers: 6,
    options: [
      {
        key: 'finish',
        label: 'Finish',
        type: 'select',
        choices: [
          { value: 'any', label: 'Any roll reaches 100' },
          { value: 'exact', label: 'Exact roll needed' },
          { value: 'bounce', label: 'Exact, bounce back' },
        ],
        default: 'any',
      },
      {
        key: 'board',
        label: 'Board',
        type: 'select',
        choices: [
          { value: 'classic', label: 'Classic' },
          { value: 'random', label: 'Random layout' },
        ],
        default: 'classic',
      },
      {
        key: 'seed',
        label: 'Board code',
        type: 'text',
        default: '',
        maxLength: 12,
        pattern: SEED_PATTERN,
        placeholder: 'New board',
        showIf: { board: ['random'] },
      },
      {
        key: 'six',
        label: 'Roll a 6',
        type: 'select',
        choices: [
          { value: 'again', label: 'Roll again' },
          { value: 'no', label: 'No bonus' },
        ],
        default: 'again',
      },
    ],
  },

  setup({ players, options, random }) {
    const finish: FinishRule = options.finish === 'exact' || options.finish === 'bounce' ? options.finish : 'any';
    let seed: string | null = null;
    let board = CLASSIC;
    if (options.board === 'random') {
      const given = typeof options.seed === 'string' ? options.seed.trim().toLowerCase() : '';
      seed = /^[a-z0-9]{1,12}$/.test(given)
        ? given
        : Array.from({ length: 5 }, () => 'abcdefghjkmnpqrstuvwxyz23456789'[Math.floor(random() * 30)]).join('');
      board = randomBoard(seed);
    }
    const seats = players.slice(0, 6);
    return {
      seats,
      pos: seats.map(() => 0),
      rolls: seats.map(() => 0),
      turn: 0,
      moveNo: 0,
      moves: [],
      board: { ladders: board.ladders.map((j) => ({ ...j })), snakes: board.snakes.map((j) => ({ ...j })) },
      seed,
      finish,
      sixAgain: options.six !== 'no',
      winner: null,
      away: [],
      turnAt: Date.now(),
    };
  },

  action(s, playerId, action, random) {
    if (s.winner !== null) return { error: 'Game is over' };
    const seat = s.seats.indexOf(playerId);
    if (seat === -1) return { error: 'You are not playing' };
    if (action?.type !== 'roll') return { error: 'Unknown action' };
    if (seat !== s.turn) return { error: 'Not your turn' };
    doRoll(s, rollDie(random), false, Date.now());
    return { state: s };
  },

  view(s) {
    const { turnAt: _t, ...v } = s;
    return v;
  },

  result(s) {
    if (s.winner === null) return null;
    const n = s.rolls[s.winner];
    return { winners: [s.seats[s.winner]], summary: `Reached 100 in ${n} roll${n === 1 ? '' : 's'}` };
  },

  playerDisconnected(s, pid) {
    if (!s.seats.includes(pid) || s.away.includes(pid)) return { state: s };
    s.away.push(pid);
    // Give them a moment to come back before rolling for them.
    if (s.seats[s.turn] === pid) s.turnAt = Math.max(s.turnAt, Date.now());
    return { state: s };
  },

  playerReconnected(s, pid) {
    s.away = s.away.filter((x) => x !== pid);
    return { state: s };
  },

  nextTick(s) {
    if (s.winner !== null || !s.away.includes(s.seats[s.turn])) return null;
    return s.turnAt + AUTO_ROLL_MS;
  },

  tick(s, now, random) {
    if (s.winner === null && s.away.includes(s.seats[s.turn]) && now >= s.turnAt + AUTO_ROLL_MS) {
      doRoll(s, rollDie(random), true, now);
    }
    return { state: s };
  },

  // Optional turn timer (turntimer.ts): out of time → the server rolls for you.
  turnTimer: {
    waiting: (s) => (s.winner === null ? { player: s.seats[s.turn], key: String(s.moveNo) } : null),
    timeout(s, _pid, random) {
      doRoll(s, rollDie(random), true, Date.now());
      return { state: s };
    },
  },
};
