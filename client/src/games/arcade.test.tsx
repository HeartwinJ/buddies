import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useRef } from 'react';
import { makePlayer, makeRoom } from '../test/fakeNet.ts';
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

const key = (init: KeyboardEventInit) => new KeyboardEvent('keydown', init);

describe('keyDir', () => {
  it('maps arrow keys and WASD (by physical code) to directions', () => {
    expect(keyDir(key({ key: 'ArrowUp' }))).toBe(0);
    expect(keyDir(key({ key: 'ArrowRight' }))).toBe(1);
    expect(keyDir(key({ key: 'ArrowDown' }))).toBe(2);
    expect(keyDir(key({ key: 'ArrowLeft' }))).toBe(3);
    expect(keyDir(key({ key: 'z', code: 'KeyW' }))).toBe(0);
    expect(keyDir(key({ key: 'd', code: 'KeyD' }))).toBe(1);
    expect(keyDir(key({ key: 'o', code: 'KeyS' }))).toBe(2);
    expect(keyDir(key({ key: 'q', code: 'KeyA' }))).toBe(3);
    expect(keyDir(key({ key: 'x', code: 'KeyX' }))).toBeNull();
  });
});

describe('fromTextField', () => {
  const from = (target: unknown) => {
    const e = key({ key: 'a' });
    Object.defineProperty(e, 'target', { value: target });
    return fromTextField(e);
  };
  it('is true only for typing targets', () => {
    expect(from(null)).toBe(false);
    expect(from(window)).toBe(false); // no tagName
    expect(from(document.createElement('input'))).toBe(true);
    expect(from(document.createElement('textarea'))).toBe(true);
    expect(from(document.createElement('select'))).toBe(true);
    expect(from(document.createElement('div'))).toBe(false);
    const editable = document.createElement('div');
    Object.defineProperty(editable, 'isContentEditable', { value: true });
    expect(from(editable)).toBe(true);
  });
});

describe('withAlpha', () => {
  it('turns #rgb / #rrggbb into rgba and passes anything else through', () => {
    expect(withAlpha('#ff8000', 0.5)).toBe('rgba(255, 128, 0, 0.5)');
    expect(withAlpha(' #f80 ', 1)).toBe('rgba(255, 136, 0, 1)');
    expect(withAlpha('red', 0.3)).toBe('red');
    expect(withAlpha('var(--x)', 0.3)).toBe('var(--x)');
  });
});

describe('cssVar', () => {
  afterEach(() => document.documentElement.style.removeProperty('--arc-test'));
  it('reads a custom property from the document, falling back when unset', () => {
    expect(cssVar('--arc-test', '#123')).toBe('#123');
    document.documentElement.style.setProperty('--arc-test', ' #abc ');
    expect(cssVar('--arc-test', '#123')).toBe('#abc');
  });
});

describe('prepCanvas', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
  });
  it('sizes the backing store for the device pixel ratio (capped at 3) and scales the context', () => {
    const setTransform = vi.fn();
    const canvas = document.createElement('canvas');
    vi.spyOn(canvas, 'getContext').mockReturnValue({ setTransform } as unknown as RenderingContext);
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
    const ctx = prepCanvas(canvas, 100.4, 50);
    expect(ctx).not.toBeNull();
    expect(canvas.width).toBe(201);
    expect(canvas.height).toBe(100);
    expect(canvas.style.width).toBe('100.4px');
    expect(canvas.style.height).toBe('50px');
    expect(setTransform).toHaveBeenCalledWith(2, 0, 0, 2, 0, 0);
    // Same size again: dimensions untouched. Huge DPR is capped at 3; zero size still gets one pixel.
    Object.defineProperty(window, 'devicePixelRatio', { value: 5, configurable: true });
    prepCanvas(canvas, 0, 0);
    expect(canvas.width).toBe(1);
    expect(setTransform).toHaveBeenLastCalledWith(3, 0, 0, 3, 0, 0);
    // No DPR reported: 1.
    Object.defineProperty(window, 'devicePixelRatio', { value: 0, configurable: true });
    prepCanvas(canvas, 10, 10);
    expect(canvas.width).toBe(10);
    expect(prepCanvas(canvas, 10, 10)).not.toBeNull(); // unchanged size branch
  });
  it('returns null when there is no 2D context', () => {
    const canvas = document.createElement('canvas');
    vi.spyOn(canvas, 'getContext').mockReturnValue(null);
    expect(prepCanvas(canvas, 10, 10)).toBeNull();
  });
});

describe('useFrame', () => {
  let cbs: Map<number, FrameRequestCallback>;
  let next = 1;
  beforeEach(() => {
    cbs = new Map();
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cbs.set(next, cb);
      return next++;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => cbs.delete(id));
  });
  afterEach(() => vi.unstubAllGlobals());
  const flush = (t: number) => {
    const now = [...cbs.entries()];
    cbs.clear();
    for (const [, cb] of now) cb(t);
  };

  it('calls the latest callback every frame and stops on unmount', () => {
    const seen: string[] = [];
    function C({ tag }: { tag: string }) {
      useFrame((t) => seen.push(`${tag}@${t}`));
      return null;
    }
    const { rerender, unmount } = render(<C tag="a" />);
    flush(1);
    rerender(<C tag="b" />);
    flush(2);
    expect(seen).toEqual(['a@1', 'b@2']);
    unmount();
    expect(cbs.size).toBe(0);
    flush(3);
    expect(seen).toHaveLength(2);
  });
});

describe('useSize', () => {
  afterEach(() => vi.unstubAllGlobals());
  function Sized({ attach = true }: { attach?: boolean }) {
    const ref = useRef<HTMLDivElement>(null);
    const s = useSize(ref);
    return (
      <>
        {attach && <div ref={ref} data-testid="box" />}
        <span data-testid="size">{`${s.w}x${s.h}`}</span>
      </>
    );
  }

  it('measures the element and re-measures on resize (ignoring sub-pixel changes)', () => {
    let rect = { width: 300, height: 200 };
    const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => rect as DOMRect);
    let onResize: () => void = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          onResize = cb;
        }
        observe() {}
        disconnect = disconnect;
      },
    );
    const { unmount } = render(<Sized />);
    expect(screen.getByTestId('size')).toHaveTextContent('300x200');
    rect = { width: 300.2, height: 200.3 };
    act(() => onResize());
    expect(screen.getByTestId('size')).toHaveTextContent('300x200');
    rect = { width: 640, height: 480 };
    act(() => onResize());
    expect(screen.getByTestId('size')).toHaveTextContent('640x480');
    unmount();
    expect(disconnect).toHaveBeenCalled();
    spy.mockRestore();
  });

  it('measures once without ResizeObserver, and stays 0×0 with no element', () => {
    const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ width: 10, height: 20 }) as DOMRect);
    vi.stubGlobal('ResizeObserver', undefined);
    render(<Sized />);
    expect(screen.getByTestId('size')).toHaveTextContent('10x20');
    spy.mockRestore();
  });

  it('stays 0×0 when the ref is never attached', () => {
    render(<Sized attach={false} />);
    expect(screen.getByTestId('size')).toHaveTextContent('0x0');
  });
});

describe('useCoarsePointer', () => {
  const orig = window.matchMedia;
  afterEach(() => {
    window.matchMedia = orig;
  });
  function Probe() {
    return <span data-testid="coarse">{String(useCoarsePointer())}</span>;
  }

  it('follows the (pointer: coarse) media query', () => {
    const listeners = new Set<() => void>();
    const mq = {
      matches: true,
      addEventListener: (_: string, l: () => void) => listeners.add(l),
      removeEventListener: (_: string, l: () => void) => listeners.delete(l),
    };
    window.matchMedia = vi.fn(() => mq) as unknown as typeof window.matchMedia;
    const { unmount } = render(<Probe />);
    expect(window.matchMedia).toHaveBeenCalledWith('(pointer: coarse)');
    expect(screen.getByTestId('coarse')).toHaveTextContent('true');
    mq.matches = false;
    act(() => listeners.forEach((l) => l()));
    expect(screen.getByTestId('coarse')).toHaveTextContent('false');
    unmount();
    expect(listeners.size).toBe(0);
  });

  it('is false when matchMedia is missing', () => {
    window.matchMedia = undefined as unknown as typeof window.matchMedia;
    render(<Probe />);
    expect(screen.getByTestId('coarse')).toHaveTextContent('false');
  });

  it('copes with a MediaQueryList without addEventListener', () => {
    window.matchMedia = vi.fn(() => ({ matches: false })) as unknown as typeof window.matchMedia;
    const { unmount } = render(<Probe />);
    expect(screen.getByTestId('coarse')).toHaveTextContent('false');
    unmount();
  });
});

describe('DPad', () => {
  it('presses on pointer-down / Enter / Space and releases on pointer-up, cancel, lost capture and key-up', () => {
    const onPress = vi.fn();
    const onRelease = vi.fn();
    render(<DPad onPress={onPress} onRelease={onRelease} center={<b>mid</b>} className="extra" />);
    const pad = screen.getByRole('group', { name: 'Direction pad' });
    expect(pad).toHaveClass('arc-dpad', 'extra');
    expect(within(pad).getByText('mid')).toBeInTheDocument();
    const up = screen.getByRole('button', { name: 'Up' });
    const setPointerCapture = vi.fn();
    (up as unknown as { setPointerCapture: unknown }).setPointerCapture = setPointerCapture;
    fireEvent.pointerDown(up, { pointerId: 7 });
    expect(onPress).toHaveBeenLastCalledWith(0);
    expect(setPointerCapture).toHaveBeenCalledWith(7);
    fireEvent.pointerUp(up);
    expect(onRelease).toHaveBeenLastCalledWith(0);
    const right = screen.getByRole('button', { name: 'Right' });
    (right as unknown as { setPointerCapture?: unknown }).setPointerCapture = undefined;
    fireEvent.pointerDown(right);
    expect(onPress).toHaveBeenLastCalledWith(1);
    fireEvent.pointerCancel(right);
    expect(onRelease).toHaveBeenLastCalledWith(1);
    const down = screen.getByRole('button', { name: 'Down' });
    fireEvent(down, new Event('lostpointercapture', { bubbles: true }));
    expect(onRelease).toHaveBeenLastCalledWith(2);
    const left = screen.getByRole('button', { name: 'Left' });
    fireEvent.keyDown(left, { key: 'Enter' });
    expect(onPress).toHaveBeenLastCalledWith(3);
    fireEvent.keyDown(left, { key: ' ' });
    fireEvent.keyDown(left, { key: 'a' });
    expect(onPress).toHaveBeenCalledTimes(4);
    fireEvent.keyUp(left, { key: ' ' });
    expect(onRelease).toHaveBeenLastCalledWith(3);
    fireEvent.keyUp(left, { key: 'Enter' });
    fireEvent.keyUp(left, { key: 'b' });
    expect(onRelease).toHaveBeenCalledTimes(5);
    expect(fireEvent.contextMenu(left)).toBe(false); // default prevented
  });

  it('works without onRelease or a centre, and can be disabled', () => {
    const onPress = vi.fn();
    const { container } = render(<DPad onPress={onPress} disabled />);
    expect(container.querySelector('.arc-dpad-center')).toBeNull();
    const up = screen.getByRole('button', { name: 'Up' });
    expect(up).toBeDisabled();
    fireEvent.pointerUp(up);
    fireEvent.pointerCancel(up);
    fireEvent(up, new Event('lostpointercapture', { bubbles: true }));
    fireEvent.keyUp(up, { key: 'Enter' });
  });
});

describe('ArcadeScores', () => {
  const room = makeRoom({ players: [makePlayer(1), makePlayer(2), makePlayer(3)] });

  it('shows pips for first-to-N matches with each player’s round state', () => {
    render(
      <ArcadeScores
        target={3}
        room={room}
        me="p1"
        entries={[
          { id: 'p1', wins: 1, alive: true, inRound: true },
          { id: 'p2', wins: 2, alive: false, inRound: true, away: true },
          { id: 'p3', wins: 0, alive: false, inRound: false },
          { id: 'ghost', wins: 1, alive: true, inRound: true },
        ]}
      />,
    );
    const items = within(screen.getByRole('list', { name: 'Round wins' })).getAllByRole('listitem');
    expect(items[0]).toHaveClass('alive', 'me');
    expect(items[0]).toHaveTextContent('Alice (you)');
    expect(items[0]).toHaveAttribute('title', 'Alice: 1 round win');
    expect(within(items[0]).getByLabelText('1 of 3').querySelectorAll('i.on')).toHaveLength(1);
    expect(items[1]).toHaveClass('out', 'away');
    expect(items[1]).toHaveAttribute('title', 'Bob: 2 round wins (out this round)');
    expect(items[2]).toHaveClass('waiting');
    expect(items[2]).toHaveAttribute('title', 'Cara: 0 round wins (joins next round)');
    expect(items[3]).toHaveTextContent('?');
    expect(items[3].style.getPropertyValue('--pc')).toBe('#888');
  });

  it('shows a plain win count for single-round matches (hidden at zero)', () => {
    render(
      <ArcadeScores
        target={1}
        room={room}
        me="p3"
        entries={[
          { id: 'p1', wins: 2, alive: true, inRound: true },
          { id: 'p2', wins: 0, alive: true, inRound: true },
        ]}
      />,
    );
    const items = screen.getAllByRole('listitem');
    expect(items[0].querySelector('.arc-wins')).toHaveTextContent('2');
    expect(items[1].querySelector('.arc-wins')).toBeNull();
    expect(items[0].querySelector('.arc-pips')).toBeNull();
  });
});

describe('ArcadeOverlay', () => {
  it('renders its children in a live region with the chosen tone', () => {
    const { container, rerender } = render(<ArcadeOverlay>Hi</ArcadeOverlay>);
    expect(container.firstChild).toHaveClass('arc-overlay', 'plain');
    expect(container.firstChild).toHaveAttribute('aria-live', 'polite');
    rerender(<ArcadeOverlay tone="count">3</ArcadeOverlay>);
    expect(container.firstChild).toHaveClass('count');
    expect(screen.getByText('3')).toBeInTheDocument();
  });
});
