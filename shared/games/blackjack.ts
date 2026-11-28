import type { GameModule, GameResult, PlayerId } from './types.ts';
import { newDeck, rankOf, shuffle, type Card } from './cards.ts';

/**
 * Blackjack for 1–7 players against the house dealer. No real money: everyone starts with 1,000 chips.
 *
 * Each hand: everyone bets at once (a short timer places the minimum for anyone who hasn't chosen), then
 * two cards each and two for the dealer, one face down. If the dealer shows an ace or a ten-card they peek:
 * a dealer blackjack ends the hand at once. Players then act in seat order — hit, stand, double (one more
 * card, bet doubled) or split a pair once (two hands, each with its own bet; split aces get one card each).
 * Bust over 21 and you lose the bet. Then the dealer turns the hole card and draws to 17, standing on soft
 * 17 (or hitting it, a lobby option). Win pays 1:1, a natural blackjack 3:2, ties push.
 *
 * The shoe (1, 4 or 6 decks) is reshuffled before a hand when it runs low. The game lasts a fixed number
 * of hands, or until everyone is broke; the most chips wins.
 *
 * Hidden information: view() never sends the shoe, and the dealer's hole card is hidden until the dealer
 * plays. Bets are hidden from the others until the cards are dealt.
 */

export const START_CHIPS = 1000;
export const MIN_BET = 10;
/** Bets are in steps of this (so 3:2 always pays whole chips). */
export const BET_STEP = 10;
export const BET_MS = 20_000;
/** Delay between the dealer's cards. */
export const DEALER_MS = 750;
/** Results shown between hands before the next betting round (unless everyone is ready earlier). */
export const SETTLE_MS = 10_000;

/** Deadlines need wall-clock time inside action(); tests may replace `clock.now`. */
export const clock = { now: () => Date.now() };

export type Outcome = 'blackjack' | 'win' | 'push' | 'lose' | 'bust';

export interface BjHand {
  cards: Card[];
  bet: number;
  done: boolean;
  doubled: boolean;
  /** Came from a split (21 on two cards then isn't a blackjack). */
  split: boolean;
  outcome: Outcome | null;
  /** Chips returned to the player when settled (stake included). */
  payout: number;
}

export type BjLog =
  | { seq: number; kind: 'hit' | 'stand' | 'double' | 'split' | 'bust' | 'blackjack'; by: number; card?: Card }
  | { seq: number; kind: 'dealer'; text: string }
  | { seq: number; kind: 'shuffle' };

export interface BjState {
  players: PlayerId[];
  totalHands: number;
  decks: number;
  hitSoft17: boolean;
  handNo: number;
  phase: 'bet' | 'play' | 'dealer' | 'settle' | 'over';
  deadline: number | null;
  chips: number[];
  /** This hand's bet per seat: null = still choosing, 0 = sitting out (broke / left). */
  bets: (number | null)[];
  hands: BjHand[][];
  /** Whose hand is being played: seat and hand index. */
  turn: { seat: number; hand: number } | null;
  dealer: Card[];
  revealed: boolean;
  shoe: Card[];
  left: boolean[];
  ready: boolean[];
  log: BjLog[];
  seq: number;
}

export type BjAction =
  | { type: 'bet'; amount: number }
  | { type: 'hit' }
  | { type: 'stand' }
  | { type: 'double' }
  | { type: 'split' }
  | { type: 'ready' };

export interface BjView {
  players: PlayerId[];
  totalHands: number;
  decks: number;
  hitSoft17: boolean;
  handNo: number;
  phase: BjState['phase'];
  deadline: number | null;
  chips: number[];
  /** During betting: whether each seat has bet (amounts hidden except your own). */
  betPlaced: boolean[];
  /** Bets once dealt (your own always). */
  bets: (number | null)[];
  hands: BjHand[][];
  turn: BjState['turn'];
  /** Dealer cards; the hole card is null until revealed. */
  dealer: (Card | null)[];
  dealerTotal: number | null;
  shoeLeft: number;
  shoeSize: number;
  left: boolean[];
  ready: boolean[];
  /** What you may do right now. */
  can: { hit: boolean; stand: boolean; double: boolean; split: boolean };
  log: BjLog[];
  seq: number;
}

const LOG_MAX = 30;
type NoSeq<T> = T extends unknown ? Omit<T, 'seq'> : never;

/** Blackjack value of a rank: ace 1 (or 11), faces 10. */
export const cardValue = (c: Card) => {
  const r = rankOf(c);
  return r === 'A' ? 1 : r === 'T' || r === 'J' || r === 'Q' || r === 'K' ? 10 : Number(r);
};

/** Best total of a hand, and whether an ace is being counted as 11 (a "soft" total). */
export function handValue(cards: Card[]): { total: number; soft: boolean } {
  let total = 0;
  let aces = 0;
  for (const c of cards) {
    total += cardValue(c);
    if (rankOf(c) === 'A') aces++;
  }
  if (aces && total + 10 <= 21) return { total: total + 10, soft: true };
  return { total, soft: false };
}

export const isBlackjack = (cards: Card[]) => cards.length === 2 && handValue(cards).total === 21;

/** Whether the dealer takes another card. */
export function dealerHits(cards: Card[], hitSoft17: boolean): boolean {
  const { total, soft } = handValue(cards);
  return total < 17 || (total === 17 && soft && hitSoft17);
}

function push(s: BjState, e: NoSeq<BjLog>) {
  s.log.push({ ...(e as BjLog), seq: ++s.seq });
  if (s.log.length > LOG_MAX) s.log.splice(0, s.log.length - LOG_MAX);
}

function freshShoe(decks: number, random: () => number, exclude: Card[] = []): Card[] {
  const shoe: Card[] = [];
  for (let d = 0; d < decks; d++) shoe.push(...newDeck());
  for (const c of exclude) {
    const i = shoe.indexOf(c);
    if (i >= 0) shoe.splice(i, 1);
  }
  return shuffle(shoe, random);
}

/** Reshuffle point: under a quarter of the shoe, and never fewer than 15 cards. */
export const reshuffleAt = (decks: number) => Math.max(15, Math.floor((decks * 52) / 4));

function draw(s: BjState, random: () => number): Card {
  if (!s.shoe.length) {
    // Ran dry mid-hand: a new shoe without the cards on the table.
    const onTable = [...s.dealer, ...s.hands.flat().flatMap((h) => h.cards)];
    s.shoe = freshShoe(s.decks, random, onTable);
    push(s, { kind: 'shuffle' });
  }
  return s.shoe.pop()!;
}

const canBet = (s: BjState, i: number) => !s.left[i] && s.chips[i] >= MIN_BET;

function startBetting(s: BjState, now: number) {
  const n = s.players.length;
  s.turn = null;
  if (s.handNo >= s.totalHands || !s.players.some((_, i) => canBet(s, i))) {
    // The last hand stays on the table.
    s.phase = 'over';
    s.deadline = null;
    return;
  }
  s.hands = Array.from({ length: n }, () => []);
  s.dealer = [];
  s.revealed = false;
  s.ready = Array(n).fill(false);
  s.handNo++;
  s.phase = 'bet';
  s.deadline = now + BET_MS;
  s.bets = s.players.map((_, i) => (canBet(s, i) ? null : 0));
}

function dealHand(s: BjState, random: () => number, now: number) {
  const n = s.players.length;
  if (s.shoe.length < reshuffleAt(s.decks)) {
    s.shoe = freshShoe(s.decks, random);
    push(s, { kind: 'shuffle' });
  }
  for (let i = 0; i < n; i++) {
    const bet = s.bets[i] ?? 0;
    s.chips[i] -= bet;
    s.hands[i] = bet > 0 ? [{ cards: [], bet, done: false, doubled: false, split: false, outcome: null, payout: 0 }] : [];
  }
  for (let round = 0; round < 2; round++) {
    for (let i = 0; i < n; i++) if (s.hands[i].length) s.hands[i][0].cards.push(draw(s, random));
    s.dealer.push(draw(s, random));
  }
  for (let i = 0; i < n; i++) {
    const h = s.hands[i][0];
    if (h && isBlackjack(h.cards)) {
      h.done = true;
      push(s, { kind: 'blackjack', by: i });
    }
  }
  // Dealer peeks under an ace or a ten-card.
  if (cardValue(s.dealer[0]) >= 10 || rankOf(s.dealer[0]) === 'A') {
    if (isBlackjack(s.dealer)) {
      s.revealed = true;
      push(s, { kind: 'dealer', text: 'Dealer has blackjack' });
      settle(s, now);
      return;
    }
  }
  s.phase = 'play';
  s.deadline = null;
  s.turn = null;
  advance(s, now);
}

/** Moves to the next unfinished hand in seat order, or to the dealer. */
function advance(s: BjState, now: number) {
  for (let i = s.turn?.seat ?? 0; i < s.players.length; i++) {
    const k = s.hands[i].findIndex((h) => !h.done);
    if (k >= 0) {
      s.turn = { seat: i, hand: k };
      return;
    }
  }
  s.turn = null;
  s.phase = 'dealer';
  s.revealed = true;
  s.deadline = now + DEALER_MS;
}

function dealerStep(s: BjState, random: () => number, now: number) {
  const live = s.hands.flat().some((h) => h.outcome == null && handValue(h.cards).total <= 21 && !(isBlackjack(h.cards) && !h.split));
  if (live && dealerHits(s.dealer, s.hitSoft17)) {
    s.dealer.push(draw(s, random));
    s.deadline = now + DEALER_MS;
    return;
  }
  const { total } = handValue(s.dealer);
  push(s, { kind: 'dealer', text: total > 21 ? `Dealer busts with ${total}` : `Dealer stands on ${total}` });
  settle(s, now);
}

function settle(s: BjState, now: number) {
  const d = handValue(s.dealer).total;
  const dealerBj = isBlackjack(s.dealer);
  for (let i = 0; i < s.players.length; i++) {
    for (const h of s.hands[i]) {
      const t = handValue(h.cards).total;
      const natural = isBlackjack(h.cards) && !h.split;
      let o: Outcome;
      if (t > 21) o = 'bust';
      else if (natural && !dealerBj) o = 'blackjack';
      else if (dealerBj) o = natural ? 'push' : 'lose';
      else if (d > 21 || t > d) o = 'win';
      else if (t === d) o = 'push';
      else o = 'lose';
      h.outcome = o;
      h.done = true;
      h.payout = o === 'blackjack' ? h.bet + (h.bet * 3) / 2 : o === 'win' ? h.bet * 2 : o === 'push' ? h.bet : 0;
      s.chips[i] += h.payout;
    }
  }
  s.turn = null;
  s.revealed = true;
  s.phase = 'settle';
  s.deadline = now + SETTLE_MS;
  s.ready = s.players.map((_, i) => s.left[i]);
}

/** Legal moves for `seat` right now. */
export function options(s: BjState, seat: number): BjView['can'] {
  const none = { hit: false, stand: false, double: false, split: false };
  if (s.phase !== 'play' || !s.turn || s.turn.seat !== seat) return none;
  const h = s.hands[seat][s.turn.hand];
  const two = h.cards.length === 2;
  return {
    hit: true,
    stand: true,
    double: two && s.chips[seat] >= h.bet,
    split: two && s.hands[seat].length === 1 && cardValue(h.cards[0]) === cardValue(h.cards[1]) && s.chips[seat] >= h.bet,
  };
}

/** After a card lands on hand `h`: bust or 21 ends it. */
function checkHand(s: BjState, seat: number, h: BjHand) {
  const t = handValue(h.cards).total;
  if (t > 21) {
    h.done = true;
    push(s, { kind: 'bust', by: seat });
  } else if (t === 21) h.done = true;
}

const num = (v: unknown, choices: number[], d: number) => (choices.includes(Number(v)) ? Number(v) : d);

export const blackjack: GameModule<BjState, BjAction, BjView> = {
  meta: {
    id: 'blackjack',
    name: 'Blackjack',
    description: 'Beat the dealer to 21 without going bust — play chips only.',
    icon: '🃏',
    minPlayers: 1,
    maxPlayers: 7,
    // Late arrivals watch; someone who leaves is dropped instead of stopping everyone's game.
    joinMidGame: true,
    lateJoiners: 'watch',
    options: [
      {
        key: 'hands',
        label: 'Hands',
        type: 'select',
        choices: [
          { value: 5, label: '5' },
          { value: 10, label: '10' },
          { value: 20, label: '20' },
        ],
        default: 10,
      },
      {
        key: 'decks',
        label: 'Decks in the shoe',
        type: 'select',
        choices: [
          { value: 1, label: '1' },
          { value: 4, label: '4' },
          { value: 6, label: '6' },
        ],
        default: 4,
      },
      {
        key: 'soft17',
        label: 'Dealer on soft 17',
        type: 'select',
        choices: [
          { value: 'stand', label: 'Stands' },
          { value: 'hit', label: 'Hits' },
        ],
        default: 'stand',
      },
    ],
  },

  setup({ players, options: o, random }) {
    const n = players.length;
    const decks = num(o.decks, [1, 4, 6], 4);
    const s: BjState = {
      players: [...players],
      totalHands: num(o.hands, [5, 10, 20], 10),
      decks,
      hitSoft17: o.soft17 === 'hit',
      handNo: 0,
      phase: 'bet',
      deadline: null,
      chips: Array(n).fill(START_CHIPS),
      bets: Array(n).fill(null),
      hands: [],
      turn: null,
      dealer: [],
      revealed: false,
      shoe: freshShoe(decks, random),
      left: Array(n).fill(false),
      ready: Array(n).fill(false),
      log: [],
      seq: 0,
    };
    startBetting(s, clock.now());
    return s;
  },

  action(s, playerId, a, random) {
    if (s.phase === 'over') return { error: 'The game is over' };
    const me = s.players.indexOf(playerId);
    if (me < 0 || s.left[me]) return { error: 'You are not playing' };
    const now = clock.now();
    switch (a?.type) {
      case 'bet': {
        if (s.phase !== 'bet') return { error: 'Not betting now' };
        if (s.bets[me] !== null) return { error: s.bets[me] === 0 ? 'You’re out of chips' : 'You already bet' };
        const amt = a.amount;
        if (typeof amt !== 'number' || !Number.isInteger(amt) || amt % BET_STEP !== 0) return { error: `Bet in steps of ${BET_STEP}` };
        if (amt < MIN_BET) return { error: `Minimum bet is ${MIN_BET}` };
        if (amt > s.chips[me]) return { error: 'Not enough chips' };
        s.bets[me] = amt;
        s.seq++;
        if (s.bets.every((b) => b !== null)) dealHand(s, random, now);
        return { state: s };
      }
      case 'hit':
      case 'stand':
      case 'double':
      case 'split': {
        if (s.phase !== 'play') return { error: 'Not your turn' };
        const can = options(s, me);
        if (!can[a.type]) return { error: a.type === 'hit' || a.type === 'stand' ? 'Not your turn' : `You can’t ${a.type} now` };
        const hands = s.hands[me];
        const h = hands[s.turn!.hand];
        if (a.type === 'stand') {
          h.done = true;
          push(s, { kind: 'stand', by: me });
        } else if (a.type === 'hit') {
          const c = draw(s, random);
          h.cards.push(c);
          push(s, { kind: 'hit', by: me, card: c });
          checkHand(s, me, h);
        } else if (a.type === 'double') {
          s.chips[me] -= h.bet;
          h.bet *= 2;
          h.doubled = true;
          const c = draw(s, random);
          h.cards.push(c);
          push(s, { kind: 'double', by: me, card: c });
          h.done = true;
          if (handValue(h.cards).total > 21) push(s, { kind: 'bust', by: me });
        } else {
          s.chips[me] -= h.bet;
          const aces = rankOf(h.cards[0]) === 'A';
          const second: BjHand = { cards: [h.cards.pop()!], bet: h.bet, done: false, doubled: false, split: true, outcome: null, payout: 0 };
          h.split = true;
          hands.push(second);
          push(s, { kind: 'split', by: me });
          for (const x of hands) {
            x.cards.push(draw(s, random));
            if (aces) x.done = true;
            else checkHand(s, me, x);
          }
        }
        if (h.done || hands.every((x) => x.done)) advance(s, now);
        return { state: s };
      }
      case 'ready': {
        if (s.phase !== 'settle') return { error: 'Not between hands' };
        s.ready[me] = true;
        if (s.ready.every(Boolean)) startBetting(s, now);
        return { state: s };
      }
    }
    return { error: 'Unknown action' };
  },

  nextTick(s) {
    return s.phase === 'bet' || s.phase === 'dealer' || s.phase === 'settle' ? s.deadline : null;
  },

  tick(s, now, random) {
    if (s.deadline == null || now < s.deadline - 50) return { error: 'Too early' };
    if (s.phase === 'bet') {
      // Out of time: the minimum bet for anyone who hasn't chosen.
      s.bets = s.bets.map((b) => (b === null ? MIN_BET : b));
      dealHand(s, random, now);
      return { state: s };
    }
    if (s.phase === 'dealer') {
      dealerStep(s, random, now);
      return { state: s };
    }
    if (s.phase === 'settle') {
      startBetting(s, now);
      return { state: s };
    }
    return { error: 'No timer' };
  },

  playerLeft(s, playerId) {
    const i = s.players.indexOf(playerId);
    if (i < 0 || s.left[i]) return { state: s };
    s.left[i] = true;
    s.ready[i] = true;
    const now = clock.now();
    if (s.phase === 'over') return { state: s };
    if (s.left.every(Boolean)) {
      s.phase = 'over';
      s.deadline = null;
      return { state: s };
    }
    if (s.phase === 'bet' && s.bets[i] === null) {
      s.bets[i] = 0;
      // Everyone else has bet: deal on the next tick (dealing needs the random source).
      if (s.bets.every((b) => b !== null)) s.deadline = now;
    } else if (s.phase === 'play') {
      for (const h of s.hands[i]) h.done = true;
      if (s.turn?.seat === i) advance(s, now);
    } else if (s.phase === 'settle' && s.ready.every(Boolean)) startBetting(s, now);
    return { state: s };
  },

  view(s, playerId) {
    const me = playerId ? s.players.indexOf(playerId) : -1;
    const betting = s.phase === 'bet';
    const dealerShown = s.revealed ? s.dealer : s.dealer.map((c, k) => (k === 1 ? null : c));
    return {
      players: s.players,
      totalHands: s.totalHands,
      decks: s.decks,
      hitSoft17: s.hitSoft17,
      handNo: s.handNo,
      phase: s.phase,
      deadline: s.deadline,
      chips: s.chips,
      betPlaced: s.bets.map((b) => b !== null && b > 0),
      bets: betting ? s.bets.map((b, i) => (i === me ? b : null)) : s.bets,
      hands: s.hands,
      turn: s.turn,
      dealer: dealerShown,
      dealerTotal: s.dealer.length ? handValue(dealerShown.filter((c): c is Card => !!c)).total : null,
      shoeLeft: s.shoe.length,
      shoeSize: s.decks * 52,
      left: s.left,
      ready: s.ready,
      can: me >= 0 ? options(s, me) : { hit: false, stand: false, double: false, split: false },
      log: s.log,
      seq: s.seq,
    };
  },

  result(s): GameResult | null {
    if (s.phase !== 'over') return null;
    const inGame = s.players.map((_, i) => i).filter((i) => !s.left[i]);
    const pool = inGame.length ? inGame : s.players.map((_, i) => i);
    const top = Math.max(...pool.map((i) => s.chips[i]));
    const winners = pool.filter((i) => s.chips[i] === top).map((i) => s.players[i]);
    if (winners.length > 1 && winners.length === pool.length) return { winners: [], draw: true, summary: `Everyone finished with ${top} chips` };
    if (top === 0) return { winners: [], draw: true, summary: 'The house wins — everyone went broke' };
    return { winners, summary: `${top.toLocaleString('en-US')} chips` };
  },

  // Optional turn timer: out of time → stand. (Betting has its own short timer that bets the minimum.)
  turnTimer: {
    waiting: (s) => (s.phase === 'play' && s.turn ? { player: s.players[s.turn.seat], key: `${s.handNo}:${s.seq}` } : null),
    timeout: (s, pid, random) => blackjack.action(s, pid, { type: 'stand' }, random),
  },
};
