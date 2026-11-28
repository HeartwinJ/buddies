import type { ActionReturn, GameModule, PlayerId } from './types.ts';

/**
 * Blast Zone: a real-time bomb arena for 2–6 players. Walk a grid of solid pillars and breakable crates,
 * drop timed bombs that blast in a cross, blow open crates for power-ups, and be the last one standing.
 * After a time limit the arena closes in from the edges, spiral-wise, to force an end.
 *
 * Server-authoritative and tick-driven (BZ_TICK ms). Movement is cell to cell: a held direction keeps
 * stepping at the player's speed (server-defined; the Speed power-up raises it), a quick tap moves one
 * cell. Bombs tick down in ticks, explode in a cross of their range, stop at pillars, break the first
 * crate in each arm, set off other bombs (chain reactions) and kill anyone in the flames.
 *
 * Hidden info: what's under a crate isn't sent until the crate is destroyed.
 */

export type Dir = 0 | 1 | 2 | 3; // up, right, down, left
export const DX = [0, 1, 0, -1] as const;
export const DY = [-1, 0, 1, 0] as const;

export const BZ_W = 15;
export const BZ_H = 13;
export const BZ_MAX = 6;
/** Server tick (ms). */
export const BZ_TICK = 80;
/** Bomb fuse, in ticks (2.4 s). */
export const BZ_FUSE = 30;
/** How long flames linger, in ticks. */
export const BZ_FLAME = 6;
/** Movement points gained per tick by speed level; a step costs 100. */
export const BZ_SPEED = [34, 42, 50, 59, 67] as const;
export const BZ_MAX_BOMBS = 8;
export const BZ_MAX_RANGE = 8;
/** Share of free cells that start as crates, and of crates that hide a power-up. */
export const BZ_CRATES = 0.7;
export const BZ_DROPS = 0.32;
/** Once the arena starts closing, one cell is walled every this many ticks. */
export const BZ_SHRINK_EVERY = 3;
export const BZ_TARGETS = [1, 3, 5] as const;
export const BZ_LIMITS = [60, 90, 120] as const;

export const BZ_TIMING = {
  countdown: 3000,
  roundOver: 2800,
  slack: 8,
} as const;

/** Power-ups: extra bomb, bigger blast, faster feet. */
export type Item = 'b' | 'r' | 's';

/** Cell types: solid pillar / border, wall placed by the closing arena, crate, floor. */
export type Cell = '#' | 'W' | 'x' | '.';

/** Spawn points in fill order (corners first, then the middle of the top and bottom edges). */
export const BZ_SPAWNS: { x: number; y: number }[] = [
  { x: 1, y: 1 },
  { x: BZ_W - 2, y: BZ_H - 2 },
  { x: BZ_W - 2, y: 1 },
  { x: 1, y: BZ_H - 2 },
  { x: (BZ_W - 1) / 2, y: 1 },
  { x: (BZ_W - 1) / 2, y: BZ_H - 2 },
];

const idx = (x: number, y: number) => y * BZ_W + x;
const isPillar = (x: number, y: number) => x === 0 || y === 0 || x === BZ_W - 1 || y === BZ_H - 1 || (x % 2 === 0 && y % 2 === 0);

/** Cells the closing arena walls up, outermost ring first, clockwise; pillars skipped. */
export const BZ_SPIRAL: number[] = (() => {
  const out: number[] = [];
  const seen = new Set<number>();
  const add = (x: number, y: number) => {
    const c = idx(x, y);
    if (!seen.has(c) && !isPillar(x, y)) out.push(c);
    seen.add(c);
  };
  for (let k = 0; ; k++) {
    const x0 = 1 + k;
    const y0 = 1 + k;
    const x1 = BZ_W - 2 - k;
    const y1 = BZ_H - 2 - k;
    if (x0 > x1 || y0 > y1) break;
    for (let x = x0; x <= x1; x++) add(x, y0);
    for (let y = y0; y <= y1; y++) add(x1, y);
    for (let x = x1; x >= x0; x--) add(x, y1);
    for (let y = y1; y >= y0; y--) add(x0, y);
  }
  return out;
})();

// ---------- state ----------

export interface BzPlayer {
  id: PlayerId;
  seq: number;
  /** This round's slot (0..5), -1 when not playing this round. */
  slot: number;
  x: number;
  y: number;
  alive: boolean;
  face: Dir;
  /** Direction currently held (-1 none). */
  held: Dir | -1;
  /** A tapped direction not yet stepped (so a quick tap always moves one cell). */
  tap: Dir | -1;
  /** Movement points owed before the next step (≤ 0 = may step). */
  cool: number;
  cap: number;
  range: number;
  speed: number;
  wins: number;
  diedAt: number | null;
  left: boolean;
  away: boolean;
}

export interface Bomb {
  x: number;
  y: number;
  owner: PlayerId;
  fuse: number;
  range: number;
}

export type BzPhase = 'intro' | 'countdown' | 'play' | 'roundover' | 'done';

export interface BzState {
  target: number;
  /** Tick on which the arena starts closing. */
  shrinkAt: number;
  round: number;
  phase: BzPhase;
  deadline: number | null;
  nextAt: number;
  t: number;
  cells: Cell[];
  /** Power-ups lying on the floor, by cell index. */
  items: Record<number, Item>;
  /** Power-ups still under crates (secret). */
  hidden: Record<number, Item>;
  bombs: Bomb[];
  /** Burning cells → ticks left. */
  flames: Record<number, number>;
  /** How many spiral cells have been walled. */
  shrunk: number;
  players: Record<PlayerId, BzPlayer>;
  roundWinner: PlayerId | null;
}

export type BzAction = { type: 'move'; dir: Dir | -1 } | { type: 'bomb' };

export interface BzPlayerView {
  id: PlayerId;
  slot: number;
  x: number;
  y: number;
  alive: boolean;
  face: Dir;
  wins: number;
  cap: number;
  range: number;
  speed: number;
  diedAt: number | null;
  away: boolean;
  left: boolean;
}

export interface BzView {
  phase: BzPhase;
  round: number;
  target: number;
  ms: number;
  t: number;
  deadline: number | null;
  w: number;
  h: number;
  /** One char per cell: '#' pillar, 'W' closing wall, 'x' crate, '.' floor, or a power-up on the floor (b/r/s). */
  grid: string;
  /** [x, y, fuse ticks left, owner slot, range] */
  bombs: [number, number, number, number, number][];
  /** Burning cell indices. */
  flames: number[];
  shrinkAt: number;
  players: BzPlayerView[];
  roundWinner: PlayerId | null;
}

// ---------- helpers ----------

function shuffle<T>(arr: T[], random: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

const present = (s: BzState) =>
  Object.values(s.players)
    .filter((p) => !p.left)
    .sort((a, b) => a.seq - b.seq);
const inRound = (s: BzState) =>
  Object.values(s.players)
    .filter((p) => p.slot >= 0)
    .sort((a, b) => a.slot - b.slot);

/** A fresh arena: border + pillars, crates everywhere except near the spawns, some hiding power-ups. */
export function layout(random: () => number, spawns: number): { cells: Cell[]; hidden: Record<number, Item> } {
  const cells: Cell[] = [];
  for (let y = 0; y < BZ_H; y++) for (let x = 0; x < BZ_W; x++) cells.push(isPillar(x, y) ? '#' : '.');
  const clear = new Set<number>();
  for (const p of BZ_SPAWNS.slice(0, spawns)) {
    clear.add(idx(p.x, p.y));
    for (let d = 0; d < 4; d++) {
      const x = p.x + DX[d];
      const y = p.y + DY[d];
      if (!isPillar(x, y)) clear.add(idx(x, y));
    }
  }
  const hidden: Record<number, Item> = {};
  for (let c = 0; c < cells.length; c++) {
    if (cells[c] !== '.' || clear.has(c)) continue;
    if (random() >= BZ_CRATES) continue;
    cells[c] = 'x';
    if (random() < BZ_DROPS) {
      const r = random();
      hidden[c] = r < 0.4 ? 'b' : r < 0.8 ? 'r' : 's';
    }
  }
  return { cells, hidden };
}

function startRound(s: BzState, now: number, random: () => number) {
  const field = present(s).slice(0, BZ_MAX);
  const { cells, hidden } = layout(random, field.length);
  s.cells = cells;
  s.hidden = hidden;
  s.items = {};
  s.bombs = [];
  s.flames = {};
  s.shrunk = 0;
  s.t = 0;
  s.roundWinner = null;
  for (const p of Object.values(s.players)) {
    p.slot = -1;
    p.alive = false;
    p.diedAt = null;
  }
  const order = shuffle(field.map((_, i) => i), random);
  field.forEach((p, slot) => {
    const at = BZ_SPAWNS[order[slot]];
    Object.assign(p, {
      slot,
      x: at.x,
      y: at.y,
      alive: true,
      face: 2 as Dir,
      held: -1,
      tap: -1,
      cool: 0,
      cap: 1,
      range: 2,
      speed: 0,
    });
  });
  s.phase = 'countdown';
  s.deadline = now + BZ_TIMING.countdown;
}

function endRound(s: BzState, now: number, winner: PlayerId | null) {
  s.phase = 'roundover';
  s.deadline = now + BZ_TIMING.roundOver;
  s.roundWinner = winner;
  if (winner) s.players[winner].wins++;
}

function checkRoundEnd(s: BzState, now: number) {
  if (s.phase !== 'play') return;
  const alive = inRound(s).filter((p) => p.alive);
  if (alive.length <= 1) endRound(s, now, alive[0]?.id ?? null);
}

const bombAt = (s: BzState, c: number) => s.bombs.find((b) => idx(b.x, b.y) === c);

function kill(s: BzState, p: BzPlayer) {
  p.alive = false;
  p.diedAt = s.t;
  p.held = -1;
  p.tap = -1;
}

/** Cells a bomb's blast covers, plus the crates it breaks and bombs it sets off. */
export function blast(s: BzState, b: Bomb): { cells: number[]; crates: number[]; bombs: Bomb[] } {
  const cells = [idx(b.x, b.y)];
  const crates: number[] = [];
  const bombs: Bomb[] = [];
  for (let d = 0; d < 4; d++) {
    for (let i = 1; i <= b.range; i++) {
      const x = b.x + DX[d] * i;
      const y = b.y + DY[d] * i;
      const c = idx(x, y);
      const cell = s.cells[c];
      if (cell === '#' || cell === 'W') break;
      cells.push(c);
      if (cell === 'x') {
        crates.push(c);
        break;
      }
      const other = bombAt(s, c);
      if (other) bombs.push(other);
      // A power-up on the floor is burnt and soaks up the rest of this arm.
      if (s.items[c]) break;
    }
  }
  return { cells, crates, bombs };
}

/** Explodes every bomb whose fuse has run out, with chain reactions. Exported for tests. */
export function explode(s: BzState) {
  const queue = s.bombs.filter((b) => b.fuse <= 0);
  if (!queue.length) return;
  const done = new Set<Bomb>();
  const fire = new Set<number>();
  const broken = new Set<number>();
  const burnt = new Set<number>();
  while (queue.length) {
    const b = queue.shift()!;
    if (done.has(b)) continue;
    done.add(b);
    const r = blast(s, b);
    for (const c of r.cells) {
      fire.add(c);
      if (s.items[c]) burnt.add(c);
    }
    for (const c of r.crates) broken.add(c);
    for (const o of r.bombs) if (!done.has(o)) queue.push(o);
  }
  s.bombs = s.bombs.filter((b) => !done.has(b));
  for (const c of burnt) delete s.items[c];
  // Crates break after all blasts, so what they were hiding survives this explosion.
  for (const c of broken) {
    s.cells[c] = '.';
    if (s.hidden[c]) s.items[c] = s.hidden[c];
    delete s.hidden[c];
  }
  for (const c of fire) s.flames[c] = BZ_FLAME;
}

function pickUp(s: BzState, p: BzPlayer) {
  const c = idx(p.x, p.y);
  const it = s.items[c];
  if (!it) return;
  delete s.items[c];
  if (it === 'b') p.cap = Math.min(BZ_MAX_BOMBS, p.cap + 1);
  else if (it === 'r') p.range = Math.min(BZ_MAX_RANGE, p.range + 1);
  else p.speed = Math.min(BZ_SPEED.length - 1, p.speed + 1);
}

/** Can a player walk into cell (x, y)? Floor (with or without a power-up or flames), no bomb. */
export function walkable(s: BzState, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= BZ_W || y >= BZ_H) return false;
  const c = idx(x, y);
  return s.cells[c] === '.' && !bombAt(s, c);
}

function move(s: BzState, p: BzPlayer) {
  p.cool -= BZ_SPEED[p.speed];
  const want = p.tap >= 0 ? p.tap : p.held;
  if (want < 0 || p.cool > 0) {
    if (want < 0) p.cool = Math.max(0, p.cool);
    return;
  }
  const d = want as Dir;
  p.tap = -1;
  p.face = d;
  const nx = p.x + DX[d];
  const ny = p.y + DY[d];
  if (!walkable(s, nx, ny)) {
    p.cool = 0;
    return;
  }
  p.x = nx;
  p.y = ny;
  p.cool += 100;
  pickUp(s, p);
}

function shrink(s: BzState) {
  if (s.t < s.shrinkAt || (s.t - s.shrinkAt) % BZ_SHRINK_EVERY !== 0 || s.shrunk >= BZ_SPIRAL.length) return;
  const c = BZ_SPIRAL[s.shrunk++];
  s.cells[c] = 'W';
  delete s.items[c];
  delete s.hidden[c];
  delete s.flames[c];
  s.bombs = s.bombs.filter((b) => idx(b.x, b.y) !== c);
  for (const p of inRound(s)) if (p.alive && idx(p.x, p.y) === c) kill(s, p);
}

/** One game tick: move, fuses, explosions, flames, closing arena, deaths. Exported for tests. */
export function step(s: BzState) {
  s.t++;
  for (const c of Object.keys(s.flames)) {
    const k = Number(c);
    if (--s.flames[k] <= 0) delete s.flames[k];
  }
  for (const p of inRound(s)) if (p.alive) move(s, p);
  for (const b of s.bombs) b.fuse--;
  explode(s);
  shrink(s);
  for (const p of inRound(s)) if (p.alive && s.flames[idx(p.x, p.y)]) kill(s, p);
}

function finish(s: BzState) {
  s.phase = 'done';
  s.deadline = null;
}

// ---------- module ----------

export const blastzone: GameModule<BzState, BzAction, BzView> = {
  meta: {
    id: 'blastzone',
    name: 'Blast Zone',
    description: 'Drop bombs, blast crates for power-ups, and be the last one standing in the arena.',
    icon: '💣',
    minPlayers: 2,
    maxPlayers: BZ_MAX,
    joinMidGame: true,
    options: [
      {
        key: 'target',
        label: 'Rounds to win',
        type: 'select',
        choices: BZ_TARGETS.map((n) => ({ value: n, label: n === 1 ? 'Single round' : `First to ${n}` })),
        default: 3,
      },
      {
        key: 'limit',
        label: 'Arena closes in after',
        type: 'select',
        choices: BZ_LIMITS.map((n) => ({ value: n, label: n % 60 === 0 ? `${n / 60} min` : `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}` })),
        default: 90,
      },
    ],
  },

  setup({ players, options }) {
    const target = (BZ_TARGETS as readonly number[]).includes(Number(options.target)) ? Number(options.target) : 3;
    const limit = (BZ_LIMITS as readonly number[]).includes(Number(options.limit)) ? Number(options.limit) : 90;
    const s: BzState = {
      target,
      shrinkAt: Math.round((limit * 1000) / BZ_TICK),
      round: 0,
      phase: 'intro',
      deadline: null,
      nextAt: 0,
      t: 0,
      cells: [],
      items: {},
      hidden: {},
      bombs: [],
      flames: {},
      shrunk: 0,
      players: {},
      roundWinner: null,
    };
    for (let y = 0; y < BZ_H; y++) for (let x = 0; x < BZ_W; x++) s.cells.push(isPillar(x, y) ? '#' : '.');
    players.forEach((id, seq) => (s.players[id] = newPlayer(id, seq)));
    return s;
  },

  action(state, playerId, action) {
    const p = state.players[playerId];
    if (!p || p.left) return { error: 'You are not playing' };
    p.away = false;
    const live = p.alive && p.slot >= 0 && (state.phase === 'play' || state.phase === 'countdown');
    if (action?.type === 'move') {
      const d = action.dir;
      if (d !== -1 && d !== 0 && d !== 1 && d !== 2 && d !== 3) return { error: 'Invalid direction' };
      if (!live) return { state, skipView: true };
      p.held = d;
      if (d >= 0) p.tap = d;
      return { state, skipView: true };
    }
    if (action?.type === 'bomb') {
      if (!live || state.phase !== 'play') return { state, skipView: true };
      const c = idx(p.x, p.y);
      const mine = state.bombs.filter((b) => b.owner === playerId).length;
      if (mine >= p.cap || bombAt(state, c)) return { state, skipView: true };
      state.bombs.push({ x: p.x, y: p.y, owner: playerId, fuse: BZ_FUSE, range: p.range });
      return { state };
    }
    return { error: 'Unknown action' };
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
    const due = blastzone.nextTick!(state);
    if (due == null) return { error: 'Game over' };
    if (state.phase !== 'intro' && now < due - BZ_TIMING.slack) return { error: 'Too early' };
    switch (state.phase) {
      case 'intro':
        startRound(state, now, random);
        break;
      case 'countdown':
        state.phase = 'play';
        state.deadline = null;
        state.nextAt = now + BZ_TICK;
        break;
      case 'play':
        step(state);
        state.nextAt = Math.max(state.nextAt + BZ_TICK, now + BZ_TICK / 2);
        checkRoundEnd(state, now);
        break;
      case 'roundover': {
        const champ = present(state).some((p) => p.wins >= state.target);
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
    const slotOf = (id: PlayerId) => state.players[id]?.slot ?? -1;
    let grid = '';
    for (let c = 0; c < state.cells.length; c++) grid += state.cells[c] === '.' && state.items[c] ? state.items[c] : state.cells[c];
    const players = Object.values(state.players)
      .filter((p) => !p.left || p.slot >= 0)
      .sort((a, b) => (a.slot < 0 ? 99 : a.slot) - (b.slot < 0 ? 99 : b.slot) || a.seq - b.seq)
      .map((p) => ({
        id: p.id,
        slot: p.slot,
        x: p.x,
        y: p.y,
        alive: p.alive,
        face: p.face,
        wins: p.wins,
        cap: p.cap,
        range: p.range,
        speed: p.speed,
        diedAt: p.diedAt,
        away: p.away,
        left: p.left,
      }));
    return {
      phase: state.phase,
      round: state.round,
      target: state.target,
      ms: BZ_TICK,
      t: state.t,
      deadline: state.deadline,
      w: BZ_W,
      h: BZ_H,
      grid,
      bombs: state.bombs.map((b) => [b.x, b.y, b.fuse, slotOf(b.owner), b.range]),
      flames: Object.keys(state.flames).map(Number),
      shrinkAt: state.shrinkAt,
      players,
      roundWinner: state.roundWinner,
    };
  },

  result(state) {
    if (state.phase !== 'done') return null;
    const field = present(state);
    if (field.length === 0) return { winners: [], draw: true, summary: 'Everyone left' };
    const best = Math.max(...field.map((p) => p.wins));
    const winners = field.filter((p) => p.wins === best).map((p) => p.id);
    if (field.length === 1 && best < state.target) return { winners, summary: 'Last one in the arena' };
    if (winners.length > 1) {
      if (winners.length === field.length) return { winners: [], draw: true, summary: `Everyone tied on ${best}` };
      return { winners, summary: `Tied on ${best} round${best === 1 ? '' : 's'}` };
    }
    return { winners, summary: state.target === 1 ? 'Last one standing' : `First to ${state.target} round wins` };
  },

  playerJoined(state, playerId) {
    const p = state.players[playerId];
    if (p) {
      p.left = false;
      p.away = false;
    } else {
      const seq = Math.max(-1, ...Object.values(state.players).map((x) => x.seq)) + 1;
      state.players[playerId] = newPlayer(playerId, seq);
    }
    return { state };
  },

  playerLeft(state, playerId) {
    const p = state.players[playerId];
    if (!p) return { state };
    p.left = true;
    if (p.alive) kill(state, p);
    if (present(state).length < 2 && state.phase !== 'done') {
      finish(state);
      return { state };
    }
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

function newPlayer(id: PlayerId, seq: number): BzPlayer {
  return {
    id,
    seq,
    slot: -1,
    x: 0,
    y: 0,
    alive: false,
    face: 2,
    held: -1,
    tap: -1,
    cool: 0,
    cap: 1,
    range: 2,
    speed: 0,
    wins: 0,
    diedAt: null,
    left: false,
    away: false,
  };
}

function mark(state: BzState, playerId: PlayerId, away: boolean): ActionReturn<BzState> {
  const p = state.players[playerId];
  if (p) {
    p.away = away;
    // A disconnected player stops walking (they can't release the key any more).
    if (away) p.held = -1;
  }
  return { state };
}
