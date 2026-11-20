/**
 * Poker hand evaluator: the best 5-card hand out of 5–7 cards.
 * A hand's `score` is a single number: higher wins, equal ties (category first, then kickers).
 */
import { RANK_NAME, RANK_PLURAL, rankOf, rankValue, suitOf, type Card, type Rank } from './cards.ts';

export const CATEGORIES = [
  'High card',
  'Pair',
  'Two pair',
  'Three of a kind',
  'Straight',
  'Flush',
  'Full house',
  'Four of a kind',
  'Straight flush',
] as const;

export interface HandValue {
  score: number;
  /** Index into CATEGORIES. */
  category: number;
  /** e.g. "Two pair, kings and nines". */
  name: string;
  /** The five cards making the hand, most significant first. */
  best: Card[];
}

const RANK_BY_VALUE: Record<number, Rank> = { 1: 'A', 2: '2', 3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8', 9: '9', 10: 'T', 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
const one = (v: number) => RANK_NAME[RANK_BY_VALUE[v]];
const many = (v: number) => RANK_PLURAL[RANK_BY_VALUE[v]];
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

/** Evaluates exactly five cards. */
export function eval5(cards: Card[]): HandValue {
  const vals = cards.map((c) => rankValue(rankOf(c)));
  const flush = cards.every((c) => suitOf(c) === suitOf(cards[0]));
  // Group by value: most cards first, then highest value.
  const counts = new Map<number, number>();
  for (const v of vals) counts.set(v, (counts.get(v) ?? 0) + 1);
  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const distinct = groups.length === 5;
  const sortedDesc = [...vals].sort((a, b) => b - a);
  let straightHigh = 0;
  if (distinct) {
    if (sortedDesc[0] - sortedDesc[4] === 4) straightHigh = sortedDesc[0];
    else if (sortedDesc.join() === '14,5,4,3,2') straightHigh = 5; // the wheel: A-2-3-4-5
  }

  let category: number;
  let ranks: number[];
  if (straightHigh && flush) {
    category = 8;
    ranks = [straightHigh];
  } else if (groups[0][1] === 4) {
    category = 7;
    ranks = [groups[0][0], groups[1][0]];
  } else if (groups[0][1] === 3 && groups[1][1] === 2) {
    category = 6;
    ranks = [groups[0][0], groups[1][0]];
  } else if (flush) {
    category = 5;
    ranks = sortedDesc;
  } else if (straightHigh) {
    category = 4;
    ranks = [straightHigh];
  } else if (groups[0][1] === 3) {
    category = 3;
    ranks = groups.map((g) => g[0]);
  } else if (groups[0][1] === 2 && groups[1][1] === 2) {
    category = 2;
    ranks = groups.map((g) => g[0]);
  } else if (groups[0][1] === 2) {
    category = 1;
    ranks = groups.map((g) => g[0]);
  } else {
    category = 0;
    ranks = sortedDesc;
  }
  let score = category;
  for (let i = 0; i < 5; i++) score = score * 16 + (ranks[i] ?? 0);

  // Order the cards for display: by group (as ranked), wheel ace last.
  const order = (c: Card) => {
    const v = rankValue(rankOf(c));
    if (straightHigh === 5 && v === 14) return -1;
    return (counts.get(v) ?? 0) * 100 + v;
  };
  const best = [...cards].sort((a, b) => order(b) - order(a));

  const g = groups.map((x) => x[0]);
  let name: string;
  switch (category) {
    case 8:
      name = straightHigh === 14 ? 'Royal flush' : `Straight flush, ${one(straightHigh)} high`;
      break;
    case 7:
      name = `Four of a kind, ${many(g[0])}`;
      break;
    case 6:
      name = `Full house, ${many(g[0])} full of ${many(g[1])}`;
      break;
    case 5:
      name = `Flush, ${one(sortedDesc[0])} high`;
      break;
    case 4:
      name = `Straight, ${one(straightHigh)} high`;
      break;
    case 3:
      name = `Three of a kind, ${many(g[0])}`;
      break;
    case 2:
      name = `Two pair, ${many(g[0])} and ${many(g[1])}`;
      break;
    case 1:
      name = `Pair of ${many(g[0])}`;
      break;
    default:
      name = `${cap(one(sortedDesc[0]))} high`;
  }
  return { score, category, name, best };
}

/** Best 5-card hand out of 5–7 cards. */
export function evaluate(cards: Card[]): HandValue {
  if (cards.length < 5) throw new Error('Need at least 5 cards');
  let best: HandValue | null = null;
  const n = cards.length;
  for (let a = 0; a < n; a++)
    for (let b = a + 1; b < n; b++)
      for (let c = b + 1; c < n; c++)
        for (let d = c + 1; d < n; d++)
          for (let e = d + 1; e < n; e++) {
            const v = eval5([cards[a], cards[b], cards[c], cards[d], cards[e]]);
            if (!best || v.score > best.score) best = v;
          }
  return best!;
}
