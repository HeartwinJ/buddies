/**
 * Where everything sits on the poker table, in design pixels: an oval with you at the bottom and the others
 * clockwise in seat order (the order of play). Phones get an upright oval.
 */
import type { CardSpot, Pt } from '../Kit.tsx';

export interface PkSeatSpot {
  /** The name plate, on the rail. */
  plate: Pt;
  /** This round's bet, in front of the seat. */
  bet: Pt;
  /** Hole cards (small, face down) in front of the plate. */
  hole: Pt;
  /** The dealer button when this seat has it. */
  button: Pt;
}

export interface PkLayout {
  w: number;
  h: number;
  portrait: boolean;
  table: { left: number; top: number; width: number; height: number };
  centre: Pt;
  /** Seat spots by seat index (already rotated so the viewer sits at the bottom). */
  seats: PkSeatSpot[];
  deck: Pt;
  muck: Pt;
  pot: Pt;
  board: Pt[];
  cardW: number;
  /** Width of the other players' hole cards. */
  holeW: number;
  /** Your own hole cards, big, near the bottom. */
  mine: Pt[];
  mineW: number;
}


/** `bottom`: the seat shown at the bottom (you, or seat 0 for spectators). */
export function pkLayout(n: number, bottom: number, portrait: boolean): PkLayout {
  const P = portrait
    ? { w: 600, h: 780, table: { left: 40, top: 56, width: 520, height: 668 }, rx: 282, ry: 352, cardW: 50, holeW: 36, mineW: 64 }
    : { w: 1000, h: 620, table: { left: 60, top: 80, width: 880, height: 440 }, rx: 452, ry: 246, cardW: 58, holeW: 40, mineW: 70 };
  const centre = { x: P.table.left + P.table.width / 2, y: P.table.top + P.table.height / 2 };
  const seats: PkSeatSpot[] = [];
  const count = Math.max(1, n);
  for (let i = 0; i < count; i++) {
    const k = (i - bottom + count) % count;
    const a = (k * 2 * Math.PI) / count;
    // Clockwise from the bottom: bottom → left → top → right.
    // Plates keep clear of the stage edge (they are ~140 wide).
    const plate = { x: Math.round(Math.max(74, Math.min(P.w - 74, centre.x - P.rx * Math.sin(a)))), y: Math.round(centre.y + P.ry * Math.cos(a)) };
    // Cards and bet go a set distance in from the plate (further sideways: plates are wide, not tall).
    const dx = centre.x - plate.x, dy = centre.y - plate.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len;
    const reach = 1 / Math.hypot(ux / 104, uy / 62);
    const along = (d: number): Pt => ({ x: Math.round(plate.x + ux * d), y: Math.round(plate.y + uy * d) });
    const hole = along(reach);
    const bet = along(reach + (portrait ? 58 : 66));
    // The button sits beside the hole cards, on the side towards the next seat.
    const side = { x: -Math.cos(a), y: -Math.sin(a) * (P.ry / P.rx) };
    const button = { x: Math.round(hole.x + side.x * 50 + ux * 24), y: Math.round(hole.y + side.y * 50 + uy * 24) };
    seats.push({ plate, bet, hole, button });
  }
  if (n > 0 && seats[bottom]) {
    // Your own cards are shown big: your bet and the button move aside to make room.
    const me = seats[bottom];
    me.bet = { x: centre.x - (portrait ? 110 : 150), y: me.plate.y - (portrait ? 90 : 76) };
    me.button = { x: centre.x + (portrait ? 96 : 120), y: me.plate.y - (portrait ? 70 : 60) };
  }
  const step = P.cardW * 1.14;
  const boardY = centre.y - (portrait ? 30 : 16);
  const board = [0, 1, 2, 3, 4].map((k) => ({ x: Math.round(centre.x + (k - 2) * step), y: boardY }));
  const mineY = centre.y + P.table.height / 2 - (portrait ? 92 : 70);
  return {
    w: P.w,
    h: P.h,
    portrait,
    table: P.table,
    centre,
    seats,
    deck: { x: centre.x - (portrait ? 80 : 110), y: boardY - P.cardW * 1.55 },
    muck: { x: centre.x + (portrait ? 80 : 110), y: boardY - P.cardW * 1.5 },
    pot: { x: centre.x, y: boardY + P.cardW * 1.25 },
    board,
    cardW: P.cardW,
    holeW: P.holeW,
    mine: [
      { x: centre.x - P.mineW * 0.36, y: mineY },
      { x: centre.x + P.mineW * 0.36, y: mineY },
    ],
    mineW: P.mineW,
  };
}

/** Hole card `k` (0/1) for another seat: a small overlapping pair. */
export function holeAt(L: PkLayout, seat: number, k: number): CardSpot {
  const h = L.seats[seat].hole;
  return { x: h.x + (k - 0.5) * L.holeW * 0.55, y: h.y, r: k ? 6 : -6 };
}

/** Your own hole card `k`. */
export function mineAt(L: PkLayout, k: number): CardSpot {
  return { ...L.mine[k], r: k ? 4 : -4 };
}

/** Pot `k` of `count` (side pots sit beside the main pot). */
export function potAt(L: PkLayout, k: number, count: number): Pt {
  return { x: L.pot.x + (k - (count - 1) / 2) * 70, y: L.pot.y };
}
