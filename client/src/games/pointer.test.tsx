import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { useRef } from 'react';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);

import type { PointerRelay } from '../../../shared/protocol.ts';
import { fakeNet, makePlayer, makeRoom } from '../test/fakeNet.ts';
import { createPointerSender, RemotePointers, useRemoteHover, useSharedPointer, type PointerProjection } from './pointer.tsx';

// pointer.tsx subscribes to relayed pointers once, at import: grab that listener before any reset.
const relay = (fakeNet.onPointer.mock.calls[0] as [(p: PointerRelay) => void])[0];
const push = (p: PointerRelay) => act(() => relay(p));

let clock = 1000;
let rafs: Map<number, FrameRequestCallback>;
let rafId = 1;
const frame = () =>
  act(() => {
    const due = [...rafs.values()];
    rafs.clear();
    for (const cb of due) cb(clock);
  });

const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} }) as DOMRect;

function pointer(type: string, init: PointerEventInit, target: EventTarget = window) {
  clock += 1000; // well past the send throttle
  act(() => {
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, ...init }));
  });
}

beforeEach(() => {
  clock = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  rafs = new Map();
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    rafs.set(rafId, cb);
    return rafId++;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => rafs.delete(id));
  // Park the remembered mouse position off every board.
  window.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', clientX: -999, clientY: -999 }));
  fakeNet.sendPointer.mockClear();
  fakeNet.setState({
    room: makeRoom({ status: 'playing', players: [makePlayer(1), makePlayer(2), makePlayer(3), makePlayer(4, { connected: false })] }),
  });
});
afterEach(() => {
  for (const p of ['p1', 'p2', 'p3', 'p4', 'p9']) push({ p, s: 'board', pos: null });
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('createPointerSender', () => {
  it('throttles moves (keeping the latest as a trailing update), sends taps at once and withdraws on hide', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const out = createPointerSender('sea', 60);
    out.hide(); // nothing shown yet: nothing to withdraw
    expect(fakeNet.sendPointer).not.toHaveBeenCalled();

    out.move([1.5, -0.2], { c: '12', k: 'line:3' });
    expect(fakeNet.sendPointer).toHaveBeenLastCalledWith({ s: 'sea', pos: [1, 0], c: '12', k: 'line:3' });

    clock += 10;
    out.move([0.123456, 0.5]);
    clock += 10;
    out.move([0.25, 0.75]);
    expect(fakeNet.sendPointer).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(49);
    expect(fakeNet.sendPointer).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1); // 60ms after the last send
    expect(fakeNet.sendPointer).toHaveBeenCalledTimes(2);
    expect(fakeNet.sendPointer).toHaveBeenLastCalledWith({ s: 'sea', pos: [0.25, 0.75] });

    clock += 5;
    out.move([0.1, 0.1]); // queued…
    out.move([0.2, 0.2], { tap: true }); // …but a tap goes straight out
    expect(fakeNet.sendPointer).toHaveBeenLastCalledWith({ s: 'sea', pos: [0.2, 0.2], tap: true });
    vi.advanceTimersByTime(100);
    expect(fakeNet.sendPointer).toHaveBeenCalledTimes(3);

    clock += 5;
    out.move([0.3, 0.3]); // queued, then withdrawn
    out.hide();
    vi.advanceTimersByTime(100);
    expect(fakeNet.sendPointer).toHaveBeenCalledTimes(4);
    expect(fakeNet.sendPointer).toHaveBeenLastCalledWith({ s: 'sea', pos: null });
    out.hide();
    expect(fakeNet.sendPointer).toHaveBeenCalledTimes(4);

    // Rounded to 4 places.
    clock += 1000;
    createPointerSender('x').move([0.123456, 0.987654]);
    expect(fakeNet.sendPointer).toHaveBeenLastCalledWith({ s: 'x', pos: [0.1235, 0.9877] });
  });
});

// ---------- sending from a board ----------

function Board({ active, flip, keyAt, surface }: { active: boolean; flip?: boolean; keyAt?: (x: number, y: number) => string | null; surface?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const overlay = useSharedPointer(ref, { active, flip, keyAt, surface });
  return (
    <>
      <div ref={ref} data-testid="board">
        <div data-ptr="7" data-testid="cell" />
      </div>
      {overlay}
    </>
  );
}

function setupBoard() {
  const board = document.querySelector('[data-testid="board"]') as HTMLElement;
  const cell = document.querySelector('[data-testid="cell"]') as HTMLElement;
  board.getBoundingClientRect = () => rect(100, 100, 200, 100);
  cell.getBoundingClientRect = () => rect(150, 120, 50, 20);
  return { board, cell };
}

describe('usePointerSend (via useSharedPointer)', () => {
  it('shares mouse moves over the board (relative to the board, or the hovered cell) and hides when leaving', () => {
    const keyAt = vi.fn((x: number) => (x > 200 ? 'right' : null));
    const { unmount } = render(<Board active keyAt={keyAt} />);
    const { board, cell } = setupBoard();
    const at = vi.spyOn(document, 'elementFromPoint').mockReturnValue(board);

    pointer('pointermove', { pointerType: 'mouse', clientX: 150, clientY: 125 });
    expect(fakeNet.sendPointer).toHaveBeenLastCalledWith({ s: 'board', pos: [0.25, 0.25] });

    pointer('pointermove', { pointerType: 'mouse', clientX: 250, clientY: 150 });
    expect(fakeNet.sendPointer).toHaveBeenLastCalledWith({ s: 'board', pos: [0.75, 0.5], k: 'right' });

    at.mockReturnValue(cell);
    pointer('pointermove', { pointerType: 'mouse', clientX: 160, clientY: 125 });
    expect(fakeNet.sendPointer).toHaveBeenLastCalledWith({ s: 'board', pos: [0.2, 0.25], c: '7' });

    // Touch moves are ignored (touch shares on press).
    const n = fakeNet.sendPointer.mock.calls.length;
    pointer('pointermove', { pointerType: 'touch', clientX: 160, clientY: 125 });
    expect(fakeNet.sendPointer).toHaveBeenCalledTimes(n);

    // Off the board: withdrawn.
    pointer('pointermove', { pointerType: 'mouse', clientX: 10, clientY: 10 });
    expect(fakeNet.sendPointer).toHaveBeenLastCalledWith({ s: 'board', pos: null });

    unmount();
  });

  it('shares touch presses as taps, ignoring mouse presses and presses off the board', () => {
    render(<Board active />);
    const { board } = setupBoard();
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(board);
    pointer('pointerdown', { pointerType: 'mouse', clientX: 150, clientY: 150 });
    pointer('pointerdown', { pointerType: 'touch', clientX: 5, clientY: 5 });
    expect(fakeNet.sendPointer).not.toHaveBeenCalled();
    pointer('pointerdown', { pointerType: 'pen', clientX: 300, clientY: 200 });
    expect(fakeNet.sendPointer).toHaveBeenLastCalledWith({ s: 'board', pos: [1, 1], tap: true });
  });

  it('mirrors positions on a flipped board', () => {
    render(<Board active flip surface="sea:p1" />);
    const { board } = setupBoard();
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(board);
    pointer('pointermove', { pointerType: 'mouse', clientX: 150, clientY: 125 });
    expect(fakeNet.sendPointer).toHaveBeenLastCalledWith({ s: 'sea:p1', pos: [0.75, 0.75] });
  });

  it('withdraws when the mouse leaves the window or the window loses focus, and on unmount', () => {
    const { unmount } = render(<Board active />);
    const { board } = setupBoard();
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(board);
    const show = () => pointer('pointermove', { pointerType: 'mouse', clientX: 150, clientY: 125 });
    const hidden = () => expect(fakeNet.sendPointer).toHaveBeenLastCalledWith({ s: 'board', pos: null });

    show();
    pointer('pointerout', { pointerType: 'mouse', relatedTarget: board }, board); // moving within the page
    pointer('pointerout', { pointerType: 'touch' }, board);
    expect(fakeNet.sendPointer).toHaveBeenLastCalledWith({ s: 'board', pos: [0.25, 0.25] });
    pointer('pointerout', { pointerType: 'mouse' }, board);
    hidden();

    show();
    act(() => {
      window.dispatchEvent(new Event('blur'));
    });
    hidden();

    show();
    unmount();
    hidden();
  });

  it('shares a mouse already resting on the board as soon as it becomes active', () => {
    const { rerender } = render(<Board active={false} />);
    const { board } = setupBoard();
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(board);
    pointer('pointermove', { pointerType: 'mouse', clientX: 200, clientY: 150 });
    expect(fakeNet.sendPointer).not.toHaveBeenCalled(); // not my turn
    rerender(<Board active />);
    expect(fakeNet.sendPointer).toHaveBeenLastCalledWith({ s: 'board', pos: [0.5, 0.5] });
  });

  it('skips boards that are not laid out', () => {
    render(<Board active />);
    const board = document.querySelector('[data-testid="board"]') as HTMLElement;
    let r = rect(0, 0, 0, 0);
    board.getBoundingClientRect = () => r;
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(null);
    pointer('pointermove', { pointerType: 'mouse', clientX: 0, clientY: 0 });
    r = rect(0, 0, 10, 0);
    pointer('pointermove', { pointerType: 'mouse', clientX: 0, clientY: 0 });
    expect(fakeNet.sendPointer).not.toHaveBeenCalled();
  });

  it('does nothing without a board element', () => {
    function NoBoard() {
      const ref = useRef<HTMLDivElement>(null);
      return <>{useSharedPointer(ref, { active: true })}</>;
    }
    render(<NoBoard />);
    pointer('pointermove', { pointerType: 'mouse', clientX: 1, clientY: 1 });
    expect(fakeNet.sendPointer).not.toHaveBeenCalled();
  });
});

// ---------- showing ----------

const layer = () => document.querySelector('.ptr-layer') as HTMLElement;
const ptrOf = (name: string) => [...layer().querySelectorAll<HTMLElement>('.ptr')].find((el) => el.textContent === name)!;

describe('RemotePointers', () => {
  it('places other connected players’ pointers over the board, smoothing mouse moves', () => {
    render(<Board active={false} />);
    setupBoard();
    expect(layer()).toHaveAttribute('aria-hidden', 'true');
    push({ p: 'p1', s: 'board', pos: [0.5, 0.5] }); // me: never shown
    push({ p: 'p4', s: 'board', pos: [0.5, 0.5] }); // disconnected
    push({ p: 'p9', s: 'board', pos: [0.5, 0.5] }); // not in the room
    push({ p: 'p3', s: 'other', pos: [0.5, 0.5] }); // another surface
    expect(layer().querySelectorAll('.ptr')).toHaveLength(0);

    push({ p: 'p2', s: 'board', pos: [0.5, 0.5] });
    const bob = ptrOf('Bob');
    expect(bob).toHaveClass('mouse');
    expect(bob.querySelector('svg.ptr-arrow')).not.toBeNull();
    expect(bob.parentElement!.style.getPropertyValue('--pc')).toBe(makePlayer(2).color);
    frame();
    expect(bob.style.visibility).toBe('');
    expect(bob.style.transform).toBe('translate(200px, 150px)');

    push({ p: 'p2', s: 'board', pos: [1, 1] });
    frame();
    // 35% of the way from (200,150) to (300,200).
    expect(bob.style.transform).toBe('translate(235px, 167.5px)');
  });

  it('outlines the shared cell, hides pointers whose cell is gone, and snaps on taps', () => {
    render(<Board active={false} />);
    setupBoard();
    push({ p: 'p2', s: 'board', pos: [0.5, 0.5], c: '7' });
    frame();
    const bob = ptrOf('Bob');
    const outline = bob.previousElementSibling as HTMLElement;
    expect(bob.style.transform).toBe('translate(175px, 130px)');
    expect(outline.style.display).toBe('');
    expect(outline.style.transform).toBe('translate(150px, 120px)');
    expect(outline.style.width).toBe('50px');
    expect(outline.style.height).toBe('20px');

    push({ p: 'p2', s: 'board', pos: [0.5, 0.5] });
    frame();
    expect(outline.style.display).toBe('none');

    push({ p: 'p2', s: 'board', pos: [0.5, 0.5], c: 'missing' });
    frame();
    expect(bob.style.visibility).toBe('hidden');

    push({ p: 'p2', s: 'board', pos: [0, 0], tap: true });
    frame();
    const tapped = ptrOf('Bob');
    expect(tapped).toHaveClass('tap');
    expect(tapped.querySelector('.ptr-ring')).not.toBeNull();
    expect(tapped.style.transform).toBe('translate(100px, 100px)');
  });

  it('mirrors flipped boards and only shows the `from` player', () => {
    function Flipped() {
      const ref = useRef<HTMLDivElement>(null);
      return (
        <>
          <div ref={ref} data-testid="board" />
          <RemotePointers target={ref} flip from="p3" />
        </>
      );
    }
    render(<Flipped />);
    (document.querySelector('[data-testid="board"]') as HTMLElement).getBoundingClientRect = () => rect(0, 0, 100, 100);
    push({ p: 'p2', s: 'board', pos: [0.1, 0.1] });
    push({ p: 'p3', s: 'board', pos: [0.1, 0.2] });
    expect(layer().querySelectorAll('.ptr')).toHaveLength(1);
    frame();
    expect(ptrOf('Cara').style.transform).toBe('translate(90px, 80px)');
  });

  it('hides pointers while the board is unmeasured or missing, and forgets players who stop pointing', () => {
    function Maybe({ withBoard }: { withBoard: boolean }) {
      const ref = useRef<HTMLDivElement>(null);
      return (
        <>
          {withBoard && <div ref={ref} data-testid="board" />}
          <RemotePointers target={ref} layerClass="under" />
        </>
      );
    }
    const { rerender } = render(<Maybe withBoard />);
    expect(layer()).toHaveClass('ptr-layer', 'under');
    push({ p: 'p2', s: 'board', pos: [0.5, 0.5] });
    push({ p: 'p3', s: 'board', pos: [0.5, 0.5] });
    frame(); // happy-dom boxes are 0×0
    expect(ptrOf('Bob').style.visibility).toBe('hidden');

    rerender(<Maybe withBoard={false} />);
    frame();
    expect(ptrOf('Cara').style.visibility).toBe('hidden');

    rerender(<Maybe withBoard />);
    (document.querySelector('[data-testid="board"]') as HTMLElement).getBoundingClientRect = () => rect(0, 0, 100, 100);
    frame();
    push({ p: 'p3', s: 'board', pos: null });
    frame();
    expect(layer().querySelectorAll('.ptr')).toHaveLength(1);
    push({ p: 'p2', s: 'board', pos: null });
    expect(layer().querySelectorAll('.ptr')).toHaveLength(0);
    expect(rafs.size).toBe(0); // loop stopped
  });

  it('places pointers through a projection, fading them out when idle', () => {
    let project: PointerProjection = ([x, y]) => [x * 1000, y * 1000];
    function Canvas({ idleMs }: { idleMs?: number }) {
      return <RemotePointers project={(p) => project(p)} idleMs={idleMs} />;
    }
    const { rerender } = render(<Canvas idleMs={2000} />);
    push({ p: 'p2', s: 'board', pos: [0.1, 0.2] }); // at = clock (1000)
    frame();
    const bob = ptrOf('Bob');
    expect(bob.style.visibility).toBe('');
    expect(bob.style.opacity).toBe('');
    expect(bob.style.transform).toBe('translate(100px, 200px)');

    push({ p: 'p2', s: 'board', pos: [0.3, 0.2] });
    clock += 1700; // 300ms into the 600ms fade
    frame();
    expect(bob.style.opacity).toBe('0.5');
    expect(bob.style.transform).toMatch(/^translate\(169\.99\d*px, 200px\)$/); // smoothed 35% of the way

    clock += 1000; // fully faded: not placed at all
    frame();
    expect(bob.style.visibility).toBe('hidden');

    rerender(<Canvas />); // no idle timeout
    project = () => null; // off-screen
    frame();
    expect(bob.style.visibility).toBe('hidden');

    project = ([x, y]) => [x, y];
    push({ p: 'p2', s: 'board', pos: [0.5, 0.5], tap: true });
    frame();
    expect(ptrOf('Bob').style.transform).toBe('translate(0.5px, 0.5px)');
  });
});

describe('useRemoteHover', () => {
  it('lists the keys other players hover, in their colour', () => {
    let hover: { key: string; color: string }[] = [];
    function Probe({ from }: { from?: string }) {
      hover = useRemoteHover({ surface: 'dots', from });
      return null;
    }
    const { rerender } = render(<Probe />);
    push({ p: 'p2', s: 'dots', pos: [0.1, 0.1], k: 'h3' });
    push({ p: 'p3', s: 'dots', pos: [0.1, 0.1] });
    expect(hover).toEqual([{ key: 'h3', color: makePlayer(2).color }]);
    rerender(<Probe from="p3" />);
    expect(hover).toEqual([]);
    push({ p: 'p2', s: 'dots', pos: null });
    push({ p: 'p3', s: 'dots', pos: null });

    function Default() {
      hover = useRemoteHover();
      return null;
    }
    render(<Default />);
    push({ p: 'p3', s: 'board', pos: [0.1, 0.1], k: 'c1' });
    expect(hover).toEqual([{ key: 'c1', color: makePlayer(3).color }]);
  });

  it('shows nothing without a room', () => {
    fakeNet.setState({ room: null });
    let hover: unknown[] = [1];
    function Probe() {
      hover = useRemoteHover();
      return null;
    }
    render(<Probe />);
    push({ p: 'p2', s: 'board', pos: [0.1, 0.1], k: 'x' });
    expect(hover).toEqual([]);
  });
});
