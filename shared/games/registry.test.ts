import { describe, it, expect } from 'vitest';
import { GAMES, GAME_BY_ID, GAME_METAS, defaultOptions } from './registry.ts';
import { validOptionValue } from './types.ts';
import { TURN_TIMER_KEY } from './turntimer.ts';
import { LIMITS } from '../protocol.ts';

describe('registry invariants', () => {
  it('has games', () => {
    expect(GAMES.length).toBeGreaterThan(0);
  });
  it('game ids are unique', () => {
    const ids = GAMES.map((g) => g.meta.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('GAME_BY_ID and GAME_METAS are consistent with GAMES', () => {
    expect(Object.keys(GAME_BY_ID)).toEqual(GAMES.map((g) => g.meta.id));
    for (const g of GAMES) expect(GAME_BY_ID[g.meta.id]).toBe(g);
    expect(GAME_METAS).toHaveLength(GAMES.length);
    GAME_METAS.forEach((m, i) => expect(m).toBe(GAMES[i].meta));
  });

  for (const g of GAMES) {
    describe(g.meta.id, () => {
      const m = g.meta;
      it('has the required metadata', () => {
        expect(m.id).toMatch(/^[a-z0-9]+$/);
        expect(m.name.trim()).not.toBe('');
        expect(m.description.trim()).not.toBe('');
        expect(m.icon).not.toBe('');
      });
      it('1 <= minPlayers <= maxPlayers <= room limit', () => {
        expect(Number.isInteger(m.minPlayers)).toBe(true);
        expect(m.minPlayers).toBeGreaterThanOrEqual(1);
        expect(m.minPlayers).toBeLessThanOrEqual(m.maxPlayers);
        expect(m.maxPlayers).toBeLessThanOrEqual(LIMITS.maxPlayersPerRoom);
      });
      it('option keys are unique and every default is valid', () => {
        const opts = m.options ?? [];
        expect(new Set(opts.map((o) => o.key)).size).toBe(opts.length);
        for (const o of opts) {
          expect(validOptionValue(o, o.default), `${m.id}.${o.key}`).toBe(o.default);
          if (o.type === 'select') {
            const values = o.choices.map((c) => c.value);
            expect(new Set(values).size, `${m.id}.${o.key} choices unique`).toBe(values.length);
          }
          for (const key of Object.keys(o.showIf ?? {})) expect(opts.some((p) => p.key === key), `${m.id}.${o.key} showIf ${key}`).toBe(true);
        }
      });
      it('defaultOptions covers every option', () => {
        expect(Object.keys(defaultOptions(m)).sort()).toEqual((m.options ?? []).map((o) => o.key).sort());
      });
      it('implements the required hooks', () => {
        for (const fn of [g.setup, g.action, g.view, g.result]) expect(typeof fn).toBe('function');
        if (g.tick || g.nextTick) {
          expect(typeof g.tick).toBe('function');
          expect(typeof g.nextTick).toBe('function');
        }
        // Mid-game joiners are seated via playerJoined (unless they only watch); leavers are dropped via playerLeft.
        if (m.joinMidGame && m.lateJoiners !== 'watch') expect(typeof g.playerJoined).toBe('function');
        if (m.joinMidGame) expect(typeof g.playerLeft).toBe('function');
      });
      it(g.turnTimer ? 'exposes the turn timer option (default Off)' : 'has no turn timer option', () => {
        const opt = m.options?.find((o) => o.key === TURN_TIMER_KEY);
        if (g.turnTimer) {
          expect(opt).toMatchObject({ type: 'select', default: 0 });
          expect(typeof g.tick).toBe('function');
          expect(typeof g.nextTick).toBe('function');
        } else {
          expect(opt).toBeUndefined();
        }
      });
    });
  }

  it('the expected turn-timer games are wrapped', () => {
    const timed = GAMES.filter((g) => g.turnTimer).map((g) => g.meta.id).sort();
    expect(timed).toEqual(expect.arrayContaining(['gofish', 'ludo', 'memory', 'poker', 'president', 'rummy', 'snakes']));
    expect(timed).not.toContain('tictactoe');
  });
});
