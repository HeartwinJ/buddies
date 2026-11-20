// Unit tests for the shared playing-card helpers. Run: npx tsx scripts/test-cards.ts
import { cardLabel, deal, isCard, newDeck, rankValue, removeCards, shuffle, shuffledDeck, sortBySuit, sortCards, validCardList } from '../shared/games/cards.ts';

let failed = 0;
const ok = (c: unknown, m: string) => {
  if (c) console.log('ok -', m);
  else {
    failed++;
    console.error('FAIL -', m);
  }
};

let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);

{
  const d = newDeck();
  ok(d.length === 52 && new Set(d).size === 52, 'deck has 52 distinct cards');
  ok(d.every(isCard), 'every card code is valid');
  ok(!isCard('1s') && !isCard('Ax') && !isCard('As ') && !isCard(5), 'bad codes rejected');
  const s = shuffledDeck(rnd);
  ok(s.length === 52 && new Set(s).size === 52, 'shuffled deck keeps all cards');
  ok(s.join() !== d.join(), 'shuffle changes the order');
  seed = 99;
  const a = shuffledDeck(rnd).join();
  seed = 99;
  ok(shuffledDeck(rnd).join() === a, 'shuffle is deterministic for a seed');
  ok(shuffle([1], rnd).length === 1 && shuffle([], rnd).length === 0, 'shuffle handles tiny arrays');
  ok(shuffle([1, 2, 3], () => 0.9999999).length === 3, 'shuffle handles random near 1');
}

{
  const deck = shuffledDeck(rnd);
  const hands = deal(deck, 4, 7);
  ok(hands.length === 4 && hands.every((h) => h.length === 7) && deck.length === 24, 'deal 7 to 4 players');
  const all = deal(shuffledDeck(rnd), 5, 'all');
  ok(all.map((h) => h.length).join() === '11,11,10,10,10', 'deal all to 5 players');
  const short = deal(['As', 'Kd', 'Qc'], 2, 5);
  ok(short[0].length === 2 && short[1].length === 1, 'deal stops when the deck runs out');
}

{
  const h = ['As', 'Kd', 'Qc', 'As'];
  ok(!removeCards(h, ['As', '2c']) && h.length === 4, 'removeCards is all-or-nothing');
  ok(removeCards(h, ['As', 'Qc']) && h.join() === 'Kd,As', 'removeCards removes one copy each');
  ok(validCardList(['As', 'Kd']) && !validCardList(['As', 'As']) && !validCardList([]) && !validCardList('As'), 'validCardList');
  ok(sortCards(['As', '2c', 'Td', '2s']).join() === '2c,2s,Td,As', 'sort by rank then suit');
  ok(sortBySuit(['As', '2c', 'Td', '2s']).join() === '2c,Td,2s,As', 'sort by suit then rank');
  ok(rankValue('A') === 14 && rankValue('2') === 2 && rankValue('T') === 10, 'rank values');
  ok(cardLabel('Td') === '10♦' && cardLabel('As') === 'A♠', 'card labels');
}

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log('\nall card helper tests passed');
