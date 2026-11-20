import { clampGroupOrigin, rotVec, type JigsawAction, type JigsawEvent, type JigsawView } from '../../../../shared/games/jigsaw.ts';
import type { Ack } from '../../../../shared/protocol.ts';
import { buildPaths, bitmapRes, renderPiece, tabMargin, type Geometry, type PieceArt } from './pieces.ts';

/** Client-side jigsaw: canvas rendering, camera, input, and syncing with the authoritative server. */

interface Group {
  id: number;
  /** Display position (interpolated) and server target. */
  x: number;
  y: number;
  tx: number;
  ty: number;
  rot: number;
  placed: boolean;
  holder: string;
  pieces: number[];
  /** Cell bounds [minC, minR, maxC, maxR]. */
  b: [number, number, number, number];
  outline?: Path2D;
}

interface Cursor {
  x: number;
  y: number;
  tx: number;
  ty: number;
  at: number;
}

export interface Player {
  id: string;
  name: string;
  color: string;
  connected: boolean;
}

export interface EngineHooks {
  act: (a: JigsawAction) => Promise<Ack>;
  actVolatile: (a: JigsawAction) => void;
  toast: (msg: string) => void;
  /** Loading progress 0..1 (piece bitmaps). */
  onLoad?: (p: number) => void;
}

const MOVE_MS = 50; // ~20 Hz drag updates
const CURSOR_MS = 80; // ~12 Hz cursor updates
const CURSOR_STALE_MS = 5000;
const DOUBLE_TAP_MS = 320;

const ROT_ANGLE = [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2];

export class JigsawEngine {
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private w = 1;
  private h = 1;
  private cam = { x: 0, y: 0, z: 1 };
  private view: JigsawView | null = null;
  private key = '';
  private geo: Geometry = { rows: 1, cols: 1, pw: 1, ph: 1, m: 0 };
  private arts: PieceArt[] = [];
  private img: HTMLImageElement | null = null;
  private imgReady = false;
  private built = 0;
  private groups = new Map<number, Group>();
  private pg: number[] = [];
  private order: number[] = [];
  private players = new Map<string, Player>();
  private cursors = new Map<string, Cursor>();
  private flashes = new Map<number, number>();
  private me = '';
  private seated = false;
  private done = false;

  private drag: { gid: number; pid: number; ox: number; oy: number; lastSent: number; timer?: number; rejected?: boolean } | null = null;
  private pointers = new Map<number, { x: number; y: number; type: string }>();
  private pan: { pid: number; sx: number; sy: number; cx: number; cy: number } | null = null;
  private pinch: { d: number; z: number; wx: number; wy: number } | null = null;
  private lastTap = { t: 0, gid: -1 };
  private downAt = { t: 0, x: 0, y: 0 };
  private hover: { x: number; y: number } | null = null;
  private lastCursorSent = 0;
  private cursorTimer?: number;

  private ghost = false;
  setGhost(on: boolean) {
    this.ghost = on;
    this.dirty = true;
  }
  private dirty = true;
  private raf = 0;
  private lastFrame = 0;
  private fitted = false;
  private disposed = false;
  private ro: ResizeObserver;
  private hitCtx = document.createElement('canvas').getContext('2d')!;
  private colors = { bg: '#1b1828', table: '#2a2540', frame: '#221e36', frameLine: 'rgba(255,255,255,0.35)' };

  constructor(
    private canvas: HTMLCanvasElement,
    private hooks: EngineHooks,
  ) {
    this.ctx = canvas.getContext('2d')!;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.resize();
    this.readColors();
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointermove', this.onMove);
    canvas.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('pointercancel', this.onUp);
    canvas.addEventListener('pointerleave', this.onLeave);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('contextmenu', this.onContext);
    window.addEventListener('keydown', this.onKey);
    this.raf = requestAnimationFrame(this.frame);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    window.removeEventListener('keydown', this.onKey);
    clearTimeout(this.cursorTimer);
    if (this.drag?.timer) clearTimeout(this.drag.timer);
  }

  private readColors() {
    const dark = matchMedia('(prefers-color-scheme: dark)').matches;
    this.colors = dark
      ? { bg: '#14121f', table: '#24203a', frame: '#1a1729', frameLine: 'rgba(255,255,255,0.28)' }
      : { bg: '#e6e2f1', table: '#d4cee6', frame: '#c4bcdb', frameLine: 'rgba(40,20,90,0.35)' };
  }

  private resize() {
    const r = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.w = Math.max(1, r.width);
    this.h = Math.max(1, r.height);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    if (!this.fitted && this.view) this.fit();
    this.dirty = true;
  }

  // ---------- state from server ----------

  setPlayers(players: Player[], me: string, seated: boolean) {
    this.players = new Map(players.map((p) => [p.id, p]));
    this.me = me;
    this.seated = seated;
    this.dirty = true;
  }

  setView(v: JigsawView) {
    const key = `${v.seed}:${v.rows}:${v.cols}:${v.img.url}`;
    if (key !== this.key) this.reset(v, key);
    this.view = v;
    if (v.done && !this.done && this.fitted) this.fit('frame');
    this.done = v.done;
    this.pg = v.pg;
    const members = new Map<number, number[]>();
    v.pg.forEach((gid, i) => {
      const list = members.get(gid);
      if (list) list.push(i);
      else members.set(gid, [i]);
    });
    const next = new Map<number, Group>();
    for (const [id, x, y, rot, placed, holder] of v.groups) {
      const prev = this.groups.get(id);
      const pieces = members.get(id) ?? [];
      const b: Group['b'] = [Infinity, Infinity, -Infinity, -Infinity];
      for (const i of pieces) {
        const c = i % v.cols;
        const r = Math.floor(i / v.cols);
        b[0] = Math.min(b[0], c);
        b[1] = Math.min(b[1], r);
        b[2] = Math.max(b[2], c);
        b[3] = Math.max(b[3], r);
      }
      const g: Group = { id, x, y, tx: x, ty: y, rot, placed: !!placed, holder, pieces, b };
      const mine = this.drag?.gid === id && !this.drag.rejected;
      if (mine && prev) {
        // We are the authority for the group we are dragging.
        g.x = g.tx = prev.x;
        g.y = g.ty = prev.y;
        g.rot = prev.rot;
        g.holder = this.me;
      } else if (prev && prev.rot === rot && prev.pieces.length === pieces.length) {
        g.x = prev.x;
        g.y = prev.y;
      }
      next.set(id, g);
    }
    if (this.drag && !next.has(this.drag.gid)) this.drag = null;
    this.groups = next;
    // z-order: keep previous order, append new ids, placed groups at the bottom.
    const seen = new Set<number>();
    const order: number[] = [];
    for (const id of this.order) if (next.has(id) && !seen.has(id)) (seen.add(id), order.push(id));
    for (const id of next.keys()) if (!seen.has(id)) order.push(id);
    this.order = [...order.filter((id) => next.get(id)!.placed), ...order.filter((id) => !next.get(id)!.placed)];
    this.dirty = true;
  }

  onEvent(e: JigsawEvent) {
    if (!e || typeof e !== 'object') return;
    if (e.t === 'c') {
      const c = this.cursors.get(e.p);
      if (c) Object.assign(c, { tx: e.x, ty: e.y, at: performance.now() });
      else this.cursors.set(e.p, { x: e.x, y: e.y, tx: e.x, ty: e.y, at: performance.now() });
      this.dirty = true;
      return;
    }
    if (e.t === 'snap') {
      this.flashes.set(e.g, performance.now());
      this.dirty = true;
      return;
    }
    const g = this.groups.get(e.g);
    if (!g) return;
    if (e.t === 'g') {
      g.holder = e.p;
      this.toTop(g.id);
    } else if (e.t === 'm') {
      if (this.drag?.gid === g.id && !this.drag.rejected) return;
      g.tx = e.x;
      g.ty = e.y;
    }
    this.dirty = true;
  }

  private reset(v: JigsawView, key: string) {
    this.key = key;
    this.groups.clear();
    this.order = [];
    this.drag = null;
    this.geo = { rows: v.rows, cols: v.cols, pw: v.pw, ph: v.ph, m: tabMargin(v.pw, v.ph) };
    this.arts = buildPaths(v.seed, this.geo);
    this.built = 0;
    this.imgReady = false;
    this.fitted = false;
    this.view = v;
    this.fit();
    const img = new Image();
    this.img = img;
    this.hooks.onLoad?.(0);
    img.onload = () => {
      if (this.img !== img) return;
      this.imgReady = true;
      this.dirty = true;
    };
    img.onerror = () => {
      if (this.img !== img) return;
      this.hooks.toast('Could not load the puzzle image');
    };
    img.src = v.img.url;
  }

  /** Build piece bitmaps progressively within a per-frame time budget. */
  private buildSome() {
    if (!this.imgReady || !this.img || this.built >= this.arts.length) return;
    const res = bitmapRes(this.img, this.geo.cols * this.geo.pw);
    const start = performance.now();
    while (this.built < this.arts.length && performance.now() - start < 12) {
      renderPiece(this.arts[this.built++], this.img, this.geo, res);
    }
    this.hooks.onLoad?.(this.built / this.arts.length);
    this.dirty = true;
  }

  // ---------- camera ----------

  /** Fit the whole table (or just the frame) on screen, leaving room for the HUD overlays. */
  fit(what: 'table' | 'frame' = 'table') {
    const v = this.view;
    if (!v) return;
    const R = what === 'table' ? v.table : { x: 0, y: 0, w: v.cols * v.pw, h: v.rows * v.ph };
    const phone = this.w <= 640;
    const [top, bottom, side] = phone ? [46, 62, 8] : [58, 12, 12];
    const z = Math.min((this.w - side * 2) / R.w, (this.h - top - bottom) / R.h);
    this.cam.z = z;
    this.cam.x = R.x + R.w / 2 - this.w / 2 / z;
    this.cam.y = R.y + R.h / 2 - (top + (this.h - top - bottom) / 2) / z;
    this.fitted = this.w > 1;
    this.dirty = true;
  }

  zoomBy(f: number, sx = this.w / 2, sy = this.h / 2) {
    const v = this.view;
    if (!v) return;
    const fitZ = Math.min(this.w / v.table.w, this.h / v.table.h);
    const maxZ = Math.max(fitZ * 2, 700 / Math.max(v.pw, v.ph));
    const z = Math.min(maxZ, Math.max(fitZ * 0.5, this.cam.z * f));
    const [wx, wy] = this.toWorld(sx, sy);
    this.cam.z = z;
    this.cam.x = wx - sx / z;
    this.cam.y = wy - sy / z;
    this.dirty = true;
  }

  private toWorld(sx: number, sy: number): [number, number] {
    return [this.cam.x + sx / this.cam.z, this.cam.y + sy / this.cam.z];
  }

  private local(e: PointerEvent | WheelEvent | MouseEvent): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  // ---------- hit testing ----------

  private hit(wx: number, wy: number): Group | null {
    const { pw, ph, m, cols, rows } = this.geo;
    for (let k = this.order.length - 1; k >= 0; k--) {
      const g = this.groups.get(this.order[k]);
      if (!g) continue;
      const [lx, ly] = rotVec(wx - g.x, wy - g.y, -g.rot);
      if (lx < g.b[0] * pw - m || ly < g.b[1] * ph - m || lx > (g.b[2] + 1) * pw + m || ly > (g.b[3] + 1) * ph + m) continue;
      const c0 = Math.floor(lx / pw);
      const r0 = Math.floor(ly / ph);
      for (let r = r0 - 1; r <= r0 + 1; r++) {
        for (let c = c0 - 1; c <= c0 + 1; c++) {
          if (r < 0 || c < 0 || r >= rows || c >= cols) continue;
          const i = r * cols + c;
          if (this.pg[i] !== g.id) continue;
          if (this.hitCtx.isPointInPath(this.arts[i].path, lx, ly)) return g;
        }
      }
    }
    return null;
  }

  private canTake(g: Group | null): g is Group {
    return !!g && this.seated && !this.done && !g.placed && (!g.holder || g.holder === this.me);
  }

  private toTop(id: number) {
    const i = this.order.indexOf(id);
    if (i >= 0) this.order.splice(i, 1);
    this.order.push(id);
  }

  // ---------- input ----------

  private onDown = (e: PointerEvent) => {
    const [sx, sy] = this.local(e);
    this.pointers.set(e.pointerId, { x: sx, y: sy, type: e.pointerType });
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic or already-released pointer */
    }
    this.downAt = { t: performance.now(), x: sx, y: sy };

    if (this.pointers.size === 2) {
      // Second finger: end any drag, start pinch.
      if (this.drag) this.endDrag();
      this.pan = null;
      this.startPinch();
      return;
    }
    if (this.pointers.size > 2) return;

    const [wx, wy] = this.toWorld(sx, sy);
    if (e.button === 2) return; // handled by contextmenu (rotate)
    const g = e.button === 0 ? this.hit(wx, wy) : null;
    if (this.canTake(g)) {
      if (e.pointerType === 'touch' && this.view?.rotation) {
        const now = performance.now();
        if (this.lastTap.gid === g.id && now - this.lastTap.t < DOUBLE_TAP_MS) {
          this.lastTap = { t: 0, gid: -1 };
          this.rotate(g, wx, wy);
          return;
        }
      }
      this.startDrag(g, e.pointerId, wx, wy);
    } else {
      this.pan = { pid: e.pointerId, sx, sy, cx: this.cam.x, cy: this.cam.y };
      this.canvas.style.cursor = 'grabbing';
    }
  };

  private onMove = (e: PointerEvent) => {
    const [sx, sy] = this.local(e);
    const p = this.pointers.get(e.pointerId);
    if (p) {
      p.x = sx;
      p.y = sy;
    }
    const [wx, wy] = this.toWorld(sx, sy);
    this.hover = { x: wx, y: wy };
    this.sendCursor(wx, wy);

    if (this.pinch && this.pointers.size >= 2) return this.updatePinch();
    if (this.drag && this.drag.pid === e.pointerId) {
      const g = this.groups.get(this.drag.gid);
      if (!g) return;
      g.x = g.tx = wx + this.drag.ox;
      g.y = g.ty = wy + this.drag.oy;
      this.clampLocal(g);
      this.dirty = true;
      this.scheduleMove();
      return;
    }
    if (this.pan && this.pan.pid === e.pointerId) {
      this.cam.x = this.pan.cx - (sx - this.pan.sx) / this.cam.z;
      this.cam.y = this.pan.cy - (sy - this.pan.sy) / this.cam.z;
      this.dirty = true;
      return;
    }
    if (e.pointerType === 'mouse') {
      const g = this.hit(wx, wy);
      const busy = !!g && !!g.holder && g.holder !== this.me;
      this.canvas.style.cursor = this.canTake(g) ? 'grab' : busy ? 'not-allowed' : 'default';
    }
  };

  private onUp = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId);
    if (this.pinch) {
      if (this.pointers.size < 2) {
        this.pinch = null;
        // Remaining finger continues as a pan.
        const [id, p] = [...this.pointers.entries()][0] ?? [];
        if (id !== undefined && p) this.pan = { pid: id, sx: p.x, sy: p.y, cx: this.cam.x, cy: this.cam.y };
      }
      return;
    }
    if (this.drag && this.drag.pid === e.pointerId) {
      const [sx, sy] = this.local(e);
      const tap = performance.now() - this.downAt.t < 300 && Math.hypot(sx - this.downAt.x, sy - this.downAt.y) < 10;
      if (tap && e.pointerType === 'touch') this.lastTap = { t: performance.now(), gid: this.drag.gid };
      this.endDrag();
    }
    if (this.pan && this.pan.pid === e.pointerId) {
      this.pan = null;
      this.canvas.style.cursor = 'default';
    }
  };

  private onLeave = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' && !this.drag) this.hover = null;
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const [sx, sy] = this.local(e);
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    const k = e.ctrlKey ? 0.01 : 0.0015;
    this.zoomBy(Math.exp(-e.deltaY * unit * k), sx, sy);
  };

  private onContext = (e: MouseEvent) => {
    e.preventDefault();
    if (!this.view?.rotation) return;
    const [sx, sy] = this.local(e);
    const [wx, wy] = this.toWorld(sx, sy);
    if (this.drag) {
      const g = this.groups.get(this.drag.gid);
      if (g) this.rotate(g, wx, wy);
      return;
    }
    const g = this.hit(wx, wy);
    if (this.canTake(g)) this.rotate(g, wx, wy);
  };

  private onKey = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if ((e.key === 'r' || e.key === 'R') && this.view?.rotation && this.hover) {
      const g = this.drag ? this.groups.get(this.drag.gid) : this.hit(this.hover.x, this.hover.y);
      if (g && (this.drag || this.canTake(g))) this.rotate(g, this.hover.x, this.hover.y, e.shiftKey ? 3 : 1);
    } else if (e.key === '+' || e.key === '=') this.zoomBy(1.25);
    else if (e.key === '-' || e.key === '_') this.zoomBy(0.8);
    else if (e.key === '0') this.fit();
  };

  private startPinch() {
    const [a, b] = [...this.pointers.values()];
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const [wx, wy] = this.toWorld(mx, my);
    this.pinch = { d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), z: this.cam.z, wx, wy };
  }

  private updatePinch() {
    const v = this.view;
    if (!this.pinch || !v) return;
    const [a, b] = [...this.pointers.values()];
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const d = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
    const fitZ = Math.min(this.w / v.table.w, this.h / v.table.h);
    const maxZ = Math.max(fitZ * 2, 700 / Math.max(v.pw, v.ph));
    const z = Math.min(maxZ, Math.max(fitZ * 0.5, (this.pinch.z * d) / this.pinch.d));
    this.cam.z = z;
    this.cam.x = this.pinch.wx - mx / z;
    this.cam.y = this.pinch.wy - my / z;
    this.dirty = true;
  }

  // ---------- drag / rotate ----------

  private startDrag(g: Group, pid: number, wx: number, wy: number) {
    this.drag = { gid: g.id, pid, ox: g.x - wx, oy: g.y - wy, lastSent: 0 };
    g.holder = this.me;
    g.tx = g.x;
    g.ty = g.y;
    this.toTop(g.id);
    this.canvas.style.cursor = 'grabbing';
    this.dirty = true;
    const drag = this.drag;
    this.hooks.act({ t: 'grab', g: g.id }).then((r) => {
      if (r.ok || drag.rejected) return;
      drag.rejected = true;
      if (this.drag === drag) this.drag = null;
      // Snap back to where the server has it.
      const cur = this.groups.get(g.id);
      if (cur && cur.holder === this.me) cur.holder = '';
      this.dirty = true;
      this.hooks.toast(r.error);
    });
  }

  private scheduleMove() {
    const d = this.drag;
    if (!d || d.timer) return;
    const wait = Math.max(0, MOVE_MS - (performance.now() - d.lastSent));
    d.timer = window.setTimeout(() => {
      d.timer = undefined;
      if (this.drag !== d || d.rejected) return;
      const g = this.groups.get(d.gid);
      if (!g) return;
      d.lastSent = performance.now();
      this.hooks.actVolatile({ t: 'move', g: g.id, x: round1(g.x), y: round1(g.y) });
    }, wait);
  }

  private endDrag() {
    const d = this.drag;
    if (!d) return;
    if (d.timer) clearTimeout(d.timer);
    this.drag = null;
    this.canvas.style.cursor = 'default';
    const g = this.groups.get(d.gid);
    if (!g || d.rejected) return;
    // Keep showing it where we dropped it until the server's view arrives.
    g.tx = g.x;
    g.ty = g.y;
    this.hooks.act({ t: 'drop', g: g.id, x: round1(g.x), y: round1(g.y) }).then((r) => {
      if (!r.ok && !d.rejected) this.hooks.toast(r.error);
    });
    this.dirty = true;
  }

  /** Rotate group g by `steps` × 90° around world point (px,py). */
  private rotate(g: Group, px: number, py: number, steps = 1) {
    const rot = (g.rot + steps) & 3;
    const [lx, ly] = rotVec(px - g.x, py - g.y, -g.rot);
    const [rx, ry] = rotVec(lx, ly, rot);
    g.rot = rot;
    g.x = g.tx = px - rx;
    g.y = g.ty = py - ry;
    this.clampLocal(g);
    g.outline = undefined;
    if (this.drag?.gid === g.id) {
      const [wx, wy] = this.hover ? [this.hover.x, this.hover.y] : [px, py];
      this.drag.ox = g.x - wx;
      this.drag.oy = g.y - wy;
    }
    this.toTop(g.id);
    this.dirty = true;
    this.hooks.act({ t: 'rot', g: g.id, x: round1(g.x), y: round1(g.y), rot }).then((r) => {
      if (!r.ok) this.hooks.toast(r.error);
    });
  }

  /** Same clamp as the server. */
  private clampLocal(g: Group) {
    const v = this.view;
    if (!v) return;
    [g.x, g.y] = clampGroupOrigin(v.table, v.pw, v.ph, g.b, g.x, g.y, g.rot);
    g.tx = g.x;
    g.ty = g.y;
  }

  private sendCursor(wx: number, wy: number) {
    if (!this.seated) return;
    const now = performance.now();
    const send = () => {
      this.lastCursorSent = performance.now();
      if (this.hover) this.hooks.actVolatile({ t: 'cur', x: round1(this.hover.x), y: round1(this.hover.y) });
    };
    if (now - this.lastCursorSent >= CURSOR_MS) send();
    else if (!this.cursorTimer) {
      this.cursorTimer = window.setTimeout(() => {
        this.cursorTimer = undefined;
        send();
      }, CURSOR_MS - (now - this.lastCursorSent));
    }
    void wx;
    void wy;
  }

  // ---------- rendering ----------

  private frame = (t: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, (t - (this.lastFrame || t)) / 1000);
    this.lastFrame = t;
    this.buildSome();
    if (this.animate(dt, t)) this.dirty = true;
    if (!this.dirty) return;
    this.dirty = false;
    this.draw(t);
  };

  /** Interpolate remote motion; returns true while anything is still moving. */
  private animate(dt: number, now: number): boolean {
    let moving = false;
    const k = 1 - Math.exp(-dt * 16);
    for (const g of this.groups.values()) {
      if (g.x === g.tx && g.y === g.ty) continue;
      g.x += (g.tx - g.x) * k;
      g.y += (g.ty - g.y) * k;
      if (Math.abs(g.tx - g.x) < 0.05 && Math.abs(g.ty - g.y) < 0.05) {
        g.x = g.tx;
        g.y = g.ty;
      }
      moving = true;
    }
    for (const [id, c] of this.cursors) {
      if (now - c.at > CURSOR_STALE_MS + 1000) {
        this.cursors.delete(id);
        moving = true;
        continue;
      }
      if (c.x !== c.tx || c.y !== c.ty) {
        c.x += (c.tx - c.x) * k;
        c.y += (c.ty - c.y) * k;
        if (Math.abs(c.tx - c.x) < 0.05 && Math.abs(c.ty - c.y) < 0.05) {
          c.x = c.tx;
          c.y = c.ty;
        }
        moving = true;
      }
      if (now - c.at > CURSOR_STALE_MS - 600) moving = true; // fading out
    }
    for (const [id, at] of this.flashes) {
      if (now - at > 700) this.flashes.delete(id);
      moving = true;
    }
    return moving;
  }

  private draw(now: number) {
    const { ctx, dpr, cam } = this;
    const v = this.view;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = this.colors.bg;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    if (!v) return;
    const S = dpr * cam.z;
    const tx = -cam.x * S;
    const ty = -cam.y * S;
    const { pw, ph, m, cols } = this.geo;
    const W = cols * pw;
    const H = this.geo.rows * ph;

    // table + frame
    ctx.setTransform(S, 0, 0, S, tx, ty);
    const T = v.table;
    ctx.fillStyle = this.colors.table;
    roundRect(ctx, T.x - m, T.y - m, T.w + 2 * m, T.h + 2 * m, Math.min(pw, ph));
    ctx.fill();
    ctx.fillStyle = this.colors.frame;
    ctx.fillRect(0, 0, W, H);
    if ((this.ghost || this.done) && this.imgReady && this.img) {
      ctx.globalAlpha = this.done ? 1 : 0.22;
      ctx.drawImage(this.img, 0, 0, W, H);
      ctx.globalAlpha = 1;
    }
    ctx.lineWidth = 2 / cam.z;
    ctx.setLineDash([8 / cam.z, 6 / cam.z]);
    ctx.strokeStyle = this.colors.frameLine;
    ctx.strokeRect(0, 0, W, H);
    ctx.setLineDash([]);

    // view bounds in world space for culling
    const vx0 = cam.x;
    const vy0 = cam.y;
    const vx1 = cam.x + this.w / cam.z;
    const vy1 = cam.y + this.h / cam.z;
    const anyBuilt = this.built > 0;

    if (!this.done) {
      for (const id of this.order) {
        const g = this.groups.get(id);
        if (!g) continue;
        const ang = ROT_ANGLE[g.rot & 3];
        const cos = Math.round(Math.cos(ang));
        const sin = Math.round(Math.sin(ang));
        // group bounds in world space for culling
        const [ax, ay] = rotVec(g.b[0] * pw - m, g.b[1] * ph - m, g.rot);
        const [bx, by] = rotVec((g.b[2] + 1) * pw + m, (g.b[3] + 1) * ph + m, g.rot);
        if (Math.max(ax, bx) + g.x < vx0 || Math.min(ax, bx) + g.x > vx1 || Math.max(ay, by) + g.y < vy0 || Math.min(ay, by) + g.y > vy1) continue;
        const held = !!g.holder;
        const setT = (ox = 0, oy = 0) =>
          ctx.setTransform(S * cos, S * sin, -S * sin, S * cos, S * (g.x + ox) + tx, S * (g.y + oy) + ty);
        // shadows (not for pieces lying in the frame)
        if (!g.placed && anyBuilt) {
          const lift = held ? Math.min(pw, ph) * 0.09 : Math.min(pw, ph) * 0.03;
          setT(lift, lift);
          ctx.globalAlpha = held ? 0.55 : 0.45;
          for (const i of g.pieces) {
            const a = this.arts[i];
            if (a.shadow) ctx.drawImage(a.shadow, a.c * pw - m, a.r * ph - m, pw + 2 * m, ph + 2 * m);
          }
          ctx.globalAlpha = 1;
        }
        setT();
        for (const i of g.pieces) {
          const a = this.arts[i];
          if (a.img) ctx.drawImage(a.img, a.c * pw - m, a.r * ph - m, pw + 2 * m, ph + 2 * m);
          else {
            ctx.fillStyle = 'rgba(128,120,160,0.55)';
            ctx.fill(a.path);
          }
        }
        const flash = this.flashes.get(g.id);
        const holderColor = held && g.holder !== this.me ? this.players.get(g.holder)?.color : null;
        if (holderColor || flash !== undefined || (held && g.holder === this.me)) {
          const outline = (g.outline ??= this.outlineOf(g));
          ctx.lineJoin = 'round';
          if (flash !== undefined) {
            const k = Math.max(0, 1 - (now - flash) / 700);
            ctx.strokeStyle = `rgba(255,236,140,${0.9 * k})`;
            ctx.lineWidth = (2 + 4 * k) / cam.z;
            ctx.stroke(outline);
          }
          if (holderColor) {
            ctx.strokeStyle = holderColor;
            ctx.lineWidth = 3 / cam.z;
            ctx.stroke(outline);
          } else if (held && g.holder === this.me) {
            ctx.strokeStyle = 'rgba(255,255,255,0.7)';
            ctx.lineWidth = 1.5 / cam.z;
            ctx.stroke(outline);
          }
        }
      }
    }

    // cursors + holder name tags (screen space)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = '600 12px system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    const nowMs = performance.now();
    for (const [id, c] of this.cursors) {
      const p = this.players.get(id);
      if (!p || !p.connected || id === this.me) continue;
      const age = nowMs - c.at;
      const alpha = age < CURSOR_STALE_MS - 600 ? 1 : Math.max(0, (CURSOR_STALE_MS - age) / 600);
      if (alpha <= 0) continue;
      const sx = (c.x - cam.x) * cam.z;
      const sy = (c.y - cam.y) * cam.z;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx, sy + 16);
      ctx.lineTo(sx + 4.5, sy + 12);
      ctx.lineTo(sx + 11, sy + 12);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      const label = p.name;
      const tw = ctx.measureText(label).width;
      roundRect(ctx, sx + 10, sy + 14, tw + 12, 18, 9);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.fillText(label, sx + 16, sy + 23);
      ctx.globalAlpha = 1;
    }
  }

  /** Path of a group's outer border (sides whose neighbour is not in the group). */
  private outlineOf(g: Group): Path2D {
    const { cols, rows } = this.geo;
    const p = new Path2D();
    for (const i of g.pieces) {
      const c = i % cols;
      const r = Math.floor(i / cols);
      const nb = [r > 0 ? i - cols : -1, c < cols - 1 ? i + 1 : -1, r < rows - 1 ? i + cols : -1, c > 0 ? i - 1 : -1];
      nb.forEach((n, s) => {
        if (n < 0 || this.pg[n] !== g.id) p.addPath(this.arts[i].sides[s]);
      });
    }
    return p;
  }

  /** Data for the HUD. */
  progress() {
    const v = this.view;
    if (!v) return { pct: 0, groups: 0, n: 0 };
    const n = v.rows * v.cols;
    return { pct: n > 1 ? (n - v.groups.length) / (n - 1) : 1, groups: v.groups.length, n };
  }
}

function round1(n: number) {
  return Math.round(n * 10) / 10;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
