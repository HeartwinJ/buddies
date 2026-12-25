import rated from './jigsaw-photos.json' with { type: 'json' };

/** Which Picsum photos make a good jigsaw, by piece count. The ratings come from scripts/score-photos.mjs. */

export interface Photo {
  id: number;
  w: number;
  h: number;
  /** % of the photo that is sky, fog, blur or black: pieces nobody can place. */
  blank: number;
  /** 0–100: colourful, well lit, with regions that differ. */
  look: number;
}

export const PHOTOS: ReadonlyMap<number, Photo> = new Map(
  (rated as number[][]).map(([id, w, h, blank, look]) => [id, { id, w, h, blank, look }]),
);

/** The more pieces, the less blank area and the more pixels. `long` is the least the original's long side may have. */
const TIERS = [
  { upTo: 48, blank: 40, look: 45, long: 1600, size: 2000 },
  { upTo: 250, blank: 20, look: 50, long: 2000, size: 2000 },
  // The client draws at most 2.6 pixels per unit of a 1000-unit puzzle (bitmapRes), so more would be wasted.
  { upTo: Infinity, blank: 10, look: 50, long: 2600, size: 2600 },
];
const MAX_ASPECT = 2;

const tierFor = (pieces: number) => TIERS.find((t) => pieces <= t.upTo) ?? TIERS[1];

/** Long side, in pixels, to download a photo at for this many pieces. */
export const photoSize = (pieces: number) => tierFor(pieces).size;

export function photosFor(pieces: number): Photo[] {
  const t = tierFor(pieces);
  return [...PHOTOS.values()].filter(
    (p) => p.blank <= t.blank && p.look >= t.look && Math.max(p.w, p.h) >= t.long && Math.max(p.w / p.h, p.h / p.w) <= MAX_ASPECT,
  );
}

/** `n` different random photos that suit `pieces`, leaving out `not` for as long as there are enough others. */
export function pickPhotos(pieces: number, n: number, not: Iterable<number> = []): Photo[] {
  const skip = new Set(not);
  const all = photosFor(pieces);
  const fresh = all.filter((p) => !skip.has(p.id));
  const pool = fresh.length >= n ? fresh : all;
  const out: Photo[] = [];
  while (out.length < n && pool.length) out.push(...pool.splice(Math.floor(Math.random() * pool.length), 1));
  return out;
}
