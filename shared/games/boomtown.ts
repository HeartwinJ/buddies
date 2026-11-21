import type { ActionReturn, GameModule, GameResult, PlayerId } from './types.ts';

/**
 * Boomtown: an original property-trading board game for 2–6 players (same genre as the classic
 * "roll, buy, charge rent" games, with its own board, names and cards).
 *
 * Turn: roll two dice, move around a 32-space loop, then buy / pay rent / draw a Headlines card / pay tax.
 * Doubles roll again (three in a row → Lock-up). Owning a whole colour district doubles base rent and allows
 * building 1–4 houses, then a tower, evenly across the district. Raise cash by selling buildings or
 * mortgaging. A player who can't pay goes bankrupt; the last player standing wins, or, with a round / time
 * limit, the richest player when it runs out.
 *
 * Money owed is queued as debts: everything waits until the debtor at the head of the queue has raised
 * enough (debts are paid automatically as soon as the cash is there) or declared bankruptcy.
 * Declined properties go to a timed auction (option). Players can trade properties, cash and escape cards.
 */

export const BOARD_SIZE = 32;
export const JAIL = 8;
export const START_BONUS = 200;
export const JAIL_FINE = 50;
export const AUCTION_MS = 15_000;
/** After a bid, the auction runs at least this much longer. */
export const BID_MS = 8_000;
export const MAX_TRADES_PER_PLAYER = 3;
const LOG_MAX = 40;

/** Deadlines need wall-clock time; tests may replace `clock.now`. */
export const clock = { now: () => Date.now() };

export type SpaceKind = 'start' | 'street' | 'transit' | 'utility' | 'event' | 'tax' | 'jail' | 'park' | 'gotojail';

export interface District {
  id: string;
  name: string;
  color: string;
  houseCost: number;
}

export interface Space {
  name: string;
  kind: SpaceKind;
  district?: string;
  price?: number;
  /** Streets: rent with 0–4 houses and with a tower (index 5). */
  rents?: number[];
  /** Tax amount. */
  amount?: number;
  icon?: string;
}

export const DISTRICTS: Record<string, District> = {
  old: { id: 'old', name: 'Old Quarter', color: '#7a8699', houseCost: 50 },
  harbour: { id: 'harbour', name: 'Harbour', color: '#1fa2a8', houseCost: 50 },
  market: { id: 'market', name: 'Market', color: '#e0a526', houseCost: 100 },
  arts: { id: 'arts', name: 'Arts District', color: '#c2409a', houseCost: 100 },
  uni: { id: 'uni', name: 'University', color: '#5a5fd6', houseCost: 150 },
  river: { id: 'river', name: 'Riverside', color: '#6fae3a', houseCost: 150 },
  hill: { id: 'hill', name: 'Hillside', color: '#e2604a', houseCost: 200 },
  summit: { id: 'summit', name: 'Summit', color: '#6b2fa0', houseCost: 200 },
};

const st = (name: string, district: string, price: number, rents: number[]): Space => ({ name, kind: 'street', district, price, rents });

export const SPACES: Space[] = [
  { name: 'Payday', kind: 'start', icon: '💰' },
  st('Mudlark Lane', 'old', 60, [2, 10, 30, 90, 160, 250]),
  { name: 'Headlines', kind: 'event', icon: '📰' },
  st('Cobbler’s Row', 'old', 60, [4, 20, 60, 180, 320, 450]),
  { name: 'Tram Depot', kind: 'transit', price: 200, icon: '🚋' },
  st('Net Menders’ Wharf', 'harbour', 100, [6, 30, 90, 270, 400, 550]),
  st('Lighthouse Steps', 'harbour', 100, [6, 30, 90, 270, 400, 550]),
  st('Saltwind Quay', 'harbour', 120, [8, 40, 100, 300, 450, 600]),
  { name: 'Lock-up', kind: 'jail', icon: '🔒' },
  st('Spice Alley', 'market', 140, [10, 50, 150, 450, 625, 750]),
  { name: 'Windmill Power', kind: 'utility', price: 150, icon: '🌬️' },
  st('Lantern Market', 'market', 140, [10, 50, 150, 450, 625, 750]),
  st('Orchard Arcade', 'market', 160, [12, 60, 180, 500, 700, 900]),
  { name: 'Cable Car', kind: 'transit', price: 200, icon: '🚠' },
  st('Gallery Walk', 'arts', 180, [14, 70, 200, 550, 750, 950]),
  st('Theatre Steps', 'arts', 200, [16, 80, 220, 600, 800, 1000]),
  { name: 'Town Fair', kind: 'park', icon: '🎡' },
  st('Observatory Hill', 'uni', 220, [18, 90, 250, 700, 875, 1050]),
  { name: 'Headlines', kind: 'event', icon: '📰' },
  st('Library Crescent', 'uni', 220, [18, 90, 250, 700, 875, 1050]),
  st('Chalkboard Close', 'uni', 240, [20, 100, 300, 750, 925, 1100]),
  { name: 'Ferry Terminal', kind: 'transit', price: 200, icon: '⛴️' },
  st('Willow Bend', 'river', 260, [22, 110, 330, 800, 975, 1150]),
  st('Heron Banks', 'river', 280, [24, 120, 360, 850, 1025, 1200]),
  { name: 'Busted!', kind: 'gotojail', icon: '🚨' },
  st('Vineyard Terrace', 'hill', 300, [26, 130, 390, 900, 1100, 1275]),
  st('Clocktower Rise', 'hill', 300, [26, 130, 390, 900, 1100, 1275]),
  { name: 'Spring Waterworks', kind: 'utility', price: 150, icon: '💧' },
  st('Skyline Avenue', 'hill', 320, [28, 150, 450, 1000, 1200, 1400]),
  { name: 'Council Rates', kind: 'tax', amount: 100, icon: '🧾' },
  st('Golden Bluff', 'summit', 350, [35, 175, 500, 1100, 1300, 1500]),
  st('Crown Heights', 'summit', 400, [50, 200, 600, 1400, 1700, 2000]),
];

export const TRANSIT_RENT = [0, 25, 50, 100];
export const UTILITY_MULT = [0, 4, 10];

export const isOwnable = (i: number) => {
  const k = SPACES[i]?.kind;
  return k === 'street' || k === 'transit' || k === 'utility';
};
export const districtSpaces = (d: string) => SPACES.map((s, i) => (s.district === d ? i : -1)).filter((i) => i >= 0);
export const mortgageValue = (i: number) => Math.floor((SPACES[i].price ?? 0) / 2);
export const unmortgageCost = (i: number) => Math.ceil(mortgageValue(i) * 1.1);
export const houseCost = (i: number) => (SPACES[i].district ? DISTRICTS[SPACES[i].district!].houseCost : 0);

// ---------- Headlines cards ----------

export type CardEffect =
  | { kind: 'gain'; amount: number }
  | { kind: 'pay'; amount: number }
  | { kind: 'move'; to: number }
  | { kind: 'back'; n: number }
  | { kind: 'jail' }
  | { kind: 'free' }
  | { kind: 'repairs'; house: number; tower: number }
  | { kind: 'collectEach'; amount: number }
  | { kind: 'payEach'; amount: number }
  | { kind: 'nearestTransit' };

export interface Card {
  id: string;
  text: string;
  effect: CardEffect;
}

export const CARDS: Card[] = [
  { id: 'payday', text: 'Ribbon-cutting ceremony at Payday! Advance to Payday.', effect: { kind: 'move', to: 0 } },
  { id: 'jail', text: 'Caught jaywalking in front of the mayor. Go straight to the Lock-up.', effect: { kind: 'jail' } },
  { id: 'free', text: 'A friend at the station owes you one. Keep this card: it gets you out of the Lock-up for free.', effect: { kind: 'free' } },
  { id: 'stall', text: 'Your stall sold out at the street market. Collect $50.', effect: { kind: 'gain', amount: 50 } },
  { id: 'bakeoff', text: 'You won the town bake-off! Collect $100.', effect: { kind: 'gain', amount: 100 } },
  { id: 'seagull', text: 'A seagull stole your lunch — and your wallet. Pay $50.', effect: { kind: 'pay', amount: 50 } },
  { id: 'parking', text: 'Parking ticket on the promenade. Pay $15.', effect: { kind: 'pay', amount: 15 } },
  { id: 'inspect', text: 'Surprise safety inspection: pay $25 per house and $100 per tower you own.', effect: { kind: 'repairs', house: 25, tower: 100 } },
  { id: 'dream', text: 'Dream big: advance to Crown Heights.', effect: { kind: 'move', to: 31 } },
  { id: 'ride', text: 'Catch the next ride: advance to the nearest transit stop.', effect: { kind: 'nearestTransit' } },
  { id: 'keys', text: 'Forgot your keys! Go back 3 spaces.', effect: { kind: 'back', n: 3 } },
  { id: 'birthday', text: 'It’s your birthday! Collect $10 from every player.', effect: { kind: 'collectEach', amount: 10 } },
  { id: 'council', text: 'Elected to the town council: pay every player $25.', effect: { kind: 'payEach', amount: 25 } },
  { id: 'spree', text: 'Shopping spree: advance to Lantern Market.', effect: { kind: 'move', to: 11 } },
  { id: 'rebate', text: 'Rates rebate. Collect $20.', effect: { kind: 'gain', amount: 20 } },
  { id: 'comics', text: 'Your old comic collection is worth a fortune. Collect $150.', effect: { kind: 'gain', amount: 150 } },
  { id: 'fair', text: 'A night out: advance to the Town Fair.', effect: { kind: 'move', to: 16 } },
  { id: 'pipe', text: 'Burst water pipe. Pay $100 for the plumber.', effect: { kind: 'pay', amount: 100 } },
];
export const CARD_BY_ID: Record<string, Card> = Object.fromEntries(CARDS.map((c) => [c.id, c]));

// ---------- state ----------

export type Phase = 'roll' | 'buy' | 'auction' | 'done' | 'over';

export interface BPlayer {
  id: PlayerId;
  cash: number;
  pos: number;
  jailed: boolean;
  /** Failed escape rolls while in the Lock-up. */
  jailTurns: number;
  /** Get-out-of-Lock-up cards held. */
  freeCards: number;
  bankrupt: boolean;
  left?: boolean;
}

export interface Owned {
  owner: PlayerId;
  /** 0 = none, 1–4 houses, 5 = tower. */
  level: number;
  mortgaged: boolean;
}

export interface Debt {
  from: PlayerId;
  /** null = the bank. */
  to: PlayerId | null;
  amount: number;
  reason: string;
}

export interface Auction {
  space: number;
  bid: number;
  bidder: PlayerId | null;
  passed: PlayerId[];
  deadline: number;
}

export interface Bundle {
  spaces: number[];
  cash: number;
  cards: number;
}

export interface Trade {
  id: number;
  from: PlayerId;
  to: PlayerId;
  /** What `from` gives. */
  give: Bundle;
  /** What `from` gets from `to`. */
  get: Bundle;
}

export type LogPart = string | { p: PlayerId };
export interface LogEntry {
  n: number;
  parts: LogPart[];
}

export interface BOptions {
  startCash: number;
  auctions: boolean;
  limitRounds: number | null;
  endsAt: number | null;
}

export interface BState {
  opts: BOptions;
  players: BPlayer[];
  turn: number;
  phase: Phase;
  round: number;
  dice: [number, number] | null;
  /** Bumps on every roll (clients animate / play sounds). */
  rollSeq: number;
  /** Consecutive doubles this turn. */
  doubles: number;
  /** The current player rolled doubles and rolls again after resolving this move. */
  again: boolean;
  props: Record<number, Owned>;
  deck: string[];
  card: { id: string; by: PlayerId; seq: number } | null;
  debts: Debt[];
  auction: Auction | null;
  trades: Trade[];
  nextTradeId: number;
  log: LogEntry[];
  logSeq: number;
  /** 'last' = one player left, 'limit' = round / time limit reached, 'empty' = nobody left. */
  ended: 'last' | 'limit' | 'empty' | null;
}

export type BAction =
  | { type: 'roll' }
  | { type: 'buy' }
  | { type: 'decline' }
  | { type: 'bid'; amount: number }
  | { type: 'pass' }
  | { type: 'payJail' }
  | { type: 'useCard' }
  | { type: 'build'; space: number }
  | { type: 'sell'; space: number }
  | { type: 'mortgage'; space: number }
  | { type: 'unmortgage'; space: number }
  | { type: 'end' }
  | { type: 'bankrupt' }
  | { type: 'propose'; to: PlayerId; give: Bundle; get: Bundle }
  | { type: 'accept'; id: number }
  | { type: 'reject'; id: number }
  | { type: 'cancel'; id: number };

export interface BView extends Omit<BState, 'deck' | 'trades'> {
  deckCount: number;
  /** Only trades you are part of. */
  trades: Trade[];
  /** Trades between other players (count only). */
  otherTrades: number;
  worth: Record<PlayerId, number>;
}

// ---------- helpers ----------

const shuffle = <T>(a: T[], random: () => number) => {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

const pl = (s: BState, id: PlayerId | null | undefined) => (id ? s.players.find((p) => p.id === id) : undefined);
export const current = (s: BState) => s.players[s.turn];
const activePlayers = (s: BState) => s.players.filter((p) => !p.bankrupt);
const money = (n: number) => `$${n}`;

function log(s: BState, ...parts: LogPart[]) {
  s.log.push({ n: ++s.logSeq, parts });
  if (s.log.length > LOG_MAX) s.log.splice(0, s.log.length - LOG_MAX);
}

export function ownsDistrict(s: BState, owner: PlayerId, district: string) {
  return districtSpaces(district).every((i) => s.props[i]?.owner === owner);
}

export function rentFor(s: BState, space: number, diceTotal: number): number {
  const o = s.props[space];
  if (!o || o.mortgaged) return 0;
  const sp = SPACES[space];
  if (sp.kind === 'street') {
    if (o.level > 0) return sp.rents![o.level];
    return sp.rents![0] * (ownsDistrict(s, o.owner, sp.district!) ? 2 : 1);
  }
  const sameKind = SPACES.filter((x, i) => x.kind === sp.kind && s.props[i]?.owner === o.owner).length;
  if (sp.kind === 'transit') return TRANSIT_RENT[sameKind];
  if (sp.kind === 'utility') return UTILITY_MULT[sameKind] * diceTotal;
  return 0;
}

export function netWorth(s: BState, id: PlayerId): number {
  const p = pl(s, id);
  if (!p || p.bankrupt) return 0;
  let w = p.cash;
  for (const [k, o] of Object.entries(s.props)) {
    if (o.owner !== id) continue;
    const i = Number(k);
    w += o.mortgaged ? (SPACES[i].price ?? 0) - mortgageValue(i) : (SPACES[i].price ?? 0);
    w += o.level * houseCost(i);
  }
  return w;
}

/** Cash a player could raise by selling every building and mortgaging everything. */
export function liquidValue(s: BState, id: PlayerId): number {
  const p = pl(s, id);
  if (!p) return 0;
  let v = p.cash;
  for (const [k, o] of Object.entries(s.props)) {
    if (o.owner !== id) continue;
    const i = Number(k);
    v += Math.floor((o.level * houseCost(i)) / 2);
    if (!o.mortgaged) v += mortgageValue(i);
  }
  return v;
}

const owes = (s: BState, id: PlayerId) => s.debts.some((d) => d.from === id);

/** Charge `amount`: paid at once if possible, otherwise queued as a debt. */
function charge(s: BState, from: BPlayer, to: BPlayer | null, amount: number, reason: string) {
  if (amount <= 0 || from.bankrupt) return;
  if (from.cash >= amount && !owes(s, from.id)) {
    from.cash -= amount;
    if (to && !to.bankrupt) to.cash += amount;
    return;
  }
  s.debts.push({ from: from.id, to: to?.id ?? null, amount, reason });
  log(s, { p: from.id }, ` owes ${money(amount)} (${reason}) and must raise the cash`);
}

/** Pay queued debts in order while the debtor at the head can afford it. */
function settleDebts(s: BState) {
  while (s.debts.length) {
    const d = s.debts[0];
    const from = pl(s, d.from);
    if (!from || from.bankrupt) {
      s.debts.shift();
      continue;
    }
    if (from.cash < d.amount) return;
    from.cash -= d.amount;
    const to = pl(s, d.to);
    if (to && !to.bankrupt) to.cash += d.amount;
    s.debts.shift();
    log(s, { p: from.id }, ` paid ${money(d.amount)}`, to ? ' to ' : ' to the bank', ...(to ? [{ p: to.id }] : []));
  }
}

function passStart(s: BState, p: BPlayer) {
  p.cash += START_BONUS;
  log(s, { p: p.id }, ` passed Payday and collected ${money(START_BONUS)}`);
}

function sendToJail(s: BState, p: BPlayer) {
  p.pos = JAIL;
  p.jailed = true;
  p.jailTurns = 0;
  if (p === current(s)) {
    s.doubles = 0;
    s.again = false;
  }
  log(s, { p: p.id }, ' was sent to the Lock-up');
}

function moveTo(s: BState, p: BPlayer, to: number) {
  if (to <= p.pos) passStart(s, p);
  p.pos = to;
}

function moveBy(s: BState, p: BPlayer, n: number) {
  if (p.pos + n >= BOARD_SIZE) passStart(s, p);
  p.pos = (p.pos + n) % BOARD_SIZE;
}

const diceTotal = (s: BState) => (s.dice ? s.dice[0] + s.dice[1] : 7);

/** Resolve the space `p` is standing on. May set phase 'buy'. */
function land(s: BState, p: BPlayer) {
  const i = p.pos;
  const sp = SPACES[i];
  switch (sp.kind) {
    case 'street':
    case 'transit':
    case 'utility': {
      const o = s.props[i];
      if (!o) {
        s.phase = 'buy';
        return;
      }
      if (o.owner === p.id) return;
      if (o.mortgaged) {
        log(s, { p: p.id }, ` landed on ${sp.name} (mortgaged, no rent)`);
        return;
      }
      const owner = pl(s, o.owner)!;
      const rent = rentFor(s, i, diceTotal(s));
      log(s, { p: p.id }, ` landed on ${sp.name} and owes ${money(rent)} rent to `, { p: owner.id });
      charge(s, p, owner, rent, `rent for ${sp.name}`);
      return;
    }
    case 'event':
      drawCard(s, p);
      return;
    case 'tax':
      log(s, { p: p.id }, ` pays ${money(sp.amount!)} ${sp.name}`);
      charge(s, p, null, sp.amount!, sp.name);
      return;
    case 'gotojail':
      sendToJail(s, p);
      return;
    default:
      return;
  }
}

function drawCard(s: BState, p: BPlayer) {
  const id = s.deck.shift();
  if (!id) return;
  const card = CARD_BY_ID[id];
  s.card = { id, by: p.id, seq: (s.card?.seq ?? 0) + 1 };
  log(s, { p: p.id }, ` drew a Headline: “${card.text}”`);
  const e = card.effect;
  if (e.kind !== 'free') s.deck.push(id);
  switch (e.kind) {
    case 'free':
      p.freeCards++;
      return;
    case 'gain':
      p.cash += e.amount;
      return;
    case 'pay':
      charge(s, p, null, e.amount, 'Headlines');
      return;
    case 'jail':
      sendToJail(s, p);
      return;
    case 'move':
      moveTo(s, p, e.to);
      land(s, p);
      return;
    case 'back':
      p.pos = (p.pos - e.n + BOARD_SIZE) % BOARD_SIZE;
      land(s, p);
      return;
    case 'nearestTransit': {
      let i = p.pos;
      do i = (i + 1) % BOARD_SIZE;
      while (SPACES[i].kind !== 'transit');
      moveTo(s, p, i);
      land(s, p);
      return;
    }
    case 'repairs': {
      let total = 0;
      for (const o of Object.values(s.props)) {
        if (o.owner !== p.id) continue;
        total += o.level === 5 ? e.tower : o.level * e.house;
      }
      if (total) charge(s, p, null, total, 'inspection');
      return;
    }
    case 'collectEach':
      for (const q of activePlayers(s)) if (q !== p) charge(s, q, p, e.amount, 'birthday');
      return;
    case 'payEach':
      for (const q of activePlayers(s)) if (q !== p) charge(s, p, q, e.amount, 'council duties');
      return;
  }
}

/** After a move (and any buy / auction) is resolved: roll again on doubles, otherwise the turn may end. */
function afterMove(s: BState) {
  const p = current(s);
  s.phase = s.again && !p.jailed && !p.bankrupt ? 'roll' : 'done';
}

function rollMove(s: BState, p: BPlayer, n: number) {
  moveBy(s, p, n);
  land(s, p);
  if (s.phase !== 'buy') afterMove(s);
}

function nextTurn(s: BState) {
  s.doubles = 0;
  s.again = false;
  s.card = null;
  const n = s.players.length;
  let i = s.turn;
  for (let k = 0; k < n; k++) {
    i = (i + 1) % n;
    if (!s.players[i].bankrupt) break;
  }
  if (i <= s.turn) {
    s.round++;
    const { limitRounds, endsAt } = s.opts;
    if ((limitRounds && s.round > limitRounds) || (endsAt && clock.now() >= endsAt)) {
      s.turn = i;
      endGame(s, 'limit');
      return;
    }
  }
  s.turn = i;
  s.phase = 'roll';
}

function endGame(s: BState, why: 'last' | 'limit' | 'empty') {
  s.phase = 'over';
  s.ended = why;
  s.auction = null;
  s.trades = [];
  s.debts = [];
}

function startAuction(s: BState, space: number) {
  s.phase = 'auction';
  s.auction = { space, bid: 0, bidder: null, passed: [], deadline: clock.now() + AUCTION_MS };
  log(s, `${SPACES[space].name} is up for auction`);
}

function endAuction(s: BState) {
  const a = s.auction!;
  s.auction = null;
  const w = pl(s, a.bidder);
  if (w && !w.bankrupt && w.cash >= a.bid) {
    w.cash -= a.bid;
    s.props[a.space] = { owner: w.id, level: 0, mortgaged: false };
    log(s, { p: w.id }, ` won ${SPACES[a.space].name} at auction for ${money(a.bid)}`);
  } else {
    log(s, `Nobody bought ${SPACES[a.space].name}`);
  }
  afterMove(s);
}

function maybeEndAuction(s: BState) {
  const a = s.auction;
  if (!a) return;
  const left = activePlayers(s).filter((p) => !a.passed.includes(p.id) && p.id !== a.bidder);
  if (left.length === 0) endAuction(s);
}

/** Give up (call sellAllBuildings first): everything goes to the creditor, or back to the bank. */
function goBankrupt(s: BState, p: BPlayer, creditor: BPlayer | null) {
  if (creditor && !creditor.bankrupt) {
    creditor.cash += p.cash;
    creditor.freeCards += p.freeCards;
    for (const o of Object.values(s.props)) if (o.owner === p.id) o.owner = creditor.id;
    log(s, { p: p.id }, ' went bankrupt — everything goes to ', { p: creditor.id });
  } else {
    for (const [k, o] of Object.entries(s.props)) if (o.owner === p.id) delete s.props[Number(k)];
    for (let k = 0; k < p.freeCards; k++) s.deck.push('free');
    log(s, { p: p.id }, p.left ? ' left — their property goes back to the bank' : ' went bankrupt — their property goes back to the bank');
  }
  p.cash = 0;
  p.freeCards = 0;
  p.bankrupt = true;
  p.jailed = false;
  s.debts = s.debts.filter((d) => d.from !== p.id).map((d) => (d.to === p.id ? { ...d, to: null } : d));
  s.trades = s.trades.filter((t) => t.from !== p.id && t.to !== p.id);
  const a = s.auction;
  if (a) {
    if (a.bidder === p.id) {
      a.bidder = null;
      a.bid = 0;
    }
    a.passed = a.passed.filter((x) => x !== p.id);
  }
}

/** Cash from selling `p`'s buildings at half price (done before bankruptcy hands things over). */
function sellAllBuildings(s: BState, p: BPlayer) {
  for (const [k, o] of Object.entries(s.props)) {
    if (o.owner !== p.id || !o.level) continue;
    p.cash += Math.floor((o.level * houseCost(Number(k))) / 2);
    o.level = 0;
  }
}

function validBundle(s: BState, owner: BPlayer, b: unknown): b is Bundle {
  if (!b || typeof b !== 'object') return false;
  const x = b as Bundle;
  if (!Array.isArray(x.spaces) || x.spaces.length > BOARD_SIZE) return false;
  if (!Number.isInteger(x.cash) || x.cash < 0 || x.cash > owner.cash) return false;
  if (!Number.isInteger(x.cards) || x.cards < 0 || x.cards > owner.freeCards) return false;
  if (new Set(x.spaces).size !== x.spaces.length) return false;
  for (const i of x.spaces) {
    if (!Number.isInteger(i) || !isOwnable(i)) return false;
    if (s.props[i]?.owner !== owner.id) return false;
    if (!tradeable(s, i)) return false;
  }
  return true;
}

/** A property can change hands only when its district has no buildings. */
export function tradeable(s: BState, i: number) {
  const d = SPACES[i].district;
  if (!d) return true;
  return districtSpaces(d).every((j) => !s.props[j]?.level);
}

const emptyBundle = (b: Bundle) => b.spaces.length === 0 && b.cash === 0 && b.cards === 0;

function tradeError(s: BState, t: Trade): string | null {
  const a = pl(s, t.from);
  const b = pl(s, t.to);
  if (!a || !b || a.bankrupt || b.bankrupt) return 'That player is out';
  if (!validBundle(s, a, t.give) || !validBundle(s, b, t.get)) return 'That trade is no longer possible';
  if ((t.give.cash > 0 && owes(s, a.id)) || (t.get.cash > 0 && owes(s, b.id))) return 'Pay your debts before trading cash away';
  return null;
}

function doTrade(s: BState, t: Trade) {
  const a = pl(s, t.from)!;
  const b = pl(s, t.to)!;
  const move = (x: BPlayer, y: BPlayer, bundle: Bundle) => {
    x.cash -= bundle.cash;
    y.cash += bundle.cash;
    x.freeCards -= bundle.cards;
    y.freeCards += bundle.cards;
    for (const i of bundle.spaces) s.props[i].owner = y.id;
  };
  move(a, b, t.give);
  move(b, a, t.get);
  log(s, { p: a.id }, ' and ', { p: b.id }, ' made a trade');
}

/** Housekeeping after every change: pay debts, drop stale trades, end the game / advance the turn. */
function settle(s: BState) {
  if (s.phase === 'over') return;
  settleDebts(s);
  s.trades = s.trades.filter((t) => !tradeError(s, t));
  const act = activePlayers(s);
  if (act.length <= 1) {
    endGame(s, act.length === 1 ? 'last' : 'empty');
    return;
  }
  if (current(s).bankrupt && !s.auction) nextTurn(s);
}

const ok = (s: BState): ActionReturn<BState> => {
  settle(s);
  return { state: s };
};

function ownProp(s: BState, p: BPlayer, space: unknown): { i: number; o: Owned } | { error: string } {
  if (typeof space !== 'number' || !Number.isInteger(space) || !isOwnable(space)) return { error: 'Not a property' };
  const o = s.props[space];
  if (!o || o.owner !== p.id) return { error: 'You don’t own that' };
  return { i: space, o };
}

const numOpt = (v: unknown, allowed: number[], def: number) => (allowed.includes(Number(v)) ? Number(v) : def);

export const boomtown: GameModule<BState, BAction, BView> = {
  meta: {
    id: 'boomtown',
    name: 'Boomtown',
    description: 'Roll around town, buy up streets, build and collect rent. Last tycoon standing wins.',
    icon: '🏘️',
    minPlayers: 2,
    maxPlayers: 6,
    // A player who leaves goes bankrupt to the bank and the game carries on; newcomers watch.
    joinMidGame: true,
    lateJoiners: 'watch',
    options: [
      {
        key: 'cash',
        label: 'Starting cash',
        type: 'select',
        choices: [
          { value: 1000, label: '$1000' },
          { value: 1500, label: '$1500' },
          { value: 2000, label: '$2000' },
        ],
        default: 1500,
      },
      {
        key: 'limit',
        label: 'Game length',
        type: 'select',
        choices: [
          { value: 'none', label: 'Until one is left' },
          { value: 'r15', label: '15 rounds' },
          { value: 'r25', label: '25 rounds' },
          { value: 't30', label: '30 minutes' },
          { value: 't60', label: '60 minutes' },
          { value: 't90', label: '90 minutes' },
        ],
        default: 'none',
      },
      {
        key: 'auctions',
        label: 'Auction unbought property',
        type: 'select',
        choices: [
          { value: 'on', label: 'On' },
          { value: 'off', label: 'Off' },
        ],
        default: 'on',
      },
    ],
  },

  setup({ players, options, random }) {
    const startCash = numOpt(options.cash, [1000, 1500, 2000], 1500);
    const limit = String(options.limit ?? 'none');
    const m = /^([rt])(\d+)$/.exec(limit);
    const s: BState = {
      opts: {
        startCash,
        auctions: options.auctions !== 'off',
        limitRounds: m?.[1] === 'r' ? Number(m[2]) : null,
        endsAt: m?.[1] === 't' ? clock.now() + Number(m[2]) * 60_000 : null,
      },
      players: players.map((id) => ({ id, cash: startCash, pos: 0, jailed: false, jailTurns: 0, freeCards: 0, bankrupt: false })),
      turn: 0,
      phase: 'roll',
      round: 1,
      dice: null,
      rollSeq: 0,
      doubles: 0,
      again: false,
      props: {},
      deck: shuffle(CARDS.map((c) => c.id), random),
      card: null,
      debts: [],
      auction: null,
      trades: [],
      nextTradeId: 1,
      log: [],
      logSeq: 0,
      ended: null,
    };
    log(s, 'Welcome to Boomtown! ', { p: players[0] }, ' goes first');
    return s;
  },

  action(s, pid, a, random) {
    if (s.phase === 'over') return { error: 'The game is over' };
    const me = pl(s, pid);
    if (!me || me.bankrupt) return { error: 'You’re not in this game' };
    if (!a || typeof a !== 'object') return { error: 'Bad action' };
    const isTurn = current(s) === me;
    const calm = s.phase !== 'auction';

    switch (a.type) {
      case 'roll': {
        if (!isTurn) return { error: 'Not your turn' };
        if (s.phase !== 'roll') return { error: 'You can’t roll now' };
        if (s.debts.length) return { error: 'Debts must be paid first' };
        const d1 = 1 + Math.floor(random() * 6);
        const d2 = 1 + Math.floor(random() * 6);
        s.dice = [d1, d2];
        s.rollSeq++;
        s.card = null;
        const dbl = d1 === d2;
        const n = d1 + d2;
        if (me.jailed) {
          s.again = false;
          if (dbl) {
            me.jailed = false;
            me.jailTurns = 0;
            log(s, { p: me.id }, ` rolled doubles (${d1}+${d2}) and walked out of the Lock-up`);
            rollMove(s, me, n);
          } else if (++me.jailTurns >= 3) {
            me.jailed = false;
            me.jailTurns = 0;
            log(s, { p: me.id }, ` rolled ${d1}+${d2}, paid the ${money(JAIL_FINE)} fine and left the Lock-up`);
            charge(s, me, null, JAIL_FINE, 'Lock-up fine');
            rollMove(s, me, n);
          } else {
            log(s, { p: me.id }, ` rolled ${d1}+${d2} and stays in the Lock-up`);
            s.phase = 'done';
          }
          return ok(s);
        }
        if (dbl && ++s.doubles >= 3) {
          log(s, { p: me.id }, ` rolled a third double (${d1}+${d2})`);
          sendToJail(s, me);
          s.phase = 'done';
          return ok(s);
        }
        s.again = dbl;
        log(s, { p: me.id }, ` rolled ${d1}+${d2}${dbl ? ' — doubles!' : ''}`);
        rollMove(s, me, n);
        return ok(s);
      }

      case 'payJail':
      case 'useCard': {
        if (!isTurn || s.phase !== 'roll' || !me.jailed) return { error: 'You’re not in the Lock-up' };
        if (s.debts.length) return { error: 'Debts must be paid first' };
        if (a.type === 'payJail') {
          if (me.cash < JAIL_FINE) return { error: 'Not enough cash' };
          me.cash -= JAIL_FINE;
          log(s, { p: me.id }, ` paid ${money(JAIL_FINE)} to leave the Lock-up`);
        } else {
          if (me.freeCards < 1) return { error: 'You have no escape card' };
          me.freeCards--;
          s.deck.push('free');
          log(s, { p: me.id }, ' used an escape card to leave the Lock-up');
        }
        me.jailed = false;
        me.jailTurns = 0;
        return ok(s);
      }

      case 'buy': {
        if (!isTurn || s.phase !== 'buy') return { error: 'Nothing to buy' };
        if (s.debts.length) return { error: 'Debts must be paid first' };
        const sp = SPACES[me.pos];
        if (me.cash < sp.price!) return { error: 'Not enough cash' };
        me.cash -= sp.price!;
        s.props[me.pos] = { owner: me.id, level: 0, mortgaged: false };
        log(s, { p: me.id }, ` bought ${sp.name} for ${money(sp.price!)}`);
        afterMove(s);
        return ok(s);
      }

      case 'decline': {
        if (!isTurn || s.phase !== 'buy') return { error: 'Nothing to decline' };
        if (s.debts.length) return { error: 'Debts must be paid first' };
        if (s.opts.auctions) startAuction(s, me.pos);
        else {
          log(s, { p: me.id }, ` passed on ${SPACES[me.pos].name}`);
          afterMove(s);
        }
        return ok(s);
      }

      case 'bid': {
        const au = s.auction;
        if (!au) return { error: 'No auction running' };
        if (au.passed.includes(me.id)) return { error: 'You passed' };
        const amount = Number(a.amount);
        if (!Number.isInteger(amount) || amount <= au.bid || amount < 1) return { error: `Bid more than ${money(au.bid)}` };
        if (amount > me.cash) return { error: 'Not enough cash' };
        au.bid = amount;
        au.bidder = me.id;
        au.deadline = Math.max(au.deadline, clock.now() + BID_MS);
        maybeEndAuction(s);
        return ok(s);
      }

      case 'pass': {
        const au = s.auction;
        if (!au) return { error: 'No auction running' };
        if (au.bidder === me.id) return { error: 'You’re the highest bidder' };
        if (!au.passed.includes(me.id)) au.passed.push(me.id);
        maybeEndAuction(s);
        return ok(s);
      }

      case 'build': {
        if (!calm) return { error: 'Wait for the auction to finish' };
        if (owes(s, me.id)) return { error: 'Pay your debts first' };
        const r = ownProp(s, me, a.space);
        if ('error' in r) return r;
        const sp = SPACES[r.i];
        if (sp.kind !== 'street') return { error: 'You can only build on streets' };
        const ds = districtSpaces(sp.district!);
        if (!ownsDistrict(s, me.id, sp.district!)) return { error: `You need all of ${DISTRICTS[sp.district!].name} first` };
        if (ds.some((j) => s.props[j].mortgaged)) return { error: 'Buy back the mortgaged streets in this district first' };
        if (r.o.level >= 5) return { error: 'Already has a tower' };
        if (r.o.level > Math.min(...ds.map((j) => s.props[j].level))) return { error: 'Build evenly across the district' };
        const cost = houseCost(r.i);
        if (me.cash < cost) return { error: 'Not enough cash' };
        me.cash -= cost;
        r.o.level++;
        log(s, { p: me.id }, ` built ${r.o.level === 5 ? 'a tower' : 'a house'} on ${sp.name}`);
        return ok(s);
      }

      case 'sell': {
        if (!calm) return { error: 'Wait for the auction to finish' };
        const r = ownProp(s, me, a.space);
        if ('error' in r) return r;
        if (!r.o.level) return { error: 'No buildings there' };
        const ds = districtSpaces(SPACES[r.i].district!);
        if (r.o.level < Math.max(...ds.map((j) => s.props[j].level))) return { error: 'Sell evenly across the district' };
        r.o.level--;
        const back = Math.floor(houseCost(r.i) / 2);
        me.cash += back;
        log(s, { p: me.id }, ` sold a building on ${SPACES[r.i].name} for ${money(back)}`);
        return ok(s);
      }

      case 'mortgage': {
        if (!calm) return { error: 'Wait for the auction to finish' };
        const r = ownProp(s, me, a.space);
        if ('error' in r) return r;
        if (r.o.mortgaged) return { error: 'Already mortgaged' };
        if (!tradeable(s, r.i)) return { error: 'Sell the buildings in this district first' };
        r.o.mortgaged = true;
        me.cash += mortgageValue(r.i);
        log(s, { p: me.id }, ` mortgaged ${SPACES[r.i].name} for ${money(mortgageValue(r.i))}`);
        return ok(s);
      }

      case 'unmortgage': {
        if (!calm) return { error: 'Wait for the auction to finish' };
        if (owes(s, me.id)) return { error: 'Pay your debts first' };
        const r = ownProp(s, me, a.space);
        if ('error' in r) return r;
        if (!r.o.mortgaged) return { error: 'Not mortgaged' };
        const cost = unmortgageCost(r.i);
        if (me.cash < cost) return { error: 'Not enough cash' };
        me.cash -= cost;
        r.o.mortgaged = false;
        log(s, { p: me.id }, ` bought back ${SPACES[r.i].name} for ${money(cost)}`);
        return ok(s);
      }

      case 'end': {
        if (!isTurn) return { error: 'Not your turn' };
        if (s.phase !== 'done') return { error: s.phase === 'roll' ? 'Roll first' : 'Finish your move first' };
        if (s.debts.length) return { error: 'Debts must be paid first' };
        nextTurn(s);
        return ok(s);
      }

      case 'bankrupt': {
        const debt = s.debts.find((d) => d.from === me.id);
        if (debt && s.debts[0] !== debt) return { error: 'Wait for earlier debts to be settled' };
        sellAllBuildings(s, me);
        goBankrupt(s, me, debt ? (pl(s, debt.to) ?? null) : null);
        return ok(s);
      }

      case 'propose': {
        if (s.trades.filter((t) => t.from === me.id).length >= MAX_TRADES_PER_PLAYER) return { error: 'Too many open offers' };
        const to = pl(s, a.to);
        if (!to || to === me || to.bankrupt) return { error: 'Pick another player' };
        if (!validBundle(s, me, a.give) || !validBundle(s, to, a.get)) return { error: 'That trade isn’t possible' };
        const t: Trade = {
          id: s.nextTradeId++,
          from: me.id,
          to: to.id,
          give: { spaces: [...a.give.spaces], cash: a.give.cash, cards: a.give.cards },
          get: { spaces: [...a.get.spaces], cash: a.get.cash, cards: a.get.cards },
        };
        if (emptyBundle(t.give) && emptyBundle(t.get)) return { error: 'Add something to the offer' };
        const err = tradeError(s, t);
        if (err) return { error: err };
        s.trades.push(t);
        log(s, { p: me.id }, ' offered a trade to ', { p: to.id });
        return ok(s);
      }

      case 'accept':
      case 'reject':
      case 'cancel': {
        const t = s.trades.find((x) => x.id === a.id);
        if (!t) return { error: 'That offer is gone' };
        if (a.type === 'cancel') {
          if (t.from !== me.id) return { error: 'Not your offer' };
        } else if (t.to !== me.id) return { error: 'That offer isn’t for you' };
        s.trades = s.trades.filter((x) => x !== t);
        if (a.type === 'accept') {
          if (!calm) {
            s.trades.push(t);
            return { error: 'Wait for the auction to finish' };
          }
          const err = tradeError(s, t);
          if (err) return { error: err };
          doTrade(s, t);
        } else if (a.type === 'reject') log(s, { p: me.id }, ' turned down a trade from ', { p: t.from });
        return ok(s);
      }

      default:
        return { error: 'Unknown action' };
    }
  },

  view(s, pid): BView {
    const { deck, trades, ...rest } = s;
    const mine = trades.filter((t) => t.from === pid || t.to === pid);
    return {
      ...rest,
      deckCount: deck.length,
      trades: mine,
      otherTrades: trades.length - mine.length,
      worth: Object.fromEntries(s.players.map((p) => [p.id, netWorth(s, p.id)])),
    };
  },

  result(s): GameResult | null {
    if (s.phase !== 'over') return null;
    const act = activePlayers(s);
    if (act.length === 0) return { winners: [], draw: true, summary: 'Everyone left' };
    if (s.ended === 'last' || act.length === 1) return { winners: [act[0].id], summary: 'Last tycoon standing' };
    const best = Math.max(...act.map((p) => netWorth(s, p.id)));
    const winners = act.filter((p) => netWorth(s, p.id) === best).map((p) => p.id);
    const why = s.opts.limitRounds ? `${s.opts.limitRounds} rounds played` : 'Time’s up';
    return { winners, summary: `${why} — richest: ${money(best)} net worth` };
  },

  playerLeft(s, pid) {
    const p = pl(s, pid);
    if (!p || p.bankrupt || s.phase === 'over') return { state: s };
    p.left = true;
    sellAllBuildings(s, p);
    p.cash = 0;
    goBankrupt(s, p, null);
    settle(s);
    return { state: s };
  },

  nextTick(s) {
    return s.phase === 'auction' && s.auction ? s.auction.deadline : null;
  },

  tick(s, now) {
    if (!s.auction) return { error: 'No timer' };
    if (now < s.auction.deadline) return { error: 'Not yet' };
    endAuction(s);
    return ok(s);
  },

  // Optional turn timer (turntimer.ts): out of time → the turn is finished safely for you (see turnTimeout).
  turnTimer: { waiting: turnWaiting, timeout: (s, pid, random) => turnTimeout(s, pid, random) },
};

/** Who the turn timer waits on: the debtor at the head of the queue, else the current player (auctions have their own timer). */
function turnWaiting(s: BState): { player: PlayerId; key: string } | null {
  if (s.phase === 'over' || s.phase === 'auction') return null;
  const d = s.debts[0];
  if (d) return { player: d.from, key: `debt:${d.from}:${d.to}:${d.amount}:${d.reason}` };
  return { player: current(s).id, key: `${s.turn}:${s.phase}:${s.rollSeq}` };
}

/**
 * Out of time: finish the player's part safely. Roll (and any doubles), decline purchases (→ auction if on),
 * end the turn. A debt is paid by mortgaging, then selling buildings; only if that still can't cover it does
 * the player go bankrupt (the usual rule for a debt that can't be paid).
 */
function turnTimeout(s: BState, pid: PlayerId, random: () => number): ActionReturn<BState> {
  const act = (a: BAction) => boomtown.action(s, pid, a, random);
  let r: ActionReturn<BState> = { error: 'Nothing to do' };
  for (let guard = 0; guard < 20; guard++) {
    const w = turnWaiting(s);
    if (!w || w.player !== pid) break;
    let step: ActionReturn<BState>;
    if (s.debts[0]) {
      raiseCash(s, pid, act);
      step = s.debts[0]?.from === pid ? act({ type: 'bankrupt' }) : { state: s };
    } else if (s.phase === 'roll') step = act({ type: 'roll' });
    else if (s.phase === 'buy') step = act({ type: 'decline' });
    else if (s.phase === 'done') step = act({ type: 'end' });
    else break;
    if ('error' in step) break;
    r = step;
  }
  return r;
}

/** Mortgages property, then sells buildings, until the debt at the head of the queue (owed by `pid`) is paid. */
function raiseCash(s: BState, pid: PlayerId, act: (a: BAction) => ActionReturn<BState>) {
  const owned = () => Object.keys(s.props).map(Number).filter((i) => s.props[i].owner === pid);
  for (let guard = 0; guard < 200 && s.debts[0]?.from === pid; guard++) {
    const done =
      owned().some((i) => !s.props[i].mortgaged && tradeable(s, i) && !('error' in act({ type: 'mortgage', space: i }))) ||
      owned().some((i) => s.props[i].level > 0 && !('error' in act({ type: 'sell', space: i })));
    if (!done) return;
  }
}
