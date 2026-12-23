/**
 * The cameras that arrive here, and the tiles that show them. A tile that is on the page and in view is what makes the
 * store ask for a camera, so whatever hides tiles also stops their video, without having to know about calls.
 */
import { useSyncExternalStore } from 'react';

const pictures = new Map<string, MediaStreamTrack>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Someone's camera (your own as well), or null when it's gone. */
export function setPicture(id: string, track: MediaStreamTrack | null) {
  const old = pictures.get(id);
  if (old === (track ?? undefined)) return;
  for (const ev of ['mute', 'unmute']) {
    old?.removeEventListener(ev, changed);
    track?.addEventListener(ev, changed);
  }
  if (track) pictures.set(id, track);
  else pictures.delete(id);
  changed();
}

/** Someone's camera, while something comes from it. ("Muted" is what browsers call one that sends nothing just now.) */
export function usePicture(id: string): MediaStreamTrack | null {
  return useSyncExternalStore(subscribe, () => {
    const track = pictures.get(id);
    return track && !track.muted ? track : null;
  });
}

interface Tile {
  id: string;
  inView: boolean;
  big: boolean;
}
const tiles = new Set<Tile>();
let onTiles = () => {};
/** Hear of tiles that come, go or change size. */
export const watchTiles = (l: () => void) => (onTiles = l);

/** The smaller quality has 180 lines. Up to here it looks fine, enlarged a little. */
const SMALL_MAX = 240;
/** Lines a picture needs to fill a tile. Phones get by without their extra pixels, for their battery and data plan. */
export function linesFor(width: number, height: number) {
  const density = window.matchMedia?.('(pointer: coarse)').matches ? 1 : Math.min(window.devicePixelRatio || 1, 2);
  return Math.max(height, (width * 9) / 16) * density;
}

/** An element shows this person's camera from now on, until the function that's returned is called. */
export function addTile(el: Element, id: string): () => void {
  const tile: Tile = { id, inView: false, big: false };
  tiles.add(tile);
  const seen = new IntersectionObserver((entries) => {
    tile.inView = entries.at(-1)!.isIntersecting;
    onTiles();
  });
  const sized = new ResizeObserver(() => {
    const big = linesFor(el.clientWidth, el.clientHeight) > SMALL_MAX;
    if (big === tile.big) return;
    tile.big = big;
    onTiles();
  });
  seen.observe(el);
  sized.observe(el);
  return () => {
    seen.disconnect();
    sized.disconnect();
    tiles.delete(tile);
    onTiles();
  };
}

let covered = false;
/** Something lies over all tiles, which the browser doesn't tell us. */
export function coverTiles(on: boolean) {
  covered = on;
  onTiles();
}

/** Whose cameras are in view, and whether in a big tile. */
export function inView(): Map<string, boolean> {
  const all = new Map<string, boolean>();
  for (const t of tiles) if (t.inView && !covered) all.set(t.id, t.big || !!all.get(t.id));
  return all;
}
