import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  jigsaw,
  formatDuration,
  rotVec,
  clampGroupOrigin,
  tableArea,
  prng,
  gridFor,
  edgeShapes,
  edgePoints,
  reversePoints,
  pieceSides,
  isEdgePiece,
  TAB_MARGIN,
  PUZZLE_SIZE,
  type JigsawAction,
  type JigsawState,
} from './jigsaw.ts';
import { isError, type ActionReturn } from './types.ts';

const T0 = Date.UTC(2026, 0, 1, 12, 0, 0);
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
});
const advance = (ms: number) => vi.setSystemTime(Date.now() + ms);

/** 24 pieces on a 1600×1200 image → 4 rows × 6 cols. */
const fresh = (options: Record<string, string | number> = {}, players = ['a', 'b'], seed = 1) =>
  jigsaw.setup({ players, options: { pieces: 24, ...options }, random: prng(seed) });
const act = (s: JigsawState, pid: string, a: JigsawAction | unknown, rnd = prng(9)) => jigsaw.action(s, pid, a as JigsawAction, rnd);
const ok = <S>(r: ActionReturn<S>) => {
  if (isError(r)) throw new Error(r.error);
  return r;
};
const centreOf = (s: JigsawState, i: number) => {
  const g = s.groups[s.pg[i]];
  const [dx, dy] = rotVec(((i % s.cols) + 0.5) * s.pw, (Math.floor(i / s.cols) + 0.5) * s.ph, g.rot);
  return [g.x + dx, g.y + dy];
};

// ---------------------------------------------------------------- geometry helpers

describe('formatDuration', () => {
  it('formats m:ss and h:mm:ss', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(65_999)).toBe('1:05');
    expect(formatDuration(3_725_000)).toBe('1:02:05');
  });
});

describe('rotVec', () => {
  it('rotates by quarter turns clockwise (y down)', () => {
    expect(rotVec(1, 2, 0)).toEqual([1, 2]);
    expect(rotVec(1, 2, 1)).toEqual([-2, 1]);
    expect(rotVec(1, 2, 2)).toEqual([-1, -2]);
    expect(rotVec(1, 2, 3)).toEqual([2, -1]);
    expect(rotVec(1, 2, 4)).toEqual([1, 2]);
  });
});

describe('clampGroupOrigin', () => {
  const T = { x: 0, y: 0, w: 100, h: 100 };
  it('keeps every piece centre on the table', () => {
    expect(clampGroupOrigin(T, 10, 10, [0, 0, 0, 0], 50, 50, 0)).toEqual([50, 50]);
    expect(clampGroupOrigin(T, 10, 10, [0, 0, 0, 0], -50, -50, 0)).toEqual([-5, -5]);
    expect(clampGroupOrigin(T, 10, 10, [0, 0, 0, 0], 500, 500, 0)).toEqual([95, 95]);
    // For multi-piece groups the bounds only keep the group touching the table: the left-most centre may go up to
    // the right edge and the right-most centre down to the left edge.
    expect(clampGroupOrigin(T, 10, 10, [0, 0, 1, 0], 500, 0, 0)).toEqual([95, 0]);
    expect(clampGroupOrigin(T, 10, 10, [0, 0, 1, 0], -500, 0, 0)).toEqual([-15, 0]);
  });
  // Possible bug (doc/code mismatch): the doc comment on clampGroupOrigin (jigsaw.ts:47-49) says "every piece centre
  // of the group must lie inside the table rectangle", but the clamp uses the *min* corner for the right bound and the
  // *max* corner for the left bound (jigsaw.ts:78-79), so a 2-wide group at x=95 has piece (1,0)'s centre at 110,
  // outside a 100-wide table. Either the comment or the bounds are wrong.
  it.fails('documented contract: every piece centre of a multi-piece group stays on the table', () => {
    const [x] = clampGroupOrigin(T, 10, 10, [0, 0, 1, 0], 500, 0, 0);
    expect(x + 15).toBeLessThanOrEqual(T.x + T.w);
  });
  it('accounts for rotation', () => {
    // rot 2: piece centre is at origin + (-5,-5)
    expect(clampGroupOrigin(T, 10, 10, [0, 0, 0, 0], -50, 500, 2)).toEqual([5, 105]);
  });
});

describe('tableArea', () => {
  it('grows the table by the maximum overhang', () => {
    const e = 20 * (0.5 + TAB_MARGIN * 0.75);
    expect(tableArea({ x: 0, y: 0, w: 100, h: 50 }, 10, 20)).toEqual({ x: -e, y: -e, w: 100 + 2 * e, h: 50 + 2 * e });
  });
});

describe('prng', () => {
  it('is deterministic per seed and in [0,1)', () => {
    const a = prng(42);
    const b = prng(42);
    const xs = Array.from({ length: 100 }, () => a());
    expect(xs).toEqual(Array.from({ length: 100 }, () => b()));
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
    expect(prng(43)()).not.toBe(xs[0]);
  });
});

describe('gridFor', () => {
  it('picks a grid close to the count with squarish cells', () => {
    expect(gridFor(24, 4 / 3)).toEqual({ rows: 4, cols: 6 });
    expect(gridFor(24, 3 / 4)).toEqual({ rows: 6, cols: 4 });
    expect(gridFor(100, 1)).toEqual({ rows: 10, cols: 10 });
    const g = gridFor(1000, 16 / 9);
    expect(Math.abs(g.rows * g.cols - 1000) / 1000).toBeLessThan(0.05);
  });
});

describe('edge shapes', () => {
  it('edgeShapes is deterministic and sized rows × cols', () => {
    const a = edgeShapes(7, 3, 4);
    expect(a).toEqual(edgeShapes(7, 3, 4));
    expect(a.h).toHaveLength(3);
    expect(a.v[2]).toHaveLength(4);
    for (const e of [...a.h.flat(), ...a.v.flat()]) {
      expect([1, -1]).toContain(e.f);
      expect(e.t).toBeGreaterThanOrEqual(0.078);
      expect(e.t).toBeLessThan(0.096);
    }
  });
  it('edgePoints: straight without a shape, 10 points with one', () => {
    expect(edgePoints(0, 0, 10, 0, null)).toEqual([0, 0, 10, 0]);
    const p = edgePoints(0, 0, 10, 0, edgeShapes(1, 2, 2).h[1][0]);
    expect(p).toHaveLength(20);
    expect(p.slice(0, 2)).toEqual([0, 0]);
    expect(p.slice(-2)).toEqual([10, 0]);
  });
  it('reversePoints reverses point pairs', () => {
    expect(reversePoints([1, 2, 3, 4, 5, 6])).toEqual([5, 6, 3, 4, 1, 2]);
  });
  it('pieceSides: border sides are straight and shared edges match', () => {
    const shapes = edgeShapes(3, 3, 3);
    const corner = pieceSides(shapes, 3, 3, 10, 10, 0, 0);
    expect(corner[0]).toHaveLength(4); // top
    expect(corner[3]).toHaveLength(4); // left
    expect(corner[1]).toHaveLength(20);
    const mid = pieceSides(shapes, 3, 3, 10, 10, 1, 1);
    expect(mid.every((side) => side.length === 20)).toBe(true);
    const below = pieceSides(shapes, 3, 3, 10, 10, 1, 2);
    expect(mid[2]).toEqual(reversePoints(below[0]));
    const right = pieceSides(shapes, 3, 3, 10, 10, 2, 1);
    expect(mid[1]).toEqual(reversePoints(right[3]));
    const last = pieceSides(shapes, 3, 3, 10, 10, 2, 2);
    expect(last[1]).toHaveLength(4);
    expect(last[2]).toHaveLength(4);
  });
  it('isEdgePiece', () => {
    // 3 rows × 4 cols: only 5 and 6 are inner
    const edge = Array.from({ length: 12 }, (_, i) => isEdgePiece(i, 3, 4));
    expect(edge.map((e, i) => (e ? -1 : i)).filter((i) => i >= 0)).toEqual([5, 6]);
  });
});

// ---------------------------------------------------------------- setup

describe('setup', () => {
  it('builds the grid, one group per piece, nothing placed or held', () => {
    const s = fresh();
    expect([s.rows, s.cols]).toEqual([4, 6]);
    expect(s.pw * s.cols).toBeCloseTo(PUZZLE_SIZE);
    expect(s.ph * s.rows).toBeCloseTo(750);
    expect(s.pg).toEqual(Array.from({ length: 24 }, (_, i) => i));
    expect(Object.keys(s.groups)).toHaveLength(24);
    for (const g of Object.values(s.groups)) {
      expect(g).toMatchObject({ placed: false, holder: null, rot: 0, pieces: [g.id] });
    }
    expect(s.players).toEqual(['a', 'b']);
    expect(s.done).toBe(false);
    expect(s.since).toBe(T0);
    expect(s.image).toEqual({ file: 'random', w: 1600, h: 1200 });
    expect(jigsaw.result(s)).toBeNull();
  });
  it('scatters every piece onto the table, outside the frame', () => {
    const s = fresh();
    const W = s.cols * s.pw;
    const H = s.rows * s.ph;
    for (let i = 0; i < 24; i++) {
      const [x, y] = centreOf(s, i);
      expect(x >= s.table.x && x <= s.table.x + s.table.w && y >= s.table.y && y <= s.table.y + s.table.h).toBe(true);
      expect(x > 0 && x < W && y > 0 && y < H, `piece ${i} starts in the frame`).toBe(false);
    }
  });
  it('is deterministic for a given random source', () => {
    expect(fresh()).toEqual(fresh());
    expect(fresh({}, ['a', 'b'], 2).seed).not.toBe(fresh().seed);
  });
  it('invalid piece count falls back to 100', () => {
    const s = fresh({ pieces: 7 });
    expect({ rows: s.rows, cols: s.cols }).toEqual(gridFor(100, 4 / 3));
    expect(s.rows * s.cols).toBe(99); // 9 × 11: the closest square-celled grid to 100
    expect(fresh({ pieces: '48' }).rows * fresh({ pieces: '48' }).cols).toBe(48);
  });
  it('portrait images: height is the long side', () => {
    const s = fresh({ imageW: 600, imageH: 1200 });
    expect(s.ph * s.rows).toBeCloseTo(PUZZLE_SIZE);
    expect(s.pw * s.cols).toBeCloseTo(500);
  });
  it('bad image size options fall back to 1600×1200', () => {
    expect(fresh({ imageW: -5, imageH: 'x' }).image).toEqual({ file: 'random', w: 1600, h: 1200 });
  });
  it('custom image file is used in the view url', () => {
    const s = fresh({ image: 'cat.jpg' });
    expect(jigsaw.view(s, 'a').img).toEqual({ url: '/api/images/cat.jpg', w: 1600, h: 1200 });
    expect(fresh({ image: '' }).image.file).toBe('random');
  });
  it('rotation on: pieces start in random quarter turns', () => {
    const s = fresh({ rotation: 'on' });
    expect(s.rotation).toBe(true);
    const rots = Object.values(s.groups).map((g) => g.rot);
    expect(rots.every((r) => Number.isInteger(r) && r >= 0 && r <= 3)).toBe(true);
    expect(new Set(rots).size).toBeGreaterThan(1);
  });
});

// ---------------------------------------------------------------- validation

describe('action validation', () => {
  it('rejects bad actions with clear errors', () => {
    const s = fresh();
    expect(act(s, 'a', null)).toEqual({ error: 'Bad action' });
    expect(act(s, 'a', 'grab')).toEqual({ error: 'Bad action' });
    expect(act(s, 'z', { t: 'grab', g: 0 })).toEqual({ error: 'You are not playing' });
    expect(act(s, 'a', { t: 'grab', g: 999 })).toEqual({ error: 'That piece is gone' });
    expect(act(s, 'a', { t: 'grab', g: 1.5 })).toEqual({ error: 'That piece is gone' });
    expect(act(s, 'a', { t: 'grab', g: '0' })).toEqual({ error: 'That piece is gone' });
    expect(act(s, 'a', { t: 'zzz', g: 0 })).toEqual({ error: 'Unknown action' });
    expect(act(s, 'a', { t: 'move', g: 0, x: 0, y: 0 })).toEqual({ error: 'Not holding that piece' });
    expect(act(s, 'a', { t: 'drop', g: 0, x: 0, y: 0 })).toEqual({ error: 'Not holding that piece' });
    expect(act(s, 'a', { t: 'rot', g: 0, x: 0, y: 0, rot: 1 })).toEqual({ error: 'Rotation is off' });
  });
  it('rejects non-finite positions', () => {
    const s = fresh();
    ok(act(s, 'a', { t: 'grab', g: 0 }));
    expect(act(s, 'a', { t: 'move', g: 0, x: NaN, y: 0 })).toEqual({ error: 'Bad position' });
    expect(act(s, 'a', { t: 'move', g: 0, x: '1', y: 0 })).toEqual({ error: 'Bad position' });
    expect(act(s, 'a', { t: 'drop', g: 0, x: 0, y: Infinity })).toEqual({ error: 'Bad position' });
    expect(s.groups[0].holder).toBe('a');
  });
  it('rejects bad rotations', () => {
    const s = fresh({ rotation: 'on' });
    for (const rot of [4, -1, 1.5, '1']) expect(act(s, 'a', { t: 'rot', g: 0, x: 0, y: 0, rot })).toEqual({ error: 'Bad rotation' });
    expect(act(s, 'a', { t: 'rot', g: 0, x: 'x', y: 0, rot: 1 })).toEqual({ error: 'Bad position' });
  });
});

// ---------------------------------------------------------------- locks

describe('grab / move / drop and drag locks', () => {
  it('grab locks the group for its holder and tells the others', () => {
    const s = fresh();
    const r = ok(act(s, 'a', { t: 'grab', g: 5 }));
    expect(r.skipView).toBe(true);
    expect(r.events).toEqual([{ to: 'others', data: { t: 'g', g: 5, p: 'a' } }]);
    expect(s.groups[5].holder).toBe('a');
    expect(s.groups[5].lockAt).toBe(T0);
  });
  it('someone else cannot grab, move, drop or rotate a held group', () => {
    const s = fresh({ rotation: 'on' });
    ok(act(s, 'a', { t: 'grab', g: 5 }));
    expect(act(s, 'b', { t: 'grab', g: 5 })).toEqual({ error: 'Someone else has that piece' });
    expect(act(s, 'b', { t: 'move', g: 5, x: 0, y: 0 })).toEqual({ error: 'Not holding that piece' });
    expect(act(s, 'b', { t: 'drop', g: 5, x: 0, y: 0 })).toEqual({ error: 'Not holding that piece' });
    expect(act(s, 'b', { t: 'rot', g: 5, x: 0, y: 0, rot: 1 })).toEqual({ error: 'Someone else has that piece' });
  });
  it('a stale lock (15 s without moves) can be taken over', () => {
    const s = fresh({ rotation: 'on' });
    ok(act(s, 'a', { t: 'grab', g: 5 }));
    advance(14_000);
    ok(act(s, 'a', { t: 'move', g: 5, x: 300, y: 300 })); // moving refreshes the lock
    advance(14_000);
    expect(isError(act(s, 'b', { t: 'grab', g: 5 }))).toBe(true);
    advance(1_001);
    // a free rotate of a stale-locked group by someone else is allowed and settles it
    const rr = ok(act(s, 'b', { t: 'rot', g: 5, x: 300, y: 300, rot: 1 }));
    expect(rr.state.groups[5].holder).toBeNull();
    expect(s.groups[5].rot).toBe(1);
    ok(act(s, 'a', { t: 'grab', g: 5 }));
    advance(15_001);
    ok(act(s, 'b', { t: 'grab', g: 5 }));
    expect(s.groups[5].holder).toBe('b');
  });
  it('move clamps to the table and broadcasts the position', () => {
    const s = fresh();
    ok(act(s, 'a', { t: 'grab', g: 0 }));
    const r = ok(act(s, 'a', { t: 'move', g: 0, x: 123.456, y: 78.91 }));
    expect([s.groups[0].x, s.groups[0].y]).toEqual([123.5, 78.9]);
    expect(r.skipView).toBe(true);
    expect(r.events).toEqual([{ to: 'others', data: { t: 'm', g: 0, x: 123.5, y: 78.9 } }]);
    ok(act(s, 'a', { t: 'move', g: 0, x: -1e9, y: 1e9 }));
    const [cx, cy] = centreOf(s, 0);
    expect(cx).toBeCloseTo(s.table.x, 0);
    expect(cy).toBeCloseTo(s.table.y + s.table.h, 0);
  });
  it('dropping away from anything releases the lock without a snap', () => {
    const s = fresh();
    ok(act(s, 'a', { t: 'grab', g: 0 }));
    const r = ok(act(s, 'a', { t: 'drop', g: 0, x: 3 * s.pw, y: 3 * s.ph }));
    expect(r.events).toEqual([]);
    expect(s.groups[0].holder).toBeNull();
    expect(s.groups[0].placed).toBe(false);
  });
  it('grabbing a second group puts the first one down (one group per player)', () => {
    const s = fresh();
    ok(act(s, 'a', { t: 'grab', g: 0 }));
    const r = ok(act(s, 'a', { t: 'grab', g: 1 }));
    expect(r.skipView).toBe(false);
    expect(s.groups[0].holder).toBeNull();
    expect(s.groups[1].holder).toBe('a');
  });
});

// ---------------------------------------------------------------- snapping

describe('snapping, placing and finishing', () => {
  it('dropping a piece at its spot in the frame places it', () => {
    const s = fresh();
    ok(act(s, 'a', { t: 'grab', g: 7 }));
    const r = ok(act(s, 'a', { t: 'drop', g: 7, x: 20, y: -20 })); // within tolerance of (0,0)
    expect(r.events).toEqual([{ to: 'all', data: { t: 'snap', g: 7, p: 'a', placed: true } }]);
    expect(s.groups[7]).toMatchObject({ x: 0, y: 0, placed: true, holder: null });
    expect(s.stats).toEqual({}); // placing alone is not a connection
    expect(act(s, 'a', { t: 'grab', g: 7 })).toEqual({ error: 'That piece is already in place' });
  });
  it('dropping next to a matching neighbour joins them and counts a connection', () => {
    const s = fresh();
    const X = 3 * s.pw;
    const Y = 3 * s.ph;
    ok(act(s, 'a', { t: 'grab', g: 0 }));
    ok(act(s, 'a', { t: 'drop', g: 0, x: X, y: Y }));
    ok(act(s, 'b', { t: 'grab', g: 1 }));
    const r = ok(act(s, 'b', { t: 'drop', g: 1, x: X + 10, y: Y - 10 }));
    // equal sizes: the dropped piece snaps onto the existing group
    expect(r.events).toEqual([{ to: 'all', data: { t: 'snap', g: 0, p: 'b', placed: false } }]);
    expect(s.groups[1]).toBeUndefined();
    expect(s.groups[0].pieces.sort()).toEqual([0, 1]);
    expect(s.groups[0].b).toEqual([0, 0, 1, 0]);
    expect([s.groups[0].x, s.groups[0].y]).toEqual([X, Y].map((n) => Math.round(n * 10) / 10));
    expect(s.pg[1]).toBe(0);
    expect(s.stats).toEqual({ b: 1 });
  });
  it('does not join a neighbour that is too far, rotated differently or held', () => {
    const s = fresh();
    const X = 3 * s.pw;
    const Y = 3 * s.ph;
    ok(act(s, 'a', { t: 'grab', g: 0 }));
    ok(act(s, 'a', { t: 'drop', g: 0, x: X, y: Y }));
    ok(act(s, 'b', { t: 'grab', g: 1 }));
    ok(act(s, 'b', { t: 'drop', g: 1, x: X + 0.5 * s.pw, y: Y }));
    expect(s.groups[1]).toBeDefined();
    ok(act(s, 'a', { t: 'grab', g: 0 })); // a holds 0 now
    ok(act(s, 'b', { t: 'grab', g: 1 }));
    ok(act(s, 'b', { t: 'drop', g: 1, x: X, y: Y }));
    expect(s.groups[1]).toBeDefined();
    expect(s.groups[0].pieces).toEqual([0]);
  });
  it('putting down a bigger held group absorbs the piece being grabbed', () => {
    const s = fresh();
    const X = 3 * s.pw;
    const Y = 3 * s.ph;
    ok(act(s, 'a', { t: 'grab', g: 0 }));
    ok(act(s, 'a', { t: 'drop', g: 0, x: X, y: Y }));
    ok(act(s, 'a', { t: 'grab', g: 1 }));
    ok(act(s, 'a', { t: 'drop', g: 1, x: X, y: Y })); // group 0 = {0,1}
    ok(act(s, 'a', { t: 'grab', g: 0 }));
    ok(act(s, 'a', { t: 'move', g: 0, x: X + s.pw, y: Y }));
    // piece 2 goes right next to the held group (no join while it is held)
    ok(act(s, 'b', { t: 'grab', g: 2 }));
    ok(act(s, 'b', { t: 'drop', g: 2, x: X + s.pw, y: Y }));
    expect(s.groups[2]).toBeDefined();
    // a grabs piece 2: group 0 is put down first, joins piece 2 and keeps its own id
    const r = ok(act(s, 'a', { t: 'grab', g: 2 }));
    expect(r.events).toBeUndefined();
    expect(s.groups[2]).toBeUndefined();
    expect(s.groups[0].pieces.sort()).toEqual([0, 1, 2]);
    expect(s.groups[0].holder).toBeNull();
    expect(s.stats).toEqual({ a: 2 });
  });
  it('joining a placed group locks the joined piece into the frame', () => {
    const s = fresh();
    ok(act(s, 'a', { t: 'grab', g: 0 }));
    ok(act(s, 'a', { t: 'drop', g: 0, x: 0, y: 0 }));
    ok(act(s, 'a', { t: 'grab', g: 1 }));
    const r = ok(act(s, 'a', { t: 'drop', g: 1, x: 5, y: 5 }));
    expect(r.events).toEqual([{ to: 'all', data: { t: 'snap', g: 0, p: 'a', placed: true } }]);
    expect(s.groups[0]).toMatchObject({ placed: true, x: 0, y: 0, rot: 0 });
    expect(s.groups[0].pieces.sort()).toEqual([0, 1]);
  });
  it('placing every piece finishes the puzzle; everyone wins', () => {
    const s = fresh();
    advance(1000);
    for (let i = 0; i < 24; i++) {
      if (!s.groups[i]) continue;
      ok(act(s, i % 2 ? 'b' : 'a', { t: 'grab', g: i }));
      advance(1000);
      ok(act(s, i % 2 ? 'b' : 'a', { t: 'drop', g: i, x: 0, y: 0 }));
    }
    expect(s.done).toBe(true);
    expect(Object.keys(s.groups)).toHaveLength(1);
    expect(s.elapsed).toBe(25_000);
    expect(s.since).toBeNull();
    expect(jigsaw.result(s)).toEqual({ winners: ['a', 'b'], summary: '24 pieces solved in 0:25' });
    expect((s.stats.a ?? 0) + (s.stats.b ?? 0)).toBe(23);
    expect(act(s, 'a', { t: 'scatter' })).toEqual({ error: 'Puzzle is finished' });
    advance(60_000);
    const v = jigsaw.view(s, null);
    expect(v.done).toBe(true);
    expect(v.running).toBe(false);
    expect(v.elapsed).toBe(25_000);
    // joining after the end does not restart the clock
    ok(jigsaw.playerJoined!(s, 'c'));
    expect(s.since).toBeNull();
  });
});

// ---------------------------------------------------------------- rotation

describe('rotation', () => {
  it('rotating a held group keeps holding it', () => {
    const s = fresh({ rotation: 'on' });
    ok(act(s, 'a', { t: 'grab', g: 3 }));
    advance(500);
    const r = ok(act(s, 'a', { t: 'rot', g: 3, x: 400, y: 400, rot: 2 }));
    expect(r.events).toBeUndefined();
    expect(s.groups[3]).toMatchObject({ rot: 2, holder: 'a', lockAt: T0 + 500 });
  });
  it('rotating a free group to 0 at its spot places it', () => {
    const s = fresh({ rotation: 'on' });
    const r = ok(act(s, 'b', { t: 'rot', g: 3, x: 0, y: 0, rot: 0 }));
    expect(r.events).toEqual([{ to: 'all', data: { t: 'snap', g: 3, p: 'b', placed: true } }]);
    expect(s.groups[3].placed).toBe(true);
  });
  it('a rotated group at the right origin is not placed', () => {
    const s = fresh({ rotation: 'on' });
    ok(act(s, 'b', { t: 'rot', g: 3, x: 0, y: 0, rot: 1 }));
    expect(s.groups[3].placed).toBe(false);
  });
});

// ---------------------------------------------------------------- scatter / edges

describe('scatter and edges', () => {
  it('scatter re-lays loose single pieces only', () => {
    const s = fresh();
    ok(act(s, 'a', { t: 'grab', g: 0 }));
    ok(act(s, 'b', { t: 'grab', g: 1 }));
    ok(act(s, 'b', { t: 'drop', g: 1, x: 0, y: 0 })); // placed
    const before = structuredClone(s.groups);
    const r = ok(act(s, 'a', { t: 'scatter' }, prng(5)));
    expect(r.state).toBe(s);
    expect(s.groups[0]).toEqual(before[0]);
    expect(s.groups[1]).toEqual(before[1]);
    const moved = Object.values(s.groups).filter((g) => g.x !== before[g.id].x || g.y !== before[g.id].y);
    expect(moved).toHaveLength(22);
  });
  it('edges puts border pieces in the left-most slots', () => {
    const s = fresh();
    ok(act(s, 'a', { t: 'edges' }, prng(5)));
    const jitter = Math.max(s.pw, s.ph) * 0.08;
    const xs = (edge: boolean) =>
      Array.from({ length: 24 }, (_, i) => i).filter((i) => isEdgePiece(i, s.rows, s.cols) === edge).map((i) => centreOf(s, i)[0]);
    expect(Math.max(...xs(true))).toBeLessThanOrEqual(Math.min(...xs(false)) + 2 * jitter);
  });
});

// ---------------------------------------------------------------- views

describe('view', () => {
  it('lists groups as tuples and hides internal fields', () => {
    const s = fresh();
    ok(act(s, 'a', { t: 'grab', g: 4 }));
    const v = jigsaw.view(s, 'b');
    expect(v.groups).toHaveLength(24);
    const g4 = v.groups.find((g) => g[0] === 4)!;
    expect(g4).toEqual([4, s.groups[4].x, s.groups[4].y, 0, 0, 'a']);
    expect(v.groups.find((g) => g[0] === 0)![5]).toBe('');
    expect(Object.keys(v).sort()).toEqual(
      ['cols', 'done', 'elapsed', 'groups', 'img', 'pg', 'ph', 'pw', 'rotation', 'rows', 'running', 'seed', 'stats', 'table'].sort(),
    );
  });
  it('is the same for players and spectators (co-op, nothing hidden)', () => {
    const s = fresh();
    expect(jigsaw.view(s, null)).toEqual(jigsaw.view(s, 'a'));
  });
});

// ---------------------------------------------------------------- clock

describe('play clock', () => {
  it('runs from setup', () => {
    const s = fresh();
    advance(10_000);
    expect(jigsaw.view(s, 'a')).toMatchObject({ elapsed: 10_000, running: true });
  });
  it('never counts more than a minute past the last activity', () => {
    const s = fresh();
    advance(5 * 60_000);
    expect(jigsaw.view(s, 'a').elapsed).toBe(60_000);
    // activity after a long idle stops the old segment and starts a new one
    ok(act(s, 'a', { t: 'grab', g: 0 }));
    expect(s.elapsed).toBe(60_000);
    expect(s.since).toBe(Date.now());
    advance(2_000);
    expect(jigsaw.view(s, 'a').elapsed).toBe(62_000);
  });
});

// ---------------------------------------------------------------- players

describe('players joining, leaving and disconnecting', () => {
  it('playerJoined seats newcomers once and restarts the clock', () => {
    const s = fresh({}, ['a']);
    ok(jigsaw.playerLeft!(s, 'a'));
    expect(s.since).toBeNull();
    advance(30_000);
    ok(jigsaw.playerJoined!(s, 'c'));
    ok(jigsaw.playerJoined!(s, 'c'));
    expect(s.players).toEqual(['c']);
    expect(s.since).toBe(T0 + 30_000);
    expect(s.elapsed).toBe(0);
    ok(act(s, 'c', { t: 'grab', g: 0 }));
  });
  it('playerLeft drops the player and releases their locks', () => {
    const s = fresh();
    ok(act(s, 'a', { t: 'grab', g: 2 }));
    ok(jigsaw.playerLeft!(s, 'a'));
    expect(s.players).toEqual(['b']);
    expect(s.groups[2].holder).toBeNull();
    expect(s.since).not.toBeNull(); // b is still playing
    expect(act(s, 'a', { t: 'grab', g: 2 })).toEqual({ error: 'You are not playing' });
    ok(act(s, 'b', { t: 'grab', g: 2 }));
  });
  it('playerLeft by the last player pauses the clock', () => {
    const s = fresh({}, ['a']);
    advance(3_000);
    ok(jigsaw.playerLeft!(s, 'a'));
    expect(s.since).toBeNull();
    advance(10_000);
    expect(jigsaw.view(s, null)).toMatchObject({ elapsed: 3_000, running: false });
  });
  it('playerDisconnected releases locks; only re-sends views when something changed', () => {
    const s = fresh();
    ok(act(s, 'a', { t: 'grab', g: 2 }));
    const r = ok(jigsaw.playerDisconnected!(s, 'a'));
    expect(r.skipView).toBeUndefined();
    expect(s.groups[2].holder).toBeNull();
    expect(s.players).toContain('a');
    expect(ok(jigsaw.playerDisconnected!(s, 'b')).skipView).toBe(true);
  });
});

describe('meta', () => {
  it('is a co-op, join-mid-game, persistent game for 1–12 players', () => {
    expect(jigsaw.meta).toMatchObject({ minPlayers: 1, maxPlayers: 12, joinMidGame: true, persistent: true });
  });
});
