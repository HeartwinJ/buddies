import { describe, it, expect } from 'vitest';
import { CATEGORIES, eval5, evaluate } from './poker-eval.ts';
import { newDeck } from './cards.ts';

const h = (s: string) => s.split(' ');
const cat = (s: string) => CATEGORIES[evaluate(h(s)).category];
const score = (s: string) => evaluate(h(s)).score;

describe('categories', () => {
  it('royal flush', () => {
    expect(cat('As Ks Qs Js Ts')).toBe('Straight flush');
    expect(evaluate(h('As Ks Qs Js Ts')).name).toBe('Royal flush');
  });
  it('straight flush', () => expect(cat('9h 8h 7h 6h 5h')).toBe('Straight flush'));
  it('steel wheel', () => {
    expect(cat('Ah 2h 3h 4h 5h')).toBe('Straight flush');
    expect(evaluate(h('Ah 2h 3h 4h 5h')).name).toBe('Straight flush, five high');
  });
  it('quads', () => expect(cat('9c 9d 9h 9s 2c')).toBe('Four of a kind'));
  it('full house', () => expect(cat('9c 9d 9h 2s 2c')).toBe('Full house'));
  it('flush', () => expect(cat('Ac 9c 7c 4c 2c')).toBe('Flush'));
  it('straight', () => expect(cat('Tc 9d 8h 7s 6c')).toBe('Straight'));
  it('wheel straight', () => expect(cat('Ac 2d 3h 4s 5c')).toBe('Straight'));
  it('broadway', () => expect(cat('Ac Kd Qh Js Tc')).toBe('Straight'));
  it('no wrap-around straight', () => expect(cat('Kc Ad 2h 3s 4c')).toBe('High card'));
  it('trips', () => expect(cat('9c 9d 9h 5s 2c')).toBe('Three of a kind'));
  it('two pair', () => expect(cat('9c 9d 5h 5s 2c')).toBe('Two pair'));
  it('pair', () => expect(cat('9c 9d 7h 5s 2c')).toBe('Pair'));
  it('high card', () => expect(cat('Kc 9d 7h 5s 2c')).toBe('High card'));
});

describe('category order', () => {
  const ladder = ['Kc 9d 7h 5s 2c', '9c 9d 7h 5s 2c', '9c 9d 5h 5s 2c', '9c 9d 9h 5s 2c', 'Ac 2d 3h 4s 5c', 'Ac 9c 7c 4c 2c', '2c 2d 2h 3s 3c', '2c 2d 2h 2s 3c', 'Ah 2h 3h 4h 5h'];
  for (let i = 1; i < ladder.length; i++) {
    it(`${cat(ladder[i])} beats ${cat(ladder[i - 1])}`, () => {
      expect(score(ladder[i])).toBeGreaterThan(score(ladder[i - 1]));
    });
  }
});

describe('straights', () => {
  it('six-high straight beats the wheel', () => expect(score('2c 3d 4h 5s 6c')).toBeGreaterThan(score('Ac 2d 3h 4s 5c')));
  it('broadway beats king-high straight', () => expect(score('Ac Kd Qh Js Tc')).toBeGreaterThan(score('Kc Qd Jh Ts 9c')));
  it('two wheels tie', () => expect(score('Ac 2d 3h 4s 5c')).toBe(score('As 2c 3d 4h 5s')));
  it('higher straight flush beats steel wheel', () => expect(score('6h 7h 8h 9h Th')).toBeGreaterThan(score('Ah 2h 3h 4h 5h')));
  it('wheel found among 7 cards', () => expect(evaluate(h('Ac 2d 3h 4s 5c Kd Qh')).name).toBe('Straight, five high'));
  it('6-high straight preferred over the wheel', () => expect(evaluate(h('Ac 2d 3h 4s 5c 6d Kh')).name).toBe('Straight, six high'));
  it('wheel shows the ace last', () => expect(evaluate(h('Ac 2d 3h 4s 5c')).best[4]).toBe('Ac'));
});

describe('kickers', () => {
  const beats = (a: string, b: string) => expect(score(a)).toBeGreaterThan(score(b));
  const ties = (a: string, b: string) => expect(score(a)).toBe(score(b));
  it('pair: first kicker decides', () => beats('Ac Ad Kh 5s 2c', 'As Ah Qh Js Tc'));
  it('pair: last kicker decides', () => beats('Ac Ad Kh 5s 3c', 'As Ah Kd 5c 2c'));
  it('pair: identical kickers tie', () => ties('Ac Ad Kh 5s 3c', 'As Ah Kd 5c 3d'));
  it('two pair: higher top pair wins', () => beats('Kc Kd 2h 2s 3c', 'Qc Qd Jh Js Ac'));
  it('two pair: higher second pair wins', () => beats('Kc Kd 3h 3s 2c', 'Ks Kh 2d 2c Ac'));
  it('two pair: kicker decides', () => beats('Kc Kd 3h 3s 5c', 'Ks Kh 3d 3c 4c'));
  it('trips: kicker decides', () => beats('9c 9d 9h As 2c', '9c 9d 9h Ks Qc'));
  it('full house: trips rank first', () => beats('3c 3d 3h 2s 2c', '2c 2d 2h As Ac'));
  it('full house: pair decides when trips equal (shared board)', () => beats('Ac Ad Ah 3s 3c', 'Ac Ad Ah 2s 2c'));
  it('quads: kicker decides', () => beats('9c 9d 9h 9s Ac', '9c 9d 9h 9s Kc'));
  it('flush: last card decides', () => beats('Ac Jc 9c 7c 3c', 'Ah Jh 9h 7h 2h'));
  it('equal flushes tie', () => ties('Ac Jc 9c 7c 3c', 'Ad Jd 9d 7d 3d'));
  it('high card: last kicker decides', () => beats('Ac Kd 9h 7s 3c', 'Ad Kh 9c 7d 2s'));
  it('identical high cards tie', () => ties('Ac Kd 9h 7s 3c', 'Ad Kh 9c 7d 3s'));
});

describe('best of seven', () => {
  const board = 'Ac Kc Qc Jc Tc';
  it('royal flush on board: split', () => expect(score(`${board} 2d 3h`)).toBe(score(`${board} 9c 8c`)));
  it('sixth and seventh cards don’t play', () => expect(score('Ac Ad Kh Qs Jc 3d 2h')).toBe(score('As Ah Kd Qc Jd 4s 3c')));
  it('three pairs: best two plus the highest kicker', () =>
    expect(score('7c 7d 5h 5s 2c 2d As')).toBeGreaterThan(score('7h 7s 5c 5d 2h 2s Kc')));
  it('two trips make a full house', () => expect(evaluate(h('7c 7d 7h 2s 2c 2d As')).name).toBe('Full house, sevens full of twos'));
  it('six-card flush uses the top five', () => {
    const f = evaluate(h('Ac 3c 5c 7c 9c Jc 2d'));
    expect(f.name).toBe('Flush, ace high');
    expect(f.best).not.toContain('3c');
  });
  it('highest straight flush among 7', () => expect(evaluate(h('9h 8h 7h 6h 5h 4h Ah')).name).toBe('Straight flush, nine high'));
  it('quads over a full house', () => expect(evaluate(h('2c 2d 2h 2s Ac Ad Ah')).name).toBe('Four of a kind, twos'));
  it('throws with fewer than 5 cards', () => expect(() => evaluate(h('Ac Kd Qh Js'))).toThrow('Need at least 5 cards'));
});

describe('names', () => {
  it('two pair name', () => expect(evaluate(h('Kc Kd 9h 9s 2c')).name).toBe('Two pair, kings and nines'));
  it('pair name', () => expect(evaluate(h('Tc Td 9h 5s 2c')).name).toBe('Pair of tens'));
  it('high card name', () => expect(evaluate(h('Ac 9d 7h 5s 2c')).name).toBe('Ace high'));
  it('other names and best-card ordering', () => {
    expect(evaluate(h('9c 9d 9h 5s 2c')).name).toBe('Three of a kind, nines');
    expect(evaluate(h('Tc 9d 8h 7s 6c')).name).toBe('Straight, ten high');
    const fh = eval5(h('9d 2c 9h 2s 2d'));
    expect(fh.best.slice(0, 3).every((c) => c[0] === '2')).toBe(true);
    expect(fh.best.slice(3).every((c) => c[0] === '9')).toBe(true);
  });
});

describe('exhaustive', () => {
  it('all 5-card hands classified correctly', { timeout: 120_000 }, () => {
    const deck = newDeck();
    const counts = Array(9).fill(0);
    for (let a = 0; a < 52; a++)
      for (let b = a + 1; b < 52; b++)
        for (let c = b + 1; c < 52; c++)
          for (let d = c + 1; d < 52; d++)
            for (let e = d + 1; e < 52; e++) counts[eval5([deck[a], deck[b], deck[c], deck[d], deck[e]]).category]++;
    expect(counts).toEqual([1302540, 1098240, 123552, 54912, 10200, 5108, 3744, 624, 40]);
  });
});
