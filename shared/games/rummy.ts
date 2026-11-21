import type { GameModule, GameResult, PlayerId } from './types.ts';
import { deal, rankOf, rankValue, removeCards, shuffle, shuffledDeck, sortCards, suitOf, validCardList, type Card } from './cards.ts';

/**
 * Rummy (basic rummy, one hand) for 2–6 players.
 * Deal 10 cards each for 2 players, 7 for 3–4, 6 for 5–6; one card starts the discard pile.
 * On your turn: draw the top card of the stock or of the discard pile; then you may lay down melds — sets
 * (3–4 cards of one rank) or runs (3+ consecutive cards of one suit; ace is low A-2-3 or high Q-K-A, no
 * wrapping) — and lay cards off onto any meld on the table; then discard one card. You can't discard the card
 * you just took from the discard pile (unless it's your last card). The first player to empty their hand
 * wins — by melding everything or with a final discard. When the stock runs out the discard pile, except its
 * top card, is shuffled into a new stock; if that leaves nothing to draw the hand ends and the lowest
 * penalty points win (A = 1, 2–10 face value, J/Q/K = 10).
 *
 * Hidden information: view() shows only your own hand (everyone's hands are revealed when the game ends).
 */

export interface Meld {
  id: number;
  kind: 'set' | 'run';
  /** Sets ordered by suit; runs in sequence order. */
  cards: Card[];
  /** Seat that laid it down. */
  by: number;
}

export type RummyLog =
  | { seq: number; kind: 'draw'; by: number; from: 'stock' | 'discard'; card: Card | null }
  | { seq: number; kind: 'meld'; by: number; meld: number; cards: Card[] }
  | { seq: number; kind: 'layoff'; by: number; meld: number; cards: Card[] }
  | { seq: number; kind: 'discard'; by: number; card: Card }
  | { seq: number; kind: 'reshuffle'; count: number }
  | { seq: number; kind: 'out'; by: number }
  | { seq: number; kind: 'stalemate' };

export interface RummyState {
  players: PlayerId[];
  hands: Card[][];
  stock: Card[];
  /** Bottom → top. */
  discard: Card[];
  melds: Meld[];
  nextMeld: number;
  turn: number;
  phase: 'draw' | 'play' | 'over';
  /** The card taken from the discard pile this turn (it can't be thrown straight back). */
  tookDiscard: Card | null;
  winner: number | null;
  log: RummyLog[];
  seq: number;
  /** How many times the discard pile has been shuffled back into the stock (capped so a hand always ends). */
  reshuffles?: number;
}

export type RummyAction =
  | { type: 'draw'; from: 'stock' | 'discard' }
  | { type: 'meld'; cards: Card[] }
  | { type: 'layoff'; meld: number; cards: Card[] }
  | { type: 'discard'; card: Card };

export interface RummyView {
  players: PlayerId[];
  hand: Card[] | null;
  handCounts: number[];
  stockCount: number;
  /** Top of the discard pile (null when empty) and how many cards are in it. */
  discardTop: Card | null;
  discardCount: number;
  melds: Meld[];
  turn: number;
  phase: RummyState['phase'];
  tookDiscard: Card | null;
  winner: number | null;
  /** Everyone's hands, only once the game is over. */
  reveal: Card[][] | null;
  /** Penalty points left in each hand, only once the game is over. */
  points: number[] | null;
  log: RummyLog[];
  seq: number;
}

const LOG_MAX = 40;
/**
 * The stock is rebuilt from the discard pile at most this many times; the next time it runs out the hand ends on
 * points. Without a cap a hand can loop forever (e.g. everyone down to one card that fits no meld on the table).
 */
export const MAX_RESHUFFLES = 2;
/** A log entry before it gets its sequence number (Omit distributed over the union). */
type NoSeq<T> = T extends unknown ? Omit<T, 'seq'> : never;

export const dealSize = (n: number) => (n <= 2 ? 10 : n <= 4 ? 7 : 6);

/** Penalty value of a card left in hand. */
export function cardPoints(c: Card): number {
  const r = rankOf(c);
  if (r === 'A') return 1;
  if (r === 'T' || r === 'J' || r === 'Q' || r === 'K') return 10;
  return Number(r);
}

/** The cards as a set (3–4 of one rank), ordered by suit, or null. */
export function asSet(cards: Card[]): Card[] | null {
  if (cards.length < 3 || cards.length > 4) return null;
  if (!cards.every((c) => rankOf(c) === rankOf(cards[0]))) return null;
  if (new Set(cards.map(suitOf)).size !== cards.length) return null;
  return sortCards(cards);
}

/** The cards as a run (3+ consecutive, one suit; ace low or high, no wrap) in order, or null. */
export function asRun(cards: Card[]): Card[] | null {
  if (cards.length < 3) return null;
  if (!cards.every((c) => suitOf(c) === suitOf(cards[0]))) return null;
  for (const aceLow of [false, true]) {
    const val = (c: Card) => (aceLow && rankOf(c) === 'A' ? 1 : rankValue(rankOf(c)));
    const sorted = [...cards].sort((a, b) => val(a) - val(b));
    if (sorted.every((c, i) => i === 0 || val(c) === val(sorted[i - 1]) + 1)) return sorted;
  }
  return null;
}

/** Classifies a group of cards as a meld. */
export function asMeld(cards: Card[]): { kind: Meld['kind']; cards: Card[] } | null {
  const set = asSet(cards);
  if (set) return { kind: 'set', cards: set };
  const run = asRun(cards);
  if (run) return { kind: 'run', cards: run };
  return null;
}

function push(s: RummyState, e: NoSeq<RummyLog>) {
  s.log.push({ ...(e as RummyLog), seq: ++s.seq });
  if (s.log.length > LOG_MAX) s.log.splice(0, s.log.length - LOG_MAX);
}

/** Refills an empty stock from the discard pile (all but its top card). Ends the hand if nothing can be drawn
 *  or the stock has already been rebuilt MAX_RESHUFFLES times. */
function ensureStock(s: RummyState, random: () => number) {
  if (s.stock.length > 0 || s.phase === 'over') return;
  if (s.discard.length > 1 && (s.reshuffles ?? 0) < MAX_RESHUFFLES) {
    s.reshuffles = (s.reshuffles ?? 0) + 1;
    const top = s.discard.pop()!;
    s.stock = shuffle(s.discard, random);
    s.discard = [top];
    push(s, { kind: 'reshuffle', count: s.stock.length });
    return;
  }
  // Nothing left to draw from: lowest penalty points wins.
  push(s, { kind: 'stalemate' });
  s.phase = 'over';
  const pts = s.hands.map((h) => h.reduce((a, c) => a + cardPoints(c), 0));
  const best = Math.min(...pts);
  const lows = pts.map((p, i) => (p === best ? i : -1)).filter((i) => i >= 0);
  s.winner = lows.length === 1 ? lows[0] : null;
}

function goOut(s: RummyState, p: number) {
  push(s, { kind: 'out', by: p });
  s.phase = 'over';
  s.winner = p;
}

export const rummy: GameModule<RummyState, RummyAction, RummyView> = {
  meta: {
    id: 'rummy',
    name: 'Rummy',
    description: 'Draw, lay down sets and runs, and be first to empty your hand.',
    icon: '🃏',
    minPlayers: 2,
    maxPlayers: 6,
  },

  setup({ players, random }) {
    const stock = shuffledDeck(random);
    const hands = deal(stock, players.length, dealSize(players.length));
    return {
      players: [...players],
      hands,
      stock,
      discard: [stock.pop()!],
      melds: [],
      nextMeld: 1,
      turn: 0,
      phase: 'draw',
      tookDiscard: null,
      winner: null,
      log: [],
      seq: 0,
      reshuffles: 0,
    };
  },

  action(s, playerId, a, random) {
    if (s.phase === 'over') return { error: 'The game is over' };
    const me = s.players.indexOf(playerId);
    if (me < 0) return { error: 'You are not playing' };
    if (me !== s.turn) return { error: 'Not your turn' };
    const hand = s.hands[me];

    switch (a?.type) {
      case 'draw': {
        if (s.phase !== 'draw') return { error: 'You already drew this turn' };
        if (a.from === 'discard') {
          const c = s.discard.pop();
          if (!c) return { error: 'The discard pile is empty' };
          hand.push(c);
          s.tookDiscard = c;
          push(s, { kind: 'draw', by: me, from: 'discard', card: c });
        } else if (a.from === 'stock') {
          const c = s.stock.pop();
          if (!c) return { error: 'The stock is empty' };
          hand.push(c);
          s.tookDiscard = null;
          push(s, { kind: 'draw', by: me, from: 'stock', card: c });
        } else return { error: 'Draw from the stock or the discard pile' };
        s.phase = 'play';
        return { state: s };
      }

      case 'meld': {
        if (s.phase !== 'play') return { error: 'Draw a card first' };
        if (!validCardList(a.cards, 3, 13)) return { error: 'Pick at least 3 cards' };
        const m = asMeld(a.cards);
        if (!m) return { error: 'That’s not a set or a run' };
        if (!removeCards(hand, a.cards)) return { error: 'You don’t hold those cards' };
        const id = s.nextMeld++;
        s.melds.push({ id, kind: m.kind, cards: m.cards, by: me });
        push(s, { kind: 'meld', by: me, meld: id, cards: m.cards });
        if (hand.length === 0) goOut(s, me);
        return { state: s };
      }

      case 'layoff': {
        if (s.phase !== 'play') return { error: 'Draw a card first' };
        const meld = s.melds.find((x) => x.id === a.meld);
        if (!meld) return { error: 'No such meld' };
        if (!validCardList(a.cards, 1, 13)) return { error: 'Pick cards to lay off' };
        const combined = [...meld.cards, ...a.cards];
        const next = meld.kind === 'set' ? asSet(combined) : asRun(combined);
        if (!next) return { error: 'Those cards don’t fit that meld' };
        if (!removeCards(hand, a.cards)) return { error: 'You don’t hold those cards' };
        meld.cards = next;
        push(s, { kind: 'layoff', by: me, meld: meld.id, cards: a.cards });
        if (hand.length === 0) goOut(s, me);
        return { state: s };
      }

      case 'discard': {
        if (s.phase !== 'play') return { error: 'Draw a card first' };
        if (!hand.includes(a.card)) return { error: 'You don’t hold that card' };
        if (a.card === s.tookDiscard && hand.length > 1) return { error: 'You can’t throw back the card you just picked up' };
        removeCards(hand, [a.card]);
        s.discard.push(a.card);
        push(s, { kind: 'discard', by: me, card: a.card });
        s.tookDiscard = null;
        if (hand.length === 0) {
          goOut(s, me);
          return { state: s };
        }
        s.turn = (me + 1) % s.players.length;
        s.phase = 'draw';
        ensureStock(s, random);
        return { state: s };
      }
    }
    return { error: 'Unknown action' };
  },

  view(s, playerId) {
    const me = playerId ? s.players.indexOf(playerId) : -1;
    const over = s.phase === 'over';
    return {
      players: s.players,
      hand: me >= 0 ? s.hands[me] : null,
      handCounts: s.hands.map((h) => h.length),
      stockCount: s.stock.length,
      discardTop: s.discard[s.discard.length - 1] ?? null,
      discardCount: s.discard.length,
      melds: s.melds,
      turn: s.turn,
      phase: s.phase,
      tookDiscard: s.tookDiscard,
      winner: s.winner,
      reveal: over ? s.hands : null,
      points: over ? s.hands.map((h) => h.reduce((a, c) => a + cardPoints(c), 0)) : null,
      // A card drawn from the stock is private to the drawer until the game ends.
      log: s.log.map((e) => (e.kind === 'draw' && e.from === 'stock' && e.by !== me && !over ? { ...e, card: null } : e)),
      seq: s.seq,
    };
  },

  result(s): GameResult | null {
    if (s.phase !== 'over') return null;
    if (s.winner != null && !s.log.some((e) => e.kind === 'stalemate')) return { winners: [s.players[s.winner]], summary: 'Went out!' };
    const pts = s.hands.map((h) => h.reduce((a, c) => a + cardPoints(c), 0));
    const best = Math.min(...pts);
    const winners = s.players.filter((_, i) => pts[i] === best);
    if (winners.length === s.players.length) return { winners: [], draw: true, summary: 'Stock ran out — everyone tied on points' };
    return { winners, summary: `Stock ran out — fewest points left (${best})` };
  },

  // Optional turn timer (turntimer.ts): out of time → draw from the stock (if not drawn yet), then discard a
  // random card (never the one just taken from the discard pile).
  turnTimer: {
    waiting: (s) => (s.phase === 'over' ? null : { player: s.players[s.turn], key: `${s.turn}:${s.phase}` }),
    timeout(s, pid, random) {
      if (s.phase === 'draw') {
        const r = rummy.action(s, pid, { type: 'draw', from: s.stock.length ? 'stock' : 'discard' }, random);
        if ('error' in r) return r;
      }
      const hand = s.hands[s.players.indexOf(pid)];
      const options = hand.length > 1 ? hand.filter((c) => c !== s.tookDiscard) : hand;
      const card = options[Math.min(options.length - 1, Math.floor(random() * options.length))];
      return rummy.action(s, pid, { type: 'discard', card }, random);
    },
  },
};
