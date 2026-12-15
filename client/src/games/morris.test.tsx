import { describe, expect, it, vi } from 'vitest';
import { act, screen, fireEvent } from '@testing-library/react';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);

import { morris as M, type MorrisAction, type MorrisState, type Seat } from '../../../shared/games/morris.ts';
import { isError } from '../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../test/fakeNet.ts';
import { renderWithTheme } from '../test/render.tsx';
import { Morris } from './Morris.tsx';

const nameOf = (id: string) => ({ p1: 'Alice', p2: 'Bob', p3: 'Cara' })[id] ?? '?';
const fresh = (options: Record<string, string> = {}) => M.setup({ players: ['p1', 'p2'], options, random: Math.random });

function act_(s: MorrisState, who: string, a: MorrisAction) {
  const r = M.action(s, who, a, Math.random, { hostId: 'p1' });
  if (isError(r)) throw new Error(r.error);
  return r.state;
}
/** Moving phase with the given pieces on the board. */
function moving(pieces: Record<number, Seat>, options: Record<string, string> = {}) {
  const s = fresh(options);
  s.inHand = [0, 0];
  for (const [p, seat] of Object.entries(pieces)) s.board[Number(p)] = seat;
  return s;
}

function mount(s: MorrisState, me = 'p1', players = [makePlayer(1), makePlayer(2), makePlayer(3)]) {
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: MorrisState) => {
    const view = M.view(st, me);
    const room = makeRoom({
      you: me,
      players,
      status: M.result(st) ? 'ended' : 'playing',
      game: { id: 'morris', seats: st.seats, view, result: M.result(st) },
    });
    return <Morris view={view} room={room} seats={st.seats} me={me} send={send} nameOf={nameOf} />;
  };
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: MorrisState) => utils.rerender(ui(st)), ...utils };
}
const pt = (label: string) => screen.getByRole('button', { name: new RegExp(`^${label},`) });

describe('Morris', () => {
  it('placing: every empty point is a target; the board locks while the move is in flight', async () => {
    const { send } = mount(fresh());
    expect(screen.getByRole('status')).toHaveTextContent('Place a piece — 9 left to place.');
    expect(screen.getByLabelText('Alice: 9 to place, 0 on the board')).toHaveClass('active');
    expect(pt('a7')).toHaveAccessibleName('a7, empty, move here');
    let resolve!: (v: unknown) => void;
    send.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    fireEvent.click(pt('a7'));
    expect(send).toHaveBeenCalledWith({ type: 'place', to: 0 });
    expect(pt('d7')).toBeDisabled();
    await act(async () => resolve({ ok: true }));
    expect(pt('d7')).not.toBeDisabled();
  });

  it('the waiting player and spectators see who is to move', () => {
    const s = fresh();
    const { unmount } = mount(s, 'p2');
    expect(screen.getByRole('status')).toHaveTextContent('Waiting for Alice…');
    unmount();
    mount(s, 'p3', []);
    expect(screen.getByRole('status')).toHaveTextContent('Alice to place');
  });

  it('a mill lets you remove a piece; the opponent is told', () => {
    const s = fresh();
    act_(s, 'p1', { type: 'place', to: 0 });
    act_(s, 'p2', { type: 'place', to: 3 });
    act_(s, 'p1', { type: 'place', to: 1 });
    act_(s, 'p2', { type: 'place', to: 4 });
    act_(s, 'p1', { type: 'place', to: 2 });
    const { send, container, unmount } = mount(s, 'p1');
    expect(screen.getByRole('status')).toHaveTextContent('Mill! Take one of Bob’s pieces.');
    expect(screen.getByRole('status')).toHaveClass('prompt');
    expect(container.querySelectorAll('line.mill')).toHaveLength(2);
    expect(pt('b6')).toHaveAccessibleName('b6, Bob’s piece, remove');
    fireEvent.click(pt('b6'));
    expect(send).toHaveBeenCalledWith({ type: 'remove', at: 3 });
    unmount();

    const other = mount(s, 'p2');
    expect(screen.getByRole('status')).toHaveTextContent('Alice made a mill and is taking a piece…');
    act_(s, 'p1', { type: 'remove', at: 3 });
    other.update(s);
    expect(other.container.querySelector('.mm-pt.gone')).not.toBeNull();
  });

  it('moving: pick a piece, see its targets, switch or drop the selection, then move', async () => {
    const s = moving({ 0: 0, 4: 0, 6: 0, 9: 0, 22: 1, 23: 1, 20: 1, 17: 1 });
    const { send } = mount(s, 'p1');
    expect(screen.getByRole('status')).toHaveTextContent('Pick a piece to move.');
    expect(screen.queryByLabelText(/to place/)).toBeNull();
    fireEvent.click(pt('a7'));
    expect(pt('a7')).toHaveClass('sel');
    expect(pt('d7')).toHaveClass('target');
    expect(screen.getByRole('status')).toHaveTextContent('Pick a highlighted point.');
    fireEvent.click(pt('a7'));
    expect(pt('a7')).not.toHaveClass('sel');
    fireEvent.click(pt('d6'));
    expect(pt('d6')).toHaveClass('sel');
    await act(async () => {
      fireEvent.click(pt('d5'));
    });
    expect(send).toHaveBeenCalledWith({ type: 'move', from: 4, to: 7 });
  });

  it('down to three pieces you can fly', () => {
    const s = moving({ 0: 0, 4: 0, 6: 0, 22: 1, 23: 1, 20: 1, 17: 1 });
    mount(s, 'p1');
    expect(screen.getByRole('status')).toHaveTextContent('Down to three — your pieces can fly anywhere! Pick one.');
  });

  it('spectator during the moving phase', () => {
    mount(moving({ 0: 0, 4: 0, 6: 0, 9: 0, 22: 1, 23: 1, 20: 1, 17: 1 }), 'p3');
    expect(screen.getByRole('status')).toHaveTextContent('Alice to move');
  });

  it('announces the winner and draws', () => {
    const s = moving({ 0: 0, 1: 0, 2: 0, 22: 1 });
    s.winner = 0;
    s.endReason = 'Down to two pieces';
    const { update } = mount(s, 'p1');
    expect(screen.getByRole('status')).toHaveTextContent('You win — Down to two pieces');
    s.winner = 1;
    s.endReason = null;
    update(s);
    expect(screen.getByRole('status')).toHaveTextContent('Bob wins —');
    s.winner = null;
    s.draw = true;
    update(s);
    expect(screen.getByRole('status')).toHaveTextContent('Draw —');
    s.endReason = '50 turns without a mill';
    update(s);
    expect(screen.getByRole('status')).toHaveTextContent('Draw — 50 turns without a mill');
  });
});
