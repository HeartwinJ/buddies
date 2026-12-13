/**
 * Where everything sits on the Liar's Dice table, in design pixels: the lounge oval with you at the bottom and
 * the others clockwise in seat order (the order of bidding). Each seat has a cup on the felt in front of its
 * plate; your own dice sit in a row above your plate. The current bid is shown on a plaque in the middle.
 */
import type { Pt } from '../Kit.tsx';

export interface LdSeatSpot {
  plate: Pt;
  /** The cup (and, once it's lifted, the dice under it). */
  cup: Pt;
  /** Where the lifted cup is set down: a little back towards the plate. */
  cupAside: Pt;
}

export interface LdLayout {
  w: number;
  h: number;
  portrait: boolean;
  table: { left: number; top: number; width: number; height: number };
  centre: Pt;
  seats: LdSeatSpot[];
  /** The bid plaque. */
  plaque: Pt;
  /** Other players' dice (in a 3 + 2 cluster under the cup). */
  dieW: number;
  cupW: number;
  /** Your dice, in a row. */
  mine: Pt[];
  mineW: number;
  /** Your own cup, tipped over beside your dice. */
  myCup: Pt;
}

export function ldLayout(n: number, bottom: number, portrait: boolean): LdLayout {
  const P = portrait
    ? { w: 600, h: 780, table: { left: 40, top: 56, width: 520, height: 668 }, rx: 282, ry: 352, dieW: 20, cupW: 64, mineW: 44 }
    : { w: 1000, h: 620, table: { left: 60, top: 80, width: 880, height: 440 }, rx: 452, ry: 246, dieW: 22, cupW: 76, mineW: 48 };
  const centre = { x: P.table.left + P.table.width / 2, y: P.table.top + P.table.height / 2 };
  const seats: LdSeatSpot[] = [];
  const count = Math.max(1, n);
  for (let i = 0; i < count; i++) {
    const k = (i - bottom + count) % count;
    const a = (k * 2 * Math.PI) / count;
    const plate = { x: Math.round(Math.max(74, Math.min(P.w - 74, centre.x - P.rx * Math.sin(a)))), y: Math.round(centre.y + P.ry * Math.cos(a)) };
    const dx = centre.x - plate.x,
      dy = centre.y - plate.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len,
      uy = dy / len;
    // Plates are wide, not tall: sideways the cup sits further in.
    const reach = 1 / Math.hypot(ux / (portrait ? 90 : 118), uy / (portrait ? 80 : 78));
    const along = (d: number): Pt => ({ x: Math.round(plate.x + ux * d), y: Math.round(plate.y + uy * d) });
    const cup = along(reach);
    // Set aside: square to the way in, upwards (towards the far side, away from your dice); the top seat's goes right.
    let px = -uy,
      py = ux;
    if (py > 0.2 || (Math.abs(py) <= 0.2 && px < 0)) {
      px = -px;
      py = -py;
    }
    const cupAside = { x: Math.round(cup.x + px * P.cupW * 1.1), y: Math.round(cup.y + py * P.cupW * 1.1) };
    seats.push({ plate, cup, cupAside });
  }
  const mineY = centre.y + P.table.height / 2 - (portrait ? 96 : 78);
  const step = P.mineW * 1.22;
  const mine = [0, 1, 2, 3, 4].map((k) => ({ x: Math.round(centre.x + (k - 2) * step), y: Math.round(mineY) }));
  if (n > 0 && seats[bottom]) {
    seats[bottom].cup = { x: centre.x, y: Math.round(mineY) };
    seats[bottom].cupAside = { x: Math.round(centre.x + 2 * step + P.mineW * 1.6), y: Math.round(mineY - 4) };
  }
  return {
    w: P.w,
    h: P.h,
    portrait,
    table: P.table,
    centre,
    seats,
    plaque: { x: centre.x, y: Math.round(centre.y - (portrait ? 36 : 22)) },
    dieW: P.dieW,
    cupW: P.cupW,
    mine,
    mineW: P.mineW,
    myCup: seats[bottom]?.cupAside ?? { x: centre.x + 200, y: mineY },
  };
}

/** Die `k` of `count` in another seat's cluster (3 on top, 2 below). */
export function clusterAt(L: LdLayout, seat: number, k: number, count: number): Pt {
  const c = L.seats[seat].cup;
  const s = L.dieW * 1.18;
  const top = Math.min(3, count);
  const row = k < top ? 0 : 1;
  const inRow = row === 0 ? top : count - top;
  const j = row === 0 ? k : k - top;
  const rows = count > 3 ? 2 : 1;
  return { x: Math.round(c.x + (j - (inRow - 1) / 2) * s), y: Math.round(c.y + (row - (rows - 1) / 2) * s) };
}

/** Your die `k` of `count` (the row stays centred as you lose dice). */
export function mineAt(L: LdLayout, k: number, count: number): Pt {
  const step = L.mine[1].x - L.mine[0].x;
  return { x: Math.round(L.centre.x + (k - (count - 1) / 2) * step), y: L.mine[0].y };
}
