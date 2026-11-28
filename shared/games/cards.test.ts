import { describe, it, expect } from 'vitest';
import {
  cardLabel, deal, isCard, isRed, newDeck, rankLabel, rankOf, rankValue, removeCards, shuffle, shuffledDeck,
  sortBySuit, sortCards, suitOf, validCardList, RANKS, RANK_NAME, RANK_PLURAL, SUITS, SUIT_NAME, SUIT_SYMBOL,
} from './cards.ts';

let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);

describe('deck and shuffle', () => {
  it('deck has 52 distinct cards', () => {
    const d = newDeck();
    expect(d).toHaveLength(52);
    expect(new Set(d).size).toBe(52);
  });
  it('every card code is valid', () => {
    expect(newDeck().every(isCard)).toBe(true);
  });
  it('bad codes rejected', () => {
    expect(isCard('1s')).toBe(false);
    expect(isCard('Ax')).toBe(false);
    expect(isCard('As ')).toBe(false);
    expect(isCard(5)).toBe(false);
  });
  it('shuffled deck keeps all cards', () => {
    seed = 7;
    const s = shuffledDeck(rnd);
    expect(s).toHaveLength(52);
    expect(new Set(s).size).toBe(52);
  });
  it('shuffle changes the order', () => {
    seed = 7;
    expect(shuffledDeck(rnd).join()).not.toBe(newDeck().join());
  });
  it('shuffle is deterministic for a seed', () => {
    seed = 99;
    const a = shuffledDeck(rnd).join();
    seed = 99;
    expect(shuffledDeck(rnd).join()).toBe(a);
  });
  it('shuffle handles tiny arrays', () => {
    expect(shuffle([1], rnd)).toEqual([1]);
    expect(shuffle([], rnd)).toEqual([]);
  });
  it('shuffle handles random near 1', () => {
    const r = shuffle([1, 2, 3], () => 0.9999999);
    expect(r).toHaveLength(3);
    expect([...r].sort()).toEqual([1, 2, 3]);
  });
  it('shuffle returns the same array (in place)', () => {
    const a = [1, 2, 3, 4];
    expect(shuffle(a, rnd)).toBe(a);
  });
});

describe('deal', () => {
  it('deal 7 to 4 players', () => {
    seed = 7;
    const deck = shuffledDeck(rnd);
    const hands = deal(deck, 4, 7);
    expect(hands).toHaveLength(4);
    expect(hands.every((h) => h.length === 7)).toBe(true);
    expect(deck).toHaveLength(24);
  });
  it('deal all to 5 players', () => {
    const all = deal(shuffledDeck(rnd), 5, 'all');
    expect(all.map((h) => h.length)).toEqual([11, 11, 10, 10, 10]);
  });
  it('deal stops when the deck runs out', () => {
    const short = deal(['As', 'Kd', 'Qc'], 2, 5);
    expect(short[0]).toHaveLength(2);
    expect(short[1]).toHaveLength(1);
  });
  it('deals from the top (end) of the deck round the table', () => {
    expect(deal(['2c', '3c', '4c', '5c'], 2, 2)).toEqual([['5c', '3c'], ['4c', '2c']]);
  });
});

describe('hand helpers', () => {
  it('removeCards is all-or-nothing', () => {
    const h = ['As', 'Kd', 'Qc', 'As'];
    expect(removeCards(h, ['As', '2c'])).toBe(false);
    expect(h).toHaveLength(4);
  });
  it('removeCards removes one copy each', () => {
    const h = ['As', 'Kd', 'Qc', 'As'];
    expect(removeCards(h, ['As', 'Qc'])).toBe(true);
    expect(h).toEqual(['Kd', 'As']);
  });
  it('removeCards needs a separate copy for each duplicate requested', () => {
    const h = ['As', 'Kd'];
    expect(removeCards(h, ['As', 'As'])).toBe(false);
    expect(h).toEqual(['As', 'Kd']);
    const h2 = ['As', 'Kd', 'As'];
    expect(removeCards(h2, ['As', 'As'])).toBe(true);
    expect(h2).toEqual(['Kd']);
  });
  it('validCardList', () => {
    expect(validCardList(['As', 'Kd'])).toBe(true);
    expect(validCardList(['As', 'As'])).toBe(false);
    expect(validCardList([])).toBe(false);
    expect(validCardList('As')).toBe(false);
  });
  it('validCardList honours min/max and rejects bad codes', () => {
    expect(validCardList(['As'], 2)).toBe(false);
    expect(validCardList(['As', 'Kd', 'Qc'], 1, 2)).toBe(false);
    expect(validCardList([], 0)).toBe(true);
    expect(validCardList(['As', 'Zz'])).toBe(false);
  });
  it('sort by rank then suit', () => {
    expect(sortCards(['As', '2c', 'Td', '2s'])).toEqual(['2c', '2s', 'Td', 'As']);
  });
  it('sort by suit then rank', () => {
    expect(sortBySuit(['As', '2c', 'Td', '2s'])).toEqual(['2c', 'Td', '2s', 'As']);
  });
  it('sorts with a custom rank order and does not mutate input', () => {
    const order = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K'];
    const input = ['Kc', 'Ac', '2c'];
    expect(sortCards(input, order)).toEqual(['Ac', '2c', 'Kc']);
    expect(sortBySuit(['Kd', 'Ac', 'Ad'], order)).toEqual(['Ac', 'Ad', 'Kd']);
    expect(input).toEqual(['Kc', 'Ac', '2c']);
  });
  it('rank values', () => {
    expect(rankValue('A')).toBe(14);
    expect(rankValue('2')).toBe(2);
    expect(rankValue('T')).toBe(10);
  });
  it('card labels', () => {
    expect(cardLabel('Td')).toBe('10♦');
    expect(cardLabel('As')).toBe('A♠');
  });
  it('misc helpers and tables', () => {
    expect(rankLabel('T')).toBe('10');
    expect(rankLabel('9')).toBe('9');
    expect(rankOf('Qh')).toBe('Q');
    expect(suitOf('Qh')).toBe('h');
    expect(isRed('Qh')).toBe(true);
    expect(isRed('Qd')).toBe(true);
    expect(isRed('Qs')).toBe(false);
    expect(isRed('Qc')).toBe(false);
    expect(RANKS).toHaveLength(13);
    expect(SUITS).toEqual(['c', 'd', 'h', 's']);
    expect(SUIT_SYMBOL.h).toBe('♥');
    expect(SUIT_NAME.c).toBe('clubs');
    expect(RANK_NAME.T).toBe('ten');
    expect(RANK_PLURAL['6']).toBe('sixes');
  });
});
