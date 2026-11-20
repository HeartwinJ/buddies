import { clampGroupOrigin, rotVec, tableArea, type JigsawAction, type JigsawEvent, type JigsawView } from '../../../../shared/games/jigsaw.ts';
import type { Ack } from '../../../../shared/protocol.ts';
import { play } from '../../sound.ts';
import { buildPaths, bitmapRes, drawBitmap, renderGroup, renderPiece, tabMargin, type Geometry, type GroupArt, type PieceArt } from './pieces.ts';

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
  /** Seamless bitmap of the whole group (groups of 2+ pieces), once built. */
  art?: GroupArt;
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

/** Someone (other than you) holding a group right now. */
export interface Holder {
  id: string;
  pieces: number;
}

export interface EngineHooks {
  act: (a: JigsawAction) => Promise<Ack>;
  actVolatile: (a: JigsawAction) => void;
  toast: (msg: string) => void;
  /** Loading progress 0..1 (piece bitmaps). */
  onLoad?: (p: number) => void;
  /** Who is holding pieces changed. */
  onHolders?: (h: Holder[]) => void;
}

interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

interface CamAnim {
  t0: number;
  ms: number;
  z0: number;
  z1: number;
  /** Screen anchor and the world point under it at the start / end. */
  sx: number;
  sy: number;
  ax0: number;
  ay0: number;
  ax1: number;
  ay1: number;
}

const MOVE_MS = 50; // ~20 Hz drag updates
const CURSOR_MS = 80; // ~12 Hz cursor updates
const CURSOR_STALE_MS = 5000;
const DOUBLE_TAP_MS = 320;
const LONG_PRESS_MS = 480;
const FLASH_MS = 750;
const POP_MS = 260;
const WIN_MS = 1900;
/** Touch: grab radius around the finger (CSS px), and the piece size we zoom to when grabbing tiny pieces. */
const TOUCH_SLOP = 16;
const TOUCH_MIN_PIECE = 26;
const TOUCH_COMFY_PIECE = 40;

const ROT_ANGLE = [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2];
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

export class JigsawEngine {
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private w = 1;
  private h = 1;
  private cam = { x: 0, y: 0, z: 1 };
  private camAnim: CamAnim | null = null;
  private view: JigsawView | null = null;
  private key = '';
  private geo: Geometry = { rows: 1, cols: 1, pw: 1, ph: 1, m: 0 };
  private arts: PieceArt[] = [];
  private img: HTMLImageElement | null = null;
  private imgReady = false;
  private res = 1;
  private built = 0;
  private groups = new Map<number, Group>();
  private pg: number[] = [];
  private order: number[] = [];
  /** Group bitmaps by id, and which one currently shows each piece (-1: its own piece bitmap). */
  private arts2 = new Map<number, GroupArt>();
  private pieceArt = new Int32Array(0);
  private artSeq = 0;
  private players = new Map<string, Player>();
  private cursors = new Map<string, Cursor>();
  private flashes = new Map<number, { at: number; placed: boolean }>();
  private me = '';
  private seated = false;
  private done = false;
  private doneAt = 0;
  private holdersSig = '';
  /** Groups we asked the server to let go of (held by us after a reconnect). */
  private releasing = new Set<number>();

  private drag: {
    gid: number;
    pid: number;
    ox: number;
    oy: number;
    lastSent: number;
    timer?: number;
    rejected?: boolean;
    acked?: boolean;
    regrab?: boolean;
  } | null = null;
  private pointers = new Map<number, { x: number; y: number; type: string }>();
  private pan: { pid: number; sx: number; sy: number; cx: number; cy: number } | null = null;
  private pinch: { d: number; z: number; wx: number; wy: number } | null = null;
  private lastTap = { t: 0, gid: -1 };
  private downAt = { t: 0, x: 0, y: 0 };
  private longPress?: number;
  private lastPointerType = 'mouse';
  private hover: { x: number; y: number } | null = null;
  private lastCursorSent = 0;
  private cursorTimer?: number;
  private hud: () => (HTMLElement | null)[] = () => [];
  /** The user moved the camera since the last automatic fit. */
  private camTouched = false;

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
  private mq = matchMedia('(prefers-color-scheme: dark)');
  private reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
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
    // Follow the app theme (explicit light/dark choice, or the system preference).
    this.mq.addEventListener('change', this.readColors);
    window.addEventListener('buddies:themechange', this.readColors);
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointermove', this.onMove);
    canvas.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('pointercancel', this.onUp);
    canvas.addEventListener('pointerleave', this.onLeave);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('contextmenu', this.onContext);
    // Safari pinch gestures would zoom the page.
    canvas.addEventListener('gesturestart', this.prevent as EventListener);
    canvas.addEventListener('touchstart', this.prevent as EventListener, { passive: false });
    window.addEventListener('keydown', this.onKey);
    this.raf = requestAnimationFrame(this.frame);
    // Test hook (screenshots / perf scripts): world → screen mapping.
    try {
      if (localStorage.getItem('buddies.debug')) Object.assign(canvas, { jigsaw: this });
    } catch {
      /* storage unavailable */
    }
  }

  /** Screen (CSS px, relative to the canvas) position of world point (x,y). */
  toScreen(x: number, y: number): [number, number] {
    return [(x - this.cam.x) * this.cam.z, (y - this.cam.y) * this.cam.z];
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.mq.removeEventListener('change', this.readColors);
    window.removeEventListener('buddies:themechange', this.readColors);
    window.removeEventListener('keydown', this.onKey);
    clearTimeout(this.cursorTimer);
    clearTimeout(this.longPress);
    if (this.drag?.timer) clearTimeout(this.drag.timer);
  }

  private prevent = (e: Event) => {
    if (e.cancelable) e.preventDefault();
  };

  private readColors = () => {
    const dark = isDarkTheme();
    this.colors = dark
      ? { bg: '#14121f', table: '#24203a', frame: '#1a1729', frameLine: 'rgba(255,255,255,0.28)' }
      : { bg: '#e6e2f1', table: '#d4cee6', frame: '#c4bcdb', frameLine: 'rgba(40,20,90,0.35)' };
    this.dirty = true;
  };

  private resize() {
    const r = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const was = { w: this.w, h: this.h };
    this.w = Math.max(1, r.width);
    this.h = Math.max(1, r.height);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    if (!this.fitted && this.view) this.fit('auto', false);
    else if (this.fitted && this.view && !this.camTouched) this.fit(this.done ? 'frame' : 'auto', false);
    else if (this.fitted && (was.w !== this.w || was.h !== this.h)) {
      // Keep the same world point in the middle of the screen (e.g. phone rotation).
      this.cam.x += (was.w - this.w) / 2 / this.cam.z;
      this.cam.y += (was.h - this.h) / 2 / this.cam.z;
    }
    this.dirty = true;
  }

  /** Overlay elements (toolbar, info, …) the camera should avoid when fitting. */
  setHud(els: () => (HTMLElement | null)[]) {
    this.hud = els;
  }

  /** The overlays changed (e.g. the completion card appeared): refit unless the user has moved the view. */
  hudChanged() {
    if (this.fitted && !this.camTouched) this.fit(this.done ? 'frame' : 'auto');
  }

  // ---------- state from server ----------

  setPlayers(players: Player[], me: string, seated: boolean) {
    this.players = new Map(players.map((p) => [p.id, p]));
    this.me = me;
    this.seated = seated;
    this.dirty = true;
    this.updateHolders();
  }

  setView(v: JigsawView) {
    const key = `${v.seed}:${v.rows}:${v.cols}:${v.img.url}`;
    if (key !== this.key) this.reset(v, key);
    const wasDone = this.done;
    this.view = v;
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
      const same = !!prev && prev.pieces.length === pieces.length;
      if (same) {
        g.art = prev.art;
        g.outline = prev.rot === rot ? prev.outline : undefined;
      }
      const mine = this.drag?.gid === id && !this.drag.rejected;
      if (mine && prev) {
        // We are the authority for the group we are dragging.
        g.x = g.tx = prev.x;
        g.y = g.ty = prev.y;
        g.rot = prev.rot;
        g.outline = prev.outline;
        g.holder = this.me;
      } else if (prev && prev.rot === rot && same) {
        g.x = prev.x;
        g.y = prev.y;
      }
      next.set(id, g);
    }
    this.syncLocks(v, next);
    if (this.drag && !next.has(this.drag.gid)) this.cancelDrag();
    this.groups = next;
    // z-order: keep previous order, append new ids, placed groups at the bottom.
    const seen = new Set<number>();
    const order: number[] = [];
    for (const id of this.order) if (next.has(id) && !seen.has(id)) (seen.add(id), order.push(id));
    for (const id of next.keys()) if (!seen.has(id)) order.push(id);
    this.order = [...order.filter((id) => next.get(id)!.placed), ...order.filter((id) => !next.get(id)!.placed)];
    if (v.done && !wasDone) {
      if (this.fitted && this.built > 0) {
        // Finished while we were watching: celebrate.
        // (win sound is played by GameView when the result arrives)
        this.doneAt = performance.now();
        this.fit('frame', true);
      } else this.doneAt = 1;
    }
    this.done = v.done;
    this.updateHolders();
    this.dirty = true;
  }

  /** Reconcile our own locks with the server (e.g. after a reconnect in the middle of a drag). */
  private syncLocks(v: JigsawView, next: Map<number, Group>) {
    const d = this.drag;
    for (const [id, x, y, , , holder] of v.groups) {
      if (d && d.gid === id && !d.rejected) {
        if (!d.acked || holder === this.me) continue;
        if (holder) {
          // Someone else took it while we were away.
          this.cancelDrag();
          this.hooks.toast('Someone else has that piece now');
        } else if (!d.regrab) {
          // The server let go of it (our connection dropped): quietly take it again.
          d.regrab = true;
          this.hooks.act({ t: 'grab', g: id }).then((r) => {
            d.regrab = false;
            if (!r.ok && this.drag === d) {
              this.cancelDrag();
              this.hooks.toast(r.error);
            }
          });
        }
        continue;
      }
      if (holder !== this.me) {
        this.releasing.delete(id);
        continue;
      }
      // Held by us but we are not dragging it (we lost the pointer while offline): put it down.
      if (this.releasing.has(id) || !this.seated) continue;
      this.releasing.add(id);
      const g = next.get(id);
      if (g) g.holder = '';
      this.hooks.act({ t: 'drop', g: id, x, y }).then(() => this.releasing.delete(id));
    }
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
      // Pieces joined (or a group locked into the frame).
      play('snap');
      this.flashes.set(e.g, { at: performance.now(), placed: e.placed });
      this.dirty = true;
      return;
    }
    const g = this.groups.get(e.g);
    if (!g) return;
    if (e.t === 'g') {
      g.holder = e.p;
      this.toTop(g.id);
      this.updateHolders();
    } else if (e.t === 'm') {
      if (this.drag?.gid === g.id && !this.drag.rejected) return;
      g.tx = e.x;
      g.ty = e.y;
    }
    this.dirty = true;
  }

  private updateHolders() {
    const counts = new Map<string, number>();
    for (const g of this.groups.values()) {
      if (g.holder && g.holder !== this.me && !g.placed) counts.set(g.holder, (counts.get(g.holder) ?? 0) + g.pieces.length);
    }
    const list = [...counts].map(([id, pieces]) => ({ id, pieces }));
    const sig = list.map((h) => `${h.id}:${h.pieces}`).join(',');
    if (sig === this.holdersSig) return;
    this.holdersSig = sig;
    // Reported from the frame loop, so bursts of updates cost one React render.
    this.holdersOut = list;
  }
  private holdersOut: Holder[] | null = null;

  private reset(v: JigsawView, key: string) {
    this.key = key;
    this.groups.clear();
    this.order = [];
    this.drag = null;
    this.done = false;
    this.doneAt = 0;
    this.flashes.clear();
    this.releasing.clear();
    this.geo = { rows: v.rows, cols: v.cols, pw: v.pw, ph: v.ph, m: tabMargin(v.pw, v.ph) };
    this.arts = buildPaths(v.seed, this.geo);
    this.arts2.clear();
    this.pieceArt = new Int32Array(v.rows * v.cols).fill(-1);
    this.built = 0;
    this.imgReady = false;
    this.fitted = false;
    this.view = v;
    this.fit('auto', false);
    const img = new Image();
    this.img = img;
    this.hooks.onLoad?.(0);
    img.onload = () => {
      if (this.img !== img) return;
      this.res = bitmapRes(img, this.geo.cols * this.geo.pw);
      this.imgReady = true;
      this.dirty = true;
    };
    img.onerror = () => {
      if (this.img !== img) return;
      this.hooks.toast('Could not load the puzzle image');
    };
    img.src = v.img.url;
  }

  // ---------- bitmaps ----------

  /** Build pending group bitmaps, then single piece bitmaps, within a per-frame time budget. */
  private buildSome() {
    if (!this.imgReady || !this.img) return;
    const start = performance.now();
    // Joined groups first: a fresh join should look seamless on the very next frame.
    for (const g of this.groups.values()) {
      if (g.pieces.length < 2 || this.groupArt(g)) continue;
      this.buildGroup(g);
      this.dirty = true;
      if (performance.now() - start > 12) return;
    }
    if (this.built >= this.arts.length) return;
    while (this.built < this.arts.length && performance.now() - start < 12) {
      const i = this.built++;
      // Pieces of joined groups are drawn from their group's bitmap.
      if (this.pieceArt[i] >= 0 || (this.groups.get(this.pg[i])?.pieces.length ?? 1) > 1) continue;
      renderPiece(this.arts[i], this.img, this.geo, this.res);
    }
    this.hooks.onLoad?.(this.built / this.arts.length);
    this.dirty = true;
  }

  /** The group's seamless bitmap if it is up to date. */
  private groupArt(g: Group): GroupArt | null {
    if (g.art) return g.art;
    const id = this.pieceArt[g.pieces[0]];
    const a = id >= 0 ? this.arts2.get(id) : undefined;
    if (a && a.n === g.pieces.length) {
      g.art = a;
      return a;
    }
    return null;
  }

  private buildGroup(g: Group) {
    const pa = this.pieceArt;
    const key = (i: number) => (pa[i] >= 0 ? pa[i] : -1 - i);
    const art = (i: number) => (pa[i] >= 0 ? (this.arts2.get(pa[i]) ?? null) : this.arts[i]);
    const ga = renderGroup(this.arts, g.pieces, g.b, (n) => this.pg[n] === g.id, { key, art }, this.img!, this.geo, this.res, !g.placed);
    const id = ++this.artSeq;
    for (const i of g.pieces) {
      if (pa[i] >= 0) this.arts2.delete(pa[i]);
      pa[i] = id;
      // The piece's own bitmaps are no longer needed (groups never split).
      this.arts[i].img = null;
      this.arts[i].shadow = null;
    }
    this.arts2.set(id, ga);
    g.art = ga;
  }

  // ---------- camera ----------

  private insets(): Insets {
    const ins = { top: 8, right: 8, bottom: 8, left: 8 };
    const c = this.canvas.getBoundingClientRect();
    for (const el of this.hud()) {
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      // Keep clear of the overlay along whichever screen edge costs the least space; something covering
      // a big part of a small screen is better overlapped than avoided.
      const opts: [keyof Insets, number, number][] = [
        ['top', r.bottom - c.top, c.height],
        ['bottom', c.bottom - r.top, c.height],
        ['left', r.right - c.left, c.width],
        ['right', c.right - r.left, c.width],
      ];
      let best: [keyof Insets, number, number] | null = null;
      for (const o of opts) if (!best || o[1] * (c.width + c.height - o[2]) < best[1] * (c.width + c.height - best[2])) best = o;
      if (best && best[1] < best[2] * 0.45) ins[best[0]] = Math.max(ins[best[0]], best[1] + 6);
    }
    return ins;
  }

  private area() {
    const v = this.view!;
    return tableArea(v.table, v.pw, v.ph);
  }

  /**
   * Fit the camera. 'auto': the whole table when that keeps the puzzle reasonably big, otherwise the
   * frame (plus whatever pieces fit around it — e.g. above/below it on a portrait phone).
   * 'table' / 'frame' force one or the other.
   */
  fit(what: 'auto' | 'table' | 'frame' = 'auto', animate = true) {
    const v = this.view;
    if (!v) return;
    const ins = this.insets();
    const aw = Math.max(40, this.w - ins.left - ins.right);
    const ah = Math.max(40, this.h - ins.top - ins.bottom);
    const A = this.area();
    const pad = Math.max(v.pw, v.ph) * 0.5;
    const F = { x: -pad, y: -pad, w: v.cols * v.pw + 2 * pad, h: v.rows * v.ph + 2 * pad };
    const zT = Math.min(aw / A.w, ah / A.h);
    const zF = Math.min(aw / F.w, ah / F.h);
    // Roomy landscape screens show the whole table; portrait or short (phone) screens zoom to the frame,
    // with the pieces around it that fit (above/below it in portrait, left/right in landscape).
    const roomy = aw >= ah * 0.9 && ah >= 420;
    const useTable = what === 'table' || (what === 'auto' && (roomy || zT >= zF * 0.72));
    const R = useTable ? A : F;
    const z = useTable ? zT : zF;
    // Centre on R, then slide towards the table's middle so no screen space is wasted off the table.
    let cx = R.x + R.w / 2;
    let cy = R.y + R.h / 2;
    const vw = aw / z;
    const vh = ah / z;
    const clampC = (c: number, lo: number, len: number, view: number) =>
      view >= len ? lo + len / 2 : Math.min(Math.max(c, lo + view / 2), lo + len - view / 2);
    if (!useTable) {
      cx = clampC(cx, A.x, A.w, vw);
      cy = clampC(cy, A.y, A.h, vh);
    }
    const to = { z, x: cx - (ins.left + aw / 2) / z, y: cy - (ins.top + ah / 2) / z };
    this.lastFit = { ...to, what: useTable ? 'table' : 'frame' };
    this.camTouched = false;
    this.fitted = this.w > 1;
    if (animate && this.fitted && !this.reduceMotion) this.animateCam(to, 450);
    else {
      this.camAnim = null;
      Object.assign(this.cam, to);
    }
    this.dirty = true;
  }

  private lastFit: { x: number; y: number; z: number; what: string } | null = null;

  /** Fit button: the automatic fit, or (pressed again without moving) the other of table / frame. */
  fitToggle() {
    const f = this.lastFit;
    const c = this.camAnim ? null : this.cam;
    const same = !!f && !!c && Math.abs(c.z / f.z - 1) < 0.01 && Math.abs(c.x - f.x) * c.z < 2 && Math.abs(c.y - f.y) * c.z < 2;
    if (same && f.what === 'frame') this.fit('table');
    else if (same && f.what === 'table') this.fit('frame');
    else this.fit('auto');
  }

  /** Smoothly move the camera to `to` (anchor: a screen point that stays put when only zooming). */
  private animateCam(to: { x: number; y: number; z: number }, ms: number, anchor?: { sx: number; sy: number }) {
    const sx = anchor?.sx ?? this.w / 2;
    const sy = anchor?.sy ?? this.h / 2;
    const [ax0, ay0] = this.toWorld(sx, sy);
    this.camAnim = { t0: performance.now(), ms, z0: this.cam.z, z1: to.z, sx, sy, ax0, ay0, ax1: to.x + sx / to.z, ay1: to.y + sy / to.z };
  }

  private zoomLimits(): [number, number] {
    const v = this.view!;
    const A = this.area();
    const fitZ = Math.min(this.w / A.w, this.h / A.h);
    return [fitZ * 0.5, Math.max(fitZ * 2, 700 / Math.max(v.pw, v.ph))];
  }

  zoomBy(f: number, sx = this.w / 2, sy = this.h / 2) {
    if (!this.view) return;
    this.camAnim = null;
    this.camTouched = true;
    const [lo, hi] = this.zoomLimits();
    const z = Math.min(hi, Math.max(lo, this.cam.z * f));
    const [wx, wy] = this.toWorld(sx, sy);
    this.cam.z = z;
    this.cam.x = wx - sx / z;
    this.cam.y = wy - sy / z;
    this.dirty = true;
  }

  /** Bring a player's held group into view. */
  focusHolder(id: string) {
    const g = [...this.groups.values()].find((x) => x.holder === id && !x.placed);
    if (!g) return;
    const { pw, ph } = this.geo;
    const [cx, cy] = rotVec(((g.b[0] + g.b[2] + 1) / 2) * pw, ((g.b[1] + g.b[3] + 1) / 2) * ph, g.rot);
    const z = Math.max(this.cam.z, Math.min(this.zoomLimits()[1], TOUCH_COMFY_PIECE / Math.max(pw, ph)));
    this.camTouched = true;
    this.animateCam({ z, x: g.x + cx - this.w / 2 / z, y: g.y + cy - this.h / 2 / z }, 450);
  }

  private toWorld(sx: number, sy: number): [number, number] {
    return [this.cam.x + sx / this.cam.z, this.cam.y + sy / this.cam.z];
  }

  private local(e: PointerEvent | WheelEvent | MouseEvent): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  // ---------- hit testing ----------

  /** Index in z-order of the topmost group under world point (wx,wy) matching `ok`, or -1. */
  private hitIndex(wx: number, wy: number, ok?: (g: Group) => boolean, below = this.order.length): number {
    const { pw, ph, m, cols, rows } = this.geo;
    for (let k = below - 1; k >= 0; k--) {
      const g = this.groups.get(this.order[k]);
      if (!g || (ok && !ok(g))) continue;
      const [lx, ly] = rotVec(wx - g.x, wy - g.y, -g.rot);
      if (lx < g.b[0] * pw - m || ly < g.b[1] * ph - m || lx > (g.b[2] + 1) * pw + m || ly > (g.b[3] + 1) * ph + m) continue;
      const c0 = Math.floor(lx / pw);
      const r0 = Math.floor(ly / ph);
      for (let r = r0 - 1; r <= r0 + 1; r++) {
        for (let c = c0 - 1; c <= c0 + 1; c++) {
          if (r < 0 || c < 0 || r >= rows || c >= cols) continue;
          const i = r * cols + c;
          if (this.pg[i] !== g.id) continue;
          if (this.hitCtx.isPointInPath(this.arts[i].path, lx, ly)) return k;
        }
      }
    }
    return -1;
  }

  private hit(wx: number, wy: number): Group | null {
    const k = this.hitIndex(wx, wy);
    return k < 0 ? null : (this.groups.get(this.order[k]) ?? null);
  }

  /**
   * Touch: the takeable group under the finger, or else the topmost one within a finger's reach.
   */
  private hitTouch(wx: number, wy: number): Group | null {
    const ok = (g: Group) => this.canTake(g);
    const r = TOUCH_SLOP / this.cam.z;
    let best = this.hitIndex(wx, wy, ok);
    if (best >= 0) return this.groups.get(this.order[best]) ?? null;
    const ring = (rad: number) => {
      for (let a = 0; a < 8; a++) {
        const k = this.hitIndex(wx + Math.cos((a * Math.PI) / 4) * rad, wy + Math.sin((a * Math.PI) / 4) * rad, ok);
        if (k > best) best = k;
      }
    };
    ring(r * 0.5);
    if (best < 0) ring(r);
    return best < 0 ? null : (this.groups.get(this.order[best]) ?? null);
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
    this.lastPointerType = e.pointerType;
    this.pointers.set(e.pointerId, { x: sx, y: sy, type: e.pointerType });
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic or already-released pointer */
    }
    this.downAt = { t: performance.now(), x: sx, y: sy };
    clearTimeout(this.longPress);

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
    const touch = e.pointerType !== 'mouse';
    const g = e.button !== 0 ? null : touch ? this.hitTouch(wx, wy) : this.hit(wx, wy);
    if (this.canTake(g)) {
      if (touch && this.view?.rotation) {
        const now = performance.now();
        if (this.lastTap.gid === g.id && now - this.lastTap.t < DOUBLE_TAP_MS) {
          this.lastTap = { t: 0, gid: -1 };
          this.rotate(g, wx, wy);
          return;
        }
        // Long-press rotates the piece (and keeps holding it).
        this.longPress = window.setTimeout(() => {
          const d = this.drag;
          if (!d || d.pid !== e.pointerId || d.rejected) return;
          const p = this.pointers.get(e.pointerId);
          if (!p || Math.hypot(p.x - this.downAt.x, p.y - this.downAt.y) > 10) return;
          const cur = this.groups.get(d.gid);
          if (!cur) return;
          const [px, py] = this.toWorld(p.x, p.y);
          this.rotate(cur, px, py);
          navigator.vibrate?.(12);
        }, LONG_PRESS_MS);
      }
      this.startDrag(g, e.pointerId, wx, wy);
      if (touch) this.comfyZoom(sx, sy);
    } else {
      this.camAnim = null;
      this.camTouched = true;
      this.pan = { pid: e.pointerId, sx, sy, cx: this.cam.x, cy: this.cam.y };
      this.canvas.style.cursor = 'grabbing';
    }
  };

  /** Touch: when grabbing a piece that is tiny on screen, zoom in around the finger. */
  private comfyZoom(sx: number, sy: number) {
    const size = Math.max(this.geo.pw, this.geo.ph);
    if (size * this.cam.z >= TOUCH_MIN_PIECE) return;
    const z = Math.min(this.zoomLimits()[1], TOUCH_COMFY_PIECE / size);
    const [wx, wy] = this.toWorld(sx, sy);
    this.camTouched = true;
    this.animateCam({ z, x: wx - sx / z, y: wy - sy / z }, 260, { sx, sy });
  }

  private onMove = (e: PointerEvent) => {
    const [sx, sy] = this.local(e);
    const p = this.pointers.get(e.pointerId);
    if (p) {
      p.x = sx;
      p.y = sy;
      if (Math.hypot(sx - this.downAt.x, sy - this.downAt.y) > 10) clearTimeout(this.longPress);
    }
    const [wx, wy] = this.toWorld(sx, sy);
    this.hover = { x: wx, y: wy };
    this.sendCursor();

    if (this.pinch && this.pointers.size >= 2) return this.updatePinch();
    if (this.drag && this.drag.pid === e.pointerId) {
      this.dragTo(wx, wy);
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

  private dragTo(wx: number, wy: number) {
    const d = this.drag;
    const g = d && this.groups.get(d.gid);
    if (!d || !g) return;
    g.x = g.tx = wx + d.ox;
    g.y = g.ty = wy + d.oy;
    this.clampLocal(g);
    this.dirty = true;
    this.scheduleMove();
  }

  private onUp = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId);
    clearTimeout(this.longPress);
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
      if (tap && e.pointerType !== 'mouse') this.lastTap = { t: performance.now(), gid: this.drag.gid };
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
    // Keep a dragged piece under the mouse while zooming.
    if (this.drag) {
      const [wx, wy] = this.toWorld(sx, sy);
      this.dragTo(wx, wy);
    }
  };

  private onContext = (e: MouseEvent) => {
    e.preventDefault();
    // Touch long-press also fires contextmenu on some browsers; touch has its own long-press handling.
    if (!this.view?.rotation || this.lastPointerType !== 'mouse') return;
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
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if ((e.key === 'r' || e.key === 'R') && this.view?.rotation && this.hover) {
      const g = this.drag ? this.groups.get(this.drag.gid) : this.hit(this.hover.x, this.hover.y);
      if (g && (this.drag || this.canTake(g))) this.rotate(g, this.hover.x, this.hover.y, e.shiftKey ? 3 : 1);
    } else if (e.key === '+' || e.key === '=') this.zoomBy(1.25);
    else if (e.key === '-' || e.key === '_') this.zoomBy(0.8);
    else if (e.key === '0') this.fit('auto');
  };

  private startPinch() {
    this.camAnim = null;
    this.camTouched = true;
    const [a, b] = [...this.pointers.values()];
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const [wx, wy] = this.toWorld(mx, my);
    this.pinch = { d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), z: this.cam.z, wx, wy };
  }

  private updatePinch() {
    if (!this.pinch || !this.view) return;
    const [a, b] = [...this.pointers.values()];
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const d = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
    const [lo, hi] = this.zoomLimits();
    const z = Math.min(hi, Math.max(lo, (this.pinch.z * d) / this.pinch.d));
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
    this.releasing.delete(g.id);
    this.toTop(g.id);
    this.canvas.style.cursor = 'grabbing';
    this.dirty = true;
    const drag = this.drag;
    this.hooks.act({ t: 'grab', g: g.id }).then((r) => {
      if (r.ok) {
        drag.acked = true;
        return;
      }
      if (drag.rejected) return;
      drag.rejected = true;
      if (this.drag === drag) this.drag = null;
      // Snap back to where the server has it.
      const cur = this.groups.get(g.id);
      if (cur && cur.holder === this.me) cur.holder = '';
      this.dirty = true;
      this.hooks.toast(r.error);
    });
  }

  private cancelDrag() {
    const d = this.drag;
    if (!d) return;
    if (d.timer) clearTimeout(d.timer);
    d.rejected = true;
    this.drag = null;
    this.canvas.style.cursor = 'default';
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
    const drop = { t: 'drop' as const, g: g.id, x: round1(g.x), y: round1(g.y) };
    this.hooks.act(drop).then(async (r) => {
      if (r.ok || d.rejected) return;
      // Our lock was dropped (e.g. the connection blipped mid-drag): take it again and put it down.
      if ((await this.hooks.act({ t: 'grab', g: drop.g })).ok && (await this.hooks.act(drop)).ok) return;
      this.hooks.toast(r.error);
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

  private sendCursor() {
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
  }

  // ---------- rendering ----------

  private frame = (t: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, (t - (this.lastFrame || t)) / 1000);
    this.lastFrame = t;
    this.buildSome();
    if (this.holdersOut) {
      this.hooks.onHolders?.(this.holdersOut);
      this.holdersOut = null;
    }
    if (this.animate(dt, t)) this.dirty = true;
    if (!this.dirty) return;
    this.dirty = false;
    this.draw(t);
  };

  /** Interpolate remote motion; returns true while anything is still moving. */
  private animate(dt: number, now: number): boolean {
    let moving = false;
    const a = this.camAnim;
    if (a) {
      const k = Math.min(1, (now - a.t0) / a.ms);
      const e = ease(k);
      const z = a.z0 * Math.pow(a.z1 / a.z0, e);
      this.cam.z = z;
      this.cam.x = a.ax0 + (a.ax1 - a.ax0) * e - a.sx / z;
      this.cam.y = a.ay0 + (a.ay1 - a.ay0) * e - a.sy / z;
      if (k >= 1) this.camAnim = null;
      // A finger holding a piece stays on the same spot of the piece while the camera moves.
      const d = this.drag;
      const p = d && this.pointers.get(d.pid);
      if (p) this.dragTo(...this.toWorld(p.x, p.y));
      moving = true;
    }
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
    for (const [id, f] of this.flashes) {
      if (now - f.at > FLASH_MS) this.flashes.delete(id);
      moving = true;
    }
    if (this.doneAt > 1 && now - this.doneAt < WIN_MS + 50) moving = true;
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
    const A = this.area();
    ctx.fillStyle = this.colors.table;
    roundRect(ctx, A.x, A.y, A.w, A.h, Math.min(pw, ph));
    ctx.fill();
    ctx.fillStyle = this.colors.frame;
    ctx.fillRect(0, 0, W, H);
    if (this.ghost && !this.done && this.imgReady && this.img) {
      ctx.globalAlpha = 0.22;
      ctx.drawImage(this.img, 0, 0, W, H);
      ctx.globalAlpha = 1;
    }
    ctx.lineWidth = 2 / cam.z;
    ctx.setLineDash([8 / cam.z, 6 / cam.z]);
    ctx.strokeStyle = this.colors.frameLine;
    ctx.strokeRect(0, 0, W, H);
    ctx.setLineDash([]);

    const win = this.done ? Math.min(1, (now - this.doneAt) / WIN_MS) : 0;
    if (!this.done || win < 1 || !this.imgReady) this.drawGroups(now, S, tx, ty);
    if (this.done && this.imgReady && this.img) this.drawWin(win, S, tx, ty, W, H);

    this.drawCursors();
  }

  private drawGroups(now: number, S: number, tx: number, ty: number) {
    const { ctx, cam } = this;
    const { pw, ph, m } = this.geo;
    // view bounds in world space for culling
    const vx0 = cam.x;
    const vy0 = cam.y;
    const vx1 = cam.x + this.w / cam.z;
    const vy1 = cam.y + this.h / cam.z;
    const anyBuilt = this.built > 0;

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
      const flash = this.flashes.get(g.id);
      const fage = flash ? now - flash.at : Infinity;
      // A little "pop" when pieces join (not for the frame, which should stay put).
      const pop = !g.placed && fage < POP_MS && !this.reduceMotion ? 1 + 0.045 * Math.sin((Math.PI * fage) / POP_MS) : 1;
      const cx = ((g.b[0] + g.b[2] + 1) / 2) * pw;
      const cy = ((g.b[1] + g.b[3] + 1) / 2) * ph;
      const setT = (ox = 0, oy = 0) => {
        const [rcx, rcy] = rotVec(cx * (1 - pop), cy * (1 - pop), g.rot);
        const k = S * pop;
        ctx.setTransform(k * cos, k * sin, -k * sin, k * cos, S * (g.x + ox + rcx) + tx, S * (g.y + oy + rcy) + ty);
      };
      const art = g.pieces.length > 1 ? this.groupArt(g) : null;
      // shadows (not for pieces lying in the frame)
      if (!g.placed && anyBuilt) {
        const lift = held ? Math.min(pw, ph) * 0.09 : Math.min(pw, ph) * 0.03;
        setT(lift, lift);
        ctx.globalAlpha = held ? 0.55 : 0.45;
        if (art?.shadow) drawBitmap(ctx, art.shadow);
        else this.drawSources(g, true);
        ctx.globalAlpha = 1;
      }
      setT();
      if (art) drawBitmap(ctx, art.img, mip(art, S));
      else this.drawSources(g, false);

      const holderColor = held && g.holder !== this.me ? this.players.get(g.holder)?.color : null;
      if (holderColor || flash || (held && g.holder === this.me)) {
        const outline = (g.outline ??= this.outlineOf(g));
        ctx.lineJoin = 'round';
        if (flash && fage < FLASH_MS) {
          const k = Math.max(0, 1 - fage / FLASH_MS);
          ctx.save();
          ctx.shadowColor = flash.placed ? `rgba(255,214,90,${k})` : `rgba(255,240,170,${k})`;
          ctx.shadowBlur = (10 + 14 * (1 - k)) * this.dpr;
          ctx.strokeStyle = `rgba(255,238,150,${0.85 * k})`;
          ctx.lineWidth = (2 + 3 * k) / cam.z;
          ctx.stroke(outline);
          ctx.restore();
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

  /** Draw a group from whatever bitmaps its pieces have right now (while its own bitmap is pending). */
  private drawSources(g: Group, shadow: boolean) {
    const { ctx } = this;
    const seen = new Set<number>();
    for (const i of g.pieces) {
      const id = this.pieceArt[i];
      if (id >= 0) {
        if (seen.has(id)) continue;
        seen.add(id);
        const a = this.arts2.get(id);
        const bmp = a && (shadow ? a.shadow : a.img);
        if (bmp) drawBitmap(ctx, bmp);
        continue;
      }
      const a = this.arts[i];
      const bmp = shadow ? a.shadow : a.img;
      if (bmp) drawBitmap(ctx, bmp);
      else if (!shadow) {
        ctx.fillStyle = 'rgba(128,120,160,0.55)';
        ctx.fill(a.path);
      }
    }
  }

  /** Completion: the clean picture fades in over the pieces, a light sweeps across, the frame glows. */
  private drawWin(t: number, S: number, tx: number, ty: number, W: number, H: number) {
    const { ctx } = this;
    ctx.setTransform(S, 0, 0, S, tx, ty);
    const fade = Math.min(1, t / 0.45);
    // soft glow around the finished picture
    ctx.save();
    ctx.shadowColor = `rgba(255,210,120,${0.25 + 0.45 * Math.sin(Math.PI * Math.min(1, t * 1.2)) * (t < 1 ? 1 : 0)})`;
    ctx.shadowBlur = 28 * this.dpr;
    ctx.globalAlpha = ease(fade);
    ctx.drawImage(this.img!, 0, 0, W, H);
    ctx.restore();
    if (t > 0.25 && t < 1) {
      const k = (t - 0.25) / 0.75;
      const band = Math.max(W, H) * 0.18;
      // A bright band along the anti-diagonal, moving from the top-left corner to the bottom-right.
      const p = -band + ((W + H) / 2 + 2 * band) * ease(k);
      const grad = ctx.createLinearGradient(p - band, p - band, p + band, p + band);
      grad.addColorStop(0, 'rgba(255,255,255,0)');
      grad.addColorStop(0.5, `rgba(255,255,255,${0.42 * Math.sin(Math.PI * k)})`);
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, W, H);
      ctx.clip();
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }
  }

  private drawCursors() {
    const { ctx, dpr, cam } = this;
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

/** Dark mode per the app theme: `data-theme` on <html> when chosen explicitly, else the system setting. */
function isDarkTheme(): boolean {
  const t = document.documentElement.dataset.theme;
  return t === 'dark' || (!t && matchMedia('(prefers-color-scheme: dark)').matches);
}

/** A big group bitmap shown zoomed out: draw a smaller copy (much less work per frame). */
function mip(a: GroupArt, scale: number): HTMLCanvasElement {
  const { cv, w } = a.img;
  const res = cv.width / w;
  if (scale >= res * 0.5 || cv.width < 256) return cv;
  if (!a.half) {
    const half = document.createElement('canvas');
    half.width = Math.ceil(cv.width / 2);
    half.height = Math.ceil(cv.height / 2);
    const c = half.getContext('2d')!;
    c.imageSmoothingQuality = 'high';
    c.drawImage(cv, 0, 0, half.width, half.height);
    a.half = half;
  }
  return a.half;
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
