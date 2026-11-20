import { TAB_MARGIN, edgeShapes, pieceSides } from '../../../../shared/games/jigsaw.ts';

/** Per-piece outline + pre-rendered bitmaps. Paths are in puzzle (= group-local) coordinates. */
export interface PieceArt {
  c: number;
  r: number;
  path: Path2D;
  /** Top, right, bottom, left sides separately (for outlining only a group's outer border). */
  sides: Path2D[];
  img: HTMLCanvasElement | null;
  shadow: HTMLCanvasElement | null;
}

export interface Geometry {
  rows: number;
  cols: number;
  pw: number;
  ph: number;
  /** Extra space around each cell that tabs can reach into. */
  m: number;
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

/** Render piece i's image bitmap (clipped photo + bevel) and its soft shadow. */
export function renderPiece(art: PieceArt, img: HTMLImageElement, g: Geometry, res: number) {
  const { pw, ph, m } = g;
  const W = g.cols * pw;
  const H = g.rows * ph;
  const x0 = art.c * pw - m;
  const y0 = art.r * ph - m;
  const bw = Math.ceil((pw + 2 * m) * res);
  const bh = Math.ceil((ph + 2 * m) * res);

  const cv = document.createElement('canvas');
  cv.width = bw;
  cv.height = bh;
  const ctx = cv.getContext('2d')!;
  ctx.setTransform(res, 0, 0, res, -x0 * res, -y0 * res);
  ctx.save();
  ctx.clip(art.path);
  // Source rect of the photo covering this piece's (clamped) bounds.
  const kx = img.naturalWidth / W;
  const ky = img.naturalHeight / H;
  const ax = Math.max(0, x0);
  const ay = Math.max(0, y0);
  const bx = Math.min(W, x0 + pw + 2 * m);
  const by = Math.min(H, y0 + ph + 2 * m);
  ctx.drawImage(img, ax * kx, ay * ky, (bx - ax) * kx, (by - ay) * ky, ax, ay, bx - ax, by - ay);
  // Bevel: light inner edge top-left, dark inner edge bottom-right.
  const px = 1 / res;
  const bevel = Math.max(1.2, Math.min(pw, ph) * res * 0.025) * px;
  ctx.lineJoin = 'round';
  ctx.lineWidth = bevel * 2;
  ctx.translate(bevel * 0.7, bevel * 0.7);
  ctx.strokeStyle = 'rgba(255,255,255,0.38)';
  ctx.stroke(art.path);
  ctx.translate(-bevel * 1.4, -bevel * 1.4);
  ctx.strokeStyle = 'rgba(0,0,0,0.32)';
  ctx.stroke(art.path);
  ctx.restore();
  ctx.lineWidth = px;
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.stroke(art.path);
  art.img = cv;

  // Shadow at half resolution, drawn via shadowOffset so only the blurred shadow lands on the canvas.
  const sres = res * 0.5;
  const sc = document.createElement('canvas');
  sc.width = Math.ceil((pw + 2 * m) * sres);
  sc.height = Math.ceil((ph + 2 * m) * sres);
  const s = sc.getContext('2d')!;
  const OFF = sc.width + 50;
  s.shadowColor = 'rgba(0,0,0,0.55)';
  s.shadowBlur = Math.max(2, Math.min(pw, ph) * sres * 0.08);
  s.shadowOffsetX = OFF;
  s.setTransform(sres, 0, 0, sres, -x0 * sres - OFF, -y0 * sres);
  s.fillStyle = '#000';
  s.fill(art.path);
  art.shadow = sc;
}
