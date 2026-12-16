import { useEffect, useRef } from 'react';
import { BZ_FUSE, BZ_SPEED, type BzPlayerView, type BzView, type Dir } from '../../../shared/games/blastzone.ts';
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
import './blastzone.css';

const ITEM_ICON: Record<string, string> = { b: '💣', r: '🔥', s: '👟' };

interface Track {
  fx: number;
  fy: number;
  tx: number;
  ty: number;
  start: number;
  dur: number;
}

interface Anim {
  view: BzView;
  recv: number;
  tracks: Map<string, Track>;
  /** performance.now() when each player was seen dying (for the fade-out). */
  died: Map<string, number>;
  layer: HTMLCanvasElement | null;
  layerFor: string;
  /** Explosion flashes: cell → when it started. */
  booms: Map<number, number>;
}

const lerpTrack = (t: Track, now: number) => {
  const k = t.dur <= 0 ? 1 : Math.min(1, Math.max(0, (now - t.start) / t.dur));
  return { x: t.fx + (t.tx - t.fx) * k, y: t.fy + (t.ty - t.fy) * k };
};

export function BlastZone({ view, room, me, send }: GameProps<BzView>) {
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const size = useSize(stageRef);
  const coarse = useCoarsePointer();
  const colorOf = (id: string) => room.players.find((p) => p.id === id)?.color ?? '#8a909c';
  const nameOf = (id: string) => room.players.find((p) => p.id === id)?.name ?? '?';

  const mine = view.players.find((p) => p.id === me);
  const playing = !!mine && mine.slot >= 0;
  const live = view.phase === 'play' || view.phase === 'countdown';
  const canAct = playing && mine.alive && live;

  const cs = size.w && size.h ? Math.max(8, Math.min(56, Math.floor(Math.min((size.w - 4) / view.w, (size.h - 4) / view.h)))) : 0;
  const W = cs * view.w;
  const H = cs * view.h;

  const anim = useRef<Anim>({ view, recv: 0, tracks: new Map(), died: new Map(), layer: null, layerFor: '', booms: new Map() });

  // ---- a new tick: start movement tweens, spot explosions / deaths / pick-ups ----
  useEffect(() => {
    const a = anim.current;
    const old = a.view;
    const now = performance.now();
    const sameRound = old.round === view.round && old !== view;
    for (const p of view.players) {
      const tr = a.tracks.get(p.id);
      const cur = tr ? lerpTrack(tr, now) : { x: p.x, y: p.y };
      const jump = Math.abs(cur.x - p.x) + Math.abs(cur.y - p.y);
      if (!tr || !sameRound || jump > 1.5) {
        a.tracks.set(p.id, { fx: p.x, fy: p.y, tx: p.x, ty: p.y, start: now, dur: 0 });
      } else if (tr.tx !== p.x || tr.ty !== p.y) {
        a.tracks.set(p.id, { fx: cur.x, fy: cur.y, tx: p.x, ty: p.y, start: now, dur: (100 / (BZ_SPEED[p.speed] ?? BZ_SPEED[0])) * view.ms * 0.95 });
      }
      if (!p.alive && p.slot >= 0 && !a.died.has(p.id)) a.died.set(p.id, sameRound ? now : now - 10_000);
      if (p.alive) a.died.delete(p.id);
    }
    if (sameRound) {
      const before = new Set(old.flames);
      const fresh = view.flames.filter((c) => !before.has(c) || old.bombs.some(([x, y]) => y * view.w + x === c));
      const boomed = old.bombs.length > 0 && fresh.length > 0;
      for (const c of fresh) a.booms.set(c, now);
      const me0 = old.players.find((p) => p.id === me);
      const me1 = view.players.find((p) => p.id === me);
      if (me0?.alive && me1 && !me1.alive) play('lose');
      else if (boomed) play('capture');
      if (me0 && me1 && me1.cap + me1.range + me1.speed > me0.cap + me0.range + me0.speed) play('snap');
    }
    a.view = view;
    a.recv = now;
  }, [view, me]);

  // ---- draw ----
  const colorKey = room.players.map((p) => p.color).join();
  useFrame((now) => {
    const canvas = canvasRef.current;
    const a = anim.current;
    if (!canvas || !cs) return;
    const v = a.view;
    const ctx = prepCanvas(canvas, W, H);
    if (!ctx) return;
    const key = `${v.grid}:${cs}`;
    if (a.layerFor !== key) {
      a.layer = buildLayer(a.layer, v, cs);
      a.layerFor = key;
    }
    ctx.clearRect(0, 0, W, H);
    if (a.layer) ctx.drawImage(a.layer, 0, 0, W, H);
    const slotColor: string[] = [];
    for (const p of v.players) if (p.slot >= 0) slotColor[p.slot] = colorOf(p.id);
    const sinceTick = Math.min(1, (now - a.recv) / v.ms);

    // Flames (once the round is over they die down instead of freezing on screen).
    const settle = v.phase === 'play' ? 1 : Math.max(0, 1 - (now - a.recv) / 600);
    const flameSet = new Set(v.flames);
    if (settle > 0) for (const c of v.flames) {
      const x = c % v.w;
      const y = Math.floor(c / v.w);
      const started = a.booms.get(c) ?? now - 200;
      const age = Math.min(1, (now - started) / 480);
      const flick = 0.85 + 0.15 * Math.sin(now / 45 + c);
      drawFlame(ctx, cs, x, y, flameSet, v.w, age, flick * settle);
    }
    for (const [c, t] of a.booms) if (now - t > 700) a.booms.delete(c);

    // Bombs: pulse faster as the fuse runs down.
    for (const [x, y, fuse, slot] of v.bombs) {
      const left = Math.max(0, fuse - sinceTick) / BZ_FUSE;
      const rate = 3 + (1 - left) * 14;
      const pulse = 1 + 0.08 * Math.sin((now / 1000) * rate * Math.PI);
      drawBomb(ctx, cs, x, y, pulse, slotColor[slot] ?? '#888', left, now);
    }

    // Players.
    for (const p of v.players) {
      if (p.slot < 0) continue;
      const tr = a.tracks.get(p.id);
      const pos = tr ? lerpTrack(tr, now) : { x: p.x, y: p.y };
      const color = slotColor[p.slot];
      if (!p.alive) {
        const t0 = a.died.get(p.id) ?? now;
        const k = Math.min(1, (now - t0) / 700);
        if (k >= 1) continue;
        drawPlayer(ctx, cs, pos.x, pos.y - k * 0.6, color, p.face, 1 - k, false, now);
        continue;
      }
      drawPlayer(ctx, cs, pos.x, pos.y, color, p.face, 1, p.id === me && v.phase === 'countdown', now);
    }
  });

  // ---- input ----
  const held = useRef<Dir[]>([]);
  const sendMove = (d: Dir | -1) => {
    if (canActRef.current) void send({ type: 'move', dir: d });
  };
  const press = (d: Dir) => {
    held.current = [d, ...held.current.filter((x) => x !== d)];
    sendMove(d);
  };
  const release = (d: Dir) => {
    if (!held.current.includes(d)) return;
    held.current = held.current.filter((x) => x !== d);
    sendMove(held.current[0] ?? -1);
  };
  const bomb = () => {
    if (!canActRef.current || view.phase !== 'play') return;
    play('click');
    void send({ type: 'bomb' });
  };
  const canActRef = useRef(canAct);
  canActRef.current = canAct;
  const handlers = useRef({ press, release, bomb });
  handlers.current = { press, release, bomb };
  useEffect(() => {
    const isBombKey = (e: KeyboardEvent) => e.code === 'Space' || e.key === 'Enter' || e.code === 'KeyX' || e.code === 'KeyE';
    const down = (e: KeyboardEvent) => {
      // An on-screen control that already handled the key (Enter/Space on the bomb button or d-pad) wins.
      if (e.defaultPrevented || fromTextField(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      const d = keyDir(e);
      if (d != null) {
        e.preventDefault();
        if (!e.repeat) handlers.current.press(d);
      } else if (isBombKey(e)) {
        e.preventDefault();
        if (!e.repeat) handlers.current.bomb();
      }
    };
    const up = (e: KeyboardEvent) => {
      const d = keyDir(e);
      if (d != null) handlers.current.release(d);
    };
    const blur = () => {
      if (!held.current.length) return;
      held.current = [];
      if (canActRef.current) void send({ type: 'move', dir: -1 });
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // A new round: forget held keys.
  useEffect(() => {
    held.current = [];
  }, [view.round]);

  // ---- sounds & timers ----
  const left = useCountdown(view.phase === 'countdown' ? view.deadline : null);
  const secs = left == null ? null : Math.max(1, Math.ceil(left / 1000));
  useMoveSound(view.phase === 'countdown' ? `${view.round}:${secs}` : null, view.phase === 'countdown' ? 'click' : null);
  const roundSound = view.phase === 'play' ? 'turn' : view.phase === 'roundover' ? (view.roundWinner === me ? 'win' : view.roundWinner ? 'move' : 'draw') : null;
  useMoveSound(`${view.round}:${view.phase}`, roundSound);

  const closeIn = Math.max(0, Math.ceil(((view.shrinkAt - view.t) * view.ms) / 1000));
  const closing = view.phase === 'play' && view.t >= view.shrinkAt;
  const clock = `${Math.floor(closeIn / 60)}:${String(closeIn % 60).padStart(2, '0')}`;

  let overlay = null;
  if (view.phase === 'countdown' || view.phase === 'intro') {
    overlay = (
      <ArcadeOverlay tone="count">
        <div className="arc-overlay-sub">Round {view.round + 1}</div>
        <div className="arc-overlay-big" key={secs ?? 'x'}>
          {secs ?? '…'}
        </div>
        {playing && (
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
          {w ? (w === me ? 'You win the round!' : `${nameOf(w)} wins the round`) : 'Nobody survived'}
        </div>
        {view.target > 1 && <div className="arc-overlay-sub">First to {view.target} takes the match</div>}
      </ArcadeOverlay>
    );
  }

  let status: string;
  if (!mine) status = 'You’re watching';
  else if (!playing) status = view.phase === 'done' ? 'Match over' : 'You joined mid-match — you’ll play from the next round';
  else if (view.phase === 'done') status = 'Match over';
  else if (!mine.alive && view.phase === 'play') status = 'You’re out — watching the rest of the round';
  else status = coarse ? '' : 'Arrows / WASD to move · Space to drop a bomb';

  const scores = view.players.filter((p) => !p.left).map((p) => ({ id: p.id, wins: p.wins, alive: p.alive, inRound: p.slot >= 0, away: p.away }));
  const showPad = coarse || (size.w > 0 && size.w < 560);

  return (
    <div className={`bz${showPad ? ' bz-touch' : ''}`}>
      <div className="bz-head">
        <ArcadeScores entries={scores} target={view.target} room={room} me={me} />
      </div>
      <div className="bz-bar">
        {playing && mine && <Stats p={mine} />}
        <span className={`bz-clock${closing ? ' closing' : ''}`} role="timer" aria-label={closing ? 'The arena is closing in' : `Arena closes in ${clock}`}>
          {closing ? 'Arena closing!' : view.phase === 'play' ? `Closes in ${clock}` : ''}
        </span>
      </div>
      <div className="bz-stage" ref={stageRef}>
        <div className="bz-arena" style={{ width: W || undefined, height: H || undefined }}>
          <canvas ref={canvasRef} className="bz-canvas" role="img" aria-label={`Arena, ${view.players.filter((p) => p.alive).length} players standing`} />
          {overlay}
        </div>
      </div>
      <div className="bz-foot">
        {status && (
          <p className="bz-status" role="status">
            {status}
          </p>
        )}
        {showPad && playing && view.phase !== 'done' && (
          <div className="bz-controls">
            <DPad onPress={press} onRelease={release} disabled={!canAct} className="bz-pad" />
            <button
              type="button"
              className="bz-bomb-btn"
              aria-label="Drop a bomb"
              disabled={!canAct || view.phase !== 'play'}
              onPointerDown={(e) => {
                e.preventDefault();
                bomb();
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  bomb();
                }
              }}
              onContextMenu={(e) => e.preventDefault()}
            >
              <span aria-hidden>💣</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
BlastZone.fullBleed = true;

function Stats({ p }: { p: BzPlayerView }) {
  return (
    <span className="bz-stats" aria-label={`Bombs ${p.cap}, blast ${p.range}, speed ${p.speed + 1}`}>
      <span title="Bombs at once">
        {ITEM_ICON.b} {p.cap}
      </span>
      <span title="Blast range">
        {ITEM_ICON.r} {p.range}
      </span>
      <span title="Speed">
        {ITEM_ICON.s} {p.speed + 1}
      </span>
    </span>
  );
}

// ---------- drawing ----------

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Static layer: floor, pillars, closing walls, crates and power-ups (redrawn when the grid changes). */
function buildLayer(reuse: HTMLCanvasElement | null, v: BzView, cs: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const c = reuse ?? document.createElement('canvas');
  const W = cs * v.w;
  const H = cs * v.h;
  const ctx = prepCanvas(c, W, H);
  if (!ctx) return c;
  const floorA = cssVar('--surface-1', '#121419');
  const floorB = cssVar('--surface-2', '#191c22');
  const pillar = cssVar('--surface-3', '#22252d');
  const edge = cssVar('--border-strong', '#363b47');
  const danger = cssVar('--danger', '#ff5c7a');
  const accent = cssVar('--accent', '#c66b3d');
  for (let y = 0; y < v.h; y++) {
    for (let x = 0; x < v.w; x++) {
      const ch = v.grid[y * v.w + x];
      const px = x * cs;
      const py = y * cs;
      ctx.fillStyle = (x + y) % 2 ? floorA : floorB;
      ctx.fillRect(px, py, cs, cs);
      if (ch === '#') {
        ctx.fillStyle = pillar;
        roundRect(ctx, px + 1, py + 1, cs - 2, cs - 2, cs * 0.14);
        ctx.fill();
        ctx.fillStyle = edge;
        ctx.fillRect(px + cs * 0.12, py + 1, cs * 0.76, Math.max(1, cs * 0.08));
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.fillRect(px + 2, py + cs - Math.max(2, cs * 0.12), cs - 4, Math.max(1, cs * 0.1));
      } else if (ch === 'W') {
        ctx.fillStyle = withAlpha(danger, 0.35);
        roundRect(ctx, px + 1, py + 1, cs - 2, cs - 2, cs * 0.12);
        ctx.fill();
        ctx.strokeStyle = withAlpha(danger, 0.7);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(px + cs * 0.2, py + cs * 0.8);
        ctx.lineTo(px + cs * 0.8, py + cs * 0.2);
        ctx.stroke();
      } else if (ch === 'x') {
        const i = cs * 0.08;
        ctx.fillStyle = '#6b4a33';
        roundRect(ctx, px + i, py + i, cs - 2 * i, cs - 2 * i, cs * 0.1);
        ctx.fill();
        ctx.strokeStyle = withAlpha(accent, 0.75);
        ctx.lineWidth = Math.max(1, cs * 0.06);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(0,0,0,0.35)';
        ctx.beginPath();
        ctx.moveTo(px + i * 2, py + cs / 2);
        ctx.lineTo(px + cs - i * 2, py + cs / 2);
        ctx.moveTo(px + cs * 0.3, py + i * 2);
        ctx.lineTo(px + cs * 0.3, py + cs / 2);
        ctx.moveTo(px + cs * 0.68, py + cs / 2);
        ctx.lineTo(px + cs * 0.68, py + cs - i * 2);
        ctx.stroke();
      } else if (ITEM_ICON[ch]) {
        ctx.fillStyle = withAlpha(accent, 0.22);
        ctx.strokeStyle = accent;
        ctx.lineWidth = Math.max(1, cs * 0.05);
        roundRect(ctx, px + cs * 0.12, py + cs * 0.12, cs * 0.76, cs * 0.76, cs * 0.2);
        ctx.fill();
        ctx.stroke();
        ctx.font = `${Math.round(cs * 0.5)}px system-ui, "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(ITEM_ICON[ch], px + cs / 2, py + cs * 0.54);
      }
    }
  }
  return c;
}

function drawFlame(ctx: CanvasRenderingContext2D, cs: number, x: number, y: number, set: Set<number>, w: number, age: number, flick: number) {
  const c = y * w + x;
  const horiz = set.has(c - 1) || set.has(c + 1);
  const vert = set.has(c - w) || set.has(c + w);
  const cx = (x + 0.5) * cs;
  const cy = (y + 0.5) * cs;
  const fade = (1 - age * 0.35) * Math.min(1, flick);
  const thick = cs * (0.78 - age * 0.18) * flick;
  ctx.save();
  ctx.globalAlpha = fade;
  // Outer orange band, inner yellow core, white-hot centre.
  const bands: [string, number][] = [
    ['#e8622c', 1],
    ['#ffb43a', 0.62],
    ['#fff4c2', 0.28],
  ];
  for (const [col, k] of bands) {
    ctx.fillStyle = col;
    const t = thick * k;
    if (horiz || !vert) ctx.fillRect(x * cs, cy - t / 2, cs, t);
    if (vert || !horiz) ctx.fillRect(cx - t / 2, y * cs, t, cs);
  }
  ctx.restore();
}

function drawBomb(ctx: CanvasRenderingContext2D, cs: number, x: number, y: number, pulse: number, color: string, left: number, now: number) {
  const cx = (x + 0.5) * cs;
  const cy = (y + 0.55) * cs;
  const r = cs * 0.34 * pulse;
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath();
  ctx.ellipse(cx, (y + 0.88) * cs, r * 0.9, r * 0.28, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = left < 0.25 ? '#3a1d1d' : '#1d1f25';
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.5, cs * 0.07);
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.beginPath();
  ctx.arc(cx - r * 0.35, cy - r * 0.35, r * 0.22, 0, Math.PI * 2);
  ctx.fill();
  // Fuse + spark.
  const fx = cx + r * 0.55;
  const fy = cy - r * 0.95;
  ctx.strokeStyle = '#a9aeba';
  ctx.lineWidth = Math.max(1, cs * 0.05);
  ctx.beginPath();
  ctx.moveTo(cx + r * 0.3, cy - r * 0.8);
  ctx.quadraticCurveTo(fx, fy - r * 0.1, fx + r * 0.25, fy - r * 0.2);
  ctx.stroke();
  const s = cs * (0.08 + 0.05 * Math.abs(Math.sin(now / 60)));
  ctx.fillStyle = '#ffd46b';
  ctx.beginPath();
  ctx.arc(fx + r * 0.25, fy - r * 0.2, s, 0, Math.PI * 2);
  ctx.fill();
}

function drawPlayer(ctx: CanvasRenderingContext2D, cs: number, x: number, y: number, color: string, face: Dir, alpha: number, ring: boolean, now: number) {
  const cx = (x + 0.5) * cs;
  const cy = (y + 0.5) * cs;
  const r = cs * 0.36;
  ctx.save();
  ctx.globalAlpha = alpha;
  if (ring) {
    const p = 0.5 + 0.5 * Math.sin(now / 160);
    ctx.strokeStyle = withAlpha('#ffffff', 0.35 + 0.4 * p);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, cs * (0.62 + 0.12 * p), 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath();
  ctx.ellipse(cx, cy + r * 0.95, r * 0.85, r * 0.3, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.strokeStyle = 'rgba(0,0,0,0.45)';
  ctx.lineWidth = Math.max(1, cs * 0.05);
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  // Eyes look the way you're facing.
  const dx = [0, 1, 0, -1][face];
  const dy = [-1, 0, 1, 0][face];
  const ex = cx + dx * r * 0.32;
  const ey = cy + dy * r * 0.3 - r * 0.08;
  const sep = r * 0.34;
  for (const s of [-1, 1]) {
    const px = ex + (dy !== 0 ? s * sep : 0) + (dx !== 0 ? s * sep * 0.15 : 0);
    const py = ey + (dx !== 0 ? s * sep * 0.6 - sep * 0.2 : 0);
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(px, py, r * 0.22, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#111';
    ctx.beginPath();
    ctx.arc(px + dx * r * 0.08, py + dy * r * 0.08, r * 0.11, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

