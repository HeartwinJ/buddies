import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { MotionGlobalConfig } from 'motion/react';

vi.mock('../../../net.ts', async () => (await import('../../../test/fakeNet.ts')).fakeNetModule);

import { blackjack as G, type BjState } from '../../../../../shared/games/blackjack.ts';
import { isError } from '../../../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../../../test/fakeNet.ts';
import { renderWithTheme } from '../../../test/render.tsx';
import BlackjackGame, { seatCardIds, totalText } from './BlackjackGame.tsx';

// happy-dom's Web Animations stub rejects when Motion cancels an animation; tests don't need them.
MotionGlobalConfig.skipAnimations = true;

const P = ['p1', 'p2'];
const NAMES: Record<string, string> = { p1: 'Alice', p2: 'Bob' };
const nameOf = (id: string) => NAMES[id] ?? '?';

/** A rigged shoe: `shoe` is dealt in order (on top of enough other cards not to trigger a reshuffle). */
function newGame(shoe?: string[]): BjState {
  const s = G.setup({ players: P, options: { hands: 5, decks: 1, soft17: 'stand' }, random: () => 0.3 });
  if (shoe) s.shoe = [...s.shoe.filter((c) => !shoe.includes(c)).slice(0, 30), ...[...shoe].reverse()] as BjState['shoe'];
  return s;
}

function act_(s: BjState, p: string, a: object) {
  const r = G.action(s, p, a as never, () => 0.3, { hostId: 'p1' } as never);
  if (isError(r)) throw new Error(r.error);
  return r.state;
}

function mount(s: BjState, me = 'p1') {
  const players = [makePlayer(1), makePlayer(2)];
  const room = (st: BjState) => makeRoom({ you: me, players, status: 'playing', selectedGame: 'blackjack', game: { id: 'blackjack', seats: P, view: G.view(st, me), result: null } });
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: BjState) => <BlackjackGame view={G.view(st, me)} room={room(st)} seats={P} me={me} send={send} nameOf={nameOf} />;
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: BjState) => utils.rerender(ui(st)), ...utils };
}

// Deal order: p1, p2, dealer, p1, p2, dealer (hole).
const SHOE = ['9s', 'Th', '6c', '7d', '9c', 'Kd', '5h', '2s', '3c'];

describe('totalText / seatCardIds', () => {
  it('shows soft totals both ways and a natural as BJ', () => {
    expect(totalText(['As', '6d'], false)).toBe('7/17');
    expect(totalText(['As', 'Kd'], true)).toBe('BJ');
    expect(totalText(['As', 'Kd', '5c'], false)).toBe('16');
  });

  it('keeps a card’s id when a pair is split', () => {
    const before = seatCardIds(3, 0, [{ cards: ['8s', '8d'] } as never]);
    const after = seatCardIds(3, 0, [{ cards: ['8s', '2c'] } as never, { cards: ['8d', 'Kh'] } as never]);
    expect(after[0][0]).toBe(before[0][0]);
    expect(after[1][0]).toBe(before[0][1]);
  });
});

describe('BlackjackGame', () => {
  it('builds a bet from chips and places it', async () => {
    const { send } = mount(newGame());
    await act(async () => {});
    const bet = screen.getByRole('button', { name: /^Bet / });
    expect(bet).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Add 100' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add 50' }));
    expect(screen.getByRole('button', { name: 'Bet 150' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Bet 150' }));
    expect(send).toHaveBeenCalledWith({ type: 'bet', amount: 150 });
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByRole('button', { name: 'Bet 0' })).toBeDisabled();
  });

  it('on your turn (joined mid-hand) the moves are ready at once', async () => {
    let s = newGame(SHOE);
    s = act_(s, 'p1', { type: 'bet', amount: 100 });
    s = act_(s, 'p2', { type: 'bet', amount: 50 });
    expect(s.phase).toBe('play');
    const { send } = mount(s, 'p1');
    await act(async () => {});
    expect(screen.getByText(/hit or stand/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hit' }));
    expect(send).toHaveBeenCalledWith({ type: 'hit' });
    expect(screen.getByRole('button', { name: 'Split' })).toBeDisabled();
    // Your cards are on the table, face up; the dealer's hole card isn't.
    expect(screen.getByRole('img', { name: 'nine of spades' })).toBeInTheDocument();
    expect(screen.getAllByRole('img', { name: 'face-down card' })).toHaveLength(1);
  });

  it('holds your moves until the deal has played out', async () => {
    let s = newGame(SHOE);
    s = act_(s, 'p2', { type: 'bet', amount: 50 });
    const { update } = mount(s, 'p1');
    await act(async () => {});
    s = act_(s, 'p1', { type: 'bet', amount: 100 });
    update(s);
    expect(screen.getByText('Dealing…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hit' })).toBeDisabled();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Hit' })).toBeEnabled(), { timeout: 6000 });
    expect(screen.getAllByRole('img', { name: /of/ }).length).toBeGreaterThanOrEqual(5);
  });

  it('a spectator sees the table but no moves', async () => {
    let s = newGame(SHOE);
    s = act_(s, 'p1', { type: 'bet', amount: 100 });
    s = act_(s, 'p2', { type: 'bet', amount: 50 });
    mount(s, 'p9');
    await act(async () => {});
    expect(screen.getByText('Alice’s turn')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hit' })).toBeNull();
  });

  it('shows the final chip count when the game is over', async () => {
    let s = newGame(SHOE);
    s = act_(s, 'p1', { type: 'bet', amount: 100 });
    s = act_(s, 'p2', { type: 'bet', amount: 50 });
    s.phase = 'over';
    s.chips = [1200, 900];
    mount(s, 'p2');
    await act(async () => {});
    expect(screen.getByRole('heading', { name: 'Final chips' })).toBeInTheDocument();
    const rows = screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(rows[0]).toContain('Alice');
    expect(rows[0]).toContain('1,200');
    expect(rows[1]).toContain('You');
  });
});
