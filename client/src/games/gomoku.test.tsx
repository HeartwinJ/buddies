import { describe, expect, it, vi, type Mock } from 'vitest';
import { act, screen, fireEvent } from '@testing-library/react';

// Capture the pointer relay listener that pointer.tsx registers when it loads.
const relay = vi.hoisted(() => ({ fn: null as null | ((p: unknown) => void) }));
vi.mock('../net.ts', async () => {
  const m = (await import('../test/fakeNet.ts')).fakeNetModule;
  return { ...m, onPointer: (fn: (p: unknown) => void) => ((relay.fn = fn), () => {}) };
});

import { gomoku as G, type GomokuState } from '../../../shared/games/gomoku.ts';
import { isError } from '../../../shared/games/types.ts';
import type { PointerRelay } from '../../../shared/protocol.ts';
import { fakeNet, makePlayer, makeRoom } from '../test/fakeNet.ts';
import { renderWithTheme } from '../test/render.tsx';
import { Gomoku } from './Gomoku.tsx';

const nameOf = (id: string) => ({ p1: 'Alice', p2: 'Bob', p3: 'Cara' })[id] ?? '?';
const fresh = (size = 15) => G.setup({ players: ['p1', 'p2'], options: { size }, random: Math.random });

function place(s: GomokuState, who: string, x: number, y: number) {
  const r = G.action(s, who, { type: 'place', x, y }, Math.random, { hostId: 'p1' });
  if (isError(r)) throw new Error(r.error);
  return r.state;
}

function mount(s: GomokuState, me = 'p1', players = [makePlayer(1), makePlayer(2), makePlayer(3)]) {
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: GomokuState) => {
    const view = G.view(st, me);
    const room = makeRoom({
      you: me,
      players,
      status: G.result(st) ? 'ended' : 'playing',
      game: { id: 'gomoku', seats: st.seats, view, result: G.result(st) },
    });
    return <Gomoku view={view} room={room} seats={st.seats} me={me} send={send} nameOf={nameOf} />;
  };
  const utils = renderWithTheme(ui(s));
  const board = screen.getByRole('grid') as unknown as SVGSVGElement;
  return { send, board, update: (st: GomokuState) => utils.rerender(ui(st)), ...utils };
}
// happy-dom's getScreenCTM is the identity, so client coordinates are board coordinates.
const at = (x: number, y: number, pointerType = 'mouse', button = 0) => ({ clientX: x, clientY: y, pointerType, button });

describe('Gomoku', () => {
  it('a mouse hover previews a ghost stone and a click places it', () => {
    const { send, board, container } = mount(fresh());
    expect(screen.getByText('Place a stone')).toBeInTheDocument();
    expect(container.querySelectorAll('.gk-star')).toHaveLength(9);
    fireEvent.pointerMove(board, at(3, 4));
    expect(container.querySelector('.gk-ghost')).toHaveAttribute('cx', '3');
    // Same point: no change; touch moves are ignored.
    fireEvent.pointerMove(board, at(3, 4));
    fireEvent.pointerMove(board, at(5, 5, 'touch'));
    expect(container.querySelector('.gk-ghost')).toHaveAttribute('cx', '3');
    // Off the board clears the preview.
    fireEvent.pointerMove(board, at(-1, 4));
    expect(container.querySelector('.gk-ghost')).toBeNull();
    fireEvent.pointerMove(board, at(3, 4));
    fireEvent.pointerLeave(board, { pointerType: 'touch' });
    expect(container.querySelector('.gk-ghost')).not.toBeNull();
    fireEvent.pointerLeave(board, { pointerType: 'mouse' });
    expect(container.querySelector('.gk-ghost')).toBeNull();
    // Right button does nothing.
    fireEvent.pointerUp(board, at(3, 4, 'mouse', 2));
    expect(send).not.toHaveBeenCalled();
    fireEvent.pointerUp(board, at(3.2, 3.9));
    expect(send).toHaveBeenCalledWith({ type: 'place', x: 3, y: 4 });
  });

  it('on touch the first tap selects and a second tap on the same point places', () => {
    const { send, board, container } = mount(fresh());
    fireEvent.pointerUp(board, at(7, 7, 'touch'));
    expect(send).not.toHaveBeenCalled();
    expect(container.querySelector('.gk-ghost.selected')).not.toBeNull();
    expect(screen.getByText('Tap the same point again to place')).toBeInTheDocument();
    // A mouse move afterwards turns it back into a plain preview.
    fireEvent.pointerMove(board, at(7, 7));
    expect(container.querySelector('.gk-ghost.selected')).toBeNull();
    fireEvent.pointerUp(board, at(8, 8, 'touch'));
    fireEvent.pointerUp(board, at(8, 8, 'touch'));
    expect(send).toHaveBeenCalledWith({ type: 'place', x: 8, y: 8 });
  });

  it('ignores taps on stones, off the board, and when the board has no screen matrix', () => {
    const s = fresh();
    place(s, 'p1', 2, 2);
    place(s, 'p2', 3, 3);
    const { send, board, container } = mount(s);
    fireEvent.pointerMove(board, at(2, 2));
    expect(container.querySelector('.gk-ghost')).toBeNull();
    fireEvent.pointerUp(board, at(2, 2));
    fireEvent.pointerUp(board, at(20, 2));
    vi.spyOn(board, 'getScreenCTM').mockReturnValue(null);
    fireEvent.pointerUp(board, at(5, 5));
    expect(send).not.toHaveBeenCalled();
    expect(container.querySelector('.gk-stone.last .gk-last')).not.toBeNull();
  });

  it('the opponent can not play and sees a blank hint; spectators too', () => {
    const { send, board, container } = mount(fresh(), 'p2');
    fireEvent.pointerMove(board, at(3, 4));
    fireEvent.pointerUp(board, at(3, 4));
    expect(send).not.toHaveBeenCalled();
    expect(container.querySelector('.gk-hint')!.textContent).toBe(' ');
  });

  it('draws the winning line and hides the hint when the game is over', () => {
    const s = fresh(19);
    for (let x = 0; x < 4; x++) {
      place(s, 'p1', x, 0);
      place(s, 'p2', x, 1);
    }
    place(s, 'p1', 4, 0);
    const { container } = mount(s, 'p3', []);
    expect(screen.getByRole('grid')).toHaveClass('has-win');
    expect(container.querySelectorAll('.gk-stone.win')).toHaveLength(5);
    expect(container.querySelector('.gk-winline')).toHaveAttribute('x2', '4');
    expect(container.querySelector('.gk-hint')).toBeNull();
    expect(container.querySelectorAll('.gk-star')).toHaveLength(9);
  });

  it('smaller boards get a single star point', () => {
    const s = fresh();
    s.size = 9;
    s.board = Array(81).fill(null);
    const { container } = mount(s);
    expect(container.querySelectorAll('.gk-star')).toHaveLength(1);
  });

  it("shares the hovered point and shows the mover's hover to the other player", () => {
    const s = fresh();
    place(s, 'p1', 0, 0);
    place(s, 'p2', 1, 1);
    const sent = fakeNet.sendPointer as Mock;
    const { board, unmount } = mount(s, 'p1');
    vi.spyOn(board, 'getBoundingClientRect').mockReturnValue({ left: -1, top: -1, right: 20, bottom: 20, width: 21, height: 21, x: -1, y: -1, toJSON() {} } as DOMRect);
    window.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', clientX: 5, clientY: 6 }));
    expect(sent).toHaveBeenLastCalledWith(expect.objectContaining({ s: 'board', k: String(6 * 15 + 5) }));
    // Over a stone nothing is shared as hovered (the move is throttled, so it goes out later).
    window.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', clientX: 0, clientY: 0 }));
    unmount();

    // As the waiting player: the mover's hovered keys are drawn (empty points only).
    const players = [makePlayer(1), makePlayer(2)];
    fakeNet.setState({ room: makeRoom({ you: 'p2', players }) });
    const remote = (p: PointerRelay) => relay.fn!(p);
    const other = mount(s, 'p2', players);
    act(() => {
      remote({ p: 'p1', s: 'board', pos: [0.5, 0.5], k: '20' });
    });
    expect(other.container.querySelector('.gk-remote')).toHaveAttribute('cx', '5');
    act(() => {
      remote({ p: 'p1', s: 'board', pos: [0.5, 0.5], k: '0' });
    });
    expect(other.container.querySelector('.gk-remote')).toBeNull();
    act(() => {
      remote({ p: 'p1', s: 'board', pos: null });
    });
  });
});
