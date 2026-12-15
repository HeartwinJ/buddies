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

function gameWith(options: Record<string, string | number>, hands: string[][], stock: string[], discard = ['5h']): EightsState {
  const s = G.setup({ players: P, options, random: () => 0.3 });
  s.hands = hands.map((h) => [...h]);
  s.discard = [...discard];
  s.suit = 'h';
  s.stock = [...stock];
  s.turn = 0;
  return s;
}

describe('CrazyEightsGame — more of the table', () => {
  it('the opening deal flies three backs to each seat, then clears', async () => {
    mount(game(HANDS));
    expect(screen.getByText('Dealing…')).toBeInTheDocument();
    await wait(400);
    expect(document.querySelectorAll('.cr-fly')).toHaveLength(9);
    await wait(1300);
    expect(document.querySelectorAll('.cr-fly')).toHaveLength(0);
  });

  it('draw-one rules: draw a card, then pass', async () => {
    let s = gameWith({ draw: 'one' }, [['2c', '3d'], ['6d'], ['4d']], ['2d', '9s', '3c']);
    const { send, update } = mount(s);
    await wait(1500);
    expect(screen.getByText('Draw one')).toBeInTheDocument();
    expect(screen.getByText('Nothing to play — draw a card')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Draw' }));
    expect(send).toHaveBeenLastCalledWith({ type: 'draw' });
    s = act_(s, 0, { type: 'draw' });
    update(s);
    await wait(700);
    expect(screen.getByText('Nothing to play — pass')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Draw' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Pass' }));
    expect(send).toHaveBeenLastCalledWith({ type: 'pass' });
    s = act_(s, 0, { type: 'pass' });
    update(s);
    await wait(600);
    expect(screen.getByText('Bob to play')).toBeInTheDocument();
  });

  it('tapping an 8 twice puts it back; a last-card 8 plays straight away', async () => {
    const { send } = mount(game([['8c', '2s'], ...HANDS.slice(1)]));
    await wait(1500);
    fireEvent.click(screen.getByRole('button', { name: 'eight of clubs' }));
    expect(screen.getByText('Name the suit to follow')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'eight of clubs' }));
    expect(screen.queryByRole('group', { name: 'Pick a suit' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'two of spades' })); // not playable: ignored
    expect(send).not.toHaveBeenCalled();
  });

  it('a spectator sees the reshuffle, draws, passes and a blocked round end in a tie', async () => {
    let s = gameWith({}, [['2c'], ['2d'], ['2s']], [], ['9c', '5h']);
    const { update } = mount(s, 'zz');
    await wait(1500);
    expect(screen.getByText('One round')).toBeInTheDocument();
    expect(screen.getByText('Draw until you can play')).toBeInTheDocument();
    s = act_(s, 0, { type: 'draw' }); // reshuffles the 9♣ back in, then draws it
    update(s);
    await wait(250);
    expect(screen.getByText('Reshuffled')).toBeInTheDocument();
    s = act_(s, 0, { type: 'pass' });
    s = act_(s, 1, { type: 'pass' });
    s = act_(s, 2, { type: 'pass' });
    update(s);
    expect((await screen.findAllByText('Pass', {}, { timeout: 3000 })).length).toBeGreaterThan(0);
    expect(s.phase).toBe('over');
    fireEvent.click(await screen.findByRole('button', { name: /^Blocked\. Nobody can move/ }, { timeout: 4000 }));
    expect(await screen.findByRole('heading', { name: 'Final hands' }, { timeout: 4000 })).toBeInTheDocument();
    expect(await screen.findByText('Game over', {}, { timeout: 2000 })).toBeInTheDocument();
  }, 15_000);

  it('first to 100: the round ends with a countdown and a ready button, then the game ends', async () => {
    let s = gameWith({ target: 100 }, [['7h', 'Th'], ['9h', '6d'], ['Jh', '9d']], ['2c', '3c']);
    const { send, update } = mount(s, 'p2');
    await wait(1500);
    expect(screen.getByText(/first to 100/)).toBeInTheDocument();
    s = act_(s, 0, { type: 'play', card: '7h' });
    update(s);
    await wait(400);
    expect(screen.getByText('Last card!')).toBeInTheDocument();
    s = act_(s, 1, { type: 'play', card: '9h' });
    s = act_(s, 2, { type: 'play', card: 'Jh' });
    s = act_(s, 0, { type: 'play', card: 'Th' });
    update(s);
    for (let k = 0; k < 8 && !screen.queryByRole('heading', { name: 'After round 1' }); k++) {
      const b = screen.queryByRole('button', { name: /Tap to skip/ });
      if (b) fireEvent.click(b);
      await wait(600);
    }
    await wait(300);
    expect(screen.getByText('Round 1 done')).toBeInTheDocument();
    expect(screen.getByText('0s')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next round' }));
    expect(send).toHaveBeenLastCalledWith({ type: 'ready' });
    s = act_(s, 1, { type: 'ready' });
    update(s);
    expect(screen.getByRole('button', { name: 'Waiting for others…' })).toBeDisabled();

    // next round: whoever leads holds a lone 8 and reaches 100 with it
    s = act_(s, 0, { type: 'ready' });
    s = act_(s, 2, { type: 'ready' });
    const lead = s.turn;
    s.scores[lead] = 99;
    s.hands[lead] = ['8d'];
    update(s);
    await wait(1500);
    s = act_(s, lead, { type: 'play', card: '8d', suit: 'c' });
    update(s);
    expect(s.phase).toBe('over');
    for (let k = 0; k < 10 && !screen.queryByRole('heading', { name: 'Final scores' }); k++) {
      const b = screen.queryByRole('button', { name: /Tap to skip/ });
      if (b) fireEvent.click(b);
      await wait(600);
    }
    expect(screen.getByRole('heading', { name: 'Final scores' })).toBeInTheDocument();
    const b = screen.queryByRole('button', { name: /Tap to skip/ });
    if (b) fireEvent.click(b);
    expect(await screen.findByText(lead === 1 ? 'You win!' : 'Game over', {}, { timeout: 3000 })).toBeInTheDocument();
  }, 20_000);
});
