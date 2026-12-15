/**
 * Canvas test doubles for the jigsaw tests (happy-dom has no 2D canvas, Path2D or image decoding).
 *
 * - `installFakeCanvas()` patches HTMLCanvasElement#getContext with a recording context (every call is
 *   logged in `ctxOf(canvas).calls`; property writes are kept) and installs a `Path2D` that tracks the
 *   bounding box of its points, so `isPointInPath` answers "inside the bounding box".
 * - `FakeImage` stands in for `Image`: loading is triggered by hand with `load()` / `fail()`.
 */
import { vi } from 'vitest';

export type Call = [name: string, args: unknown[]];

export interface FakeCtx {
  canvas: HTMLCanvasElement;
  calls: Call[];
  [k: string]: unknown;
}

export class FakePath2D {
  pts: number[] = [];
  ops: string[] = [];
  private add(name: string, ...xy: number[]) {
    this.ops.push(name);
    this.pts.push(...xy);
  }
  moveTo(x: number, y: number) {
    this.add('moveTo', x, y);
  }
  lineTo(x: number, y: number) {
    this.add('lineTo', x, y);
  }
  bezierCurveTo(a: number, b: number, c: number, d: number, x: number, y: number) {
    this.add('bezierCurveTo', a, b, c, d, x, y);
  }
  rect(x: number, y: number, w: number, h: number) {
    this.add('rect', x, y, x + w, y + h);
  }
  closePath() {
    this.ops.push('closePath');
  }
  addPath(p: FakePath2D) {
    this.ops.push('addPath');
    this.pts.push(...p.pts);
  }
  bbox(): [number, number, number, number] {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < this.pts.length; i += 2) {
      x0 = Math.min(x0, this.pts[i]);
      y0 = Math.min(y0, this.pts[i + 1]);
      x1 = Math.max(x1, this.pts[i]);
      y1 = Math.max(y1, this.pts[i + 1]);
    }
    return [x0, y0, x1, y1];
  }
  contains(x: number, y: number) {
    const [x0, y0, x1, y1] = this.bbox();
    return x >= x0 && x <= x1 && y >= y0 && y <= y1;
  }
}

const contexts = new WeakMap<HTMLCanvasElement, FakeCtx>();

function fakeContext(canvas: HTMLCanvasElement): FakeCtx {
  const store: FakeCtx = { canvas, calls: [] };
  return new Proxy(store, {
    get(t, k) {
      if (k in t) return t[k as string];
      if (typeof k === 'symbol' || k === 'then') return undefined;
      return (...args: unknown[]) => {
        t.calls.push([k, args]);
        if (k === 'isPointInPath') {
          const [p, x, y] = args as [FakePath2D, number, number];
          return p instanceof FakePath2D && p.contains(x, y);
        }
        if (k === 'createLinearGradient' || k === 'createRadialGradient') {
          const stops: unknown[] = [];
          return { stops, addColorStop: (o: number, c: string) => stops.push([o, c]) };
        }
        return undefined;
      };
    },
    set(t, k, v) {
      t[k as string] = v;
      // Property writes are logged too (as "=name"), so tests can see what was set before a call.
      t.calls.push([`=${String(k)}`, [v]]);
      return true;
    },
  });
}

/** The fake 2D context of a canvas (created on first use). */
export function ctxOf(canvas: HTMLCanvasElement): FakeCtx {
  let c = contexts.get(canvas);
  if (!c) {
    c = fakeContext(canvas);
    contexts.set(canvas, c);
  }
  return c;
}

/** Calls named `name` on a context. */
export const callsOf = (ctx: FakeCtx, name: string) => ctx.calls.filter((c) => c[0] === name).map((c) => c[1]);

export function installFakeCanvas() {
  const orig = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
    return ctxOf(this);
  } as unknown as typeof orig;
  const had = 'Path2D' in globalThis;
  const prev = (globalThis as { Path2D?: unknown }).Path2D;
  (globalThis as { Path2D?: unknown }).Path2D = FakePath2D;
  return () => {
    HTMLCanvasElement.prototype.getContext = orig;
    if (had) (globalThis as { Path2D?: unknown }).Path2D = prev;
    else delete (globalThis as { Path2D?: unknown }).Path2D;
  };
}

/** A stand-in for HTMLImageElement whose loading is driven by the test. */
export class FakeImage {
  static all: FakeImage[] = [];
  naturalWidth = 1600;
  naturalHeight = 1200;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  decode = vi.fn(() => Promise.resolve());
  private _src = '';
  constructor() {
    FakeImage.all.push(this);
  }
  get src() {
    return this._src;
  }
  set src(v: string) {
    this._src = v;
  }
  load() {
    this.onload?.();
  }
  fail() {
    this.onerror?.();
  }
}
