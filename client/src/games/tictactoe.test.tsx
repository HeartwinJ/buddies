import { describe, expect, it, vi } from 'vitest';
import { screen, fireEvent } from '@testing-library/react';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);

import { tictactoe as T, type TicTacToeState } from '../../../shared/games/tictactoe.ts';
import { isError } from '../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../test/fakeNet.ts';
import { renderWithTheme } from '../test/render.tsx';
import { TicTacToe } from './TicTacToe.tsx';

const nameOf = (id: string) => ({ p1: 'Alice', p2: 'Bob', p3: 'Cara' })[id] ?? '?';

function play(s: TicTacToeState, who: string, cell: number) {
  const r = T.action(s, who, { type: 'place', cell }, Math.random, { hostId: 'p1' });
  if (isError(r)) throw new Error(r.error);
  return r.state;
}

function mount(s: TicTacToeState, me = 'p1') {
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: TicTacToeState) => {
    const view = T.view(st, me);
    const room = makeRoom({
      you: me,
      players: [makePlayer(1), makePlayer(2), makePlayer(3)],
      status: T.result(st) ? 'ended' : 'playing',
      game: { id: 'tictactoe', seats: st.seats, view, result: T.result(st) },
    });
    return <TicTacToe view={view} room={room} seats={st.seats} me={me} send={send} nameOf={nameOf} />;
  };
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: TicTacToeState) => utils.rerender(ui(st)), ...utils };
}

describe('TicTacToe', () => {
  it('lets the player to move place a mark, with a ghost of their mark', () => {
    const s = T.setup({ players: ['p1', 'p2'], options: {}, random: Math.random });
    const { send, container } = mount(s);
    expect(container.querySelectorAll('.ttt-ghost')).toHaveLength(9);
    fireEvent.click(screen.getByRole('button', { name: 'Empty cell 5' }));
    expect(send).toHaveBeenCalledWith({ type: 'place', cell: 4 });
  });

  it('disables the board when it is not your turn and shows placed marks', () => {
    const s = T.setup({ players: ['p1', 'p2'], options: {}, random: Math.random });
    play(s, 'p1', 0);
    const { container } = mount(s, 'p1');
    expect(screen.getByRole('button', { name: '✕ at 1' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Empty cell 2' })).toBeDisabled();
    expect(container.querySelector('.ttt-ghost')).toBeNull();
  });

  it('highlights the winning line once the game ends', () => {
    const s = T.setup({ players: ['p1', 'p2'], options: {}, random: Math.random });
    const { container, update } = mount(s, 'p2');
    for (const [who, c] of [['p1', 0], ['p2', 3], ['p1', 1], ['p2', 4], ['p1', 2]] as const) play(s, who, c);
    update(s);
    expect(container.querySelector('.ttt-board')).toHaveClass('has-win');
    expect(container.querySelectorAll('.ttt-cell.win')).toHaveLength(3);
    for (const b of screen.getAllByRole('button')) expect(b).toBeDisabled();
  });

  it('spectators see no ghost marks', () => {
    const s = T.setup({ players: ['p1', 'p2'], options: {}, random: Math.random });
    const { container } = mount(s, 'p3');
    expect(container.querySelector('.ttt-ghost')).toBeNull();
  });
});
