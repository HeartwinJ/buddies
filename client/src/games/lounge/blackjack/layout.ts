/**
 * Where everything sits on the blackjack table, in design pixels. A half-moon table with the dealer along the
 * straight edge and the players' betting circles around the curve: seat 0 on the dealer's left (the right of
 * the screen), play going right to left. Phones get a taller table.
 */
import type { CardSpot, Pt } from '../Kit.tsx';

export interface BjSeatSpot {
  circle: Pt;
  plate: Pt;
  /** Centre of the cards (a single hand). */
  cards: Pt;
}

export interface BjLayout {
  w: number;
  h: number;
  portrait: boolean;
  /** Many seats on a phone: smaller circles and plates. */
  compact: boolean;
  table: { left: number; top: number; width: number; height: number };
  shoe: Pt;
  tray: Pt;
  discard: Pt;
  dealer: Pt;
  seats: BjSeatSpot[];
  cardW: number;
  /** Felt print: the arc the "Blackjack pays 3 to 2" text follows, and where the dealer rule goes. */
  print: { d: string; rule: Pt };
  /** Where your own chips come from (below the table, towards your panel). */
  you: Pt;
}

export function bjLayout(n: number, portrait: boolean): BjLayout {
  const seats = Math.max(1, n);
  const P = portrait
    ? { w: 600, h: 720, table: { left: 8, top: 6, width: 584, height: 706 }, kx: 0.76, ky: 0.78, span: Math.min(116, 40 * (seats - 1)) }
    : { w: 1000, h: 600, table: { left: 30, top: 6, width: 940, height: 574 }, kx: 0.72, ky: 0.72, span: Math.min(124, 42 * (seats - 1)) };
  const cx = P.w / 2;
  const top = P.table.top;
  const rx = (P.table.width / 2) * P.kx;
  const ry = P.table.height * P.ky;
  const dealer = { x: cx, y: portrait ? 150 : 160 };
  const pull = { x: cx, y: dealer.y + 30 };
  const compact = portrait && seats >= 5;
  const list: BjSeatSpot[] = [];
  for (let i = 0; i < seats; i++) {
    const deg = seats === 1 ? 0 : P.span / 2 - (i * P.span) / (seats - 1);
    const a = (deg * Math.PI) / 180;
    const circle = { x: Math.round(cx + rx * Math.sin(a)), y: Math.round(top + ry * Math.cos(a)) };
    const t = 0.32;
    list.push({
      circle,
      plate: { x: circle.x, y: circle.y + (compact ? 58 : 60) },
      cards: { x: Math.round(circle.x + (pull.x - circle.x) * t), y: Math.round(circle.y + (pull.y - circle.y) * t) },
    });
  }
  const cardW = portrait ? (seats <= 3 ? 50 : seats <= 5 ? 44 : 38) : seats <= 4 ? 56 : 48;
  const print = portrait
    ? { d: 'M150 206 Q300 238 450 206', rule: { x: 300, y: 244 } }
    : { d: 'M370 222 Q500 246 630 222', rule: { x: 500, y: 256 } };
  return {
    w: P.w,
    h: P.h,
    portrait,
    compact,
    table: P.table,
    shoe: portrait ? { x: 510, y: 82 } : { x: 860, y: 92 },
    tray: { x: cx, y: portrait ? 52 : 58 },
    discard: portrait ? { x: 90, y: 82 } : { x: 140, y: 92 },
    dealer,
    seats: list,
    cardW,
    print,
    you: { x: cx, y: P.h + 60 },
  };
}

/** Centre of hand `k` of `count` at a seat (a split puts the first hand on the right, played first). */
export function handCentre(L: BjLayout, seat: number, k: number, count: number): Pt {
  const c = L.seats[seat].cards;
  if (count < 2) return c;
  return { x: c.x + (k === 0 ? 1 : -1) * L.cardW * 0.85, y: c.y };
}

/** Card `k` of `count` in a hand centred at `c`: fanned up and to the right. A double's last card lies sideways. */
export function cardAt(L: BjLayout, c: Pt, k: number, count: number, sideways = false): CardSpot {
  const step = L.cardW * 0.33;
  const x = c.x + (k - (count - 1) / 2) * step;
  const y = c.y - k * L.cardW * 0.09;
  return sideways ? { x: x + L.cardW * 0.25, y: y + 2, r: 90 } : { x, y, r: 0 };
}

/** Dealer card `k` of `count`. */
export function dealerCardAt(L: BjLayout, k: number, count: number): CardSpot {
  const step = L.cardW * 1.1;
  return { x: L.dealer.x + (k - (Math.max(count, 2) - 1) / 2) * step, y: L.dealer.y, r: 0 };
}

/** The bet stack for hand `k` of `count` at a seat; `second` is the extra stack of a double. */
export function stackAt(L: BjLayout, seat: number, k: number, count: number, second = false): Pt {
  const c = L.seats[seat].circle;
  const x = count < 2 ? c.x : c.x + (k === 0 ? 1 : -1) * 18;
  return second ? { x: x + 22, y: c.y + 8 } : { x, y: c.y };
}

/** Where a seat's winnings land, beside the bet. */
export function payoutAt(L: BjLayout, seat: number): Pt {
  const c = L.seats[seat].circle;
  return { x: c.x - 30, y: c.y - 2 };
}
