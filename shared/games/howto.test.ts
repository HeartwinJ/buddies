// Every registered game must have "How to play" instructions (and no orphan entries).
import { describe, it, expect } from 'vitest';
import { GAMES } from './registry.ts';
import { HOW_TO } from '../../client/src/games/howto.ts';

describe('how-to instructions', () => {
  for (const g of GAMES) {
    it(`has a non-empty how-to for ${g.meta.id}`, () => {
      const h = HOW_TO[g.meta.id];
      expect(h).toBeDefined();
      expect(h.goal.trim()).not.toBe('');
      expect(h.steps.length).toBeGreaterThan(0);
      for (const s of h.steps) expect(s.trim()).not.toBe('');
    });
  }
  it('has no how-to for unknown games', () => {
    const ids = new Set(GAMES.map((g) => g.meta.id));
    expect(Object.keys(HOW_TO).filter((id) => !ids.has(id))).toEqual([]);
  });
});
