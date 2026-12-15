import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';

vi.mock('../../net.ts', async () => (await import('../../test/fakeNet.ts')).fakeNetModule);
vi.mock('../../ui.ts', () => ({ toast: vi.fn() }));
vi.mock('../../sound.ts', () => ({ play: vi.fn() }));

import type { JigsawView } from '../../../../shared/games/jigsaw.ts';
import type { RoomView } from '../../../../shared/protocol.ts';
import { fakeNet, makePlayer, makeRoom, resetFakeNet } from '../../test/fakeNet.ts';
import { renderWithTheme } from '../../test/render.tsx';
import { toast } from '../../ui.ts';
import { Jigsaw } from '../Jigsaw.tsx';
import { JigsawEngine } from './engine.ts';
import { FakeImage, installFakeCanvas } from './fakeCanvas.test.helpers.ts';
import { JigsawLobby } from './JigsawLobby.tsx';

let restoreCanvas: () => void;
beforeAll(() => {
  restoreCanvas = installFakeCanvas();
});
afterAll(() => restoreCanvas());

let rafs: FrameRequestCallback[] = [];
const T0 = Date.UTC(2026, 0, 1, 12, 0, 0);
beforeEach(() => {
  resetFakeNet();
  vi.mocked(toast).mockClear();
  rafs = [];
  FakeImage.all = [];
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.setSystemTime(T0);
  vi.stubGlobal('Image', FakeImage);
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => rafs.push(cb));
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 } as DOMRect);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Run the pending animation frames (inside act, as they set React state). */
function frames(n = 1) {
  for (let i = 0; i < n; i++) {
    const list = rafs;
    rafs = [];
    act(() => list.forEach((cb) => cb(performance.now())));
  }
}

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
    elapsed: 65_000,
    running: true,
    done: false,
    ...patch,
  };
}

const NAMES: Record<string, string> = { p1: 'Alice', p2: 'Bob' };
const nameOf = (id: string) => NAMES[id] ?? '?';

function mount(view = makeView(), opts: { me?: string; seats?: string[] } = {}) {
  const me = opts.me ?? 'p1';
  const seats = opts.seats ?? ['p1', 'p2'];
  const room = makeRoom({ status: 'playing', selectedGame: 'jigsaw', players: [makePlayer(1), makePlayer(2)] });
  const ui = (v: JigsawView, r: RoomView = room) => <Jigsaw view={v} room={r} seats={seats} me={me} send={vi.fn()} nameOf={nameOf} />;
  const utils = renderWithTheme(ui(view));
  return { ...utils, room, update: (v: JigsawView, r?: RoomView) => utils.rerender(ui(v, r)) };
}

const btn = (name: string | RegExp) => screen.getByRole('button', { name });

describe('Jigsaw', () => {
  it('is a full-bleed game with lobby extras', () => {
    expect(Jigsaw.fullBleed).toBe(true);
    expect(Jigsaw.LobbyExtras).toBe(JigsawLobby);
  });

  it('wires the engine to the network and tears it down on unmount', () => {
    const setView = vi.spyOn(JigsawEngine.prototype, 'setView');
    const setPlayers = vi.spyOn(JigsawEngine.prototype, 'setPlayers');
    const dispose = vi.spyOn(JigsawEngine.prototype, 'dispose');
    const onEvent = vi.spyOn(JigsawEngine.prototype, 'onEvent');
    const off = vi.fn();
    let handler: (d: unknown) => void = () => {};
    fakeNet.onGameEvent.mockImplementation((fn: (d: unknown) => void) => {
      handler = fn;
      return off;
    });
    const view = makeView();
    const { unmount } = mount(view);
    expect(setView).toHaveBeenCalledWith(view);
    expect(setPlayers).toHaveBeenCalledWith(expect.any(Array), 'p1', true);
    handler({ t: 'm', g: 1, x: 0, y: 0 });
    expect(onEvent).toHaveBeenCalledWith({ t: 'm', g: 1, x: 0, y: 0 });
    unmount();
    expect(off).toHaveBeenCalled();
    expect(dispose).toHaveBeenCalled();
  });

  it('sends grabs, drags and drops through the network, and shares the pointer', async () => {
    const { container } = mount();
    const canvas = container.querySelector('canvas')!;
    const ev = (type: string, [x, y]: number[], pointerType = 'mouse') => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      for (const [k, v] of Object.entries({ pointerId: 1, pointerType, button: 0, clientX: x, clientY: y })) Object.defineProperty(e, k, { value: v });
      canvas.dispatchEvent(e);
    };
    // The table (centre x=100, y=100 in world units) is fitted into the 800×600 canvas: piece 0's centre
    // (-100,-100) lands here.
    const z = 584 / 651;
    const at = (wx: number, wy: number) => [400 + (wx - 100) * z, 300 + (wy - 100) * z];
    ev('pointerdown', at(-100, -100));
    expect(fakeNet.act).toHaveBeenCalledWith({ t: 'grab', g: 0 });
    expect(fakeNet.sendPointer).not.toHaveBeenCalled(); // mice share on move
    await act(async () => {});
    ev('pointermove', at(-50, -100));
    expect(fakeNet.sendPointer).toHaveBeenCalledWith(expect.objectContaining({ s: 'jigsaw' }));
    act(() => vi.advanceTimersByTime(100));
    expect(fakeNet.actVolatile).toHaveBeenCalledWith({ t: 'move', g: 0, x: -100, y: -150 });
    ev('pointerup', at(-50, -100));
    expect(fakeNet.act).toHaveBeenLastCalledWith({ t: 'drop', g: 0, x: -100, y: -150 });
    // Leaving the window hides our pointer.
    fireEvent.blur(window);
    expect(fakeNet.sendPointer).toHaveBeenLastCalledWith({ s: 'jigsaw', pos: null });
    // Touch shares a tap straight away.
    ev('pointerdown', at(100, 100), 'touch');
    expect(fakeNet.sendPointer).toHaveBeenLastCalledWith(expect.objectContaining({ s: 'jigsaw', tap: true }));
  });

  it('toolbar buttons drive the engine', () => {
    const fit = vi.spyOn(JigsawEngine.prototype, 'fitToggle');
    const zoom = vi.spyOn(JigsawEngine.prototype, 'zoomBy');
    const ghost = vi.spyOn(JigsawEngine.prototype, 'setGhost');
    mount();
    fireEvent.click(btn(/Fit/));
    expect(fit).toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole('button', { name: 'Zoom in' })[0]);
    expect(zoom).toHaveBeenLastCalledWith(1.3);
    fireEvent.click(screen.getAllByRole('button', { name: 'Zoom out' })[0]);
    expect(zoom).toHaveBeenLastCalledWith(1 / 1.3);
    fireEvent.click(btn(/Ghost/));
    expect(ghost).toHaveBeenLastCalledWith(true);
    expect(btn(/Ghost/)).toHaveClass('on');
    fireEvent.click(btn(/Ghost/));
    expect(ghost).toHaveBeenLastCalledWith(false);
  });

  it('preview shows the picture until clicked', () => {
    mount();
    fireEvent.click(btn(/Preview/));
    expect(screen.getByAltText('Puzzle preview')).toHaveAttribute('src', '/api/images/a.jpg');
    fireEvent.click(screen.getByTitle('Hide preview'));
    expect(screen.queryByAltText('Puzzle preview')).not.toBeInTheDocument();
    fireEvent.click(btn(/Preview/));
    fireEvent.click(btn(/Preview/));
    expect(screen.queryByAltText('Puzzle preview')).not.toBeInTheDocument();
  });

  it('scatter and edges ask the server; errors are toasted', async () => {
    mount();
    fireEvent.click(btn(/Scatter/));
    expect(fakeNet.act).toHaveBeenCalledWith({ t: 'scatter' });
    fakeNet.act.mockResolvedValueOnce({ ok: false, error: 'Puzzle is finished' });
    await act(async () => {
      fireEvent.click(btn(/Edges/));
    });
    expect(fakeNet.act).toHaveBeenCalledWith({ t: 'edges' });
    expect(toast).toHaveBeenCalledWith('Puzzle is finished');
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it('the more menu repeats the extra tools and closes after use', async () => {
    mount();
    const more = btn('More tools');
    expect(more).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(more);
    expect(more).toHaveAttribute('aria-expanded', 'true');
    const menu = screen.getByRole('menu');
    expect(menu.querySelectorAll('button')).toHaveLength(5);
    await act(async () => {
      fireEvent.click(menu.querySelectorAll('button')[2]); // Scatter
    });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(fakeNet.act).toHaveBeenCalledWith({ t: 'scatter' });
    fireEvent.click(more);
    fireEvent.click(screen.getByRole('menu').querySelectorAll('button')[4]); // Controls
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(screen.getByText('Controls', { selector: 'strong' })).toBeInTheDocument();
  });

  it('spectators get no scatter / edges', () => {
    mount(makeView(), { me: 'p3' });
    expect(screen.queryByRole('button', { name: /Scatter/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Edges/ })).not.toBeInTheDocument();
  });

  it('controls help mentions rotation only when it is on, and closes on click', () => {
    const { update } = mount();
    fireEvent.click(screen.getAllByRole('button', { name: 'Controls' })[0]);
    expect(screen.queryByText(/Rotate:/)).not.toBeInTheDocument();
    update(makeView({ rotation: true }));
    expect(screen.getByText(/Rotate:/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Controls', { selector: 'strong' }));
    expect(screen.queryByText(/Rotate:/)).not.toBeInTheDocument();
  });

  it('shows the clock (ticking while running) and progress', () => {
    const { update } = mount(makeView({ pg: [0, 0, 2, 3], groups: makeView().groups.filter((g) => g[0] !== 1) }));
    expect(screen.getByTitle('Time')).toHaveTextContent('1:05');
    expect(screen.getByTitle('3 groups left')).toHaveTextContent('33%');
    act(() => vi.advanceTimersByTime(2000));
    expect(screen.getByTitle('Time')).toHaveTextContent('1:07');
    // Paused clock doesn't advance.
    update(makeView({ running: false, elapsed: 10_000 }));
    act(() => vi.advanceTimersByTime(5000));
    expect(screen.getByTitle('Time')).toHaveTextContent('0:10');
  });

  it('a one-piece puzzle is 100% done', () => {
    mount(makeView({ rows: 1, cols: 1, pg: [0], groups: [[0, 0, 0, 0, 0, '']] }));
    expect(screen.getByTitle('1 groups left')).toHaveTextContent('100%');
  });

  it('shows loading progress until the pieces are cut', () => {
    mount();
    expect(screen.getByText('Cutting pieces… 0%')).toBeInTheDocument();
    act(() => FakeImage.all[0].load());
    frames(3);
    expect(screen.queryByText(/Cutting pieces/)).not.toBeInTheDocument();
  });

  it('reports a picture that fails to load', () => {
    mount();
    act(() => FakeImage.all[0].fail());
    expect(toast).toHaveBeenCalledWith('Could not load the puzzle image');
  });

  it('lists who is holding pieces; clicking one focuses it', () => {
    const focus = vi.spyOn(JigsawEngine.prototype, 'focusHolder');
    let handler: (d: unknown) => void = () => {};
    fakeNet.onGameEvent.mockImplementation((fn: (d: unknown) => void) => {
      handler = fn;
      return () => {};
    });
    mount();
    handler({ t: 'g', g: 1, p: 'p2' });
    handler({ t: 'g', g: 2, p: 'p2' });
    handler({ t: 'g', g: 3, p: 'p9' });
    frames();
    const list = screen.getByRole('list', { name: 'Who is holding pieces' });
    expect(list).toHaveTextContent('Bob2 pieces');
    expect(list).toHaveTextContent('Someone1 piece');
    const dots = list.querySelectorAll<HTMLElement>('.jg-dot');
    expect(dots[0].style.background).toBe(makePlayer(2).color);
    expect(dots[1].style.background).toBe('#888');
    fireEvent.click(screen.getByText('Bob').closest('button')!);
    expect(focus).toHaveBeenCalledWith('p2');
  });

  it('a puzzle finished before we arrived shows the summary card right away', () => {
    mount(makeView({ done: true, running: false, elapsed: 125_000, stats: { p1: 2, p2: 5, p7: 1 } }));
    expect(screen.getByText('Puzzle complete! 🎉')).toBeInTheDocument();
    expect(screen.getByText(/4 pieces · 2:05/)).toBeInTheDocument();
    const rows = screen.getAllByText(/pieces connected/).map((el) => el.closest('li')!.textContent);
    expect(rows).toEqual(['Bob5 pieces connected', 'Alice2 pieces connected', 'Someone1 pieces connected']);
    // No loading banner, no remote pointers when done.
    expect(screen.queryByText(/Cutting pieces/)).not.toBeInTheDocument();
    fireEvent.click(btn('Close'));
    expect(screen.queryByText('Puzzle complete! 🎉')).not.toBeInTheDocument();
  });

  it('a puzzle finished live shows the card after the animation; no stats list without joins', () => {
    const hud = vi.spyOn(JigsawEngine.prototype, 'hudChanged');
    const { update } = mount();
    update(makeView({ done: true, running: false }));
    expect(screen.queryByText('Puzzle complete! 🎉')).not.toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1700));
    expect(screen.getByText('Puzzle complete! 🎉')).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    expect(hud).toHaveBeenCalled();
    // A new game hides it again.
    update(makeView({ seed: 9 }));
    expect(screen.queryByText('Puzzle complete! 🎉')).not.toBeInTheDocument();
  });
});
