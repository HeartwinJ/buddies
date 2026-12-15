import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

vi.mock('../../net.ts', async () => (await import('../../test/fakeNet.ts')).fakeNetModule);
vi.mock('./sfx.ts', () => ({ bsfx: { gavel: vi.fn(), tick: vi.fn(), paper: vi.fn() }, setTownAmbience: vi.fn() }));

import { boomtown as G, clock, AUCTION_MS, SPACES, type BState, type BView, type TradeView } from '../../../../shared/games/boomtown.ts';
import { bsfx } from './sfx.ts';
import {
  $,
  AuctionPrompt,
  BuyPrompt,
  Cash,
  Deed,
  DiceTray,
  DistrictsPanel,
  GROUPS,
  JAIL_FINE,
  JAIL_TEXT,
  LogLine,
  MiniDeed,
  Modal,
  PickPartner,
  PlayerSheet,
  Players,
  Space,
  Sq,
  Standings,
  Strip,
  Token,
  TradeDialog,
  TradesPanel,
  breakable,
  canBuild,
  canMortgage,
  canSell,
  completes,
  districtBare,
  groupSpaces,
  owned,
  problemText,
  sellValue,
  type PickMode,
} from './parts.tsx';

const NOW = 1_000_000;
clock.now = () => NOW;

beforeAll(() => {
  const D = HTMLDialogElement.prototype as { showModal?: () => void };
  if (!D.showModal)
    D.showModal = function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
});
beforeEach(() => vi.clearAllMocks());

const NAMES: Record<string, string> = { p1: 'Alice', p2: 'Bob', p3: 'Cara' };
const COLORS: Record<string, string> = { p1: '#e8590c', p2: '#1c7ed6', p3: '#2f9e44' };
const who = (id: string) => ({ name: NAMES[id] ?? 'Someone', color: COLORS[id] ?? '#888' });

function state(players = ['p1', 'p2', 'p3'], options: Record<string, string | number> = {}): BState {
  return G.setup({ players, options: { cash: 1500, limit: 'none', auctions: 'on', ...options }, random: () => 0.3 });
}
const V = (s: BState, me = 'p1'): BView => G.view(s, me);
const own = (s: BState, owner: string, spaces: number[], level = 0, mortgaged = false) => {
  for (const i of spaces) s.props[i] = { owner, level, mortgaged };
};
const trade = (p: Partial<TradeView>): TradeView => ({
  id: 1,
  from: 'p2',
  to: 'p1',
  give: { spaces: [], cash: 0, cards: 0 },
  get: { spaces: [], cash: 0, cards: 0 },
  problem: null,
  ...p,
});
const send = () => vi.fn().mockResolvedValue({ ok: true });

// ---------- rules mirrored for the buttons ----------

describe('helpers', () => {
  it('formats money and lists groups and owned spaces', () => {
    expect($(1500)).toBe('$1,500');
    expect(GROUPS.slice(-2)).toEqual(['transit', 'utility']);
    expect(groupSpaces('old')).toEqual([1, 3]);
    expect(groupSpaces('transit')).toEqual([5, 15, 25, 35]);
    const s = state();
    own(s, 'p1', [39, 1]);
    own(s, 'p2', [3]);
    expect(owned(V(s), 'p1')).toEqual([1, 39]);
    expect(breakable('Observatory Hill')).toBe('Obser­vatory Hill');
    expect(breakable('Puzzlers Lane')).toBe('Puzzlers Lane');
    expect(JAIL_TEXT(2)).toBe('You’re in the Lock-up (try 2 of 3)');
    expect(JAIL_FINE).toBe(50);
  });

  it('canBuild follows the even-building and bank rules', () => {
    const s = state();
    expect(canBuild(V(s), 'p1', 5), 'not a street').toBe(false);
    expect(canBuild(V(s), 'p1', 1), 'unowned').toBe(false);
    own(s, 'p1', [1]);
    expect(canBuild(V(s), 'p1', 1), 'district incomplete').toBe(false);
    own(s, 'p1', [3], 0, true);
    expect(canBuild(V(s), 'p1', 1), 'a mortgaged street in the district').toBe(false);
    own(s, 'p1', [3]);
    expect(canBuild(V(s), 'p1', 1)).toBe(true);
    expect(canBuild(V(s), 'p2', 1), 'not yours').toBe(false);
    s.props[1].level = 1;
    expect(canBuild(V(s), 'p1', 1), 'build evenly').toBe(false);
    expect(canBuild(V(s), 'p1', 3)).toBe(true);
    s.props[1].level = 5;
    s.props[3].level = 5;
    expect(canBuild(V(s), 'p1', 1), 'already a tower').toBe(false);
    s.props[1].level = 4;
    s.props[3].level = 4;
    const v = V(s);
    v.bank = { houses: 5, towers: 0 };
    expect(canBuild(v, 'p1', 1), 'no towers left').toBe(false);
    s.props[1].level = 0;
    s.props[3].level = 0;
    const v2 = V(s);
    v2.bank = { houses: 0, towers: 5 };
    expect(canBuild(v2, 'p1', 1), 'no houses left').toBe(false);
  });

  it('canSell, districtBare, canMortgage and sellValue', () => {
    const s = state();
    own(s, 'p1', [1, 3]);
    expect(canSell(V(s), 'p1', 1), 'nothing to sell').toBe(false);
    expect(canSell(V(s), 'p2', 1), 'not yours').toBe(false);
    s.props[1].level = 2;
    s.props[3].level = 1;
    expect(canSell(V(s), 'p1', 1)).toBe(true);
    expect(canSell(V(s), 'p1', 3), 'sell evenly').toBe(false);
    expect(districtBare(V(s), 1)).toBe(false);
    expect(districtBare(V(s), 5), 'transit has no district').toBe(true);
    expect(canMortgage(V(s), 'p1', 1)).toBe(false);
    own(s, 'p1', [5]);
    expect(canMortgage(V(s), 'p1', 5)).toBe(true);
    s.props[5].mortgaged = true;
    expect(canMortgage(V(s), 'p1', 5)).toBe(false);
    expect(sellValue(V(s), 1)).toBe(25);
    s.props[1].level = 5;
    const v = V(s);
    v.bank = { houses: 2, towers: 10 };
    expect(sellValue(v, 1), 'a tower comes down further when houses are short').toBe(3 * 25);
    v.bank = null;
    expect(sellValue(v, 1)).toBe(25);
  });

  it('completes names the districts a swap would finish', () => {
    const s = state();
    own(s, 'p1', [1]);
    own(s, 'p2', [3, 6, 8]);
    const v = V(s);
    expect(completes(v, 'p1', [3], [])).toEqual(['Old Quarter']);
    expect(completes(v, 'p2', [9], [])).toEqual(['Harbour']);
    expect(completes(v, 'p2', [1, 9], [3])).toEqual(['Harbour']);
    expect(completes(v, 'p1', [], [1])).toEqual([]);
  });

  it('problemText explains each reason, from your side or theirs', () => {
    expect(problemText({ who: 'p1', why: 'short', amount: 40 }, who, 'p1')).toBe('You are $40 short');
    expect(problemText({ who: 'p2', why: 'short' }, who, 'p1')).toBe('Bob is $0 short');
    expect(problemText({ who: 'p1', why: 'gone', space: 1 }, who, 'p1')).toBe('You no longer own Mudlark Lane');
    expect(problemText({ who: 'p2', why: 'gone' }, who, 'p1')).toBe('Bob no longer owns a property');
    expect(problemText({ who: 'p2', why: 'built', space: 3 }, who, 'p1')).toBe('Cobbler’s Row’s district has buildings on it');
    expect(problemText({ who: 'p1', why: 'cards' }, who, 'p1')).toBe('You no longer have that escape card');
    expect(problemText({ who: 'p2', why: 'cards' }, who, 'p1')).toBe('Bob no longer has that escape card');
    expect(problemText({ who: 'p1', why: 'debt' }, who, 'p1')).toBe('You owe money, so no cash can change hands');
    expect(problemText({ who: 'p2', why: 'debt' }, who, 'p1')).toBe('Bob owes money, so no cash can change hands');
  });
});

// ---------- small pieces ----------

describe('small pieces', () => {
  it('Token shows an initial (or ? for a blank name)', () => {
    const { container, rerender } = render(<Token who={{ name: ' zed', color: 'red' }} size="sm" />);
    expect(container.textContent).toBe('Z');
    expect(container.firstElementChild!.className).toBe('bt-tok sm');
    rerender(<Token who={{ name: '  ', color: 'red' }} />);
    expect(container.textContent).toBe('?');
    expect(container.firstElementChild!.className).toBe('bt-tok');
  });

  it('LogLine colours player names', () => {
    const { container } = render(<LogLine parts={['Hi ', { p: 'p2' }, '!']} who={who} />);
    expect(container.textContent).toBe('Hi Bob!');
    expect(container.querySelector('b')!.getAttribute('style')).toContain('color');
  });

  it('DiceTray shows the last roll, or two resting dice before the first', () => {
    const { rerender } = render(<DiceTray dice={null} refEl={() => {}} />);
    expect(screen.getByRole('img', { name: 'Dice' })).toBeTruthy();
    rerender(<DiceTray dice={[6, 2]} refEl={() => {}} />);
    const tray = screen.getByRole('img', { name: 'Dice: 6 and 2' });
    expect(tray.querySelectorAll('.bt-die')).toHaveLength(2);
    expect(tray.querySelectorAll('.bt-face.f6 i.on')).toHaveLength(12);
  });

  describe('Cash', () => {
    let frames: FrameRequestCallback[] = [];
    beforeEach(() => {
      frames = [];
      vi.useFakeTimers();
      vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
      vi.stubGlobal('cancelAnimationFrame', vi.fn());
      vi.spyOn(performance, 'now').mockReturnValue(0);
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });
    const frame = (t: number) => act(() => frames.splice(0).forEach((f) => f(t)));

    it('counts up to a new value and flashes green, then settles', () => {
      const { container, rerender } = render(<Cash value={100} />);
      const el = () => container.querySelector('.bt-cash')!;
      expect(el().textContent).toBe('$100');
      rerender(<Cash value={200} />);
      expect(el().className).toBe('bt-cash up');
      expect(el().getAttribute('aria-label')).toBe('$200');
      frame(350);
      const mid = Number(el().textContent!.replace(/\D/g, ''));
      expect(mid).toBeGreaterThan(100);
      expect(mid).toBeLessThan(200);
      frame(700);
      expect(el().textContent).toBe('$200');
      expect(frames).toHaveLength(0);
      act(() => void vi.advanceTimersByTime(750));
      expect(el().className).toBe('bt-cash');
    });

    it('counts down and flashes red; a change mid-count jumps to the new target', () => {
      const { container, rerender } = render(<Cash value={500} />);
      rerender(<Cash value={300} />);
      expect(container.querySelector('.bt-cash')!.className).toBe('bt-cash down');
      rerender(<Cash value={250} />);
      expect(container.querySelector('.bt-cash')!.textContent).toBe('$300');
      rerender(<Cash value={250} />);
      frame(1000);
      expect(container.querySelector('.bt-cash')!.textContent).toBe('$250');
    });

    it('without requestAnimationFrame it shows the new value at once', () => {
      vi.stubGlobal('requestAnimationFrame', undefined);
      const { container, rerender } = render(<Cash value={10} />);
      rerender(<Cash value={20} />);
      expect(container.querySelector('.bt-cash')!.textContent).toBe('$20');
      expect(container.querySelector('.bt-cash')!.className).toBe('bt-cash up');
    });
  });
});

// ---------- board spaces ----------

describe('Space', () => {
  const renderSpace = (i: number, v: BView, extra: { spot?: string | null; pick?: PickMode | null; fresh?: boolean } = {}) => {
    const onOpen = vi.fn();
    const r = render(<Space i={i} v={v} who={who} fresh={extra.fresh ?? false} spot={extra.spot ?? null} pick={extra.pick ?? null} onOpen={onOpen} />);
    return { ...r, onOpen, btn: r.container.querySelector('button')! };
  };

  it('labels for-sale streets, taxes and plain spaces', () => {
    const v = V(state());
    expect(renderSpace(1, v).btn.getAttribute('aria-label')).toBe('Mudlark Lane, for sale at $60');
    const tax = renderSpace(4, v);
    expect(tax.btn.querySelector('.bt-pr')!.textContent).toBe('Pay $200');
    expect(tax.btn.querySelector('.bt-ic')!.textContent).toBe('🧾');
    const corner = renderSpace(0, v);
    expect(corner.btn.className).toContain('corner');
    expect(corner.btn.getAttribute('aria-label')).toBe('Payday');
    expect(corner.btn.querySelector('.bt-pr')).toBeNull();
  });

  it('shows owner, houses or a tower, mortgages and the spotlight', () => {
    const s = state();
    own(s, 'p2', [1], 1);
    own(s, 'p2', [3], 3, false);
    own(s, 'p3', [6], 5);
    own(s, 'p3', [5], 0, true);
    const v = V(s);
    const one = renderSpace(1, v, { fresh: true, spot: 'p2' });
    expect(one.btn.getAttribute('aria-label')).toBe('Mudlark Lane, owned by Bob, 1 house');
    expect(one.btn.className).toContain(' hl');
    expect(one.btn.querySelectorAll('.bt-house.pop')).toHaveLength(1);
    expect(one.btn.querySelector('.bt-own.fresh i')!.textContent).toBe('B');
    expect(renderSpace(3, v).btn.getAttribute('aria-label')).toBe('Cobbler’s Row, owned by Bob, 3 houses');
    const tower = renderSpace(6, v, { fresh: true });
    expect(tower.btn.getAttribute('aria-label')).toBe('Net Menders’ Wharf, owned by Cara, a tower');
    expect(tower.btn.querySelector('.bt-tower.pop')).toBeTruthy();
    expect(renderSpace(6, v).btn.querySelector('.bt-tower:not(.pop)')).toBeTruthy();
    const m = renderSpace(5, v);
    expect(m.btn.getAttribute('aria-label')).toBe('Tram Depot, owned by Cara, mortgaged');
    expect(m.btn.className).toContain('mortgaged');
  });

  it('opens the deed on tap, or picks the space when it is lit', () => {
    const s = state();
    own(s, 'p1', [1]);
    const v = V(s);
    const plain = renderSpace(1, v);
    fireEvent.click(plain.btn);
    expect(plain.onOpen).toHaveBeenCalledWith(1);
    plain.unmount();
    const onPick = vi.fn();
    const raise = renderSpace(1, v, { pick: { kind: 'raise', lit: new Map([[1, 'Mortgage +$30']]), onPick } });
    expect(raise.btn.getAttribute('aria-label')).toBe('Mudlark Lane, owned by Alice: Mortgage +$30');
    expect(raise.btn.querySelector('.bt-chip.good')!.textContent).toBe('Mortgage +$30');
    fireEvent.click(raise.btn);
    expect(onPick).toHaveBeenCalledWith(1);
    expect(raise.onOpen).not.toHaveBeenCalled();
    raise.unmount();
    const build = renderSpace(1, v, { pick: { kind: 'build', lit: new Map([[1, '+🏠 $50']]), onPick } });
    expect(build.btn.querySelector('.bt-chip:not(.good)')).toBeTruthy();
    const other = renderSpace(3, v, { pick: { kind: 'build', lit: new Map([[1, 'x']]), onPick } });
    expect(other.btn.className).not.toContain('lit');
  });
});

describe('Sq and MiniDeed', () => {
  it('Sq marks new, yours, theirs and for-sale squares', () => {
    const s = state();
    own(s, 'p1', [1], 5, false);
    own(s, 'p1', [3], 2, true);
    own(s, 'p2', [6], 0, true);
    own(s, 'p2', [8]);
    own(s, 'p1', [9]);
    const v = V(s);
    const r = (i: number, isNew?: boolean) => render(<Sq i={i} v={v} me="p1" who={who} isNew={isNew} />).container.firstElementChild!;
    expect(r(1).className).toBe('bt-sq mine');
    expect(r(1).textContent).toBe('T');
    expect(r(3).className).toBe('bt-sq mine mort');
    expect(r(3).getAttribute('title')).toBe('Cobbler’s Row · yours (mortgaged)');
    expect(r(3).textContent).toBe('2');
    expect(r(9).textContent).toBe('');
    expect(r(6).className).toBe('bt-sq theirs mort');
    expect(r(8).getAttribute('title')).toBe('Lighthouse Steps · Bob');
    expect(r(11).getAttribute('title')).toBe('Spice Alley · for sale');
    expect(r(11, true).className).toBe('bt-sq new');
    const onOpen = vi.fn();
    render(<Sq i={11} v={v} me="p1" who={who} onOpen={onOpen} />);
    fireEvent.click(screen.getByRole('button', { name: 'Spice Alley · for sale' }));
    expect(onOpen).toHaveBeenCalledWith(11);
  });

  it('MiniDeed lists street rents (current row marked), transit and utility rates', () => {
    const s = state();
    own(s, 'p1', [1], 2);
    const v = V(s);
    const { container, rerender } = render(<MiniDeed i={1} v={v} />);
    expect(container.querySelectorAll('tr')).toHaveLength(6);
    expect(container.querySelector('tr.cur')!.textContent).toBe('With 2 houses$30');
    expect(container.textContent).toContain('With a tower');
    expect(container.textContent).toContain('Old Quarter');
    rerender(<MiniDeed i={5} v={v} />);
    expect(container.textContent).toContain('🚋 Transit');
    expect(container.textContent).toContain('4 stops$200');
    expect(container.textContent).toContain('1 stop$25');
    rerender(<MiniDeed i={12} v={v} />);
    expect(container.textContent).toContain('🌬️ Utility');
    expect(container.textContent).toContain('Both10× dice');
  });
});

// ---------- prompts ----------

describe('BuyPrompt', () => {
  it('shows the set, who owns the rest, and buys or auctions', () => {
    const s = state();
    s.players[0].pos = 3;
    own(s, 'p2', [1]);
    const sendFn = send();
    const onDetails = vi.fn();
    render(<BuyPrompt v={V(s)} me="p1" who={who} send={sendFn} onDetails={onDetails} />);
    expect(screen.getByRole('heading', { name: 'Buy Cobbler’s Row?' })).toBeTruthy();
    expect(screen.getByText('Bob')).toBeTruthy();
    expect(screen.getByText(/\$1,440/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cobbler’s Row details' }));
    expect(onDetails).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Buy · $60' }));
    expect(sendFn).toHaveBeenCalledWith({ type: 'buy' });
    fireEvent.click(screen.getByRole('button', { name: 'Auction' }));
    expect(sendFn).toHaveBeenCalledWith({ type: 'decline' });
  });

  it('says the rest is for sale, notes your own pieces, and disables Buy when short; Pass without auctions', () => {
    const s = state(undefined, { auctions: 'off' });
    s.players[0].pos = 15;
    s.players[0].cash = 100;
    render(<BuyPrompt v={V(s)} me="p1" who={who} send={send()} onDetails={() => {}} />);
    expect(screen.getByText('The rest of the set is for sale.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Buy · $200' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Pass' })).toBeTruthy();
    const s2 = state();
    s2.players[0].pos = 3;
    render(<BuyPrompt v={V(s2)} me="p1" who={who} send={send()} onDetails={() => {}} />);
    expect(screen.getByText('The rest of the district is for sale.')).toBeTruthy();
    const s3 = state();
    s3.players[0].pos = 3;
    own(s3, 'p1', [1]);
    const { container } = render(<BuyPrompt v={V(s3)} me="p1" who={who} send={send()} onDetails={() => {}} />);
    expect(container.textContent).toContain('Mudlark Lane · you');
  });
});

describe('AuctionPrompt', () => {
  const auction = (patch: Partial<NonNullable<BState['auction']>> = {}, me = 'p1') => {
    const s = state();
    s.phase = 'auction';
    s.auction = { space: 1, bid: 0, bidder: null, passed: [], deadline: Date.now() + AUCTION_MS, ...patch };
    return V(s, me);
  };

  it('lets you raise by 10/50/100 or pass, with a countdown ring', () => {
    const sendFn = send();
    render(<AuctionPrompt v={auction()} me="p1" who={who} send={sendFn} />);
    expect(screen.getByRole('timer').getAttribute('aria-label')).toMatch(/^1[45] seconds left$/);
    expect(screen.getByText('No bids')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '$50' }));
    expect(sendFn).toHaveBeenCalledWith({ type: 'bid', amount: 50 });
    fireEvent.click(screen.getByRole('button', { name: 'Pass' }));
    expect(sendFn).toHaveBeenCalledWith({ type: 'pass' });
  });

  it('as the top bidder you wait; others who passed are out; a new bid bangs the gavel', () => {
    const { rerender, container } = render(<AuctionPrompt v={auction({ bid: 40, bidder: 'p1', passed: ['p3'], deadline: Date.now() + 2000 })} me="p1" who={who} send={send()} />);
    expect(screen.getByText('You’re the highest bidder')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Pass' }) as HTMLButtonElement).disabled).toBe(true);
    expect(container.querySelector('.bt-bidder.out')!.textContent).toBe('Cout');
    expect(container.querySelector('.bt-bidder.top')!.textContent).toContain('You');
    expect(container.querySelector('circle[stroke="var(--danger)"]')).toBeTruthy();
    expect(bsfx.gavel).not.toHaveBeenCalled();
    rerender(<AuctionPrompt v={auction({ bid: 90, bidder: 'p2', passed: ['p3'] })} me="p1" who={who} send={send()} />);
    expect(bsfx.gavel).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.bid.bump')).toBeTruthy();
    expect(within(container.querySelector('.bid') as HTMLElement).getByText('Bob')).toBeTruthy();
  });

  it('no buttons once you have passed, or when watching', () => {
    render(<AuctionPrompt v={auction({ passed: ['p1'] })} me="p1" who={who} send={send()} />);
    expect(screen.queryByRole('button')).toBeNull();
    render(<AuctionPrompt v={auction({}, 'zz')} me="zz" who={who} send={send()} />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('can’t bid more than you have', () => {
    const v = auction({ bid: 1450 });
    render(<AuctionPrompt v={v} me="p1" who={who} send={send()} />);
    expect((screen.getByRole('button', { name: '$1,460' }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole('button', { name: '$1,550' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

// ---------- side panel ----------

describe('Players and Strip', () => {
  function sample() {
    const s = state();
    s.players[1].jailed = true;
    s.players[1].freeCards = 2;
    s.players[0].freeCards = 1;
    s.players[2].bankrupt = true;
    s.players[2].left = true;
    s.debts = [{ from: 'p1', to: null, amount: 3000, reason: 'tax' }];
    own(s, 'p1', [1, 3]);
    own(s, 'p1', [6]);
    const v = V(s);
    v.trades = [trade({ id: 1, from: 'p2', to: 'p1' })];
    return { s, v };
  }

  it('Players lists cash, worth, flags, debts and trade buttons', () => {
    const { v } = sample();
    const onSpot = vi.fn();
    const onTrade = vi.fn();
    const { container } = render(<Players v={v} me="p1" who={who} playing spot="p2" onSpot={onSpot} onTrade={onTrade} />);
    const rows = container.querySelectorAll('li.bt-pl');
    expect(rows[0].className).toBe('bt-pl turn owes');
    expect(rows[0].textContent).toContain('(you)');
    expect(rows[0].querySelector('.bt-owe')!.textContent).toContain('owes $3,000 → the bank');
    expect(rows[0].querySelector('.bt-pips i.full')).toBeTruthy();
    expect(rows[0].querySelector('.bt-pips i:not(.full)')).toBeTruthy();
    expect(rows[1].className).toContain('spot');
    expect(rows[1].textContent).toContain('🔒');
    expect(rows[1].textContent).toContain('🎟️2');
    expect(rows[2].className).toContain('out');
    expect(rows[2].textContent).toContain('Left');
    expect(container.querySelectorAll('.bt-tradebtn')).toHaveLength(1);
    expect(container.querySelector('.bt-tradebtn .bt-badge')!.textContent).toBe('1');
    fireEvent.click(screen.getByRole('button', { name: 'Trade with Bob' }));
    expect(onTrade).toHaveBeenCalledWith('p2');
    fireEvent.click(screen.getByRole('button', { name: 'Bob: show what they own' }));
    expect(onSpot).toHaveBeenCalledWith(null);
    fireEvent.click(screen.getByRole('button', { name: 'Alice: show what they own' }));
    expect(onSpot).toHaveBeenCalledWith('p1');
  });

  it('Players: a debt to a player names them; bankrupt without leaving says so; no trading when over', () => {
    const s = state();
    s.players[2].bankrupt = true;
    s.debts = [{ from: 'p2', to: 'p1', amount: 100, reason: 'rent' }];
    s.phase = 'over';
    const { container } = render(<Players v={V(s)} me="p1" who={who} playing spot={null} onSpot={() => {}} onTrade={() => {}} />);
    expect(container.textContent).toContain('owes $100 → Alice');
    expect(container.textContent).toContain('Bankrupt');
    expect(container.querySelector('.bt-pl.turn')).toBeNull();
    expect(container.querySelector('.bt-tradebtn')).toBeNull();
  });

  it('Strip shows a chip per player with badges and flags', () => {
    const { v } = sample();
    const onOpen = vi.fn();
    const { container } = render(<Strip v={v} me="p1" who={who} onOpen={onOpen} />);
    const chips = container.querySelectorAll('.bt-chipp');
    expect(chips[0].className).toBe('bt-chipp turn owes');
    expect(chips[0].getAttribute('aria-label')).toBe('Alice (you), $1,500');
    expect(chips[1].querySelector('.bt-badge')!.textContent).toBe('1');
    expect(chips[2].className).toContain('out');
    expect(chips[2].textContent).toContain('out');
    fireEvent.click(chips[1]);
    expect(onOpen).toHaveBeenCalledWith('p2');
    const s = state();
    s.phase = 'over';
    const r = render(<Strip v={V(s)} me="p1" who={who} onOpen={onOpen} />);
    expect(r.container.querySelector('.bt-chipp.turn')).toBeNull();
  });
});

// ---------- dialogs ----------

describe('Modal', () => {
  it('opens as a modal, closes on Escape (cancel) and on a backdrop click only', () => {
    const onClose = vi.fn();
    render(
      <Modal onClose={onClose} label="Box" className="x">
        <p>inside</p>
      </Modal>,
    );
    const d = screen.getByRole('dialog', { name: 'Box' });
    expect(d.hasAttribute('open')).toBe(true);
    expect(d.className).toBe('bt-modal x');
    fireEvent.click(screen.getByText('inside'));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(d);
    expect(onClose).toHaveBeenCalledTimes(1);
    const ev = new Event('cancel', { cancelable: true });
    d.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('falls back to the open attribute when showModal throws', () => {
    const spy = vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(() => {
      throw new Error('not connected');
    });
    render(
      <Modal onClose={() => {}} label="Plain">
        x
      </Modal>,
    );
    expect(screen.getByRole('dialog', { name: 'Plain' }).hasAttribute('open')).toBe(true);
    expect(screen.getByRole('dialog', { name: 'Plain' }).className).toBe('bt-modal');
    spy.mockRestore();
  });
});

describe('Deed', () => {
  const deed = (v: BView, i: number, me = 'p1') => {
    const sendFn = send();
    const onClose = vi.fn();
    render(<Deed v={v} i={i} me={me} who={who} send={sendFn} onClose={onClose} />);
    return { sendFn, onClose, dlg: screen.getByRole('dialog', { name: SPACES[i].name }) };
  };

  it('explains non-property spaces and who is standing there', () => {
    const s = state();
    s.players[1].pos = 4;
    s.players[2].pos = 4;
    s.players[2].bankrupt = true;
    const { dlg, onClose } = deed(V(s), 4);
    expect(dlg.textContent).toContain('Tax');
    expect(dlg.textContent).toContain('Pay $200 to the bank.');
    expect(dlg.querySelectorAll('.bt-here .bt-tok')).toHaveLength(1);
    fireEvent.click(within(dlg).getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
    const park = deed(V(s), 20);
    expect(park.dlg.textContent).toContain('Space');
    expect(park.dlg.textContent).toContain('Take a breather');
    expect(park.dlg.querySelector('.bt-here')).toBeNull();
  });

  it('a property for sale shows its numbers and no owner buttons', () => {
    const { dlg } = deed(V(state()), 5);
    expect(dlg.textContent).toContain('For sale');
    expect(dlg.textContent).toContain('Mortgage$100');
    expect(dlg.textContent).not.toContain('Each building');
    expect(within(dlg).getAllByRole('button')).toHaveLength(1);
  });

  it('your street: build, sell and mortgage, as the rules allow', () => {
    const s = state();
    own(s, 'p1', [1, 3]);
    const { dlg, sendFn } = deed(V(s), 1);
    expect(dlg.textContent).toContain('Each building$50');
    expect(dlg.textContent).toContain('You');
    fireEvent.click(within(dlg).getByRole('button', { name: '🏠 Build house · $50' }));
    expect(sendFn).toHaveBeenCalledWith({ type: 'build', space: 1 });
    expect((within(dlg).getByRole('button', { name: 'Sell building · +$25' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(dlg).getByRole('button', { name: 'Mortgage · +$30' }));
    expect(sendFn).toHaveBeenCalledWith({ type: 'mortgage', space: 1 });
  });

  it('a street at four houses offers the tower and selling; buildings block the mortgage', () => {
    const s = state();
    own(s, 'p1', [1, 3], 4);
    const { dlg, sendFn } = deed(V(s), 3);
    expect(within(dlg).getByRole('button', { name: '🏢 Build tower · $50' })).toBeTruthy();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Sell building · +$25' }));
    expect(sendFn).toHaveBeenCalledWith({ type: 'sell', space: 3 });
    expect((within(dlg).getByRole('button', { name: 'Mortgage · +$30' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('a mortgaged property can be bought back, except while you owe or during an auction', () => {
    const s = state();
    own(s, 'p1', [5], 0, true);
    const { dlg, sendFn } = deed(V(s), 5);
    expect(dlg.textContent).toContain('Mortgaged');
    fireEvent.click(within(dlg).getByRole('button', { name: /^Buy back · \$/ }));
    expect(sendFn).toHaveBeenCalledWith({ type: 'unmortgage', space: 5 });
    cleanup();
    s.debts = [{ from: 'p1', to: null, amount: 10, reason: 'tax' }];
    const owing = deed(V(s), 5);
    expect((within(owing.dlg).getByRole('button', { name: /^Buy back · \$/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('someone else’s property shows their name and no buttons', () => {
    const s = state();
    own(s, 'p2', [12]);
    s.phase = 'auction';
    const { dlg } = deed(V(s), 12);
    expect(dlg.textContent).toContain('Bob');
    expect(within(dlg).getAllByRole('button')).toHaveLength(1);
  });
});

describe('TradesPanel and offers', () => {
  const panel = (v: BView, opts: { playing?: boolean; flashId?: number | null; me?: string } = {}) => {
    const sendFn = send();
    const onNew = vi.fn();
    const onCounter = vi.fn();
    const onClose = vi.fn();
    render(<TradesPanel v={v} me={opts.me ?? 'p1'} who={who} send={sendFn} playing={opts.playing ?? true} flashId={opts.flashId ?? null} onNew={onNew} onCounter={onCounter} onClose={onClose} />);
    return { sendFn, onNew, onCounter, onClose, dlg: screen.getByRole('dialog', { name: 'Trades' }) };
  };

  it('with nothing open: an empty note and a New trade button', () => {
    const { dlg, onNew, onClose } = panel(V(state()));
    expect(dlg.textContent).toContain('You have no open offers');
    fireEvent.click(within(dlg).getByRole('button', { name: '⇄ New trade' }));
    expect(onNew).toHaveBeenCalled();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('a spectator sees open offers (or none), without the new-trade button', () => {
    const v = V(state(), 'zz');
    panel(v, { playing: false, me: 'zz' });
    expect(screen.getByText('No open offers.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '⇄ New trade' })).toBeNull();
    cleanup();
    const s = state();
    own(s, 'p2', [1]);
    own(s, 'p3', [3]);
    const v2 = V(s, 'zz');
    v2.trades = [trade({ from: 'p2', to: 'p3', give: { spaces: [1], cash: 0, cards: 0 }, get: { spaces: [], cash: 50, cards: 2 } })];
    const { dlg } = panel(v2, { playing: false, me: 'zz' });
    expect(within(dlg).getByText(/Open offers/)).toBeTruthy();
    expect(dlg.textContent).toContain('⚠ This would complete Old Quarter');
    expect(dlg.textContent).toContain('waiting for Cara');
    expect(dlg.textContent).toContain('Bob gives');
    expect(dlg.textContent).toContain('🎟️ 2 escape cards');
  });

  it('incoming offers sort first and can be accepted, declined or countered; outgoing ones withdrawn', () => {
    const s = state();
    own(s, 'p1', [1]);
    own(s, 'p2', [3]);
    own(s, 'p3', [6, 8, 9]);
    const v = V(s);
    v.trades = [
      trade({ id: 7, from: 'p1', to: 'p3', give: { spaces: [1], cash: 0, cards: 1 }, get: { spaces: [], cash: 0, cards: 0 } }),
      trade({ id: 8, from: 'p2', to: 'p1', give: { spaces: [3], cash: 20, cards: 0 }, get: { spaces: [], cash: 0, cards: 0 } }),
    ];
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const { dlg, sendFn, onCounter } = panel(v, { flashId: 8 });
    const offers = dlg.querySelectorAll('li.bt-offer');
    expect(offers[0].getAttribute('data-t')).toBe('8');
    expect(offers[0].className).toBe('bt-offer in flash');
    expect(scroll).toHaveBeenCalled();
    expect(offers[0].textContent).toContain('★ You’d complete Old Quarter');
    expect(offers[0].textContent).toContain('$20');
    expect(offers[0].textContent).toContain('nothing');
    expect(offers[1].textContent).toContain('You offered Cara');
    expect(offers[1].textContent).toContain('🎟️ 1 escape card');
    expect(offers[1].textContent).not.toContain('escape cards');
    fireEvent.click(within(offers[0] as HTMLElement).getByRole('button', { name: 'Accept' }));
    expect(sendFn).toHaveBeenCalledWith({ type: 'accept', id: 8 });
    fireEvent.click(within(offers[0] as HTMLElement).getByRole('button', { name: 'Decline' }));
    expect(sendFn).toHaveBeenCalledWith({ type: 'reject', id: 8 });
    fireEvent.click(within(offers[0] as HTMLElement).getByRole('button', { name: 'Counter' }));
    expect(onCounter).toHaveBeenCalledWith(v.trades[1]);
    fireEvent.click(within(offers[1] as HTMLElement).getByRole('button', { name: 'Withdraw' }));
    expect(sendFn).toHaveBeenCalledWith({ type: 'cancel', id: 7 });
  });

  it('warns when the other side would complete a district; no accepting during an auction', () => {
    const s = state();
    own(s, 'p1', [1]);
    own(s, 'p2', [3]);
    s.phase = 'auction';
    const v = V(s);
    v.trades = [trade({ id: 3, from: 'p2', to: 'p1', give: { spaces: [], cash: 100, cards: 0 }, get: { spaces: [1], cash: 0, cards: 0 } })];
    const { dlg } = panel(v, { flashId: 99 });
    expect(dlg.textContent).toContain('⚠ Bob would complete Old Quarter');
    expect((within(dlg).getByRole('button', { name: 'Accept' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('an offer between others with nothing completing has no notes', () => {
    const v = V(state());
    v.trades = [trade({ from: 'p2', to: 'p3', give: { spaces: [], cash: 10, cards: 0 } })];
    const { dlg } = panel(v);
    expect(dlg.querySelector('.bt-o-note')).toBeNull();
    expect(dlg.textContent).toContain('You have no open offers');
    expect(dlg.textContent).toContain('Between other players');
  });
});

describe('DistrictsPanel', () => {
  it('tracks each set and opens a deed from a square', () => {
    const s = state();
    own(s, 'p1', [1, 3]);
    own(s, 'p1', [6]);
    const v = V(s);
    v.bank = { houses: 1, towers: 1 };
    const onOpen = vi.fn();
    const onClose = vi.fn();
    render(<DistrictsPanel v={v} me="p1" who={who} onOpen={onOpen} onClose={onClose} />);
    const dlg = screen.getByRole('dialog', { name: 'Districts' });
    const rows = dlg.querySelectorAll('.bt-trow');
    expect(rows).toHaveLength(GROUPS.length);
    expect(rows[0].querySelector('.gn')!.textContent).toBe('★ set');
    expect(rows[1].querySelector('.gn')!.textContent).toBe('1/3');
    expect(rows[2].querySelector('.gn')!.textContent).toBe('');
    expect(rows[8].textContent).toContain('Transit');
    expect(rows[9].textContent).toContain('Utilities');
    expect(dlg.textContent).toContain('The bank has 1 house and 1 tower left.');
    fireEvent.click(within(dlg).getByRole('button', { name: 'Spice Alley · for sale' }));
    expect(onOpen).toHaveBeenCalledWith(11);
  });

  it('pluralises the bank count and hides it when unlimited', () => {
    const v = V(state());
    v.bank = { houses: 30, towers: 12 };
    const { unmount } = render(<DistrictsPanel v={v} me="p1" who={who} onOpen={() => {}} onClose={() => {}} />);
    expect(screen.getByText('The bank has 30 houses and 12 towers left.')).toBeTruthy();
    unmount();
    v.bank = null;
    render(<DistrictsPanel v={v} me="p1" who={who} onOpen={() => {}} onClose={() => {}} />);
    expect(screen.queryByText(/The bank has/)).toBeNull();
  });
});

describe('TradeDialog', () => {
  const dialog = (v: BView, draft: Parameters<typeof TradeDialog>[0]['draft'], sendFn = send()) => {
    const onClose = vi.fn();
    const onSent = vi.fn();
    render(<TradeDialog v={v} me="p1" who={who} send={sendFn} draft={draft} onClose={onClose} onSent={onSent} />);
    return { onClose, onSent, sendFn, dlg: screen.getByRole('dialog', { name: /Trade with/ }) };
  };
  const empty = () => ({ spaces: [] as number[], cash: 0, cards: 0 });

  it('builds an offer: pick deeds, cash and escape cards; warns about completed districts', async () => {
    const s = state();
    own(s, 'p1', [1]);
    own(s, 'p1', [5], 0, true);
    own(s, 'p2', [3]);
    own(s, 'p1', [6, 8], 1);
    own(s, 'p1', [9], 0);
    s.players[0].freeCards = 2;
    s.players[1].cash = 120;
    const { dlg, sendFn, onSent } = dialog(V(s), { other: 'p2', give: empty(), get: empty() });
    expect(dlg.getAttribute('aria-label')).toBe('Trade with Bob');
    const send_ = within(dlg).getByRole('button', { name: 'Send offer' }) as HTMLButtonElement;
    expect(send_.disabled).toBe(true);
    expect(dlg.textContent).toContain('Nothing completes for them.');
    expect(dlg.textContent).toContain('Nothing completes for you.');

    const mud = within(dlg).getByRole('button', { name: /Mudlark Lane/ });
    fireEvent.click(mud);
    expect(bsfx.tick).toHaveBeenCalled();
    expect(mud.getAttribute('aria-pressed')).toBe('true');
    expect(dlg.textContent).toContain('⚠ Bob would complete Old Quarter and can start building.');
    fireEvent.click(mud);
    expect(mud.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(within(dlg).getByRole('button', { name: /Cobbler’s Row/ }));
    expect(dlg.textContent).toContain('★ You would complete Old Quarter.');

    const built = within(dlg).getByRole('button', { name: /Net Menders’ Wharf/ }) as HTMLButtonElement;
    expect(built.disabled).toBe(true);
    expect(built.textContent).toContain('has buildings');
    expect(within(dlg).getByRole('button', { name: /Tram Depot/ }).textContent).toContain('mortgaged');

    const [myCash, theirCash] = within(dlg).getAllByRole('spinbutton', { name: 'Cash' }) as HTMLInputElement[];
    const [more] = within(dlg).getAllByRole('button', { name: 'More cash' });
    fireEvent.click(more);
    fireEvent.click(more);
    expect(myCash.value).toBe('100');
    fireEvent.click(within(dlg).getAllByRole('button', { name: 'Less cash' })[0]);
    expect(myCash.value).toBe('50');
    fireEvent.change(theirCash, { target: { value: '9999' } });
    expect(theirCash.value).toBe('120');
    fireEvent.change(theirCash, { target: { value: 'abc' } });
    expect(theirCash.value).toBe('0');
    fireEvent.click(within(dlg).getAllByRole('button', { name: 'Less cash' })[1]);
    expect(theirCash.value).toBe('0');

    const cards = dlg.querySelector('label.bt-stepper input') as HTMLInputElement;
    fireEvent.change(cards, { target: { value: '5' } });
    expect(cards.value).toBe('2');
    fireEvent.change(cards, { target: { value: '' } });
    expect(cards.value).toBe('0');
    fireEvent.change(cards, { target: { value: '1' } });

    fireEvent.click(send_);
    await act(async () => {});
    expect(sendFn).toHaveBeenCalledWith({ type: 'propose', to: 'p2', give: { spaces: [], cash: 50, cards: 1 }, get: { spaces: [3], cash: 0, cards: 0 } });
    expect(bsfx.paper).toHaveBeenCalled();
    expect(onSent).toHaveBeenCalled();
  });

  it('a counter-offer says so; a refused send keeps the dialog; cancel and ✕ close it', async () => {
    const s = state();
    own(s, 'p2', [3]);
    const refuse = vi.fn().mockResolvedValue({ ok: false });
    const { dlg, onSent, onClose } = dialog(V(s), { other: 'p2', give: { spaces: [], cash: 30, cards: 0 }, get: { spaces: [3], cash: 0, cards: 0 }, replaces: 4 }, refuse);
    expect(dlg.textContent).toContain('Counter-offer to Bob');
    expect(dlg.textContent).toContain('No property');
    fireEvent.click(within(dlg).getByRole('button', { name: 'Send counter-offer' }));
    await act(async () => {});
    expect(refuse).toHaveBeenCalledWith({ type: 'propose', to: 'p2', give: { spaces: [], cash: 30, cards: 0 }, get: { spaces: [3], cash: 0, cards: 0 }, replaces: 4 });
    expect(onSent).not.toHaveBeenCalled();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(dlg).getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe('PlayerSheet and PickPartner', () => {
  it('another player: cash, spotlight, trade and their offers', () => {
    const s = state();
    const v = V(s);
    v.trades = [trade({ id: 1 }), trade({ id: 2 })];
    const fns = { onSpot: vi.fn(), onTrade: vi.fn(), onOffers: vi.fn(), onClose: vi.fn() };
    render(<PlayerSheet v={v} id="p2" me="p1" who={who} playing spot="p2" {...fns} />);
    const dlg = screen.getByRole('dialog', { name: 'Bob' });
    expect(dlg.textContent).toContain('worth $1,500');
    fireEvent.click(within(dlg).getByRole('button', { name: /Stop showing Bob’s properties/ }));
    fireEvent.click(within(dlg).getByRole('button', { name: '⇄ Trade with Bob' }));
    fireEvent.click(within(dlg).getByRole('button', { name: 'View 2 offers from Bob' }));
    fireEvent.click(within(dlg).getByRole('button', { name: 'Close' }));
    expect([fns.onSpot, fns.onTrade, fns.onOffers, fns.onClose].map((f) => f.mock.calls.length)).toEqual([1, 1, 1, 1]);
  });

  it('yourself, a bankrupt player, one offer', () => {
    const s = state();
    s.players[2].bankrupt = true;
    const v = V(s);
    const fns = { onSpot: vi.fn(), onTrade: vi.fn(), onOffers: vi.fn(), onClose: vi.fn() };
    const { unmount } = render(<PlayerSheet v={v} id="p1" me="p1" who={who} playing spot={null} {...fns} />);
    expect(screen.getByText('(you)')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Show your properties/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Trade with/ })).toBeNull();
    unmount();
    v.trades = [trade({ from: 'p3' })];
    const r = render(<PlayerSheet v={v} id="p3" me="p1" who={who} playing spot={null} {...fns} />);
    expect(screen.getByText('Bankrupt')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Trade with/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'View 1 offer from Cara' })).toBeTruthy();
    r.unmount();
    s.players[2].left = true;
    render(<PlayerSheet v={V(s)} id="p3" me="p1" who={who} playing spot={null} {...fns} />);
    expect(screen.getByText('Left')).toBeTruthy();
  });

  it('PickPartner lists everyone else still in', () => {
    const s = state();
    s.players[2].bankrupt = true;
    const onPick = vi.fn();
    const onClose = vi.fn();
    render(<PickPartner v={V(s)} me="p1" who={who} onPick={onPick} onClose={onClose} />);
    const dlg = screen.getByRole('dialog', { name: 'Trade with…' });
    expect(dlg.querySelectorAll('.bt-pickrow')).toHaveLength(1);
    fireEvent.click(within(dlg).getByRole('button', { name: /Bob/ }));
    expect(onPick).toHaveBeenCalledWith('p2');
    fireEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalled();
  });
});

describe('Standings', () => {
  const standings = (v: BView, me = 'p1') => {
    const onClose = vi.fn();
    const hostRef = vi.fn();
    render(<Standings v={v} me={me} who={who} onClose={onClose} hostRef={hostRef} />);
    return { onClose, hostRef, dlg: screen.getByRole('dialog', { name: 'Final standings' }) };
  };

  it('a podium by net worth, bankrupt players last; bars grow in', () => {
    vi.useFakeTimers();
    const s = state();
    s.phase = 'over';
    s.ended = 'last';
    s.players[0].cash = 100;
    s.players[1].cash = 900;
    s.players[2].bankrupt = true;
    const { dlg, onClose, hostRef } = standings(V(s));
    expect(hostRef).toHaveBeenCalled();
    expect(dlg.querySelector('h2')!.textContent).toBe('🏆 Bob wins');
    expect(dlg.textContent).toContain('Last tycoon standing');
    const cols = dlg.querySelectorAll('.col');
    // second, first, then the rest
    expect([...cols].map((c) => c.querySelector('.nm2')!.textContent)).toEqual(['You', 'Bob', 'Cara']);
    expect(cols[2].className).toBe('col out');
    expect(cols[2].textContent).toContain('out');
    expect(cols[1].querySelector('.place')!.textContent).toBe('🥇');
    expect((cols[0].querySelector('.bar') as HTMLElement).style.height).toBe('0px');
    act(() => void vi.advanceTimersByTime(60));
    expect((cols[1].querySelector('.bar') as HTMLElement).style.height).toBe('64%');
    expect((cols[2].querySelector('.bar') as HTMLElement).style.height).toBe('26%');
    fireEvent.click(within(dlg).getByRole('button', { name: 'See the board' }));
    expect(onClose).toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('explains a round limit, a time limit and other endings; you can win', () => {
    const s = state(['p1', 'p2', 'p3'], { limit: 'r20' });
    s.phase = 'over';
    s.ended = 'limit';
    s.players[0].cash = 5000;
    const a = standings(V(s));
    expect(a.dlg.querySelector('h2')!.textContent).toBe('🏆 You win');
    expect(a.dlg.textContent).toContain('20 rounds played · the richest player takes the town');
    cleanup();
    const t = state(['p1', 'p2'], { limit: 't30' });
    t.phase = 'over';
    t.ended = 'limit';
    expect(standings(V(t)).dlg.textContent).toContain('Time’s up · the richest player takes the town');
    cleanup();
    const e = state(['p1']);
    e.phase = 'over';
    e.ended = 'empty';
    e.players[0].bankrupt = true;
    const only = standings(V(e));
    expect(only.dlg.querySelector('h2')!.textContent).toBe('Game over');
    expect(only.dlg.querySelector('.sub')!.textContent).toBe('Game over');
    expect(only.dlg.querySelectorAll('.col')).toHaveLength(1);
  });
});
