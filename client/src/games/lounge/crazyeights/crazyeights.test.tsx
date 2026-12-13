import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { MotionGlobalConfig } from 'motion/react';

vi.mock('../../../net.ts', async () => (await import('../../../test/fakeNet.ts')).fakeNetModule);

import { clock, crazyeights as G, type EightsState } from '../../../../../shared/games/crazyeights.ts';
import { isError } from '../../../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../../../test/fakeNet.ts';
import { renderWithTheme } from '../../../test/render.tsx';
import CrazyEightsGame, { roundEntries } from './CrazyEightsGame.tsx';

MotionGlobalConfig.skipAnimations = true;

const P = ['p1', 'p2', 'p3'];
const NAMES: Record<string, string> = { p1: 'Alice', p2: 'Bob', p3: 'Cara' };
const nameOf = (id: string) => NAMES[id] ?? '?';
clock.now = () => 1_000_000;

/** Round 1 with these hands, a 5♥ turned up; seat 0 to play. */
function game(hands: string[][], stock = ['2c', '3c', '4c', '9s']): EightsState {
  const s = G.setup({ players: P, options: {}, random: () => 0.3 });
  s.hands = hands.map((h) => [...h]);
  s.discard = ['5h'];
  s.suit = 'h';
  s.stock = [...stock];
  s.turn = 0;
  return s;
}
function act_(s: EightsState, seat: number, a: object) {
  const r = G.action(s, s.players[seat], a as never, () => 0.3, { hostId: 'p1' } as never);
  if (isError(r)) throw new Error(r.error);
  return r.state;
}
function mount(s: EightsState, me = 'p1') {
  const ps = P.map((_, i) => makePlayer(i + 1));
  const room = (st: EightsState) => makeRoom({ you: me, players: ps, status: 'playing', selectedGame: 'crazyeights', game: { id: 'crazyeights', seats: P, view: G.view(st, me), result: null } });
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: EightsState) => <CrazyEightsGame view={G.view(st, me)} room={room(st)} seats={P} me={me} send={send} nameOf={nameOf} />;
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: EightsState) => utils.rerender(ui(st)), ...utils };
}
const wait = (ms: number) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
const HANDS = [
  ['7h', '8c', 'Kd', '2s', 'Jc'],
  ['5c', '6d', 'Th', 'As', 'Qs'],
  ['7c', '9d', 'Jh', '3s', '4d'],
];

describe('roundEntries', () => {
  it('takes what follows this round’s note', () => {
    const log = [
      { seq: 1, kind: 'round', round: 1 },
      { seq: 2, kind: 'pass', by: 0 },
      { seq: 3, kind: 'round', round: 2 },
      { seq: 4, kind: 'pass', by: 1 },
    ] as never;
    expect(roundEntries(log, 2)).toEqual({ entries: [{ seq: 4, kind: 'pass', by: 1 }], whole: true });
    expect(roundEntries([{ seq: 9, kind: 'pass', by: 0 }] as never, 3).whole).toBe(false);
  });
});

describe('CrazyEightsGame', () => {
  it('tap a matching card to play it; an 8 asks for a suit first', async () => {
    const { send } = mount(game(HANDS));
    await wait(1500); // the deal
    expect(screen.getByRole('button', { name: 'king of diamonds' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'seven of hearts' }));
    expect(send).toHaveBeenLastCalledWith({ type: 'play', card: '7h' });
    fireEvent.click(screen.getByRole('button', { name: 'eight of clubs' }));
    fireEvent.click(screen.getByRole('button', { name: 'Call spades' }));
    expect(send).toHaveBeenLastCalledWith({ type: 'play', card: '8c', suit: 's' });
  });

  it('nothing to play: draw from the stock', async () => {
    const s = game([['2c', '3d'], ...HANDS.slice(1)]);
    const { send } = mount(s);
    await wait(1500);
    expect(screen.getByText('Nothing to play — keep drawing')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Draw from the stock/ }));
    expect(send).toHaveBeenLastCalledWith({ type: 'draw' });
  });

  it('a crazy 8 lands, the banner names the suit and the chip follows', async () => {
    let s = game(HANDS);
    const { update } = mount(s, 'p2');
    await wait(1500);
    expect(screen.getByRole('img', { name: 'Suit to follow: hearts' })).toBeInTheDocument();
    s = act_(s, 0, { type: 'play', card: '8c', suit: 's' });
    update(s);
    expect(screen.getByRole('button', { name: /^Draw$/ })).toBeDisabled(); // held while it lands
    await wait(500);
    expect(screen.getByRole('img', { name: 'eight of clubs' })).toBeInTheDocument();
    expect(screen.getByText('Crazy 8!')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Suit to follow: spades' })).toBeInTheDocument();
    await wait(1200);
    expect(screen.getByRole('button', { name: 'ace of spades' })).toBeEnabled();
  });

  it('the round ends with what everyone was left holding', async () => {
    let s = game([['7h'], ...HANDS.slice(1)]);
    const { update } = mount(s, 'p3');
    await wait(1500);
    s = act_(s, 0, { type: 'play', card: '7h' });
    update(s);
    await wait(4000);
    expect(screen.getByRole('heading', { name: 'Final hands' })).toBeInTheDocument();
    expect(screen.getByText('+' + (s.last?.points ?? 0))).toBeInTheDocument();
  }, 10_000);

  it('spectators see the hands as backs', async () => {
    mount(game(HANDS), 'zz');
    await wait(1500);
    expect(screen.getAllByRole('img', { name: '5 cards' })).toHaveLength(3);
    expect(screen.queryByRole('group', { name: 'Your hand' })).toBeNull();
  });
});
