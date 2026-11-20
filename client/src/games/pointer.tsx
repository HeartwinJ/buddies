/**
 * Live pointers: see where the other player is pointing on a shared board.
 *
 * Adopting it in a board game is one hook call plus a ref on the board element:
 *
 *   const boardRef = useRef<HTMLDivElement>(null);
 *   const pointers = useSharedPointer(boardRef, { active: myTurn, from: view.seats[view.turn] });
 *   return <>…<div ref={boardRef}>{cells}</div>{pointers}…</>;
 *
 * - `active`: share *your* pointer only while this is true (usually "it's my turn"). Turning it off hides it.
 * - `from`: only show this player's pointer (usually the player to move). Omit to show everyone else's.
 * - `surface`: name of the board (default 'board'). Use player-specific names when the same board is drawn in
 *   different places for different players (Sea Battle shares 'sea:<owner id>' from the enemy grid and shows
 *   'sea:<my id>' over your own fleet), or use separate send/receive pieces: usePointerSend + <RemotePointers>.
 * - `flip`: the board is drawn rotated 180° for this player (Checkers / Mancala seat 1). Applied on both ends.
 * - Mark cells with `data-ptr="<key>"` (a stable, player-independent key such as the cell index) to share the
 *   hovered cell: the pointer then lands on the same cell on every screen size/layout and the cell gets a soft
 *   outline. Without it the position is relative to the board element (fine for fixed-aspect boards).
 * - `keyAt(x, y)`: for drawn boards without cell elements (nearest line in Dots, nearest point in Gomoku), return
 *   the hovered key for a client position yourself (null for none). Read the other players' keys back with
 *   useRemoteHover() and draw the highlight inside your board, in their colour.
 *
 * - Surfaces that aren't laid out as DOM (the jigsaw's camera-driven canvas) share through createPointerSender
 *   with positions they map onto 0..1 themselves, and show others with <RemotePointers project={…}>, which maps
 *   them back to the screen every frame (so pointers stay put on the table while you pan and zoom).
 *
 * Mouse pointers follow the mouse (~16 Hz, interpolated on the receiving side); touch/pen shows the last
 * pressed spot with a ring. Positions are relayed by the server without touching game state (`pointer:move`,
 * throttled per player in Room.pointer), so only share surfaces whose pointer position reveals nothing hidden.
 */
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { PointerMsg, PointerRelay } from '../../../shared/protocol.ts';
import { onPointer, sendPointer, useNet } from '../net.ts';
import './pointer.css';

const SEND_MS = 60; // ≈16 Hz; the server relays at most one move per 40 ms per player

export interface SharedPointerOptions {
  surface?: string;
  active: boolean;
  from?: string;
  flip?: boolean;
  keyAt?: (clientX: number, clientY: number) => string | null;
}

// ---------- remote pointer store ----------

interface Remote extends PointerRelay {
  /** Bumped on every tap so the ring animation replays. */
  seq: number;
  /** When it last moved (performance.now()). */
  at: number;
}
let remotes = new Map<string, Remote>();
const listeners = new Set<() => void>();
onPointer((p) => {
  const next = new Map(remotes);
  if (p.pos) next.set(p.p, { ...p, seq: (remotes.get(p.p)?.seq ?? 0) + (p.tap ? 1 : 0), at: performance.now() });
  else next.delete(p.p);
  remotes = next;
  listeners.forEach((l) => l());
});
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

// Last known mouse position, so a pointer already resting on the board is shared as soon as a turn starts.
let lastMouse: { x: number; y: number } | null = null;
if (typeof window !== 'undefined') {
  window.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse') lastMouse = { x: e.clientX, y: e.clientY };
  }, { passive: true });
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const round4 = (v: number) => Math.round(v * 10000) / 10000;

/** The cell (data-ptr element) under a point inside `board`, if any. */
function cellAt(board: Element, target: EventTarget | null): Element | null {
  const cell = target instanceof Element ? target.closest('[data-ptr]') : null;
  return cell && board.contains(cell) && cell !== board ? cell : null;
}

// ---------- sending ----------

/**
 * A throttled pointer channel for one surface: `move` sends at most one position per `ms` (keeping the latest as a
 * trailing update; taps go out at once), `hide` withdraws it. For code that works out positions itself (the
 * jigsaw maps its world coordinates onto the table); boards made of DOM elements use usePointerSend.
 */
export function createPointerSender(surface: string, ms = SEND_MS) {
  let pending: PointerMsg | null = null;
  let sentAt = 0;
  let timer: number | undefined;
  let shown = false;

  const flush = () => {
    timer = undefined;
    if (!pending) return;
    sentAt = performance.now();
    sendPointer(pending);
    pending = null;
    shown = true;
  };
  return {
    /** Share `pos` (0..1 on the surface, optionally within cell `c`; `k`: a game-computed hover key). */
    move(pos: [number, number], { c, k, tap = false }: { c?: string; k?: string; tap?: boolean } = {}) {
      const m: PointerMsg = { s: surface, pos: [round4(clamp01(pos[0])), round4(clamp01(pos[1]))] };
      if (c) m.c = c;
      if (k) m.k = k;
      if (tap) m.tap = true;
      pending = m;
      const wait = ms - (performance.now() - sentAt);
      if (tap || wait <= 0) {
        clearTimeout(timer);
        flush();
      } else if (timer === undefined) timer = window.setTimeout(flush, wait);
    },
    hide() {
      clearTimeout(timer);
      timer = undefined;
      pending = null;
      if (shown) sendPointer({ s: surface, pos: null });
      shown = false;
    },
  };
}

/** Shares your pointer over `ref` while `active` (see the file comment). */
export function usePointerSend(ref: RefObject<Element | null>, { surface = 'board', active, flip = false, keyAt }: SharedPointerOptions) {
  const keyAtRef = useRef(keyAt);
  keyAtRef.current = keyAt;
  useEffect(() => {
    const board = ref.current;
    if (!board || !active) return;
    const out = createPointerSender(surface);
    const hide = () => out.hide();
    const share = (x: number, y: number, target: EventTarget | null, tap: boolean) => {
      const cell = cellAt(board, target);
      const box = (cell ?? board).getBoundingClientRect();
      if (!box.width || !box.height) return;
      let px = (x - box.left) / box.width;
      let py = (y - box.top) / box.height;
      if (flip) [px, py] = [1 - px, 1 - py];
      out.move([px, py], { c: cell?.getAttribute('data-ptr') ?? undefined, k: keyAtRef.current?.(x, y) ?? undefined, tap });
    };

    // Listen on the window and hit-test the board: disabled cells may not get pointer events of their own.
    const inside = (x: number, y: number) => {
      const r = board.getBoundingClientRect();
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      if (inside(e.clientX, e.clientY)) share(e.clientX, e.clientY, document.elementFromPoint(e.clientX, e.clientY), false);
      else hide();
    };
    const onDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' || !inside(e.clientX, e.clientY)) return;
      share(e.clientX, e.clientY, document.elementFromPoint(e.clientX, e.clientY), true);
    };
    const onOut = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && !e.relatedTarget) hide(); // left the window
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerdown', onDown, { passive: true, capture: true });
    document.addEventListener('pointerout', onOut);
    window.addEventListener('blur', hide);
    // Already hovering the board when the turn starts? Share that right away.
    if (lastMouse && inside(lastMouse.x, lastMouse.y)) {
      share(lastMouse.x, lastMouse.y, document.elementFromPoint(lastMouse.x, lastMouse.y), false);
    }
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerdown', onDown, { capture: true });
      document.removeEventListener('pointerout', onOut);
      window.removeEventListener('blur', hide);
      hide();
    };
  }, [ref, surface, active, flip]);
}

// ---------- showing ----------

/** Other players' pointers on `surface` (only `from`'s, if given) that should be shown to you. */
function useVisible(surface: string, from: string | undefined) {
  const all = useSyncExternalStore(subscribe, () => remotes);
  const { room } = useNet();
  return [...all.values()].filter((r) => {
    if (r.s !== surface || !r.pos || r.p === room?.you || (from !== undefined && r.p !== from)) return false;
    return !!room?.players.find((p) => p.id === r.p)?.connected;
  });
}

/** The keys other players are hovering (from their `keyAt`), with their colours, to highlight on your board. */
export function useRemoteHover({ surface = 'board', from }: { surface?: string; from?: string } = {}) {
  const { room } = useNet();
  return useVisible(surface, from).flatMap((r) =>
    r.k ? [{ key: r.k, color: room?.players.find((p) => p.id === r.p)?.color ?? '#888' }] : [],
  );
}

/** Maps a surface position (0..1) to a viewport point (client px), or null when it is off-screen. */
export type PointerProjection = (pos: [number, number]) => [number, number] | null;

/** Draws other players' pointers for `surface` over the `target` element (see the file comment). */
export function RemotePointers({
  target,
  surface = 'board',
  from,
  flip = false,
  project,
  idleMs,
  layerClass,
}: {
  /** The board element; not needed with `project`. */
  target?: RefObject<Element | null>;
  surface?: string;
  from?: string;
  flip?: boolean;
  /**
   * Place pointers yourself instead of over `target` (e.g. a canvas with a camera). Called every frame, so the
   * pointers follow panning and zooming; movement is smoothed in surface space.
   */
  project?: PointerProjection;
  /** Fade out pointers that haven't moved for this long (ms). */
  idleMs?: number;
  /** Extra class on the overlay layer (e.g. to stack it under a game's own toolbars). */
  layerClass?: string;
}) {
  const { room } = useNet();
  const visible = useVisible(surface, from);

  // Positions are applied every animation frame (boards move with layout/scroll; mouse moves are smoothed).
  const nodes = useRef(new Map<string, { root: HTMLElement | null; cell: HTMLElement | null }>());
  const shown = useRef(new Map<string, { x: number; y: number }>());
  const latest = useRef({ visible, flip, project, idleMs });
  latest.current = { visible, flip, project, idleMs };
  const [layer, setLayer] = useState<HTMLElement | null>(null);
  const any = visible.length > 0;

  useEffect(() => {
    if (!any) {
      shown.current.clear();
      return;
    }
    let raf = 0;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const board = target?.current ?? null;
      const { visible, flip, project, idleMs } = latest.current;
      const now = performance.now();
      for (const r of visible) {
        const n = nodes.current.get(r.p);
        if (!n?.root || !r.pos) continue;
        if (project) {
          // Smooth in surface space, then place: stays on the same spot of the surface while the view moves.
          const age = now - r.at;
          const alpha = !idleMs || age < idleMs - 600 ? 1 : Math.max(0, (idleMs - age) / 600);
          const prev = shown.current.get(r.p);
          const [x, y] = r.pos;
          const s = !prev || r.tap ? { x, y } : { x: prev.x + (x - prev.x) * 0.35, y: prev.y + (y - prev.y) * 0.35 };
          shown.current.set(r.p, s);
          const at = alpha > 0 ? project([s.x, s.y]) : null;
          n.root.style.visibility = at ? '' : 'hidden';
          n.root.style.opacity = alpha < 1 ? String(alpha) : '';
          if (at) n.root.style.transform = `translate(${at[0]}px, ${at[1]}px)`;
          continue;
        }
        const cell = r.c && board ? board.querySelector(`[data-ptr="${CSS.escape(r.c)}"]`) : null;
        const box = board && (cell || !r.c) ? (cell ?? board).getBoundingClientRect() : null;
        if (!box || !box.width) {
          n.root.style.visibility = 'hidden';
          continue;
        }
        let [x, y] = r.pos;
        if (flip) [x, y] = [1 - x, 1 - y];
        const tx = box.left + x * box.width;
        const ty = box.top + y * box.height;
        const prev = shown.current.get(r.p);
        const pos = !prev || r.tap ? { x: tx, y: ty } : { x: prev.x + (tx - prev.x) * 0.35, y: prev.y + (ty - prev.y) * 0.35 };
        shown.current.set(r.p, pos);
        n.root.style.visibility = '';
        n.root.style.transform = `translate(${pos.x}px, ${pos.y}px)`;
        if (n.cell) {
          if (cell) {
            n.cell.style.display = '';
            n.cell.style.transform = `translate(${box.left}px, ${box.top}px)`;
            n.cell.style.width = `${box.width}px`;
            n.cell.style.height = `${box.height}px`;
          } else n.cell.style.display = 'none';
        }
      }
      for (const id of shown.current.keys()) if (!visible.some((r) => r.p === id)) shown.current.delete(id);
    };
    frame();
    return () => cancelAnimationFrame(raf);
  }, [any, target]);

  useEffect(() => {
    const el = document.createElement('div');
    el.className = layerClass ? `ptr-layer ${layerClass}` : 'ptr-layer';
    el.setAttribute('aria-hidden', 'true');
    document.body.appendChild(el);
    setLayer(el);
    return () => el.remove();
  }, [layerClass]);

  if (!layer) return null;
  return createPortal(
    visible.map((r) => {
      const p = room?.players.find((x) => x.id === r.p);
      const set = (k: 'root' | 'cell') => (el: HTMLElement | null) => {
        const n = nodes.current.get(r.p) ?? { root: null, cell: null };
        n[k] = el;
        nodes.current.set(r.p, n);
      };
      return (
        <div key={r.p} className="ptr-wrap" style={{ ['--pc' as string]: p?.color ?? '#888' }}>
          <div ref={set('cell')} className="ptr-cell" style={{ display: 'none' }} />
          <div ref={set('root')} className={`ptr ${r.tap ? 'tap' : 'mouse'}`} style={{ visibility: 'hidden' }}>
            {r.tap ? (
              <span key={r.seq} className="ptr-ring" />
            ) : (
              <svg className="ptr-arrow" viewBox="0 0 16 20" width="16" height="20">
                <path d="M1 1 L1 16 L5 12.5 L8 19 L10.5 18 L7.6 11.6 L13 11.6 Z" />
              </svg>
            )}
            <span className="ptr-name">{p?.name ?? '?'}</span>
          </div>
        </div>
      );
    }),
    layer,
  );
}

/**
 * Shares your pointer over `ref` while `opts.active` and shows the others' pointers over the same element.
 * Returns the overlay to render anywhere in the component (it is portalled to a fixed layer).
 */
export function useSharedPointer(ref: RefObject<Element | null>, opts: SharedPointerOptions): ReactNode {
  usePointerSend(ref, opts);
  return <RemotePointers target={ref} surface={opts.surface} from={opts.from} flip={opts.flip} />;
}
