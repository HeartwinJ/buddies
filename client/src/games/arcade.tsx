/**
 * Shared bits for the real-time arcade games (Light Trails, Blast Zone): a requestAnimationFrame loop,
 * element size tracking, keyboard direction mapping, an on-screen d-pad, a round scoreboard and the
 * countdown / round-result overlay.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { RoomView } from '../../../shared/protocol.ts';
import './arcade.css';

/** Runs `cb(now)` on every animation frame while mounted. The latest `cb` is always used. */
export function useFrame(cb: (now: number) => void) {
  const ref = useRef(cb);
  ref.current = cb;
  useEffect(() => {
    let id = 0;
    const loop = (t: number) => {
      ref.current(t);
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, []);
}

/** Content-box size of an element (0×0 until measured). */
export function useSize(ref: RefObject<HTMLElement | null>): { w: number; h: number } {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setSize((s) => (Math.abs(s.w - r.width) < 0.5 && Math.abs(s.h - r.height) < 0.5 ? s : { w: r.width, h: r.height }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/** True when a key event comes from a text field (the chat box), so game keys don't steal typing. */
export function fromTextField(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  if (!t || !t.tagName) return false;
  return t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT';
}

/** Arrow keys and WASD (by physical key, so it works on any layout) → 0 up, 1 right, 2 down, 3 left. */
export function keyDir(e: KeyboardEvent): 0 | 1 | 2 | 3 | null {
  switch (e.key) {
    case 'ArrowUp':
      return 0;
    case 'ArrowRight':
      return 1;
    case 'ArrowDown':
      return 2;
    case 'ArrowLeft':
      return 3;
  }
  switch (e.code) {
    case 'KeyW':
      return 0;
    case 'KeyD':
      return 1;
    case 'KeyS':
      return 2;
    case 'KeyA':
      return 3;
  }
  return null;
}

const ARROWS = ['▲', '▶', '▼', '◀'];
const DIR_NAMES = ['Up', 'Right', 'Down', 'Left'];

/**
 * On-screen d-pad. `onPress(dir)` fires on pointer-down (instant, for a speed game); `onRelease(dir)`
 * when that finger lifts / leaves the button (for hold-to-move games). `center` fills the middle cell.
 */
export function DPad({
  onPress,
  onRelease,
  disabled,
  center,
  className = '',
}: {
  onPress: (dir: 0 | 1 | 2 | 3) => void;
  onRelease?: (dir: 0 | 1 | 2 | 3) => void;
  disabled?: boolean;
  center?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`arc-dpad ${className}`} role="group" aria-label="Direction pad">
      {([0, 3, 1, 2] as const).map((d) => (
        <button
          key={d}
          type="button"
          className={`arc-dpad-btn arc-d${d}`}
          aria-label={DIR_NAMES[d]}
          disabled={disabled}
          onPointerDown={(e) => {
            e.preventDefault();
            (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
            onPress(d);
          }}
          onPointerUp={() => onRelease?.(d)}
          onPointerCancel={() => onRelease?.(d)}
          onLostPointerCapture={() => onRelease?.(d)}
          onContextMenu={(e) => e.preventDefault()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onPress(d);
            }
          }}
          onKeyUp={(e) => {
            if (e.key === 'Enter' || e.key === ' ') onRelease?.(d);
          }}
        >
          <span aria-hidden>{ARROWS[d]}</span>
        </button>
      ))}
      {center && <div className="arc-dpad-center">{center}</div>}
    </div>
  );
}

export interface ScoreEntry {
  id: string;
  wins: number;
  /** Still in the current round. */
  alive: boolean;
  /** Riding / playing this round (false = waiting for the next round). */
  inRound: boolean;
  away?: boolean;
}

/** Row of player chips with round-win pips, for "first to N" arcade matches. */
export function ArcadeScores({ entries, target, room, me }: { entries: ScoreEntry[]; target: number; room: RoomView; me: string }) {
  return (
    <ol className="arc-scores" aria-label="Round wins">
      {entries.map((e) => {
        const p = room.players.find((x) => x.id === e.id);
        const name = p?.name ?? '?';
        const state = !e.inRound ? 'waiting' : e.alive ? 'alive' : 'out';
        return (
          <li
            key={e.id}
            className={`arc-score ${state}${e.id === me ? ' me' : ''}${e.away ? ' away' : ''}`}
            style={{ ['--pc' as string]: p?.color ?? '#888' }}
            title={`${name}: ${e.wins} round win${e.wins === 1 ? '' : 's'}${state === 'out' ? ' (out this round)' : state === 'waiting' ? ' (joins next round)' : ''}`}
          >
            <span className="arc-dot" aria-hidden />
            <span className="arc-name">
              {name}
              {e.id === me && <span className="arc-you"> (you)</span>}
            </span>
            {target > 1 ? (
              <span className="arc-pips" aria-label={`${e.wins} of ${target}`}>
                {Array.from({ length: target }, (_, i) => (
                  <i key={i} className={i < e.wins ? 'on' : ''} />
                ))}
              </span>
            ) : (
              e.wins > 0 && <span className="arc-wins">{e.wins}</span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** Centered overlay on the arena: a big countdown number or a round result. */
export function ArcadeOverlay({ children, tone = 'plain' }: { children: ReactNode; tone?: 'plain' | 'count' }) {
  return (
    <div className={`arc-overlay ${tone}`} aria-live="polite">
      <div className="arc-overlay-card">{children}</div>
    </div>
  );
}

/** Reads a CSS custom property (e.g. '--surface-1') from the document, with a fallback for tests. */
export function cssVar(name: string, fallback: string): string {
  if (typeof document === 'undefined') return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

/** Hex colour → rgba() string with alpha (accepts #rgb / #rrggbb; anything else is returned as is). */
export function withAlpha(color: string, a: number): string {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return color;
  let h = m[1];
  if (h.length === 3) h = h.replace(/./g, (c) => c + c);
  const n = parseInt(h, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

/** Sizes a canvas for crisp drawing at the device pixel ratio; returns the 2D context scaled to CSS px. */
export function prepCanvas(canvas: HTMLCanvasElement, w: number, h: number): CanvasRenderingContext2D | null {
  const dpr = Math.min(3, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
  const pw = Math.max(1, Math.round(w * dpr));
  const ph = Math.max(1, Math.round(h * dpr));
  if (canvas.width !== pw) canvas.width = pw;
  if (canvas.height !== ph) canvas.height = ph;
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  const ctx = canvas.getContext('2d');
  ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

/** Whether this device is primarily touch (show on-screen controls). */
export function useCoarsePointer(): boolean {
  const q = '(pointer: coarse)';
  const get = () => typeof window !== 'undefined' && !!window.matchMedia?.(q).matches;
  const [coarse, setCoarse] = useState(get);
  useEffect(() => {
    const mq = window.matchMedia?.(q);
    if (!mq) return;
    const on = () => setCoarse(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return coarse;
}
