// Unit tests for the poker hand evaluator. Run: npx tsx scripts/test-poker-eval.ts
import { CATEGORIES, eval5, evaluate } from '../shared/games/poker-eval.ts';
import { newDeck } from '../shared/games/cards.ts';

let failed = 0;
const ok = (c: unknown, m: string) => {
  if (c) console.log('ok -', m);
  else {
    failed++;
    console.error('FAIL -', m);
  }
};
const h = (s: string) => s.split(' ');
const cat = (s: string) => CATEGORIES[evaluate(h(s)).category];
const beats = (a: string, b: string) => evaluate(h(a)).score > evaluate(h(b)).score;
const ties = (a: string, b: string) => evaluate(h(a)).score === evaluate(h(b)).score;

// ---- categories ----
ok(cat('As Ks Qs Js Ts') === 'Straight flush' && evaluate(h('As Ks Qs Js Ts')).name === 'Royal flush', 'royal flush');
ok(cat('9h 8h 7h 6h 5h') === 'Straight flush', 'straight flush');
ok(cat('Ah 2h 3h 4h 5h') === 'Straight flush' && evaluate(h('Ah 2h 3h 4h 5h')).name === 'Straight flush, five high', 'steel wheel');
ok(cat('9c 9d 9h 9s 2c') === 'Four of a kind', 'quads');
ok(cat('9c 9d 9h 2s 2c') === 'Full house', 'full house');
ok(cat('Ac 9c 7c 4c 2c') === 'Flush', 'flush');
ok(cat('Tc 9d 8h 7s 6c') === 'Straight', 'straight');
ok(cat('Ac 2d 3h 4s 5c') === 'Straight', 'wheel straight');
ok(cat('Ac Kd Qh Js Tc') === 'Straight', 'broadway');
ok(cat('Kc Ad 2h 3s 4c') === 'High card', 'no wrap-around straight');
ok(cat('9c 9d 9h 5s 2c') === 'Three of a kind', 'trips');
ok(cat('9c 9d 5h 5s 2c') === 'Two pair', 'two pair');
ok(cat('9c 9d 7h 5s 2c') === 'Pair', 'pair');
ok(cat('Kc 9d 7h 5s 2c') === 'High card', 'high card');

// ---- category order ----
const ladder = ['Kc 9d 7h 5s 2c', '9c 9d 7h 5s 2c', '9c 9d 5h 5s 2c', '9c 9d 9h 5s 2c', 'Ac 2d 3h 4s 5c', 'Ac 9c 7c 4c 2c', '2c 2d 2h 3s 3c', '2c 2d 2h 2s 3c', 'Ah 2h 3h 4h 5h'];
for (let i = 1; i < ladder.length; i++) ok(beats(ladder[i], ladder[i - 1]), `${cat(ladder[i])} beats ${cat(ladder[i - 1])}`);

// ---- straights ----
ok(beats('2c 3d 4h 5s 6c', 'Ac 2d 3h 4s 5c'), 'six-high straight beats the wheel');
ok(beats('Ac Kd Qh Js Tc', 'Kc Qd Jh Ts 9c'), 'broadway beats king-high straight');
ok(ties('Ac 2d 3h 4s 5c', 'As 2c 3d 4h 5s'), 'two wheels tie');
ok(beats('6h 7h 8h 9h Th', 'Ah 2h 3h 4h 5h'), 'higher straight flush beats steel wheel');
ok(evaluate(h('Ac 2d 3h 4s 5c Kd Qh')).name === 'Straight, five high', 'wheel found among 7 cards');
ok(evaluate(h('Ac 2d 3h 4s 5c 6d Kh')).name === 'Straight, six high', '6-high straight preferred over the wheel');
ok(evaluate(h('Ac 2d 3h 4s 5c')).best[4] === 'Ac', 'wheel shows the ace last');

// ---- kickers ----
ok(beats('Ac Ad Kh 5s 2c', 'As Ah Qh Js Tc'), 'pair: first kicker decides');
ok(beats('Ac Ad Kh 5s 3c', 'As Ah Kd 5c 2c'), 'pair: last kicker decides');
ok(ties('Ac Ad Kh 5s 3c', 'As Ah Kd 5c 3d'), 'pair: identical kickers tie');
ok(beats('Kc Kd 2h 2s 3c', 'Qc Qd Jh Js Ac'), 'two pair: higher top pair wins');
ok(beats('Kc Kd 3h 3s 2c', 'Ks Kh 2d 2c Ac'), 'two pair: higher second pair wins');
ok(beats('Kc Kd 3h 3s 5c', 'Ks Kh 3d 3c 4c'), 'two pair: kicker decides');
ok(beats('9c 9d 9h As 2c', '9c 9d 9h Ks Qc'), 'trips: kicker decides');
ok(beats('3c 3d 3h 2s 2c', '2c 2d 2h As Ac'), 'full house: trips rank first');
ok(beats('Ac Ad Ah 3s 3c', 'Ac Ad Ah 2s 2c'), 'full house: pair decides when trips equal (shared board)');
ok(beats('9c 9d 9h 9s Ac', '9c 9d 9h 9s Kc'), 'quads: kicker decides');
ok(beats('Ac Jc 9c 7c 3c', 'Ah Jh 9h 7h 2h'), 'flush: last card decides');
ok(ties('Ac Jc 9c 7c 3c', 'Ad Jd 9d 7d 3d'), 'equal flushes tie');
ok(beats('Ac Kd 9h 7s 3c', 'Ad Kh 9c 7d 2s'), 'high card: last kicker decides');
ok(ties('Ac Kd 9h 7s 3c', 'Ad Kh 9c 7d 3s'), 'identical high cards tie');

// ---- best of seven ----
{
  // Board plays: both players have the same best five.
  const board = 'Ac Kc Qc Jc Tc';
  ok(ties(`${board} 2d 3h`, `${board} 9c 8c`), 'royal flush on board: split');
  // Kicker beyond five cards doesn't count.
  ok(ties('Ac Ad Kh Qs Jc 3d 2h', 'As Ah Kd Qc Jd 4s 3c'), 'sixth and seventh cards don’t play');
  // Counterfeited two pair: board pairs make a kicker the decider.
  ok(beats('7c 7d 5h 5s 2c 2d As', '7h 7s 5c 5d 2h 2s Kc'), 'three pairs: best two plus the highest kicker');
  const v = evaluate(h('7c 7d 7h 2s 2c 2d As'));
  ok(v.name === 'Full house, sevens full of twos', 'two trips make a full house');
  const f = evaluate(h('Ac 3c 5c 7c 9c Jc 2d'));
  ok(f.name === 'Flush, ace high' && !f.best.includes('3c'), 'six-card flush uses the top five');
  const sf = evaluate(h('9h 8h 7h 6h 5h 4h Ah'));
  ok(sf.name === 'Straight flush, nine high', 'highest straight flush among 7');
  ok(evaluate(h('2c 2d 2h 2s Ac Ad Ah')).name === 'Four of a kind, twos', 'quads over a full house');
}

// ---- names ----
ok(evaluate(h('Kc Kd 9h 9s 2c')).name === 'Two pair, kings and nines', 'two pair name');
ok(evaluate(h('Tc Td 9h 5s 2c')).name === 'Pair of tens', 'pair name');
ok(evaluate(h('Ac 9d 7h 5s 2c')).name === 'Ace high', 'high card name');

// ---- exhaustive 5-card category counts (2,598,960 hands) ----
{
  const deck = newDeck();
  const counts = Array(9).fill(0);
  for (let a = 0; a < 52; a++)
    for (let b = a + 1; b < 52; b++)
      for (let c = b + 1; c < 52; c++)
        for (let d = c + 1; d < 52; d++)
          for (let e = d + 1; e < 52; e++) counts[eval5([deck[a], deck[b], deck[c], deck[d], deck[e]]).category]++;
  const expected = [1302540, 1098240, 123552, 54912, 10200, 5108, 3744, 624, 40];
  ok(counts.join() === expected.join(), `all 5-card hands classified correctly (${counts.join(',')})`);
}

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log('\nall poker evaluator tests passed');
