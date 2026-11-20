import { CANVAS_H, CANVAS_W, COLORS, ERASER, PAPER, SIZES, type Stroke } from '../../../../shared/games/draw.ts';

/** Paints one stroke as a smooth path (quadratic curves through the midpoints of its points). */
export function paintStroke(ctx: CanvasRenderingContext2D, st: Stroke) {
  const p = st.p;
  if (p.length < 2) return;
  const color = st.c === ERASER ? PAPER : (COLORS[st.c] ?? COLORS[0]);
  const width = SIZES[st.s] ?? SIZES[0];
  if (p.length === 2) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(p[0], p[1], width / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(p[0], p[1]);
  const n = p.length / 2;
  for (let i = 1; i < n - 1; i++) {
    const x = p[i * 2];
    const y = p[i * 2 + 1];
    ctx.quadraticCurveTo(x, y, (x + p[i * 2 + 2]) / 2, (y + p[i * 2 + 3]) / 2);
  }
  ctx.lineTo(p[(n - 1) * 2], p[(n - 1) * 2 + 1]);
  ctx.stroke();
}

/**
 * The drawing surface: an ordered stroke list rendered onto a canvas with a fixed logical size
 * (CANVAS_W × CANVAS_H) scaled to the element. Finished leading strokes are cached on an offscreen
 * canvas so each frame only repaints strokes still in progress.
 */
export class Sketch {
  strokes: Stroke[] = [];
  private ctx: CanvasRenderingContext2D;
  private base = document.createElement('canvas');
  private bctx: CanvasRenderingContext2D;
  /** Number of leading strokes already painted on `base`. */
  private baseCount = 0;
  private baseValid = false;
  private raf = 0;
  private ro: ResizeObserver;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    this.bctx = this.base.getContext('2d')!;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.resize();
  }

  destroy() {
    this.ro.disconnect();
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  get totalPoints(): number {
    let n = 0;
    for (const s of this.strokes) n += s.p.length / 2;
    return n;
  }

  maxId(): number {
    return this.strokes.reduce((m, s) => Math.max(m, s.id), 0);
  }

  /** Client (CSS px) position → logical canvas coordinates, clamped. */
  toLogical(clientX: number, clientY: number): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    const x = ((clientX - r.left) / Math.max(1, r.width)) * CANVAS_W;
    const y = ((clientY - r.top) / Math.max(1, r.height)) * CANVAS_H;
    return [Math.round(Math.min(CANVAS_W, Math.max(0, x))), Math.round(Math.min(CANVAS_H, Math.max(0, y)))];
  }

  // ---------- mutations ----------

  setAll(strokes: Stroke[]) {
    this.strokes = strokes.map((s) => ({ ...s, p: [...s.p] }));
    this.invalidate();
  }
  add(st: Stroke) {
    this.strokes.push(st);
    this.request();
  }
  /** Remote points for an unfinished stroke, starting at point index `from`. */
  points(id: number, from: number, p: number[]): boolean {
    const st = this.strokes.find((s) => s.id === id);
    if (!st) return false;
    if (st.done) return true;
    st.p.length = Math.min(st.p.length, from * 2);
    st.p.push(...p);
    this.request();
    return true;
  }
  end(id: number, p: number[]): boolean {
    const i = this.strokes.findIndex((s) => s.id === id);
    if (i === -1) return false;
    const st = this.strokes[i];
    st.p = [...p];
    st.done = true;
    if (i < this.baseCount) this.invalidate();
    else this.request();
    return true;
  }
  undo() {
    const i = this.strokes.length - 1;
    if (i < 0) return;
    this.strokes.pop();
    if (i < this.baseCount) this.invalidate();
    else this.request();
  }
  clear() {
    this.strokes = [];
    this.invalidate();
  }

  // ---------- rendering ----------

  private resize() {
    const r = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(r.width * dpr));
    const h = Math.max(1, Math.round(r.height * dpr));
    if (w === this.canvas.width && h === this.canvas.height && this.baseValid) return;
    this.canvas.width = this.base.width = w;
    this.canvas.height = this.base.height = h;
    this.baseValid = false;
    this.render();
  }

  invalidate() {
    this.baseValid = false;
    this.request();
  }

  request() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.render();
    });
  }

  private render() {
    const { ctx, bctx, canvas } = this;
    const sx = canvas.width / CANVAS_W;
    const sy = canvas.height / CANVAS_H;
    if (!this.baseValid) {
      bctx.setTransform(1, 0, 0, 1, 0, 0);
      bctx.fillStyle = PAPER;
      bctx.fillRect(0, 0, this.base.width, this.base.height);
      this.baseCount = 0;
      this.baseValid = true;
    }
    bctx.setTransform(sx, 0, 0, sy, 0, 0);
    while (this.baseCount < this.strokes.length && this.strokes[this.baseCount].done) {
      paintStroke(bctx, this.strokes[this.baseCount++]);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.base, 0, 0);
    ctx.setTransform(sx, 0, 0, sy, 0, 0);
    for (let i = this.baseCount; i < this.strokes.length; i++) paintStroke(ctx, this.strokes[i]);
  }
}
