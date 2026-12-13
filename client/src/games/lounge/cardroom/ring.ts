/**
 * The card room's table plan (Hearts, President, …), in design pixels: the lounge oval with you at the bottom
 * and the others clockwise in seat order. Every seat has a name plate on the rail, a fan of card backs (their
 * hand) in front of it, a spot nearer the middle where its played card lands, and a pile beside the plate for
 * what it has won. Your own hand is not on the table: it sits under it, so your cards fly in from the bottom.
 */
import type { Pt } from '../Kit.tsx';

export interface RingSeat {
  plate: Pt;
  /** Their hand, face down. */
  backs: Pt;
  /** Rotation of their fan (degrees), so it faces the middle. */
  rot: number;
  /** Where their played card lands. */
  play: Pt;
  /** What they've won (tricks), beside the plate. */
  pile: Pt;
}

export interface RingLayout {
  w: number;
  h: number;
  portrait: boolean;
  table: { left: number; top: number; width: number; height: number };
  centre: Pt;
  seats: RingSeat[];
  /** Cards on the table. */
  cardW: number;
  /** Cards in the others' fans. */
  backW: number;
  /** Where your cards come from (your hand, just below the table). */
  hand: Pt;
}

/** `bottom`: the seat shown at the bottom (you, or seat 0 for spectators). `play`: how far from the middle played cards land. */
export function ringLayout(n: number, bottom: number, portrait: boolean, play = { rx: 1, ry: 1 }): RingLayout {
  const P = portrait
    ? { w: 600, h: 720, table: { left: 40, top: 56, width: 520, height: 608 }, rx: 282, ry: 322, cardW: 54, backW: 30, playR: { x: 84, y: 92 }, reach: { x: 92, y: 66 } }
    : { w: 1000, h: 560, table: { left: 60, top: 64, width: 880, height: 420 }, rx: 452, ry: 236, cardW: 62, backW: 34, playR: { x: 112, y: 80 }, reach: { x: 118, y: 70 } };
  const centre = { x: P.table.left + P.table.width / 2, y: P.table.top + P.table.height / 2 };
  const seats: RingSeat[] = [];
  const count = Math.max(1, n);
  for (let i = 0; i < count; i++) {
    const k = (i - bottom + count) % count;
    const a = (k * 2 * Math.PI) / count;
    const plate = { x: Math.round(Math.max(74, Math.min(P.w - 74, centre.x - P.rx * Math.sin(a)))), y: Math.round(centre.y + P.ry * Math.cos(a)) };
    // Unit vector from the middle out towards the seat (by angle, not plate: plates are clamped).
    const ox = -Math.sin(a),
      oy = Math.cos(a);
    const playAt = { x: Math.round(centre.x + ox * P.playR.x * play.rx), y: Math.round(centre.y + oy * P.playR.y * play.ry) };
    const dx = centre.x - plate.x,
      dy = centre.y - plate.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len,
      uy = dy / len;
    const reach = 1 / Math.hypot(ux / P.reach.x, uy / P.reach.y);
    const backs = { x: Math.round(plate.x + ux * reach), y: Math.round(plate.y + uy * reach) };
    // The pile goes square to the way in, upwards (the top seat's to the right).
    let px = -uy,
      py = ux;
    if (py > 0.2 || (Math.abs(py) <= 0.2 && px < 0)) {
      px = -px;
      py = -py;
    }
    const pd = portrait ? 74 : 92;
    const pile = { x: Math.round(Math.max(40, Math.min(P.w - 40, plate.x + px * pd))), y: Math.round(plate.y + py * pd * 0.8) };
    seats.push({ plate, backs, rot: Math.round((a * 180) / Math.PI), play: playAt, pile });
  }
  if (n > 0 && seats[bottom]) {
    const me = seats[bottom];
    me.pile = { x: me.plate.x + (portrait ? 128 : 150), y: me.plate.y - 6 };
    me.backs = { x: centre.x, y: P.h + 60 };
  }
  return { w: P.w, h: P.h, portrait, table: P.table, centre, seats, cardW: P.cardW, backW: P.backW, hand: { x: centre.x, y: P.h + 60 } };
}
