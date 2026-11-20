import type { GameEvent, GameModule, PlayerId } from './types.ts';

/**
 * Co-op jigsaw. World space: the target frame occupies (0,0)–(cols*pw, rows*ph); the table extends
 * around it. A group's local coordinates are puzzle coordinates, so piece (c,r) of a group sits at
 * origin + rot(c*pw, r*ph). Two groups fit together exactly when their origins and rotations match,
 * and a group is solved when its origin is (0,0) with rotation 0.
 */

// ---------- shared geometry (used by the client renderer too) ----------

export const PIECE_COUNTS = [24, 48, 100, 150, 250, 500, 1000] as const;
/** Longest side of the finished puzzle, in world units. */
export const PUZZLE_SIZE = 1000;
/** Pieces extend beyond their cell by up to this fraction of the larger cell side (tabs). */
export const TAB_MARGIN = 0.34;
/** Lock is considered abandoned after this long without moves (another player may take it). */
const LOCK_STALE_MS = 15_000;

/** Spacing of scatter slots, in units of the larger cell side. */
const SLOT = 1.36;

/** "m:ss" or "h:mm:ss". */
export function formatDuration(ms: number): string {
  const t = Math.floor(ms / 1000);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const ss = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** Rotate (x,y) by rot * 90° clockwise (screen coordinates, y down) — same as ctx.rotate(rot * PI/2). */
export function rotVec(x: number, y: number, rot: number): [number, number] {
  switch (rot & 3) {
    case 1:
      return [-y, x];
    case 2:
      return [-x, -y];
    case 3:
      return [y, -x];
    default:
      return [x, y];
  }
}

/**
 * Clamp a group origin so the group stays on the table: every piece centre of the group must lie
 * inside the table rectangle (pieces may overhang its edge by half a piece; see `tableArea`).
 * `b` = cell bounds [minC, minR, maxC, maxR].
 */
export function clampGroupOrigin(
  T: { x: number; y: number; w: number; h: number },
  pw: number,
  ph: number,
  b: readonly number[],
  x: number,
  y: number,
  rot: number,
): [number, number] {
  let lx = Infinity;
  let ly = Infinity;
  let hx = -Infinity;
  let hy = -Infinity;
  for (const [c, r] of [
    [b[0], b[1]],
    [b[2], b[1]],
    [b[0], b[3]],
    [b[2], b[3]],
  ]) {
    const [dx, dy] = rotVec((c + 0.5) * pw, (r + 0.5) * ph, rot);
    lx = Math.min(lx, dx);
    ly = Math.min(ly, dy);
    hx = Math.max(hx, dx);
    hy = Math.max(hy, dy);
  }
  const slack = 0;
  return [
    Math.min(Math.max(x, T.x - hx - slack), T.x + T.w - lx + slack),
    Math.min(Math.max(y, T.y - hy - slack), T.y + T.h - ly + slack),
  ];
}

/** The visible table surface: the table rectangle grown by the most a piece can overhang it. */
export function tableArea(T: { x: number; y: number; w: number; h: number }, pw: number, ph: number) {
  const e = Math.max(pw, ph) * (0.5 + TAB_MARGIN * 0.75);
  return { x: T.x - e, y: T.y - e, w: T.w + 2 * e, h: T.h + 2 * e };
}

/** Small fast seeded PRNG (mulberry32). */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pick rows × cols close to `count` pieces whose cells are as square as possible for the image aspect. */
export function gridFor(count: number, aspect: number): { rows: number; cols: number } {
  let best = { rows: 2, cols: 2, score: Infinity };
  for (let cols = 2; cols <= 80; cols++) {
    for (const rows of [Math.floor(count / cols), Math.ceil(count / cols)]) {
      if (rows < 2) continue;
      const cellAspect = aspect / cols / (1 / rows); // (W/cols)/(H/rows) with H=1, W=aspect
      const score = Math.abs(rows * cols - count) / count + Math.abs(Math.log(cellAspect)) * 0.6;
      if (score < best.score) best = { rows, cols, score };
    }
  }
  return { rows: best.rows, cols: best.cols };
}

/** One internal edge: f = which side the tab bulges to, the rest are small shape jitters. */
export interface EdgeShape {
  f: 1 | -1;
  t: number;
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
}

/**
 * Deterministic tab shapes for every internal edge. h[r][c] is the edge on top of row r (r ≥ 1),
 * v[r][c] the edge left of column c (c ≥ 1). f = 1 means the tab bulges down / right.
 */
export function edgeShapes(seed: number, rows: number, cols: number): { h: EdgeShape[][]; v: EdgeShape[][] } {
  const rnd = prng(seed);
  const j = 0.035;
  const one = (): EdgeShape => ({
    f: rnd() < 0.5 ? 1 : -1,
    t: 0.078 + rnd() * 0.018,
    a: (rnd() * 2 - 1) * j,
    b: (rnd() * 2 - 1) * j,
    c: (rnd() * 2 - 1) * j,
    d: (rnd() * 2 - 1) * j,
    e: (rnd() * 2 - 1) * j,
  });
  const h: EdgeShape[][] = [];
  const v: EdgeShape[][] = [];
  for (let r = 0; r < rows; r++) {
    h.push([]);
    for (let c = 0; c < cols; c++) h[r].push(one());
  }
  for (let r = 0; r < rows; r++) {
    v.push([]);
    for (let c = 0; c < cols; c++) v[r].push(one());
  }
  return { h, v };
}

/**
 * Control points (x,y pairs: p0..p9) of a tabbed edge from (x0,y0) to (x1,y1); null shape = straight.
 * The curve is p0 → C(p1,p2,p3) → C(p4,p5,p6) → C(p7,p8,p9).
 */
export function edgePoints(x0: number, y0: number, x1: number, y1: number, s: EdgeShape | null): number[] {
  if (!s) return [x0, y0, x1, y1];
  const dx = x1 - x0;
  const dy = y1 - y0;
  // perpendicular (rotate direction by +90° in screen coords), scaled by edge length
  const nx = -dy * s.f;
  const ny = dx * s.f;
  const P = (l: number, w: number) => [x0 + dx * l + nx * w, y0 + dy * l + ny * w];
  const { t, a, b, c, d, e } = s;
  return [
    ...P(0, 0),
    ...P(0.2, a),
    ...P(0.5 + b + d, -t + c),
    ...P(0.5 - t + b, t + c),
    ...P(0.5 - 2 * t + b - d, 3 * t + c),
    ...P(0.5 + 2 * t + b - d, 3 * t + c),
    ...P(0.5 + t + b, t + c),
    ...P(0.5 + b + d, -t + c),
    ...P(0.8, e),
    ...P(1, 0),
  ];
}

/** Reverse an edge's point list (a reversed cubic has its control points reversed). */
export function reversePoints(p: number[]): number[] {
  const out: number[] = [];
  for (let i = p.length - 2; i >= 0; i -= 2) out.push(p[i], p[i + 1]);
  return out;
}

/** The 4 sides (top, right, bottom, left) of piece (c,r) in clockwise order, in puzzle coordinates. */
export function pieceSides(
  shapes: { h: EdgeShape[][]; v: EdgeShape[][] },
  rows: number,
  cols: number,
  pw: number,
  ph: number,
  c: number,
  r: number,
): number[][] {
  const x0 = c * pw;
  const y0 = r * ph;
  const x1 = x0 + pw;
  const y1 = y0 + ph;
  const top = edgePoints(x0, y0, x1, y0, r > 0 ? shapes.h[r][c] : null);
  const right = edgePoints(x1, y0, x1, y1, c < cols - 1 ? shapes.v[r][c + 1] : null);
  const bottom = reversePoints(edgePoints(x0, y1, x1, y1, r < rows - 1 ? shapes.h[r + 1][c] : null));
  const left = reversePoints(edgePoints(x0, y0, x0, y1, c > 0 ? shapes.v[r][c] : null));
  return [top, right, bottom, left];
}

export function isEdgePiece(i: number, rows: number, cols: number): boolean {
  const r = Math.floor(i / cols);
  const c = i % cols;
  return r === 0 || c === 0 || r === rows - 1 || c === cols - 1;
}

// ---------- state ----------

export interface JigsawGroup {
  id: number;
  x: number;
  y: number;
  rot: number;
  placed: boolean;
  holder: PlayerId | null;
  /** When the current holder last grabbed/moved it. */
  lockAt: number;
  pieces: number[];
  /** Bounds in cells: [minC, minR, maxC, maxR]. */
  b: [number, number, number, number];
}

export interface JigsawState {
  image: { file: string; w: number; h: number };
  rows: number;
  cols: number;
  pw: number;
  ph: number;
  seed: number;
  rotation: boolean;
  table: { x: number; y: number; w: number; h: number };
  /** Group id of every piece. */
  pg: number[];
  groups: Record<number, JigsawGroup>;
  players: PlayerId[];
  /** Connections made per player. */
  stats: Record<PlayerId, number>;
  /** Active play time accumulated before `since`. */
  elapsed: number;
  /** Wall time the current running segment began; null while paused / done. */
  since: number | null;
  lastActive: number;
  done: boolean;
}

/** [id, x, y, rot, placed 0|1, holder or ''] */
export type GroupTuple = [number, number, number, number, number, string];

export interface JigsawView {
  img: { url: string; w: number; h: number };
  rows: number;
  cols: number;
  pw: number;
  ph: number;
  seed: number;
  rotation: boolean;
  table: { x: number; y: number; w: number; h: number };
  pg: number[];
  groups: GroupTuple[];
  stats: Record<PlayerId, number>;
  /** Active ms so far (at the time the view was made) and whether the clock is running. */
  elapsed: number;
  running: boolean;
  done: boolean;
}

export type JigsawAction =
  | { t: 'grab'; g: number }
  | { t: 'move'; g: number; x: number; y: number }
  | { t: 'drop'; g: number; x: number; y: number }
  | { t: 'rot'; g: number; x: number; y: number; rot: number }
  | { t: 'cur'; x: number; y: number }
  | { t: 'scatter' }
  | { t: 'edges' };

/** game:event payloads. */
export type JigsawEvent =
  | { t: 'm'; g: number; x: number; y: number }
  | { t: 'c'; p: PlayerId; x: number; y: number }
  | { t: 'g'; g: number; p: PlayerId }
  | { t: 'snap'; g: number; p: PlayerId; placed: boolean };

// ---------- helpers ----------

const round1 = (n: number) => Math.round(n * 10) / 10;
const finite = (...n: unknown[]) => n.every((v) => typeof v === 'number' && Number.isFinite(v));

function now() {
  return Date.now();
}

function clockStop(s: JigsawState, t = now()) {
  if (s.since !== null) {
    // Never count more than a minute past the last activity (e.g. server was down or everyone idle).
    s.elapsed += Math.max(0, Math.min(t, s.lastActive + 60_000) - s.since);
    s.since = null;
  }
}
function clockTouch(s: JigsawState, t = now()) {
  if (s.done) return;
  if (s.since !== null && t - s.lastActive > 60_000) clockStop(s, t);
  if (s.since === null) s.since = t;
  s.lastActive = t;
}

/** World-space centre of piece i in a group placed at (x,y,rot). */
function pieceCenter(s: JigsawState, i: number, x: number, y: number, rot: number): [number, number] {
  const c = i % s.cols;
  const r = Math.floor(i / s.cols);
  const [dx, dy] = rotVec((c + 0.5) * s.pw, (r + 0.5) * s.ph, rot);
  return [x + dx, y + dy];
}

function clampOrigin(s: JigsawState, g: JigsawGroup, x: number, y: number, rot: number): [number, number] {
  const [cx, cy] = clampGroupOrigin(s.table, s.pw, s.ph, g.b, x, y, rot);
  return [round1(cx), round1(cy)];
}

function tolerance(s: JigsawState) {
  return Math.min(s.pw, s.ph) * 0.22;
}

/** Group ids adjacent (in the grid) to any piece of g. */
function neighbourGroups(s: JigsawState, g: JigsawGroup): Set<number> {
  const out = new Set<number>();
  for (const i of g.pieces) {
    const c = i % s.cols;
    const r = Math.floor(i / s.cols);
    if (c > 0) out.add(s.pg[i - 1]);
    if (c < s.cols - 1) out.add(s.pg[i + 1]);
    if (r > 0) out.add(s.pg[i - s.cols]);
    if (r < s.rows - 1) out.add(s.pg[i + s.cols]);
  }
  out.delete(g.id);
  return out;
}

/** Merge group `from` into group `into`. */
function merge(s: JigsawState, into: JigsawGroup, from: JigsawGroup) {
  for (const i of from.pieces) s.pg[i] = into.id;
  into.pieces.push(...from.pieces);
  into.b = [
    Math.min(into.b[0], from.b[0]),
    Math.min(into.b[1], from.b[1]),
    Math.max(into.b[2], from.b[2]),
    Math.max(into.b[3], from.b[3]),
  ];
  into.placed = into.placed || from.placed;
  if (into.placed) {
    into.x = 0;
    into.y = 0;
    into.rot = 0;
  }
  delete s.groups[from.id];
}

/**
 * After a group was put down: join matching neighbours, lock into the frame when in place.
 * Returns the resulting group and how many joins were made.
 */
function settle(s: JigsawState, g: JigsawGroup): { group: JigsawGroup; joins: number; placed: boolean } {
  const tol = tolerance(s);
  let joins = 0;
  let placedNow = false;
  for (let guard = 0; guard < 64; guard++) {
    let best: JigsawGroup | null = null;
    let bestD = tol;
    for (const nid of neighbourGroups(s, g)) {
      const h = s.groups[nid];
      if (!h || h.holder || h.rot !== g.rot) continue;
      const d = Math.hypot(h.x - g.x, h.y - g.y);
      if (d <= bestD) {
        best = h;
        bestD = d;
      }
    }
    if (best) {
      // Keep the bigger (or placed) group's id + position; the dropped group snaps onto it.
      const keepBest = best.placed || best.pieces.length >= g.pieces.length;
      if (keepBest) {
        merge(s, best, g);
        g = best;
      } else {
        best.x = g.x;
        best.y = g.y;
        merge(s, g, best);
      }
      joins++;
      continue;
    }
    if (!g.placed && g.rot === 0 && Math.hypot(g.x, g.y) <= tol) {
      g.x = 0;
      g.y = 0;
      g.placed = true;
      placedNow = true;
      continue;
    }
    break;
  }
  return { group: g, joins, placed: placedNow || g.placed };
}

function checkDone(s: JigsawState) {
  if (s.done) return;
  for (const id in s.groups) if (!s.groups[id].placed) return;
  clockStop(s);
  s.done = true;
}

/** Free scatter slots on the table outside the frame, centre points, in row-major order. */
function slots(s: JigsawState): [number, number][] {
  const size = Math.max(s.pw, s.ph) * SLOT;
  const T = s.table;
  const W = s.cols * s.pw;
  const H = s.rows * s.ph;
  const pad = size * 0.25;
  const out: [number, number][] = [];
  const nx = Math.floor(T.w / size);
  const ny = Math.floor(T.h / size);
  const ox = T.x + (T.w - nx * size) / 2;
  const oy = T.y + (T.h - ny * size) / 2;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const x0 = ox + i * size;
      const y0 = oy + j * size;
      if (x0 + size > -pad && x0 < W + pad && y0 + size > -pad && y0 < H + pad) continue;
      out.push([x0 + size / 2, y0 + size / 2]);
    }
  }
  return out;
}

function shuffle<T>(arr: T[], random: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** Put single loose piece `g` with its centre at (cx,cy) (+ a little jitter). */
function placeSingleAt(s: JigsawState, g: JigsawGroup, cx: number, cy: number, random: () => number) {
  const jitter = Math.max(s.pw, s.ph) * 0.08;
  const i = g.pieces[0];
  const c = i % s.cols;
  const r = Math.floor(i / s.cols);
  const [dx, dy] = rotVec((c + 0.5) * s.pw, (r + 0.5) * s.ph, g.rot);
  const x = cx + (random() * 2 - 1) * jitter - dx;
  const y = cy + (random() * 2 - 1) * jitter - dy;
  [g.x, g.y] = clampOrigin(s, g, x, y, g.rot);
}

function looseSingles(s: JigsawState): JigsawGroup[] {
  return Object.values(s.groups).filter((g) => !g.placed && !g.holder && g.pieces.length === 1);
}

function str(v: unknown, d: string) {
  return typeof v === 'string' && v ? v : d;
}
function num(v: unknown, d: number) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : d;
}

// ---------- module ----------

export const jigsaw: GameModule<JigsawState, JigsawAction, JigsawView> = {
  meta: {
    id: 'jigsaw',
    name: 'Jigsaw',
    description: 'Build a photo puzzle together. Random picture or your own.',
    icon: '🧩',
    minPlayers: 1,
    maxPlayers: 12,
    joinMidGame: true,
    persistent: true,
    options: [
      {
        key: 'pieces',
        label: 'Pieces',
        type: 'select',
        choices: PIECE_COUNTS.map((n) => ({ value: n, label: String(n) })),
        default: 100,
      },
      {
        key: 'rotation',
        label: 'Rotation',
        type: 'select',
        choices: [
          { value: 'off', label: 'Off' },
          { value: 'on', label: 'On' },
        ],
        default: 'off',
      },
      {
        // 'random' (a new stock photo each game) or a file name under /api/images.
        key: 'image',
        label: 'Image',
        type: 'text',
        hidden: true,
        default: 'random',
        maxLength: 80,
        pattern: '^(random|[a-z0-9-]{1,64}\\.(jpg|png|webp))$',
      },
    ],
  },

  setup({ players, options, random }) {
    const file = str(options.image, 'random');
    const iw = num(options.imageW, 1600);
    const ih = num(options.imageH, 1200);
    const count = PIECE_COUNTS.includes(Number(options.pieces) as never) ? Number(options.pieces) : 100;
    const aspect = iw / ih;
    const { rows, cols } = gridFor(count, aspect);
    const W = aspect >= 1 ? PUZZLE_SIZE : PUZZLE_SIZE * aspect;
    const H = aspect >= 1 ? PUZZLE_SIZE / aspect : PUZZLE_SIZE;
    const pw = W / cols;
    const ph = H / rows;
    const n = rows * cols;
    const rotation = options.rotation === 'on';
    const t = now();
    const s: JigsawState = {
      image: { file, w: iw, h: ih },
      rows,
      cols,
      pw,
      ph,
      seed: Math.floor(random() * 2 ** 31),
      rotation,
      table: { x: 0, y: 0, w: W, h: H },
      pg: [],
      groups: {},
      players: [...players],
      stats: {},
      elapsed: 0,
      since: t,
      lastActive: t,
      done: false,
    };
    // Grow the table margin until there is room to lay out every piece.
    const size = Math.max(pw, ph) * SLOT;
    let margin = Math.max(pw, ph) * 1.2;
    for (let guard = 0; guard < 200; guard++) {
      s.table = { x: -margin, y: -margin * 0.8, w: W + 2 * margin, h: H + 1.6 * margin };
      if (slots(s).length >= n * 1.15) break;
      margin += size * 0.5;
    }
    const free = shuffle(slots(s), random);
    for (let i = 0; i < n; i++) {
      const c = i % cols;
      const r = Math.floor(i / cols);
      const g: JigsawGroup = {
        id: i,
        x: 0,
        y: 0,
        rot: rotation ? Math.floor(random() * 4) : 0,
        placed: false,
        holder: null,
        lockAt: 0,
        pieces: [i],
        b: [c, r, c, r],
      };
      s.groups[i] = g;
      s.pg.push(i);
      const [cx, cy] = free[i % free.length];
      placeSingleAt(s, g, cx, cy, random);
    }
    return s;
  },

  action(s, playerId, a, random) {
    if (s.done) return { error: 'Puzzle is finished' };
    if (!a || typeof a !== 'object') return { error: 'Bad action' };
    if (!s.players.includes(playerId)) return { error: 'You are not playing' };
    const t = now();

    if (a.t === 'cur') {
      if (!finite(a.x, a.y)) return { error: 'Bad position' };
      const x = round1(Math.min(Math.max(a.x, s.table.x - 200), s.table.x + s.table.w + 200));
      const y = round1(Math.min(Math.max(a.y, s.table.y - 200), s.table.y + s.table.h + 200));
      return { state: s, skipView: true, events: [{ to: 'others', data: { t: 'c', p: playerId, x, y } }] };
    }

    if (a.t === 'scatter' || a.t === 'edges') {
      clockTouch(s, t);
      const loose = looseSingles(s);
      const free = slots(s);
      if (a.t === 'scatter') {
        shuffle(free, random);
        loose.forEach((g, k) => placeSingleAt(s, g, ...free[k % free.length], random));
      } else {
        // Edge pieces into the left-most slots (column by column), the rest fill the remaining slots.
        free.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
        const edges = loose.filter((g) => isEdgePiece(g.pieces[0], s.rows, s.cols));
        const inner = loose.filter((g) => !isEdgePiece(g.pieces[0], s.rows, s.cols));
        edges.forEach((g, k) => placeSingleAt(s, g, ...free[k % free.length], random));
        const rest = shuffle(free.slice(edges.length), random);
        inner.forEach((g, k) => {
          const slot = rest.length ? rest[k % rest.length] : free[k % free.length];
          placeSingleAt(s, g, ...slot, random);
        });
      }
      return { state: s };
    }

    const g = s.groups[(a as { g: number }).g];
    if (!Number.isInteger((a as { g: number }).g) || !g) return { error: 'That piece is gone' };
    if (g.placed) return { error: 'That piece is already in place' };
    const heldByOther = g.holder !== null && g.holder !== playerId;
    const stale = heldByOther && t - g.lockAt > LOCK_STALE_MS;

    switch (a.t) {
      case 'grab': {
        if (heldByOther && !stale) return { error: 'Someone else has that piece' };
        // One group at a time per player: anything else they still hold is put down (and settled).
        let putDown = false;
        for (const other of Object.values(s.groups)) {
          if (other.holder !== playerId || other === g) continue;
          other.holder = null;
          const r = settle(s, other);
          if (r.joins) s.stats[playerId] = (s.stats[playerId] ?? 0) + r.joins;
          putDown = true;
        }
        // The group we wanted may have just been joined to the one we put down: just publish that.
        if (!s.groups[g.id]) return { state: s };
        g.holder = playerId;
        g.lockAt = t;
        clockTouch(s, t);
        checkDone(s);
        return { state: s, skipView: !putDown, events: [{ to: 'others', data: { t: 'g', g: g.id, p: playerId } }] };
      }
      case 'move': {
        if (g.holder !== playerId) return { error: 'Not holding that piece' };
        if (!finite(a.x, a.y)) return { error: 'Bad position' };
        [g.x, g.y] = clampOrigin(s, g, a.x, a.y, g.rot);
        g.lockAt = t;
        clockTouch(s, t);
        return { state: s, skipView: true, events: [{ to: 'others', data: { t: 'm', g: g.id, x: g.x, y: g.y } }] };
      }
      case 'drop':
      case 'rot': {
        if (a.t === 'drop' && g.holder !== playerId) return { error: 'Not holding that piece' };
        if (a.t === 'rot') {
          if (!s.rotation) return { error: 'Rotation is off' };
          if (heldByOther && !stale) return { error: 'Someone else has that piece' };
          if (!Number.isInteger(a.rot) || a.rot < 0 || a.rot > 3) return { error: 'Bad rotation' };
          g.rot = a.rot;
        }
        if (!finite(a.x, a.y)) return { error: 'Bad position' };
        [g.x, g.y] = clampOrigin(s, g, a.x, a.y, g.rot);
        clockTouch(s, t);
        // Rotating a held group keeps holding it; dropping or rotating a free group settles it.
        if (a.t === 'rot' && g.holder === playerId) {
          g.lockAt = t;
          return { state: s };
        }
        g.holder = null;
        const r = settle(s, g);
        if (r.joins) s.stats[playerId] = (s.stats[playerId] ?? 0) + r.joins;
        checkDone(s);
        const events: GameEvent[] = [];
        if (r.joins || r.placed) events.push({ to: 'all', data: { t: 'snap', g: r.group.id, p: playerId, placed: r.placed } });
        return { state: s, events };
      }
      default:
        return { error: 'Unknown action' };
    }
  },

  view(s) {
    const groups: GroupTuple[] = [];
    for (const id in s.groups) {
      const g = s.groups[id];
      groups.push([g.id, g.x, g.y, g.rot, g.placed ? 1 : 0, g.holder ?? '']);
    }
    const running = s.since !== null && !s.done;
    const t = now();
    const elapsed = s.elapsed + (running ? Math.max(0, Math.min(t, s.lastActive + 60_000) - s.since!) : 0);
    return {
      img: { url: `/api/images/${s.image.file}`, w: s.image.w, h: s.image.h },
      rows: s.rows,
      cols: s.cols,
      pw: s.pw,
      ph: s.ph,
      seed: s.seed,
      rotation: s.rotation,
      table: s.table,
      pg: s.pg,
      groups,
      stats: s.stats,
      elapsed,
      running,
      done: s.done,
    };
  },

  result(s) {
    if (!s.done) return null;
    return { winners: [...s.players], summary: `${s.rows * s.cols} pieces solved in ${formatDuration(s.elapsed)}` };
  },

  playerJoined(s, playerId) {
    if (!s.players.includes(playerId)) s.players.push(playerId);
    clockTouch(s);
    return { state: s };
  },

  playerLeft(s, playerId) {
    s.players = s.players.filter((p) => p !== playerId);
    releaseLocks(s, playerId);
    if (s.players.length === 0) clockStop(s);
    return { state: s };
  },

  playerDisconnected(s, playerId) {
    return releaseLocks(s, playerId) ? { state: s } : { state: s, skipView: true };
  },
};

function releaseLocks(s: JigsawState, playerId: PlayerId): boolean {
  let any = false;
  for (const id in s.groups) {
    if (s.groups[id].holder === playerId) {
      s.groups[id].holder = null;
      any = true;
    }
  }
  return any;
}


