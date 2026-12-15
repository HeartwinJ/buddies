import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);
vi.mock('../sound.ts', async (orig) => ({ ...(await orig<typeof import('../sound.ts')>()), play: vi.fn() }));

import { trails as T, type LtState, type LtView } from '../../../shared/games/trails.ts';
import type { PlayerPublic } from '../../../shared/protocol.ts';
import { play } from '../sound.ts';
import { makePlayer, makeRoom } from '../test/fakeNet.ts';
import { renderWithTheme } from '../test/render.tsx';
import { Trails } from './Trails.tsx';

// ---------- canvas / layout / frame fakes ----------

interface Call {
  m: string;
  args: unknown[];
  canvas: HTMLCanvasElement;
}
let calls: Call[] = [];
let noContext: (c: HTMLCanvasElement) => boolean = () => false;
function fakeContext(canvas: HTMLCanvasElement): unknown {
  const store: Record<string | symbol, unknown> = { canvas };
  return new Proxy(store, {
    get(t, k) {
      if (k in t) return t[k];
      if (k === 'createRadialGradient' || k === 'createLinearGradient') return () => ({ addColorStop() {} });
      return (...args: unknown[]) => void calls.push({ m: String(k), args, canvas });
    },
    set(t, k, v) {
      t[k] = v;
      return true;
    },
  });
}
const drawn = (m: string, onScreen?: boolean) =>
  calls.filter((c) => c.m === m && (onScreen === undefined || c.canvas.isConnected === onScreen));

let stage = { width: 900, height: 700 };
let clock = 10_000;
let rafs = new Map<number, FrameRequestCallback>();
let rafId = 1;
const frame = (dt = 16) => {
  clock += dt;
  act(() => {
    const due = [...rafs.values()];
    rafs.clear();
    for (const cb of due) cb(clock);
  });
};
const origMatchMedia = window.matchMedia;
const setCoarse = (coarse: boolean) => {
  window.matchMedia = ((q: string) => ({ matches: coarse && q === '(pointer: coarse)', media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
};

beforeEach(() => {
  calls = [];
  noContext = () => false;
  stage = { width: 900, height: 700 };
  clock = 10_000;
  rafs = new Map();
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    rafs.set(rafId, cb);
    return rafId++;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => rafs.delete(id));
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ ...stage, left: 0, top: 0 }) as DOMRect);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return (noContext(this) ? null : fakeContext(this)) as RenderingContext;
  });
  setCoarse(false);
  vi.mocked(play).mockClear();
});
afterEach(() => {
  window.matchMedia = origMatchMedia;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// ---------- game state ----------

function lcg(seed: number) {
  let x = seed >>> 0;
  return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
const rnd = lcg(11);

function countdown(players = ['p1', 'p2'], options: Record<string, string | number> = {}): LtState {
  const s = T.setup({ players, options, random: rnd });
  T.tick!(s, Date.now(), rnd);
  return s;
}
function playing(players?: string[], options?: Record<string, string | number>): LtState {
  const s = countdown(players, options);
  T.tick!(s, s.deadline!, rnd);
  expect(s.phase).toBe('play');
  return s;
}
const step = (s: LtState) => T.tick!(s, s.nextAt, rnd);

const NAMES: Record<string, string> = { p1: 'Alice', p2: 'Bob', p3: 'Cara' };
function mount(s: LtState, me = 'p1', players: PlayerPublic[] = [makePlayer(1), makePlayer(2), makePlayer(3)]) {
  const send = vi.fn().mockResolvedValue({ ok: true });
  const room = makeRoom({ you: me, players, status: 'playing', selectedGame: 'trails' });
  const ui = (v: LtView) => <Trails view={v} room={room} seats={[]} me={me} send={send} nameOf={(id) => NAMES[id] ?? '?'} />;
  const utils = renderWithTheme(ui(T.view(s, me)));
  return { send, update: (st: LtState) => utils.rerender(ui(T.view(st, me))), ...utils };
}
const key = (k: string, init: KeyboardEventInit = {}, target: Element | Window = window) => fireEvent.keyDown(target, { key: k, ...init });
const arena = () => screen.getByRole('img', { name: /^Arena/ });

describe('Trails: countdown and steering', () => {
  it('shows the round, the countdown and your colour; arrow keys and WASD steer', () => {
    const s = countdown();
    const { send } = mount(s);
    expect(screen.getByText('Round 1')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('this colour')).toHaveStyle({ color: makePlayer(1).color });
    expect(screen.getByRole('status')).toHaveTextContent('Arrow keys or WASD to turn');
    expect(arena()).toHaveAccessibleName('Arena, 2 riders still moving');

    key('ArrowLeft');
    expect(send).toHaveBeenLastCalledWith({ type: 'turn', dir: 3 });
    key('s', { code: 'KeyS' });
    expect(send).toHaveBeenLastCalledWith({ type: 'turn', dir: 2 });
    key('ArrowUp', { repeat: true });
    key('q'); // not a direction
    key('ArrowUp', { ctrlKey: true });
    key('ArrowUp', { metaKey: true });
    key('ArrowUp', { altKey: true });
    const input = document.createElement('textarea');
    document.body.appendChild(input);
    key('ArrowUp', {}, input);
    input.remove();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('shows a placeholder before the first round, when you are not riding yet', () => {
    mount(T.setup({ players: ['p1', 'p2'], options: {}, random: rnd }));
    expect(screen.getByText('…')).toBeInTheDocument();
    expect(screen.queryByText('this colour')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('You joined mid-match — you’ll ride from the next round');
  });

  it('turns on swipes across the arena (touch only), every ~22px', () => {
    const s = playing();
    const { send } = mount(s);
    const c = arena();
    fireEvent.pointerMove(c, { pointerId: 1, clientX: 100, clientY: 100 }); // no swipe yet
    fireEvent.pointerDown(c, { pointerType: 'mouse', pointerId: 1, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(c, { pointerId: 1, clientX: 200, clientY: 100 });
    expect(send).not.toHaveBeenCalled();

    fireEvent.pointerDown(c, { pointerType: 'touch', pointerId: 2, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(c, { pointerId: 3, clientX: 200, clientY: 100 }); // another finger
    fireEvent.pointerMove(c, { pointerId: 2, clientX: 110, clientY: 105 }); // too short
    expect(send).not.toHaveBeenCalled();
    fireEvent.pointerMove(c, { pointerId: 2, clientX: 130, clientY: 100 });
    expect(send).toHaveBeenLastCalledWith({ type: 'turn', dir: 1 });
    fireEvent.pointerMove(c, { pointerId: 2, clientX: 130, clientY: 130 });
    expect(send).toHaveBeenLastCalledWith({ type: 'turn', dir: 2 });
    fireEvent.pointerMove(c, { pointerId: 2, clientX: 100, clientY: 130 });
    expect(send).toHaveBeenLastCalledWith({ type: 'turn', dir: 3 });
    fireEvent.pointerMove(c, { pointerId: 2, clientX: 100, clientY: 100 });
    expect(send).toHaveBeenLastCalledWith({ type: 'turn', dir: 0 });
    fireEvent.pointerUp(c, { pointerId: 2 });
    fireEvent.pointerMove(c, { pointerId: 2, clientX: 300, clientY: 100 });
    expect(send).toHaveBeenCalledTimes(4);

    fireEvent.pointerDown(c, { pointerType: 'pen', pointerId: 4, clientX: 0, clientY: 0 });
    fireEvent.pointerCancel(c, { pointerId: 4 });
    fireEvent.pointerMove(c, { pointerId: 4, clientX: 0, clientY: 100 });
    expect(send).toHaveBeenCalledTimes(4);
  });

  it('offers a d-pad on touch screens and narrow stages', () => {
    setCoarse(true);
    const s = playing();
    const { send, container, unmount } = mount(s);
    expect(container.querySelector('.lt')).toHaveClass('lt-touch');
    expect(screen.getByRole('status')).toHaveTextContent('Swipe the arena or use the pad to turn');
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Right' }));
    expect(send).toHaveBeenLastCalledWith({ type: 'turn', dir: 1 });
    unmount();

    setCoarse(false);
    stage = { width: 500, height: 400 };
    mount(s);
    expect(screen.getByRole('group', { name: 'Direction pad' })).toBeInTheDocument();
  });
});

describe('Trails: crashes, rounds and status', () => {
  it('plays a crash sound when someone else crashes, and the lose sound when you do', () => {
    const s = playing(['p1', 'p2', 'p3']);
    const { update, send } = mount(s);
    s.riders.p2.alive = false;
    s.riders.p2.crashedAt = s.t;
    update(s);
    expect(play).toHaveBeenCalledWith('capture');
    expect(play).not.toHaveBeenCalledWith('lose');
    s.riders.p1.alive = false;
    update(s);
    expect(play).toHaveBeenCalledWith('lose');
    expect(screen.getByRole('status')).toHaveTextContent('You crashed — watching the rest of the round');
    key('ArrowUp');
    expect(send).not.toHaveBeenCalled();
  });

  function endRound(winner: string | null, target = 3, players = ['p1', 'p2']) {
    const s = playing(players, { target });
    const m = mount(s);
    for (const id of players) s.riders[id].alive = id === winner;
    step(s);
    expect(s.phase).toBe('roundover');
    m.update(s);
    return { s, ...m };
  }

  it('celebrates your round win', () => {
    endRound('p1');
    expect(screen.getByText('You win the round!')).toBeInTheDocument();
    expect(screen.getByText('First to 3 takes the match')).toBeInTheDocument();
    expect(play).toHaveBeenCalledWith('win');
  });

  it('names another winner, or a head-on draw', () => {
    const { unmount } = endRound('p2');
    expect(screen.getByText('Bob wins the round')).toHaveStyle({ color: makePlayer(2).color });
    expect(play).toHaveBeenCalledWith('move');
    unmount();
    endRound(null, 1);
    expect(screen.getByText('Head-on — nobody wins')).toBeInTheDocument();
    expect(screen.queryByText(/takes the match/)).toBeNull();
    expect(play).toHaveBeenCalledWith('draw');
  });

  it('falls back for riders missing from the room', () => {
    const s = playing();
    s.riders.p1.alive = false;
    step(s);
    mount(s, 'p1', [makePlayer(1)]);
    expect(screen.getByText('? wins the round')).toBeInTheDocument();
    frame();
  });

  it('tells spectators, late joiners and everyone at the end what is going on', () => {
    const s = playing();
    const a = mount(s, 'p9');
    expect(screen.getByRole('status')).toHaveTextContent('You’re watching');
    a.unmount();
    T.playerJoined!(s, 'p3');
    const b = mount(s, 'p3');
    expect(screen.getByRole('status')).toHaveTextContent('You joined mid-match');
    b.unmount();

    s.riders.p2.alive = false;
    s.target = 1;
    step(s);
    T.tick!(s, s.deadline!, rnd);
    expect(s.phase).toBe('done');
    const c = mount(s, 'p1');
    expect(screen.getByRole('status')).toHaveTextContent('Match over');
    c.unmount();
    setCoarse(true);
    mount(s, 'p3');
    expect(screen.getByRole('status')).toHaveTextContent('Match over');
    expect(screen.queryByRole('group', { name: 'Direction pad' })).toBeNull();
  });
});

describe('Trails: drawing', () => {
  it('draws nothing until the stage is measured, or without a 2D context', () => {
    stage = { width: 0, height: 0 };
    const a = mount(playing());
    frame();
    a.unmount();
    stage = { width: 900, height: 700 };
    noContext = () => true;
    mount(playing());
    frame();
    expect(calls).toHaveLength(0);
  });

  it('copes when the off-screen layers have no 2D context', () => {
    noContext = (c) => !c.isConnected;
    stage = { width: 684, height: 700 };
    mount(playing());
    frame();
    expect(drawn('drawImage', true)).toHaveLength(0);
    expect(drawn('arc', true).length).toBeGreaterThan(0); // heads still drawn
  });

  it('copes when only the backdrop has no 2D context', () => {
    const detached: HTMLCanvasElement[] = [];
    noContext = (c) => {
      if (c.isConnected) return false;
      if (!detached.includes(c)) detached.push(c);
      return detached.indexOf(c) === 1; // the layer works, the backdrop doesn't
    };
    stage = { width: 804, height: 700 };
    mount(playing());
    frame();
    expect(drawn('drawImage', false)).toHaveLength(0); // no backdrop to copy
    expect(drawn('drawImage', true)).toHaveLength(1);
  });

  it('paints the backdrop once per size (grid dots when cells are big enough), then only new trail cells', () => {
    stage = { width: 764, height: 700 };
    const s = playing();
    const { update } = mount(s);
    frame();
    const strokeRects = drawn('strokeRect', false).length;
    expect(strokeRects).toBe(1); // backdrop border
    const dots = drawn('fillRect', false).length;
    expect(dots).toBeGreaterThan(1000); // dot grid + trails
    calls = [];
    frame();
    expect(drawn('fillRect', false)).toHaveLength(0); // nothing new to paint

    step(s);
    update(s);
    frame();
    // Incremental: only a handful of cells and tube joints, no backdrop.
    expect(drawn('strokeRect', false)).toHaveLength(0);
    expect(drawn('fillRect', false).length).toBeLessThan(40);
    // Moving heads are drawn live, sliding into their new cell.
    calls = [];
    frame(50);
    expect(drawn('fillRect', true).length).toBeGreaterThanOrEqual(4);
    step(s);
    update(s);
    frame();
  });

  it('skips the dot grid on tiny cells and repaints from scratch for a new round', () => {
    stage = { width: 150, height: 150 };
    const s = playing();
    const { update } = mount(s);
    frame();
    expect(drawn('fillRect', false).length).toBeLessThan(20);
    s.riders.p2.alive = false;
    step(s);
    T.tick!(s, s.deadline!, rnd);
    expect(s.round).toBe(1);
    update(s);
    calls = [];
    frame();
    expect(drawn('drawImage', false)).toHaveLength(1); // cached backdrop copied in again
  });

  it('shows headings and rings you during the countdown', () => {
    mount(countdown());
    frame();
    expect(drawn('stroke', true)).toHaveLength(3); // two heading arrows + your ring
  });

  it('draws wrecks and crash bursts, which fade away', () => {
    const s = playing(['p1', 'p2', 'p3']);
    const { update } = mount(s);
    frame();
    s.riders.p2.alive = false;
    update(s);
    calls = [];
    frame(100);
    // Wreck cross + burst ring.
    expect(drawn('stroke', true)).toHaveLength(2);
    calls = [];
    frame(1000);
    expect(drawn('stroke', true)).toHaveLength(1); // the burst is gone, the wreck stays
  });

  it('draws trail cells whose rider is unknown in a neutral colour', () => {
    stage = { width: 724, height: 700 };
    const s = playing();
    s.grid[0] = 7;
    s.grid[1] = 7;
    s.grid[s.w] = 7;
    mount(s, 'p1', [makePlayer(1)]);
    frame();
    const styles = calls.filter((c) => c.m === 'fillRect' && !c.canvas.isConnected).length;
    expect(styles).toBeGreaterThan(0);
  });
});
