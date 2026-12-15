import { describe, expect, it, vi } from 'vitest';
import { screen, fireEvent } from '@testing-library/react';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);

import { fourinarow as F, type FourInARowState } from '../../../shared/games/fourinarow.ts';
import { isError } from '../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../test/fakeNet.ts';
import { renderWithTheme } from '../test/render.tsx';
import { FourInARow } from './FourInARow.tsx';

const nameOf = (id: string) => ({ p1: 'Alice', p2: 'Bob', p3: 'Cara' })[id] ?? '?';
const fresh = () => F.setup({ players: ['p1', 'p2'], options: {}, random: Math.random });

function drop(s: FourInARowState, who: string, col: number) {
  const r = F.action(s, who, { type: 'drop', col }, Math.random, { hostId: 'p1' });
  if (isError(r)) throw new Error(r.error);
  return r.state;
}

function mount(s: FourInARowState, me = 'p1', players = [makePlayer(1), makePlayer(2), makePlayer(3)]) {
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: FourInARowState) => {
    const view = F.view(st, me);
    const room = makeRoom({
      you: me,
      players,
      status: F.result(st) ? 'ended' : 'playing',
      game: { id: 'fourinarow', seats: st.seats, view, result: F.result(st) },
    });
    return <FourInARow view={view} room={room} seats={st.seats} me={me} send={send} nameOf={nameOf} />;
  };
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: FourInARowState) => utils.rerender(ui(st)), ...utils };
}
const col = (n: number) => screen.getByRole('button', { name: new RegExp(`^Column ${n}`) });

describe('FourInARow', () => {
  it('a mouse click drops straight away; hovering previews a ghost disc', () => {
    const { send, container } = mount(fresh());
    expect(screen.getByText('Pick a column')).toBeInTheDocument();
    fireEvent.pointerMove(col(3), { pointerType: 'mouse' });
    expect(col(3)).toHaveClass('previewing');
    expect(container.querySelector('.c4-disc.ghost')).not.toBeNull();
    // Moving again within the same column changes nothing.
    fireEvent.pointerMove(col(3), { pointerType: 'mouse' });
    // Touch moves are ignored.
    fireEvent.pointerMove(col(4), { pointerType: 'touch' });
    expect(col(4)).not.toHaveClass('previewing');
    fireEvent.pointerLeave(screen.getByRole('grid'), { pointerType: 'touch' });
    expect(col(3)).toHaveClass('previewing');
    fireEvent.pointerLeave(screen.getByRole('grid'), { pointerType: 'mouse' });
    expect(col(3)).not.toHaveClass('previewing');
    fireEvent.click(col(3));
    expect(send).toHaveBeenCalledWith({ type: 'drop', col: 2 });
  });

  it('on touch the first tap previews and the second tap drops', () => {
    const { send } = mount(fresh());
    fireEvent.pointerDown(col(5), { pointerType: 'touch' });
    fireEvent.click(col(5));
    expect(send).not.toHaveBeenCalled();
    expect(col(5)).toHaveClass('previewing');
    expect(screen.getByText('Tap the column again to drop')).toBeInTheDocument();
    fireEvent.pointerDown(col(5), { pointerType: 'touch' });
    fireEvent.click(col(5));
    expect(send).toHaveBeenCalledWith({ type: 'drop', col: 4 });
  });

  it('clears the preview once it is no longer your turn and marks full columns', () => {
    const s = fresh();
    const { update, send } = mount(s);
    fireEvent.pointerMove(col(1), { pointerType: 'mouse' });
    for (let i = 0; i < 6; i++) drop(s, i % 2 ? 'p2' : 'p1', 0);
    update(s);
    expect(col(1)).toHaveAccessibleName('Column 1 (full)');
    expect(col(1)).toBeDisabled();
    drop(s, 'p1', 1);
    update(s);
    expect(col(2)).toBeDisabled();
    expect(col(2)).not.toHaveClass('previewing');
    expect(send).not.toHaveBeenCalled();
  });

  it('highlights the winning four when the game ends; spectators see no hint', () => {
    const s = fresh();
    for (let i = 0; i < 3; i++) {
      drop(s, 'p1', 0);
      drop(s, 'p2', 1);
    }
    drop(s, 'p1', 0);
    const { container } = mount(s, 'p3', [makePlayer(1)]);
    expect(screen.getByRole('grid')).toHaveClass('has-win');
    expect(container.querySelectorAll('.c4-disc.win')).toHaveLength(4);
    expect(container.querySelector('.c4-disc.drop.last')).not.toBeNull();
    expect(container.querySelector('.c4-hint')).toBeNull();
  });

  it('the opponent sees a blank hint while waiting', () => {
    const { container } = mount(fresh(), 'p2');
    expect(container.querySelector('.c4-hint')!.textContent).toBe('\u00a0');
  });
});
