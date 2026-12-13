import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { MotionGlobalConfig } from 'motion/react';

vi.mock('../../../net.ts', async () => (await import('../../../test/fakeNet.ts')).fakeNetModule);

import { rummy as G, type RummyState } from '../../../../../shared/games/rummy.ts';
import { isError } from '../../../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../../../test/fakeNet.ts';
import { renderWithTheme } from '../../../test/render.tsx';
import RummyGame from './RummyGame.tsx';

MotionGlobalConfig.skipAnimations = true;

const P = ['p1', 'p2', 'p3'];
const NAMES: Record<string, string> = { p1: 'Alice', p2: 'Bob', p3: 'Cara' };
const nameOf = (id: string) => NAMES[id] ?? '?';

/** A game with these hands, stock (top last) and discard pile (top last); seat 0 to draw. */
function game(hands: string[][], stock = ['2c', '3c', '4c', 'Qd'], discard = ['9s']): RummyState {
  const s = G.setup({ players: P, options: {}, random: () => 0.3 });
  s.hands = hands.map((h) => [...h]);
  s.stock = [...stock];
  s.discard = [...discard];
  s.turn = 0;
  s.phase = 'draw';
  return s;
}
function act_(s: RummyState, seat: number, a: object) {
  const r = G.action(s, s.players[seat], a as never, () => 0.3, { hostId: 'p1' } as never);
  if (isError(r)) throw new Error(r.error);
  return r.state;
}
function mount(s: RummyState, me = 'p1') {
  const ps = P.map((_, i) => makePlayer(i + 1));
  const room = (st: RummyState) => makeRoom({ you: me, players: ps, status: 'playing', selectedGame: 'rummy', game: { id: 'rummy', seats: P, view: G.view(st, me), result: null } });
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: RummyState) => <RummyGame view={G.view(st, me)} room={room(st)} seats={P} me={me} send={send} nameOf={nameOf} />;
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: RummyState) => utils.rerender(ui(st)), ...utils };
}
const wait = (ms: number) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
const HANDS = [
  ['7h', '7d', '7c', '8s', '9h', 'Kd', '2s'],
  ['5c', '6d', 'Th', 'As', 'Qs', '3h', '4h'],
  ['Jc', '9d', 'Jh', '3s', '4d', '5h', 'Ks'],
];

describe('RummyGame', () => {
  it('draw: tap the stock, or take the top discard', async () => {
    const { send } = mount(game(HANDS));
    await wait(200);
    fireEvent.click(screen.getByRole('button', { name: /^Draw from the stock \(4 cards\)/ }));
    expect(send).toHaveBeenLastCalledWith({ type: 'draw', from: 'stock' });
    fireEvent.click(screen.getByRole('button', { name: 'Take the 9♠ from the discard pile' }));
    expect(send).toHaveBeenLastCalledWith({ type: 'draw', from: 'discard' });
  });

  it('lay down a set, lay off onto a meld that glows, discard', async () => {
    let s = game([[...HANDS[0], '7s'], HANDS[1], HANDS[2]]);
    s = act_(s, 0, { type: 'draw', from: 'stock' }); // Qd
    const { send, update } = mount(s);
    await wait(200);
    fireEvent.click(screen.getByRole('button', { name: 'seven of hearts' }));
    fireEvent.click(screen.getByRole('button', { name: 'seven of diamonds' }));
    fireEvent.click(screen.getByRole('button', { name: 'seven of clubs' }));
    fireEvent.click(screen.getByRole('button', { name: 'Lay down meld' }));
    expect(send).toHaveBeenLastCalledWith({ type: 'meld', cards: expect.arrayContaining(['7h', '7d', '7c']) });
    await wait(50);
    s = act_(s, 0, { type: 'meld', cards: ['7h', '7d', '7c'] });
    update(s);
    await wait(1300); // it lands
    // A card that doesn't fit leaves the set alone; the 7♠ lights it up.
    fireEvent.click(screen.getByRole('button', { name: 'eight of spades' }));
    expect(screen.getByRole('button', { name: /^Set by You: 7♣ 7♦ 7♥$/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'eight of spades' }));
    fireEvent.click(screen.getByRole('button', { name: 'seven of spades' }));
    fireEvent.click(screen.getByRole('button', { name: /^Set by You: .* — lay off here$/ }));
    expect(send).toHaveBeenLastCalledWith({ type: 'layoff', meld: 1, cards: ['7s'] });
    await wait(50);
    fireEvent.click(screen.getByRole('button', { name: 'king of diamonds' }));
    fireEvent.click(screen.getByRole('button', { name: 'Discard K♦' }));
    expect(send).toHaveBeenLastCalledWith({ type: 'discard', card: 'Kd' });
  });

  it('another player’s meld pops onto the felt once it lands', async () => {
    let s = game(HANDS, ['2c', '3c', '5h', 'Qd']);
    s = act_(s, 0, { type: 'draw', from: 'stock' }); // Qd
    s = act_(s, 0, { type: 'discard', card: '2s' });
    const { update } = mount(s, 'p3');
    await wait(200);
    s = act_(s, 1, { type: 'draw', from: 'stock' }); // 5h
    s = act_(s, 1, { type: 'meld', cards: ['3h', '4h', '5h'] });
    update(s);
    expect(screen.queryByRole('button', { name: /^Run by Bob/ })).toBeNull();
    expect(screen.getByRole('img', { name: '7 cards' })).toBeInTheDocument(); // Bob, before the draw lands
    await wait(1800);
    expect(screen.getByRole('button', { name: 'Run by Bob: 3♥ 4♥ 5♥' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '5 cards' })).toBeInTheDocument();
  });

  it('spectators see the hands as backs', async () => {
    mount(game(HANDS), 'zz');
    await wait(200);
    expect(screen.getAllByRole('img', { name: '7 cards' })).toHaveLength(3);
    expect(screen.queryByRole('group', { name: 'Your hand' })).toBeNull();
  });
});
