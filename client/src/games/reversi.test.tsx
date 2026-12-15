import { describe, expect, it, vi } from 'vitest';
import { screen, fireEvent } from '@testing-library/react';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);

import { reversi as R, type ReversiState, type Disc } from '../../../shared/games/reversi.ts';
import { isError } from '../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../test/fakeNet.ts';
import { renderWithTheme } from '../test/render.tsx';
import { Reversi } from './Reversi.tsx';

const nameOf = (id: string) => ({ p1: 'Alice', p2: 'Bob', p3: 'Cara' })[id] ?? '?';
const fresh = () => R.setup({ players: ['p1', 'p2'], options: {}, random: Math.random });

function play(s: ReversiState, who: string, cell: number) {
  const r = R.action(s, who, { type: 'place', cell }, Math.random, { hostId: 'p1' });
  if (isError(r)) throw new Error(r.error);
  return r.state;
}

function mount(s: ReversiState, me = 'p1', status?: 'playing' | 'ended') {
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: ReversiState) => {
    const view = R.view(st, me);
    const room = makeRoom({
      you: me,
      players: [makePlayer(1), makePlayer(2), makePlayer(3)],
      status: status ?? (st.over ? 'ended' : 'playing'),
      game: { id: 'reversi', seats: st.seats, view, result: R.result(st) },
    });
    return <Reversi view={view} room={room} seats={st.seats} me={me} send={send} nameOf={nameOf} />;
  };
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: ReversiState) => utils.rerender(ui(st)), ...utils };
}

describe('Reversi', () => {
  it('shows valid moves to the player to move and sends a placement', () => {
    const { send, container } = mount(fresh());
    expect(screen.getByRole('status')).toHaveTextContent('Your move — you play black');
    expect(container.querySelectorAll('.rv-cell.hint')).toHaveLength(4);
    fireEvent.click(screen.getByRole('button', { name: 'd3, valid move' }));
    expect(send).toHaveBeenCalledWith({ type: 'place', cell: 19 });
  });

  it('animates the last move and flips for the opponent, who waits', () => {
    const s = fresh();
    play(s, 'p1', 19);
    const { container } = mount(s, 'p1');
    expect(screen.getByRole('status')).toHaveTextContent('Bob is thinking…');
    expect(container.querySelector('.rv-disc.placed .rv-last')).not.toBeNull();
    expect(container.querySelector('.rv-disc.flip.to-black')).not.toBeNull();
    expect(container.querySelectorAll('.rv-cell.hint')).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'd3, black' })).toBeDisabled();
  });

  it('announces a pass (by you and by the opponent)', () => {
    const s = fresh();
    s.passed = 1;
    mount(s, 'p2');
    expect(screen.getByRole('status')).toHaveTextContent('You had no moves — passed');
    expect(screen.getByRole('status')).toHaveClass('rv-note-pass');
  });

  it('names the opponent when they passed (spectator view)', () => {
    const s = fresh();
    s.passed = 1;
    mount(s, 'p3');
    expect(screen.getByRole('status')).toHaveTextContent('Bob had no moves — passed');
  });

  it('shows the final score, or a level finish', () => {
    const s = fresh();
    s.over = true;
    s.board = s.board.map((_, i) => (i < 40 ? 0 : 1)) as Disc[];
    const { update } = mount(s, 'p1');
    expect(screen.getByRole('status')).toHaveTextContent('Final score 40–24');
    s.board = s.board.map((_, i) => (i < 32 ? 0 : 1)) as Disc[];
    update(s);
    expect(screen.getByRole('status')).toHaveTextContent('Finished level at 32–32');
  });
});
