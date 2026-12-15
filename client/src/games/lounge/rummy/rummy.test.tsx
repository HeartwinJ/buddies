import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

// ---------- whole turns, replayed on a fake clock ----------

function table(s0: RummyState, me = 'p1') {
  let s = s0;
  const m = mount(s, me);
  return {
    ...m,
    get s() {
      return s;
    },
    as(seat: number, a: object) {
      s = act_(structuredClone(s), seat, a);
      m.update(s);
    },
  };
}
const advance = (ms: number) =>
  act(async () => {
    vi.advanceTimersByTime(ms);
  });
async function until(ok: () => boolean, what: string) {
  for (let t = 0; t < 10000 && !ok(); t += 50) await advance(50);
  expect(ok(), what).toBe(true);
}
const bannerShows = (re: RegExp) => until(() => [...document.querySelectorAll('.lg-banner')].some((b) => re.test(b.getAttribute('aria-label') ?? '')), String(re));
const textShows = (t: string) => until(() => !!screen.queryByText(t), t);
const prompt = () => document.querySelector('.lg-mine .lg-prompt')!.textContent;

describe('RummyGame replay', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('another player’s whole turn plays out: a discard taken, a meld, a lay-off and a discard', async () => {
    // Alice lays down 7♥7♦7♣ and discards 2♠; then Bob takes the 2♠, melds 3♥4♥5♥, lays off his 7♠ on her set and discards.
    let s = game([HANDS[0], ['5h', '6d', 'Th', 'As', '7s', '3h', '4h'], HANDS[2]], ['2c', '3c', '5c', 'Qd']);
    s = act_(s, 0, { type: 'draw', from: 'stock' }); // Qd
    s = act_(s, 0, { type: 'meld', cards: ['7h', '7d', '7c'] });
    s = act_(s, 0, { type: 'discard', card: '2s' });
    const g = table(s, 'p3');
    await advance(100);
    expect(prompt()).toBe('Bob to draw');
    g.as(1, { type: 'draw', from: 'discard' });
    g.as(1, { type: 'meld', cards: ['3h', '4h', '5h'] });
    g.as(1, { type: 'layoff', meld: g.s.melds[0].id, cards: ['7s'] });
    g.as(1, { type: 'discard', card: 'Th' });
    // While it plays out, the discard pile still shows Alice's 2♠ and the set is still three cards.
    expect(screen.getByRole('button', { name: 'Set by Alice: 7♣ 7♦ 7♥' })).toBeInTheDocument();
    await textShows('Takes 2♠');
    await textShows('Meld! 3♥ 4♥ 5♥');
    await textShows('Lays off 7♠');
    await until(() => !!screen.queryByRole('button', { name: 'Set by Alice: 7♣ 7♦ 7♥ 7♠' }), 'lay-off lands');
    await advance(3000);
    expect(prompt()).toBe('Draw from the stock, or take the top discard');
    expect(screen.getByRole('button', { name: 'Run by Bob: 3♥ 4♥ 5♥' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '3 cards' })).toBeInTheDocument(); // Bob
    expect(screen.getByRole('button', { name: 'Take the 10♥ from the discard pile' })).toBeInTheDocument();
  });

  it('your own turn: draw buttons, the card you took can’t go straight back, clear and sort', async () => {
    const g = table(game(HANDS));
    await advance(100);
    expect(prompt()).toBe('Draw from the stock, or take the top discard');
    fireEvent.click(screen.getByRole('button', { name: 'Draw from the stock' }));
    expect(g.send).toHaveBeenLastCalledWith({ type: 'draw', from: 'stock' });
    fireEvent.click(screen.getByRole('button', { name: 'Take 9♠' }));
    expect(g.send).toHaveBeenLastCalledWith({ type: 'draw', from: 'discard' });
    g.as(0, { type: 'draw', from: 'discard' });
    expect(prompt()).toBe('Your turn…');
    // The 9♠ isn't in your hand until it lands.
    expect(screen.queryByRole('button', { name: 'nine of spades' })).toBeNull();
    await advance(1500);
    expect(prompt()).toBe('Pick cards to meld or lay off, then one to discard');
    fireEvent.click(screen.getByRole('button', { name: 'nine of spades' }));
    expect(prompt()).toBe('You can’t throw back the card you just took');
    expect(screen.getByRole('button', { name: 'Discard 9♠' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'king of diamonds' }));
    expect(prompt()).toBe('Not a set or a run yet');
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(prompt()).toBe('Pick cards to meld or lay off, then one to discard');
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Sort by rank' }));
    expect(localStorage.getItem('buddies.rummy.sort')).toBe('rank');
    fireEvent.click(screen.getByRole('button', { name: 'Sort by suit' }));
    expect(localStorage.getItem('buddies.rummy.sort')).toBe('suit');
  });

  it('a hand sorted by rank stays that way next time, and a broken storage just sorts by suit', async () => {
    localStorage.setItem('buddies.rummy.sort', 'rank');
    const { unmount } = mount(game(HANDS));
    await advance(100);
    expect(screen.getByRole('button', { name: 'Sort by suit' })).toBeInTheDocument();
    unmount();
    const get = vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    const set = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('denied');
    });
    mount(game(HANDS));
    await advance(100);
    fireEvent.click(screen.getByRole('button', { name: 'Sort by rank' }));
    expect(screen.getByRole('button', { name: 'Sort by suit' })).toBeInTheDocument();
    get.mockRestore();
    set.mockRestore();
  });

  it('with the discard pile reshuffled into an empty stock', async () => {
    const g = table(game(HANDS, ['Qd'], ['9s']), 'p2');
    await advance(100);
    g.as(0, { type: 'draw', from: 'stock' });
    g.as(0, { type: 'discard', card: '2s' });
    await textShows('Reshuffled');
    await advance(2000);
    // The 9♠ went back into the stock; the 2♠ stays on the pile. Now it's your draw.
    expect(screen.getByRole('button', { name: /^Draw from the stock \(1 card/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Take the 2♠ from the discard pile' })).toBeInTheDocument();
  });

  it('going out: the banner, then everyone’s hand turned over with the points left', async () => {
    const g = table(game([['7h', '7d', '7c'], HANDS[1], HANDS[2]], ['Kd']), 'p1');
    await advance(100);
    g.as(0, { type: 'draw', from: 'stock' });
    await advance(1500);
    g.as(0, { type: 'meld', cards: ['7h', '7d', '7c'] });
    g.as(0, { type: 'discard', card: 'Kd' });
    expect(g.s.phase).toBe('over');
    expect(prompt()).toBe('The last move…');
    await bannerShows(/^You go out!\. Not a card left/);
    fireEvent.click(document.querySelector('.lg-banner')!);
    await advance(500);
    expect(prompt()).toBe('You win!');
    expect(screen.getByRole('heading', { name: 'Hands turned over' })).toBeInTheDocument();
    const rows = screen.getAllByRole('row').slice(1).map((r) => r.textContent);
    expect(rows[0]).toMatch(/^🏆 You/);
    expect(rows[0]).toContain('out!');
    // Bob (5c 6d Th As Qs 3h 4h = 39) has fewer points than Cara (Jc 9d Jh 3s 4d 5h Ks = 51).
    expect(rows[1]).toMatch(/^Bob.*39$/);
    expect(rows[2]).toMatch(/^Cara.*51$/);
    expect(screen.getByText('39 pts left')).toBeInTheDocument();
  });

  it('the stock running dry ends it on points — or in a tie', async () => {
    const dry = (hands: string[][]) => {
      const s = game(hands, ['Qd'], ['9s']);
      s.reshuffles = 99;
      return s;
    };
    const g = table(dry(HANDS), 'p3');
    await advance(100);
    g.as(0, { type: 'draw', from: 'stock' });
    g.as(0, { type: 'discard', card: 'Qd' });
    expect(g.s.phase).toBe('over');
    // Bob's 39 points are the fewest (Alice 50, Cara 51).
    await bannerShows(/^The stock’s run dry\. Bob has the fewest points/);
    await advance(4000);
    expect(prompt()).toBe('Bob wins');
    g.unmount();

    const t = table(dry([['2c', '3d'], ['2d', '3c'], ['2h', '3s']]), 'p1');
    await advance(100);
    t.as(0, { type: 'draw', from: 'stock' });
    t.as(0, { type: 'discard', card: 'Qd' });
    await bannerShows(/^The stock’s run dry\. Tied on points/);
    await advance(4000);
    expect(prompt()).toBe('A tie on points');
  });

  it('on a phone the table is laid out portrait', async () => {
    const w = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
    mount(game(HANDS));
    await advance(100);
    expect(document.querySelector('.rm2-melds')!.getAttribute('style')).toContain('height: 330px');
    w.mockRestore();
  });
});
