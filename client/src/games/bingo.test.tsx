import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);

import { bingo as B, calledCells, clock, findWin, LOCK_MS, type BingoAction, type BingoState } from '../../../shared/games/bingo.ts';
import { isError } from '../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../test/fakeNet.ts';
import { renderWithTheme } from '../test/render.tsx';
import { Bingo } from './Bingo.tsx';

const NAMES: Record<string, string> = { p1: 'Alice', p2: 'Bob', p3: 'Cara', p4: 'Dan' };
const nameOf = (id: string) => NAMES[id] ?? '?';

function lcg(seed: number) {
  let x = seed >>> 0;
  return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

let T = Date.now();
const realNow = clock.now;
clock.now = () => T;
afterAll(() => {
  clock.now = realNow;
});
beforeEach(() => {
  T = Date.now();
});

function fresh(options: Record<string, string | number> = {}, players = ['p1', 'p2']): BingoState {
  return B.setup({ players, options, random: lcg(4) });
}
function act_(s: BingoState, who: string, a: BingoAction) {
  const r = B.action(s, who, a, lcg(9), { hostId: 'p1' });
  if (isError(r)) throw new Error(r.error);
  return r.state;
}
function tick(s: BingoState) {
  const at = B.nextTick!(s);
  if (at == null) throw new Error('no timer');
  T = Math.max(T, at);
  const r = B.tick!(s, T, lcg(5));
  if (isError(r)) throw new Error(r.error);
  return r.state;
}
/** Call balls (auto) until `who` has a winning line on card 0. */
function untilWin(s: BingoState, who = 'p1') {
  while (!findWin(calledCells(s.cards[who][0], s.called), s.pattern)) tick(s);
  return s;
}

function mount(s: BingoState, me = 'p1', roomPlayers = 3) {
  const ps = Array.from({ length: roomPlayers }, (_, i) => makePlayer(i + 1));
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: BingoState) => {
    const view = structuredClone(B.view(st, me));
    const room = makeRoom({
      you: me,
      hostId: 'p1',
      players: ps,
      status: st.phase === 'over' ? 'ended' : 'playing',
      selectedGame: 'bingo',
      game: { id: 'bingo', seats: st.players, view, result: B.result(st) },
    });
    return <Bingo view={view} room={room} seats={st.players} me={me} send={send} nameOf={nameOf} />;
  };
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: BingoState) => utils.rerender(ui(st)), ...utils };
}

describe('Bingo: before the first ball', () => {
  it('shows your card with a free centre; no claims yet', () => {
    const s = fresh();
    mount(s);
    expect(screen.getByText(/^First ball in \ds — check your card!$/)).toBeInTheDocument();
    expect(screen.getByLabelText('No ball yet')).toBeInTheDocument();
    expect(screen.getByText('Any line')).toBeInTheDocument();
    expect(screen.getByText('Ball 0 of 75')).toBeInTheDocument();
    const card = screen.getByRole('region', { name: 'Your card' });
    expect(within(card).getByRole('button', { name: 'Free space' })).toBeDisabled();
    expect(within(card).getAllByRole('button')).toHaveLength(25);
    expect(screen.getByRole('button', { name: 'BINGO!' })).toBeDisabled();
    expect(screen.queryByRole('region', { name: 'Claims' })).toBeNull();
  });

  it('several cards are numbered; other patterns are labelled', () => {
    mount(fresh({ cards: 3, pattern: 'corners' }));
    expect(screen.getByText(/check your cards!$/)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Card 3' })).toBeInTheDocument();
    expect(screen.getByText('Four corners')).toBeInTheDocument();
  });

  it('auto-daub fills the card itself', () => {
    const s = fresh({ autoDaub: 'on', pattern: 'full' });
    tick(s);
    mount(s);
    expect(screen.getByText('Full house')).toBeInTheDocument();
    expect(screen.getByText('Ball 1 of 75 · auto-daub on')).toBeInTheDocument();
    const cells = within(screen.getByRole('region', { name: 'Your card' })).getAllByRole('button');
    for (const c of cells) expect(c).toBeDisabled();
  });
});

describe('Bingo: calling and daubing', () => {
  it('balls drop automatically; you daub called numbers', () => {
    const s = fresh();
    tick(s);
    for (let i = 0; i < 6; i++) tick(s);
    const { send, update } = mount(s);
    expect(screen.getByText(/^Next ball in \d+s$/)).toBeInTheDocument();
    const last = s.called.at(-1)!;
    const tube = document.querySelector('.bg-tube')!;
    expect(tube.querySelector('.bg-ball.fresh')).toHaveAttribute('aria-label', expect.stringContaining(` ${last}`));
    expect(within(screen.getByLabelText('Previous balls')).getAllByLabelText(/^[BINGO] \d+$/)).toHaveLength(4);
    const board = screen.getByRole('region', { name: 'Called numbers' });
    expect(within(board).getAllByLabelText(/ called$/)).toHaveLength(7);
    expect(within(board).getByLabelText(`${last} called`)).toHaveClass('last');

    // Daub a called number on your card (or any one, if none is called), and an uncalled one.
    const card = s.cards.p1[0];
    const calledCell = card.findIndex((n, i) => i !== 12 && s.called.includes(n));
    const uncalledCell = card.findIndex((n, i) => i !== 12 && !s.called.includes(n));
    const cardEl = screen.getByRole('region', { name: 'Your card' });
    fireEvent.click(within(cardEl).getAllByRole('button')[uncalledCell]);
    expect(send).toHaveBeenLastCalledWith({ type: 'daub', card: 0, cell: uncalledCell });
    if (calledCell >= 0) {
      fireEvent.click(within(cardEl).getAllByRole('button')[calledCell]);
      expect(send).toHaveBeenLastCalledWith({ type: 'daub', card: 0, cell: calledCell });
      act_(s, 'p1', { type: 'daub', card: 0, cell: calledCell });
      update(s);
      const daubed = within(cardEl).getAllByRole('button')[calledCell];
      expect(daubed).toHaveAttribute('aria-pressed', 'true');
      expect(daubed.getAttribute('aria-label')).toMatch(/, daubed$/);
      // Tapping it again un-daubs.
      fireEvent.click(daubed);
      expect(send).toHaveBeenLastCalledWith({ type: 'daub', card: 0, cell: calledCell });
    }
  });

  it('the host calls the balls by hand; others wait', () => {
    const s = fresh({ caller: 'host' });
    tick(s);
    const { send } = mount(s, 'p1');
    expect(screen.getByText('You’re the caller')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '🎱 Call next ball' }));
    expect(send).toHaveBeenCalledWith({ type: 'call' });
    mount(s, 'p2');
    expect(screen.getByText('Waiting for the host to call')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: '🎱 Call next ball' })).toHaveLength(1);
  });

  it('after the last ball there is a short window to claim', () => {
    const s = fresh({ caller: 'host' });
    tick(s);
    s.bag = s.bag.slice(0, 1);
    act_(s, 'p1', { type: 'call' });
    expect(s.bag).toHaveLength(0);
    mount(s, 'p1');
    expect(screen.getByText(/^Last ball! \d+s to claim$/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '🎱 Call next ball' })).toBeNull();
  });
});

describe('Bingo: claims', () => {
  it('a false bingo locks you out for a while', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    try {
      T = Date.now();
      const s = fresh();
      tick(s);
      const { send, update } = mount(s, 'p1');
      fireEvent.click(screen.getByRole('button', { name: 'BINGO!' }));
      expect(send).toHaveBeenCalledWith({ type: 'bingo' });
      T = Date.now();
      act_(s, 'p1', { type: 'bingo' });
      update(s);
      expect(screen.getByRole('button', { name: `Locked out · ${LOCK_MS / 1000}s` })).toBeDisabled();
      expect(screen.getByText('That wasn’t a bingo! Check your daubs.')).toBeInTheDocument();
      expect(screen.getByRole('region', { name: 'Claims' })).toHaveTextContent('Alice called a false bingo (ball 1)');
      await act(async () => {
        vi.advanceTimersByTime(LOCK_MS + 500);
      });
      expect(screen.getByRole('button', { name: 'BINGO!' })).toBeEnabled();
      expect(screen.queryByText(/wasn’t a bingo/)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a good bingo opens a grace window, then the winners show with their cards', () => {
    const s = untilWin(fresh({ autoDaub: 'on' }));
    act_(s, 'p1', { type: 'bingo' });
    expect(s.phase).toBe('grace');
    const { update, container } = mount(s, 'p1');
    expect(screen.getByText(/^Bingo! Anyone else\? \d+s$/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '🎉 You have bingo!' })).toBeDisabled();
    expect(container.querySelectorAll('.bg-cell.win')).toHaveLength(5);
    expect(screen.getByRole('region', { name: 'Claims' })).toHaveTextContent(`Alice called BINGO — confirmed! (ball ${s.called.length})`);
    tick(s);
    expect(s.phase).toBe('over');
    update(s);
    expect(screen.getByText('Game over')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: `Bingo on ball ${s.called.length}!` })).toBeInTheDocument();
    expect(container.querySelector('.bg-win')).toHaveTextContent('Alice (you)');
    expect(container.querySelectorAll('.bg-mini span.on')).toHaveLength(5);
    expect(container.querySelector('.bg-mini')).toHaveTextContent('★');
    expect(screen.queryByRole('button', { name: /BINGO|bingo!/ })).toBeNull();
    // Cards can't be daubed once it's over.
    expect(within(screen.getByRole('region', { name: 'Your card' })).getAllByRole('button')[0]).toBeDisabled();
  });

  it('several winners on the same ball', () => {
    const s = fresh({ autoDaub: 'on', pattern: 'full' });
    // Everyone gets the same lucky draw: call every ball.
    while (s.bag.length) tick(s);
    act_(s, 'p1', { type: 'bingo' });
    act_(s, 'p2', { type: 'bingo' });
    tick(s);
    const { container } = mount(s, 'p3');
    expect(screen.getByRole('heading', { name: '2 winners on ball 75!' })).toBeInTheDocument();
    expect(container.querySelectorAll('.bg-win')).toHaveLength(2);
    expect(screen.getByText('You’re watching. Join the next game for a card.')).toBeInTheDocument();
  });

  it('nobody claims: no bingo this time', () => {
    const s = fresh();
    while (s.phase !== 'over') tick(s);
    mount(s, 'p2');
    expect(screen.getAllByText('No bingo this time')).toHaveLength(2);
    expect(screen.getByText(/All the balls are out/)).toBeInTheDocument();
  });

  it('the claims feed keeps the six latest, with fallback colours for absent players', () => {
    const s = fresh({}, ['p1', 'p2', 'p4']);
    tick(s);
    s.feed = Array.from({ length: 8 }, (_, i) => ({ kind: 'false' as const, player: i % 2 ? 'p4' : 'p2', ball: i + 1 }));
    mount(s, 'p1', 2);
    const feed = screen.getByRole('region', { name: 'Claims' });
    expect(feed.querySelectorAll('.bg-feed-item')).toHaveLength(6);
    expect(feed.firstElementChild).toHaveTextContent('Dan called a false bingo (ball 8)');
    expect(within(feed).getAllByText('Dan')[0].getAttribute('style')).toContain('var(--muted)');
  });
});
