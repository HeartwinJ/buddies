import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);

import { draw as D, ERASER, MAX_POINTS_PER_STROKE, MAX_POINTS_TOTAL, type DrawEvent, type DrawState, type DrawView, type Stroke } from '../../../shared/games/draw.ts';
import { isError } from '../../../shared/games/types.ts';
import { fakeNet, fakeNetModule, makePlayer, makeRoom, resetFakeNet } from '../test/fakeNet.ts';
import { renderWithTheme } from '../test/render.tsx';
import { Draw } from './Draw.tsx';

const NAMES: Record<string, string> = { p1: 'Alice', p2: 'Bob', p3: 'Cara', p4: 'Dan', p5: 'Eve' };
const nameOf = (id: string) => NAMES[id] ?? '?';

function lcg(seed: number) {
  let x = seed >>> 0;
  return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
function fresh(players = ['p1', 'p2', 'p3']): DrawState {
  return D.setup({ players, options: { rounds: 1 }, random: lcg(3) });
}
function act_(s: DrawState, who: string, a: unknown) {
  const r = D.action(s, who, a as never, lcg(9), { hostId: 'p1' });
  if (isError(r)) throw new Error(r.error);
  return r.state;
}
/** A turn in the drawing phase: p1 draws. */
function drawing(players?: string[]) {
  const s = fresh(players);
  act_(s, 'p1', { t: 'pick', i: 0 });
  return s;
}
function guess(s: DrawState, who: string, text: string) {
  s.lastGuessAt = {};
  return act_(s, who, { t: 'guess', text });
}

// ---------- canvas / net plumbing ----------

function fakeContext(canvas: HTMLCanvasElement): unknown {
  const store: Record<string | symbol, unknown> = { canvas };
  return new Proxy(store, {
    get(t, k) {
      if (k in t) return t[k];
      return () => {};
    },
    set(t, k, v) {
      t[k] = v;
      return true;
    },
  });
}
const origGetContext = HTMLCanvasElement.prototype.getContext;
beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
    return fakeContext(this);
  } as typeof origGetContext;
});
afterAll(() => {
  HTMLCanvasElement.prototype.getContext = origGetContext;
});

let emit: (ev: unknown) => void;
const off = vi.fn();
beforeEach(() => {
  resetFakeNet();
  off.mockClear();
  fakeNet.onGameEvent.mockImplementation((fn: (d: unknown) => void) => {
    emit = (ev) => act(() => fn(ev));
    return off;
  });
  fakeNetModule.socket.on.mockClear();
  fakeNetModule.socket.off.mockClear();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
});
afterEach(() => {
  vi.useRealTimers();
});

function mount(s: DrawState, me = 'p1', opts: { status?: 'playing' | 'ended'; players?: number } = {}) {
  const ps = Array.from({ length: opts.players ?? s.order.length }, (_, i) => makePlayer(i + 1));
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (v: DrawView, status = opts.status ?? (s.phase === 'over' ? 'ended' : 'playing')) => {
    const room = makeRoom({
      you: me,
      players: ps,
      status,
      selectedGame: 'draw',
      game: { id: 'draw', seats: v.order, view: v, result: null },
    });
    return <Draw view={v} room={room} seats={v.order} me={me} send={send} nameOf={nameOf} />;
  };
  const utils = renderWithTheme(ui(D.view(s, me)));
  return {
    send,
    update: (st: DrawState) => utils.rerender(ui(D.view(st, me))),
    updateView: (v: DrawView, status?: 'playing' | 'ended') => utils.rerender(ui(v, status)),
    ...utils,
  };
}

const syncCalls = () => fakeNet.act.mock.calls.filter(([a]) => (a as { t: string }).t === 'sync').length;
const actCalls = (t: string) => fakeNet.act.mock.calls.map(([a]) => a as Record<string, unknown>).filter((a) => a.t === t);

function pointer(el: Element, type: string, init: { id?: number; x?: number; y?: number; mouse?: boolean; button?: number; coalesced?: { clientX: number; clientY: number }[] } = {}) {
  const ev = new PointerEvent(type, {
    pointerId: init.id ?? 1,
    clientX: init.x ?? 0,
    clientY: init.y ?? 0,
    pointerType: init.mouse ? 'mouse' : 'touch',
    button: init.button ?? 0,
    bubbles: true,
    cancelable: true,
  });
  if (init.coalesced) Object.defineProperty(ev, 'getCoalescedEvents', { value: () => init.coalesced });
  act(() => {
    el.dispatchEvent(ev);
  });
  return ev;
}
function drawCanvas() {
  const c = screen.getByLabelText('Drawing canvas') as HTMLCanvasElement;
  // client px == logical px
  c.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0, toJSON() {} }) as DOMRect;
  c.setPointerCapture = () => {};
  return c;
}
const flushPromises = () => act(async () => {});
const sync = (turn: number, rev: number, strokes: Stroke[] = []): DrawEvent => ({ t: 'sync', turn, rev, strokes });

// ---------- tests ----------

describe('Draw: choosing a word', () => {
  it('the drawer picks from their choices; asks for the drawing on mount', () => {
    const s = fresh();
    const { send } = mount(s, 'p1');
    expect(syncCalls()).toBe(1);
    expect(screen.getByText('Your turn to draw!')).toBeInTheDocument();
    expect(screen.getByText('Round 1/1')).toBeInTheDocument();
    expect(screen.getByText('Pick a word to draw')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: s.choices[1] }));
    expect(send).toHaveBeenCalledWith({ t: 'pick', i: 1 });
    expect(screen.getByRole('textbox', { name: 'Your guess' })).toHaveAttribute('placeholder', 'Get ready…');
    expect(screen.getByLabelText('15 seconds left')).toHaveAttribute('title', 'Time left');
  });

  it('others wait while the drawer chooses; spectators are watching', () => {
    const s = fresh();
    mount(s, 'p2');
    expect(screen.getByText('Alice is choosing…')).toBeInTheDocument();
    expect(screen.getByText(/is picking a word/)).toHaveTextContent('Alice is picking a word…');
    expect(screen.queryByText('Pick a word to draw')).toBeNull();
    expect(screen.getByLabelText('Alice’s drawing')).toBeInTheDocument();
    const scores = screen.getByRole('list', { name: 'Scores' });
    expect(within(scores).getByLabelText('drawing')).toBeInTheDocument();
    expect(scores).toHaveTextContent('Bob (you)');
  });

  it('a spectator sees “Watching”; an unknown drawer falls back to a muted name', () => {
    const s = fresh();
    const v = D.view(s, 'p9');
    const { updateView } = mount(s, 'p9');
    expect(screen.getByRole('textbox', { name: 'Your guess' })).toHaveAttribute('placeholder', 'Watching');
    updateView({ ...v, drawer: null });
    expect(screen.getByText('? is choosing…')).toBeInTheDocument();
  });
});

describe('Draw: drawing', () => {
  it('the drawer sees the word and the tools; picks colours, eraser and sizes', () => {
    const s = drawing();
    mount(s, 'p1');
    expect(screen.getByText(/^Draw:/)).toHaveTextContent(`Draw: ${s.word}`);
    expect(screen.getByRole('textbox', { name: 'Your guess' })).toHaveAttribute('placeholder', 'You’re drawing');
    const tools = screen.getByRole('toolbar', { name: 'Drawing tools' });
    expect(within(tools).getByRole('button', { name: 'Black' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(tools).getByRole('button', { name: 'Red' }));
    expect(within(tools).getByRole('button', { name: 'Red' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(tools).getByRole('button', { name: 'Eraser' }));
    expect(within(tools).getByRole('button', { name: 'Eraser' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(tools).getByRole('button', { name: 'Huge' }));
    expect(within(tools).getByRole('button', { name: 'Huge' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('draws a stroke: start, batched points, end', async () => {
    const s = drawing();
    mount(s, 'p1');
    fireEvent.click(screen.getByRole('button', { name: 'Eraser' }));
    fireEvent.click(screen.getByRole('button', { name: 'Thick' }));
    const c = drawCanvas();
    pointer(c, 'pointerdown', { x: 100, y: 100 });
    expect(actCalls('start')).toEqual([{ t: 'start', id: 1, c: ERASER, s: 2, p: [100, 100] }]);
    // a second finger while drawing is ignored
    pointer(c, 'pointerdown', { id: 2, x: 5, y: 5 });
    expect(actCalls('start')).toHaveLength(1);
    // a move from another pointer is ignored; a tiny step is skipped
    pointer(c, 'pointermove', { id: 2, x: 300, y: 300 });
    pointer(c, 'pointermove', { x: 100, y: 101 });
    const noCoalesce = new PointerEvent('pointermove', { pointerId: 1, clientX: 110, clientY: 100, bubbles: true });
    Object.defineProperty(noCoalesce, 'getCoalescedEvents', { value: undefined });
    act(() => {
      c.dispatchEvent(noCoalesce);
    });
    pointer(c, 'pointermove', { x: 120, y: 100 });
    act(() => vi.advanceTimersByTime(50));
    expect(fakeNet.actVolatile).toHaveBeenCalledWith({ t: 'pts', id: 1, from: 1, p: [110, 100, 120, 100] });
    // nothing pending → nothing sent
    act(() => vi.advanceTimersByTime(50));
    expect(fakeNet.actVolatile).toHaveBeenCalledTimes(1);
    pointer(c, 'pointermove', { x: 130, y: 100 });
    act(() => vi.advanceTimersByTime(50));
    expect(fakeNet.actVolatile).toHaveBeenLastCalledWith({ t: 'pts', id: 1, from: 3, p: [130, 100] });
    // pointerup from another pointer does nothing
    pointer(c, 'pointerup', { id: 2 });
    expect(actCalls('end')).toHaveLength(0);
    pointer(c, 'pointerup', {});
    expect(actCalls('end')).toEqual([{ t: 'end', id: 1, p: [100, 100, 110, 100, 120, 100, 130, 100] }]);
    await flushPromises();
    // pointercancel also ends a stroke
    pointer(c, 'pointerdown', { x: 1, y: 1 });
    pointer(c, 'pointercancel', {});
    expect(actCalls('end').at(-1)).toMatchObject({ id: 2 });
  });

  it('ignores secondary mouse buttons and survives a failed pointer capture', () => {
    const s = drawing();
    mount(s, 'p1');
    const c = drawCanvas();
    pointer(c, 'pointerdown', { mouse: true, button: 2 });
    expect(actCalls('start')).toHaveLength(0);
    c.setPointerCapture = () => {
      throw new Error('no such pointer');
    };
    pointer(c, 'pointerdown', { mouse: true, button: 0, x: 10, y: 10 });
    expect(actCalls('start')).toHaveLength(1);
  });

  it('long strokes are split; coalesced events are all recorded', () => {
    const s = drawing();
    mount(s, 'p1');
    const c = drawCanvas();
    pointer(c, 'pointerdown', { x: 0, y: 0 });
    const pts = Array.from({ length: MAX_POINTS_PER_STROKE + 5 }, (_, i) => ({ clientX: (i % 2) * 10 + 2, clientY: Math.floor(i / 100) * 2 + (i % 3) * 3 }));
    pointer(c, 'pointermove', { coalesced: pts });
    expect(actCalls('end')).toHaveLength(1);
    expect((actCalls('end')[0].p as number[]).length / 2).toBe(MAX_POINTS_PER_STROKE);
    expect(actCalls('start').map((a) => a.id)).toEqual([1, 2]);
  });

  it('a full canvas refuses new strokes and ends one that fills it', () => {
    const s = drawing();
    mount(s, 'p1');
    const c = drawCanvas();
    const big = (id: number, n: number): Stroke => ({ id, c: 0, s: 0, p: Array.from({ length: n * 2 }, (_, i) => i % 600), done: true });
    emit(sync(s.turnId, 1, [big(1, MAX_POINTS_TOTAL - 1)]));
    pointer(c, 'pointerdown', { x: 1, y: 1 });
    expect(actCalls('start')).toHaveLength(0);
    emit(sync(s.turnId, 1, [big(1, MAX_POINTS_TOTAL - 3)]));
    pointer(c, 'pointerdown', { x: 1, y: 1 });
    expect(actCalls('start')).toEqual([expect.objectContaining({ id: 2 })]);
    pointer(c, 'pointermove', { x: 50, y: 50 });
    expect(actCalls('end')).toHaveLength(0);
    pointer(c, 'pointermove', { x: 100, y: 100 });
    expect(actCalls('end')).toEqual([expect.objectContaining({ id: 2, p: [1, 1, 50, 50, 100, 100] })]);
  });

  it('a stroke in progress is dropped when drawing ends', () => {
    const s = drawing();
    const { update } = mount(s, 'p1');
    const c = drawCanvas();
    pointer(c, 'pointerdown', { x: 1, y: 1 });
    act_(s, 'p1', { t: 'start', id: 1, c: 0, s: 0, p: [1, 1] });
    s.phase = 'reveal';
    s.revealReason = 'time';
    update(s);
    pointer(c, 'pointermove', { x: 50, y: 50 });
    pointer(c, 'pointerup', {});
    expect(actCalls('end')).toHaveLength(0);
    // not the drawer any more → pointerdown is ignored
    pointer(c, 'pointerdown', { x: 1, y: 1 });
    expect(actCalls('start')).toHaveLength(1);
  });

  it('undo and clear (buttons and Ctrl+Z) only act when there is something to remove', async () => {
    const s = drawing();
    mount(s, 'p1');
    const c = drawCanvas();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(actCalls('undo')).toHaveLength(0);
    expect(actCalls('clear')).toHaveLength(0);
    pointer(c, 'pointerdown', { x: 1, y: 1 });
    // mid-stroke: undo is refused
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(actCalls('undo')).toHaveLength(0);
    pointer(c, 'pointerup', {});
    pointer(c, 'pointerdown', { x: 5, y: 5 });
    pointer(c, 'pointerup', {});
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(actCalls('undo')).toHaveLength(1);
    act(() => {
      fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    });
    expect(actCalls('undo')).toHaveLength(2);
    // shift+ctrl+z and plain z are not undo; nor typing in an input
    fireEvent.keyDown(window, { key: 'Z', ctrlKey: true, shiftKey: true });
    fireEvent.keyDown(window, { key: 'z' });
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Your guess' }), { key: 'z', metaKey: true });
    expect(actCalls('undo')).toHaveLength(2);
    pointer(c, 'pointerdown', { x: 5, y: 5 });
    pointer(c, 'pointerup', {});
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(actCalls('clear')).toHaveLength(1);
    await flushPromises();
  });

  it('a rejected drawing action toasts and re-syncs', async () => {
    const s = drawing();
    mount(s, 'p1');
    const c = drawCanvas();
    const before = syncCalls();
    fakeNet.act.mockResolvedValueOnce({ ok: false, error: 'You can’t draw right now' });
    pointer(c, 'pointerdown', { x: 1, y: 1 });
    await flushPromises();
    expect(syncCalls()).toBe(before + 1);
    act(() => vi.advanceTimersByTime(100));
    expect(screen.getByText('You can’t draw right now')).toBeInTheDocument();
  });

  it('the timer turns urgent in the last ten seconds', () => {
    const s = drawing();
    s.deadline = Date.now() + 8000;
    mount(s, 'p2');
    expect(screen.getByLabelText('8 seconds left')).toHaveClass('urgent');
  });
});

describe('Draw: live sync', () => {
  it('applies relayed events and re-syncs on gaps, stale turns and unknown strokes', () => {
    const s = drawing();
    const { unmount } = mount(s, 'p2');
    const t = s.turnId;
    expect(syncCalls()).toBe(1);
    // junk is ignored
    emit(null);
    emit({ t: 5 });
    emit(sync(t, 0, [{ id: 3, c: 0, s: 0, p: [1, 1], done: true }]));
    emit({ t: 'start', turn: t, rev: 1, stroke: { id: 4, c: 0, s: 0, p: [2, 2], done: false } });
    emit({ t: 'pts', turn: t, id: 4, from: 1, p: [3, 3] });
    emit({ t: 'end', turn: t, rev: 2, id: 4, p: [2, 2, 3, 3] });
    emit({ t: 'undo', turn: t, rev: 3 });
    emit({ t: 'clear', turn: t, rev: 4 });
    emit({ t: 'mystery', turn: t });
    expect(syncCalls()).toBe(1);
    // a revision gap → sync
    emit({ t: 'undo', turn: t, rev: 9 });
    expect(syncCalls()).toBe(2);
    // throttled: a second request right away is dropped
    emit({ t: 'pts', turn: t, id: 77, from: 1, p: [3, 3] });
    expect(syncCalls()).toBe(2);
    act(() => vi.advanceTimersByTime(1600));
    emit({ t: 'pts', turn: t, id: 77, from: 1, p: [3, 3] });
    expect(syncCalls()).toBe(3);
    act(() => vi.advanceTimersByTime(1600));
    emit({ t: 'end', turn: t, rev: 10, id: 77, p: [3, 3] });
    expect(syncCalls()).toBe(4);
    act(() => vi.advanceTimersByTime(1600));
    emit({ t: 'clear', turn: t + 5, rev: 1 });
    expect(syncCalls()).toBe(5);
    // reconnect → forced sync
    const onConnect = fakeNetModule.socket.on.mock.calls.find(([e]) => e === 'connect')![1] as () => void;
    act(() => onConnect());
    expect(syncCalls()).toBe(6);
    unmount();
    expect(off).toHaveBeenCalled();
    expect(fakeNetModule.socket.off).toHaveBeenCalledWith('connect', onConnect);
  });

  it('a new turn blanks the canvas; a view ahead of us asks for the drawing', () => {
    const s = drawing();
    const { update } = mount(s, 'p2');
    emit(sync(s.turnId, 0));
    act_(s, 'p1', { t: 'start', id: 1, c: 0, s: 0, p: [1, 1] });
    act(() => vi.advanceTimersByTime(1600));
    update(s); // drawRev 1 > applied 0 → sync
    expect(syncCalls()).toBe(2);
    // next turn arrives with the view
    s.turnId++;
    s.drawRev = 0;
    update(s);
    expect(syncCalls()).toBe(2);
    // a sync for the new turn already arrived before the view → no reset
    emit(sync(s.turnId + 1, 0));
    s.turnId++;
    update(s);
    expect(syncCalls()).toBe(2);
  });
});

describe('Draw: guessing', () => {
  it('a guesser sees the hint, types and sends a guess; blank guesses are not sent', async () => {
    const s = drawing();
    s.word = 'ice-cream cone';
    s.revealed = [0];
    const m = mount(s, 'p2');
    const { send } = m;
    const { updateView } = m;
    updateView({ ...D.view(s, 'p2'), hint: null });
    expect(screen.getByLabelText('Hint: 0 letters')).toBeInTheDocument();
    updateView(D.view(s, 'p2'));
    const hint = screen.getByLabelText(/^Hint:/);
    expect(hint).toHaveAttribute('aria-label', 'Hint: 3, 5, 4 letters');
    expect(hint.querySelectorAll('.dg-letter')).toHaveLength(1);
    expect(hint.querySelectorAll('.dg-dash')).toHaveLength(1);
    expect(hint.querySelectorAll('.dg-gap')).toHaveLength(1);
    const input = screen.getByRole('textbox', { name: 'Your guess' });
    expect(input).toHaveAttribute('placeholder', 'Type your guess…');
    expect(screen.getByRole('button', { name: 'Guess' })).toBeDisabled();
    fireEvent.submit(input.closest('form')!);
    expect(send).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '  ice cream  ' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Guess' }));
    });
    expect(send).toHaveBeenCalledWith({ t: 'guess', text: 'ice cream' });
    expect(input).toHaveValue('');
    // focusing scrolls the field into view after the keyboard opens
    const spy = vi.spyOn(input, 'scrollIntoView');
    fireEvent.focus(input);
    act(() => vi.advanceTimersByTime(300));
    expect(spy).toHaveBeenCalledWith({ block: 'nearest' });
  });

  it('the feed shows guesses, near misses (only to you), correct guesses and drawing notes', () => {
    const s = drawing();
    s.word = 'banana';
    const { update } = mount(s, 'p2');
    guess(s, 'p3', 'apple');
    guess(s, 'p2', 'banan');
    guess(s, 'p3', 'bananas');
    update(s);
    const feed = screen.getByRole('list', { name: 'Guesses' });
    expect(feed).toHaveTextContent('Alice is drawing');
    expect(feed).toHaveTextContent('Cara apple');
    expect(feed).toHaveTextContent('“banan” is close!');
    guess(s, 'p2', 'banana');
    update(s);
    expect(feed).toHaveTextContent('✓ You guessed it!');
    expect(screen.getByText(/^You got it:/)).toHaveTextContent('You got it: banana');
    const input = screen.getByRole('textbox', { name: 'Your guess' });
    expect(input).toHaveAttribute('placeholder', 'You got it! 🎉');
    expect(input).toBeDisabled();
    expect(within(screen.getByRole('list', { name: 'Scores' })).getByLabelText('guessed it')).toBeInTheDocument();
  });

  it('the drawer sees “You are drawing” in the feed; others do not see your near misses', () => {
    const s = drawing();
    s.word = 'banana';
    guess(s, 'p2', 'banan');
    mount(s, 'p1');
    const feed = screen.getByRole('list', { name: 'Guesses' });
    expect(feed).toHaveTextContent('You are drawing');
    expect(feed).not.toHaveTextContent('banan');
  });
});

describe('Draw: reveal and game over', () => {
  it('reveals the word with why the turn ended and who scored', () => {
    const s = drawing();
    s.word = 'banana';
    guess(s, 'p2', 'banana');
    guess(s, 'p3', 'banana'); // everyone → reveal
    expect(s.phase).toBe('reveal');
    const { updateView } = mount(s, 'p2');
    expect(screen.getByText('Everyone guessed it!')).toBeInTheDocument();
    expect(screen.getAllByText('banana', { selector: '.dg-answer' }).length).toBeGreaterThan(0);
    expect(screen.getByRole('list', { name: 'Guesses' })).toHaveTextContent('The word was banana');
    expect(document.querySelectorAll('.dg-earned li')).toHaveLength(3);
    expect(screen.getByRole('list', { name: 'Scores' }).querySelectorAll('.dg-plus')).toHaveLength(3);
    expect(screen.getByLabelText('5 seconds left')).toHaveAttribute('title', 'Next turn in');
    const v = D.view(s, 'p2');
    updateView({ ...v, revealReason: 'left' });
    expect(screen.getByText('Alice left the game')).toBeInTheDocument();
    updateView({ ...v, revealReason: 'away' });
    expect(screen.getByText('Alice lost connection')).toBeInTheDocument();
    updateView({ ...v, revealReason: 'time' });
    expect(screen.getByText('Time’s up!')).toBeInTheDocument();
    updateView({ ...v, revealReason: 'time', guessed: [], turnPoints: {} });
    expect(screen.getByText('Time’s up — nobody got it')).toBeInTheDocument();
    expect(document.querySelector('.dg-earned')).toBeNull();
  });

  it('game over shows a podium with shared places, the rest, and offline players', () => {
    const s = fresh(['p1', 'p2', 'p3', 'p4', 'p5']);
    s.phase = 'over';
    s.deadline = null;
    s.scores = { p1: 300, p2: 300, p3: 100, p4: 50 }; // p5 has no score
    s.away = ['p4'];
    mount(s, 'p2', { players: 4 });
    expect(screen.getByText('Final scores')).toBeInTheDocument();
    expect(screen.getByText('Game over', { selector: '.muted' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Your guess' })).toHaveAttribute('placeholder', 'Game over');
    expect(screen.queryByLabelText(/seconds left/)).toBeNull();
    const podium = screen.getByLabelText('Podium');
    expect(podium.querySelectorAll('.dg-step-1')).toHaveLength(2);
    expect(podium.querySelectorAll('.dg-step-3')).toHaveLength(1);
    expect(podium).toHaveTextContent('Bob (you)');
    const rest = document.querySelector('.dg-rest')!;
    expect(rest).toHaveTextContent('4. Dan');
    expect(rest).toHaveTextContent('5. Eve');
    expect(screen.getByTitle('Dan is offline')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Scores' })).not.toHaveTextContent('✏️');
  });

  it('a two-player podium', () => {
    const s = fresh(['p1', 'p2']);
    s.phase = 'over';
    s.scores = { p2: 20 }; // p1 has no score entry
    mount(s, 'p1');
    expect(screen.getByLabelText('Podium')).toHaveTextContent('Alice (you)0');
    expect(screen.getByLabelText('Podium').querySelectorAll('.dg-step')).toHaveLength(2);
    expect(document.querySelector('.dg-rest')).toBeNull();
  });
});
