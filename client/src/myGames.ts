/**
 * Per-device game shortcuts for the lobby (no accounts): recently played games, pinned favourites and the
 * "fits your group" filter preference, kept in localStorage.
 */
import { useSyncExternalStore } from 'react';

const RECENT_KEY = 'buddies.recentGames';
const PINNED_KEY = 'buddies.pinnedGames';
const FITS_KEY = 'buddies.lobbyFits';
export const RECENT_MAX = 6;

interface MyGames {
  recent: string[];
  pinned: string[];
  fits: boolean;
}

function readList(key: string): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function load(): MyGames {
  let fits = true;
  try {
    fits = localStorage.getItem(FITS_KEY) !== '0';
  } catch {
    /* storage unavailable */
  }
  return { recent: readList(RECENT_KEY), pinned: readList(PINNED_KEY), fits };
}

let state = load();
const listeners = new Set<() => void>();

function save(next: MyGames) {
  state = next;
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next.recent));
    localStorage.setItem(PINNED_KEY, JSON.stringify(next.pinned));
    localStorage.setItem(FITS_KEY, next.fits ? '1' : '0');
  } catch {
    /* private mode etc.: keep it in memory */
  }
  listeners.forEach((l) => l());
}

/** Remember that a game was just played (most recent first). */
export function markPlayed(gameId: string) {
  if (state.recent[0] === gameId) return;
  save({ ...state, recent: [gameId, ...state.recent.filter((g) => g !== gameId)].slice(0, RECENT_MAX) });
}

export function togglePinned(gameId: string) {
  const pinned = state.pinned.includes(gameId) ? state.pinned.filter((g) => g !== gameId) : [...state.pinned, gameId];
  save({ ...state, pinned });
}

export function setFits(fits: boolean) {
  if (fits !== state.fits) save({ ...state, fits });
}

export function useMyGames(): MyGames {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

/** Tests: re-read storage after clearing it. */
export function reloadMyGames() {
  state = load();
  listeners.forEach((l) => l());
}
