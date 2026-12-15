import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { MotionGlobalConfig } from 'motion/react';

vi.mock('../../../net.ts', async () => (await import('../../../test/fakeNet.ts')).fakeNetModule);

import { clock, poker as G, type PokerState } from '../../../../../shared/games/poker.ts';
import { isError } from '../../../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../../../test/fakeNet.ts';
import { renderWithTheme } from '../../../test/render.tsx';
import PokerGame, { handEntries } from './PokerGame.tsx';
import { holeAt, pkLayout } from './layout.ts';

MotionGlobalConfig.skipAnimations = true;

const P = ['p1', 'p2', 'p3'];
const NAMES: Record<string, string> = { p1: 'Alice', p2: 'Bob', p3: 'Cara' };
const nameOf = (id: string) => NAMES[id] ?? '?';
let now = Date.now();
clock.now = () => now;

const newGame = (players = P) => G.setup({ players, options: {}, random: () => 0.3 });
function act_(s: PokerState, seat: number, a: object) {
  const r = G.action(s, s.seats[seat].id, a as never, () => 0.3, { hostId: 'p1' } as never);
  if (isError(r)) throw new Error(r.error);
  return r.state;
}

function mount(s: PokerState, me = 'p1', players = P) {
  const ps = players.map((_, i) => makePlayer(i + 1));
  const room = (st: PokerState) => makeRoom({ you: me, players: ps, status: 'playing', selectedGame: 'poker', game: { id: 'poker', seats: players, view: G.view(st, me), result: null } });
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: PokerState) => <PokerGame view={G.view(st, me)} room={room(st)} seats={players} me={me} send={send} nameOf={nameOf} />;
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: PokerState) => utils.rerender(ui(st)), ...utils };
}

describe('poker layout', () => {
  it('puts you at the bottom and spreads 2–8 seats round the rail without touching', () => {
    for (const portrait of [false, true]) {
      for (let n = 2; n <= 8; n++) {
        for (let me = 0; me < n; me++) {
          const L = pkLayout(n, me, portrait);
          const ys = L.seats.map((s) => s.plate.y);
          expect(L.seats[me].plate.y, `${n}/${me}`).toBe(Math.max(...ys));
          for (let a = 0; a < n; a++) {
            const p = L.seats[a].plate;
            expect(p.x).toBeGreaterThanOrEqual(70);
            expect(p.x).toBeLessThanOrEqual(L.w - 70);
            for (let b = a + 1; b < n; b++) {
              const q = L.seats[b].plate;
              expect(Math.hypot(p.x - q.x, p.y - q.y), `plates ${a},${b} of ${n} (${portrait ? 'phone' : 'wide'})`).toBeGreaterThan(portrait ? 100 : 120);
            }
          }
          // Others' hole cards stay on the table.
          for (let a = 0; a < n; a++) if (a !== me) expect(holeAt(L, a, 0).x).toBeGreaterThan(L.table.left);
        }
      }
    }
  });
});

describe('handEntries', () => {
  it('starts at the current hand’s blinds (with its blinds-up note)', () => {
    const log = [
      { seq: 1, kind: 'blind', by: 0, amount: 10, big: false },
      { seq: 2, kind: 'blind', by: 1, amount: 20, big: true },
      { seq: 3, kind: 'fold', by: 0 },
      { seq: 4, kind: 'blinds', sb: 20, bb: 40 },
      { seq: 5, kind: 'blind', by: 1, amount: 20, big: false },
      { seq: 6, kind: 'blind', by: 0, amount: 40, big: true },
    ] as never;
    const r = handEntries(log);
    expect(r.whole).toBe(true);
    expect(r.entries.map((e) => e.seq)).toEqual([4, 5, 6]);
  });
});

describe('PokerGame', () => {
  it('on your turn (joined mid-hand) check/call, raise presets and the slider work', async () => {
    const s = newGame();
    const me = s.seats[s.turn].id;
    const { send } = mount(s, me);
    await act(async () => {});
    const call = screen.getByRole('button', { name: /^Call 20$/ });
    expect(call).toBeEnabled();
    fireEvent.click(call);
    expect(send).toHaveBeenCalledWith({ type: 'call' });
    fireEvent.click(screen.getByRole('button', { name: 'Pot' }));
    const raise = screen.getByRole('button', { name: /^Raise to / });
    fireEvent.click(raise);
    expect(send).toHaveBeenLastCalledWith({ type: 'raise', to: 70 });
    fireEvent.change(screen.getByLabelText('Raise amount'), { target: { value: '200' } });
    fireEvent.click(screen.getByRole('button', { name: 'Raise to 200' }));
    expect(send).toHaveBeenLastCalledWith({ type: 'raise', to: 200 });
  });

  it('holds your moves until a fresh action has played out', async () => {
    let s = newGame();
    const first = s.turn;
    const next = (first + 1) % 3;
    const me = s.seats[next].id;
    const { update } = mount(s, me);
    await act(async () => {});
    s = act_(s, first, { type: 'call' });
    update(s);
    expect(screen.getByRole('button', { name: 'Fold' })).toBeDisabled();
    expect(screen.getByText('Dealing…')).toBeInTheDocument();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 2200));
    });
    expect(screen.getByRole('button', { name: 'Fold' })).toBeEnabled();
  });

  it('an all-in runout shows the other hands face up', async () => {
    let s = newGame(['p1', 'p2']);
    s = act_(s, s.turn, { type: 'allin' });
    s = act_(s, s.turn, { type: 'call' });
    expect(s.runout).toBe(true);
    const other = s.seats.find((p) => p.id !== 'p1')!;
    mount(s, 'p1', ['p1', 'p2']);
    await act(async () => {});
    expect(screen.getByText('All in — running out the board')).toBeInTheDocument();
    for (const c of other.hole) expect(screen.getAllByRole('img', { name: new RegExp(`^${c[0] === 'T' ? '10' : ''}`) }).length).toBeGreaterThan(0);
    expect(screen.queryAllByRole('img', { name: 'face-down card' })).toHaveLength(0);
  });

  it('spectators see only card backs and no controls', async () => {
    const s = newGame();
    mount(s, 'zz');
    await act(async () => {});
    expect(screen.queryByRole('button', { name: 'Fold' })).toBeNull();
    expect(screen.getAllByRole('img', { name: 'face-down card' })).toHaveLength(6);
  });
});

// ---------- the replayed hand, on a fake clock ----------

type Step = { type: string; to?: number };

/** A game driven action by action (each a fresh state, as from the server), rendered for `me`. */
function table(players = P, me = 'p1', tweak?: (s: PokerState) => void, options: Record<string, number> = {}) {
  let s = G.setup({ players, options, random: () => 0.3 });
  tweak?.(s);
  const m = mount(s, me, players);
  const apply = (next: PokerState) => {
    s = next;
    m.update(s);
  };
  return {
    ...m,
    get s() {
      return s;
    },
    /** The player whose turn it is does `a`. */
    step(a: Step) {
      apply(act_(structuredClone(s), s.turn, a));
    },
    as(seat: number, a: Step) {
      apply(act_(structuredClone(s), seat, a));
    },
    /** The server's timer (runout streets, next hand). */
    tick() {
      const c = structuredClone(s);
      const r = G.tick!(c, c.deadline!, () => 0.3);
      if (isError(r)) throw new Error(r.error);
      apply(r.state);
    },
  };
}
const advance = (ms: number) =>
  act(async () => {
    vi.advanceTimersByTime(ms);
  });
/** Plays the clock on until a banner matching `re` is up. */
async function until(ok: () => boolean, what: string) {
  for (let t = 0; t < 8000 && !ok(); t += 50) await advance(50);
  expect(ok(), what).toBe(true);
}
const bannerShows = (re: RegExp) => until(() => [...document.querySelectorAll('.lg-banner')].some((b) => re.test(b.getAttribute('aria-label') ?? '')), String(re));
const prompt = () => document.querySelector('.lg-mine .lg-prompt')!.textContent;
const pills = () => [...document.querySelectorAll('.lg-pill')].map((e) => e.textContent);

describe('PokerGame replay', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('plays a checked-down hand out street by street, then the showdown and the next hand', async () => {
    const g = table(P, 'p1', (s) => (s.hand = 10));
    await advance(0);
    expect(screen.getByText(/double in 1 hand$/)).toBeInTheDocument();
    // Pre-flop: everyone calls / checks.
    g.step({ type: 'call' });
    await advance(200);
    expect(screen.getByText('Call 20')).toBeInTheDocument();
    await advance(3000);
    g.step({ type: 'call' });
    g.step({ type: 'check' });
    await advance(200);
    expect(screen.getByText('Check')).toBeInTheDocument();
    await advance(3000);
    expect(g.s.street).toBe('flop');
    expect(document.querySelectorAll('.lg-table ~ *').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('img').filter((x) => x.getAttribute('aria-label') !== 'face-down card').length).toBeGreaterThanOrEqual(5); // 2 mine + 3 board
    // Flop: a bet and two calls.
    g.step({ type: 'raise', to: 40 });
    await advance(200);
    expect(screen.getByText('Bet 40')).toBeInTheDocument();
    g.step({ type: 'call' });
    g.step({ type: 'call' });
    await advance(4000);
    // Turn and river checked down.
    for (let k = 0; k < 6; k++) g.step({ type: 'check' });
    expect(g.s.street).toBe('handEnd');
    await advance(400);
    expect(prompt()).toBe('Showdown…');
    await advance(12000);
    const r = g.s.result!;
    expect(r.uncontested).toBe(false);
    expect(pills()).toEqual(expect.arrayContaining(r.shown.map((x) => x.name)));
    const mineWon = r.won[0];
    expect(prompt()).toBe(mineWon > 120 ? `You won ${mineWon}` : mineWon > 0 ? 'You got your chips back' : 'Hand over');
    expect(screen.getByText(/^\d+s$/)).toBeInTheDocument(); // next hand countdown
    fireEvent.click(screen.getByRole('button', { name: 'Next hand' }));
    expect(g.send).toHaveBeenLastCalledWith({ type: 'ready' });
    g.as(0, { type: 'ready' });
    expect(screen.getByRole('button', { name: 'Waiting for others…' })).toBeDisabled();
    // The next hand is the 11th: the blinds go up.
    g.as(1, { type: 'ready' });
    g.as(2, { type: 'ready' });
    expect(g.s.hand).toBe(11);
    await advance(300);
    expect(screen.getByRole('button', { name: /^Blinds up\. 20 \/ 40/ })).toBeInTheDocument();
    expect(screen.getByText(/double in 10 hands/)).toBeInTheDocument();
  });

  it('a hand everyone folds goes to the last player in without a showdown', async () => {
    // 3-handed first hand: p3 has the button and acts first, p1 posts the small blind, p2 the big blind.
    const g = table(P, 'p3');
    await advance(0);
    expect(prompt()).toBe('Your turn — 20 to call');
    g.step({ type: 'fold' });
    await advance(200);
    expect(screen.getByText('Fold')).toBeInTheDocument();
    await advance(2000);
    expect(prompt()).toBe('You folded · Alice to act');
    g.step({ type: 'fold' });
    expect(g.s.result!.uncontested).toBe(true);
    await advance(6000);
    expect(prompt()).toBe('Hand over');
    expect(pills()).toEqual([]);
    g.unmount();
    // The big blind collects; a spectator just sees the hand end.
    mount(g.s, 'p2');
    await advance(100);
    expect(prompt()).toBe('You won 30');
    expect(screen.getByRole('button', { name: 'Next hand' })).toBeEnabled();
  });

  it('spectators see the hand end without a next-hand button', async () => {
    const g = table(P, 'zz');
    g.step({ type: 'fold' });
    g.step({ type: 'fold' });
    await advance(6000);
    expect(prompt()).toBe('Hand over');
    expect(screen.queryByRole('button', { name: 'Next hand' })).toBeNull();
    expect(prompt()).not.toMatch(/You/);
  });

  it('your own fold, check, call-all-in and all-in buttons send their actions', async () => {
    const g = table(['p1', 'p2'], 'p2');
    await advance(0);
    // Heads-up: p2 has the button, posts the small blind and acts first.
    expect(g.s.seats[g.s.turn].id).toBe('p2');
    fireEvent.click(screen.getByRole('button', { name: 'Fold' }));
    expect(g.send).toHaveBeenLastCalledWith({ type: 'fold' });
    fireEvent.click(screen.getByRole('button', { name: /^All in \(/ }));
    expect(g.send).toHaveBeenLastCalledWith({ type: 'allin' });
    g.step({ type: 'call' });
    g.step({ type: 'check' });
    await advance(3000);
    // Post-flop the big blind acts first; then it's on to you with nothing to call.
    g.step({ type: 'check' });
    await advance(3000);
    expect(prompt()).toBe('Your turn — check or bet');
    expect(screen.getByRole('button', { name: /^Bet / })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    expect(g.send).toHaveBeenLastCalledWith({ type: 'check' });
    // The other player shoves: calling would put you all in.
    g.step({ type: 'check' });
    g.step({ type: 'allin' });
    await advance(3000);
    expect(screen.getByRole('button', { name: /^Call all in \(980\)$/ })).toBeInTheDocument();
    expect(screen.queryByLabelText('Raise amount')).toBeNull();
  });

  it('an all-in for side pots runs the board out with the hands up, splits the pots and knocks players out', async () => {
    const g = table(P, 'p1', (s) => {
      s.seats[0].chips = 90;
      s.seats[1].chips = 290;
    });
    await advance(0);
    // p3 (button) calls, p1 (small blind) shoves 100, p2 (big blind) shoves 310, p3 calls.
    g.step({ type: 'call' });
    await advance(2500);
    g.step({ type: 'allin' });
    await advance(700);
    expect(screen.getByRole('button', { name: /^All in!\. You push 100/ })).toBeInTheDocument();
    await advance(2500);
    expect(prompt()).toBe('You’re all in');
    g.step({ type: 'allin' });
    await advance(2500);
    g.step({ type: 'call' });
    expect(g.s.runout).toBe(true);
    await bannerShows(/^Cards up\. No more betting/);
    await advance(3000);
    while (g.s.runout) {
      g.tick();
      if (g.s.street === 'river' && g.s.runout) {
        await bannerShows(/^River\. Last card/);
      }
      await advance(4000);
    }
    expect(g.s.street).not.toBe('preflop');
    const r = g.s.result!;
    expect(r.pots.length).toBe(2);
    await until(() => pills().includes('Main pot') && pills().includes('Side pot 1'), 'pot names');
    await bannerShows(/^Bob wins 300\. Flush, ace high/);
    await bannerShows(/^You are out\. Finished 3rd/);
    await advance(20000);
    expect(pills()).not.toContain('Main pot');
    // Bob's flush takes both pots; you (pair of fours, the short stack) are out in 3rd.
    expect(r.won).toEqual([0, 720, 0]);
    expect(prompt()).toBe('You’re out · 3rd');
  });

  it('heads-up all in: the loser is knocked out, the game ends and the final standings show', async () => {
    const g = table(['p1', 'p2']);
    await advance(0);
    g.step({ type: 'allin' });
    g.step({ type: 'call' });
    while (g.s.runout) {
      await advance(3000);
      g.tick();
    }
    expect(g.s.street).toBe('over');
    const winner = g.s.seats.findIndex((p) => p.place === 1);
    // Tap a banner to skip the rest of the show: the standings are up at once.
    await bannerShows(/wins|Split pot/);
    expect(screen.queryByText('Final standings')).toBeNull();
    fireEvent.click(document.querySelector('.lg-banner')!);
    await advance(400);
    expect(screen.getByText('Final standings')).toBeInTheDocument();
    await advance(20000);
    expect(prompt()).toBe(winner === 0 ? 'You won every chip!' : 'Game over');
    expect(screen.getByText('Final standings')).toBeInTheDocument();
    expect(screen.getByText('🏆')).toBeInTheDocument();
    expect(screen.getByText('2nd')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next hand' })).toBeNull();
  });

  it('on a phone the table is laid out portrait', async () => {
    const w = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
    mount(newGame());
    await advance(100);
    const L = pkLayout(3, 0, true);
    expect(document.querySelector('.lg-print')!.getAttribute('viewBox')).toBe(`0 0 ${L.w} ${L.h}`);
    w.mockRestore();
  });
});

