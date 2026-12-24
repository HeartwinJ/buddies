import { describe, expect, it } from 'vitest';
import { canManage, canModerate, chatRefusal } from './roles.ts';
import { GAME_BY_ID } from './games/registry.ts';
import { isError } from './games/types.ts';

/** A small seeded generator. */
function lcg(seed = 7) {
  return () => (seed = (seed * 48271) % 2147483647) / 2147483647;
}

const roles = { hostId: 'h', coHostIds: ['c', 'd'] };

describe('roles', () => {
  it('canManage: host and co-hosts', () => {
    expect(['h', 'c', 'm'].map((id) => canManage(roles, id))).toEqual([true, true, false]);
    expect(canManage({ hostId: 'h' }, 'c')).toBe(false);
    expect(canManage(undefined, 'h')).toBe(false);
  });

  it.each([
    ['h', 'c', true],
    ['h', 'm', true],
    ['h', 'h', false],
    ['c', 'm', true],
    ['c', 'h', false],
    ['c', 'd', false],
    ['c', 'c', false],
    ['m', 'n', false],
  ])('canModerate %s → %s: %s', (actor, target, ok) => expect(canModerate(roles, actor, target)).toBe(ok));

  it('chatRefusal', () => {
    expect(chatRefusal({ ...roles, chatMode: 'everyone' }, 'm', false)).toBeNull();
    expect(chatRefusal({ ...roles, chatMode: 'everyone' }, 'c', true)).toBe('muted');
    expect(chatRefusal({ ...roles, chatMode: 'hosts' }, 'm', false)).toBe('hosts');
    expect(chatRefusal({ ...roles, chatMode: 'hosts' }, 'c', false)).toBeNull();
  });
});

// Host-only actions inside the games accept a co-host and still refuse everyone else.
describe('host-only game actions', () => {
  const players = ['a', 'b', 'c', 'd', 'e', 'f'];
  const ctx = { hostId: 'x', coHostIds: ['a'] };
  const run = (game: string, who: string, action: object, options = {}) => {
    const m = GAME_BY_ID[game];
    const r = m.action(m.setup({ players, options, random: lcg() }), who, action, lcg(), ctx);
    return isError(r) ? r.error : null;
  };
  it.each([
    ['bingo', { type: 'call' }, { caller: 'host' }],
    ['codewords', { type: 'start' }],
    ['fakeout', { type: 'skip' }],
    ['mindmeld', { type: 'skip' }],
    ['nightfall', { type: 'skip' }],
    ['oddoneout', { type: 'skip' }],
    ['onascale', { type: 'skip' }],
    ['tierclash', { type: 'skip' }],
  ] as [string, object, object?][])('%s', (game, action, options) => {
    expect(run(game, 'b', action, options)).toMatch(/^Only the host/);
    expect(run(game, 'a', action, options) ?? '').not.toMatch(/^Only the host/);
  });

  it('quiz: a co-host moves on alone', () => {
    const m = GAME_BY_ID.quiz;
    const after = (who: string) => {
      const s = m.setup({ players, options: {}, random: lcg() });
      s.phase = 'reveal';
      m.action(s, who, { type: 'next' }, lcg(), ctx);
      return s.hurry;
    };
    expect(after('a')).toBe(true);
    expect(after('b')).toBeFalsy();
  });
});

// The server plays a removal through on a copy of the state to warn when it would end the game.
it('every game that survives a leaver has a copyable state', () => {
  for (const m of Object.values(GAME_BY_ID).filter((g) => g.meta.joinMidGame)) {
    const seats = Array.from({ length: m.meta.minPlayers }, (_, i) => `p${i}`);
    const s = m.setup({ players: seats, options: {}, random: lcg() });
    expect(() => structuredClone(s), m.meta.id).not.toThrow();
  }
});
