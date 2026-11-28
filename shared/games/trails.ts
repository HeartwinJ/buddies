import type { ActionReturn, GameModule, PlayerId } from './types.ts';

/**
 * Light Trails: a real-time arena game for 2–8 players. Everyone rides a light cycle that leaves a solid
 * trail behind it. Riders turn 90° (never straight back); hitting a wall or any trail knocks you out.
 * The last rider still moving wins the round; first to N round wins takes the match.
 *
 * Server-authoritative and tick-driven: every `ms` milliseconds tick() advances every rider one cell.
 * Turn inputs are queued (up to 3) and applied one per tick, so a quick double tap (e.g. a U-turn
 * around a trail) works. Two riders entering the same cell on the same tick both crash.
 *
 * The arena is sent as a compact run-length string (see encodeGrid) so views stay small.
 */

export type Dir = 0 | 1 | 2 | 3; // up, right, down, left
export const DX = [0, 1, 0, -1] as const;
export const DY = [-1, 0, 1, 0] as const;

export const LT_SPEEDS = { slow: 130, normal: 100, fast: 75 } as const;
export type LtSpeed = keyof typeof LT_SPEEDS;
export const LT_TARGETS = [1, 3, 5] as const;

export const LT_TIMING = {
  /** Countdown before each round. */
  countdown: 3000,
  /** Showing the round result. */
  roundOver: 2600,
  /** A tick this early (ms) is still accepted. */
  slack: 8,
} as const;

/** Max queued turns per rider. */
export const LT_QUEUE = 3;
export const LT_MAX = 8;

/** Arena size for n riders (4:3, grows with the field). */
export function arenaSize(n: number): { w: number; h: number } {
  const w = 32 + 4 * Math.max(2, Math.min(LT_MAX, n));
  return { w, h: (w * 3) / 4 };
}

// ---------- state ----------

export interface LtRider {
  id: PlayerId;
  /** Join order (stable across rounds). */
  seq: number;
  /** Index in this round's grid (0..7), -1 when not riding this round. */
  slot: number;
  x: number;
  y: number;
  dir: Dir;
  queue: Dir[];
  alive: boolean;
  /** Tick on which this rider crashed (this round), or null. */
  crashedAt: number | null;
  wins: number;
  left: boolean;
  away: boolean;
}

export type LtPhase = 'intro' | 'countdown' | 'play' | 'roundover' | 'done';

export interface LtState {
  target: number;
  ms: number;
  w: number;
  h: number;
  round: number;
  phase: LtPhase;
  /** Countdown / round-over deadline (epoch ms). */
  deadline: number | null;
  /** When the next play tick is due (epoch ms). */
  nextAt: number;
  /** Ticks played this round. */
  t: number;
  /** w*h cells: 0 empty, slot+1 trail. */
  grid: number[];
  riders: Record<PlayerId, LtRider>;
  /** Round result: the winner, or null for a draw (everyone crashed together). */
  roundWinner: PlayerId | null;
}

export type LtAction = { type: 'turn'; dir: Dir };

export interface LtRiderView {
  id: PlayerId;
  slot: number;
  x: number;
  y: number;
  dir: Dir;
  alive: boolean;
  crashedAt: number | null;
  wins: number;
  away: boolean;
  /** Left the match (still listed while their trail is on the board this round). */
  left: boolean;
}

export interface LtView {
  phase: LtPhase;
  round: number;
  target: number;
  ms: number;
  w: number;
  h: number;
  t: number;
  deadline: number | null;
  /** Run-length arena (see decodeGrid). */
  grid: string;
  /** Riders in this round (slot ≥ 0) and everyone else still in the match (slot -1). */
  riders: LtRiderView[];
  roundWinner: PlayerId | null;
}

// ---------- grid encoding ----------

/**
 * Arena → string: a run of empty cells is its length in decimal, a trail cell is a letter (a = slot 0).
 * E.g. [0,0,0,1,1,0,2] → "3aa1b". Early in a round this is tiny; even a full 64×48 arena is ~3 KB.
 */
export function encodeGrid(grid: readonly number[]): string {
  let out = '';
  let run = 0;
  for (const c of grid) {
    if (c === 0) {
      run++;
      continue;
    }
    if (run) out += run;
    run = 0;
    out += String.fromCharCode(96 + c);
  }
  if (run) out += run;
  return out;
}

export function decodeGrid(s: string, size: number): Uint8Array {
  const g = new Uint8Array(size);
  let i = 0;
  let num = 0;
  for (let k = 0; k < s.length; k++) {
    const ch = s.charCodeAt(k);
    if (ch >= 48 && ch <= 57) {
      num = num * 10 + (ch - 48);
      continue;
    }
    i += num;
    num = 0;
    if (i < size) g[i] = ch - 96;
    i++;
  }
  return g;
}

// ---------- helpers ----------

function shuffle<T>(arr: T[], random: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

const present = (s: LtState) =>
  Object.values(s.riders)
    .filter((r) => !r.left)
    .sort((a, b) => a.seq - b.seq);
const riding = (s: LtState) => Object.values(s.riders).filter((r) => r.slot >= 0);

/**
 * Start positions for n riders: evenly spaced on an ellipse around the centre, each heading clockwise
 * along it, so nobody starts aimed at anyone.
 */
export function spawnPoints(n: number, w: number, h: number): { x: number; y: number; dir: Dir }[] {
  const out: { x: number; y: number; dir: Dir }[] = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n + Math.PI / 4;
    const x = Math.round((w - 1) / 2 + 0.36 * w * Math.cos(a));
    const y = Math.round((h - 1) / 2 + 0.36 * h * Math.sin(a));
    // Clockwise tangent (screen coords, y down): (-sin a, cos a).
    const vx = -Math.sin(a);
    const vy = Math.cos(a);
    const dir: Dir = Math.abs(vx) > Math.abs(vy) ? (vx > 0 ? 1 : 3) : vy > 0 ? 2 : 0;
    out.push({ x, y, dir });
  }
  return out;
}

function startRound(s: LtState, now: number, random: () => number) {
  const field = present(s).slice(0, LT_MAX);
  const { w, h } = arenaSize(field.length);
  s.w = w;
  s.h = h;
  s.grid = new Array(w * h).fill(0);
  s.t = 0;
  s.roundWinner = null;
  for (const r of Object.values(s.riders)) {
    r.slot = -1;
    r.alive = false;
    r.queue = [];
    r.crashedAt = null;
  }
  const spots = spawnPoints(field.length, w, h);
  const order = shuffle(field.map((_, i) => i), random);
  field.forEach((r, slot) => {
    const p = spots[order[slot]];
    r.slot = slot;
    r.x = p.x;
    r.y = p.y;
    r.dir = p.dir;
    r.alive = true;
    s.grid[p.y * w + p.x] = slot + 1;
  });
  s.phase = 'countdown';
  s.deadline = now + LT_TIMING.countdown;
}

function endRound(s: LtState, now: number, winner: PlayerId | null) {
  s.phase = 'roundover';
  s.deadline = now + LT_TIMING.roundOver;
  s.roundWinner = winner;
  if (winner) s.riders[winner].wins++;
}

/** If at most one rider is left moving, the round is over. */
function checkRoundEnd(s: LtState, now: number) {
  if (s.phase !== 'play') return;
  const alive = riding(s).filter((r) => r.alive);
  if (alive.length <= 1) endRound(s, now, alive[0]?.id ?? null);
}

function finish(s: LtState) {
  s.phase = 'done';
  s.deadline = null;
}

/** Advances every rider one cell. Exported for tests. */
export function step(s: LtState) {
  s.t++;
  const movers = riding(s).filter((r) => r.alive);
  const targets = new Map<LtRider, number>();
  for (const r of movers) {
    const next = r.queue.shift();
    if (next !== undefined) r.dir = next;
    const nx = r.x + DX[r.dir];
    const ny = r.y + DY[r.dir];
    const out = nx < 0 || ny < 0 || nx >= s.w || ny >= s.h;
    targets.set(r, out ? -1 : ny * s.w + nx);
  }
  // Count claims per cell: two riders driving into the same cell both crash.
  const claims = new Map<number, number>();
  for (const c of targets.values()) if (c >= 0) claims.set(c, (claims.get(c) ?? 0) + 1);
  for (const r of movers) {
    const c = targets.get(r)!;
    if (c < 0 || s.grid[c] !== 0 || claims.get(c)! > 1) {
      r.alive = false;
      r.crashedAt = s.t;
      r.queue = [];
      continue;
    }
    r.x = c % s.w;
    r.y = Math.floor(c / s.w);
    s.grid[c] = r.slot + 1;
  }
}

// ---------- module ----------

export const trails: GameModule<LtState, LtAction, LtView> = {
  meta: {
    id: 'trails',
    name: 'Light Trails',
    description: 'Ride a light cycle, box everyone in with your trail, and be the last one moving.',
    icon: '🏍️',
    minPlayers: 2,
    maxPlayers: LT_MAX,
    joinMidGame: true,
    options: [
      {
        key: 'target',
        label: 'Rounds to win',
        type: 'select',
        choices: LT_TARGETS.map((n) => ({ value: n, label: n === 1 ? 'Single round' : `First to ${n}` })),
        default: 3,
      },
      {
        key: 'speed',
        label: 'Speed',
        type: 'select',
        choices: [
          { value: 'slow', label: 'Relaxed' },
          { value: 'normal', label: 'Normal' },
          { value: 'fast', label: 'Fast' },
        ],
        default: 'normal',
      },
    ],
  },

  setup({ players, options }) {
    const target = (LT_TARGETS as readonly number[]).includes(Number(options.target)) ? Number(options.target) : 3;
    const speed = (Object.keys(LT_SPEEDS) as LtSpeed[]).includes(options.speed as LtSpeed) ? (options.speed as LtSpeed) : 'normal';
    const s: LtState = {
      target,
      ms: LT_SPEEDS[speed],
      w: 0,
      h: 0,
      round: 0,
      phase: 'intro',
      deadline: null,
      nextAt: 0,
      t: 0,
      grid: [],
      riders: {},
      roundWinner: null,
    };
    players.forEach((id, seq) => {
      s.riders[id] = { id, seq, slot: -1, x: 0, y: 0, dir: 0, queue: [], alive: false, crashedAt: null, wins: 0, left: false, away: false };
    });
    const { w, h } = arenaSize(players.length);
    s.w = w;
    s.h = h;
    s.grid = new Array(w * h).fill(0);
    return s;
  },

  action(state, playerId, action) {
    const r = state.riders[playerId];
    if (!r || r.left) return { error: 'You are not playing' };
    r.away = false;
    if (action?.type !== 'turn') return { error: 'Unknown action' };
    const dir = action.dir;
    if (dir !== 0 && dir !== 1 && dir !== 2 && dir !== 3) return { error: 'Invalid direction' };
    // Inputs outside a live ride (late, between rounds, already crashed) are quietly dropped.
    if (!r.alive || r.slot < 0 || (state.phase !== 'play' && state.phase !== 'countdown')) return { state, skipView: true };
    const last = r.queue.length ? r.queue[r.queue.length - 1] : r.dir;
    if (dir === last || dir === ((last + 2) % 4) || r.queue.length >= LT_QUEUE) return { state, skipView: true };
    r.queue.push(dir);
    return { state, skipView: true };
  },

  nextTick(state) {
    switch (state.phase) {
      case 'intro':
        return 0;
      case 'play':
        return state.nextAt;
      case 'done':
        return null;
      default:
        return state.deadline;
    }
  },

  tick(state, now, random) {
    const due = trails.nextTick!(state);
    if (due == null) return { error: 'Game over' };
    if (state.phase !== 'intro' && now < due - LT_TIMING.slack) return { error: 'Too early' };
    switch (state.phase) {
      case 'intro':
        startRound(state, now, random);
        break;
      case 'countdown':
        state.phase = 'play';
        state.deadline = null;
        state.nextAt = now + state.ms;
        break;
      case 'play':
        step(state);
        state.nextAt = Math.max(state.nextAt + state.ms, now + state.ms / 2);
        checkRoundEnd(state, now);
        break;
      case 'roundover': {
        const champ = Object.values(state.riders).some((r) => !r.left && r.wins >= state.target);
        if (champ || present(state).length < 2) finish(state);
        else {
          state.round++;
          startRound(state, now, random);
        }
        break;
      }
    }
    return { state };
  },

  view(state) {
    // A rider who left mid-round stays listed (flagged) while their trail is still on the board.
    const riders = Object.values(state.riders)
      .filter((r) => !r.left || r.slot >= 0)
      .sort((a, b) => (a.slot < 0 ? 99 : a.slot) - (b.slot < 0 ? 99 : b.slot) || a.seq - b.seq)
      .map((r) => ({
        id: r.id,
        slot: r.slot,
        x: r.x,
        y: r.y,
        dir: r.dir,
        alive: r.alive,
        crashedAt: r.crashedAt,
        wins: r.wins,
        away: r.away,
        left: r.left,
      }));
    return {
      phase: state.phase,
      round: state.round,
      target: state.target,
      ms: state.ms,
      w: state.w,
      h: state.h,
      t: state.t,
      deadline: state.deadline,
      grid: encodeGrid(state.grid),
      riders,
      roundWinner: state.roundWinner,
    };
  },

  result(state) {
    if (state.phase !== 'done') return null;
    const field = present(state);
    if (field.length === 0) return { winners: [], draw: true, summary: 'Everyone left' };
    const best = Math.max(...field.map((r) => r.wins));
    const winners = field.filter((r) => r.wins === best).map((r) => r.id);
    if (field.length === 1 && best < state.target) return { winners, summary: 'Last rider in the arena' };
    if (winners.length > 1) {
      if (winners.length === field.length) return { winners: [], draw: true, summary: `Everyone tied on ${best}` };
      return { winners, summary: `Tied on ${best} round${best === 1 ? '' : 's'}` };
    }
    return { winners, summary: state.target === 1 ? 'Last one riding' : `First to ${state.target} round wins` };
  },

  playerJoined(state, playerId) {
    const r = state.riders[playerId];
    if (r) {
      r.left = false;
      r.away = false;
    } else {
      const seq = Math.max(-1, ...Object.values(state.riders).map((x) => x.seq)) + 1;
      state.riders[playerId] = { id: playerId, seq, slot: -1, x: 0, y: 0, dir: 0, queue: [], alive: false, crashedAt: null, wins: 0, left: false, away: false };
    }
    // They watch until the next round starts.
    return { state };
  },

  playerLeft(state, playerId) {
    const r = state.riders[playerId];
    if (!r) return { state };
    r.left = true;
    if (r.alive) {
      r.alive = false;
      r.crashedAt = state.t;
      r.queue = [];
    }
    if (present(state).length < 2 && state.phase !== 'done') {
      finish(state);
      return { state };
    }
    // Pass a never-early time: round-over timing uses the scheduled deadline (+ a beat).
    if (state.phase === 'play') checkRoundEnd(state, state.nextAt);
    return { state };
  },

  playerDisconnected(state, playerId) {
    return mark(state, playerId, true);
  },

  playerReconnected(state, playerId) {
    return mark(state, playerId, false);
  },
};

function mark(state: LtState, playerId: PlayerId, away: boolean): ActionReturn<LtState> {
  const r = state.riders[playerId];
  if (r) r.away = away;
  return { state };
}
