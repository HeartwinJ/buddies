import { TAB_MARGIN, edgeShapes, pieceSides } from '../../../../shared/games/jigsaw.ts';

/** Per-piece outline + pre-rendered bitmaps. Paths are in puzzle (= group-local) coordinates. */
export interface PieceArt {
  c: number;
  r: number;
  path: Path2D;
  /** Top, right, bottom, left sides separately (for outlining only a group's outer border). */
  sides: Path2D[];
  img: Bitmap | null;
  shadow: Bitmap | null;
}

/**
 * A canvas covering world rect (x,y,w,h) of puzzle space. Bitmaps of the same resolution are aligned
 * to one global pixel grid, so copying one into another is an exact pixel copy (no drift, no blur).
 */
export interface Bitmap {
  cv: HTMLCanvasElement;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Geometry {
  rows: number;
  cols: number;
  pw: number;
  ph: number;
  /** Extra space around each cell that tabs can reach into. */
  m: number;
}

/**
 * A joined group rendered as one seamless bitmap (photo clipped to the union of its pieces, bevel only
 * along the group's outer border) plus its soft shadow. (x0,y0,w,h) is the covered rect in puzzle units.
 */
export interface GroupArt {
  img: Bitmap;
  shadow: Bitmap | null;
  /** Number of pieces it shows. */
  n: number;
  /** Half-resolution copy for zoomed-out drawing (made on demand). */
  half?: HTMLCanvasElement;
}

function sidePath(p: number[], into: Path2D, move: boolean) {
  if (move) into.moveTo(p[0], p[1]);
  if (p.length === 4) into.lineTo(p[2], p[3]);
  else for (let i = 2; i < p.length; i += 6) into.bezierCurveTo(p[i], p[i + 1], p[i + 2], p[i + 3], p[i + 4], p[i + 5]);
}

export function buildPaths(seed: number, g: Geometry): PieceArt[] {
  const shapes = edgeShapes(seed, g.rows, g.cols);
  const out: PieceArt[] = [];
  for (let r = 0; r < g.rows; r++) {
    for (let c = 0; c < g.cols; c++) {
      const sides = pieceSides(shapes, g.rows, g.cols, g.pw, g.ph, c, r);
      const path = new Path2D();
      sides.forEach((s, k) => sidePath(s, path, k === 0));
      path.closePath();
      out.push({
        c,
        r,
        path,
        sides: sides.map((s) => {
          const p = new Path2D();
          sidePath(s, p, true);
          return p;
        }),
        img: null,
        shadow: null,
      });
    }
  }
  return out;
}

export function tabMargin(pw: number, ph: number) {
  return Math.max(pw, ph) * TAB_MARGIN;
}

/**
 * Bitmap resolution (pixels per world unit). Follows the image's own resolution, bounded so the
 * total bitmap memory stays reasonable on phones.
 */
export function bitmapRes(img: { naturalWidth: number }, puzzleW: number) {
  const native = img.naturalWidth / puzzleW;
  return Math.max(0.6, Math.min(native, 2.6));
}

/** A canvas for world rect (x0,y0)–(x1,y1), snapped outwards to the global pixel grid of `res`. */
function bitmap(x0: number, y0: number, x1: number, y1: number, res: number): [Bitmap, CanvasRenderingContext2D] {
  const px0 = Math.floor(x0 * res);
  const py0 = Math.floor(y0 * res);
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.ceil(x1 * res) - px0);
  cv.height = Math.max(1, Math.ceil(y1 * res) - py0);
  const ctx = cv.getContext('2d')!;
  ctx.setTransform(res, 0, 0, res, -px0, -py0);
  return [{ cv, x: px0 / res, y: py0 / res, w: cv.width / res, h: cv.height / res }, ctx];
}

/** Draw bitmap b at its place (in a context whose transform maps world units). */
export function drawBitmap(ctx: CanvasRenderingContext2D, b: Bitmap, cv: CanvasImageSource = b.cv) {
  ctx.drawImage(cv, b.x, b.y, b.w, b.h);
}

/** Draw the part of the photo covering puzzle rect (x0,y0,w,h) (clamped to the picture). */
function drawPhoto(ctx: CanvasRenderingContext2D, img: HTMLImageElement, g: Geometry, x0: number, y0: number, w: number, h: number) {
  const W = g.cols * g.pw;
  const H = g.rows * g.ph;
  const kx = img.naturalWidth / W;
  const ky = img.naturalHeight / H;
  const ax = Math.max(0, x0);
  const ay = Math.max(0, y0);
  const bx = Math.min(W, x0 + w);
  const by = Math.min(H, y0 + h);
  if (bx <= ax || by <= ay) return;
  ctx.drawImage(img, ax * kx, ay * ky, (bx - ax) * kx, (by - ay) * ky, ax, ay, bx - ax, by - ay);
}

/** Bevel (light inner edge top-left, dark bottom-right) along `edge`; call while clipped to the shape. */
function bevel(ctx: CanvasRenderingContext2D, edge: Path2D, g: Geometry, res: number) {
  const px = 1 / res;
  const b = Math.max(1.2, Math.min(g.pw, g.ph) * res * 0.025) * px;
  ctx.lineJoin = 'round';
  ctx.lineWidth = b * 2;
  ctx.translate(b * 0.7, b * 0.7);
  ctx.strokeStyle = 'rgba(255,255,255,0.38)';
  ctx.stroke(edge);
  ctx.translate(-b * 1.4, -b * 1.4);
  ctx.strokeStyle = 'rgba(0,0,0,0.32)';
  ctx.stroke(edge);
  ctx.translate(b * 0.7, b * 0.7);
}

function outlineStroke(ctx: CanvasRenderingContext2D, edge: Path2D, res: number) {
  ctx.lineWidth = 1 / res;
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.stroke(edge);
}

/** Fill `shape` into shadow canvas ctx (already transformed) so only its blurred shadow lands. */
function shadowFill(s: CanvasRenderingContext2D, shape: Path2D, g: Geometry, sres: number, off: number) {
  s.save();
  s.shadowColor = 'rgba(0,0,0,0.55)';
  s.shadowBlur = Math.max(2, Math.min(g.pw, g.ph) * sres * 0.08);
  s.shadowOffsetX = off;
  s.translate(-off / sres, 0);
  s.fillStyle = '#000';
  s.fill(shape);
  s.restore();
}

/** Render piece i's image bitmap (clipped photo + bevel) and its soft shadow. */
export function renderPiece(art: PieceArt, img: HTMLImageElement, g: Geometry, res: number) {
  const { pw, ph, m } = g;
  const x0 = art.c * pw - m;
  const y0 = art.r * ph - m;
  const [bmp, ctx] = bitmap(x0, y0, x0 + pw + 2 * m, y0 + ph + 2 * m, res);
  ctx.save();
  ctx.clip(art.path);
  drawPhoto(ctx, img, g, x0, y0, pw + 2 * m, ph + 2 * m);
  bevel(ctx, art.path, g, res);
  ctx.restore();
  outlineStroke(ctx, art.path, res);
  art.img = bmp;

  // Shadow at half resolution, drawn via shadowOffset so only the blurred shadow lands on the canvas.
  const sres = res * 0.5;
  const [sb, s] = bitmap(x0, y0, x0 + pw + 2 * m, y0 + ph + 2 * m, sres);
  shadowFill(s, art.path, g, sres, sb.cv.width + 50);
  art.shadow = sb;
}

/** Where a group's pieces currently get their pixels from: a previous group bitmap, or their own piece bitmap. */
export interface GroupSources {
  /** Source key per piece (same key = same existing bitmap, seamless between them). */
  key: (i: number) => number;
  /** Existing bitmaps for that key, if any. */
  art: (i: number) => { img: Bitmap | null; shadow: Bitmap | null } | null;
}

/**
 * Build a seamless bitmap for the group made of `pieces` (cell bounds `b`). Existing bitmaps (of the
 * groups / single pieces that were just joined) are copied in, then only the pieces along the new
 * seams are redrawn from the photo and re-bevelled along the outer border, so a join stays cheap even
 * for very large groups.
 */
export function renderGroup(
  arts: PieceArt[],
  pieces: number[],
  b: readonly number[],
  inGroup: (i: number) => boolean,
  src: GroupSources,
  img: HTMLImageElement,
  g: Geometry,
  res0: number,
  withShadow: boolean,
): GroupArt {
  const { pw, ph, m, cols, rows } = g;
  const x0 = b[0] * pw - m;
  const y0 = b[1] * ph - m;
  const x1 = (b[2] + 1) * pw + m;
  const y1 = (b[3] + 1) * ph + m;
  // Keep bitmaps within what every browser can allocate.
  const res = Math.min(res0, 4000 / Math.max(x1 - x0, y1 - y0));
  const [bmp, ctx] = bitmap(x0, y0, x1, y1, res);

  const nbOf = (i: number) => {
    const c = i % cols;
    const r = (i - c) / cols;
    return [r > 0 ? i - cols : -1, c < cols - 1 ? i + 1 : -1, r < rows - 1 ? i + cols : -1, c > 0 ? i - 1 : -1];
  };

  // Pieces next to a different source (a new seam), or without any bitmap yet, are redrawn.
  const dirty: number[] = [];
  const copied = new Set<number>();
  for (const i of pieces) {
    const k = src.key(i);
    const a = src.art(i);
    let d = !a?.img;
    if (!d) for (const n of nbOf(i)) if (n >= 0 && inGroup(n) && src.key(n) !== k) d = true;
    if (d) dirty.push(i);
    if (a?.img && !copied.has(k) && !(d && k < 0)) {
      copied.add(k);
      drawBitmap(ctx, a.img);
    }
  }
  if (dirty.length) {
    const shape = new Path2D();
    const edge = new Path2D();
    let lx = Infinity;
    let ly = Infinity;
    let hx = -Infinity;
    let hy = -Infinity;
    for (const i of dirty) {
      const a = arts[i];
      shape.addPath(a.path);
      nbOf(i).forEach((n, s) => {
        if (n < 0 || !inGroup(n)) edge.addPath(a.sides[s]);
      });
      lx = Math.min(lx, a.c * pw - m);
      ly = Math.min(ly, a.r * ph - m);
      hx = Math.max(hx, (a.c + 1) * pw + m);
      hy = Math.max(hy, (a.r + 1) * ph + m);
    }
    ctx.save();
    ctx.clip(shape);
    drawPhoto(ctx, img, g, lx, ly, hx - lx, hy - ly);
    bevel(ctx, edge, g, res);
    ctx.restore();
    outlineStroke(ctx, edge, res);
  }

  let shadow: Bitmap | null = null;
  if (withShadow) {
    const sres = res * 0.5;
    const [sb, s] = bitmap(x0, y0, x1, y1, sres);
    shadow = sb;
    const done = new Set<number>();
    const missing = new Path2D();
    let anyMissing = false;
    for (const i of pieces) {
      const k = src.key(i);
      const a = src.art(i);
      if (a?.shadow) {
        if (!done.has(k)) {
          done.add(k);
          drawBitmap(s, a.shadow);
        }
      } else {
        missing.addPath(arts[i].path);
        anyMissing = true;
      }
    }
    if (anyMissing) shadowFill(s, missing, g, sres, sb.cv.width + 50);
  }
  return { img: bmp, shadow, n: pieces.length };
}
