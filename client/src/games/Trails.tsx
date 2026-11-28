import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { decodeGrid, DX, DY, type Dir, type LtRiderView, type LtView } from '../../../shared/games/trails.ts';
import { play } from '../sound.ts';
import type { GameProps } from './types.ts';
import { useCountdown, useMoveSound } from './common.tsx';
import {
  ArcadeOverlay,
  ArcadeScores,
  cssVar,
  DPad,
  fromTextField,
  keyDir,
  prepCanvas,
  useCoarsePointer,
  useFrame,
  useSize,
  withAlpha,
} from './arcade.tsx';
import './trails.css';

interface Spark {
  x: number;
  y: number;
  color: string;
  at: number;
}

interface Anim {
  view: LtView;
  /** Rider positions on the previous tick (for interpolating the latest move). */
  prev: Map<string, { x: number; y: number }>;
  /** performance.now() when the latest tick arrived. */
  recv: number;
  layer: Layer | null;
  layerFor: string;
  sparks: Spark[];
}

const HEAD_MOVED = (a: LtRiderView, prev: Map<string, { x: number; y: number }>) => {
  const p = prev.get(a.id);
  return !!p && a.alive && (p.x !== a.x || p.y !== a.y) && Math.abs(p.x - a.x) + Math.abs(p.y - a.y) === 1;
};

export function Trails({ view, room, me, send }: GameProps<LtView>) {
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const size = useSize(stageRef);
  const coarse = useCoarsePointer();

  const colorOf = (id: string) => room.players.find((p) => p.id === id)?.color ?? '#8a909c';
  const mine = view.riders.find((r) => r.id === me);
  const riding = !!mine && mine.slot >= 0;
  const live = view.phase === 'play' || view.phase === 'countdown';
  const canSteer = riding && mine.alive && live;

  // Cell size: fit the arena into the stage (whole pixels, so neighbouring cells meet without seams).
  const cs = size.w && size.h ? Math.max(2, Math.floor(Math.min((size.w - 4) / view.w, (size.h - 4) / view.h))) : 0;
  const W = cs * view.w;
  const H = cs * view.h;

  const anim = useRef<Anim>({ view, prev: new Map(), recv: 0, layer: null, layerFor: '', sparks: [] });

  // ---- new tick arrived: remember where riders were, spot crashes ----
  const colorKey = room.players.map((p) => p.color).join();
  useEffect(() => {
    const a = anim.current;
    const old = a.view;
    const sameRound = old.round === view.round;
    a.prev = new Map(
      (sameRound && view.t === old.t + 1 ? old.riders : view.riders).map((r) => [r.id, { x: r.x, y: r.y }]),
    );
    a.recv = performance.now();
    if (sameRound && old !== view) {
      let meOut = false;
      let anyOut = false;
      for (const r of view.riders) {
        const before = old.riders.find((o) => o.id === r.id);
        if (before?.alive && !r.alive && r.slot >= 0) {
          anyOut = true;
          if (r.id === me) meOut = true;
          a.sparks.push({ x: r.x + DX[r.dir] * 0.5, y: r.y + DY[r.dir] * 0.5, color: colorOf(r.id), at: a.recv });
        }
      }
      if (meOut) play('lose');
      else if (anyOut) play('capture');
    }
    a.view = view;
    a.layerFor = '';
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  // ---- draw ----
  useFrame((now) => {
    const canvas = canvasRef.current;
    const a = anim.current;
    if (!canvas || !cs) return;
    const v = a.view;
    const ctx = prepCanvas(canvas, W, H);
    if (!ctx) return;
    const slotColor: string[] = [];
    for (const r of v.riders) if (r.slot >= 0) slotColor[r.slot] = colorOf(r.id);

    const layerKey = `${v.round}:${v.t}:${v.phase}:${cs}:${colorKey}`;
    if (a.layerFor !== layerKey) {
      a.layer = paintLayer(a.layer, `${v.round}:${cs}:${colorKey}:${slotColor.join()}`, v, a.prev, cs, slotColor);
      a.layerFor = layerKey;
    }
    ctx.clearRect(0, 0, W, H);
    if (a.layer) ctx.drawImage(a.layer.canvas, 0, 0, W, H);

    const k = Math.min(1, Math.max(0, (now - a.recv) / v.ms));
    // Moving heads: the newest cell fills in smoothly from the previous one.
    for (const r of v.riders) {
      if (r.slot < 0) continue;
      const color = slotColor[r.slot];
      const p = a.prev.get(r.id) ?? r;
      const moved = HEAD_MOVED(r, a.prev);
      const hx = moved ? p.x + (r.x - p.x) * k : r.x;
      const hy = moved ? p.y + (r.y - p.y) * k : r.y;
      if (moved) {
        ctx.fillStyle = withAlpha(color, 0.28);
        // The part of the new cell the head has covered so far.
        const ix0 = Math.max(r.x, hx);
        const iy0 = Math.max(r.y, hy);
        const ix1 = Math.min(r.x + 1, hx + 1);
        const iy1 = Math.min(r.y + 1, hy + 1);
        ctx.fillRect(ix0 * cs, iy0 * cs, (ix1 - ix0) * cs, (iy1 - iy0) * cs);
        tube(ctx, cs, color, p.x, p.y, hx, hy);
      }
      if (!r.alive) {
        if (v.phase !== 'countdown') wreck(ctx, cs, r.x, r.y, color);
        continue;
      }
      // Head glow.
      const cx = (hx + 0.5) * cs;
      const cy = (hy + 0.5) * cs;
      // Glow as a radial gradient (shadowBlur is slow on software canvases).
      const gr = cs * 2;
      const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, gr);
      glow.addColorStop(0, withAlpha(color, 0.55));
      glow.addColorStop(1, withAlpha(color, 0));
      ctx.fillStyle = glow;
      ctx.fillRect(cx - gr, cy - gr, gr * 2, gr * 2);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(2, cs * 0.62), 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(1, cs * 0.28), 0, Math.PI * 2);
      ctx.fill();
      if (v.phase === 'countdown') {
        // Show where everyone is heading, and ring yourself.
        const pulse = 0.5 + 0.5 * Math.sin(now / 160);
        ctx.strokeStyle = withAlpha(color, 0.5 + 0.4 * pulse);
        ctx.lineWidth = Math.max(1.5, cs * 0.22);
        ctx.beginPath();
        const len = cs * (2.4 + pulse * 0.6);
        const ex = cx + DX[r.dir] * len;
        const ey = cy + DY[r.dir] * len;
        ctx.moveTo(cx + DX[r.dir] * cs, cy + DY[r.dir] * cs);
        ctx.lineTo(ex, ey);
        ctx.stroke();
        ctx.fillStyle = ctx.strokeStyle;
        ctx.beginPath();
        const s = Math.max(3, cs * 0.6);
        ctx.moveTo(ex + DX[r.dir] * s, ey + DY[r.dir] * s);
        ctx.lineTo(ex + DY[r.dir] * s * 0.8, ey - DX[r.dir] * s * 0.8);
        ctx.lineTo(ex - DY[r.dir] * s * 0.8, ey + DX[r.dir] * s * 0.8);
        ctx.fill();
        if (r.id === me) {
          ctx.strokeStyle = withAlpha('#ffffff', 0.35 + 0.4 * pulse);
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(cx, cy, cs * (1.8 + pulse * 0.5), 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }
    // Crash bursts.
    a.sparks = a.sparks.filter((s) => now - s.at < 750);
    for (const s of a.sparks) {
      const t = (now - s.at) / 750;
      const cx = (s.x + 0.5) * cs;
      const cy = (s.y + 0.5) * cs;
      ctx.strokeStyle = withAlpha(s.color, 1 - t);
      ctx.lineWidth = Math.max(1.5, cs * 0.35 * (1 - t));
      ctx.beginPath();
      ctx.arc(cx, cy, cs * (0.8 + t * 4), 0, Math.PI * 2);
      ctx.stroke();
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2 + 0.3;
        const d = cs * (0.6 + t * 3.2);
        ctx.fillStyle = withAlpha(i % 2 ? '#ffffff' : s.color, 1 - t);
        ctx.fillRect(cx + Math.cos(ang) * d - cs * 0.2, cy + Math.sin(ang) * d - cs * 0.2, cs * 0.4, cs * 0.4);
      }
    }
  });

  // ---- input ----
  const steer = (dir: Dir) => {
    if (!canSteer) return;
    void send({ type: 'turn', dir });
  };
  const steerRef = useRef(steer);
  steerRef.current = steer;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (fromTextField(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      const d = keyDir(e);
      if (d == null) return;
      e.preventDefault();
      if (!e.repeat) steerRef.current(d);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Swipes on the arena: each ~22px of travel in a new direction is a turn (no need to lift the finger).
  const swipe = useRef<{ id: number; x: number; y: number } | null>(null);
  const onDown = (e: ReactPointerEvent) => {
    if (e.pointerType === 'mouse') return;
    swipe.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
  };
  const onMove = (e: ReactPointerEvent) => {
    const s = swipe.current;
    if (!s || s.id !== e.pointerId) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 22) return;
    steer(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : dy > 0 ? 2 : 0);
    swipe.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
  };
  const onUp = () => (swipe.current = null);

  // ---- sounds & countdown ----
  const left = useCountdown(view.phase === 'countdown' || view.phase === 'roundover' ? view.deadline : null);
  const secs = left == null ? null : Math.max(1, Math.ceil(left / 1000));
  useMoveSound(view.phase === 'countdown' ? `${view.round}:${secs}` : null, view.phase === 'countdown' ? 'click' : null);
  const roundSound = view.phase === 'play' ? 'turn' : view.phase === 'roundover' ? (view.roundWinner === me ? 'win' : view.roundWinner ? 'move' : 'draw') : null;
  useMoveSound(`${view.round}:${view.phase}`, roundSound);

  // ---- overlay text ----
  const nameOf = (id: string) => room.players.find((p) => p.id === id)?.name ?? '?';
  let overlay = null;
  if (view.phase === 'countdown' || view.phase === 'intro') {
    overlay = (
      <ArcadeOverlay tone="count">
        <div className="arc-overlay-sub">Round {view.round + 1}</div>
        <div className="arc-overlay-big" key={secs ?? 'x'}>
          {secs ?? '…'}
        </div>
        {riding && (
          <div className="arc-overlay-sub">
            You’re <span style={{ color: colorOf(me), fontWeight: 800 }}>this colour</span>
          </div>
        )}
      </ArcadeOverlay>
    );
  } else if (view.phase === 'roundover') {
    const w = view.roundWinner;
    overlay = (
      <ArcadeOverlay>
        <div className="arc-overlay-title" style={w ? { color: colorOf(w) } : undefined}>
          {w ? (w === me ? 'You win the round!' : `${nameOf(w)} wins the round`) : 'Head-on — nobody wins'}
        </div>
        <div className="arc-overlay-sub">{view.target > 1 ? `First to ${view.target} takes the match` : ''}</div>
      </ArcadeOverlay>
    );
  }

  let status: string;
  if (!mine) status = 'You’re watching';
  else if (!riding) status = view.phase === 'done' ? 'Match over' : 'You joined mid-match — you’ll ride from the next round';
  else if (view.phase === 'done') status = 'Match over';
  else if (!mine.alive && view.phase === 'play') status = 'You crashed — watching the rest of the round';
  else status = coarse ? 'Swipe the arena or use the pad to turn' : 'Arrow keys or WASD to turn';

  const scores = view.riders
    .filter((r) => !r.left)
    .map((r) => ({ id: r.id, wins: r.wins, alive: r.alive, inRound: r.slot >= 0, away: r.away }));
  const showPad = coarse || (size.w > 0 && size.w < 560);

  return (
    <div className={`lt${showPad ? ' lt-touch' : ''}`}>
      <div className="lt-head">
        <ArcadeScores entries={scores} target={view.target} room={room} me={me} />
      </div>
      <div className="lt-stage" ref={stageRef}>
        <div className="lt-arena" style={{ width: W || undefined, height: H || undefined }}>
          <canvas
            ref={canvasRef}
            className="lt-canvas"
            role="img"
            aria-label={`Arena, ${view.riders.filter((r) => r.alive).length} riders still moving`}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
          />
          {overlay}
        </div>
      </div>
      <div className="lt-foot">
        <p className="lt-status" role="status">
          {status}
        </p>
        {showPad && riding && view.phase !== 'done' && <DPad onPress={steer} disabled={!canSteer} className="lt-pad" />}
      </div>
    </div>
  );
}
Trails.fullBleed = true;

interface Layer {
  canvas: HTMLCanvasElement;
  /** What is painted: base key (size/colours/round) and the settled grid as drawn. */
  base: string;
  drawn: Uint8Array;
}

/**
 * Static arena layer: backdrop plus every settled trail cell (heads that just moved are drawn live).
 * Repainted from scratch when the round, size or colours change; otherwise only cells that changed since
 * the last tick (and the tube joints of their neighbours) are painted, so a tick costs next to nothing.
 */
function paintLayer(
  layer: Layer | null,
  base: string,
  v: LtView,
  prev: Map<string, { x: number; y: number }>,
  cs: number,
  slotColor: string[],
): Layer | null {
  if (typeof document === 'undefined') return null;
  const W = cs * v.w;
  const H = cs * v.h;
  const grid = decodeGrid(v.grid, v.w * v.h);
  // Heads that moved this tick are animated live: leave them out of the static layer.
  for (const r of v.riders) if (r.slot >= 0 && HEAD_MOVED(r, prev)) grid[r.y * v.w + r.x] = 0;

  const full = !layer || layer.base !== base || layer.drawn.length !== grid.length || grid.some((g, i) => g === 0 && layer.drawn[i] !== 0);
  const canvas = layer?.canvas ?? document.createElement('canvas');
  const ctx = full ? prepCanvas(canvas, W, H) : canvas.getContext('2d');
  if (!ctx) return layer;
  if (full) {
    const bg = backdrop(v.w, v.h, cs);
    ctx.clearRect(0, 0, W, H);
    if (bg) ctx.drawImage(bg, 0, 0, W, H);
  }
  const drawn = full ? new Uint8Array(grid.length) : layer!.drawn;
  const soft = slotColor.map((c) => withAlpha(c, 0.28));
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= v.w || y >= v.h ? 0 : grid[y * v.w + x]);
  const t = Math.max(1, cs * 0.36);
  const o = (cs - t) / 2;
  const tubeAt = (x: number, y: number) => {
    const g = grid[y * v.w + x];
    ctx.fillStyle = slotColor[g - 1] ?? '#8a909c';
    const l = at(x - 1, y) === g ? 0 : o;
    const r = at(x + 1, y) === g ? cs : o + t;
    const u = at(x, y - 1) === g ? 0 : o;
    const d = at(x, y + 1) === g ? cs : o + t;
    ctx.fillRect(x * cs + l, y * cs + o, r - l, t);
    ctx.fillRect(x * cs + o, y * cs + u, t, d - u);
  };
  const fresh: number[] = [];
  for (let i = 0; i < grid.length; i++) {
    const g = grid[i];
    if (!g || drawn[i] === g) continue;
    fresh.push(i);
    drawn[i] = g;
    ctx.fillStyle = soft[g - 1] ?? 'rgba(138, 144, 156, 0.28)';
    ctx.fillRect((i % v.w) * cs, Math.floor(i / v.w) * cs, cs, cs);
  }
  // Tubes for new cells, and re-joined tubes of their same-colour neighbours (tubes are opaque: overdraw is fine).
  const touched = new Set<number>();
  for (const i of fresh) {
    const x = i % v.w;
    const y = Math.floor(i / v.w);
    touched.add(i);
    if (x > 0 && grid[i - 1] === grid[i]) touched.add(i - 1);
    if (x < v.w - 1 && grid[i + 1] === grid[i]) touched.add(i + 1);
    if (y > 0 && grid[i - v.w] === grid[i]) touched.add(i - v.w);
    if (y < v.h - 1 && grid[i + v.w] === grid[i]) touched.add(i + v.w);
  }
  for (const i of touched) tubeAt(i % v.w, Math.floor(i / v.w));
  return { canvas, base, drawn };
}

let backdropCache: { key: string; canvas: HTMLCanvasElement } | null = null;

/** Arena floor (dot grid + border), cached per size: it never changes during a round. */
function backdrop(w: number, h: number, cs: number): HTMLCanvasElement | null {
  const key = `${w}x${h}@${cs}`;
  if (backdropCache?.key === key) return backdropCache.canvas;
  const c = document.createElement('canvas');
  const W = cs * w;
  const H = cs * h;
  const ctx = prepCanvas(c, W, H);
  if (!ctx) return null;
  ctx.fillStyle = cssVar('--surface-1', '#121419');
  ctx.fillRect(0, 0, W, H);
  // Faint grid dots every cell, stronger every 4.
  const dot = cssVar('--border', '#262a33');
  const dot2 = cssVar('--border-strong', '#363b47');
  if (cs >= 5) {
    for (let y = 1; y < h; y++) {
      for (let x = 1; x < w; x++) {
        const major = x % 4 === 0 && y % 4 === 0;
        ctx.fillStyle = major ? dot2 : dot;
        const s = major ? 2 : 1;
        ctx.fillRect(x * cs - s / 2, y * cs - s / 2, s, s);
      }
    }
  }
  ctx.strokeStyle = cssVar('--accent', '#c66b3d');
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, W - 2, H - 2);
  backdropCache = { key, canvas: c };
  return c;
}

/** Tube segment from cell (x0,y0) centre to (x1,y1) (fractional) for the live head. */
function tube(ctx: CanvasRenderingContext2D, cs: number, color: string, x0: number, y0: number, x1: number, y1: number) {
  const t = Math.max(1, cs * 0.36);
  ctx.fillStyle = color;
  const ax = Math.min(x0, x1);
  const ay = Math.min(y0, y1);
  const w = Math.abs(x1 - x0) * cs;
  const h = Math.abs(y1 - y0) * cs;
  ctx.fillRect((ax + 0.5) * cs - t / 2, (ay + 0.5) * cs - t / 2, w + t, h + t);
}

/** A crashed rider: a small dim cross where they stopped. */
function wreck(ctx: CanvasRenderingContext2D, cs: number, x: number, y: number, color: string) {
  const cx = (x + 0.5) * cs;
  const cy = (y + 0.5) * cs;
  const s = Math.max(2, cs * 0.55);
  ctx.strokeStyle = withAlpha(color, 0.9);
  ctx.lineWidth = Math.max(1.5, cs * 0.22);
  ctx.beginPath();
  ctx.moveTo(cx - s, cy - s);
  ctx.lineTo(cx + s, cy + s);
  ctx.moveTo(cx + s, cy - s);
  ctx.lineTo(cx - s, cy + s);
  ctx.stroke();
}
