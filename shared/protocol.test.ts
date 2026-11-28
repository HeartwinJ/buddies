import { describe, it, expect } from 'vitest';
import { LIMITS } from './protocol.ts';
import { GAMES } from './games/registry.ts';

describe('LIMITS', () => {
  it('are positive integers', () => {
    for (const [k, v] of Object.entries(LIMITS)) {
      expect(Number.isInteger(v), k).toBe(true);
      expect(v, k).toBeGreaterThan(0);
    }
  });
  it('a room can hold the biggest game', () => {
    expect(LIMITS.maxPlayersPerRoom).toBeGreaterThanOrEqual(Math.max(...GAMES.map((g) => g.meta.maxPlayers)));
  });
  it('chat history holds at least a screenful; pointer relay is at most 25 Hz', () => {
    expect(LIMITS.chatHistory).toBeGreaterThanOrEqual(20);
    expect(LIMITS.pointerMinMs).toBeGreaterThanOrEqual(40);
    expect(LIMITS.nameLength).toBeLessThan(LIMITS.chatLength);
  });
});
