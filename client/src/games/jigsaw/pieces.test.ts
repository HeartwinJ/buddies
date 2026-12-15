import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TAB_MARGIN } from '../../../../shared/games/jigsaw.ts';
import { bitmapRes, buildPaths, drawBitmap, renderGroup, renderPiece, tabMargin, type Bitmap, type Geometry, type GroupSources, type PieceArt } from './pieces.ts';
import { callsOf, ctxOf, FakeImage, FakePath2D, installFakeCanvas } from './fakeCanvas.test.helpers.ts';

let restore: () => void;
beforeAll(() => {
  restore = installFakeCanvas();
});
afterAll(() => restore());

const geo = (rows = 2, cols = 3, pw = 100, ph = 80): Geometry => ({ rows, cols, pw, ph, m: tabMargin(pw, ph) });
const photo = () => new FakeImage() as unknown as HTMLImageElement;
const path = (p: unknown) => p as FakePath2D;

describe('buildPaths', () => {
  it('makes one outline per cell, in row-major order, with its four sides', () => {
    const g = geo();
    const arts = buildPaths(7, g);
    expect(arts).toHaveLength(6);
    expect(arts.map((a) => [a.c, a.r])).toEqual([
      [0, 0],
      [1, 0],
      [2, 0],
      [0, 1],
      [1, 1],
      [2, 1],
    ]);
    for (const a of arts) {
      expect(a.img).toBeNull();
      expect(a.shadow).toBeNull();
      expect(a.sides).toHaveLength(4);
      // The outline starts once, then follows the four sides and closes.
      const ops = path(a.path).ops;
      expect(ops[0]).toBe('moveTo');
      expect(ops.filter((o) => o === 'moveTo')).toHaveLength(1);
      expect(ops.at(-1)).toBe('closePath');
      // Each separate side starts with its own moveTo.
      for (const s of a.sides) expect(path(s).ops[0]).toBe('moveTo');
    }
  });

  it('border sides are straight lines, inner sides are tabbed curves', () => {
    const arts = buildPaths(3, geo());
    const [top, right, bottom, left] = arts[0].sides.map(path);
    expect(top.ops).toEqual(['moveTo', 'lineTo']);
    expect(left.ops).toEqual(['moveTo', 'lineTo']);
    expect(right.ops).toEqual(['moveTo', 'bezierCurveTo', 'bezierCurveTo', 'bezierCurveTo']);
    expect(bottom.ops).toEqual(['moveTo', 'bezierCurveTo', 'bezierCurveTo', 'bezierCurveTo']);
    // The corner piece covers its cell and its tabs may reach into the margin, but not beyond.
    const g = geo();
    const [x0, y0, x1, y1] = path(arts[0].path).bbox();
    expect(x0).toBeCloseTo(0);
    expect(y0).toBeCloseTo(0);
    expect(x1).toBeGreaterThanOrEqual(g.pw - g.m - 1e-9);
    expect(x1).toBeLessThanOrEqual(g.pw + g.m);
    expect(y1).toBeLessThanOrEqual(g.ph + g.m);
  });

  it('is deterministic for a seed', () => {
    const a = buildPaths(42, geo()).map((p) => path(p.path).pts);
    const b = buildPaths(42, geo()).map((p) => path(p.path).pts);
    const c = buildPaths(43, geo()).map((p) => path(p.path).pts);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
  });
});

describe('sizes', () => {
  it('tabMargin is a fraction of the bigger piece side', () => {
    expect(tabMargin(100, 80)).toBeCloseTo(100 * TAB_MARGIN);
    expect(tabMargin(50, 90)).toBeCloseTo(90 * TAB_MARGIN);
  });

  it('bitmapRes follows the image resolution within bounds', () => {
    expect(bitmapRes({ naturalWidth: 2000 }, 1000)).toBe(2);
    expect(bitmapRes({ naturalWidth: 100 }, 1000)).toBe(0.6);
    expect(bitmapRes({ naturalWidth: 10000 }, 1000)).toBe(2.6);
  });
});

describe('drawBitmap', () => {
  it('draws a bitmap at its world rect, from its own canvas or a given one', () => {
    const cv = document.createElement('canvas');
    const ctx = ctxOf(cv);
    const b: Bitmap = { cv: document.createElement('canvas'), x: 1, y: 2, w: 3, h: 4 };
    drawBitmap(ctx as unknown as CanvasRenderingContext2D, b);
    const other = document.createElement('canvas');
    drawBitmap(ctx as unknown as CanvasRenderingContext2D, b, other);
    expect(callsOf(ctx, 'drawImage')).toEqual([
      [b.cv, 1, 2, 3, 4],
      [other, 1, 2, 3, 4],
    ]);
  });
});

describe('renderPiece', () => {
  it('renders the clipped photo with a bevel, an outline and a half-resolution shadow', () => {
    const g = geo();
    const arts = buildPaths(1, g);
    const art = arts[4]; // c=1, r=1
    const img = photo(); // 1600×1200 over a 300×160 puzzle
    renderPiece(art, img, g, 2);
    const bmp = art.img!;
    // Snapped outwards to the pixel grid of res 2.
    expect(bmp.x).toBe(Math.floor((100 - g.m) * 2) / 2);
    expect(bmp.y).toBe(Math.floor((80 - g.m) * 2) / 2);
    expect(bmp.cv.width).toBe(Math.ceil((200 + g.m) * 2) - Math.floor((100 - g.m) * 2));
    expect(bmp.w).toBe(bmp.cv.width / 2);
    const ctx = ctxOf(bmp.cv);
    expect(callsOf(ctx, 'setTransform')[0]).toEqual([2, 0, 0, 2, -Math.floor((100 - g.m) * 2), -Math.floor((80 - g.m) * 2)]);
    expect(callsOf(ctx, 'clip')).toEqual([[art.path]]);
    // The photo is clamped to the picture: the piece's margin reaches past the bottom edge.
    const [src, sx, sy, sw, sh, dx, dy, dw, dh] = callsOf(ctx, 'drawImage')[0] as number[];
    expect(src).toBe(img);
    const kx = 1600 / 300;
    const ky = 1200 / 160;
    expect([sx, sy]).toEqual([(100 - g.m) * kx, (80 - g.m) * ky]);
    expect(sw).toBeCloseTo((100 + 2 * g.m) * kx);
    expect(sh).toBeCloseTo((160 - (80 - g.m)) * ky);
    expect([dx, dy, dw]).toEqual([100 - g.m, 80 - g.m, 100 + 2 * g.m]);
    expect(dh).toBeCloseTo(160 - (80 - g.m));
    // Bevel (light + dark) and the outline all stroke the piece outline.
    expect(callsOf(ctx, 'stroke')).toEqual([[art.path], [art.path], [art.path]]);
    expect(ctx.strokeStyle).toBe('rgba(0,0,0,0.35)');
    expect(ctx.lineWidth).toBe(0.5);

    const sh2 = art.shadow!;
    expect(sh2.w).toBe(sh2.cv.width / 1);
    const s = ctxOf(sh2.cv);
    expect(s.shadowOffsetX).toBe(sh2.cv.width + 50);
    expect(s.shadowColor).toBe('rgba(0,0,0,0.55)');
    expect(callsOf(s, 'fill')).toEqual([[art.path]]);
    expect(callsOf(s, 'translate')).toEqual([[-(sh2.cv.width + 50) / 1, 0]]);
  });

  it('draws no photo for a piece entirely outside the picture', () => {
    const g = geo();
    const arts = buildPaths(1, g);
    const stray: PieceArt = { ...arts[0], c: 9, r: 0 };
    renderPiece(stray, photo(), g, 1);
    expect(callsOf(ctxOf(stray.img!.cv), 'drawImage')).toEqual([]);
    expect(callsOf(ctxOf(stray.img!.cv), 'stroke')).toHaveLength(3);
  });

  it('never makes an empty canvas', () => {
    const g: Geometry = { rows: 1, cols: 1, pw: 0, ph: 0, m: 0 };
    const [art] = buildPaths(1, g);
    renderPiece(art, photo(), g, 1);
    expect(art.img!.cv.width).toBe(1);
    expect(art.img!.cv.height).toBe(1);
  });
});

/** Sources where each piece shows its own bitmap (key -1-i), as for loose single pieces. */
function ownSources(arts: PieceArt[]): GroupSources {
  return { key: (i) => -1 - i, art: (i) => arts[i] };
}

describe('renderGroup', () => {
  it('joining single pieces redraws them all from the photo with a bevel only along the outer border', () => {
    const g = geo(2, 2);
    const arts = buildPaths(5, g);
    const img = photo();
    for (const a of arts) renderPiece(a, img, g, 1);
    // Group of pieces 0 and 1 (top row); 2 and 3 are not in it.
    const inGroup = (n: number) => n === 0 || n === 1;
    const ga = renderGroup(arts, [0, 1], [0, 0, 1, 0], inGroup, ownSources(arts), img, g, 1, true);
    expect(ga.n).toBe(2);
    const ctx = ctxOf(ga.img.cv);
    // Nothing is copied from the old single bitmaps: they meet at a new seam.
    expect(callsOf(ctx, 'drawImage').filter((c) => c[0] !== img)).toEqual([]);
    expect(callsOf(ctx, 'drawImage').filter((c) => c[0] === img)).toHaveLength(1);
    const [shape] = callsOf(ctx, 'clip')[0] as [FakePath2D];
    expect(shape.ops.filter((o) => o === 'addPath')).toHaveLength(2);
    // Edge: piece 0 top/bottom/left + piece 1 top/right/bottom (the shared seam is left out).
    const edge = callsOf(ctx, 'stroke')[0][0] as FakePath2D;
    expect(edge.ops.filter((o) => o === 'addPath')).toHaveLength(6);
    // Shadow: both pieces' existing shadows are copied in.
    const s = ctxOf(ga.shadow!.cv);
    expect(callsOf(s, 'drawImage').map((c) => c[0])).toEqual([arts[0].shadow!.cv, arts[1].shadow!.cv]);
    expect(callsOf(s, 'fill')).toEqual([]);
  });

  it('copies an existing group bitmap and only redraws pieces along the new seam', () => {
    const g = geo(1, 3);
    const arts = buildPaths(5, g);
    const img = photo();
    renderPiece(arts[2], img, g, 1);
    // Pieces 0+1 are already one group (art key 7) with a bitmap but no shadow; piece 2 is single.
    const prev = renderGroup(arts, [0, 1], [0, 0, 1, 0], (n) => n < 2, ownSources(arts), img, g, 1, false);
    expect(prev.shadow).toBeNull();
    const src: GroupSources = {
      key: (i) => (i < 2 ? 7 : -1 - i),
      art: (i) => (i < 2 ? prev : arts[i]),
    };
    const ga = renderGroup(arts, [0, 1, 2], [0, 0, 2, 0], () => true, src, img, g, 1, true);
    expect(ga.n).toBe(3);
    const ctx = ctxOf(ga.img.cv);
    // The old group bitmap is copied once; piece 2's own bitmap is not (it gets redrawn).
    expect(callsOf(ctx, 'drawImage').filter((c) => c[0] !== img).map((c) => c[0])).toEqual([prev.img.cv]);
    // Redrawn: piece 1 (next to the new seam) and piece 2. Piece 0 is left as copied.
    const [shape] = callsOf(ctx, 'clip')[0] as [FakePath2D];
    expect(shape.ops.filter((o) => o === 'addPath')).toHaveLength(2);
    // Outer border of 1 and 2: top + bottom of piece 1, top/right/bottom of piece 2.
    const edge = callsOf(ctx, 'stroke')[0][0] as FakePath2D;
    expect(edge.ops.filter((o) => o === 'addPath')).toHaveLength(5);
    // Shadow: piece 2's shadow is copied; 0 and 1 have none so their shape is shadow-filled.
    const s = ctxOf(ga.shadow!.cv);
    expect(callsOf(s, 'drawImage').map((c) => c[0])).toEqual([arts[2].shadow!.cv]);
    const [missing] = callsOf(s, 'fill')[0] as [FakePath2D];
    expect(missing.ops.filter((o) => o === 'addPath')).toHaveLength(2);
  });

  it('a group whose pieces all share one up-to-date bitmap is copied without redrawing', () => {
    const g = geo(1, 2);
    const arts = buildPaths(5, g);
    const img = photo();
    const prev = renderGroup(arts, [0, 1], [0, 0, 1, 0], () => true, ownSources(arts), img, g, 1, true);
    const ga = renderGroup(arts, [0, 1], [0, 0, 1, 0], () => true, { key: () => 3, art: () => prev }, img, g, 1, true);
    const ctx = ctxOf(ga.img.cv);
    expect(callsOf(ctx, 'drawImage').map((c) => c[0])).toEqual([prev.img.cv]);
    expect(callsOf(ctx, 'clip')).toEqual([]);
    expect(callsOf(ctx, 'stroke')).toEqual([]);
    expect(callsOf(ctxOf(ga.shadow!.cv), 'drawImage').map((c) => c[0])).toEqual([prev.shadow!.cv]);
  });

  it('pieces without any bitmap are drawn from scratch; huge groups get a capped resolution', () => {
    const g = geo(2, 2, 3000, 3000);
    const arts = buildPaths(5, g);
    const img = photo();
    const ga = renderGroup(arts, [0, 1, 2, 3], [0, 0, 1, 1], () => true, { key: (i) => -1 - i, art: () => null }, img, g, 2.6, false);
    expect(ga.shadow).toBeNull();
    const span = 6000 + 2 * g.m;
    // 4000 px across at most.
    expect(ga.img.cv.width).toBeLessThanOrEqual(4001);
    expect(ga.img.cv.width / ga.img.w).toBeCloseTo(4000 / span);
    const ctx = ctxOf(ga.img.cv);
    expect(callsOf(ctx, 'drawImage').map((c) => c[0])).toEqual([img]);
    const [shape] = callsOf(ctx, 'clip')[0] as [FakePath2D];
    expect(shape.ops.filter((o) => o === 'addPath')).toHaveLength(4);
  });
});
