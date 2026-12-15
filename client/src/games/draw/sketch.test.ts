import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COLORS, ERASER, PAPER, SIZES, type Stroke } from '../../../../shared/games/draw.ts';
import { paintStroke, Sketch } from './sketch.ts';

type Call = [string, ...unknown[]];

/** A recording 2D context: every method call is logged, properties are stored. */
function recordingContext(canvas: HTMLCanvasElement | null, calls: Call[]) {
  const store: Record<string | symbol, unknown> = { canvas };
  return new Proxy(store, {
    get(t, k) {
      if (k in t) return t[k];
      return (...a: unknown[]) => {
        calls.push([String(k), ...a]);
      };
    },
    set(t, k, v) {
      t[k] = v;
      calls.push([`set:${String(k)}`, v]);
      return true;
    },
  }) as unknown as CanvasRenderingContext2D & Record<string, unknown>;
}

const stroke = (id: number, p: number[], done = true, c = 0, s = 0): Stroke => ({ id, c, s, p, done });

describe('paintStroke', () => {
  it('ignores strokes with fewer than two coordinates', () => {
    const calls: Call[] = [];
    paintStroke(recordingContext(null, calls), stroke(1, []));
    expect(calls).toHaveLength(0);
  });

  it('a single point is a filled dot in the stroke colour and size', () => {
    const calls: Call[] = [];
    const ctx = recordingContext(null, calls);
    paintStroke(ctx, stroke(1, [10, 20], true, 2, 1));
    expect(ctx.fillStyle).toBe(COLORS[2]);
    expect(calls).toContainEqual(['arc', 10, 20, SIZES[1] / 2, 0, Math.PI * 2]);
    expect(calls.at(-1)).toEqual(['fill']);
  });

  it('the eraser paints paper; unknown colour/size fall back to the first', () => {
    const calls: Call[] = [];
    const ctx = recordingContext(null, calls);
    paintStroke(ctx, stroke(1, [0, 0], true, ERASER, 0));
    expect(ctx.fillStyle).toBe(PAPER);
    paintStroke(ctx, stroke(2, [5, 5], true, 99, 99));
    expect(ctx.fillStyle).toBe(COLORS[0]);
    expect(calls).toContainEqual(['arc', 5, 5, SIZES[0] / 2, 0, Math.PI * 2]);
  });

  it('a polyline is smoothed through the midpoints', () => {
    const calls: Call[] = [];
    const ctx = recordingContext(null, calls);
    paintStroke(ctx, stroke(1, [0, 0, 10, 10, 20, 0, 30, 10], true, 1, 2));
    expect(ctx.strokeStyle).toBe(COLORS[1]);
    expect(ctx.lineWidth).toBe(SIZES[2]);
    expect(ctx.lineCap).toBe('round');
    const names = calls.map((c) => c[0]).filter((n) => !n.startsWith('set:'));
    expect(names).toEqual(['beginPath', 'moveTo', 'quadraticCurveTo', 'quadraticCurveTo', 'lineTo', 'stroke']);
    expect(calls).toContainEqual(['quadraticCurveTo', 10, 10, 15, 5]);
    expect(calls).toContainEqual(['lineTo', 30, 10]);
  });
});

describe('Sketch', () => {
  let calls: Call[];
  let baseCalls: Call[];
  let rafs: Map<number, FrameRequestCallback>;
  let rafSeq: number;
  let roCallbacks: (() => void)[];
  let disconnected: number;
  let rect: { left: number; top: number; width: number; height: number };
  let canvas: HTMLCanvasElement;
  const origGetContext = HTMLCanvasElement.prototype.getContext;

  beforeEach(() => {
    calls = [];
    baseCalls = [];
    rafs = new Map();
    rafSeq = 0;
    roCallbacks = [];
    disconnected = 0;
    rect = { left: 0, top: 0, width: 400, height: 300 };
    canvas = document.createElement('canvas');
    canvas.getBoundingClientRect = () => ({ ...rect, right: 0, bottom: 0, x: 0, y: 0, toJSON() {} }) as DOMRect;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
      return recordingContext(this, this === canvas ? calls : baseCalls);
    } as unknown as typeof origGetContext;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafs.set(++rafSeq, cb);
      return rafSeq;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => rafs.delete(id));
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          roCallbacks.push(cb);
        }
        observe() {}
        disconnect() {
          disconnected++;
        }
      },
    );
    vi.stubGlobal('devicePixelRatio', 1);
  });
  afterEach(() => {
    HTMLCanvasElement.prototype.getContext = origGetContext;
    vi.unstubAllGlobals();
  });

  const flushRaf = () => {
    const cbs = [...rafs.values()];
    rafs.clear();
    cbs.forEach((cb) => cb(0));
  };
  const painted = (list: Call[]) => list.filter((c) => c[0] === 'arc' || c[0] === 'stroke').length;

  it('sizes the canvas to its element and paints paper on creation', () => {
    const sk = new Sketch(canvas);
    expect(canvas.width).toBe(400);
    expect(canvas.height).toBe(300);
    expect(baseCalls).toContainEqual(['fillRect', 0, 0, 400, 300]);
    expect(calls).toContainEqual(['drawImage', expect.anything(), 0, 0]);
    expect(sk.strokes).toEqual([]);
    expect(sk.totalPoints).toBe(0);
    expect(sk.maxId()).toBe(0);
  });

  it('a zero-size element still gets a 1×1 canvas; resizing again at the same size is a no-op', () => {
    rect = { left: 0, top: 0, width: 0, height: 0 };
    vi.stubGlobal('devicePixelRatio', 0);
    new Sketch(canvas);
    expect(canvas.width).toBe(1);
    expect(canvas.height).toBe(1);
    const n = baseCalls.length;
    roCallbacks[0]();
    expect(baseCalls.length).toBe(n);
    rect = { left: 0, top: 0, width: 200, height: 100 };
    roCallbacks[0]();
    expect(canvas.width).toBe(200);
    expect(baseCalls.length).toBeGreaterThan(n);
  });

  it('maps client coordinates to logical ones, clamped to the canvas', () => {
    rect = { left: 100, top: 50, width: 400, height: 300 };
    const sk = new Sketch(canvas);
    expect(sk.toLogical(300, 200)).toEqual([400, 300]);
    expect(sk.toLogical(0, 0)).toEqual([0, 0]);
    expect(sk.toLogical(10_000, 10_000)).toEqual([800, 600]);
  });

  it('caches finished strokes on the base layer and repaints only live ones', () => {
    const sk = new Sketch(canvas);
    sk.setAll([stroke(1, [1, 1]), stroke(4, [2, 2, 3, 3, 4, 4], false)]);
    expect(sk.maxId()).toBe(4);
    expect(sk.totalPoints).toBe(4);
    baseCalls.length = 0;
    calls.length = 0;
    flushRaf();
    expect(painted(baseCalls)).toBe(1);
    expect(painted(calls)).toBe(1);
    // a second request while one is pending is coalesced
    sk.request();
    sk.request();
    expect(rafs.size).toBe(1);
    flushRaf();
  });

  it('add / points / end update strokes and report unknown ids', () => {
    const sk = new Sketch(canvas);
    sk.add(stroke(1, [0, 0], false));
    expect(sk.points(9, 1, [1, 1])).toBe(false);
    expect(sk.points(1, 1, [5, 5, 6, 6])).toBe(true);
    expect(sk.strokes[0].p).toEqual([0, 0, 5, 5, 6, 6]);
    // a resend from an earlier index replaces the tail
    expect(sk.points(1, 2, [7, 7])).toBe(true);
    expect(sk.strokes[0].p).toEqual([0, 0, 5, 5, 7, 7]);
    expect(sk.end(9, [])).toBe(false);
    expect(sk.end(1, [0, 0, 1, 1])).toBe(true);
    expect(sk.strokes[0]).toMatchObject({ p: [0, 0, 1, 1], done: true });
    // points for a finished stroke are ignored but accepted
    expect(sk.points(1, 0, [9, 9])).toBe(true);
    expect(sk.strokes[0].p).toEqual([0, 0, 1, 1]);
    flushRaf();
    // ending a stroke already baked into the base invalidates the cache
    baseCalls.length = 0;
    expect(sk.end(1, [3, 3])).toBe(true);
    flushRaf();
    expect(baseCalls.some((c) => c[0] === 'fillRect')).toBe(true);
  });

  it('undo pops the last stroke (re-baking if it was cached); clear empties', () => {
    const sk = new Sketch(canvas);
    sk.undo(); // nothing to undo
    sk.setAll([stroke(1, [1, 1]), stroke(2, [2, 2], false)]);
    flushRaf();
    baseCalls.length = 0;
    sk.undo(); // live stroke: just a repaint
    flushRaf();
    expect(baseCalls.some((c) => c[0] === 'fillRect')).toBe(false);
    sk.undo(); // cached stroke: re-bake
    flushRaf();
    expect(baseCalls.some((c) => c[0] === 'fillRect')).toBe(true);
    expect(sk.strokes).toEqual([]);
    sk.add(stroke(3, [1, 1]));
    sk.clear();
    expect(sk.strokes).toEqual([]);
  });

  it('destroy disconnects the observer and cancels a pending frame', () => {
    const sk = new Sketch(canvas);
    sk.request();
    expect(rafs.size).toBe(1);
    sk.destroy();
    expect(disconnected).toBe(1);
    expect(rafs.size).toBe(0);
    sk.destroy(); // no frame pending
    expect(disconnected).toBe(2);
  });
});
