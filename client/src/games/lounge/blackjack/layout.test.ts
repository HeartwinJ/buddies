import { describe, expect, it } from 'vitest';
import { bjLayout, cardAt, handCentre } from './layout.ts';

const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

describe('bjLayout', () => {
  for (const portrait of [false, true]) {
    for (let n = 1; n <= 7; n++) {
      it(`${portrait ? 'phone' : 'wide'}, ${n} player${n > 1 ? 's' : ''}: seats fit the table and don't touch`, () => {
        const L = bjLayout(n, portrait);
        expect(L.seats).toHaveLength(n);
        for (const s of L.seats) {
          for (const p of [s.circle, s.plate, s.cards]) {
            expect(p.x).toBeGreaterThan(40);
            expect(p.x).toBeLessThan(L.w - 40);
            expect(p.y).toBeGreaterThan(L.dealer.y);
            expect(p.y).toBeLessThan(L.table.top + L.table.height - 20);
          }
        }
        for (let i = 1; i < n; i++) {
          // Betting circles are 74px across; plates need a little more room.
          expect(dist(L.seats[i].circle, L.seats[i - 1].circle)).toBeGreaterThan(portrait ? 76 : 100);
          // Seat 0 is on the dealer's left: the right of the screen.
          expect(L.seats[i].circle.x).toBeLessThan(L.seats[i - 1].circle.x);
        }
      });
    }
  }

  it('one player sits in the middle', () => {
    const L = bjLayout(1, false);
    expect(L.seats[0].circle.x).toBe(L.w / 2);
  });

  it('a split puts the first hand on the right, and a double lies sideways', () => {
    const L = bjLayout(3, false);
    expect(handCentre(L, 1, 0, 2).x).toBeGreaterThan(handCentre(L, 1, 1, 2).x);
    const c = handCentre(L, 1, 0, 1);
    expect(cardAt(L, c, 2, 3, true).r).toBe(90);
    // Fanned up and to the right, centred on the hand.
    const [a, b] = [cardAt(L, c, 0, 2), cardAt(L, c, 1, 2)];
    expect(b.x).toBeGreaterThan(a.x);
    expect(b.y).toBeLessThan(a.y);
    expect((a.x + b.x) / 2).toBeCloseTo(c.x);
  });
});
