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

function gameWith(options: Record<string, string | number>, hands: string[][]): PresState {
  const s = G.setup({ players: P, options, random: () => 0.3 });
  s.hands = hands.map((h) => [...h]);
  s.turn = 0;
  return s;
}
/** Click through banners until `done` holds (or give up). */
async function until(done: () => boolean, tries = 12) {
  for (let k = 0; k < tries && !done(); k++) {
    const b = screen.queryByRole('button', { name: /Tap to skip/ });
    if (b) fireEvent.click(b);
    await wait(500);
  }
}

describe('PresidentGame — rounds, swaps and variants', () => {
  it('a 2 clears the pile, you go out first, the round ends, then you give a card back in the swap', async () => {
    let s = gameWith({ twosClear: 'on', rounds: 3 }, [['2c'], ['5d', '9c'], ['6h', '7h', 'Kd']]);
    const { send, update } = mount(s);
    await wait(1500);
    expect(screen.getByText('2s clear')).toBeInTheDocument();
    expect(screen.getByText('Your lead — any single, pair, triple or four of a kind')).toBeInTheDocument();
    s = act_(s, 0, { type: 'play', cards: ['2c'] });
    update(s);
    expect(await screen.findByRole('button', { name: /^You go out first/ }, { timeout: 3000 })).toBeInTheDocument();
    expect(await screen.findByText('2s clear!', {}, { timeout: 3000 })).toBeInTheDocument();
    await until(() => !!screen.queryByText('You’re out · 1st'));
    expect(screen.getByText('You’re out · 1st')).toBeInTheDocument();

    s = act_(s, 1, { type: 'play', cards: ['5d'] });
    s = act_(s, 2, { type: 'play', cards: ['6h'] });
    s = act_(s, 1, { type: 'play', cards: ['9c'] }); // Bob out second: Cara is Scum
    update(s);
    expect(s.phase).toBe('roundEnd');
    expect(await screen.findByText('Out · 2nd', {}, { timeout: 3000 })).toBeInTheDocument();
    await until(() => !!screen.queryByRole('heading', { name: 'After round 1' }));
    await wait(400);
    expect(screen.getByRole('heading', { name: 'After round 1' })).toBeInTheDocument();
    expect(screen.getByText('Round 1 done')).toBeInTheDocument();
    expect(screen.getAllByText(/President/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Next round' }));
    expect(send).toHaveBeenLastCalledWith({ type: 'ready' });
    s = act_(s, 0, { type: 'ready' });
    update(s);
    expect(screen.getByRole('button', { name: 'Waiting for others…' })).toBeDisabled();

    s = act_(s, 1, { type: 'ready' });
    s = act_(s, 2, { type: 'ready' });
    expect(s.phase).toBe('swap');
    update(s);
    await until(() => !!screen.queryByText(/to give back to/));
    expect(screen.getByText('Card swap')).toBeInTheDocument();
    expect(screen.getByText(/Cara → You: best 1 · back: …/)).toBeInTheDocument();
    const give = screen.getByRole('button', { name: 'Give 1 card' });
    expect(give).toBeDisabled();
    const mine = s.hands[0];
    const cards = screen.getByRole('group', { name: 'Your hand' }).querySelectorAll('button');
    fireEvent.click(cards[0]);
    fireEvent.click(cards[1]); // only one to give: the newest pick wins
    const giveNow = screen.getByRole('button', { name: /^Give / });
    expect(giveNow).toBeEnabled();
    fireEvent.click(giveNow);
    expect(send).toHaveBeenLastCalledWith({ type: 'give', cards: [expect.any(String)] });
    s = act_(s, 0, { type: 'give', cards: [mine[0]] });
    update(s);
    await until(() => s.phase === 'play' && !!screen.queryByText(/to play|Your lead/));
    expect(document.querySelector('.lg-head')?.textContent).toContain('Round 2 of 3');
  }, 30_000);

  it('bombs: four of a kind beats a pair and clears the pile', async () => {
    let s = gameWith({ bombs: 'on', rounds: 1 }, [['5d', '5c', 'Kd'], ['9c', '9d', '9h', '9s', '4c'], ['6h', '7h', 'Ks']]);
    const { send, update } = mount(s, 'p2');
    await wait(1500);
    expect(screen.getByText('Bombs')).toBeInTheDocument();
    s = act_(s, 0, { type: 'play', cards: ['5d', '5c'] });
    update(s);
    await until(() => !!screen.queryByText('Beat them with 2 of a higher rank, or pass'));
    expect(screen.getByText('Beat them with 2 of a higher rank, or pass')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'four of clubs' })).toBeDisabled();
    for (const r of ['clubs', 'diamonds', 'hearts', 'spades']) fireEvent.click(screen.getByRole('button', { name: `nine of ${r}` }));
    fireEvent.click(screen.getByRole('button', { name: 'nine of spades' })); // tap again to drop it
    fireEvent.click(screen.getByRole('button', { name: 'nine of spades' }));
    fireEvent.click(screen.getByRole('button', { name: /^Play 9/ }));
    expect(send).toHaveBeenLastCalledWith({ type: 'play', cards: ['9c', '9d', '9h', '9s'] });
    s = act_(s, 1, { type: 'play', cards: ['9c', '9d', '9h', '9s'] });
    update(s);
    expect(await screen.findByRole('button', { name: /^Bomb!\. You clear the pile/ }, { timeout: 4000 })).toBeInTheDocument();
  }, 15_000);

  it('nothing beats the pile: pass', async () => {
    let s = game([['Kd', '3s'], ['4c', '3d'], ['6h', '7h']]);
    const { update } = mount(s, 'p2');
    await wait(1500);
    expect(screen.getByText('Alice to play')).toBeInTheDocument();
    s = act_(s, 0, { type: 'play', cards: ['Kd'] });
    update(s);
    expect(await screen.findByText(/You can’t beat K♦ — pass/, {}, { timeout: 3000 })).toBeInTheDocument();
  });

  it('a one-round game ends on the final scores', async () => {
    let s = gameWith({ rounds: 1 }, [['3c'], ['4c', '5c'], ['6c', '7c']]);
    const { update } = mount(s);
    await wait(1500);
    expect(document.querySelector('.lg-head')?.textContent).toContain('Round 1 of 1');
    s = act_(s, 0, { type: 'play', cards: ['3c'] });
    s = act_(s, 1, { type: 'play', cards: ['4c'] });
    s = act_(s, 2, { type: 'play', cards: ['6c'] });
    s = act_(s, 1, { type: 'pass' });
    s = act_(s, 2, { type: 'play', cards: ['7c'] });
    update(s);
    expect(s.phase).toBe('over');
    await until(() => !!screen.queryByText('You win!'), 20);
    expect(screen.getByRole('heading', { name: 'Final scores' })).toBeInTheDocument();
    expect(screen.getByText('You win!')).toBeInTheDocument();
  }, 20_000);

  it('plays from before the log window are already on the table', async () => {
    let s = game(HANDS);
    s = act_(s, 0, { type: 'play', cards: ['3c'] });
    s = act_(s, 1, { type: 'play', cards: ['4c'] });
    s.log = [];
    mount(s, 'p3');
    await wait(300);
    expect(screen.getByRole('img', { name: 'three of clubs' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'four of clubs' })).toBeInTheDocument();
  });
});
