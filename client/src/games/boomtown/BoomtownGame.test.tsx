/**
 * BoomtownGame: fx playback, prompts, panels and the phone layout. Fx resolve at once (fxConfig.instant), so a
 * batch plays back in a few microtasks; the sounds each step makes are spied on.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';

vi.mock('../../net.ts', async () => (await import('../../test/fakeNet.ts')).fakeNetModule);
vi.mock('../../components/Confirm.tsx', () => ({ confirmAction: vi.fn() }));
vi.mock('./sfx.ts', () => {
  const names = ['dice', 'step', 'coin', 'ching', 'pop', 'gavel', 'siren', 'paper', 'fanfare', 'sad', 'bars', 'unlock', 'thud', 'tick'];
  return { bsfx: Object.fromEntries(names.map((n) => [n, vi.fn()])), setTownAmbience: vi.fn() };
});

import { boomtown as G, clock, CARDS, type BState, type BView, type Fx } from '../../../../shared/games/boomtown.ts';
import { confirmAction } from '../../components/Confirm.tsx';
import { makePlayer, makeRoom } from '../../test/fakeNet.ts';
import { renderWithTheme } from '../../test/render.tsx';
import BoomtownGame from './BoomtownGame.tsx';
import { fxConfig } from './fx.ts';
import { bsfx, setTownAmbience } from './sfx.ts';

fxConfig.instant = true;
const NOW = 1_000_000;
clock.now = () => NOW;

beforeAll(() => {
  const D = HTMLDialogElement.prototype as { showModal?: () => void };
  if (!D.showModal)
    D.showModal = function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
});
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const P = ['p1', 'p2', 'p3'];
const NAME: Record<string, string> = { p1: 'Alice', p2: 'Bob', p3: 'Cara' };

function state(options: Record<string, string | number> = {}, players = P): BState {
  return G.setup({ players, options: { cash: 1500, limit: 'none', auctions: 'on', buildings: 'unlimited', ...options }, random: () => 0.3 });
}
const V = (s: BState, me = 'p1') => G.view(s, me);
/** The next view after `prev`, carrying a batch of fx to play. */
function next(prev: BView, fx: Fx[], patch: (v: BView) => void = () => {}): BView {
  const v: BView = JSON.parse(JSON.stringify(prev));
  patch(v);
  v.fx = fx;
  v.fxSeq = prev.fxSeq + 1;
  return v;
}

function mount(view: BView, me = 'p1') {
  const ps = P.map((_, i) => makePlayer(i + 1));
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (v: BView) => (
    <BoomtownGame
      view={v}
      room={makeRoom({ you: me, players: ps, status: 'playing', selectedGame: 'boomtown', game: { id: 'boomtown', seats: P, view: v, result: null } })}
      seats={P}
      me={me}
      send={send}
      nameOf={(id) => id}
    />
  );
  const utils = renderWithTheme(ui(view));
  return { send, update: (v: BView) => utils.rerender(ui(v)), ...utils };
}
const settle = () =>
  act(async () => {
    for (let k = 0; k < 30; k++) await new Promise((r) => setTimeout(r, 0));
  });
const sounds = () => Object.entries(bsfx).flatMap(([k, f]) => (vi.mocked(f).mock.calls.length ? [k] : []));

// ---------- playback ----------

describe('fx playback', () => {
  it('a turn: dice (doubles sting), a walk and a flight, rent, payday and tax, then a purchase', async () => {
    const s = state();
    s.props[1] = { owner: 'p3', level: 0, mortgaged: false };
    const v0 = V(s);
    const { update, container } = mount(v0);
    const v1 = next(
      v0,
      [
        { t: 'roll', p: 'p1', dice: [3, 3] },
        { t: 'move', p: 'p1', from: 0, to: 6, by: 6 },
        { t: 'roll', p: 'p2', dice: [2, 2] },
        { t: 'move', p: 'p2', from: 0, to: 30, by: 30 },
        { t: 'move', p: 'p2', from: 30, to: 28, by: -2 },
        { t: 'pay', from: 'p1', to: 'p3', amount: 250, why: 'rent' },
        { t: 'pay', from: null, to: 'p1', amount: 200, why: 'payday' },
        { t: 'pay', from: 'p2', to: null, amount: 100, why: 'tax' },
        { t: 'buy', p: 'p1', space: 6, price: 100 },
        { t: 'auction', space: 8 },
        { t: 'buy', p: 'p2', space: 8, price: 40, auction: true },
        { t: 'auction', space: 9 },
        { t: 'unsold', space: 9 },
      ],
      (v) => {
        v.players[0].pos = 6;
        v.players[0].cash = 1500 - 250 + 200 - 100;
        v.players[1].pos = 28;
        v.props[6] = { owner: 'p1', level: 0, mortgaged: false };
        v.props[8] = { owner: 'p2', level: 0, mortgaged: false };
        v.dice = [2, 2];
        v.phase = 'buy';
      },
    );
    update(v1);
    expect(container.querySelector('.bt')!.getAttribute('data-playing')).toBe('true');
    await settle();
    expect(container.querySelector('.bt')!.getAttribute('data-playing')).toBeNull();
    expect(bsfx.dice).toHaveBeenCalledTimes(2);
    // DOUBLES sting only when the doubles are followed by a move of the same turn: the pop is the sting's sound.
    expect(sounds()).toEqual(expect.arrayContaining(['dice', 'pop', 'ching', 'gavel']));
    expect(vi.mocked(bsfx.ching).mock.calls.length).toBe(3);
    expect(screen.getByRole('img', { name: 'Dice: 2 and 2' })).toBeTruthy();
    expect(container.querySelector('[data-i="6"]')!.getAttribute('aria-label')).toContain('owned by Alice');
    expect(container.querySelector('[data-i="8"]')!.getAttribute('aria-label')).toContain('owned by Bob');
    expect(screen.getByRole('heading', { name: /Buy Net Menders’ Wharf\?/ })).toBeTruthy();
  });

  it('cards, the Lock-up, debts and an fx that fails are all played through', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const s = state();
    const v0 = V(s);
    const { update } = mount(v0);
    update(
      next(
        v0,
        [
          { t: 'card', p: 'p1', deck: 'news', id: CARDS[0].id },
          { t: 'card', p: 'p2', deck: 'hall', id: 'no-such-card' },
          { t: 'jail', p: 'p1', from: 30 },
          { t: 'jail', p: 'p2', from: 30 },
          { t: 'roll', p: 'p2', dice: [4, 4] },
          { t: 'move', p: 'p2', from: 10, to: 18, by: 8 },
          { t: 'unjail', p: 'p2' },
          { t: 'debt', p: 'p3', to: 'p1', amount: 500 },
          { t: 'pay', from: 'ghost', to: null, amount: 5, why: 'fine' },
        ],
        (v) => {
          v.players[0].pos = 10;
          v.players[0].jailed = true;
          v.debts = [{ from: 'p3', to: 'p1', amount: 500, reason: 'rent' }];
        },
      ),
    );
    await settle();
    expect(sounds()).toEqual(expect.arrayContaining(['paper', 'siren', 'bars', 'unlock', 'thud', 'dice']));
    expect(bsfx.paper).toHaveBeenCalledTimes(2);
    expect(bsfx.siren).toHaveBeenCalledTimes(2);
    expect(bsfx.pop, 'doubles while jailed: no DOUBLES sting').not.toHaveBeenCalled();
    expect(err).toHaveBeenCalledWith('[boomtown] fx', expect.any(TypeError));
    expect(screen.getByText(/Waiting for/)).toBeTruthy();
    expect(screen.getAllByText('Cara').length).toBeGreaterThan(0);
  });

  it('building, selling, mortgages, districts and trades', async () => {
    const s = state();
    s.props[1] = { owner: 'p1', level: 0, mortgaged: false };
    s.props[3] = { owner: 'p1', level: 0, mortgaged: false };
    s.props[6] = { owner: 'p2', level: 0, mortgaged: false };
    const v0 = V(s);
    const { update, container } = mount(v0);
    update(
      next(
        v0,
        [
          { t: 'district', p: 'p1', d: 'old' },
          { t: 'district', p: 'p2', d: 'harbour' },
          { t: 'build', p: 'p1', space: 1, level: 1, cost: 50 },
          { t: 'build', p: 'p1', space: 1, level: 5, cost: 50 },
          { t: 'build', p: 'p1', space: 39, level: 1, cost: 200 },
          { t: 'sell', p: 'p1', space: 1, level: 4, back: 25 },
          { t: 'sell', p: 'p1', space: 39, level: 0, back: 100 },
          { t: 'mortgage', p: 'p1', space: 3, on: true, amount: 30 },
          { t: 'mortgage', p: 'p1', space: 3, on: false, amount: 33 },
          { t: 'mortgage', p: 'p1', space: 39, on: true, amount: 1 },
          { t: 'trade', id: 1, a: 'p1', b: 'p2', give: { spaces: [3, 39], cash: 10, cards: 1 }, get: { spaces: [6], cash: 20, cards: 0 } },
          { t: 'trade', id: 2, a: 'p2', b: 'p3', give: { spaces: [], cash: 0, cards: 0 }, get: { spaces: [], cash: 0, cards: 0 } },
        ],
        (v) => {
          v.props[1].level = 4;
          v.props[3].owner = 'p2';
          v.props[6].owner = 'p1';
        },
      ),
    );
    await settle();
    // The TOWER sting plays the default fanfare.
    expect(bsfx.fanfare).toHaveBeenCalled();
    expect(bsfx.pop).toHaveBeenCalledTimes(5);
    expect(bsfx.paper).toHaveBeenCalledTimes(2);
    expect(container.querySelector('[data-i="1"]')!.getAttribute('aria-label')).toBe('Mudlark Lane, owned by Alice, 4 houses');
    expect(container.querySelector('[data-i="3"]')!.getAttribute('aria-label')).toContain('owned by Bob');
  });

  it('bankruptcies and the end of the game bring up the standings', async () => {
    const s = state();
    s.props[1] = { owner: 'p3', level: 0, mortgaged: false };
    s.props[5] = { owner: 'p2', level: 0, mortgaged: false };
    const v0 = V(s);
    const { update } = mount(v0);
    update(
      next(
        v0,
        [
          { t: 'bankrupt', p: 'p3', to: 'p1' },
          { t: 'bankrupt', p: 'p2', to: null },
          { t: 'bankrupt', p: 'p1', to: null },
          { t: 'over' },
        ],
        (v) => {
          v.players[1].bankrupt = true;
          v.players[2].bankrupt = true;
          v.props = { 1: { owner: 'p1', level: 0, mortgaged: false } };
          v.phase = 'over';
          v.ended = 'last';
        },
      ),
    );
    await settle();
    expect(bsfx.sad).toHaveBeenCalledTimes(3);
    expect(bsfx.fanfare).toHaveBeenCalled();
    const final = screen.getByRole('dialog', { name: 'Final standings' });
    expect(within(final).getByText('🏆 You win')).toBeTruthy();
    fireEvent.click(within(final).getByRole('button', { name: 'See the board' }));
    expect(screen.queryByRole('dialog', { name: 'Final standings' })).toBeNull();
    expect(screen.getAllByText('🏆 Game over').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: '🏆 Standings' }));
    expect(screen.getByRole('dialog', { name: 'Final standings' })).toBeTruthy();
    expect(setTownAmbience).toHaveBeenLastCalledWith(false);
  });

  it('far behind: jumps ahead to the last two batches', async () => {
    const s = state();
    const v0 = V(s);
    const { update, container } = mount(v0);
    let v = v0;
    for (let k = 1; k <= 5; k++) {
      v = next(v, [{ t: 'roll', p: 'p1', dice: [k, 1] }], (x) => {
        x.dice = [k, 1];
      });
      update(v);
    }
    await settle();
    // The batch already playing finishes; then it skips ahead and animates only the last two.
    expect(bsfx.dice).toHaveBeenCalledTimes(3);
    expect(screen.getByRole('img', { name: 'Dice: 5 and 1' })).toBeTruthy();
    expect(container.querySelector('.bt')!.getAttribute('data-playing')).toBeNull();
  });

  it('works without structuredClone, and stops cleanly when unmounted mid-playback', async () => {
    vi.stubGlobal('structuredClone', undefined);
    const s = state();
    const v0 = V(s);
    const { update, unmount } = mount(v0);
    update(next(v0, [{ t: 'roll', p: 'p1', dice: [1, 2] }]));
    await settle();
    expect(bsfx.dice).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
    const v1 = next(next(v0, []), [{ t: 'debt', p: 'p1', to: null, amount: 5 }]);
    update(v1);
    unmount();
    await settle();
    expect(bsfx.thud).toHaveBeenCalledTimes(1);
  });
});

// ---------- prompts and the turn bar ----------

describe('prompts', () => {
  it('in the Lock-up: roll for doubles, pay the fine or use a card', () => {
    const s = state();
    s.players[0].jailed = true;
    s.players[0].jailTurns = 1;
    s.players[0].freeCards = 1;
    const { send } = mount(V(s));
    expect(screen.getByText('You’re in the Lock-up (try 2 of 3)')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Roll for doubles/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Pay $50' }));
    fireEvent.click(screen.getByRole('button', { name: /Use escape card/ }));
    expect(send.mock.calls.map((c) => c[0])).toEqual([{ type: 'roll' }, { type: 'payJail' }, { type: 'useCard' }]);
  });

  it('doubles: roll again; done: end the turn; buy: see the details', () => {
    const s = state();
    s.doubles = 1;
    const a = mount(V(s));
    expect(screen.getByText('Doubles: roll again!')).toBeTruthy();
    a.unmount();
    s.phase = 'done';
    const b = mount(V(s));
    expect(screen.getByText(/build, trade, then end your turn/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'End turn' }));
    expect(b.send).toHaveBeenCalledWith({ type: 'end' });
    b.unmount();
    s.phase = 'buy';
    s.players[0].pos = 1;
    mount(V(s));
    fireEvent.click(screen.getByRole('button', { name: 'Mudlark Lane details' }));
    expect(screen.getByRole('dialog', { name: 'Mudlark Lane' })).toBeTruthy();
  });

  it('someone else’s turn says what they are doing', () => {
    const s = state();
    s.turn = 1;
    const cases: [BState['phase'], boolean, RegExp][] = [
      ['roll', false, /Bob is rolling…/],
      ['roll', true, /Bob is in the Lock-up…/],
      ['buy', false, /Bob is deciding whether to buy…/],
      ['done', false, /Bob is finishing their turn…/],
    ];
    for (const [phase, jailed, text] of cases) {
      s.phase = phase;
      s.players[1].jailed = jailed;
      const r = mount(V(s));
      expect(r.container.querySelector('.bt-prompt')!.textContent).toMatch(text);
      expect(r.container.querySelector('.bt-turnbar')!.textContent).toContain('Bob’s turn');
      r.unmount();
    }
  });

  it('an auction shows the bidding prompt', () => {
    const s = state();
    s.phase = 'auction';
    s.auction = { space: 1, bid: 0, bidder: null, passed: [], deadline: Date.now() + 10_000 };
    const { send, container } = mount(V(s));
    expect(container.querySelector('.bt-turnbar')!.textContent).toContain('auction in progress');
    fireEvent.click(screen.getByRole('button', { name: '$10' }));
    expect(send).toHaveBeenCalledWith({ type: 'bid', amount: 10 });
  });

  it('while you owe: the meter, lit spaces to raise cash, and bankruptcy behind a confirm', async () => {
    const s = state();
    s.props[1] = { owner: 'p1', level: 1, mortgaged: false };
    s.props[3] = { owner: 'p1', level: 1, mortgaged: false };
    s.props[5] = { owner: 'p1', level: 0, mortgaged: false };
    s.debts = [{ from: 'p1', to: null, amount: 3000, reason: 'tax' }];
    const { send, container } = mount(V(s));
    expect(screen.getByText(/You owe \$3,000 to the bank/)).toBeTruthy();
    expect(container.querySelector('.bt-turnbar')!.textContent).toContain('raise the money you owe');
    expect(screen.queryByRole('button', { name: 'Give up' })).toBeNull();
    const lit = [...container.querySelectorAll<HTMLElement>('.bt-sp.lit')].map((e) => e.getAttribute('aria-label'));
    expect(lit).toEqual(['Mudlark Lane, owned by Alice, 1 house: Sell +$25', 'Cobbler’s Row, owned by Alice, 1 house: Sell +$25', 'Tram Depot, owned by Alice: Mortgage +$100']);
    fireEvent.click(container.querySelector('[data-i="1"]')!);
    expect(send).toHaveBeenCalledWith({ type: 'sell', space: 1 });
    fireEvent.click(container.querySelector('[data-i="5"]')!);
    expect(send).toHaveBeenCalledWith({ type: 'mortgage', space: 5 });

    vi.mocked(confirmAction).mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole('button', { name: 'Declare bankruptcy' }));
    await settle();
    expect(confirmAction).toHaveBeenCalledWith(expect.objectContaining({ message: 'Everything you own goes to the bank and you’re out.' }));
    expect(send).not.toHaveBeenCalledWith({ type: 'bankrupt' });
    vi.mocked(confirmAction).mockResolvedValueOnce(true);
    fireEvent.click(screen.getByRole('button', { name: 'Declare bankruptcy' }));
    await settle();
    expect(send).toHaveBeenCalledWith({ type: 'bankrupt' });
  });

  it('owing a player behind someone else’s debt: wait your turn to pay', () => {
    const s = state();
    s.debts = [
      { from: 'p2', to: null, amount: 100, reason: 'tax' },
      { from: 'p1', to: 'p3', amount: 50, reason: 'rent' },
    ];
    const { container } = mount(V(s));
    expect(screen.getByText(/You owe \$50 to Cara/)).toBeTruthy();
    expect(screen.getByText('Waiting for Bob to pay first.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Declare bankruptcy' }) as HTMLButtonElement).disabled).toBe(true);
    expect(container.querySelector('.bt-turnbar')!.textContent).toContain('Bob is raising money');
  });

  it('someone else owes: everyone waits for them', async () => {
    const s = state();
    s.debts = [{ from: 'p2', to: 'p1', amount: 120, reason: 'rent' }];
    const { container, send } = mount(V(s));
    expect(container.querySelector('.bt-prompt')!.textContent).toContain('Waiting for Bob to raise $120…');
    vi.mocked(confirmAction).mockResolvedValueOnce(true);
    fireEvent.click(screen.getByRole('button', { name: 'Give up' }));
    await settle();
    expect(confirmAction).toHaveBeenCalledWith(expect.objectContaining({ title: 'Give up?' }));
    expect(send).toHaveBeenCalledWith({ type: 'bankrupt' });
    vi.mocked(confirmAction).mockResolvedValueOnce(false);
    send.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Give up' }));
    await settle();
    expect(send).not.toHaveBeenCalled();
  });

  it('build mode: lit streets, the bank’s stock, tap to build; Done or Escape leaves it', () => {
    const s = state({ buildings: 'limited' });
    s.props[1] = { owner: 'p1', level: 4, mortgaged: false };
    s.props[3] = { owner: 'p1', level: 4, mortgaged: false };
    const { send, container } = mount(V(s));
    fireEvent.click(screen.getByRole('button', { name: '🏠 Build' }));
    expect(screen.getByText(/Build mode/)).toBeTruthy();
    expect(container.querySelector('.bt-prompt')!.textContent).toContain('The bank has 24 houses and 12 towers left');
    expect(container.querySelector('.bt-turnbar')!.textContent).toContain('building');
    expect(container.querySelector('.bt-board.picking')).toBeTruthy();
    expect(container.querySelector('[data-i="1"]')!.getAttribute('aria-label')).toBe('Mudlark Lane, owned by Alice, 4 houses: +🏢 $50');
    fireEvent.click(container.querySelector('[data-i="1"]')!);
    expect(send).toHaveBeenCalledWith({ type: 'build', space: 1 });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByText(/Build mode/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '🏠 Build' }));
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(screen.getByText(/Build mode/)).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByText(/Build mode/)).toBeNull();
  });

  it('build mode says “house”/“tower” in the singular and drops out when there is nothing left to build', () => {
    const s = state({ buildings: 'limited' });
    s.phase = 'done';
    s.props[1] = { owner: 'p1', level: 1, mortgaged: false };
    s.props[3] = { owner: 'p1', level: 1, mortgaged: false };
    // 32 houses in the bank: take 29 more away to leave one, and 11 towers to leave one.
    for (const i of [6, 8, 9, 11, 13, 14, 16]) s.props[i] = { owner: 'p2', level: 4, mortgaged: false };
    s.props[18] = { owner: 'p2', level: 1, mortgaged: false };
    for (const i of [19, 21, 23, 24, 26, 27, 29, 31, 32, 34, 37]) s.props[i] = { owner: 'p3', level: 5, mortgaged: false };
    const v = V(s);
    expect(v.bank).toEqual({ houses: 1, towers: 1 });
    const { update } = mount(v);
    fireEvent.click(screen.getByRole('button', { name: '🏠 Build' }));
    expect(screen.getByText('The bank has 1 house and 1 tower left')).toBeTruthy();
    const after = structuredClone(v);
    after.props[1].mortgaged = true;
    update(after);
    expect(screen.queryByText(/Build mode/)).toBeNull();
  });

  it('a spectator sees whose turn it is but has no buttons to act', () => {
    const s = state();
    const { container } = mount(V(s, 'zz'), 'zz');
    expect(container.querySelector('.bt-turnbar')!.textContent).toContain('Alice’s turn');
    expect(container.querySelector('.bt-turnbar')!.textContent).toContain('is rolling');
    expect(screen.queryByRole('button', { name: /Roll/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Give up' })).toBeNull();
  });

  it('the turn bar shows the round limit, the clock and the bank', () => {
    vi.spyOn(Date, 'now').mockReturnValue(NOW);
    const s = state({ limit: 't30', buildings: 'limited' });
    s.opts.limitRounds = 12;
    s.opts.endsAt = NOW + 61_000;
    const a = mount(V(s));
    const bar = a.container.querySelector('.bt-turnbar')!;
    expect(bar.textContent).toContain('Round 1 of 12');
    expect(bar.textContent).toContain('⏱ 1:01');
    expect(bar.textContent).toContain('🏠 32 left');
    expect(bar.textContent).toContain('🏢 12 left');
    a.unmount();
    s.opts.endsAt = NOW - 1;
    const b = mount(V(s));
    expect(b.container.querySelector('.bt-turnbar')!.textContent).toContain('⏱ final round');
  });

  it('the ambience toggle remembers its setting and drives the town ambience', () => {
    const { container } = mount(V(state()));
    const btn = screen.getByRole('button', { name: 'Town ambience' });
    expect(btn.getAttribute('aria-pressed')).toBe('false');
    expect(setTownAmbience).toHaveBeenLastCalledWith(false);
    fireEvent.click(btn);
    expect(btn.getAttribute('aria-pressed')).toBe('true');
    expect(localStorage.getItem('buddies.boomtown.ambience')).toBe('1');
    expect(setTownAmbience).toHaveBeenLastCalledWith(true);
    fireEvent.click(btn);
    expect(localStorage.getItem('buddies.boomtown.ambience')).toBe('0');
    expect(container).toBeTruthy();
  });

  it('the ambience setting survives storage being unavailable', () => {
    localStorage.setItem('buddies.boomtown.ambience', '1');
    const a = mount(V(state()));
    expect(screen.getByRole('button', { name: 'Town ambience' }).getAttribute('aria-pressed')).toBe('true');
    a.unmount();
    const denied = () => {
      throw new Error('denied');
    };
    vi.stubGlobal('localStorage', { getItem: denied, setItem: denied });
    mount(V(state()));
    const btn = screen.getByRole('button', { name: 'Town ambience' });
    expect(btn.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(btn);
    expect(btn.getAttribute('aria-pressed')).toBe('true');
  });
});

// ---------- panels, toasts ----------

describe('panels', () => {
  it('districts → a deed', () => {
    const s = state();
    mount(V(s));
    fireEvent.click(screen.getByRole('button', { name: /Districts/ }));
    const dlg = screen.getByRole('dialog', { name: 'Districts' });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Spice Alley · for sale' }));
    expect(screen.queryByRole('dialog', { name: 'Districts' })).toBeNull();
    const deed = screen.getByRole('dialog', { name: 'Spice Alley' });
    fireEvent.click(within(deed).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Spice Alley' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Districts/ }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Districts' })).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Districts' })).toBeNull();
  });

  it('trades → new trade → pick a partner → the trade dialog → send', async () => {
    const s = state();
    s.props[1] = { owner: 'p1', level: 0, mortgaged: false };
    const { send } = mount(V(s));
    expect(screen.getByRole('button', { name: /Trades/ }).textContent).toContain('none open');
    fireEvent.click(screen.getByRole('button', { name: /Trades/ }));
    fireEvent.click(screen.getByRole('button', { name: '⇄ New trade' }));
    const pick = screen.getByRole('dialog', { name: 'Trade with…' });
    fireEvent.click(within(pick).getByRole('button', { name: /Cara/ }));
    const dlg = screen.getByRole('dialog', { name: 'Trade with Cara' });
    fireEvent.click(within(dlg).getByRole('button', { name: /Mudlark Lane/ }));
    fireEvent.click(within(dlg).getByRole('button', { name: 'Send offer' }));
    await settle();
    expect(send).toHaveBeenCalledWith({ type: 'propose', to: 'p3', give: { spaces: [1], cash: 0, cards: 0 }, get: { spaces: [], cash: 0, cards: 0 } });
    expect(screen.queryByRole('dialog', { name: 'Trade with Cara' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Trades/ }));
    fireEvent.click(screen.getByRole('button', { name: '⇄ New trade' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Trade with…' })).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Trade with…' })).toBeNull();
  });

  it('the trade button next to a player opens a trade; the dialog goes away if they go bankrupt', () => {
    const s = state();
    const { update } = mount(V(s));
    fireEvent.click(screen.getByRole('button', { name: 'Trade with Bob' }));
    const dlg = screen.getByRole('dialog', { name: 'Trade with Bob' });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Trade with Bob' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Trade with Bob' }));
    s.players[1].bankrupt = true;
    update(V(s));
    expect(screen.queryByRole('dialog', { name: 'Trade with Bob' })).toBeNull();
  });

  it('spotlighting a player highlights their property', () => {
    const s = state();
    s.props[1] = { owner: 'p2', level: 0, mortgaged: false };
    const { container } = mount(V(s));
    fireEvent.click(screen.getByRole('button', { name: 'Bob: show what they own' }));
    expect(container.querySelector('.bt-board.spot')).toBeTruthy();
    expect(container.querySelector('[data-i="1"]')!.className).toContain(' hl');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(container.querySelector('.bt-board.spot')).toBeNull();
  });

  it('an incoming offer: the trades button runs hot; the toast summarises it and can be dismissed or times out', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const s = state();
    s.props[1] = { owner: 'p2', level: 0, mortgaged: false };
    s.props[3] = { owner: 'p1', level: 0, mortgaged: false };
    const v0 = V(s);
    const { update } = mount(v0);
    const v1 = structuredClone(v0);
    v1.trades = [{ id: 5, from: 'p2', to: 'p1', give: { spaces: [1], cash: 40, cards: 0 }, get: { spaces: [3], cash: 0, cards: 0 }, problem: null }];
    update(v1);
    expect(screen.getByRole('button', { name: /Trades/ }).textContent).toContain('1 waiting for you');
    expect(screen.getByText('Mudlark Lane + $40 for Cobbler’s Row')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(/sent you an offer/)).toBeNull();

    const v2 = structuredClone(v1);
    v2.trades.push({ id: 6, from: 'p3', to: 'p1', give: { spaces: [], cash: 0, cards: 1 }, get: { spaces: [], cash: 10, cards: 0 }, problem: null });
    v2.trades.push({ id: 7, from: 'p3', to: 'p2', give: { spaces: [], cash: 5, cards: 0 }, get: { spaces: [], cash: 0, cards: 0 }, problem: null });
    update(v2);
    expect(screen.getByText('something for $10')).toBeTruthy();
    act(() => void vi.advanceTimersByTime(9000));
    expect(screen.queryByText(/sent you an offer/)).toBeNull();

    const v3 = structuredClone(v2);
    v3.trades.push({ id: 8, from: 'p2', to: 'p1', give: { spaces: [], cash: 1, cards: 0 }, get: { spaces: [], cash: 0, cards: 0 }, problem: null });
    update(v3);
    expect(screen.getByText('$1 for nothing')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'View' }));
    const panel = screen.getByRole('dialog', { name: 'Trades' });
    expect(panel.querySelector('li.bt-offer.flash')!.getAttribute('data-t')).toBe('8');
    fireEvent.click(within(panel).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Trades' })).toBeNull();
  });

  it('the trades button counts open offers between others', () => {
    const v = V(state());
    v.trades = [{ id: 1, from: 'p2', to: 'p3', give: { spaces: [], cash: 5, cards: 0 }, get: { spaces: [], cash: 0, cards: 0 }, problem: null }];
    mount(v);
    expect(screen.getByRole('button', { name: /Trades/ }).textContent).toContain('1 open');
  });
});

// ---------- phone layout ----------

describe('phone layout', () => {
  let observers: { cb: ResizeObserverCallback; disconnect: ReturnType<typeof vi.fn> }[] = [];
  beforeEach(() => {
    observers = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        disconnect = vi.fn();
        constructor(cb: ResizeObserverCallback) {
          observers.push({ cb, disconnect: this.disconnect });
        }
        observe() {}
        unobserve() {}
      },
    );
  });
  const resize = (container: HTMLElement, root: number, board: number) => {
    const r = container.querySelector('.bt') as HTMLElement;
    const b = container.querySelector('.bt-board') as HTMLElement;
    Object.defineProperty(r, 'clientWidth', { value: root, configurable: true });
    Object.defineProperty(b, 'clientWidth', { value: board, configurable: true });
    act(() => observers.forEach((o) => o.cb([], {} as ResizeObserver)));
  };

  it('a narrow screen docks the prompt and swaps the player list for a strip', () => {
    const s = state();
    s.props[1] = { owner: 'p2', level: 0, mortgaged: false };
    const v = V(s);
    v.trades = [{ id: 3, from: 'p2', to: 'p1', give: { spaces: [], cash: 5, cards: 0 }, get: { spaces: [], cash: 0, cards: 0 }, problem: null }];
    const { container, unmount } = mount(v);
    resize(container, 500, 480);
    expect(container.querySelector('.bt.phone.compact')).toBeTruthy();
    expect(container.querySelector('.bt-dock .bt-prompt.docked')).toBeTruthy();
    expect(container.querySelector('.bt-playerscard')).toBeNull();
    const chips = container.querySelectorAll<HTMLElement>('.bt-chipp');
    expect(chips).toHaveLength(3);

    // A player's sheet: spotlight, trade, offers.
    fireEvent.click(chips[1]);
    let sheet = screen.getByRole('dialog', { name: 'Bob' });
    fireEvent.click(within(sheet).getByRole('button', { name: /Show Bob’s properties/ }));
    expect(container.querySelector('.bt-board.spot')).toBeTruthy();
    fireEvent.click(chips[1]);
    sheet = screen.getByRole('dialog', { name: 'Bob' });
    fireEvent.click(within(sheet).getByRole('button', { name: /Stop showing/ }));
    expect(container.querySelector('.bt-board.spot')).toBeNull();
    fireEvent.click(chips[1]);
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Bob' })).getByRole('button', { name: 'View 1 offer from Bob' }));
    expect(screen.getByRole('dialog', { name: 'Trades' }).querySelector('li.flash')).toBeTruthy();
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Trades' })).getByRole('button', { name: 'Close' }));
    fireEvent.click(chips[1]);
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Bob' })).getByRole('button', { name: '⇄ Trade with Bob' }));
    expect(screen.getByRole('dialog', { name: 'Trade with Bob' })).toBeTruthy();
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Trade with Bob' })).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(chips[2]);
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Cara' })).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Cara' })).toBeNull();

    // Wide again.
    resize(container, 1200, 800);
    expect(container.querySelector('.bt.phone')).toBeNull();
    expect(container.querySelector('.bt.compact')).toBeNull();
    expect(container.querySelector('.bt-playerscard')).toBeTruthy();
    // A wide window with a small board is compact but not a phone.
    resize(container, 1000, 500);
    expect(container.querySelector('.bt.compact:not(.phone)')).toBeTruthy();
    unmount();
    expect(observers[0].disconnect).toHaveBeenCalled();
  });

  it('on a phone with nothing to prompt (mid-playback) there is no dock', async () => {
    const s = state();
    const v0 = V(s);
    const { container, update } = mount(v0);
    resize(container, 400, 380);
    update(next(v0, [{ t: 'auction', space: 1 }]));
    expect(container.querySelector('.bt-dock')).toBeNull();
    await settle();
    expect(container.querySelector('.bt-dock')).toBeTruthy();
  });

  it('a player sheet closes if that player is no longer in the game', () => {
    const s = state();
    const { container, update } = mount(V(s));
    resize(container, 400, 380);
    fireEvent.click(container.querySelectorAll<HTMLElement>('.bt-chipp')[2]);
    expect(screen.getByRole('dialog', { name: 'Cara' })).toBeTruthy();
    const v = V(s);
    v.players = v.players.filter((p) => p.id !== 'p3');
    update(v);
    expect(screen.queryByRole('dialog', { name: 'Cara' })).toBeNull();
  });

  it('without ResizeObserver the board simply stays in the desktop layout', () => {
    vi.stubGlobal('ResizeObserver', undefined);
    const { container } = mount(V(state()));
    expect(container.querySelector('.bt.phone')).toBeNull();
    expect(container.querySelector('.bt-playerscard')).toBeTruthy();
  });
});

describe('odds and ends', () => {
  it('a player not in the room shows as “Someone”', () => {
    const s = state({}, ['p1', 'p2', 'p9']);
    s.turn = 2;
    const { container } = mount(V(s));
    expect(container.querySelector('.bt-turnbar')!.textContent).toContain('Someone’s turn');
  });

  it('confetti over the standings when motion is on (once)', () => {
    fxConfig.instant = false;
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false } as MediaQueryList);
    const anim = vi.spyOn(Element.prototype, 'animate').mockImplementation(() => ({ finished: new Promise(() => {}) }) as unknown as Animation);
    try {
      const s = state();
      s.phase = 'over';
      s.ended = 'last';
      const { container, update } = mount(V(s));
      expect(container.querySelectorAll('.bt-confetti')).toHaveLength(60);
      update(V(s));
      expect(container.querySelectorAll('.bt-confetti')).toHaveLength(60);
      expect(anim).toHaveBeenCalled();
    } finally {
      fxConfig.instant = true;
    }
  });
});
