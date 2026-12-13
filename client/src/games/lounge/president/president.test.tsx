import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { MotionGlobalConfig } from 'motion/react';

vi.mock('../../../net.ts', async () => (await import('../../../test/fakeNet.ts')).fakeNetModule);

import { clock, president as G, type PresState } from '../../../../../shared/games/president.ts';
import { isError } from '../../../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../../../test/fakeNet.ts';
import { renderWithTheme } from '../../../test/render.tsx';
import PresidentGame, { roundEntries } from './PresidentGame.tsx';

MotionGlobalConfig.skipAnimations = true;

const P = ['p1', 'p2', 'p3'];
const NAMES: Record<string, string> = { p1: 'Alice', p2: 'Bob', p3: 'Cara' };
const nameOf = (id: string) => NAMES[id] ?? '?';
clock.now = () => 1_000_000;

/** Round 1 with the given hands; seat 0 leads. */
function game(hands: string[][]): PresState {
  const s = G.setup({ players: P, options: {}, random: () => 0.3 });
  s.hands = hands.map((h) => [...h]);
  s.turn = 0;
  return s;
}
function act_(s: PresState, seat: number, a: object) {
  const r = G.action(s, s.players[seat], a as never, () => 0.3, { hostId: 'p1' } as never);
  if (isError(r)) throw new Error(r.error);
  return r.state;
}
function mount(s: PresState, me = 'p1') {
  const ps = P.map((_, i) => makePlayer(i + 1));
  const room = (st: PresState) => makeRoom({ you: me, players: ps, status: 'playing', selectedGame: 'president', game: { id: 'president', seats: P, view: G.view(st, me), result: null } });
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: PresState) => <PresidentGame view={G.view(st, me)} room={room(st)} seats={P} me={me} send={send} nameOf={nameOf} />;
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: PresState) => utils.rerender(ui(st)), ...utils };
}
const wait = (ms: number) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
const HANDS = [
  ['3c', '5d', '9h', 'Ks'],
  ['4c', '6d', 'Th', 'As'],
  ['7c', '8d', 'Jh', '2s'],
];

describe('roundEntries', () => {
  it('takes what follows this round’s note', () => {
    const log = [
      { seq: 1, kind: 'round', round: 1 },
      { seq: 2, kind: 'play', by: 0, cards: ['3c'] },
      { seq: 3, kind: 'round', round: 2 },
      { seq: 4, kind: 'pass', by: 1 },
    ] as never;
    expect(roundEntries(log, 2)).toEqual({ entries: [{ seq: 4, kind: 'pass', by: 1 }], whole: true });
    expect(roundEntries([{ seq: 9, kind: 'pass', by: 0 }] as never, 3).whole).toBe(false);
  });
});

describe('PresidentGame', () => {
  it('your lead: pick a card and play it', async () => {
    const { send } = mount(game(HANDS));
    await wait(1500); // the deal
    fireEvent.click(screen.getByRole('button', { name: 'nine of hearts' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play 9♥' }));
    expect(send).toHaveBeenCalledWith({ type: 'play', cards: ['9h'] });
  });

  it('a fresh play holds your move until it has landed; then beat it or pass', async () => {
    let s = game(HANDS);
    const { send, update } = mount(s, 'p2');
    await wait(1500);
    s = act_(s, 0, { type: 'play', cards: ['5d'] });
    update(s);
    expect(screen.getByRole('button', { name: 'Pass' })).toBeDisabled();
    await wait(800);
    expect(screen.getByRole('img', { name: 'five of diamonds' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'four of clubs' })).toBeDisabled(); // can't beat a 5
    fireEvent.click(screen.getByRole('button', { name: 'Pass' }));
    expect(send).toHaveBeenCalledWith({ type: 'pass' });
  });

  it('a trick won while you were away is swept off the table', async () => {
    let s = game(HANDS);
    const { update } = mount(s, 'p3');
    await wait(1500);
    s = act_(s, 0, { type: 'play', cards: ['Ks'] });
    s = act_(s, 1, { type: 'play', cards: ['As'] });
    s = act_(s, 2, { type: 'pass' });
    s = act_(s, 0, { type: 'pass' });
    update(s);
    await wait(700);
    expect(screen.getByRole('img', { name: 'king of spades' })).toBeInTheDocument();
    await wait(3000);
    expect(screen.queryByRole('img', { name: 'king of spades' })).toBeNull();
    expect(screen.queryByRole('img', { name: 'ace of spades' })).toBeNull();
    expect(screen.getByText('Bob leads')).toBeInTheDocument();
  }, 10_000);

  it('spectators see the hands as backs', async () => {
    mount(game(HANDS), 'zz');
    await wait(1500);
    expect(screen.getAllByRole('img', { name: '4 cards' })).toHaveLength(3);
    expect(screen.queryByRole('group', { name: 'Your hand' })).toBeNull();
  });
});
