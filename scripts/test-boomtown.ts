// Unit tests for the Boomtown module (no server). Run: npx tsx scripts/test-boomtown.ts
import { startTurnClock, turnClockOf, withTurnTimer } from '../shared/games/turntimer.ts';
import {
  boomtown as G,
  clock,
  rentFor,
  netWorth,
  liquidValue,
  SPACES,
  CARDS,
  JAIL,
  START_BONUS,
  JAIL_FINE,
  AUCTION_MS,
  unmortgageCost,
  type BState,
} from '../shared/games/boomtown.ts';
import { isError, type ActionReturn } from '../shared/games/types.ts';

let failed = 0;
const ok = (c: unknown, m: string) => {
  if (c) console.log('ok -', m);
  else {
    failed++;
    console.error('FAIL -', m);
  }
};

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
const good = (r: ActionReturn<BState>, m: string) => ok(!isError(r), m + (isError(r) ? ` (${r.error})` : ''));
const bad = (r: ActionReturn<BState>, m: string) => ok(isError(r), m);
const P_ = (s: BState, id: string) => s.players.find((p) => p.id === id)!;
const idx = (name: string) => SPACES.findIndex((x) => x.name === name);
/** Put a known card on top of the deck. */
const top = (s: BState, id: string) => {
  s.deck = [id, ...s.deck.filter((x) => x !== id)];
};

// ---------- board ----------
ok(SPACES.length === 32, '32 spaces');
ok(SPACES[0].kind === 'start' && SPACES[8].kind === 'jail' && SPACES[16].kind === 'park' && SPACES[24].kind === 'gotojail', 'corners');
ok(new Set(CARDS.map((c) => c.id)).size === CARDS.length, 'card ids unique');
ok(SPACES.filter((x) => x.kind === 'street').every((x) => x.rents!.length === 6), 'every street has 6 rents');

// ---------- setup / options ----------
{
  const s = mk({ cash: 2000, limit: 'r15', auctions: 'off' });
  ok(s.players.every((p) => p.cash === 2000 && p.pos === 0), 'start cash and position');
  ok(s.opts.limitRounds === 15 && s.opts.endsAt === null && !s.opts.auctions, 'options parsed');
  const t = mk({ limit: 't30', cash: 12345 });
  ok(t.opts.endsAt === T + 30 * 60_000 && t.players[0].cash === 1500, 'time limit + invalid cash falls back');
  ok(s.deck.length === CARDS.length, 'deck full');
}

// ---------- roll, buy, rent ----------
{
  const s = mk();
  bad(act(s, 'ben', { type: 'roll' }), 'not your turn');
  bad(act(s, 'ann', { type: 'end' }), 'must roll before ending');
  dice(1, 2); // → 3 Cobbler's Row
  good(act(s, 'ann', { type: 'roll' }), 'ann rolls');
  ok(P_(s, 'ann').pos === 3 && s.phase === 'buy', 'lands on unowned street → buy');
  bad(act(s, 'ann', { type: 'end' }), 'cannot end while buying');
  good(act(s, 'ann', { type: 'buy' }), 'buy');
  ok(s.props[3]?.owner === 'ann' && P_(s, 'ann').cash === 1440 && s.phase === 'done', 'owned, paid, done');
  good(act(s, 'ann', { type: 'end' }), 'end turn');
  ok(s.turn === 1 && s.phase === 'roll', 'ben’s turn');
  dice(2, 1);
  good(act(s, 'ben', { type: 'roll' }), 'ben rolls');
  ok(P_(s, 'ben').cash === 1500 - 4 && P_(s, 'ann').cash === 1444, 'rent 4 paid to ann');
  ok(s.phase === 'done', 'done after paying rent');
}

// ---------- doubles, third double → lock-up ----------
{
  const s = mk({ auctions: 'off' });
  dice(3, 3); // → 6 Lighthouse Steps
  good(act(s, 'ann', { type: 'roll' }), 'doubles');
  good(act(s, 'ann', { type: 'decline' }), 'decline (no auction)');
  ok(s.phase === 'roll' && s.turn === 0, 'doubles → roll again');
  dice(2, 2); // → 10 Windmill Power
  act(s, 'ann', { type: 'roll' });
  act(s, 'ann', { type: 'decline' });
  dice(1, 1); // third double
  act(s, 'ann', { type: 'roll' });
  ok(P_(s, 'ann').jailed && P_(s, 'ann').pos === JAIL && s.phase === 'done', 'third double → Lock-up, turn over');
}

// ---------- lock-up ----------
{
  const s = mk();
  const a = P_(s, 'ann');
  a.pos = JAIL;
  a.jailed = true;
  dice(1, 2);
  act(s, 'ann', { type: 'roll' });
  ok(a.jailed && a.pos === JAIL && a.jailTurns === 1 && s.phase === 'done', 'failed escape stays');
  s.phase = 'roll';
  dice(1, 2);
  act(s, 'ann', { type: 'roll' });
  s.phase = 'roll';
  dice(1, 2); // third failure: pay fine and move 3 → 11
  act(s, 'ann', { type: 'roll' });
  ok(!a.jailed && a.pos === 11 && a.cash === 1500 - JAIL_FINE, 'third failure pays fine and moves');
  ok(s.phase === 'buy', 'then resolves landing');

  const t = mk();
  const b = P_(t, 'ann');
  b.pos = JAIL;
  b.jailed = true;
  dice(4, 4);
  act(t, 'ann', { type: 'roll' });
  ok(!b.jailed && b.pos === 16 && t.phase === 'done', 'doubles escape, no extra roll');

  const u = mk();
  const c = P_(u, 'ann');
  c.pos = JAIL;
  c.jailed = true;
  bad(act(u, 'ann', { type: 'useCard' }), 'no card to use');
  good(act(u, 'ann', { type: 'payJail' }), 'pay fine');
  ok(!c.jailed && c.cash === 1500 - JAIL_FINE && u.phase === 'roll', 'paid out, still rolls');
}

// ---------- pass start, go to lock-up space ----------
{
  const s = mk();
  const a = P_(s, 'ann');
  a.pos = 29;
  dice(2, 1); // → 0 (32): passes start
  act(s, 'ann', { type: 'roll' });
  ok(a.pos === 0 && a.cash === 1500 + START_BONUS, 'landing on Payday collects bonus once');
  s.phase = 'roll';
  a.pos = 20;
  dice(1, 3); // → 24 Busted!
  act(s, 'ann', { type: 'roll' });
  ok(a.jailed && a.pos === JAIL, 'Busted! sends to Lock-up');
}

// ---------- rents: district double, houses, transit, utility, mortgaged ----------
{
  const s = mk();
  const own = (i: number, owner = 'ann', level = 0, mortgaged = false) => (s.props[i] = { owner, level, mortgaged });
  own(1);
  ok(rentFor(s, 1, 7) === 2, 'base rent');
  own(3);
  ok(rentFor(s, 1, 7) === 4, 'full district doubles base rent');
  s.props[1].level = 2;
  ok(rentFor(s, 1, 7) === 30, 'two houses rent');
  s.props[1].level = 5;
  ok(rentFor(s, 1, 7) === 250, 'tower rent');
  own(4);
  ok(rentFor(s, 4, 7) === 25, 'one transit 25');
  own(13);
  own(21);
  ok(rentFor(s, 4, 7) === 100, 'three transits 100');
  own(10);
  ok(rentFor(s, 10, 9) === 36, 'utility 4× dice');
  own(27);
  ok(rentFor(s, 10, 9) === 90, 'both utilities 10× dice');
  s.props[27].mortgaged = true;
  ok(rentFor(s, 27, 9) === 0, 'mortgaged: no rent');
}

// ---------- building / selling / mortgaging ----------
{
  const s = mk();
  const a = P_(s, 'ann');
  bad(act(s, 'ann', { type: 'build', space: 1 }), 'cannot build on unowned');
  s.props[1] = { owner: 'ann', level: 0, mortgaged: false };
  bad(act(s, 'ann', { type: 'build', space: 1 }), 'need whole district');
  s.props[3] = { owner: 'ann', level: 0, mortgaged: false };
  good(act(s, 'ann', { type: 'build', space: 1 }), 'build house');
  bad(act(s, 'ann', { type: 'build', space: 1 }), 'must build evenly');
  good(act(s, 'ann', { type: 'build', space: 3 }), 'build on the other');
  ok(a.cash === 1400 && s.props[1].level === 1 && s.props[3].level === 1, 'paid 2×50');
  bad(act(s, 'ann', { type: 'mortgage', space: 1 }), 'cannot mortgage with buildings in district');
  bad(act(s, 'ben', { type: 'sell', space: 1 }), 'cannot sell someone else’s');
  good(act(s, 'ann', { type: 'sell', space: 1 }), 'sell house');
  bad(act(s, 'ann', { type: 'sell', space: 1 }), 'sell evenly (nothing left there)');
  good(act(s, 'ann', { type: 'sell', space: 3 }), 'sell other');
  ok(a.cash === 1450, 'half back');
  good(act(s, 'ann', { type: 'mortgage', space: 1 }), 'mortgage');
  ok(a.cash === 1480 && s.props[1].mortgaged, 'mortgage value 30');
  bad(act(s, 'ann', { type: 'build', space: 3 }), 'cannot build with mortgaged street in district');
  good(act(s, 'ann', { type: 'unmortgage', space: 1 }), 'unmortgage');
  ok(a.cash === 1480 - unmortgageCost(1) && unmortgageCost(1) === 33, 'unmortgage costs +10%');
  for (let k = 0; k < 5; k++) {
    act(s, 'ann', { type: 'build', space: 1 });
    act(s, 'ann', { type: 'build', space: 3 });
  }
  ok(s.props[1].level === 5 && s.props[3].level === 5, 'towers');
  bad(act(s, 'ann', { type: 'build', space: 1 }), 'nothing above a tower');
  ok(netWorth(s, 'ann') === a.cash + 60 + 60 + 10 * 50, 'net worth counts buildings at cost');
}

// ---------- cards ----------
{
  const s = mk();
  const a = P_(s, 'ann');
  top(s, 'free');
  dice(1, 1); // → 2 Headlines, doubles
  act(s, 'ann', { type: 'roll' });
  ok(a.freeCards === 1 && !s.deck.includes('free'), 'escape card kept out of the deck');
  ok(s.card?.id === 'free' && s.phase === 'roll', 'card shown; doubles still roll again');

  const t = mk();
  top(t, 'birthday');
  dice(1, 1);
  act(t, 'ann', { type: 'roll' });
  ok(P_(t, 'ann').cash === 1520 && P_(t, 'ben').cash === 1490, 'birthday collects from everyone');
  ok(t.deck[t.deck.length - 1] === 'birthday', 'card goes to bottom');

  const u = mk();
  top(u, 'keys');
  P_(u, 'ann').pos = 16;
  dice(1, 1); // → 18 Headlines, back 3 → 15 Theatre Steps
  act(u, 'ann', { type: 'roll' });
  ok(P_(u, 'ann').pos === 15 && u.phase === 'buy', 'back 3 then lands');

  const v = mk();
  top(v, 'ride');
  P_(v, 'ann').pos = 16;
  dice(1, 1);
  act(v, 'ann', { type: 'roll' });
  ok(P_(v, 'ann').pos === 21, 'nearest transit');

  const w = mk();
  top(w, 'fair');
  P_(w, 'ann').pos = 16;
  dice(1, 1);
  act(w, 'ann', { type: 'roll' });
  ok(P_(w, 'ann').pos === 16 && P_(w, 'ann').cash === 1700, 'advance wraps past Payday and collects');

  const x = mk();
  top(x, 'inspect');
  x.props[1] = { owner: 'ann', level: 5, mortgaged: false };
  x.props[3] = { owner: 'ann', level: 4, mortgaged: false };
  dice(1, 1);
  act(x, 'ann', { type: 'roll' });
  ok(P_(x, 'ann').cash === 1500 - 100 - 4 * 25, 'inspection per house / tower');
}

// ---------- debts and bankruptcy ----------
{
  const s = mk();
  s.props[31] = { owner: 'ben', level: 5, mortgaged: false }; // 2000 rent
  s.props[30] = { owner: 'ben', level: 5, mortgaged: false };
  s.props[1] = { owner: 'ann', level: 0, mortgaged: false };
  const a = P_(s, 'ann');
  a.pos = 28;
  dice(1, 2); // → 31 Crown Heights
  act(s, 'ann', { type: 'roll' });
  ok(s.debts.length === 1 && s.debts[0].amount === 2000 && a.cash === 1500, 'rent queued as debt');
  bad(act(s, 'ann', { type: 'end' }), 'cannot end with a debt');
  bad(act(s, 'ann', { type: 'build', space: 1 }), 'cannot build in debt');
  ok(liquidValue(s, 'ann') === 1530, 'liquid value');
  good(act(s, 'ann', { type: 'mortgage', space: 1 }), 'mortgage to raise cash');
  ok(s.debts.length === 1, 'still short');
  good(act(s, 'ann', { type: 'bankrupt' }), 'declare bankruptcy');
  const b = P_(s, 'ben');
  ok(a.bankrupt && b.cash === 1500 + 1530 && s.props[1].owner === 'ben' && s.props[1].mortgaged, 'creditor gets cash + mortgaged property');
  ok(s.turn === 1 && s.phase === 'roll' && s.debts.length === 0, 'turn passes on');
  ok(G.result(s) === null, 'game continues with two left');

  // A debt that can be raised is paid automatically.
  const t = mk();
  t.props[31] = { owner: 'ben', level: 1, mortgaged: false }; // 200
  t.props[5] = { owner: 'ann', level: 0, mortgaged: false };
  const c = P_(t, 'ann');
  c.cash = 150;
  c.pos = 28;
  dice(1, 2);
  act(t, 'ann', { type: 'roll' });
  ok(t.debts.length === 1, 'short by 50');
  act(t, 'ann', { type: 'mortgage', space: 5 });
  ok(t.debts.length === 0 && c.cash === 0 && P_(t, 'ben').cash === 1700, 'paid once cash raised');
  good(act(t, 'ann', { type: 'end' }), 'can end after paying');

  // Two players: bankruptcy ends the game.
  const u = mk({}, ['ann', 'ben']);
  good(act(u, 'ben', { type: 'bankrupt' }), 'ben resigns');
  const r = G.result(u);
  ok(u.phase === 'over' && r?.winners.length === 1 && r.winners[0] === 'ann', 'last player standing wins');
}

// ---------- auctions ----------
{
  const s = mk();
  dice(1, 2);
  act(s, 'ann', { type: 'roll' });
  good(act(s, 'ann', { type: 'decline' }), 'decline → auction');
  ok(s.phase === 'auction' && G.nextTick!(s) === T + AUCTION_MS, 'auction timer');
  bad(act(s, 'ann', { type: 'end' }), 'cannot end during auction');
  good(act(s, 'ben', { type: 'bid', amount: 10 }), 'ben bids 10');
  bad(act(s, 'cat', { type: 'bid', amount: 10 }), 'must outbid');
  bad(act(s, 'cat', { type: 'bid', amount: 5000 }), 'cannot bid more than cash');
  good(act(s, 'cat', { type: 'bid', amount: 25 }), 'cat bids 25');
  bad(act(s, 'cat', { type: 'pass' }), 'high bidder cannot pass');
  good(act(s, 'ann', { type: 'pass' }), 'ann passes');
  good(act(s, 'ben', { type: 'pass' }), 'ben passes → auction ends');
  ok(s.props[3]?.owner === 'cat' && P_(s, 'cat').cash === 1475 && s.phase === 'done', 'cat wins at 25');

  const t = mk();
  dice(1, 2);
  act(t, 'ann', { type: 'roll' });
  act(t, 'ann', { type: 'decline' });
  act(t, 'ben', { type: 'bid', amount: 40 });
  T = G.nextTick!(t)!;
  good(G.tick!(t, T, rnd), 'auction ends on timer');
  ok(t.props[3]?.owner === 'ben' && t.phase === 'done', 'timer winner');
}

// ---------- trades ----------
{
  const s = mk();
  s.props[1] = { owner: 'ann', level: 0, mortgaged: false };
  s.props[3] = { owner: 'ben', level: 0, mortgaged: false };
  s.props[4] = { owner: 'ben', level: 0, mortgaged: false };
  bad(act(s, 'ann', { type: 'propose', to: 'ben', give: { spaces: [3], cash: 0, cards: 0 }, get: { spaces: [], cash: 0, cards: 0 } }), 'cannot offer what you don’t own');
  bad(act(s, 'ann', { type: 'propose', to: 'ben', give: { spaces: [], cash: 0, cards: 0 }, get: { spaces: [], cash: 0, cards: 0 } }), 'empty offer');
  bad(act(s, 'ann', { type: 'propose', to: 'ben', give: { spaces: [], cash: 9999, cards: 0 }, get: { spaces: [3], cash: 0, cards: 0 } }), 'not enough cash');
  good(act(s, 'ann', { type: 'propose', to: 'ben', give: { spaces: [1], cash: 100, cards: 0 }, get: { spaces: [3], cash: 0, cards: 0 } }), 'ann offers');
  const id = s.trades[0].id;
  ok(G.view(s, 'cat').trades.length === 0 && G.view(s, 'cat').otherTrades === 1, 'others don’t see the offer');
  ok(G.view(s, 'ben').trades.length === 1, 'recipient sees it');
  bad(act(s, 'ann', { type: 'accept', id }), 'proposer cannot accept');
  good(act(s, 'ben', { type: 'accept', id }), 'ben accepts');
  ok(s.props[1].owner === 'ben' && s.props[3].owner === 'ann' && P_(s, 'ann').cash === 1400 && P_(s, 'ben').cash === 1600, 'trade done');
  ok(s.trades.length === 0, 'trade removed');

  // Stale offers are dropped when the property changes hands.
  good(act(s, 'cat', { type: 'propose', to: 'ben', give: { spaces: [], cash: 50, cards: 0 }, get: { spaces: [4], cash: 0, cards: 0 } }), 'cat offers for transit');
  good(act(s, 'ann', { type: 'propose', to: 'ben', give: { spaces: [], cash: 60, cards: 0 }, get: { spaces: [4], cash: 0, cards: 0 } }), 'ann offers too');
  good(act(s, 'ben', { type: 'accept', id: s.trades[1].id }), 'ben accepts ann');
  ok(s.trades.length === 0, 'cat’s now-impossible offer dropped');

  // Buildings block trading in that district.
  const t = mk();
  t.props[1] = { owner: 'ann', level: 1, mortgaged: false };
  t.props[3] = { owner: 'ann', level: 0, mortgaged: false };
  bad(act(t, 'ann', { type: 'propose', to: 'ben', give: { spaces: [3], cash: 0, cards: 0 }, get: { spaces: [], cash: 10, cards: 0 } }), 'district with buildings can’t be traded');
  good(act(t, 'ann', { type: 'propose', to: 'ben', give: { spaces: [], cash: 10, cards: 0 }, get: { spaces: [], cash: 20, cards: 0 } }), 'cash swap');
  good(act(t, 'ben', { type: 'reject', id: t.trades[0].id }), 'reject');
  ok(t.trades.length === 0, 'rejected');
}

// ---------- limits ----------
{
  const s = mk({ limit: 'r15' }, ['ann', 'ben']);
  s.round = 15;
  s.turn = 1;
  s.phase = 'done';
  P_(s, 'ann').cash = 2000;
  good(act(s, 'ben', { type: 'end' }), 'last turn of last round');
  const r = G.result(s);
  ok(s.phase === 'over' && r?.winners[0] === 'ann' && /net worth/.test(r.summary ?? ''), 'round limit → richest wins');

  const t = mk({ limit: 't30' }, ['ann', 'ben']);
  t.phase = 'done';
  good(act(t, 'ann', { type: 'end' }), 'mid-round: no check');
  T += 31 * 60_000;
  t.phase = 'done';
  good(act(t, 'ben', { type: 'end' }), 'round wraps after time is up');
  ok(t.phase === 'over' && G.result(t)?.draw !== true, 'time limit ends the game');
}

// ---------- leaving ----------
{
  const s = mk();
  s.props[1] = { owner: 'ann', level: 0, mortgaged: false };
  const r = G.playerLeft!(s, 'ann');
  ok(!isError(r) && P_(s, 'ann').bankrupt && !s.props[1] && s.turn === 1, 'leaver bankrupt to bank, turn passes');
  G.playerLeft!(s, 'ben');
  ok(s.phase === 'over' && G.result(s)?.winners[0] === 'cat', 'last one wins');
}

// ---------- view ----------
{
  const s = mk();
  const v = G.view(s, 'ann') as any;
  ok(v.deck === undefined && v.deckCount === CARDS.length, 'deck order hidden');
  ok(G.view(s, null).worth.ann === 1500, 'spectator view works');
}

// ---------- random bot games (with a round limit) run to the end without breaking invariants ----------
{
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
      if (!Number.isFinite(tot) || s.players.some((q) => q.cash < 0)) throw new Error('bad cash');
    }
    if (s.phase === 'over' && G.result(s)) games++;
    busts += s.players.filter((p) => p.bankrupt).length;
  }
  ok(games === 30, `30 random games finish (${games})`);
  ok(busts > 0, `random games include bankruptcies (${busts})`);
}


// ---------- turn timer (option) ----------
{
  const TT = withTurnTimer(G);
  const s = TT.setup({ players: P, options: { cash: 1500, limit: 'none', auctions: 'on', turnTimer: 30 }, random: rnd });
  const c = turnClockOf(s)!;
  ok(c.player === 'ann', 'timer: ann is on the clock');
  dice(1, 2);
  TT.tick!(s, c.deadline!, rnd);
  ok(P_(s, 'ann').pos === 3 && s.phase === 'auction' && c.player === null, 'timer: out of time → rolled, declined the buy, auction runs on its own timer');
  TT.tick!(s, s.auction!.deadline, rnd);
  ok(s.phase === 'done' && c.player === 'ann', 'timer: after the auction ann is on the clock to end her turn');
  TT.tick!(s, c.deadline!, rnd);
  ok(s.turn === 1 && s.phase === 'roll' && c.player === 'ben', 'timer: out of time → turn ended');

  // A debt that mortgaging can cover is paid; no bankruptcy.
  const d = mk();
  P_(d, 'ann').cash = 10;
  d.props[31] = { owner: 'ann', level: 0, mortgaged: false };
  d.debts = [{ from: 'ann', to: 'ben', amount: 100, reason: 'rent' }];
  startTurnClock(TT, d, 30_000);
  ok(turnClockOf(d)!.player === 'ann', 'timer: the debtor is on the clock');
  dice(1, 2);
  TT.tick!(d, turnClockOf(d)!.deadline!, rnd);
  ok(!P_(d, 'ann').bankrupt && d.props[31].mortgaged && P_(d, 'ben').cash === 1600, 'timer: debt paid by mortgaging, not bankruptcy');

  // A debt that can't be covered → bankrupt (the usual rule).
  const e = mk();
  P_(e, 'ann').cash = 10;
  e.props[1] = { owner: 'ann', level: 0, mortgaged: false };
  e.debts = [{ from: 'ann', to: null, amount: 500, reason: 'tax' }];
  startTurnClock(TT, e, 30_000);
  TT.tick!(e, turnClockOf(e)!.deadline!, rnd);
  ok(P_(e, 'ann').bankrupt && turnClockOf(e)!.player === 'ben', 'timer: debt that can’t be raised → bankrupt, next player up');
}

if (failed) {
  console.error(`\n${failed} boomtown test(s) failed`);
  process.exit(1);
}
console.log('\nall boomtown tests passed');
