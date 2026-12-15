import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { MotionGlobalConfig } from 'motion/react';

vi.mock('../../../net.ts', async () => (await import('../../../test/fakeNet.ts')).fakeNetModule);

import { gofish as G, type GoFishState } from '../../../../../shared/games/gofish.ts';
import { isError } from '../../../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../../../test/fakeNet.ts';
import { renderWithTheme } from '../../../test/render.tsx';
import GoFishGame from './GoFishGame.tsx';

MotionGlobalConfig.skipAnimations = true;

const P = ['p1', 'p2', 'p3'];
const NAMES: Record<string, string> = { p1: 'Alice', p2: 'Bob', p3: 'Cara' };
const nameOf = (id: string) => NAMES[id] ?? '?';

/** A game with these hands and pond (top of the pond last); seat 0 to ask. */
function game(hands: string[][], pond = ['2c', '3c', '4c', '5c']): GoFishState {
  const s = G.setup({ players: P, options: {}, random: () => 0.3 });
  s.hands = hands.map((h) => [...h]);
  s.pond = [...pond];
  s.books = P.map(() => []);
  s.turn = 0;
  s.log = [];
  return s;
}
function act_(s: GoFishState, seat: number, a: object) {
  const r = G.action(s, s.players[seat], a as never, () => 0.3, { hostId: 'p1' } as never);
  if (isError(r)) throw new Error(r.error);
  return r.state;
}
function mount(s: GoFishState, me = 'p1') {
  const ps = P.map((_, i) => makePlayer(i + 1));
  const room = (st: GoFishState) => makeRoom({ you: me, players: ps, status: 'playing', selectedGame: 'gofish', game: { id: 'gofish', seats: P, view: G.view(st, me), result: null } });
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: GoFishState) => <GoFishGame view={G.view(st, me)} room={room(st)} seats={P} me={me} send={send} nameOf={nameOf} />;
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: GoFishState) => utils.rerender(ui(st)), ...utils };
}
const wait = (ms: number) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
const HANDS = [
  ['7h', '7d', '7c', 'Ks', '9d'],
  ['7s', 'Qd', 'Qc', '2h', '3h'],
  ['Kd', 'Kh', 'Kc', '4h', '5h'],
];

describe('GoFishGame', () => {
  it('pick a rank, pick who to ask, and ask', async () => {
    const { send } = mount(game(HANDS));
    await wait(200);
    expect(screen.getByRole('button', { name: 'Ask' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'king of spades' }));
    fireEvent.click(screen.getByRole('button', { name: /^Cara/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Ask Cara for kings' }));
    expect(send).toHaveBeenCalledWith({ type: 'ask', target: 'p3', rank: 'K' });
  });

  it('an ask plays out: the question, the answer, the cards changing hands, then the book', async () => {
    let s = game(HANDS);
    const { update } = mount(s, 'p2');
    await wait(200);
    s = act_(s, 0, { type: 'ask', target: 'p2', rank: '7' });
    update(s);
    await wait(500);
    expect(screen.getByText('Got any sevens?')).toBeInTheDocument();
    await wait(1100);
    expect(screen.getByText('Here — 1')).toBeInTheDocument();
    await wait(1100);
    expect(screen.getByText('📚 Book of sevens!')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '1 book: sevens' })).toBeInTheDocument();
  });

  it('go fish: the asker draws from the pond, and it’s the next turn', async () => {
    let s = game(HANDS, ['2c', '3c', '4c', 'Jc']);
    const { update } = mount(s, 'p2');
    await wait(200);
    s = act_(s, 0, { type: 'ask', target: 'p3', rank: '9' });
    update(s);
    await wait(1500);
    expect(screen.getByText('Go fish!')).toBeInTheDocument();
    await wait(900);
    expect(screen.getByRole('img', { name: 'Pond: 3 cards' })).toBeInTheDocument();
    expect(await screen.findByText(/^Your turn — tap a card/, undefined, { timeout: 2000 })).toBeInTheDocument();
  });

  it('spectators see the hands as backs', async () => {
    mount(game(HANDS), 'zz');
    await wait(200);
    expect(screen.getAllByRole('img', { name: '5 cards' })).toHaveLength(3);
    expect(screen.queryByRole('group', { name: 'Your hand' })).toBeNull();
  });
});

function ended(books: string[][]): GoFishState {
  const s = game([[], [], []], []);
  s.books = books.map((b) => [...b]) as never;
  s.over = true;
  return s;
}

describe('GoFishGame — fishing, empty hands and the end', () => {
  it('prompts walk you through rank then person; tapping the rank again drops it', async () => {
    mount(game(HANDS));
    await wait(200);
    expect(screen.getByText('Your turn — tap a card to pick a rank')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'nine of diamonds' }));
    expect(screen.getByText('Who do you want to ask for nines?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Bob/ }));
    expect(screen.getByText('Ask Bob for nines?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'nine of diamonds' }));
    expect(screen.getByText('Your turn — tap a card to pick a rank')).toBeInTheDocument();
  });

  it('a lucky catch: you fish the rank you asked for and go again', async () => {
    let s = game(HANDS, ['2c', '3c', '4c', '9c']);
    const { update } = mount(s);
    await wait(200);
    s = act_(s, 0, { type: 'ask', target: 'p3', rank: '9' });
    update(s);
    expect(await screen.findByText('Lucky catch! 9♣', {}, { timeout: 3000 })).toBeInTheDocument();
    expect(await screen.findByText('Go again — tap a card to pick a rank', {}, { timeout: 3000 })).toBeInTheDocument();
  });

  it('a dry pond: nothing to fish', async () => {
    let s = game(HANDS, []);
    const { update } = mount(s, 'p3');
    await wait(200);
    expect(screen.getByText('The pond is empty')).toBeInTheDocument();
    s = act_(s, 0, { type: 'ask', target: 'p3', rank: '9' });
    update(s);
    await waitFor(() => expect(screen.getAllByText('The pond is empty')).toHaveLength(2), { timeout: 3000 });
  });

  it('a player left with no cards draws one on their turn, or is skipped when the pond is dry', async () => {
    const hands = [['7h', '7d', 'Ks'], ['7s'], ['Kd', '4h']];
    let s = game(hands, ['2c', '3c']);
    let ui = mount(s, 'p3');
    await wait(200);
    s = act_(s, 0, { type: 'ask', target: 'p2', rank: '7' });
    s = act_(s, 0, { type: 'ask', target: 'p3', rank: '7' });
    ui.update(s);
    expect(await screen.findByText('Out of cards — draws one', {}, { timeout: 5000 })).toBeInTheDocument();
    ui.unmount();

    s = game(hands, ['2c']);
    ui = mount(s, 'p3');
    await wait(200);
    s = act_(s, 0, { type: 'ask', target: 'p2', rank: '7' });
    s = act_(s, 0, { type: 'ask', target: 'p3', rank: '7' });
    ui.update(s);
    expect(await screen.findByText('No cards — skipped', {}, { timeout: 5000 })).toBeInTheDocument();
  }, 15_000);

  it('the end: the books sheet, from the winner, a tie and a loser', async () => {
    const a = mount(ended([['2', '3'], ['4'], ['5']]));
    await wait(100);
    expect(screen.getByText('You win!')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Books' })).toBeInTheDocument();
    a.unmount();
    const b = mount(ended([['2', '3'], [], ['5', '6']]), 'p3');
    await wait(100);
    expect(screen.getByText('A tie — you’re in it!')).toBeInTheDocument();
    expect(screen.getByText('—')).toBeInTheDocument();
    b.unmount();
    mount(ended([['2', '3'], ['4'], ['5']]), 'p2');
    await wait(100);
    expect(screen.getByText('Game over')).toBeInTheDocument();
  });

  it('the game ending live gets a banner: a win, a tie, a draw', async () => {
    for (const [books, name] of [
      [[['2', '3'], ['4'], ['5']], /^You win\. 2 books/],
      [[['2', '3'], [], ['5', '6']], /^A tie\. 2 books each — You & Cara/],
      [[['2'], ['4'], ['5']], /^A draw\. 1 book/],
    ] as [string[][], RegExp][]) {
      const s = game(HANDS);
      const ui = mount(s);
      await wait(100);
      ui.update(ended(books));
      const banner = await screen.findByRole('button', { name }, { timeout: 2000 });
      expect(screen.getByText('The last book…')).toBeInTheDocument();
      fireEvent.click(banner); // skip the show: straight to the sheet
      expect(screen.getByRole('heading', { name: 'Books' })).toBeInTheDocument();
      ui.unmount();
    }
  });
});

