import { describe, expect, it, vi } from 'vitest';
import { act, screen, fireEvent } from '@testing-library/react';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);

import { checkers as C, N, type CheckersState, type Piece } from '../../../shared/games/checkers.ts';
import { isError } from '../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../test/fakeNet.ts';
import { renderWithTheme } from '../test/render.tsx';
import { Checkers } from './Checkers.tsx';

const nameOf = (id: string) => ({ p1: 'Alice', p2: 'Bob', p3: 'Cara' })[id] ?? '?';
const fresh = (options: Record<string, string> = {}) => C.setup({ players: ['p1', 'p2'], options, random: Math.random });
const at = (name: string) => (N - Number(name[1])) * N + 'abcdefgh'.indexOf(name[0]);
const empty = (s: CheckersState, pieces: Record<string, Piece>) => {
  s.board = Array(N * N).fill(null);
  for (const [k, p] of Object.entries(pieces)) s.board[at(k)] = p;
  return s;
};

function move(s: CheckersState, who: string, from: string, to: string) {
  const r = C.action(s, who, { type: 'move', from: at(from), to: at(to) }, Math.random, { hostId: 'p1' });
  if (isError(r)) throw new Error(r.error);
  return r.state;
}

function mount(s: CheckersState, me = 'p1', players = [makePlayer(1), makePlayer(2), makePlayer(3)]) {
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: CheckersState) => {
    const view = C.view(st, me);
    const room = makeRoom({
      you: me,
      players,
      status: C.result(st) ? 'ended' : 'playing',
      game: { id: 'checkers', seats: st.seats, view, result: C.result(st) },
    });
    return <Checkers view={view} room={room} seats={st.seats} me={me} send={send} nameOf={nameOf} />;
  };
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: CheckersState) => utils.rerender(ui(st)), ...utils };
}
const cell = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}( |$)`) });

describe('Checkers', () => {
  it('select a piece, see its targets, deselect, then move', async () => {
    const { send } = mount(fresh());
    expect(screen.getByRole('status')).toHaveTextContent('Pick a piece to move.');
    fireEvent.click(cell('c3'));
    expect(cell('c3')).toHaveClass('sel');
    expect(cell('b4')).toHaveClass('target');
    expect(cell('d4')).toHaveClass('target');
    expect(screen.getByRole('status')).toHaveTextContent('Pick a highlighted square.');
    fireEvent.click(cell('c3'));
    expect(cell('c3')).not.toHaveClass('sel');
    fireEvent.click(cell('e3'));
    // Picking another piece moves the selection.
    fireEvent.click(cell('a3'));
    expect(cell('a3')).toHaveClass('sel');
    await act(async () => {
      fireEvent.click(cell('b4'));
    });
    expect(send).toHaveBeenCalledWith({ type: 'move', from: at('a3'), to: at('b4') });
  });

  it('ignores clicks while a move is pending', async () => {
    const { send } = mount(fresh());
    let resolve!: (v: unknown) => void;
    send.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    fireEvent.click(cell('c3'));
    await act(async () => {
      fireEvent.click(cell('d4'));
    });
    fireEvent.click(cell('e3'));
    expect(cell('e3')).not.toHaveClass('sel');
    await act(async () => resolve({ ok: true }));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('the opponent sees the board flipped, the last move sliding, and waits', () => {
    const s = fresh();
    move(s, 'p1', 'c3', 'd4');
    const { container } = mount(s, 'p2');
    expect(screen.getByRole('status')).toHaveTextContent('Pick a piece to move.');
    // Flipped: the first cell rendered is h1.
    expect(container.querySelector('.ck-cell')).toHaveAccessibleName(/^h1/);
    expect(container.querySelector('.ck-piece.moved.slide')).not.toBeNull();
    expect(cell('c3')).toHaveClass('last');
  });

  it('waiting and spectator status lines', () => {
    const s = fresh();
    const { unmount } = mount(s, 'p2');
    expect(screen.getByRole('status')).toHaveTextContent('Waiting for Alice…');
    unmount();
    mount(s, 'p3', [makePlayer(3)]);
    expect(screen.getByRole('status')).toHaveTextContent('Alice to move');
  });

  it('forced capture, chained jumps, and the captured piece fading out', () => {
    const s = empty(fresh(), {
      c3: { s: 0, k: false },
      d4: { s: 1, k: false },
      f6: { s: 1, k: false },
      h8: { s: 1, k: false },
    });
    const { update, container } = mount(s);
    expect(screen.getByRole('status')).toHaveTextContent('You must capture!');
    move(s, 'p1', 'c3', 'e5');
    update(s);
    expect(screen.getByRole('status')).toHaveTextContent('Keep jumping!');
    expect(cell('e5')).toHaveClass('sel');
    expect(container.querySelector('.ck-taken')).not.toBeNull();
    expect(cell('d4')).toHaveClass('captured');
    // During a chain only the targets are clickable.
    expect(screen.queryByRole('button', { name: 'End turn' })).toBeNull();
  });

  it('without forced captures you may end a chain early', () => {
    const s = empty(fresh({ forcedCapture: 'off' }), {
      c3: { s: 0, k: false },
      d4: { s: 1, k: false },
      f6: { s: 1, k: false },
      h8: { s: 1, k: false },
    });
    const { update, send } = mount(s);
    expect(screen.getByRole('status')).toHaveTextContent('Pick a piece to move.');
    move(s, 'p1', 'c3', 'e5');
    update(s);
    expect(screen.getByRole('status')).toHaveTextContent('You can keep jumping — or end your turn.');
    fireEvent.click(screen.getByRole('button', { name: 'End turn' }));
    expect(send).toHaveBeenCalledWith({ type: 'endTurn' });
  });

  it('shows kings and the end reason', () => {
    const s = empty(fresh(), { b6: { s: 0, k: true }, a7: { s: 1, k: false }, h2: { s: 0, k: false } });
    move(s, 'p1', 'b6', 'c7');
    s.turn = 1;
    const { container } = mount(s, 'p1');
    expect(container.querySelector('.ck-crown')).not.toBeNull();
    expect(cell('c7')).toHaveAccessibleName('c7 Alice king');
  });

  it('shows the reason the game ended', () => {
    const s = empty(fresh(), { c3: { s: 0, k: false }, d4: { s: 1, k: false } });
    move(s, 'p1', 'c3', 'e5');
    mount(s, 'p1', []);
    expect(s.winner).toBe(0);
    expect(screen.getByRole('status')).toHaveTextContent('No pieces left');
  });

  it('a draw with no end reason shows an empty status', () => {
    const s = fresh();
    s.draw = true;
    mount(s, 'p1');
    expect(screen.getByRole('status')).toHaveTextContent('');
  });
});
