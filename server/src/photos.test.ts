import { describe, expect, it } from 'vitest';
import { PHOTOS, photoSize, photosFor, pickPhotos } from './photos.ts';

const ids = (photos: { id: number }[]) => photos.map((p) => p.id);

describe('photosFor', () => {
  it('is stricter the more pieces there are, with plenty to choose from', () => {
    const [small, medium, big] = [48, 250, 1000].map(photosFor);
    expect(small.length).toBeGreaterThan(medium.length);
    expect(medium.length).toBeGreaterThan(big.length);
    expect(big.length).toBeGreaterThanOrEqual(60);
    for (const p of big) {
      expect(p.blank).toBeLessThanOrEqual(10);
      expect(Math.max(p.w, p.h)).toBeGreaterThanOrEqual(photoSize(1000));
    }
  });

  it('leaves out foggy hills and a hazy lake', () => {
    for (const id of [931, 813]) {
      expect(PHOTOS.has(id)).toBe(true);
      expect(ids(photosFor(24))).not.toContain(id);
    }
  });

  it('big puzzles get bigger photos; an odd count is treated as a medium one', () => {
    expect(photoSize(1000)).toBeGreaterThan(photoSize(100));
    expect(photosFor(NaN)).toEqual(photosFor(100));
  });
});

describe('pickPhotos', () => {
  it('picks different photos and avoids the given ones', () => {
    const not = ids(photosFor(1000)).slice(6);
    const got = ids(pickPhotos(1000, 6, not));
    expect(new Set(got).size).toBe(6);
    expect(got.some((id) => not.includes(id))).toBe(false);
  });

  it('starts over when too few are left', () => {
    const all = ids(photosFor(1000));
    expect(pickPhotos(1000, 6, all)).toHaveLength(6);
  });
});
