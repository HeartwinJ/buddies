import { describe, it, expect } from 'vitest';
import { startTurnClock, turnClockOf, withTurnTimer } from './turntimer.ts';
import {
  boomtown as G,
  clock,
  rentFor,
  netWorth,
  liquidValue,
  tradeable,
  SPACES,
  CARDS,
  JAIL,
  START_BONUS,
  JAIL_FINE,
  AUCTION_MS,
  BID_MS,
  MAX_TRADES_PER_PLAYER,
  unmortgageCost,
  type BState,
} from './boomtown.ts';
import { isError, type ActionReturn } from './types.ts';

let T = 1_000_000;
clock.now = () => T;

/** Dice queue: each value v becomes a random() in its sixth. Falls back to a fixed generator. */
let queue: number[] = [];
let seed = 3;
const rnd = () => {
  const v = queue.shift();
  if (v != null) return (v - 1) / 6 + 0.01;
  return (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
};
const dice = (...v: number[]) => (queue = [...v]);

const P = ['ann', 'ben', 'cat'];
const mk = (o: Record<string, string | number> = {}, players = P) =>
  G.setup({ players, options: { cash: 1500, limit: 'none', auctions: 'on', ...o }, random: rnd });
const act = (s: BState, p: string, a: unknown) => G.action(s, p, a as any, rnd);
const errOf = (r: ActionReturn<BState>) => (isError(r) ? r.error : null);
const good = (r: ActionReturn<BState>, m: string) => expect(errOf(r), m).toBeNull();
const bad = (r: ActionReturn<BState>, m: string, msg?: string) => {
  expect(isError(r), m).toBe(true);
  if (msg) expect(errOf(r), m).toBe(msg);
};
const P_ = (s: BState, id: string) => s.players.find((p) => p.id === id)!;
/** Put a known card on top of the deck. */
const top = (s: BState, id: string) => {
  s.deck = [id, ...s.deck.filter((x) => x !== id)];
};
const none = { spaces: [] as number[], cash: 0, cards: 0 };

describe('board', () => {
  it('32 spaces', () => expect(SPACES).toHaveLength(32));
  it('corners', () => {
    expect([SPACES[0].kind, SPACES[8].kind, SPACES[16].kind, SPACES[24].kind]).toEqual(['start', 'jail', 'park', 'gotojail']);
  });
  it('card ids unique', () => expect(new Set(CARDS.map((c) => c.id)).size).toBe(CARDS.length));
  it('every street has 6 rents', () => {
    for (const x of SPACES.filter((x) => x.kind === 'street')) expect(x.rents, x.name).toHaveLength(6);
  });
});

describe('setup / options', () => {
  it('start cash, position, options parsed', () => {
    const s = mk({ cash: 2000, limit: 'r15', auctions: 'off' });
    expect(s.players.every((p) => p.cash === 2000 && p.pos === 0), 'start cash and position').toBe(true);
    expect(s.opts, 'options parsed').toEqual({ startCash: 2000, auctions: false, limitRounds: 15, endsAt: null });
    expect(s.deck, 'deck full').toHaveLength(CARDS.length);
    expect(s.turn).toBe(0);
    expect(s.phase).toBe('roll');
  });
  it('time limit + invalid cash falls back', () => {
    const t = mk({ limit: 't30', cash: 12345 });
    expect(t.opts.endsAt).toBe(T + 30 * 60_000);
    expect(t.players[0].cash).toBe(1500);
  });
  it('missing limit means no limit', () => {
    const s = G.setup({ players: P, options: {}, random: rnd });
    expect(s.opts).toEqual({ startCash: 1500, auctions: true, limitRounds: null, endsAt: null });
  });
  it('meta player limits', () => {
    expect(G.meta.minPlayers).toBe(2);
    expect(G.meta.maxPlayers).toBe(6);
  });
});

describe('roll, buy, rent', () => {
  it('buy then pay rent', () => {
    const s = mk();
    bad(act(s, 'ben', { type: 'roll' }), 'not your turn', 'Not your turn');
    bad(act(s, 'ann', { type: 'end' }), 'must roll before ending', 'Roll first');
    dice(1, 2); // → 3 Cobbler's Row
    good(act(s, 'ann', { type: 'roll' }), 'ann rolls');
    expect(P_(s, 'ann').pos, 'lands on unowned street → buy').toBe(3);
    expect(s.phase).toBe('buy');
    expect(s.dice).toEqual([1, 2]);
    expect(s.rollSeq).toBe(1);
    bad(act(s, 'ann', { type: 'end' }), 'cannot end while buying', 'Finish your move first');
    bad(act(s, 'ann', { type: 'roll' }), 'cannot roll while buying', 'You can’t roll now');
    bad(act(s, 'ben', { type: 'buy' }), 'only the mover buys', 'Nothing to buy');
    good(act(s, 'ann', { type: 'buy' }), 'buy');
    expect(s.props[3], 'owned, paid, done').toEqual({ owner: 'ann', level: 0, mortgaged: false });
    expect(P_(s, 'ann').cash).toBe(1440);
    expect(s.phase).toBe('done');
    good(act(s, 'ann', { type: 'end' }), 'end turn');
    expect(s.turn, 'ben’s turn').toBe(1);
    expect(s.phase).toBe('roll');
    dice(2, 1);
    good(act(s, 'ben', { type: 'roll' }), 'ben rolls');
    expect(P_(s, 'ben').cash, 'rent 4 paid to ann').toBe(1500 - 4);
    expect(P_(s, 'ann').cash).toBe(1444);
    expect(s.phase, 'done after paying rent').toBe('done');
  });
  it('cannot buy without enough cash', () => {
    const s = mk();
    P_(s, 'ann').cash = 10;
    dice(1, 2);
    act(s, 'ann', { type: 'roll' });
    bad(act(s, 'ann', { type: 'buy' }), 'not enough cash', 'Not enough cash');
    expect(s.phase).toBe('buy');
  });
  it('landing on your own or a mortgaged property costs nothing', () => {
    const s = mk();
    s.props[3] = { owner: 'ann', level: 0, mortgaged: false };
    dice(1, 2);
    act(s, 'ann', { type: 'roll' });
    expect(P_(s, 'ann').cash).toBe(1500);
    expect(s.phase).toBe('done');
    act(s, 'ann', { type: 'end' });
    s.props[3] = { owner: 'ann', level: 0, mortgaged: true };
    dice(1, 2);
    act(s, 'ben', { type: 'roll' });
    expect(P_(s, 'ben').cash).toBe(1500);
    expect(s.log.at(-1)!.parts.join('')).toContain('mortgaged, no rent');
  });
  it('tax space charges the bank', () => {
    const s = mk();
    P_(s, 'ann').pos = 26;
    dice(1, 2); // → 29 Council Rates
    act(s, 'ann', { type: 'roll' });
    expect(P_(s, 'ann').cash).toBe(1400);
  });
});

describe('doubles and lock-up', () => {
  it('third double → Lock-up, turn over', () => {
    const s = mk({ auctions: 'off' });
    dice(3, 3); // → 6 Lighthouse Steps
    good(act(s, 'ann', { type: 'roll' }), 'doubles');
    good(act(s, 'ann', { type: 'decline' }), 'decline (no auction)');
    expect(s.phase, 'doubles → roll again').toBe('roll');
    expect(s.turn).toBe(0);
    dice(2, 2); // → 10 Windmill Power
    act(s, 'ann', { type: 'roll' });
    act(s, 'ann', { type: 'decline' });
    dice(1, 1); // third double
    act(s, 'ann', { type: 'roll' });
    expect(P_(s, 'ann').jailed, 'third double → Lock-up, turn over').toBe(true);
    expect(P_(s, 'ann').pos).toBe(JAIL);
    expect(s.phase).toBe('done');
  });
  it('failed escapes; third failure pays fine and moves', () => {
    const s = mk();
    const a = P_(s, 'ann');
    a.pos = JAIL;
    a.jailed = true;
    dice(1, 2);
    act(s, 'ann', { type: 'roll' });
    expect([a.jailed, a.pos, a.jailTurns, s.phase], 'failed escape stays').toEqual([true, JAIL, 1, 'done']);
    s.phase = 'roll';
    dice(1, 2);
    act(s, 'ann', { type: 'roll' });
    s.phase = 'roll';
    dice(1, 2);
    act(s, 'ann', { type: 'roll' });
    expect([a.jailed, a.pos, a.cash], 'third failure pays fine and moves').toEqual([false, 11, 1500 - JAIL_FINE]);
    expect(s.phase, 'then resolves landing').toBe('buy');
  });
  it('doubles escape, no extra roll', () => {
    const t = mk();
    const b = P_(t, 'ann');
    b.pos = JAIL;
    b.jailed = true;
    dice(4, 4);
    act(t, 'ann', { type: 'roll' });
    expect([b.jailed, b.pos, t.phase]).toEqual([false, 16, 'done']);
  });
  it('pay fine / use card', () => {
    const u = mk();
    const c = P_(u, 'ann');
    c.pos = JAIL;
    c.jailed = true;
    bad(act(u, 'ann', { type: 'useCard' }), 'no card to use', 'You have no escape card');
    good(act(u, 'ann', { type: 'payJail' }), 'pay fine');
    expect([c.jailed, c.cash, u.phase], 'paid out, still rolls').toEqual([false, 1500 - JAIL_FINE, 'roll']);
    bad(act(u, 'ann', { type: 'payJail' }), 'not jailed any more', 'You’re not in the Lock-up');

    const v = mk();
    const d = P_(v, 'ann');
    d.jailed = true;
    d.pos = JAIL;
    d.freeCards = 1;
    v.deck = v.deck.filter((x) => x !== 'free');
    good(act(v, 'ann', { type: 'useCard' }), 'use card');
    expect(d.jailed).toBe(false);
    expect(d.freeCards).toBe(0);
    expect(v.deck.at(-1), 'card goes back in the deck').toBe('free');

    const w = mk();
    const e = P_(w, 'ann');
    e.jailed = true;
    e.cash = 10;
    bad(act(w, 'ann', { type: 'payJail' }), 'cannot afford fine', 'Not enough cash');
    w.debts = [{ from: 'ann', to: null, amount: 5, reason: 'x' }];
    e.cash = 0;
    bad(act(w, 'ann', { type: 'payJail' }), 'debts first', 'Debts must be paid first');
  });
});

describe('pass start, go to lock-up space', () => {
  it('Payday bonus and Busted!', () => {
    const s = mk();
    const a = P_(s, 'ann');
    a.pos = 29;
    dice(2, 1);
    act(s, 'ann', { type: 'roll' });
    expect(a.pos, 'landing on Payday collects bonus once').toBe(0);
    expect(a.cash).toBe(1500 + START_BONUS);
    s.phase = 'roll';
    a.pos = 20;
    dice(1, 3);
    act(s, 'ann', { type: 'roll' });
    expect(a.jailed, 'Busted! sends to Lock-up').toBe(true);
    expect(a.pos).toBe(JAIL);
  });
});

describe('rents', () => {
  const s = mk();
  const own = (i: number, owner = 'ann', level = 0, mortgaged = false) => (s.props[i] = { owner, level, mortgaged });
  it('district double, houses, transit, utility, mortgaged', () => {
    expect(rentFor(s, 1, 7), 'unowned').toBe(0);
    own(1);
    expect(rentFor(s, 1, 7), 'base rent').toBe(2);
    own(3);
    expect(rentFor(s, 1, 7), 'full district doubles base rent').toBe(4);
    s.props[1].level = 2;
    expect(rentFor(s, 1, 7), 'two houses rent').toBe(30);
    s.props[1].level = 5;
    expect(rentFor(s, 1, 7), 'tower rent').toBe(250);
    own(4);
    expect(rentFor(s, 4, 7), 'one transit 25').toBe(25);
    own(13);
    own(21);
    expect(rentFor(s, 4, 7), 'three transits 100').toBe(100);
    own(10);
    expect(rentFor(s, 10, 9), 'utility 4× dice').toBe(36);
    own(27);
    expect(rentFor(s, 10, 9), 'both utilities 10× dice').toBe(90);
    s.props[27].mortgaged = true;
    expect(rentFor(s, 27, 9), 'mortgaged: no rent').toBe(0);
  });
});

describe('building / selling / mortgaging', () => {
  it('build evenly, sell evenly, mortgage, unmortgage, towers', () => {
    const s = mk();
    const a = P_(s, 'ann');
    bad(act(s, 'ann', { type: 'build', space: 1 }), 'cannot build on unowned', 'You don’t own that');
    s.props[1] = { owner: 'ann', level: 0, mortgaged: false };
    bad(act(s, 'ann', { type: 'build', space: 1 }), 'need whole district', 'You need all of Old Quarter first');
    s.props[3] = { owner: 'ann', level: 0, mortgaged: false };
    good(act(s, 'ann', { type: 'build', space: 1 }), 'build house');
    bad(act(s, 'ann', { type: 'build', space: 1 }), 'must build evenly', 'Build evenly across the district');
    good(act(s, 'ann', { type: 'build', space: 3 }), 'build on the other');
    expect([a.cash, s.props[1].level, s.props[3].level], 'paid 2×50').toEqual([1400, 1, 1]);
    bad(act(s, 'ann', { type: 'mortgage', space: 1 }), 'cannot mortgage with buildings in district', 'Sell the buildings in this district first');
    bad(act(s, 'ben', { type: 'sell', space: 1 }), 'cannot sell someone else’s', 'You don’t own that');
    good(act(s, 'ann', { type: 'sell', space: 1 }), 'sell house');
    bad(act(s, 'ann', { type: 'sell', space: 1 }), 'sell evenly (nothing left there)', 'No buildings there');
    good(act(s, 'ann', { type: 'sell', space: 3 }), 'sell other');
    expect(a.cash, 'half back').toBe(1450);
    good(act(s, 'ann', { type: 'mortgage', space: 1 }), 'mortgage');
    expect(a.cash, 'mortgage value 30').toBe(1480);
    expect(s.props[1].mortgaged).toBe(true);
    bad(act(s, 'ann', { type: 'mortgage', space: 1 }), 'already mortgaged', 'Already mortgaged');
    bad(act(s, 'ann', { type: 'build', space: 3 }), 'cannot build with mortgaged street in district', 'Buy back the mortgaged streets in this district first');
    good(act(s, 'ann', { type: 'unmortgage', space: 1 }), 'unmortgage');
    expect(unmortgageCost(1), 'unmortgage costs +10%').toBe(33);
    expect(a.cash).toBe(1480 - 33);
    bad(act(s, 'ann', { type: 'unmortgage', space: 1 }), 'not mortgaged', 'Not mortgaged');
    for (let k = 0; k < 5; k++) {
      act(s, 'ann', { type: 'build', space: 1 });
      act(s, 'ann', { type: 'build', space: 3 });
    }
    expect([s.props[1].level, s.props[3].level], 'towers').toEqual([5, 5]);
    expect(s.log.some((e) => e.parts.join('').includes('built a tower'))).toBe(true);
    bad(act(s, 'ann', { type: 'build', space: 1 }), 'nothing above a tower', 'Already has a tower');
    expect(netWorth(s, 'ann'), 'net worth counts buildings at cost').toBe(a.cash + 60 + 60 + 10 * 50);
    s.props[3].level = 4;
    bad(act(s, 'ann', { type: 'sell', space: 3 }), 'sell evenly across', 'Sell evenly across the district');
  });
  it('other build / mortgage errors', () => {
    const s = mk();
    s.props[4] = { owner: 'ann', level: 0, mortgaged: false };
    bad(act(s, 'ann', { type: 'build', space: 4 }), 'transit', 'You can only build on streets');
    bad(act(s, 'ann', { type: 'build', space: 0 }), 'start', 'Not a property');
    bad(act(s, 'ann', { type: 'build', space: '1' }), 'string space', 'Not a property');
    s.props[1] = { owner: 'ann', level: 0, mortgaged: false };
    s.props[3] = { owner: 'ann', level: 0, mortgaged: false };
    P_(s, 'ann').cash = 10;
    bad(act(s, 'ann', { type: 'build', space: 1 }), 'cannot afford house', 'Not enough cash');
    s.props[4].mortgaged = true;
    bad(act(s, 'ann', { type: 'unmortgage', space: 4 }), 'cannot afford unmortgage', 'Not enough cash');
    s.debts = [{ from: 'ann', to: null, amount: 500, reason: 'x' }];
    bad(act(s, 'ann', { type: 'build', space: 1 }), 'in debt', 'Pay your debts first');
    bad(act(s, 'ann', { type: 'unmortgage', space: 4 }), 'in debt', 'Pay your debts first');
  });
  it('nothing but bidding during an auction', () => {
    const s = mk();
    s.props[1] = { owner: 'ben', level: 1, mortgaged: false };
    s.props[3] = { owner: 'ben', level: 1, mortgaged: false };
    s.props[4] = { owner: 'ben', level: 0, mortgaged: true };
    dice(1, 4); // → 5
    act(s, 'ann', { type: 'roll' });
    act(s, 'ann', { type: 'decline' });
    expect(s.phase).toBe('auction');
    for (const type of ['build', 'sell', 'mortgage', 'unmortgage']) {
      bad(act(s, 'ben', { type, space: 1 }), type, 'Wait for the auction to finish');
    }
    expect(G.turnTimer!.waiting(s), 'turn timer idle during auction').toBeNull();
  });
});

describe('cards', () => {
  it('escape card kept out of the deck; doubles still roll again', () => {
    const s = mk();
    top(s, 'free');
    dice(1, 1);
    act(s, 'ann', { type: 'roll' });
    expect(P_(s, 'ann').freeCards).toBe(1);
    expect(s.deck).not.toContain('free');
    expect(s.card?.id, 'card shown').toBe('free');
    expect(s.phase).toBe('roll');
  });
  it('birthday collects from everyone; card goes to bottom', () => {
    const t = mk();
    top(t, 'birthday');
    dice(1, 1);
    act(t, 'ann', { type: 'roll' });
    expect(P_(t, 'ann').cash).toBe(1520);
    expect(P_(t, 'ben').cash).toBe(1490);
    expect(t.deck.at(-1)).toBe('birthday');
  });
  it('back 3 then lands', () => {
    const u = mk();
    top(u, 'keys');
    P_(u, 'ann').pos = 16;
    dice(1, 1);
    act(u, 'ann', { type: 'roll' });
    expect(P_(u, 'ann').pos).toBe(15);
    expect(u.phase).toBe('buy');
  });
  it('nearest transit', () => {
    const v = mk();
    top(v, 'ride');
    P_(v, 'ann').pos = 16;
    dice(1, 1);
    act(v, 'ann', { type: 'roll' });
    expect(P_(v, 'ann').pos).toBe(21);
  });
  it('advance wraps past Payday and collects', () => {
    const w = mk();
    top(w, 'fair');
    P_(w, 'ann').pos = 16;
    dice(1, 1);
    act(w, 'ann', { type: 'roll' });
    expect(P_(w, 'ann').pos).toBe(16);
    expect(P_(w, 'ann').cash).toBe(1700);
  });
  it('inspection per house / tower', () => {
    const x = mk();
    top(x, 'inspect');
    x.props[1] = { owner: 'ann', level: 5, mortgaged: false };
    x.props[3] = { owner: 'ann', level: 4, mortgaged: false };
    x.props[4] = { owner: 'ben', level: 0, mortgaged: false };
    dice(1, 1);
    act(x, 'ann', { type: 'roll' });
    expect(P_(x, 'ann').cash).toBe(1500 - 100 - 4 * 25);
  });
  it('inspection with no buildings costs nothing', () => {
    const x = mk();
    top(x, 'inspect');
    dice(1, 1);
    act(x, 'ann', { type: 'roll' });
    expect(P_(x, 'ann').cash).toBe(1500);
  });
  it('gain / pay / jail / payday / dream / council cards', () => {
    const cases: [string, (s: BState) => void][] = [
      ['bakeoff', (s) => expect(P_(s, 'ann').cash).toBe(1600)],
      ['pipe', (s) => expect(P_(s, 'ann').cash).toBe(1400)],
      ['jail', (s) => {
        expect(P_(s, 'ann').jailed).toBe(true);
        expect(s.phase, 'jail cancels the double').toBe('done');
      }],
      ['payday', (s) => {
        expect(P_(s, 'ann').pos).toBe(0);
        expect(P_(s, 'ann').cash).toBe(1500 + START_BONUS);
      }],
      ['dream', (s) => {
        expect(P_(s, 'ann').pos).toBe(31);
        expect(s.phase).toBe('buy');
      }],
      ['council', (s) => {
        expect(P_(s, 'ann').cash).toBe(1450);
        expect(P_(s, 'ben').cash).toBe(1525);
        expect(P_(s, 'cat').cash).toBe(1525);
      }],
    ];
    for (const [id, check] of cases) {
      const s = mk();
      top(s, id);
      dice(1, 1);
      act(s, 'ann', { type: 'roll' });
      expect(s.card?.id, id).toBe(id);
      check(s);
    }
  });
  it('empty deck: Headlines does nothing', () => {
    const s = mk();
    s.deck = [];
    dice(1, 1);
    act(s, 'ann', { type: 'roll' });
    expect(s.card).toBeNull();
    expect(P_(s, 'ann').cash).toBe(1500);
  });
});

describe('debts and bankruptcy', () => {
  it('rent queued as debt; bankruptcy hands everything to the creditor', () => {
    const s = mk();
    s.props[31] = { owner: 'ben', level: 5, mortgaged: false };
    s.props[30] = { owner: 'ben', level: 5, mortgaged: false };
    s.props[1] = { owner: 'ann', level: 0, mortgaged: false };
    const a = P_(s, 'ann');
    a.pos = 28;
    dice(1, 2);
    act(s, 'ann', { type: 'roll' });
    expect(s.debts, 'rent queued as debt').toHaveLength(1);
    expect(s.debts[0].amount).toBe(2000);
    expect(a.cash).toBe(1500);
    bad(act(s, 'ann', { type: 'end' }), 'cannot end with a debt', 'Debts must be paid first');
    bad(act(s, 'ann', { type: 'build', space: 1 }), 'cannot build in debt', 'Pay your debts first');
    expect(liquidValue(s, 'ann'), 'liquid value').toBe(1530);
    expect(liquidValue(s, 'nobody')).toBe(0);
    good(act(s, 'ann', { type: 'mortgage', space: 1 }), 'mortgage to raise cash');
    expect(s.debts, 'still short').toHaveLength(1);
    expect(G.turnTimer!.waiting(s)).toEqual({ player: 'ann', key: 'debt:ann:ben:2000:rent for Crown Heights' });
    good(act(s, 'ann', { type: 'bankrupt' }), 'declare bankruptcy');
    const b = P_(s, 'ben');
    expect(a.bankrupt, 'creditor gets cash + mortgaged property').toBe(true);
    expect(b.cash).toBe(1500 + 1530);
    expect(s.props[1]).toEqual({ owner: 'ben', level: 0, mortgaged: true });
    expect([s.turn, s.phase, s.debts.length], 'turn passes on').toEqual([1, 'roll', 0]);
    expect(G.result(s), 'game continues with two left').toBeNull();
    expect(netWorth(s, 'ann')).toBe(0);
    bad(act(s, 'ann', { type: 'roll' }), 'bankrupt player is out', 'You’re not in this game');
  });
  it('a debt that can be raised is paid automatically', () => {
    const t = mk();
    t.props[31] = { owner: 'ben', level: 1, mortgaged: false };
    t.props[5] = { owner: 'ann', level: 0, mortgaged: false };
    const c = P_(t, 'ann');
    c.cash = 150;
    c.pos = 28;
    dice(1, 2);
    act(t, 'ann', { type: 'roll' });
    expect(t.debts, 'short by 50').toHaveLength(1);
    act(t, 'ann', { type: 'mortgage', space: 5 });
    expect(t.debts, 'paid once cash raised').toHaveLength(0);
    expect(c.cash).toBe(0);
    expect(P_(t, 'ben').cash).toBe(1700);
    good(act(t, 'ann', { type: 'end' }), 'can end after paying');
  });
  it('two players: bankruptcy ends the game', () => {
    const u = mk({}, ['ann', 'ben']);
    good(act(u, 'ben', { type: 'bankrupt' }), 'ben resigns');
    expect(u.phase).toBe('over');
    expect(G.result(u), 'last player standing wins').toEqual({ winners: ['ann'], summary: 'Last tycoon standing' });
    bad(act(u, 'ann', { type: 'roll' }), 'game over', 'The game is over');
    expect(G.turnTimer!.waiting(u)).toBeNull();
  });
  it('bankrupt to the bank returns property and escape cards', () => {
    const s = mk();
    s.props[1] = { owner: 'ben', level: 2, mortgaged: false };
    s.props[3] = { owner: 'ben', level: 2, mortgaged: false };
    P_(s, 'ben').freeCards = 1;
    s.deck = s.deck.filter((x) => x !== 'free');
    good(act(s, 'ben', { type: 'bankrupt' }), 'resign with no debt');
    expect(s.props[1]).toBeUndefined();
    expect(s.props[3]).toBeUndefined();
    expect(s.deck).toContain('free');
    expect(P_(s, 'ben')).toMatchObject({ bankrupt: true, cash: 0, freeCards: 0 });
  });
  it('a later debtor must wait for earlier debts', () => {
    const s = mk();
    s.debts = [
      { from: 'ann', to: null, amount: 5000, reason: 'a' },
      { from: 'ben', to: null, amount: 5000, reason: 'b' },
    ];
    bad(act(s, 'ben', { type: 'bankrupt' }), 'wait', 'Wait for earlier debts to be settled');
    bad(act(s, 'ann', { type: 'roll' }), 'roll in debt', 'Debts must be paid first');
    good(act(s, 'ann', { type: 'bankrupt' }), 'ann goes');
    expect(s.debts.map((d) => d.from)).toEqual(['ben']);
  });
  it('a debt owed to a bankrupt player goes to the bank; debts of bankrupt players are dropped', () => {
    const s = mk();
    s.debts = [{ from: 'cat', to: 'ben', amount: 5000, reason: 'x' }];
    good(act(s, 'ben', { type: 'bankrupt' }), 'creditor resigns');
    expect(s.debts).toEqual([{ from: 'cat', to: null, amount: 5000, reason: 'x' }]);
    P_(s, 'cat').cash = 6000;
    s.props[4] = { owner: 'cat', level: 0, mortgaged: false };
    good(act(s, 'cat', { type: 'mortgage', space: 4 }), 'any successful action settles debts');
    expect(s.debts).toEqual([]);
    expect(P_(s, 'cat').cash).toBe(6000 + 100 - 5000);
    // A queued debt whose debtor has gone bankrupt is skipped.
    s.debts = [{ from: 'ben', to: null, amount: 5, reason: 'stale' }];
    good(act(s, 'cat', { type: 'unmortgage', space: 4 }), 'settle again');
    expect(s.debts).toEqual([]);
  });
});

describe('auctions', () => {
  it('bids, passes, winner pays', () => {
    const s = mk();
    dice(1, 2);
    act(s, 'ann', { type: 'roll' });
    bad(act(s, 'ann', { type: 'bid', amount: 10 }), 'no auction yet', 'No auction running');
    bad(act(s, 'ann', { type: 'pass' }), 'no auction yet', 'No auction running');
    bad(act(s, 'ben', { type: 'decline' }), 'only the mover declines', 'Nothing to decline');
    good(act(s, 'ann', { type: 'decline' }), 'decline → auction');
    expect(s.phase, 'auction timer').toBe('auction');
    expect(G.nextTick!(s)).toBe(T + AUCTION_MS);
    bad(act(s, 'ann', { type: 'end' }), 'cannot end during auction', 'Finish your move first');
    good(act(s, 'ben', { type: 'bid', amount: 10 }), 'ben bids 10');
    expect(s.auction!.deadline, 'bid keeps at least BID_MS').toBe(Math.max(T + AUCTION_MS, T + BID_MS));
    bad(act(s, 'cat', { type: 'bid', amount: 10 }), 'must outbid', 'Bid more than $10');
    bad(act(s, 'cat', { type: 'bid', amount: 10.5 }), 'integer', 'Bid more than $10');
    bad(act(s, 'cat', { type: 'bid', amount: 5000 }), 'cannot bid more than cash', 'Not enough cash');
    good(act(s, 'cat', { type: 'bid', amount: 25 }), 'cat bids 25');
    bad(act(s, 'cat', { type: 'pass' }), 'high bidder cannot pass', 'You’re the highest bidder');
    good(act(s, 'ann', { type: 'pass' }), 'ann passes');
    bad(act(s, 'ann', { type: 'bid', amount: 30 }), 'passed', 'You passed');
    good(act(s, 'ben', { type: 'pass' }), 'ben passes → auction ends');
    expect(s.props[3]?.owner, 'cat wins at 25').toBe('cat');
    expect(P_(s, 'cat').cash).toBe(1475);
    expect(s.phase).toBe('done');
    expect(G.nextTick!(s)).toBeNull();
  });
  it('auction ends on timer', () => {
    const t = mk();
    dice(1, 2);
    act(t, 'ann', { type: 'roll' });
    act(t, 'ann', { type: 'decline' });
    act(t, 'ben', { type: 'bid', amount: 40 });
    expect(errOf(G.tick!(t, G.nextTick!(t)! - 1, rnd))).toBe('Not yet');
    T = G.nextTick!(t)!;
    good(G.tick!(t, T, rnd), 'auction ends on timer');
    expect(t.props[3]?.owner, 'timer winner').toBe('ben');
    expect(t.phase).toBe('done');
    expect(errOf(G.tick!(t, T, rnd))).toBe('No timer');
  });
  it('nobody bids → nobody buys', () => {
    const t = mk();
    dice(1, 2);
    act(t, 'ann', { type: 'roll' });
    act(t, 'ann', { type: 'decline' });
    for (const p of P) act(t, p, { type: 'pass' });
    expect(t.props[3]).toBeUndefined();
    expect(t.phase).toBe('done');
    expect(t.log.at(-1)!.parts.join('')).toContain('Nobody bought');
  });
  it('a high bidder who goes bankrupt loses the bid', () => {
    const t = mk();
    dice(1, 2);
    act(t, 'ann', { type: 'roll' });
    act(t, 'ann', { type: 'decline' });
    act(t, 'ben', { type: 'bid', amount: 40 });
    act(t, 'cat', { type: 'pass' });
    good(act(t, 'ben', { type: 'bankrupt' }), 'bidder resigns');
    expect(t.auction).toMatchObject({ bid: 0, bidder: null });
    expect(t.phase).toBe('auction');
  });
  it('doubles before an auction → roll again after it', () => {
    const t = mk();
    dice(2, 2); // → 4 Tram Depot
    act(t, 'ann', { type: 'roll' });
    act(t, 'ann', { type: 'decline' });
    for (const p of P) act(t, p, { type: 'pass' });
    expect(t.phase).toBe('roll');
  });
});

describe('trades', () => {
  it('propose, see, accept; stale offers dropped', () => {
    const s = mk();
    s.props[1] = { owner: 'ann', level: 0, mortgaged: false };
    s.props[3] = { owner: 'ben', level: 0, mortgaged: false };
    s.props[4] = { owner: 'ben', level: 0, mortgaged: false };
    bad(act(s, 'ann', { type: 'propose', to: 'ben', give: { spaces: [3], cash: 0, cards: 0 }, get: none }), 'cannot offer what you don’t own', 'That trade isn’t possible');
    bad(act(s, 'ann', { type: 'propose', to: 'ben', give: none, get: none }), 'empty offer', 'Add something to the offer');
    bad(act(s, 'ann', { type: 'propose', to: 'ben', give: { spaces: [], cash: 9999, cards: 0 }, get: { spaces: [3], cash: 0, cards: 0 } }), 'not enough cash');
    good(act(s, 'ann', { type: 'propose', to: 'ben', give: { spaces: [1], cash: 100, cards: 0 }, get: { spaces: [3], cash: 0, cards: 0 } }), 'ann offers');
    const id = s.trades[0].id;
    expect(G.view(s, 'cat').trades, 'others don’t see the offer').toEqual([]);
    expect(G.view(s, 'cat').otherTrades).toBe(1);
    expect(G.view(s, null).trades, 'spectators don’t see the offer').toEqual([]);
    expect(G.view(s, 'ben').trades, 'recipient sees it').toHaveLength(1);
    bad(act(s, 'ann', { type: 'accept', id }), 'proposer cannot accept', 'That offer isn’t for you');
    good(act(s, 'ben', { type: 'accept', id }), 'ben accepts');
    expect([s.props[1].owner, s.props[3].owner, P_(s, 'ann').cash, P_(s, 'ben').cash], 'trade done').toEqual(['ben', 'ann', 1400, 1600]);
    expect(s.trades, 'trade removed').toEqual([]);
    bad(act(s, 'ben', { type: 'accept', id }), 'gone', 'That offer is gone');

    good(act(s, 'cat', { type: 'propose', to: 'ben', give: { spaces: [], cash: 50, cards: 0 }, get: { spaces: [4], cash: 0, cards: 0 } }), 'cat offers for transit');
    good(act(s, 'ann', { type: 'propose', to: 'ben', give: { spaces: [], cash: 60, cards: 0 }, get: { spaces: [4], cash: 0, cards: 0 } }), 'ann offers too');
    good(act(s, 'ben', { type: 'accept', id: s.trades[1].id }), 'ben accepts ann');
    expect(s.trades, 'cat’s now-impossible offer dropped').toEqual([]);
  });
  it('buildings block trading in that district; cash swap and reject', () => {
    const t = mk();
    t.props[1] = { owner: 'ann', level: 1, mortgaged: false };
    t.props[3] = { owner: 'ann', level: 0, mortgaged: false };
    expect(tradeable(t, 3)).toBe(false);
    expect(tradeable(t, 4)).toBe(true);
    bad(act(t, 'ann', { type: 'propose', to: 'ben', give: { spaces: [3], cash: 0, cards: 0 }, get: { spaces: [], cash: 10, cards: 0 } }), 'district with buildings can’t be traded');
    good(act(t, 'ann', { type: 'propose', to: 'ben', give: { spaces: [], cash: 10, cards: 0 }, get: { spaces: [], cash: 20, cards: 0 } }), 'cash swap');
    good(act(t, 'ben', { type: 'reject', id: t.trades[0].id }), 'reject');
    expect(t.trades, 'rejected').toEqual([]);
  });
  it('cancel, recipient checks, limits and bundle validation', () => {
    const s = mk();
    P_(s, 'ann').freeCards = 1;
    const offer = (to: string, give: unknown, get: unknown = none) => act(s, 'ann', { type: 'propose', to, give, get });
    bad(offer('ann', { spaces: [], cash: 1, cards: 0 }), 'self', 'Pick another player');
    bad(offer('zed', { spaces: [], cash: 1, cards: 0 }), 'unknown', 'Pick another player');
    bad(offer('ben', null), 'null bundle', 'That trade isn’t possible');
    bad(offer('ben', { spaces: 'x', cash: 0, cards: 0 }), 'bad spaces');
    bad(offer('ben', { spaces: [], cash: -1, cards: 0 }), 'negative cash');
    bad(offer('ben', { spaces: [], cash: 0, cards: 2 }), 'too many cards');
    bad(offer('ben', { spaces: [0], cash: 0, cards: 0 }), 'not ownable');
    s.props[4] = { owner: 'ann', level: 0, mortgaged: false };
    bad(offer('ben', { spaces: [4, 4], cash: 0, cards: 0 }), 'duplicate spaces');
    good(offer('ben', { spaces: [], cash: 0, cards: 1 }), 'card offer');
    const id = s.trades[0].id;
    bad(act(s, 'ben', { type: 'cancel', id }), 'not yours', 'Not your offer');
    good(act(s, 'ann', { type: 'cancel', id }), 'cancel');
    expect(s.trades).toEqual([]);
    for (let k = 0; k < MAX_TRADES_PER_PLAYER; k++) good(offer('ben', { spaces: [], cash: k + 1, cards: 0 }), `offer ${k}`);
    bad(offer('ben', { spaces: [], cash: 9, cards: 0 }), 'too many', 'Too many open offers');
    // Escape card trade
    s.trades = [];
    good(offer('cat', { spaces: [4], cash: 0, cards: 1 }), 'card + transit');
    good(act(s, 'cat', { type: 'accept', id: s.trades[0].id }), 'accept');
    expect(P_(s, 'cat').freeCards).toBe(1);
    expect(s.props[4].owner).toBe('cat');
  });
  it('trading cash away while in debt is refused; accept waits for auctions', () => {
    const s = mk();
    s.debts = [{ from: 'ann', to: null, amount: 5000, reason: 'x' }];
    bad(act(s, 'ann', { type: 'propose', to: 'ben', give: { spaces: [], cash: 5, cards: 0 }, get: none }), 'debt', 'Pay your debts before trading cash away');
    const t = mk();
    good(act(t, 'ben', { type: 'propose', to: 'cat', give: { spaces: [], cash: 5, cards: 0 }, get: none }), 'offer');
    dice(1, 2);
    act(t, 'ann', { type: 'roll' });
    act(t, 'ann', { type: 'decline' });
    bad(act(t, 'cat', { type: 'accept', id: t.trades[0].id }), 'auction', 'Wait for the auction to finish');
    expect(t.trades, 'offer kept').toHaveLength(1);
    // An offer that became impossible is refused at accept time.
    const u = mk();
    good(act(u, 'ben', { type: 'propose', to: 'cat', give: { spaces: [], cash: 5, cards: 0 }, get: none }), 'offer');
    P_(u, 'ben').cash = 0;
    bad(act(u, 'cat', { type: 'accept', id: u.trades[0].id }), 'stale', 'That trade is no longer possible');
  });
});

describe('limits', () => {
  it('round limit → richest wins', () => {
    const s = mk({ limit: 'r15' }, ['ann', 'ben']);
    s.round = 15;
    s.turn = 1;
    s.phase = 'done';
    P_(s, 'ann').cash = 2000;
    good(act(s, 'ben', { type: 'end' }), 'last turn of last round');
    const r = G.result(s);
    expect(s.phase).toBe('over');
    expect(r).toEqual({ winners: ['ann'], summary: '15 rounds played — richest: $2000 net worth' });
  });
  it('time limit ends the game when the round wraps', () => {
    const t = mk({ limit: 't30' }, ['ann', 'ben']);
    t.phase = 'done';
    good(act(t, 'ann', { type: 'end' }), 'mid-round: no check');
    T += 31 * 60_000;
    t.phase = 'done';
    good(act(t, 'ben', { type: 'end' }), 'round wraps after time is up');
    expect(t.phase).toBe('over');
    const r = G.result(t)!;
    expect(r.draw).toBeUndefined();
    expect(r.winners).toHaveLength(2);
    expect(r.summary).toBe('Time’s up — richest: $1500 net worth');
  });
  it('turn order skips bankrupt players', () => {
    const s = mk();
    P_(s, 'ben').bankrupt = true;
    s.phase = 'done';
    act(s, 'ann', { type: 'end' });
    expect(s.turn).toBe(2);
  });
});

describe('leaving', () => {
  it('leaver bankrupt to bank, turn passes; last one wins', () => {
    const s = mk();
    s.props[1] = { owner: 'ann', level: 0, mortgaged: false };
    const r = G.playerLeft!(s, 'ann');
    expect(isError(r)).toBe(false);
    expect(P_(s, 'ann').bankrupt).toBe(true);
    expect(P_(s, 'ann').left).toBe(true);
    expect(s.props[1]).toBeUndefined();
    expect(s.turn).toBe(1);
    expect(s.log.at(-1)!.parts.join('')).toContain('left');
    G.playerLeft!(s, 'ann');
    G.playerLeft!(s, 'nobody');
    G.playerLeft!(s, 'ben');
    expect(s.phase).toBe('over');
    expect(G.result(s)?.winners).toEqual(['cat']);
    G.playerLeft!(s, 'cat');
    expect(s.players.find((p) => p.id === 'cat')!.bankrupt, 'no changes after the end').toBe(false);
  });
  it('everyone left → draw', () => {
    const s = mk();
    s.phase = 'over';
    s.players.forEach((p) => (p.bankrupt = true));
    expect(G.result(s)).toEqual({ winners: [], draw: true, summary: 'Everyone left' });
  });
  it('result is null mid-game', () => expect(G.result(mk())).toBeNull());
});

describe('view', () => {
  it('deck order hidden; spectator view works', () => {
    const s = mk();
    const v = G.view(s, 'ann') as any;
    expect(v.deck, 'deck order hidden').toBeUndefined();
    expect(v.deckCount).toBe(CARDS.length);
    expect(G.view(s, null).worth.ann, 'spectator view works').toBe(1500);
    expect((G.view(s, null) as any).deck).toBeUndefined();
  });
});

describe('validation', () => {
  it('rejects unknown players and malformed actions', () => {
    const s = mk();
    bad(act(s, 'zed', { type: 'roll' }), 'outsider', 'You’re not in this game');
    bad(act(s, 'ann', null), 'null', 'Bad action');
    bad(act(s, 'ann', 'roll'), 'string', 'Bad action');
    bad(act(s, 'ann', { type: 'fly' }), 'unknown', 'Unknown action');
    bad(act(s, 'ann', { type: 'end' }), 'roll first', 'Roll first');
    s.phase = 'done';
    bad(act(s, 'ben', { type: 'end' }), 'not your turn', 'Not your turn');
    s.phase = 'buy';
    s.debts = [{ from: 'ben', to: null, amount: 1, reason: 'x' }];
    P_(s, 'ben').cash = 0;
    bad(act(s, 'ann', { type: 'buy' }), 'debts', 'Debts must be paid first');
    bad(act(s, 'ann', { type: 'decline' }), 'debts', 'Debts must be paid first');
    s.phase = 'done';
    bad(act(s, 'ann', { type: 'end' }), 'debts', 'Debts must be paid first');
  });
  it('log is capped at 40 entries', () => {
    const s = mk();
    s.props[1] = { owner: 'ann', level: 0, mortgaged: false };
    for (let k = 0; k < 30; k++) {
      act(s, 'ann', { type: 'mortgage', space: 1 });
      act(s, 'ann', { type: 'unmortgage', space: 1 });
    }
    expect(s.log).toHaveLength(40);
    expect(s.log.at(-1)!.n).toBe(s.logSeq);
  });
});

describe('random bot games', () => {
  it('run to the end without breaking invariants', () => {
    let games = 0;
    let busts = 0;
    for (let g = 0; g < 30; g++) {
      const s = mk({ cash: 1000, limit: g % 2 ? 'r25' : 'r40', auctions: g % 3 ? 'on' : 'off' }, ['a', 'b', 'c', 'd'].slice(0, 2 + (g % 3)));
      let steps = 0;
      while (s.phase !== 'over' && steps++ < 20000) {
        const debt = s.debts[0];
        if (debt) {
          const owned = Object.entries(s.props).filter(([, o]) => o.owner === debt.from);
          const sellable = owned.find(([, o]) => o.level > 0);
          const mort = owned.find(([, o]) => !o.mortgaged && !o.level);
          let r: ActionReturn<BState> | null = null;
          if (sellable) r = act(s, debt.from, { type: 'sell', space: Number(sellable[0]) });
          if ((!r || isError(r)) && mort) r = act(s, debt.from, { type: 'mortgage', space: Number(mort[0]) });
          if (!r || isError(r)) act(s, debt.from, { type: 'bankrupt' });
          continue;
        }
        if (s.auction) {
          const b = s.players.find((p) => !p.bankrupt && p.id !== s.auction!.bidder && !s.auction!.passed.includes(p.id))!;
          if (rnd() < 0.5 && b.cash > s.auction.bid + 10) act(s, b.id, { type: 'bid', amount: s.auction.bid + 10 });
          else act(s, b.id, { type: 'pass' });
          continue;
        }
        const p = s.players[s.turn];
        if (s.phase === 'roll') {
          if (p.jailed && p.cash > 200) act(s, p.id, { type: 'payJail' });
          for (const k of Object.keys(s.props)) if (rnd() < 0.3) act(s, p.id, { type: 'build', space: Number(k) });
          act(s, p.id, { type: 'roll' });
        } else if (s.phase === 'buy') {
          const r = act(s, p.id, { type: 'buy' });
          if (isError(r)) act(s, p.id, { type: 'decline' });
        } else if (s.phase === 'done') act(s, p.id, { type: 'end' });
        const tot = s.players.reduce((n, q) => n + q.cash, 0);
        expect(Number.isFinite(tot)).toBe(true);
        expect(s.players.some((q) => q.cash < 0), 'bad cash').toBe(false);
      }
      if (s.phase === 'over' && G.result(s)) games++;
      busts += s.players.filter((p) => p.bankrupt).length;
    }
    expect(games, '30 random games finish').toBe(30);
    expect(busts, 'random games include bankruptcies').toBeGreaterThan(0);
  });
});

describe('turn timer (option)', () => {
  const TT = withTurnTimer(G);
  it('rolls, declines, ends the turn on timeout', () => {
    const s = TT.setup({ players: P, options: { cash: 1500, limit: 'none', auctions: 'on', turnTimer: 30 }, random: rnd });
    const c = turnClockOf(s)!;
    expect(c.player, 'timer: ann is on the clock').toBe('ann');
    dice(1, 2);
    TT.tick!(s, c.deadline!, rnd);
    expect(P_(s, 'ann').pos, 'timer: out of time → rolled, declined the buy, auction runs on its own timer').toBe(3);
    expect(s.phase).toBe('auction');
    expect(c.player).toBeNull();
    TT.tick!(s, s.auction!.deadline, rnd);
    expect(s.phase, 'timer: after the auction ann is on the clock to end her turn').toBe('done');
    expect(c.player).toBe('ann');
    TT.tick!(s, c.deadline!, rnd);
    expect([s.turn, s.phase, c.player], 'timer: out of time → turn ended').toEqual([1, 'roll', 'ben']);
  });
  it('a debt that mortgaging can cover is paid; no bankruptcy', () => {
    const d = mk();
    P_(d, 'ann').cash = 10;
    d.props[31] = { owner: 'ann', level: 0, mortgaged: false };
    d.debts = [{ from: 'ann', to: 'ben', amount: 100, reason: 'rent' }];
    startTurnClock(TT, d, 30_000);
    expect(turnClockOf(d)!.player, 'timer: the debtor is on the clock').toBe('ann');
    dice(1, 2);
    TT.tick!(d, turnClockOf(d)!.deadline!, rnd);
    expect(P_(d, 'ann').bankrupt, 'timer: debt paid by mortgaging, not bankruptcy').toBe(false);
    expect(d.props[31].mortgaged).toBe(true);
    expect(P_(d, 'ben').cash).toBe(1600);
  });
  it('a debt covered by selling buildings', () => {
    const d = mk();
    P_(d, 'ann').cash = 0;
    d.props[1] = { owner: 'ann', level: 1, mortgaged: false };
    d.props[3] = { owner: 'ann', level: 1, mortgaged: false };
    d.debts = [{ from: 'ann', to: null, amount: 40, reason: 'tax' }];
    const r = G.turnTimer!.timeout(d, 'ann', rnd);
    expect(isError(r)).toBe(false);
    expect(P_(d, 'ann').bankrupt).toBe(false);
    expect(d.debts).toEqual([]);
  });
  it('a debt that can’t be covered → bankrupt, next player up', () => {
    const e = mk();
    P_(e, 'ann').cash = 10;
    e.props[1] = { owner: 'ann', level: 0, mortgaged: false };
    e.debts = [{ from: 'ann', to: null, amount: 500, reason: 'tax' }];
    startTurnClock(TT, e, 30_000);
    TT.tick!(e, turnClockOf(e)!.deadline!, rnd);
    expect(P_(e, 'ann').bankrupt).toBe(true);
    expect(turnClockOf(e)!.player).toBe('ben');
  });
  it('timeout for someone not being waited on does nothing', () => {
    const s = mk();
    expect(errOf(G.turnTimer!.timeout(s, 'ben', rnd))).toBe('Nothing to do');
    expect(G.turnTimer!.waiting(s)).toEqual({ player: 'ann', key: '0:roll:0' });
  });
});
