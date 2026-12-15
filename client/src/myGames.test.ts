import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { RECENT_MAX, markPlayed, reloadMyGames, setFits, togglePinned, useMyGames } from './myGames.ts';

beforeEach(() => {
  localStorage.clear();
  reloadMyGames();
});
afterEach(() => vi.restoreAllMocks());

describe('myGames', () => {
  it('defaults to empty lists with the fits filter on', () => {
    const { result } = renderHook(() => useMyGames());
    expect(result.current).toEqual({ recent: [], pinned: [], fits: true });
  });

  it('keeps recent games most-recent-first, de-duplicated and capped', () => {
    const { result } = renderHook(() => useMyGames());
    act(() => {
      for (let i = 0; i < RECENT_MAX + 2; i++) markPlayed(`g${i}`);
      markPlayed('g3');
    });
    expect(result.current.recent[0]).toBe('g3');
    expect(result.current.recent).toHaveLength(RECENT_MAX);
    expect(new Set(result.current.recent).size).toBe(RECENT_MAX);
    const before = result.current;
    act(() => markPlayed('g3'));
    expect(result.current).toBe(before);
    expect(JSON.parse(localStorage.getItem('buddies.recentGames')!)[0]).toBe('g3');
  });

  it('toggles pins and the fits preference, persisting them', () => {
    const { result } = renderHook(() => useMyGames());
    act(() => togglePinned('chess'));
    expect(result.current.pinned).toEqual(['chess']);
    act(() => togglePinned('chess'));
    expect(result.current.pinned).toEqual([]);
    act(() => setFits(false));
    expect(localStorage.getItem('buddies.lobbyFits')).toBe('0');
    const before = result.current;
    act(() => setFits(false));
    expect(result.current).toBe(before);
    reloadMyGames();
    expect(result.current.fits).toBe(false);
  });

  it('ignores malformed stored values', () => {
    localStorage.setItem('buddies.recentGames', '{not json');
    localStorage.setItem('buddies.pinnedGames', JSON.stringify(['a', 3, null, 'b']));
    reloadMyGames();
    const { result } = renderHook(() => useMyGames());
    expect(result.current.recent).toEqual([]);
    expect(result.current.pinned).toEqual(['a', 'b']);
    localStorage.setItem('buddies.pinnedGames', JSON.stringify({ a: 1 }));
    act(() => reloadMyGames());
    expect(result.current.pinned).toEqual([]);
  });

  it('works in memory when storage is unavailable', () => {
    const denied = () => {
      throw new Error('denied');
    };
    vi.stubGlobal('localStorage', { getItem: denied, setItem: denied });
    try {
      reloadMyGames();
      const { result } = renderHook(() => useMyGames());
      expect(result.current).toEqual({ recent: [], pinned: [], fits: true });
      act(() => markPlayed('chess'));
      expect(result.current.recent).toEqual(['chess']);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
