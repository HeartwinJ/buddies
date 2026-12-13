/**
 * Shared playing-card helpers for the card games (Go Fish, Rummy, President, Poker…).
 * Not a game module itself.
 *
 * A card is a compact 2-character code: rank then suit, e.g. "As" (ace of spades), "Td" (ten of diamonds),
 * "2c". Ranks: 2 3 4 5 6 7 8 9 T J Q K A · suits: c d h s (clubs, diamonds, hearts, spades).
 * Codes are plain strings so states and views serialise cheaply.
 */

export type Card = string;
export type Suit = 'c' | 'd' | 'h' | 's';
export type Rank = '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | 'T' | 'J' | 'Q' | 'K' | 'A';

/** Low to high (ace high). */
export const RANKS: readonly Rank[] = ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A'];
export const SUITS: readonly Suit[] = ['c', 'd', 'h', 's'];

export const SUIT_SYMBOL: Record<Suit, string> = { c: '♣', d: '♦', h: '♥', s: '♠' };
export const SUIT_NAME: Record<Suit, string> = { c: 'clubs', d: 'diamonds', h: 'hearts', s: 'spades' };
export const RANK_NAME: Record<Rank, string> = {
  '2': 'two', '3': 'three', '4': 'four', '5': 'five', '6': 'six', '7': 'seven', '8': 'eight',
  '9': 'nine', T: 'ten', J: 'jack', Q: 'queen', K: 'king', A: 'ace',
};
/** Plural rank names for messages like "Do you have any sevens?". */
export const RANK_PLURAL: Record<Rank, string> = {
  '2': 'twos', '3': 'threes', '4': 'fours', '5': 'fives', '6': 'sixes', '7': 'sevens', '8': 'eights',
  '9': 'nines', T: 'tens', J: 'jacks', Q: 'queens', K: 'kings', A: 'aces',
};
/** Short display label for a rank ("10" instead of "T"). */
export const rankLabel = (r: Rank | string) => (r === 'T' ? '10' : r);

export const rankOf = (c: Card) => c[0] as Rank;
export const suitOf = (c: Card) => c[1] as Suit;
/** 2..14 (ace high). */
export const rankValue = (r: Rank | string) => RANKS.indexOf(r as Rank) + 2;
export const isRed = (c: Card) => c[1] === 'd' || c[1] === 'h' || c === JOKER_RED;

/** Jokers (only Literature uses them): rank 'X', then r(ed) / b(lack). Not valid for isCard(). */
export const JOKER_RED: Card = 'Xr';
export const JOKER_BLACK: Card = 'Xb';
export const isJoker = (c: Card) => c === JOKER_RED || c === JOKER_BLACK;

export function isCard(c: unknown): c is Card {
  return typeof c === 'string' && c.length === 2 && RANKS.includes(c[0] as Rank) && SUITS.includes(c[1] as Suit);
}

/** "A♠", "10♦". */
export function cardLabel(c: Card): string {
  if (isJoker(c)) return c === JOKER_RED ? 'Red joker' : 'Black joker';
  return `${rankLabel(rankOf(c))}${SUIT_SYMBOL[suitOf(c)]}`;
}

/** A fresh, ordered 52-card deck. */
export function newDeck(): Card[] {
  const d: Card[] = [];
  for (const s of SUITS) for (const r of RANKS) d.push(r + s);
  return d;
}

/** Fisher–Yates shuffle in place, using the game's deterministic random source. Returns the same array. */
export function shuffle<T>(arr: T[], random: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(random() * (i + 1)));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** A newly shuffled deck. */
export function shuffledDeck(random: () => number): Card[] {
  return shuffle(newDeck(), random);
}

/**
 * Deals `perPlayer` cards to each of `players` hands, one at a time round the table, from the top
 * (end) of `deck` (mutated). With perPlayer = 'all' the whole deck is dealt (some hands get one more).
 */
export function deal(deck: Card[], players: number, perPlayer: number | 'all'): Card[][] {
  const hands: Card[][] = Array.from({ length: players }, () => []);
  const total = perPlayer === 'all' ? deck.length : Math.min(deck.length, perPlayer * players);
  for (let i = 0; i < total; i++) hands[i % players].push(deck.pop()!);
  return hands;
}

/** Removes `cards` from `hand` (mutated). Returns false (and leaves hand untouched) unless all are present. */
export function removeCards(hand: Card[], cards: Card[]): boolean {
  const idx: number[] = [];
  for (const c of cards) {
    const i = hand.findIndex((h, k) => h === c && !idx.includes(k));
    if (i < 0) return false;
    idx.push(i);
  }
  idx.sort((a, b) => b - a).forEach((i) => hand.splice(i, 1));
  return true;
}

/** True if `cards` is an array of distinct valid card codes. */
export function validCardList(cards: unknown, min = 1, max = 52): cards is Card[] {
  return Array.isArray(cards) && cards.length >= min && cards.length <= max && cards.every(isCard) && new Set(cards).size === cards.length;
}

/** Sort by rank (using `order`, ace high by default) then suit. Returns a new array. */
export function sortCards(cards: Card[], order: readonly string[] = RANKS): Card[] {
  return [...cards].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]) || SUITS.indexOf(suitOf(a)) - SUITS.indexOf(suitOf(b)));
}

/** Sort by suit then rank. Returns a new array. */
export function sortBySuit(cards: Card[], order: readonly string[] = RANKS): Card[] {
  return [...cards].sort((a, b) => SUITS.indexOf(suitOf(a)) - SUITS.indexOf(suitOf(b)) || order.indexOf(a[0]) - order.indexOf(b[0]));
}
