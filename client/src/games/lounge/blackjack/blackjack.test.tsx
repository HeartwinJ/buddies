import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { MotionGlobalConfig } from 'motion/react';

vi.mock('../../../net.ts', async () => (await import('../../../test/fakeNet.ts')).fakeNetModule);

import { blackjack as G, type BjState } from '../../../../../shared/games/blackjack.ts';
import { isError } from '../../../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../../../test/fakeNet.ts';
import { renderWithTheme } from '../../../test/render.tsx';
import BlackjackGame, { seatCardIds, totalText } from './BlackjackGame.tsx';
import { bjLayout } from './layout.ts';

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

// ---------- whole hands, replayed on a fake clock ----------

function table(shoe: string[] | undefined, me = 'p1', tweak?: (s: BjState) => void) {
  let s = newGame(shoe);
  tweak?.(s);
  const m = mount(s, me);
  const apply = (next: BjState) => {
    s = next;
    m.update(s);
  };
  return {
    ...m,
    get s() {
      return s;
    },
    as(p: string, a: object) {
      apply(act_(structuredClone(s), p, a));
    },
    /** The server's timer (the dealer's draws, the next hand). */
    tick() {
      const c = structuredClone(s);
      const r = G.tick!(c, c.deadline!, () => 0.3);
      if (isError(r)) throw new Error(r.error);
      apply(r.state);
    },
    /** Lets the dealer play the hand out. */
    dealer() {
      while (s.phase === 'dealer') this.tick();
    },
    edit(fn: (c: BjState) => void) {
      const c = structuredClone(s);
      fn(c);
      apply(c);
    },
    left(p: string) {
      const r = G.playerLeft!(structuredClone(s), p);
      if (isError(r)) throw new Error(r.error);
      apply(r.state);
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
const prompt = () => document.querySelector('.lg-mine .lg-prompt')!.textContent;
const pills = () => [...document.querySelectorAll('.lg-pill')].map((e) => e.textContent);
const stamps = () => [...document.querySelectorAll('.lg-stamp')].map((e) => e.textContent);

describe('BlackjackGame replay', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('splits, doubles, busts and a dealer bust, then pays out and deals the next hand', async () => {
    // p1: 8♠ 8♦ (split → 8♠3♣ doubled to 20, 8♦2♥ stands on 10); p2: 10♥ 6♣ hits 9♣ and busts; dealer 6♦ 10♠ draws K♥.
    const g = table(['8s', 'Th', '6d', '8d', '6c', 'Ts', '3c', '2h', '9h', '9c', 'Kh']);
    await bannerShows(/^Place your bets\. Hand 1 of 5/);
    expect(prompt()).toBe('Tap chips to place your bet');
    expect(screen.getByText(/^\d+s$/)).toBeInTheDocument();
    g.as('p2', { type: 'bet', amount: 50 });
    g.as('p1', { type: 'bet', amount: 100 });
    expect(prompt()).toBe('Dealing…');
    await advance(4000);
    expect(prompt()).toBe('Your hand: 16 — hit or stand?');
    expect(pills()).toContain('16');
    fireEvent.click(screen.getByRole('button', { name: 'Split' }));
    expect(g.send).toHaveBeenLastCalledWith({ type: 'split' });
    g.as('p1', { type: 'split' });
    await advance(300);
    expect(screen.getByText('Split!')).toBeInTheDocument();
    await advance(3000);
    expect(prompt()).toBe('Hand 1: 11 — hit or stand?');
    fireEvent.click(screen.getByRole('button', { name: 'Double' }));
    expect(g.send).toHaveBeenLastCalledWith({ type: 'double' });
    g.as('p1', { type: 'double' });
    await advance(300);
    expect(screen.getByText('Double!')).toBeInTheDocument();
    await advance(3000);
    expect(prompt()).toBe('Hand 2: 10 — hit or stand?');
    fireEvent.click(screen.getByRole('button', { name: 'Stand' }));
    expect(g.send).toHaveBeenLastCalledWith({ type: 'stand' });
    g.as('p1', { type: 'stand' });
    await advance(3000);
    expect(prompt()).toBe('Bob’s turn');
    g.as('p2', { type: 'hit' });
    await advance(300);
    expect(screen.getByText('Hit')).toBeInTheDocument();
    await until(() => stamps().includes('BUST'), 'bust stamp');
    expect(pills()).toContain('25');
    expect(g.s.phase).toBe('dealer');
    await advance(3000);
    expect(prompt()).toBe('The dealer plays…');
    g.dealer();
    expect(g.s.phase).toBe('settle');
    await bannerShows(/^Dealer busts!\. with 26/);
    expect(prompt()).toBe('Settling up…');
    await until(() => pills().includes('Win · 20'), 'win pill');
    expect(pills()).toEqual(expect.arrayContaining(['Win · 20', 'Win · 10', 'Bust · 26']));
    await advance(5000);
    // 200 doubled + 100 back on each winning hand: +300 net.
    expect(prompt()).toBe('You won 300');
    fireEvent.click(screen.getByRole('button', { name: 'Next hand' }));
    expect(g.send).toHaveBeenLastCalledWith({ type: 'ready' });
    g.as('p1', { type: 'ready' });
    expect(screen.getByRole('button', { name: 'Waiting for others…' })).toBeDisabled();
    g.as('p2', { type: 'ready' });
    expect(g.s.phase).toBe('bet');
    await advance(3000);
    // Your last bet can be placed again in one tap.
    fireEvent.click(screen.getByRole('button', { name: 'Rebet 100' }));
    expect(g.send).toHaveBeenLastCalledWith({ type: 'bet', amount: 100 });
    fireEvent.click(screen.getByRole('button', { name: 'All in' }));
    expect(screen.getByRole('button', { name: `Bet ${g.s.chips[0].toLocaleString('en-US')}` })).toBeEnabled();
    expect(prompt()).toMatch(/^Your bet: /);
    expect(screen.queryByRole('button', { name: /^Rebet/ })).toBeNull();
  });

  it('a beaten hand loses to the dealer standing; a push gets your bet back', async () => {
    // p1: 10♠ 8♥ (18); p2: 9♣ 8♣ (17); dealer: 10♦ 8♦ stands on 18.
    const g = table(['Ts', '9c', 'Td', '8h', '8c', '8d'], 'p2');
    g.as('p2', { type: 'bet', amount: 50 });
    await advance(500);
    expect(prompt()).toBe('Bet 50 locked in · waiting for 1 more');
    g.as('p1', { type: 'bet', amount: 100 });
    await advance(4000);
    g.as('p1', { type: 'stand' });
    g.as('p2', { type: 'stand' });
    // A dealer line the table has no banner for is just skipped.
    g.edit((c) => c.log.push({ seq: ++c.seq, kind: 'dealer', text: 'The dealer peeks' }));
    g.dealer();
    await bannerShows(/^Dealer stands on 18/);
    await until(() => pills().includes('Push · 18'), 'push pill');
    expect(pills()).toContain('Lose · 17');
    await advance(6000);
    expect(prompt()).toBe('You lost 50');
    g.unmount();
    mount(g.s, 'p1');
    await advance(100);
    expect(prompt()).toBe('You got your bet back');
  });

  it('a natural is stamped BLACKJACK, and a dealer blackjack settles the hand at once', async () => {
    // p1: A♠ K♦; p2: 9♣ 7♣; dealer: A♥ K♣ (blackjack).
    const g = table(['As', '9c', 'Ah', 'Kd', '7c', 'Kc'], 'p9');
    expect(prompt()).toBe('Players are placing bets');
    g.as('p1', { type: 'bet', amount: 100 });
    g.as('p2', { type: 'bet', amount: 50 });
    expect(g.s.phase).toBe('settle');
    await until(() => stamps().includes('BLACKJACK'), 'blackjack stamp');
    await bannerShows(/^Dealer blackjack\. Only another blackjack pushes/);
    await advance(8000);
    expect(pills()).toEqual(expect.arrayContaining(['Push · BJ', 'Lose · 16', '21']));
    expect(prompt()).toBe('Hand 1 done');
    expect(screen.queryByRole('button', { name: 'Next hand' })).toBeNull();
  });

  it('a short shoe is reshuffled with a banner before the deal', async () => {
    const g = table(undefined, 'p1', (s) => {
      s.shoe = s.shoe.slice(-10);
    });
    g.as('p1', { type: 'bet', amount: 10 });
    g.as('p2', { type: 'bet', amount: 10 });
    await bannerShows(/^Fresh shoe\. The dealer shuffles/);
  });

  it('the last hand ends the game: the banner names the leader and the final chips go up', async () => {
    // p1: 10♠ 9♥ (19); p2: 10♣ 5♣ (15); dealer: 10♦ 7♦ stands on 17.
    const g = table(['Ts', 'Tc', 'Td', '9h', '5c', '7d'], 'p1', (s) => (s.handNo = 5));
    g.as('p1', { type: 'bet', amount: 100 });
    g.as('p2', { type: 'bet', amount: 100 });
    await advance(4000);
    g.as('p1', { type: 'stand' });
    g.as('p2', { type: 'stand' });
    g.dealer();
    await advance(8000);
    g.as('p1', { type: 'ready' });
    g.as('p2', { type: 'ready' });
    expect(g.s.phase).toBe('over');
    await bannerShows(/^Game over\. You take the table/);
    expect(prompt()).toBe('Game over');
    fireEvent.click(document.querySelector('.lg-banner')!);
    await advance(100);
    expect(screen.getByText('Final chips')).toBeInTheDocument();
    expect(screen.getByText('🏆')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next hand' })).toBeNull();
  });

  it('game-over banners: a tie at the top, the house taking everything', async () => {
    const tie = table(undefined, 'p1');
    await advance(100);
    tie.edit((s) => {
      s.phase = 'over';
      s.chips = [800, 800];
    });
    await bannerShows(/^Game over\. A tie at the top/);
    tie.unmount();
    const broke = table(undefined, 'p2');
    await advance(100);
    broke.edit((s) => {
      s.phase = 'over';
      s.chips = [0, 0];
    });
    await bannerShows(/^Game over\. The house wins/);
    await advance(3000);
    expect(screen.queryByText('🏆')).toBeNull();
  });

  it('players out of chips sit out, and a player who left is marked', async () => {
    const g = table(undefined, 'p1', (s) => {
      s.chips[0] = 5;
      s.bets[0] = 0;
    });
    await advance(100);
    expect(prompt()).toBe('You’re out of chips — watching this hand');
    expect(screen.getByText('out of chips')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add 10' })).toBeNull();
    g.left('p2');
    expect(screen.getByText('left')).toBeInTheDocument();
  });

  it('on a phone the table turns portrait; the header gives the shoe and the soft-17 rule', async () => {
    const w = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
    const s = G.setup({ players: P, options: { hands: 5, decks: 4, soft17: 'hit' }, random: () => 0.3 });
    mount(s);
    await advance(100);
    expect(screen.getByText(/4 decks · dealer hits soft 17/)).toBeInTheDocument();
    expect(screen.getByText('DEALER HITS SOFT 17')).toBeInTheDocument();
    expect(document.querySelector('.lg-print')!.getAttribute('viewBox')).toBe(`0 0 ${bjLayout(2, true).w} ${bjLayout(2, true).h}`);
    w.mockRestore();
  });
});
