import { describe, expect, it, vi, type Mock } from 'vitest';
import { act, screen, fireEvent } from '@testing-library/react';

// Capture the pointer relay listener that pointer.tsx registers when it loads.
const relay = vi.hoisted(() => ({ fn: null as null | ((p: unknown) => void) }));
vi.mock('../net.ts', async () => {
  const m = (await import('../test/fakeNet.ts')).fakeNetModule;
  return { ...m, onPointer: (fn: (p: unknown) => void) => ((relay.fn = fn), () => {}) };
});

import { dots as D, type DotsAction, type DotsState } from '../../../shared/games/dots.ts';
import { isError } from '../../../shared/games/types.ts';
import { fakeNet, makePlayer, makeRoom } from '../test/fakeNet.ts';
import { renderWithTheme } from '../test/render.tsx';
import { Dots } from './Dots.tsx';

const NAMES: Record<string, string> = { p1: 'Alice', p2: 'bob', p3: 'Cara' };
const fresh = (size = 4) => D.setup({ players: ['p1', 'p2'], options: { size }, random: Math.random });

function line(s: DotsState, who: string, dir: 'h' | 'v', r: number, c: number) {
  const r_ = D.action(s, who, { type: 'line', dir, r, c } as DotsAction, Math.random, { hostId: 'p1' });
  if (isError(r_)) throw new Error(r_.error);
  return r_.state;
}

function mount(s: DotsState, me = 'p1', players = [makePlayer(1), makePlayer(2), makePlayer(3)], nameOf = (id: string) => NAMES[id] ?? '?') {
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: DotsState) => {
    const view = D.view(st, me);
    const room = makeRoom({
      you: me,
      players,
      status: D.result(st) ? 'ended' : 'playing',
      game: { id: 'dots', seats: st.seats, view, result: D.result(st) },
    });
    return <Dots view={view} room={room} seats={st.seats} me={me} send={send} nameOf={nameOf} />;
  };
  const utils = renderWithTheme(ui(s));
  const board = screen.getByRole('grid') as unknown as SVGSVGElement;
  return { send, board, update: (st: DotsState) => utils.rerender(ui(st)), ...utils };
}
const hit = (name: string) => screen.getByRole('button', { name });
const slot = (c: Element, x1: number, y1: number, x2: number, y2: number) =>
  c.querySelector(`line.dab-slot[x1="${x1}"][y1="${y1}"][x2="${x2}"][y2="${y2}"]`)!;

/** Closes the top-left box for Alice (bob plays elsewhere in between). */
function closeBox(s: DotsState) {
  line(s, 'p1', 'h', 0, 0);
  line(s, 'p2', 'h', 4, 3);
  line(s, 'p1', 'v', 0, 0);
  line(s, 'p2', 'h', 4, 2);
  line(s, 'p1', 'h', 1, 0);
  line(s, 'p2', 'v', 3, 4);
  line(s, 'p1', 'v', 0, 1);
  return s;
}

describe('Dots', () => {
  it('hovering a line highlights it; clicking draws it', () => {
    const { send, container } = mount(fresh());
    expect(screen.getByText('Draw a line between two dots')).toBeInTheDocument();
    const target = hit('Horizontal line at row 1, column 1');
    fireEvent.pointerEnter(target, { pointerType: 'touch' });
    expect(slot(container, 0, 0, 1, 0)).not.toHaveClass('hover');
    fireEvent.pointerEnter(target, { pointerType: 'mouse' });
    expect(slot(container, 0, 0, 1, 0)).toHaveClass('hover');
    // Leaving a different line keeps the hover.
    fireEvent.pointerLeave(hit('Vertical line at row 1, column 1'));
    expect(slot(container, 0, 0, 1, 0)).toHaveClass('hover');
    fireEvent.pointerLeave(target);
    expect(slot(container, 0, 0, 1, 0)).not.toHaveClass('hover');
    fireEvent.click(hit('Vertical line at row 2, column 3'));
    expect(send).toHaveBeenCalledWith({ type: 'line', dir: 'v', r: 1, c: 2 });
  });

  it('closing a box claims it and goes again', () => {
    const s = closeBox(fresh());
    const { container, unmount } = mount(s, 'p1');
    expect(screen.getByText('You closed a box: go again!')).toBeInTheDocument();
    expect(container.querySelector('.dab-box.fresh text')).toHaveTextContent('A');
    expect(container.querySelector('.dab-line.last')).toHaveAttribute('x1', '1');
    unmount();
    mount(s, 'p2');
    expect(screen.getByText('Alice closed a box and goes again')).toBeInTheDocument();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('a nameless owner gets a "?" initial; a horizontal last line is marked', () => {
    const s = closeBox(fresh());
    line(s, 'p1', 'h', 2, 0);
    const { container } = mount(s, 'p3', [], () => ' ');
    expect(container.querySelector('.dab-box:not(.fresh) text')).toHaveTextContent('?');
    expect(container.querySelector('.dab-line.last')).toHaveAttribute('y1', '2');
    expect(container.querySelector('.dab-hint')!.textContent).toBe(' ');
  });

  it('hides the hint once the board is full', () => {
    const s = fresh(3);
    s.boxes = s.boxes.map(() => 1);
    s.scores = [0, 9];
    s.lastBoxes = [8];
    const { container } = mount(s, 'p1');
    expect(container.querySelector('.dab-hint')).toBeNull();
    expect(container.querySelectorAll('.dab-box text')[0]).toHaveTextContent('B');
  });

  it('shares the nearest undrawn line and shows the opponent the mover’s hover', () => {
    const s = fresh();
    line(s, 'p1', 'h', 0, 2);
    line(s, 'p2', 'v', 1, 0);
    s.turn = 0;
    const sent = fakeNet.sendPointer as Mock;
    const probe = (x: number, y: number) => {
      const { board, unmount } = mount(s, 'p1');
      vi.spyOn(board, 'getBoundingClientRect').mockReturnValue({ left: -1, top: -1, right: 20, bottom: 20, width: 21, height: 21, x: -1, y: -1, toJSON() {} } as DOMRect);
      sent.mockClear();
      window.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', clientX: x, clientY: y }));
      const k = (sent.mock.calls[0]?.[0] as { k?: string } | undefined)?.k;
      unmount();
      return k;
    };
    expect(probe(1.5, 0.1)).toBe('h1');
    expect(probe(0.1, 0.5)).toBe('v0');
    expect(probe(2.5, 0)).toBeUndefined(); // already drawn (h2)
    expect(probe(0, 1.5)).toBeUndefined(); // already drawn (v5)
    expect(probe(10, 10)).toBeUndefined(); // off the board

    const { board, unmount } = mount(s, 'p1');
    vi.spyOn(board, 'getScreenCTM').mockReturnValue(null);
    vi.spyOn(board, 'getBoundingClientRect').mockReturnValue({ left: -1, top: -1, right: 20, bottom: 20, width: 21, height: 21, x: -1, y: -1, toJSON() {} } as DOMRect);
    sent.mockClear();
    window.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', clientX: 1.5, clientY: 0 }));
    expect(sent.mock.calls[0][0]).not.toHaveProperty('k');
    unmount();

    const players = [makePlayer(1), makePlayer(2)];
    fakeNet.setState({ room: makeRoom({ you: 'p2', players }) });
    const other = mount(s, 'p2', players);
    act(() => relay.fn!({ p: 'p1', s: 'board', pos: [0.2, 0.2], k: 'h1' }));
    expect(slot(other.container, 1, 0, 2, 0)).toHaveClass('remote');
  });
});
