import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../sound.ts', () => ({ play: vi.fn() }));

import type { GroupTuple, JigsawAction, JigsawView } from '../../../../shared/games/jigsaw.ts';
import { tableArea } from '../../../../shared/games/jigsaw.ts';
import type { Ack } from '../../../../shared/protocol.ts';
import { play } from '../../sound.ts';
import { JigsawEngine, type EngineHooks, type Player } from './engine.ts';
import { callsOf, ctxOf, FakeImage, installFakeCanvas, type FakeCtx } from './fakeCanvas.test.helpers.ts';

// ---------------------------------------------------------------- environment

let restoreCanvas: () => void;
beforeAll(() => {
  restoreCanvas = installFakeCanvas();
});
afterAll(() => restoreCanvas());

/** Controlled clock (performance.now) and animation frames. */
let clock = 1000;
/** Extra ms performance.now advances on every read (to exhaust the per-frame build budget). */
let drift = 0;
let rafCb: FrameRequestCallback | null = null;
const cancelRaf = vi.fn();
const ros: { cb: () => void; disconnect: ReturnType<typeof vi.fn> }[] = [];
let box = { left: 10, top: 20, width: 800, height: 600 };
const engines: JigsawEngine[] = [];

beforeEach(() => {
  clock = 1000;
  drift = 0;
  rafCb = null;
  box = { left: 10, top: 20, width: 800, height: 600 };
  FakeImage.all = [];
  ros.length = 0;
  cancelRaf.mockClear();
  vi.mocked(play).mockClear();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.spyOn(performance, 'now').mockImplementation(() => (clock += drift));
  vi.stubGlobal('Image', FakeImage);
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    rafCb = cb;
    return 7;
  });
  vi.stubGlobal('cancelAnimationFrame', cancelRaf);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      disconnect = vi.fn();
      constructor(public cb: () => void) {
        ros.push(this);
      }
      observe() {}
      unobserve() {}
    },
  );
});
afterEach(() => {
  for (const e of engines.splice(0)) e.dispose();
  document.body.innerHTML = '';
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Run one animation frame `dt` ms after the previous one. */
function frame(dt = 16) {
  clock += dt;
  const cb = rafCb!;
  cb(clock);
}
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

// ---------------------------------------------------------------- fixtures

const P1: Player = { id: 'p1', name: 'Alice', color: '#e8590c', connected: true };
const P2: Player = { id: 'p2', name: 'Bob', color: '#1c7ed6', connected: true };

/**
 * A 2×2 puzzle of 100×100 pieces (frame 0..200), four loose pieces whose centres are at
 * (-100,-100), (300,-100), (-100,300) and (300,300).
 */
function makeView(patch: Partial<JigsawView> = {}): JigsawView {
  return {
    img: { url: '/api/images/a.jpg', w: 1600, h: 1200 },
    rows: 2,
    cols: 2,
    pw: 100,
    ph: 100,
    seed: 1,
    rotation: false,
    table: { x: -150, y: -150, w: 500, h: 500 },
    pg: [0, 1, 2, 3],
    groups: [
      [0, -150, -150, 0, 0, ''],
      [1, 150, -150, 0, 0, ''],
      [2, -150, 150, 0, 0, ''],
      [3, 150, 150, 0, 0, ''],
    ],
    stats: {},
    elapsed: 0,
    running: true,
    done: false,
    ...patch,
  };
}
const C0: [number, number] = [-100, -100];
const C1: [number, number] = [300, -100];
const EMPTY: [number, number] = [100, 100]; // middle of the (empty) frame

/** The groups of makeView with some tuples changed. */
function groupsWith(...patches: GroupTuple[]): GroupTuple[] {
  const g = makeView().groups.map((t) => [...t] as GroupTuple);
  for (const p of patches) {
    const k = g.findIndex((t) => t[0] === p[0]);
    if (k >= 0) g[k] = p;
    else g.push(p);
  }
  return g;
}

type Hooks = { [K in keyof EngineHooks]-?: ReturnType<typeof vi.fn> & NonNullable<EngineHooks[K]> };

interface Internals {
  cam: { x: number; y: number; z: number };
  camAnim: unknown;
  camTouched: boolean;
  groups: Map<number, { id: number; x: number; y: number; tx: number; ty: number; rot: number; holder: string; pieces: number[]; placed: boolean; outline?: unknown; art?: unknown }>;
  order: number[];
  drag: { gid: number; ox: number; oy: number; rejected?: boolean; acked?: boolean; timer?: number } | null;
  pinch: unknown;
  pan: unknown;
  dirty: boolean;
  fitted: boolean;
  done: boolean;
  doneAt: number;
  built: number;
  imgReady: boolean;
  res: number;
  dpr: number;
  w: number;
  h: number;
  hover: { x: number; y: number } | null;
}
const I = (e: JigsawEngine) => e as unknown as Internals;

function mount(opts: { view?: JigsawView | null; me?: string; seated?: boolean; players?: Player[]; hooks?: Partial<EngineHooks> } = {}) {
  const canvas = document.createElement('canvas');
  document.body.append(canvas);
  canvas.getBoundingClientRect = () => ({ ...box, x: box.left, y: box.top, right: box.left + box.width, bottom: box.top + box.height, toJSON() {} }) as DOMRect;
  const hooks = {
    act: vi.fn((_a: JigsawAction): Promise<Ack> => Promise.resolve({ ok: true })),
    actVolatile: vi.fn(),
    pointer: vi.fn(),
    toast: vi.fn(),
    onLoad: vi.fn(),
    onHolders: vi.fn(),
    ...opts.hooks,
  } as Hooks;
  const engine = new JigsawEngine(canvas, hooks);
  engines.push(engine);
  engine.setPlayers(opts.players ?? [P1, P2], opts.me ?? 'p1', opts.seated ?? true);
  const view = opts.view === undefined ? makeView() : opts.view;
  if (view) engine.setView(view);
  const ctx = ctxOf(canvas);
  return { engine, canvas, hooks, ctx };
}

/** Client coords of world point (wx,wy). */
function client(e: JigsawEngine, wx: number, wy: number) {
  const [sx, sy] = e.toScreen(wx, wy);
  return { clientX: sx + box.left, clientY: sy + box.top };
}

function fire(target: EventTarget, type: string, props: Record<string, unknown> = {}) {
  const ev = new Event(type, { bubbles: true, cancelable: true });
  for (const [k, v] of Object.entries(props)) Object.defineProperty(ev, k, { value: v });
  target.dispatchEvent(ev);
  return ev;
}

type PtrOpts = { id?: number; type?: string; button?: number };
const ptr = (canvas: HTMLCanvasElement, e: JigsawEngine, kind: 'down' | 'move' | 'up' | 'cancel' | 'leave', [wx, wy]: [number, number], o: PtrOpts = {}) =>
  fire(canvas, `pointer${kind}`, { pointerId: o.id ?? 1, pointerType: o.type ?? 'mouse', button: o.button ?? 0, ...client(e, wx, wy) });
const ptrAtScreen = (canvas: HTMLCanvasElement, kind: 'down' | 'move' | 'up', sx: number, sy: number, o: PtrOpts = {}) =>
  fire(canvas, `pointer${kind}`, { pointerId: o.id ?? 1, pointerType: o.type ?? 'mouse', button: o.button ?? 0, clientX: sx + box.left, clientY: sy + box.top });

const acts = (h: Hooks) => h.act.mock.calls.map((c) => c[0] as JigsawAction);
const sets = (ctx: FakeCtx, name: string) => ctx.calls.filter((c) => c[0] === `=${name}`).map((c) => c[1][0]);

/** Load the picture and run frames until every piece bitmap is built. */
function loadAll(engine: JigsawEngine) {
  FakeImage.all.at(-1)!.load();
  for (let i = 0; i < 5 && I(engine).built < 4; i++) frame();
  frame();
}

// ---------------------------------------------------------------- tests

describe('construction and teardown', () => {
  it('sizes the canvas for the device pixel ratio and starts the frame loop', () => {
    vi.stubGlobal('devicePixelRatio', 2);
    const { canvas, engine } = mount({ view: null });
    expect(canvas.width).toBe(1600);
    expect(canvas.height).toBe(1200);
    expect(I(engine).dpr).toBe(2);
    expect(rafCb).toBeTypeOf('function');
    // The pixel ratio is capped.
    vi.stubGlobal('devicePixelRatio', 4);
    ros[0].cb();
    expect(canvas.width).toBe(2000);
  });

  it('a zero-size canvas still gets a 1×1 backing store (and a missing pixel ratio counts as 1)', () => {
    vi.stubGlobal('devicePixelRatio', 0);
    box = { left: 0, top: 0, width: 0, height: 0 };
    const { canvas } = mount({ view: null });
    expect([canvas.width, canvas.height]).toEqual([1, 1]);
  });

  it('exposes itself on the canvas in debug mode, and survives unavailable storage', () => {
    localStorage.setItem('buddies.debug', '1');
    const { canvas, engine } = mount({ view: null });
    expect((canvas as unknown as { jigsaw: unknown }).jigsaw).toBe(engine);
    localStorage.clear();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    const b = mount({ view: null });
    expect((b.canvas as unknown as { jigsaw?: unknown }).jigsaw).toBeUndefined();
  });

  it('dispose stops the loop, the observer, keys and the shared pointer', () => {
    const { engine, canvas, hooks, ctx } = mount();
    // Share the pointer, start a drag with a pending move.
    ptr(canvas, engine, 'down', C0);
    ptr(canvas, engine, 'move', [-90, -90]);
    expect(hooks.pointer).toHaveBeenCalled();
    engine.dispose();
    expect(cancelRaf).toHaveBeenCalledWith(7);
    expect(ros[0].disconnect).toHaveBeenCalled();
    expect(hooks.pointer).toHaveBeenLastCalledWith(null);
    vi.advanceTimersByTime(200);
    expect(hooks.actVolatile).not.toHaveBeenCalled();
    // Frames after dispose draw nothing; keys are ignored.
    const before = ctx.calls.length;
    frame();
    expect(ctx.calls.length).toBe(before);
    const z = I(engine).cam.z;
    fire(window, 'keydown', { key: '+' });
    expect(I(engine).cam.z).toBe(z);
  });

  it('blocks Safari gestures and touch scrolling when cancelable', () => {
    const { canvas } = mount();
    expect(fire(canvas, 'gesturestart').defaultPrevented).toBe(true);
    expect(fire(canvas, 'touchstart').defaultPrevented).toBe(true);
    const ev = new Event('touchstart');
    canvas.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
  });
});

describe('camera', () => {
  it('fits the whole table on a roomy screen, centred in the free area', () => {
    const { engine } = mount();
    const A = tableArea(makeView().table, 100, 100);
    const z = I(engine).cam.z;
    expect(z).toBeCloseTo(584 / A.h);
    // Table centre is at the screen centre.
    const [cx, cy] = engine.toScreen(A.x + A.w / 2, A.y + A.h / 2);
    expect(cx).toBeCloseTo(400);
    expect(cy).toBeCloseTo(300);
  });

  it('keeps clear of HUD overlays along the cheapest edge, ignoring hidden or huge ones', () => {
    const { engine } = mount({ view: null });
    const rect = (r: Partial<DOMRect>) => {
      const el = document.createElement('div');
      el.getBoundingClientRect = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, ...r }) as DOMRect;
      return el;
    };
    // A toolbar along the top (60px tall), a hidden element, a missing one, and a huge panel.
    const toolbar = rect({ left: 10, top: 20, right: 810, bottom: 80, width: 800, height: 60 });
    const hidden = rect({});
    const huge = rect({ left: 10, top: 20, right: 610, bottom: 620, width: 600, height: 600 });
    engine.setHud(() => [toolbar, null, hidden, huge]);
    engine.setView(makeView());
    const A = tableArea(makeView().table, 100, 100);
    // Top inset: 60 + 6; the table's top edge is below the toolbar.
    expect(I(engine).cam.z).toBeCloseTo((600 - 66 - 8) / A.h);
    expect(engine.toScreen(A.x, A.y)[1]).toBeCloseTo(66);
    // A side panel on the right.
    const side = rect({ left: 710, top: 20, right: 810, bottom: 620, width: 100, height: 600 });
    engine.setHud(() => [side]);
    engine.fit('table', false);
    expect(engine.toScreen(A.x + A.w, A.y + A.h / 2)[0]).toBeLessThanOrEqual(800 - 106 + 1e-6);
  });

  it('portrait screens zoom to the frame, keeping the view on the table', () => {
    box = { left: 0, top: 0, width: 300, height: 800 };
    const { engine } = mount();
    const z = I(engine).cam.z;
    // Frame + half a piece of padding on each side fills the width.
    expect(z).toBeCloseTo((300 - 16) / 300);
    // Horizontally centred on the frame.
    expect(engine.toScreen(100, 100)[0]).toBeCloseTo(150);
    // Vertically: the view is taller than the table, so it centres on the table.
    const A = tableArea(makeView().table, 100, 100);
    expect(engine.toScreen(0, A.y + A.h / 2)[1]).toBeCloseTo(400);
  });

  it('frame fit on a big table clamps the view inside the table', () => {
    const { engine } = mount({ view: makeView({ table: { x: -2000, y: -150, w: 4200, h: 500 } }) });
    engine.fit('frame', false);
    // The frame (with padding) fits the available height...
    expect(I(engine).cam.z).toBeCloseTo(Math.min(784 / 300, 584 / 300));
    // ...and the view is centred on it horizontally (lots of table either side).
    expect(engine.toScreen(100, 100)[0]).toBeCloseTo(400);
  });

  it('fit can animate, and the toggle switches between table and picture', () => {
    const { engine } = mount();
    const tableZ = I(engine).cam.z;
    engine.fitToggle(); // already at the table fit → frame
    expect(I(engine).camAnim).not.toBeNull();
    // While animating the toggle falls back to the automatic fit.
    engine.fitToggle();
    for (let i = 0; i < 40; i++) frame(16);
    expect(I(engine).camAnim).toBeNull();
    expect(I(engine).cam.z).toBeCloseTo(tableZ);
    engine.fitToggle(); // table → frame
    for (let i = 0; i < 40; i++) frame(16);
    const frameZ = I(engine).cam.z;
    expect(frameZ).toBeCloseTo(584 / 300);
    engine.fitToggle(); // frame → table
    for (let i = 0; i < 40; i++) frame(16);
    expect(I(engine).cam.z).toBeCloseTo(tableZ);
    // After moving the camera, the toggle goes back to the automatic fit.
    engine.zoomBy(2);
    engine.fitToggle();
    for (let i = 0; i < 40; i++) frame(16);
    expect(I(engine).cam.z).toBeCloseTo(tableZ);
  });

  it('respects reduced motion (no camera animations)', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
    const { engine } = mount();
    engine.fit('frame');
    expect(I(engine).camAnim).toBeNull();
    expect(I(engine).cam.z).toBeCloseTo(584 / 300);
  });

  it('fit and zoom do nothing without a view; progress is empty', () => {
    const { engine } = mount({ view: null });
    const cam = { ...I(engine).cam };
    engine.fit();
    engine.zoomBy(2);
    engine.hudChanged();
    expect(I(engine).cam).toEqual(cam);
    expect(engine.progress()).toEqual({ pct: 0, groups: 0, n: 0 });
    expect(engine.projectPointer([0.5, 0.5])).toBeNull();
  });

  it('zoomBy keeps the anchor point still and stays within limits', () => {
    const { engine } = mount();
    const z0 = I(engine).cam.z;
    const before = engine.toScreen(C0[0], C0[1]);
    engine.zoomBy(1.5, ...before);
    expect(I(engine).cam.z).toBeCloseTo(z0 * 1.5);
    const after = engine.toScreen(C0[0], C0[1]);
    expect(after[0]).toBeCloseTo(before[0]);
    expect(after[1]).toBeCloseTo(before[1]);
    engine.zoomBy(1e-6);
    // Lower limit: half of the whole-table fit (without insets).
    const A = tableArea(makeView().table, 100, 100);
    expect(I(engine).cam.z).toBeCloseTo((600 / A.h) * 0.5);
    engine.zoomBy(1e6);
    expect(I(engine).cam.z).toBeCloseTo(7);
  });

  it('refits on resize until the user moves the camera, then keeps the centre', () => {
    const { engine } = mount();
    box = { left: 10, top: 20, width: 1000, height: 600 };
    ros[0].cb();
    // Still the automatic fit, centred in the new size.
    const A = tableArea(makeView().table, 100, 100);
    expect(engine.toScreen(A.x + A.w / 2, 0)[0]).toBeCloseTo(500);
    engine.zoomBy(2);
    const mid = [I(engine).cam.x + 500 / I(engine).cam.z, I(engine).cam.y + 300 / I(engine).cam.z];
    box = { left: 10, top: 20, width: 600, height: 800 };
    ros[0].cb();
    const s = engine.toScreen(mid[0], mid[1]);
    expect(s[0]).toBeCloseTo(300);
    expect(s[1]).toBeCloseTo(400);
    // Same size again: nothing moves.
    const cam = { ...I(engine).cam };
    ros[0].cb();
    expect(I(engine).cam).toEqual(cam);
  });

  it('fits once the canvas gets a size', () => {
    box = { left: 0, top: 0, width: 0, height: 0 };
    const { engine } = mount();
    expect(I(engine).fitted).toBe(false);
    box = { left: 0, top: 0, width: 800, height: 600 };
    ros[0].cb();
    expect(I(engine).fitted).toBe(true);
    expect(I(engine).cam.z).toBeCloseTo(584 / 651);
  });

  it('hudChanged refits (animated) unless the user moved the camera', () => {
    const { engine } = mount();
    engine.hudChanged();
    expect(I(engine).camAnim).not.toBeNull();
    for (let i = 0; i < 40; i++) frame();
    engine.zoomBy(2);
    const z = I(engine).cam.z;
    engine.hudChanged();
    expect(I(engine).camAnim).toBeNull();
    expect(I(engine).cam.z).toBe(z);
  });

  it('keyboard zoom and fit; ignored while typing or with modifiers', () => {
    const { engine } = mount();
    const z0 = I(engine).cam.z;
    fire(window, 'keydown', { key: '+' });
    expect(I(engine).cam.z).toBeCloseTo(z0 * 1.25);
    fire(window, 'keydown', { key: '=' });
    expect(I(engine).cam.z).toBeCloseTo(z0 * 1.25 * 1.25);
    fire(window, 'keydown', { key: '-' });
    fire(window, 'keydown', { key: '_' });
    expect(I(engine).cam.z).toBeCloseTo(z0 * 1.25 * 1.25 * 0.8 * 0.8);
    fire(window, 'keydown', { key: '+', ctrlKey: true });
    fire(window, 'keydown', { key: '+', metaKey: true });
    fire(window, 'keydown', { key: '+', altKey: true });
    const input = document.createElement('input');
    const area = document.createElement('textarea');
    const editable = document.createElement('div');
    Object.defineProperty(editable, 'isContentEditable', { value: true });
    document.body.append(input, area, editable);
    for (const el of [input, area, editable]) fire(el, 'keydown', { key: '+' });
    expect(I(engine).cam.z).toBeCloseTo(z0);
    engine.zoomBy(3);
    fire(window, 'keydown', { key: '0' });
    for (let i = 0; i < 40; i++) frame();
    expect(I(engine).cam.z).toBeCloseTo(z0);
    // Other keys do nothing.
    fire(window, 'keydown', { key: 'x' });
    expect(I(engine).camAnim).toBeNull();
  });

  it('wheel zooms around the mouse (lines, pages and pinch-zoom gestures)', () => {
    const { engine, canvas } = mount();
    const z0 = I(engine).cam.z;
    const at = client(engine, ...C0);
    const ev = fire(canvas, 'wheel', { deltaY: -100, deltaMode: 0, ctrlKey: false, ...at });
    expect(ev.defaultPrevented).toBe(true);
    expect(I(engine).cam.z).toBeCloseTo(z0 * Math.exp(0.15));
    const s = engine.toScreen(...C0);
    expect(s[0] + box.left).toBeCloseTo(at.clientX);
    expect(s[1] + box.top).toBeCloseTo(at.clientY);
    let z = I(engine).cam.z;
    fire(canvas, 'wheel', { deltaY: 1, deltaMode: 1, ctrlKey: false, ...at });
    expect(I(engine).cam.z).toBeCloseTo(z * Math.exp(-16 * 0.0015));
    z = I(engine).cam.z;
    fire(canvas, 'wheel', { deltaY: 0.1, deltaMode: 2, ctrlKey: false, ...at });
    expect(I(engine).cam.z).toBeCloseTo(z * Math.exp(-40 * 0.0015));
    z = I(engine).cam.z;
    fire(canvas, 'wheel', { deltaY: -10, deltaMode: 0, ctrlKey: true, ...at });
    expect(I(engine).cam.z).toBeCloseTo(z * Math.exp(0.1));
    expect(I(engine).camTouched).toBe(true);
  });

  it('dragging empty space pans the camera', () => {
    const { engine, canvas, hooks } = mount();
    const [sx, sy] = engine.toScreen(...EMPTY);
    ptrAtScreen(canvas, 'down', sx, sy);
    expect(canvas.style.cursor).toBe('grabbing');
    expect(hooks.act).not.toHaveBeenCalled();
    ptrAtScreen(canvas, 'move', sx + 50, sy - 30);
    // The grabbed world point follows the mouse.
    const s = engine.toScreen(...EMPTY);
    expect(s[0]).toBeCloseTo(sx + 50);
    expect(s[1]).toBeCloseTo(sy - 30);
    ptrAtScreen(canvas, 'up', sx + 50, sy - 30);
    expect(canvas.style.cursor).toBe('default');
    // Moving after release no longer pans.
    ptrAtScreen(canvas, 'move', sx, sy);
    expect(engine.toScreen(...EMPTY)[0]).toBeCloseTo(sx + 50);
  });

  it('a middle click pans even over a piece; right button is left to the context menu', () => {
    const { engine, canvas, hooks } = mount();
    ptr(canvas, engine, 'down', C0, { button: 1 });
    expect(hooks.act).not.toHaveBeenCalled();
    expect(I(engine).pan).not.toBeNull();
    ptr(canvas, engine, 'up', C0, { button: 1 });
    ptr(canvas, engine, 'down', C0, { button: 2 });
    expect(hooks.act).not.toHaveBeenCalled();
    expect(I(engine).pan).toBeNull();
  });

  it('pinch zooms around the fingers; lifting one finger continues as a pan', () => {
    const { engine, canvas } = mount();
    const z0 = I(engine).cam.z;
    ptrAtScreen(canvas, 'down', 300, 300, { id: 1, type: 'touch' });
    ptrAtScreen(canvas, 'down', 400, 300, { id: 2, type: 'touch' });
    expect(I(engine).pinch).not.toBeNull();
    const mid = [I(engine).cam.x + 350 / z0, I(engine).cam.y + 300 / z0];
    ptrAtScreen(canvas, 'move', 450, 300, { id: 2, type: 'touch' });
    expect(I(engine).cam.z).toBeCloseTo(z0 * 1.5);
    // The world point between the fingers moved with them (now at x=375).
    expect(engine.toScreen(mid[0], mid[1])[0]).toBeCloseTo(375);
    // A third finger is ignored.
    ptrAtScreen(canvas, 'down', 100, 100, { id: 3, type: 'touch' });
    ptrAtScreen(canvas, 'up', 100, 100, { id: 3, type: 'touch' });
    expect(I(engine).pinch).not.toBeNull();
    // Lift finger 2: finger 1 pans.
    ptrAtScreen(canvas, 'up', 450, 300, { id: 2, type: 'touch' });
    expect(I(engine).pinch).toBeNull();
    const x = I(engine).cam.x;
    ptrAtScreen(canvas, 'move', 320, 300, { id: 1, type: 'touch' });
    expect(I(engine).cam.x).toBeCloseTo(x - 20 / I(engine).cam.z);
    ptrAtScreen(canvas, 'up', 320, 300, { id: 1, type: 'touch' });
    expect(I(engine).pan).toBeNull();
    // Lifting the last finger of a pinch leaves nothing to pan with.
    ptrAtScreen(canvas, 'down', 300, 300, { id: 4, type: 'touch' });
    ptrAtScreen(canvas, 'down', 400, 300, { id: 5, type: 'touch' });
    fire(canvas, 'pointercancel', { pointerId: 4, pointerType: 'touch', clientX: 0, clientY: 0 });
    fire(canvas, 'pointercancel', { pointerId: 5, pointerType: 'touch', clientX: 0, clientY: 0 });
    expect(I(engine).pan).toBeNull();
  });

  it('focusHolder brings a held group into view', () => {
    const { engine } = mount({ view: makeView({ groups: groupsWith([1, 150, -150, 0, 0, 'p2']) }) });
    engine.focusHolder('nobody');
    expect(I(engine).camAnim).toBeNull();
    engine.focusHolder('p2');
    expect(I(engine).camAnim).not.toBeNull();
    for (let i = 0; i < 40; i++) frame();
    const s = engine.toScreen(...C1);
    expect(s[0]).toBeCloseTo(400);
    expect(s[1]).toBeCloseTo(300);
    // Never zooms out to get there.
    expect(I(engine).cam.z).toBeGreaterThanOrEqual(584 / 651 - 1e-9);
  });
});

describe('dragging pieces', () => {
  it('grabs, moves (throttled, volatile), clamps to the table and drops', async () => {
    const { engine, canvas, hooks } = mount();
    ptr(canvas, engine, 'down', C0);
    expect(acts(hooks)).toEqual([{ t: 'grab', g: 0 }]);
    expect(canvas.style.cursor).toBe('grabbing');
    expect(I(engine).groups.get(0)!.holder).toBe('p1');
    // On top of the others.
    expect(I(engine).order.at(-1)).toBe(0);
    await flush();
    expect(I(engine).drag!.acked).toBe(true);

    ptr(canvas, engine, 'move', [-99, -99]);
    ptr(canvas, engine, 'move', [-80, -70]);
    ptr(canvas, engine, 'move', [-60, -50]);
    expect(I(engine).groups.get(0)!.x).toBeCloseTo(-110);
    expect(hooks.actVolatile).not.toHaveBeenCalled();
    vi.advanceTimersByTime(0);
    expect(hooks.actVolatile).toHaveBeenCalledTimes(1);
    expect(hooks.actVolatile.mock.calls[0][0]).toMatchObject({ t: 'move', g: 0 });
    const m = hooks.actVolatile.mock.calls[0][0] as { x: number; y: number };
    expect(m.x).toBeCloseTo(-110, 0);
    expect(m.y).toBeCloseTo(-100, 0);
    // The next one waits for the 50 ms throttle.
    ptr(canvas, engine, 'move', [-40, -40]);
    vi.advanceTimersByTime(30);
    expect(hooks.actVolatile).toHaveBeenCalledTimes(1);
    clock += 50;
    vi.advanceTimersByTime(30);
    expect(hooks.actVolatile).toHaveBeenCalledTimes(2);

    // Far off the table: clamped so the piece centre stays on it.
    ptr(canvas, engine, 'move', [5000, 5000]);
    expect(I(engine).groups.get(0)!.x).toBe(300);
    expect(I(engine).groups.get(0)!.y).toBe(300);
    ptr(canvas, engine, 'up', [5000, 5000]);
    expect(acts(hooks).at(-1)).toEqual({ t: 'drop', g: 0, x: 300, y: 300 });
    expect(canvas.style.cursor).toBe('default');
    expect(I(engine).drag).toBeNull();
    // A pending move is cancelled by the drop.
    vi.advanceTimersByTime(100);
    expect(hooks.actVolatile).toHaveBeenCalledTimes(2);
  });

  it('a rejected grab snaps back and says why', async () => {
    const { engine, canvas, hooks } = mount();
    hooks.act.mockResolvedValueOnce({ ok: false, error: 'Someone else has that piece' });
    ptr(canvas, engine, 'down', C0);
    ptr(canvas, engine, 'move', [-50, -50]);
    await flush();
    expect(hooks.toast).toHaveBeenCalledWith('Someone else has that piece');
    expect(I(engine).drag).toBeNull();
    expect(I(engine).groups.get(0)!.holder).toBe('');
    // The queued move is not sent.
    vi.advanceTimersByTime(100);
    expect(hooks.actVolatile).not.toHaveBeenCalled();
    ptr(canvas, engine, 'up', [-50, -50]);
    expect(acts(hooks).filter((a) => a.t === 'drop')).toEqual([]);
  });

  it('a rejection after the drag was already cancelled is ignored', async () => {
    let reject!: (r: Ack) => void;
    const { engine, canvas, hooks } = mount();
    hooks.act.mockImplementationOnce(() => new Promise((r) => (reject = r)));
    ptr(canvas, engine, 'down', C0);
    clock += 10;
    ptr(canvas, engine, 'move', [-80, -80]);
    // The group vanishes (joined into another): the drag is cancelled, with its pending move.
    engine.setView(makeView({ pg: [1, 1, 2, 3], groups: makeView().groups.slice(1) }));
    expect(I(engine).drag).toBeNull();
    expect(canvas.style.cursor).toBe('default');
    vi.advanceTimersByTime(100);
    expect(hooks.actVolatile).not.toHaveBeenCalled();
    reject({ ok: false, error: 'gone' });
    await flush();
    expect(hooks.toast).not.toHaveBeenCalled();
  });

  it('a rejection while someone else already took over the drag keeps the new drag', async () => {
    let reject!: (r: Ack) => void;
    const { engine, canvas, hooks } = mount();
    hooks.act.mockImplementationOnce(() => new Promise((r) => (reject = r)));
    ptr(canvas, engine, 'down', C0);
    ptr(canvas, engine, 'up', C0);
    ptr(canvas, engine, 'down', C1);
    const d = I(engine).drag;
    // Meanwhile the server says someone else holds the first one.
    engine.onEvent({ t: 'g', g: 0, p: 'p2' });
    reject({ ok: false, error: 'nope' });
    await flush();
    expect(hooks.toast).toHaveBeenCalledWith('nope');
    expect(I(engine).drag).toBe(d);
    expect(I(engine).groups.get(0)!.holder).toBe('p2');
  });

  it('a failed drop re-grabs and drops again; reports only if that fails too', async () => {
    const { engine, canvas, hooks } = mount();
    ptr(canvas, engine, 'down', C0);
    await flush();
    hooks.act.mockResolvedValueOnce({ ok: false, error: 'Not holding that piece' });
    ptr(canvas, engine, 'up', C0);
    await flush();
    expect(acts(hooks).map((a) => a.t)).toEqual(['grab', 'drop', 'grab', 'drop']);
    expect(hooks.toast).not.toHaveBeenCalled();

    hooks.act.mockClear();
    ptr(canvas, engine, 'down', C0);
    await flush();
    hooks.act.mockResolvedValueOnce({ ok: false, error: 'Not holding that piece' }).mockResolvedValueOnce({ ok: false, error: 'taken' });
    ptr(canvas, engine, 'up', C0);
    await flush();
    expect(acts(hooks).map((a) => a.t)).toEqual(['grab', 'drop', 'grab']);
    expect(hooks.toast).toHaveBeenCalledWith('Not holding that piece');

    hooks.act.mockClear();
    hooks.toast.mockClear();
    ptr(canvas, engine, 'down', C0);
    await flush();
    hooks.act
      .mockResolvedValueOnce({ ok: false, error: 'Not holding that piece' })
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: false, error: 'again' });
    ptr(canvas, engine, 'up', C0);
    await flush();
    expect(acts(hooks).map((a) => a.t)).toEqual(['grab', 'drop', 'grab', 'drop']);
    expect(hooks.toast).toHaveBeenCalledWith('Not holding that piece');
  });

  it('cannot take placed pieces, pieces held by others, or anything when not seated / finished', () => {
    const v = makeView({ groups: groupsWith([0, -150, -150, 0, 1, ''], [1, 150, -150, 0, 0, 'p2']) });
    const { engine, canvas, hooks } = mount({ view: v });
    ptr(canvas, engine, 'down', C0);
    ptr(canvas, engine, 'up', C0);
    ptr(canvas, engine, 'down', C1);
    ptr(canvas, engine, 'up', C1);
    expect(hooks.act).not.toHaveBeenCalled();

    const b = mount({ seated: false });
    ptr(b.canvas, b.engine, 'down', C0);
    expect(b.hooks.act).not.toHaveBeenCalled();
    const c = mount({ view: makeView({ done: true }) });
    ptr(c.canvas, c.engine, 'down', C0);
    expect(c.hooks.act).not.toHaveBeenCalled();
  });

  it('pieces we already hold (after a reconnect) can be taken again', () => {
    const v = makeView({ groups: groupsWith([0, -150, -150, 0, 0, 'p1']) });
    const { engine, canvas, hooks } = mount({ view: v });
    hooks.act.mockClear();
    ptr(canvas, engine, 'down', C0);
    expect(acts(hooks)).toEqual([{ t: 'grab', g: 0 }]);
  });

  it('shows grab / not-allowed / default cursors on hover', () => {
    const { engine, canvas } = mount({ view: makeView({ groups: groupsWith([1, 150, -150, 0, 0, 'p2']) }) });
    ptr(canvas, engine, 'move', C0);
    expect(canvas.style.cursor).toBe('grab');
    ptr(canvas, engine, 'move', C1);
    expect(canvas.style.cursor).toBe('not-allowed');
    ptr(canvas, engine, 'move', EMPTY);
    expect(canvas.style.cursor).toBe('default');
    // Touch moves don't change the cursor.
    ptr(canvas, engine, 'move', C0, { type: 'touch' });
    expect(canvas.style.cursor).toBe('default');
  });

  it('hit testing uses the piece shape and the rotation of the group', () => {
    // Piece 3 (cell 1,1) rotated 180° around origin (400,400): it covers world (200..300, 200..300).
    const v = makeView({ rotation: true, groups: groupsWith([3, 400, 400, 2, 0, '']) });
    const { engine, canvas, hooks } = mount({ view: v });
    ptr(canvas, engine, 'down', [250, 250]);
    expect(acts(hooks)).toEqual([{ t: 'grab', g: 3 }]);
    ptr(canvas, engine, 'up', [250, 250]);
    hooks.act.mockClear();
    // Its unrotated spot is empty.
    ptr(canvas, engine, 'down', [550, 550]);
    expect(hooks.act).not.toHaveBeenCalled();
  });

  it('holding a piece while the wheel zooms keeps it under the mouse', () => {
    const { engine, canvas } = mount();
    ptr(canvas, engine, 'down', C0);
    const at = client(engine, ...C0);
    fire(canvas, 'wheel', { deltaY: -200, deltaMode: 0, ctrlKey: false, ...at });
    const g = I(engine).groups.get(0)!;
    const s = engine.toScreen(g.x + 50, g.y + 50);
    expect(s[0] + box.left).toBeCloseTo(at.clientX);
    expect(s[1] + box.top).toBeCloseTo(at.clientY);
  });

  it('a second finger ends the drag and starts a pinch', () => {
    const { engine, canvas, hooks } = mount();
    ptr(canvas, engine, 'down', C0, { type: 'touch' });
    ptrAtScreen(canvas, 'down', 700, 500, { id: 2, type: 'touch' });
    expect(acts(hooks).map((a) => a.t)).toEqual(['grab', 'drop']);
    expect(I(engine).pinch).not.toBeNull();
    // Moving the first finger now pinches instead of dragging.
    const g = I(engine).groups.get(0)!;
    const x = g.x;
    ptrAtScreen(canvas, 'move', 100, 100, { id: 1, type: 'touch' });
    expect(g.x).toBe(x);
  });

  it('pointer capture failures are ignored', () => {
    const { engine, canvas, hooks } = mount();
    canvas.setPointerCapture = () => {
      throw new Error('InvalidPointerId');
    };
    ptr(canvas, engine, 'down', C0);
    expect(acts(hooks)).toEqual([{ t: 'grab', g: 0 }]);
  });

  it('remote moves are ignored for the group we are dragging; ours stays put on view updates', () => {
    const { engine, canvas } = mount();
    ptr(canvas, engine, 'down', C0);
    ptr(canvas, engine, 'move', [-90, -90]);
    engine.onEvent({ t: 'm', g: 0, x: 0, y: 0 });
    const g = I(engine).groups.get(0)!;
    expect([g.tx, g.ty]).toEqual([-140, -140]);
    engine.setView(makeView({ groups: groupsWith([0, -150, -150, 0, 0, 'p1']) }));
    const g2 = I(engine).groups.get(0)!;
    expect([g2.x, g2.y, g2.holder]).toEqual([-140, -140, 'p1']);
  });
});

describe('touch', () => {
  it('shares a tap, grabs pieces within a finger’s reach', () => {
    const { engine, canvas, hooks } = mount();
    // Just left of the piece's straight (border) left side: within a finger's reach.
    const z = I(engine).cam.z;
    const edge = -150;
    ptr(canvas, engine, 'down', [edge - 6 / z, -100], { type: 'touch' });
    expect(hooks.pointer.mock.calls[0][1]).toBe(true);
    expect(acts(hooks)).toEqual([{ t: 'grab', g: 0 }]);
    ptr(canvas, engine, 'up', [edge - 6 / z, -100], { type: 'touch' });
    hooks.act.mockClear();
    // Farther out (but within the full slop radius).
    ptr(canvas, engine, 'down', [edge - 14 / z, -100], { type: 'touch', id: 2 });
    expect(acts(hooks)).toEqual([{ t: 'grab', g: 0 }]);
    ptr(canvas, engine, 'up', [edge - 14 / z, -100], { type: 'touch', id: 2 });
    hooks.act.mockClear();
    // Too far: pans.
    ptr(canvas, engine, 'down', [edge - 40 / z, -100], { type: 'touch', id: 3 });
    expect(hooks.act).not.toHaveBeenCalled();
    expect(I(engine).pan).not.toBeNull();
  });

  it('touch skips pieces someone else holds', () => {
    const { engine, canvas, hooks } = mount({ view: makeView({ groups: groupsWith([0, -150, -150, 0, 0, 'p2']) }) });
    ptr(canvas, engine, 'down', C0, { type: 'touch' });
    expect(hooks.act).not.toHaveBeenCalled();
    expect(I(engine).pan).not.toBeNull();
  });

  it('zooms in around the finger when grabbing a tiny piece', () => {
    const { engine, canvas } = mount({ view: makeView({ table: { x: -4000, y: -3000, w: 8000, h: 6000 } }) });
    expect(100 * I(engine).cam.z).toBeLessThan(26);
    const at = engine.toScreen(...C0);
    ptr(canvas, engine, 'down', C0, { type: 'touch' });
    expect(I(engine).camAnim).not.toBeNull();
    for (let i = 0; i < 30; i++) frame();
    expect(100 * I(engine).cam.z).toBeCloseTo(40);
    // The piece stayed under the finger while the camera moved.
    const g = I(engine).groups.get(0)!;
    const s = engine.toScreen(g.x + 50, g.y + 50);
    expect(s[0]).toBeCloseTo(at[0]);
    expect(s[1]).toBeCloseTo(at[1]);
  });

  it('double-tap rotates a piece (rotation on)', async () => {
    const { engine, canvas, hooks } = mount({ view: makeView({ rotation: true }) });
    ptr(canvas, engine, 'down', C0, { type: 'touch' });
    clock += 100;
    ptr(canvas, engine, 'up', C0, { type: 'touch' });
    clock += 100;
    ptr(canvas, engine, 'down', C0, { type: 'touch' });
    expect(acts(hooks).map((a) => a.t)).toEqual(['grab', 'drop', 'rot']);
    // Rotated a quarter turn around the finger (the piece centre): it stays in place.
    expect(acts(hooks)[2]).toEqual({ t: 'rot', g: 0, x: -50, y: -150, rot: 1 });
    expect(I(engine).drag).toBeNull();
    // A slow second tap is a normal grab.
    ptr(canvas, engine, 'up', C0, { type: 'touch' });
    clock += 1000;
    ptr(canvas, engine, 'down', C0, { type: 'touch' });
    clock += 500;
    ptr(canvas, engine, 'up', C0, { type: 'touch' });
    clock += 100;
    ptr(canvas, engine, 'down', C0, { type: 'touch' });
    expect(acts(hooks).map((a) => a.t)).toEqual(['grab', 'drop', 'rot', 'grab', 'drop', 'grab']);
    await flush();
  });

  it('long-press rotates the held piece (and buzzes)', async () => {
    const vibrate = vi.fn();
    Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
    const { engine, canvas, hooks } = mount({ view: makeView({ rotation: true }) });
    ptr(canvas, engine, 'down', C0, { type: 'touch' });
    vi.advanceTimersByTime(480);
    expect(acts(hooks).map((a) => a.t)).toEqual(['grab', 'rot']);
    expect(vibrate).toHaveBeenCalledWith(12);
    // Still holding it, and the finger keeps the same spot on the piece.
    expect(I(engine).drag).not.toBeNull();
    delete (navigator as { vibrate?: unknown }).vibrate;
    ptr(canvas, engine, 'up', C0, { type: 'touch' });

    // Moving the finger cancels the long-press.
    hooks.act.mockClear();
    clock += 1000;
    ptr(canvas, engine, 'down', C0, { type: 'touch', id: 2 });
    ptr(canvas, engine, 'move', [-60, -60], { type: 'touch', id: 2 });
    vi.advanceTimersByTime(600);
    expect(acts(hooks).map((a) => a.t)).toEqual(['grab']);
    ptr(canvas, engine, 'up', [-60, -60], { type: 'touch', id: 2 });

    // A rejected grab doesn't rotate either; no vibrate API is fine.
    hooks.act.mockClear();
    hooks.act.mockResolvedValueOnce({ ok: false, error: 'busy' });
    ptr(canvas, engine, 'down', C1, { type: 'touch', id: 3 });
    await flush();
    vi.advanceTimersByTime(600);
    expect(acts(hooks).map((a) => a.t)).toEqual(['grab']);
  });

  it('long-press without vibration support still rotates', () => {
    const { engine, canvas, hooks } = mount({ view: makeView({ rotation: true }) });
    ptr(canvas, engine, 'down', C0, { type: 'touch' });
    vi.advanceTimersByTime(480);
    expect(acts(hooks).map((a) => a.t)).toEqual(['grab', 'rot']);
  });
});

describe('rotation (mouse and keyboard)', () => {
  it('right-click rotates a free piece or the dragged one', async () => {
    const { engine, canvas, hooks } = mount({ view: makeView({ rotation: true }) });
    ptr(canvas, engine, 'move', C0);
    const ev = fire(canvas, 'contextmenu', client(engine, ...C0));
    expect(ev.defaultPrevented).toBe(true);
    expect(acts(hooks)).toEqual([{ t: 'rot', g: 0, x: -50, y: -150, rot: 1 }]);
    expect(I(engine).groups.get(0)!.rot).toBe(1);
    // On empty space: nothing.
    fire(canvas, 'contextmenu', client(engine, ...EMPTY));
    expect(hooks.act).toHaveBeenCalledTimes(1);
    // While dragging: rotates the held group and keeps the offset to the mouse.
    ptr(canvas, engine, 'down', C1);
    ptr(canvas, engine, 'move', [310, -90]);
    fire(canvas, 'contextmenu', client(engine, 310, -90));
    expect(acts(hooks).at(-1)).toMatchObject({ t: 'rot', g: 1, rot: 1 });
    const g = I(engine).groups.get(1)!;
    const d = I(engine).drag!;
    expect(g.x - d.ox).toBeCloseTo(310);
    expect(g.y - d.oy).toBeCloseTo(-90);
    // A failed rotation is reported.
    hooks.act.mockResolvedValueOnce({ ok: false, error: 'Rotation is off' });
    fire(canvas, 'contextmenu', client(engine, 310, -90));
    await flush();
    expect(hooks.toast).toHaveBeenCalledWith('Rotation is off');
  });

  it('right-click does nothing with rotation off or after touch input', () => {
    const { engine, canvas, hooks } = mount();
    fire(canvas, 'contextmenu', client(engine, ...C0));
    expect(hooks.act).not.toHaveBeenCalled();
    const b = mount({ view: makeView({ rotation: true }) });
    ptr(b.canvas, b.engine, 'down', EMPTY, { type: 'touch' });
    ptr(b.canvas, b.engine, 'up', EMPTY, { type: 'touch' });
    fire(b.canvas, 'contextmenu', client(b.engine, ...C0));
    expect(b.hooks.act).not.toHaveBeenCalled();
  });

  it('R rotates the piece under the mouse (Shift+R the other way); held pieces too', () => {
    const { engine, canvas, hooks } = mount({ view: makeView({ rotation: true, groups: groupsWith([1, 150, -150, 0, 0, 'p2']) }) });
    // No hover yet: nothing.
    fire(window, 'keydown', { key: 'r' });
    expect(hooks.act).not.toHaveBeenCalled();
    ptr(canvas, engine, 'move', C0);
    fire(window, 'keydown', { key: 'r' });
    expect(acts(hooks).at(-1)).toMatchObject({ t: 'rot', g: 0, rot: 1 });
    fire(window, 'keydown', { key: 'R', shiftKey: true });
    expect(acts(hooks).at(-1)).toMatchObject({ t: 'rot', g: 0, rot: 0 });
    // Someone else's piece, or empty space: nothing.
    ptr(canvas, engine, 'move', C1);
    fire(window, 'keydown', { key: 'r' });
    ptr(canvas, engine, 'move', EMPTY);
    fire(window, 'keydown', { key: 'r' });
    expect(hooks.act).toHaveBeenCalledTimes(2);
    // While dragging.
    ptr(canvas, engine, 'down', C0);
    ptr(canvas, engine, 'move', [-80, -80]);
    fire(window, 'keydown', { key: 'r' });
    expect(acts(hooks).at(-1)).toMatchObject({ t: 'rot', g: 0, rot: 1 });
  });

  it('R does nothing with rotation off', () => {
    const { engine, canvas, hooks } = mount();
    ptr(canvas, engine, 'move', C0);
    fire(window, 'keydown', { key: 'r' });
    expect(hooks.act).not.toHaveBeenCalled();
  });
});

describe('shared pointer', () => {
  it('shares the mouse position over the pointer area; hides on leave and blur', () => {
    const { engine, canvas, hooks } = mount();
    ptr(canvas, engine, 'move', C0);
    const A = tableArea(makeView().table, 100, 100);
    const B = { x: A.x - 200, y: A.y - 200, w: A.w + 400, h: A.h + 400 };
    const [px, py] = hooks.pointer.mock.calls[0][0] as [number, number];
    expect(px).toBeCloseTo((C0[0] - B.x) / B.w);
    expect(py).toBeCloseTo((C0[1] - B.y) / B.h);
    expect(hooks.pointer.mock.calls[0][1]).toBe(false);
    ptr(canvas, engine, 'leave', C0);
    expect(hooks.pointer).toHaveBeenLastCalledWith(null);
    // Leaving again (not sharing) doesn't send another hide.
    hooks.pointer.mockClear();
    ptr(canvas, engine, 'leave', C0);
    fire(window, 'blur');
    expect(hooks.pointer).not.toHaveBeenCalled();
    ptr(canvas, engine, 'move', C0);
    fire(window, 'blur');
    expect(hooks.pointer).toHaveBeenLastCalledWith(null);
  });

  it('keeps sharing while dragging off the canvas; touch leave is ignored', () => {
    const { engine, canvas, hooks } = mount();
    ptr(canvas, engine, 'down', C0);
    ptr(canvas, engine, 'leave', C0);
    expect(hooks.pointer).not.toHaveBeenCalledWith(null);
    ptr(canvas, engine, 'up', C0);
    ptr(canvas, engine, 'leave', C0, { type: 'touch' });
    expect(hooks.pointer).not.toHaveBeenCalledWith(null);
  });

  it('spectators and finished puzzles do not share; unseating hides it', () => {
    const { engine, canvas, hooks } = mount();
    ptr(canvas, engine, 'move', C0);
    engine.setPlayers([P1, P2], 'p1', false);
    expect(hooks.pointer).toHaveBeenLastCalledWith(null);
    hooks.pointer.mockClear();
    ptr(canvas, engine, 'move', C0);
    expect(hooks.pointer).not.toHaveBeenCalled();

    const b = mount();
    ptr(b.canvas, b.engine, 'move', C0);
    b.engine.setView(makeView({ done: true }));
    expect(b.hooks.pointer).toHaveBeenLastCalledWith(null);
    b.hooks.pointer.mockClear();
    ptr(b.canvas, b.engine, 'move', C0);
    expect(b.hooks.pointer).not.toHaveBeenCalled();
  });

  it('works without a pointer hook', () => {
    const { engine, canvas } = mount({ hooks: { pointer: undefined } });
    ptr(canvas, engine, 'move', C0);
    expect(() => engine.dispose()).not.toThrow();
  });

  it('projects remote pointers to the viewport, or null when off the canvas', () => {
    const { engine } = mount();
    const A = tableArea(makeView().table, 100, 100);
    const B = { x: A.x - 200, y: A.y - 200, w: A.w + 400, h: A.h + 400 };
    const p: [number, number] = [(C0[0] - B.x) / B.w, (C0[1] - B.y) / B.h];
    const s = engine.toScreen(...C0);
    const out = engine.projectPointer(p)!;
    expect(out[0]).toBeCloseTo(s[0] + box.left);
    expect(out[1]).toBeCloseTo(s[1] + box.top);
    expect(engine.projectPointer([0, 0])).toBeNull();
    expect(engine.projectPointer([1, 0.5])).toBeNull();
    expect(engine.projectPointer([0.5, 0])).toBeNull();
    expect(engine.projectPointer([0.5, 1])).toBeNull();
  });
});

describe('server state', () => {
  it('interpolates remote moves and keeps the display position across views', () => {
    const { engine } = mount();
    frame();
    engine.onEvent({ t: 'm', g: 1, x: 100, y: -150 });
    const g = I(engine).groups.get(1)!;
    expect([g.x, g.tx]).toEqual([150, 100]);
    frame(16);
    expect(g.x).toBeLessThan(150);
    expect(g.x).toBeGreaterThan(100);
    // A view with the same position target keeps the in-between display position.
    const mid = g.x;
    engine.setView(makeView({ groups: groupsWith([1, 100, -150, 0, 0, '']) }));
    const g2 = I(engine).groups.get(1)!;
    expect(g2.x).toBe(mid);
    expect(g2.tx).toBe(100);
    for (let i = 0; i < 60; i++) frame(16);
    expect(g2.x).toBe(100);
    // Rotation changes jump straight to the new position.
    engine.setView(makeView({ groups: groupsWith([1, 120, -150, 1, 0, '']) }));
    expect(I(engine).groups.get(1)!.x).toBe(120);
  });

  it('ignores junk and events for unknown groups', () => {
    const { engine } = mount();
    expect(() => engine.onEvent(null as never)).not.toThrow();
    expect(() => engine.onEvent('x' as never)).not.toThrow();
    engine.onEvent({ t: 'm', g: 99, x: 0, y: 0 });
    engine.onEvent({ t: 'g', g: 99, p: 'p2' });
    expect(I(engine).groups.has(99)).toBe(false);
    // An unknown event type for a known group just redraws.
    engine.onEvent({ t: 'zz', g: 0 } as never);
    expect(I(engine).dirty).toBe(true);
  });

  it('reports who holds pieces (from the frame loop, only when it changes)', () => {
    const { engine, hooks } = mount();
    frame();
    hooks.onHolders.mockClear();
    engine.onEvent({ t: 'g', g: 1, p: 'p2' });
    expect(I(engine).order.at(-1)).toBe(1);
    expect(hooks.onHolders).not.toHaveBeenCalled();
    frame();
    expect(hooks.onHolders).toHaveBeenCalledWith([{ id: 'p2', pieces: 1 }]);
    engine.onEvent({ t: 'g', g: 2, p: 'p2' });
    engine.onEvent({ t: 'g', g: 3, p: 'p1' }); // ourselves: not listed
    frame();
    expect(hooks.onHolders).toHaveBeenLastCalledWith([{ id: 'p2', pieces: 2 }]);
    hooks.onHolders.mockClear();
    engine.onEvent({ t: 'g', g: 2, p: 'p2' });
    frame();
    expect(hooks.onHolders).not.toHaveBeenCalled();
    engine.onEvent({ t: 'g', g: 1, p: '' });
    engine.onEvent({ t: 'g', g: 2, p: '' });
    frame();
    expect(hooks.onHolders).toHaveBeenLastCalledWith([]);
  });

  it('snap events play a sound and flash the group outline', () => {
    const { engine, ctx } = mount();
    loadAll(engine);
    engine.onEvent({ t: 'snap', g: 1, p: 'p2', placed: false });
    expect(play).toHaveBeenCalledWith('snap');
    ctx.calls.length = 0;
    frame(16);
    expect(sets(ctx, 'shadowColor').some((c) => String(c).startsWith('rgba(255,240,170,'))).toBe(true);
    engine.onEvent({ t: 'snap', g: 0, p: 'p2', placed: true });
    ctx.calls.length = 0;
    frame(16);
    expect(sets(ctx, 'shadowColor').some((c) => String(c).startsWith('rgba(255,214,90,'))).toBe(true);
    // Flashes expire.
    frame(800);
    frame(16);
    ctx.calls.length = 0;
    frame(16);
    expect(sets(ctx, 'shadowColor')).toEqual([]);
  });

  it('a new puzzle resets everything and loads its picture', () => {
    const { engine, hooks } = mount();
    expect(hooks.onLoad).toHaveBeenCalledWith(0);
    expect(FakeImage.all).toHaveLength(1);
    expect(FakeImage.all[0].src).toBe('/api/images/a.jpg');
    loadAll(engine);
    expect(I(engine).imgReady).toBe(true);
    expect(I(engine).res).toBe(2.6);
    expect(hooks.onLoad).toHaveBeenLastCalledWith(1);
    engine.setView(makeView({ seed: 2, img: { url: '/api/images/b.jpg', w: 1, h: 1 } }));
    expect(FakeImage.all).toHaveLength(2);
    expect(I(engine).imgReady).toBe(false);
    expect(I(engine).built).toBe(0);
    // Late events of the old picture are ignored.
    FakeImage.all[0].load();
    FakeImage.all[0].fail();
    expect(I(engine).imgReady).toBe(false);
    expect(hooks.toast).not.toHaveBeenCalled();
    FakeImage.all[1].fail();
    expect(hooks.toast).toHaveBeenCalledWith('Could not load the puzzle image');
  });

  it('works without onLoad / onHolders hooks', () => {
    const { engine } = mount({ hooks: { onLoad: undefined, onHolders: undefined } });
    engine.onEvent({ t: 'g', g: 1, p: 'p2' });
    loadAll(engine);
    expect(I(engine).built).toBe(4);
  });

  it('puts placed groups at the bottom and keeps the stacking order of the rest', () => {
    const { engine } = mount();
    engine.onEvent({ t: 'g', g: 0, p: 'p2' });
    expect(I(engine).order).toEqual([1, 2, 3, 0]);
    engine.setView(makeView({ groups: groupsWith([2, 0, 0, 0, 1, ''], [4, 0, 0, 0, 0, '']) }));
    expect(I(engine).order).toEqual([2, 1, 3, 0, 4]);
  });

  it('progress reflects the number of groups', () => {
    const { engine } = mount();
    expect(engine.progress()).toEqual({ pct: 0, groups: 4, n: 4 });
    engine.setView(makeView({ pg: [0, 0, 0, 0], groups: [[0, 0, 0, 0, 1, '']] }));
    expect(engine.progress()).toEqual({ pct: 1, groups: 1, n: 4 });
    const one = mount({ view: makeView({ rows: 1, cols: 1, pg: [0], groups: [[0, 0, 0, 0, 0, '']] }) });
    expect(one.engine.progress().pct).toBe(1);
  });
});

describe('reconnects and locks', () => {
  it('quietly re-grabs a group the server let go of mid-drag', async () => {
    const { engine, canvas, hooks } = mount();
    ptr(canvas, engine, 'down', C0);
    // Before the grab is acknowledged, a view without our lock changes nothing.
    engine.setView(makeView());
    await flush();
    expect(acts(hooks)).toEqual([{ t: 'grab', g: 0 }]);
    // Acked, and the server still has us as holder: fine.
    engine.setView(makeView({ groups: groupsWith([0, -150, -150, 0, 0, 'p1']) }));
    expect(hooks.act).toHaveBeenCalledTimes(1);
    // The server dropped the lock: take it again (once, while that is pending).
    let resolve!: (r: Ack) => void;
    hooks.act.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    engine.setView(makeView());
    engine.setView(makeView());
    expect(acts(hooks)).toEqual([
      { t: 'grab', g: 0 },
      { t: 'grab', g: 0 },
    ]);
    resolve({ ok: true });
    await flush();
    expect(I(engine).drag).not.toBeNull();
    // Re-grab refused: give up the drag.
    hooks.act.mockResolvedValueOnce({ ok: false, error: 'Someone else has that piece' });
    engine.setView(makeView());
    await flush();
    expect(I(engine).drag).toBeNull();
    expect(hooks.toast).toHaveBeenCalledWith('Someone else has that piece');
  });

  it('a refused re-grab after the drag already ended is ignored', async () => {
    const { engine, canvas, hooks } = mount();
    ptr(canvas, engine, 'down', C0);
    await flush();
    let resolve!: (r: Ack) => void;
    hooks.act.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    engine.setView(makeView());
    ptr(canvas, engine, 'up', C0);
    resolve({ ok: false, error: 'late' });
    await flush();
    expect(hooks.toast).not.toHaveBeenCalled();
  });

  it('gives up a drag when someone else took the group while we were away', async () => {
    const { engine, canvas, hooks } = mount();
    ptr(canvas, engine, 'down', C0);
    await flush();
    engine.setView(makeView({ groups: groupsWith([0, -150, -150, 0, 0, 'p2']) }));
    expect(I(engine).drag).toBeNull();
    expect(hooks.toast).toHaveBeenCalledWith('Someone else has that piece now');
    // It is drawn as theirs, where the server has it — not as ours.
    const g = I(engine).groups.get(0)!;
    expect(g.holder).toBe('p2');
    expect([g.x, g.y, g.tx, g.ty]).toEqual([-150, -150, -150, -150]);
    // Moving the mouse no longer moves it.
    const x = g.x;
    ptr(canvas, engine, 'move', [0, 0]);
    expect(g.x).toBe(x);
  });

  it('a group taken from us mid-drag takes the server’s turn too', async () => {
    const { engine, canvas } = mount();
    ptr(canvas, engine, 'down', C0);
    await flush();
    engine.setView(makeView({ groups: groupsWith([0, -150, -150, 1, 0, 'p2']) }));
    const g = I(engine).groups.get(0)!;
    expect(g.holder).toBe('p2');
    expect(g.rot).toBe(1);
    expect(g.outline).toBeUndefined();
  });

  it('puts down groups the server says we hold but we are not dragging (once)', async () => {
    const v = makeView({ groups: groupsWith([2, -150, 150, 0, 0, 'p1']) });
    let resolve!: (r: Ack) => void;
    const act = vi.fn((_a: JigsawAction) => new Promise<Ack>((r) => (resolve = r)));
    const { engine, hooks } = mount({ view: v, hooks: { act } });
    expect(acts(hooks)).toEqual([{ t: 'drop', g: 2, x: -150, y: 150 }]);
    expect(I(engine).groups.get(2)!.holder).toBe('');
    engine.setView(v);
    expect(hooks.act).toHaveBeenCalledTimes(1);
    resolve({ ok: true });
    await flush();
    // Once released by the server, a later stale lock would be dropped again.
    engine.setView(makeView());
    engine.setView(v);
    expect(hooks.act).toHaveBeenCalledTimes(2);
  });

  it('spectators never try to put groups down', () => {
    const v = makeView({ groups: groupsWith([2, -150, 150, 0, 0, 'p1']) });
    const { hooks } = mount({ view: v, seated: false });
    expect(hooks.act).not.toHaveBeenCalled();
  });
});

describe('rendering', () => {
  it('draws the background only until there is a view', () => {
    const { ctx } = mount({ view: null });
    frame();
    expect(callsOf(ctx, 'fillRect')).toEqual([[0, 0, 800, 600]]);
    expect(sets(ctx, 'fillStyle')).toEqual(['#0b0c0f']);
    // Nothing changed: the next frame doesn't redraw.
    ctx.calls.length = 0;
    frame();
    expect(ctx.calls).toEqual([]);
  });

  it('draws the table, the dashed frame and placeholder pieces until bitmaps exist', () => {
    const { ctx } = mount();
    frame();
    expect(callsOf(ctx, 'arcTo')).toHaveLength(4);
    expect(callsOf(ctx, 'fillRect')).toContainEqual([0, 0, 200, 200]);
    expect(callsOf(ctx, 'strokeRect')).toEqual([[0, 0, 200, 200]]);
    expect(callsOf(ctx, 'setLineDash').at(-1)).toEqual([[]]);
    // Four grey placeholders, no shadows yet.
    expect(sets(ctx, 'fillStyle').filter((s) => s === 'rgba(130,134,145,0.55)')).toHaveLength(4);
    expect(callsOf(ctx, 'drawImage')).toEqual([]);
  });

  it('draws piece bitmaps with shadows once built, held pieces outlined in the holder colour', () => {
    const { engine, ctx, canvas } = mount();
    loadAll(engine);
    engine.onEvent({ t: 'g', g: 1, p: 'p2' });
    engine.onEvent({ t: 'g', g: 2, p: 'zz' }); // unknown player: no colour
    ptr(canvas, engine, 'down', C0);
    ctx.calls.length = 0;
    frame();
    // 4 shadows + 4 pieces.
    expect(callsOf(ctx, 'drawImage')).toHaveLength(8);
    expect(sets(ctx, 'globalAlpha')).toEqual(expect.arrayContaining([0.45, 0.55, 1]));
    const strokes = sets(ctx, 'strokeStyle');
    expect(strokes).toContain('#1c7ed6');
    expect(strokes).toContain('rgba(255,255,255,0.7)');
    expect(callsOf(ctx, 'stroke')).toHaveLength(2);
  });

  it('skips groups outside the view', () => {
    const { engine, ctx } = mount();
    loadAll(engine);
    engine.zoomBy(20, ...engine.toScreen(...C0));
    ctx.calls.length = 0;
    frame();
    // Only piece 0 (bitmap + shadow) is on screen.
    expect(callsOf(ctx, 'drawImage')).toHaveLength(2);
    // Each side of the view culls something.
    for (const p of [C1, [-100, 300], [300, 300]] as [number, number][]) {
      engine.zoomBy(1, ...engine.toScreen(...p));
    }
  });

  it('culls in every direction', () => {
    const { engine, ctx } = mount();
    loadAll(engine);
    const count = (wx: number, wy: number) => {
      const s = engine.toScreen(wx, wy);
      const cam = I(engine).cam;
      cam.x += (s[0] - 400) / cam.z;
      cam.y += (s[1] - 300) / cam.z;
      I(engine).dirty = true;
      ctx.calls.length = 0;
      frame();
      return callsOf(ctx, 'drawImage').length;
    };
    engine.zoomBy(20);
    expect(count(...C0)).toBe(2);
    expect(count(...C1)).toBe(2);
    expect(count(-100, 300)).toBe(2);
    expect(count(300, 300)).toBe(2);
  });

  it('ghost shows a faint picture inside the frame (not when finished)', () => {
    const { engine, ctx } = mount();
    const img = FakeImage.all[0];
    engine.setGhost(true);
    frame();
    expect(callsOf(ctx, 'drawImage').filter((c) => c[0] === img)).toEqual([]);
    loadAll(engine);
    ctx.calls.length = 0;
    engine.setGhost(true);
    frame();
    expect(callsOf(ctx, 'drawImage').filter((c) => c[0] === img)).toEqual([[img, 0, 0, 200, 200]]);
    expect(sets(ctx, 'globalAlpha')[0]).toBe(0.22);
    ctx.calls.length = 0;
    engine.setGhost(false);
    frame();
    expect(callsOf(ctx, 'drawImage').filter((c) => c[0] === img)).toEqual([]);
  });

  it('joined groups are drawn from one seamless bitmap (a half-size copy when zoomed out)', () => {
    const v = makeView({ pg: [0, 0, 2, 3], groups: groupsWith([0, -150, -150, 0, 0, '']).filter((t) => t[0] !== 1) });
    const { engine, ctx } = mount({ view: v });
    loadAll(engine);
    const g = I(engine).groups.get(0)!;
    expect(g.art).toBeTruthy();
    const art = g.art as { img: { cv: HTMLCanvasElement }; shadow: { cv: HTMLCanvasElement }; half?: HTMLCanvasElement };
    ctx.calls.length = 0;
    engine.zoomBy(1);
    frame();
    // Zoomed out: the half-size copy, made once.
    expect(art.half).toBeDefined();
    expect(art.half!.width).toBe(Math.ceil(art.img.cv.width / 2));
    const half = art.half;
    const drawn = callsOf(ctx, 'drawImage').map((c) => c[0]);
    expect(drawn).toContain(art.shadow.cv);
    expect(drawn).toContain(half);
    // Zoomed in: the full bitmap.
    engine.zoomBy(3, ...engine.toScreen(0, -100));
    ctx.calls.length = 0;
    frame();
    expect(callsOf(ctx, 'drawImage').map((c) => c[0])).toContain(art.img.cv);
    engine.zoomBy(1 / 3, ...engine.toScreen(0, -100));
    frame();
    expect(art.half).toBe(half);
    // A later join with the same pieces count keeps the bitmap; the group's piece bitmaps were dropped.
    engine.setView(v);
    expect(I(engine).groups.get(0)!.art).toBe(art);
  });

  it('a new join is drawn from the old bitmaps until its own one is built', () => {
    const v1 = makeView({ pg: [0, 0, 2, 3], groups: makeView().groups.filter((t) => t[0] !== 1) });
    const { engine, ctx } = mount({ view: v1 });
    loadAll(engine);
    const old = I(engine).groups.get(0)!.art as { img: { cv: HTMLCanvasElement }; shadow: { cv: HTMLCanvasElement } };
    // Piece 2 joins: group 0 now has 3 pieces; build budget exhausted before it is rebuilt.
    const v2 = makeView({ pg: [0, 0, 0, 3], groups: makeView().groups.filter((t) => t[0] === 0 || t[0] === 3) });
    engine.setView(v2);
    expect(I(engine).groups.get(0)!.art).toBeUndefined();
    drift = 20;
    ctx.calls.length = 0;
    // Skip building by making the image look not ready for one frame.
    I(engine).imgReady = false;
    frame();
    I(engine).imgReady = true;
    drift = 0;
    const drawn = callsOf(ctx, 'drawImage').map((c) => c[0]);
    // Old group bitmap (+ its shadow) once each, plus piece 2's own bitmap and shadow.
    expect(drawn.filter((d) => d === old.img.cv || d === (old as { half?: unknown }).half)).toHaveLength(1);
    expect(drawn.filter((d) => d === old.shadow.cv)).toHaveLength(1);
    // Piece 3 (shadow + bitmap) as usual.
    expect(drawn).toHaveLength(6);
    // Next frame builds it.
    frame();
    expect(I(engine).groups.get(0)!.art).toBeDefined();
    expect(I(engine).groups.get(0)!.art).not.toBe(old);
  });

  it('pieces not built yet show a placeholder (and no shadow) while others are done', () => {
    const { engine, ctx } = mount();
    FakeImage.all[0].load();
    drift = 5;
    frame();
    drift = 0;
    expect(I(engine).built).toBe(2);
    I(engine).dirty = true;
    ctx.calls.length = 0;
    // Draw only (build nothing more this frame).
    I(engine).imgReady = false;
    frame();
    I(engine).imgReady = true;
    expect(callsOf(ctx, 'drawImage')).toHaveLength(4);
    expect(sets(ctx, 'fillStyle').filter((s) => s === 'rgba(130,134,145,0.55)')).toHaveLength(2);
  });

  it('outlines only the outer border of a held joined group', () => {
    const v = makeView({ pg: [0, 0, 2, 3], groups: [[0, -150, -150, 0, 0, 'p2'], ...makeView().groups.slice(2)] });
    const { engine, ctx } = mount({ view: v });
    loadAll(engine);
    ctx.calls.length = 0;
    I(engine).dirty = true;
    frame();
    const [outline] = callsOf(ctx, 'stroke')[0] as [{ ops: string[] }];
    // 2 pieces × 4 sides, minus the shared seam on each.
    expect(outline.ops.filter((o) => o === 'addPath')).toHaveLength(6);
  });

  it('builds within a per-frame time budget', () => {
    const v = makeView({ pg: [0, 0, 2, 2], groups: makeView().groups.filter((t) => t[0] === 0 || t[0] === 2) });
    const { engine, hooks } = mount({ view: v });
    FakeImage.all[0].load();
    drift = 20;
    frame();
    // Only one group got built this frame, and no single pieces.
    const built = [...I(engine).groups.values()].filter((g) => g.art).length;
    expect(built).toBe(1);
    expect(hooks.onLoad).toHaveBeenLastCalledWith(0);
    frame();
    frame();
    drift = 0;
    for (let i = 0; i < 5; i++) frame();
    expect([...I(engine).groups.values()].every((g) => g.art)).toBe(true);
    expect(hooks.onLoad).toHaveBeenLastCalledWith(1);
  });

  it('a group picks up the bitmap built for its pieces after a view update', () => {
    const v = makeView({ pg: [0, 0, 2, 3], groups: makeView().groups.filter((t) => t[0] !== 1) });
    const { engine } = mount({ view: v });
    loadAll(engine);
    const art = I(engine).groups.get(0)!.art;
    // Same group with a new rotation: the group object is new but its bitmap is found again.
    engine.setView(makeView({ rotation: true, pg: [0, 0, 2, 3], groups: [[0, -150, -150, 1, 0, ''], ...makeView().groups.slice(2)] }));
    const g = I(engine).groups.get(0)!;
    expect(g.art).toBe(art);
    // Renamed group (id 5 now holds the same two pieces): found through the piece bitmaps.
    engine.setView(makeView({ pg: [5, 5, 2, 3], groups: [[5, -150, -150, 0, 0, ''], ...makeView().groups.slice(2)] }));
    expect(I(engine).groups.get(5)!.art).toBeUndefined();
    frame();
    expect(I(engine).groups.get(5)!.art).toBe(art);
  });

  it('placed groups are drawn without shadows; a flash on them uses the gold glow', () => {
    const v = makeView({ groups: groupsWith([0, 0, 0, 0, 1, '']) });
    const { engine, ctx } = mount({ view: v });
    loadAll(engine);
    ctx.calls.length = 0;
    frame();
    I(engine).dirty = true;
    ctx.calls.length = 0;
    frame();
    // 3 loose pieces with shadows + the placed one without.
    expect(callsOf(ctx, 'drawImage')).toHaveLength(7);
  });

  it('pops a joining group (not with reduced motion)', () => {
    const { engine, ctx } = mount();
    loadAll(engine);
    engine.onEvent({ t: 'snap', g: 1, p: 'p2', placed: false });
    ctx.calls.length = 0;
    frame(100);
    const S = I(engine).cam.z;
    const popped = (t: unknown[]) => (t[0] as number) > S * 1.0001 && (t[0] as number) < S * 1.1;
    const scaled = callsOf(ctx, 'setTransform').filter(popped);
    expect(scaled.length).toBeGreaterThan(0);

    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
    const b = mount();
    loadAll(b.engine);
    b.engine.onEvent({ t: 'snap', g: 1, p: 'p2', placed: false });
    b.ctx.calls.length = 0;
    frame(100);
    expect(callsOf(b.ctx, 'setTransform').filter(popped)).toEqual([]);
  });

  it('rotated groups are drawn with a rotation transform', () => {
    const { engine, ctx } = mount({ view: makeView({ rotation: true, groups: groupsWith([3, 400, 400, 2, 0, '']) }) });
    loadAll(engine);
    ctx.calls.length = 0;
    I(engine).dirty = true;
    frame();
    const S = I(engine).cam.z;
    expect(callsOf(ctx, 'setTransform').some((t) => Math.abs((t[0] as number) + S) < 1e-9)).toBe(true);
  });

  it('celebrates a finish seen live: picture fades in, a light sweeps, then pieces are hidden', () => {
    const { engine, ctx } = mount();
    loadAll(engine);
    engine.setView(makeView({ done: true }));
    expect(I(engine).doneAt).toBe(clock);
    // Zooms to the picture.
    expect(I(engine).camAnim).not.toBeNull();
    const img = FakeImage.all[0];
    ctx.calls.length = 0;
    frame(800);
    expect(callsOf(ctx, 'drawImage').filter((c) => c[0] === img)).toEqual([[img, 0, 0, 200, 200]]);
    expect(callsOf(ctx, 'createLinearGradient')).toHaveLength(1);
    expect(callsOf(ctx, 'clip')).toHaveLength(1);
    expect(sets(ctx, 'globalCompositeOperation')).toEqual(['lighter']);
    // Still animating near the end (the frame loop keeps drawing).
    frame(1000);
    ctx.calls.length = 0;
    frame(100);
    // Past the animation: only the picture, no pieces.
    expect(callsOf(ctx, 'createLinearGradient')).toEqual([]);
    expect(callsOf(ctx, 'drawImage')).toEqual([[img, 0, 0, 200, 200]]);
    // And then nothing more to redraw.
    frame(100);
    ctx.calls.length = 0;
    frame(16);
    expect(ctx.calls).toEqual([]);
    // Resizing now keeps the picture fitted.
    box = { left: 10, top: 20, width: 1000, height: 600 };
    ros[0].cb();
    expect(I(engine).cam.z).toBeCloseTo(584 / 300);
    engine.hudChanged();
    expect(I(engine).camAnim).not.toBeNull();
  });

  it('a puzzle already finished on arrival shows the picture straight away', () => {
    clock = 100_000;
    const { engine, ctx } = mount({ view: makeView({ done: true }) });
    expect(I(engine).doneAt).toBe(1);
    frame();
    // Image not loaded yet: the pieces are still drawn.
    expect(sets(ctx, 'fillStyle').filter((s) => s === 'rgba(130,134,145,0.55)')).toHaveLength(4);
    FakeImage.all[0].load();
    ctx.calls.length = 0;
    frame();
    const img = FakeImage.all[0];
    expect(callsOf(ctx, 'drawImage').filter((c) => c[0] === img)).toEqual([[img, 0, 0, 200, 200]]);
    expect(callsOf(ctx, 'createLinearGradient')).toEqual([]);
  });
});
