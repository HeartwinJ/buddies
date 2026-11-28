import { describe, it, expect, beforeEach } from 'vitest';
import { tierclash as G, clock, itemPoints, scoreRound, ITEMS_PER_ROUND, REVEAL_MS, type TierState } from './tierclash.ts';
import { CATEGORIES } from './tierclash-categories.ts';
import { isError, type ActionReturn } from './types.ts';

let seed = 5;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;

let T = 1_000_000;
clock.now = () => T;

const P = ['ann', 'ben', 'cat', 'dan'];
const HOST = { hostId: 'ann' };
const mk = (o: Record<string, string | number> = {}, players = P.slice(0, 3), previous?: unknown) =>
  G.setup({ players, options: { rounds: 3, rankSecs: 60, ...o }, random: rnd, previous });
const act = (s: TierState, p: string, a: unknown) => G.action(s, p, a as any, rnd, HOST);
const errOf = (r: ActionReturn<TierState>) => (isError(r) ? r.error : null);
const good = (r: ActionReturn<TierState>) => expect(errOf(r)).toBeNull();
const bad = (r: ActionReturn<TierState>, msg?: string) => {
  expect(isError(r)).toBe(true);
  if (msg) expect(errOf(r)).toBe(msg);
};
const fire = (s: TierState) => {
  const at = G.nextTick!(s);
  if (at == null) throw new Error('no timer');
  T = Math.max(T, at);
  const r = G.tick!(s, T, rnd);
  if (isError(r)) throw new Error(r.error);
};
const rankAll = (s: TierState, p: string, tiers: number[]) => tiers.forEach((t, i) => good(act(s, p, { type: 'place', item: i, tier: t })));
const SAME = [0, 1, 2, 3, 4, 0, 1, 2];

beforeEach(() => {
  T = 1_000_000;
});

describe('categories', () => {
  it('has 40+ categories with exactly 8 distinct items each', () => {
    expect(CATEGORIES.length).toBeGreaterThanOrEqual(40);
    for (const c of CATEGORIES) {
      expect(c.items, c.name).toHaveLength(ITEMS_PER_ROUND);
      expect(new Set(c.items).size, c.name).toBe(ITEMS_PER_ROUND);
    }
    expect(new Set(CATEGORIES.map((c) => c.name)).size).toBe(CATEGORIES.length);
  });
});

describe('scoring helpers', () => {
  it('itemPoints by distance', () => {
    expect([0, 0.49, 0.5, 1.49, 1.5, 2.49, 2.5, 4].map(itemPoints)).toEqual([3, 3, 2, 2, 1, 1, 0, 0]);
  });
  it('scores each player against everyone else and finds the hottest take', () => {
    const tiers = {
      a: [0, 0, 0, 0, 0, 0, 0, 0],
      b: [0, 0, 0, 0, 0, 0, 0, 0],
      c: [4, 0, 0, 0, 0, 0, 0, 1],
    };
    const r = scoreRound(['a', 'b', 'c'], tiers, 8);
    expect(r.counted).toEqual(['a', 'b', 'c']);
    // a vs avg(b,c): item0 others=2 → diff 2 → 1; item7 others=0.5 → diff .5 → 2; rest 3×6
    expect(r.points.a).toBe(1 + 18 + 2);
    expect(r.points.c).toBe(0 + 18 + 2);
    expect(r.hot).toEqual({ player: 'c', item: 0, tier: 4, others: 0 });
    expect(r.avg[0]).toBe(1.33);
  });
  it('no hot take when everyone is close, and solo players score nothing', () => {
    expect(scoreRound(['a', 'b'], { a: SAME, b: SAME }, 8).hot).toBeNull();
    const solo = scoreRound(['a', 'b'], { a: SAME, b: Array(8).fill(null) }, 8);
    expect(solo.counted).toEqual(['a']);
    expect(solo.points).toEqual({ a: 0, b: 0 });
    expect(scoreRound(['a'], { a: Array(8).fill(null) }, 8).avg).toEqual(Array(8).fill(2));
  });
  it('fills unplaced items with B for players who placed something', () => {
    const r = scoreRound(['a', 'b'], { a: [0, null, null, null, null, null, null, null], b: SAME }, 8);
    expect(r.lists.a).toEqual([0, 2, 2, 2, 2, 2, 2, 2]);
  });
});

describe('setup', () => {
  it('starts ranking with empty lists', () => {
    const s = mk();
    expect(s.phase).toBe('rank');
    expect(s.deadline).toBe(T + 60_000);
    expect(s.r.tiers.ann).toEqual(Array(8).fill(null));
    expect(s.badges).toEqual({ ann: 0, ben: 0, cat: 0 });
  });
  it('defaults for bad options', () => {
    const s = mk({ rounds: 4, rankSecs: 'x' });
    expect(s.rounds).toBe(5);
    expect(s.rankMs).toBe(90_000);
  });
  it('avoids categories used last game, recycling when all are used', () => {
    const used = CATEGORIES.map((_, i) => i).filter((i) => i !== 3);
    expect(mk({}, P.slice(0, 2), { used: [...used, -1, 'x'] }).r.cat).toBe(3);
    const s = mk({}, P.slice(0, 2), { used: CATEGORIES.map((_, i) => i) });
    expect(s.used).toEqual([s.r.cat]);
  });
});

describe('ranking', () => {
  it('validates placements and locking', () => {
    const s = mk();
    bad(act(s, 'zed', { type: 'place', item: 0, tier: 0 }), 'You’re not in this round');
    bad(act(s, 'ann', { type: 'place', item: 8, tier: 0 }), 'Unknown item');
    bad(act(s, 'ann', { type: 'place', item: 1.5, tier: 0 }), 'Unknown item');
    bad(act(s, 'ann', { type: 'place', item: 0, tier: 5 }), 'Unknown tier');
    bad(act(s, 'ann', { type: 'place', item: 0, tier: '0' }), 'Unknown tier');
    bad(act(s, 'ann', { type: 'lock' }), 'Place every item first');
    bad(act(s, 'zed', { type: 'lock' }), 'You’re not in this round');
    bad(act(s, 'ann', { type: 'ready' }), 'Nothing to get ready for');
    bad(act(s, 'ann', { type: 'what' }), 'Unknown action');
    bad(act(s, 'ann', undefined), 'Unknown action');
    good(act(s, 'ann', { type: 'place', item: 0, tier: 0 }));
    good(act(s, 'ann', { type: 'place', item: 0, tier: null }));
    expect(s.r.tiers.ann[0]).toBeNull();
    rankAll(s, 'ann', SAME);
    good(act(s, 'ann', { type: 'lock' }));
    expect(s.r.locked).toEqual(['ann']);
    bad(act(s, 'ann', { type: 'place', item: 0, tier: 4 }), 'Unlock your list to change it');
    good(act(s, 'ann', { type: 'lock', locked: false }));
    good(act(s, 'ann', { type: 'place', item: 0, tier: 4 }));
    good(act(s, 'ann', { type: 'lock', locked: true }));
  });

  it('everyone locking in reveals the round and scores it', () => {
    const s = mk();
    rankAll(s, 'ann', SAME);
    rankAll(s, 'ben', SAME);
    rankAll(s, 'cat', [4, 1, 2, 3, 4, 0, 1, 2]);
    for (const p of ['ann', 'ben']) good(act(s, p, { type: 'lock' }));
    expect(s.phase).toBe('rank');
    good(act(s, 'cat', { type: 'lock' }));
    expect(s.phase).toBe('reveal');
    expect(s.deadline).toBe(T + REVEAL_MS);
    expect(s.r.result!.hot).toMatchObject({ player: 'cat', item: 0, tier: 4 });
    expect(s.badges.cat).toBe(1);
    expect(s.scores).toEqual({ ann: 22, ben: 22, cat: 21 });
    expect(s.history[0].hot).toEqual({ player: 'cat', item: CATEGORIES[s.r.cat].items[0], tier: 4 });
    bad(act(s, 'ann', { type: 'place', item: 0, tier: 0 }), 'Ranking is over');
    bad(act(s, 'ann', { type: 'lock' }), 'Ranking is over');
  });

  it('the timer ends ranking; players who placed nothing sit out', () => {
    const s = mk();
    rankAll(s, 'ann', SAME);
    good(act(s, 'ben', { type: 'place', item: 0, tier: 0 }));
    fire(s);
    expect(s.phase).toBe('reveal');
    expect(s.r.result!.counted).toEqual(['ann', 'ben']);
    expect(s.r.result!.points.cat).toBe(0);
  });
});

describe('rounds and results', () => {
  const playRound = (s: TierState, lists: Record<string, number[]>) => {
    for (const [p, l] of Object.entries(lists)) rankAll(s, p, l);
    for (const p of Object.keys(lists)) good(act(s, p, { type: 'lock' }));
  };
  it('plays all rounds and names the winner', () => {
    const s = mk();
    for (let round = 1; round <= 3; round++) {
      expect(s.round).toBe(round);
      playRound(s, { ann: SAME, ben: SAME, cat: [4, 4, 4, 4, 4, 4, 4, 4] });
      expect(s.phase).toBe('reveal');
      bad(act(s, 'zed', { type: 'ready' }), 'You’re not in this round');
      good(act(s, 'ann', { type: 'ready' }));
      good(act(s, 'ann', { type: 'ready', ready: false }));
      good(act(s, 'ann', { type: 'ready', ready: true }));
      good(act(s, 'ben', { type: 'ready' }));
      if (round < 3) {
        good(act(s, 'cat', { type: 'ready' }));
      }
    }
    expect(G.result(s)).toBeNull();
    fire(s);
    expect(s.phase).toBe('over');
    expect(G.nextTick!(s)).toBeNull();
    expect(errOf(G.tick!(s, T, rnd))).toBe('No timer');
    bad(act(s, 'ann', { type: 'lock' }), 'The game is over');
    const res = G.result(s)!;
    expect(res.winners).toEqual(['ann', 'ben']);
    expect(res.summary).toMatch(/^Shared top score/);
    expect(s.badges.cat).toBe(3);
  });
  it('single winner and draw summaries', () => {
    const s = mk();
    s.phase = 'over';
    s.scores = { ann: 5, ben: 3, cat: 3 };
    expect(G.result(s)).toEqual({ winners: ['ann'], summary: 'Most in tune with the group: 5 points' });
    s.scores = { ann: 1, ben: 1, cat: 1 };
    expect(G.result(s)).toMatchObject({ winners: [], draw: true });
    s.players = [];
    expect(G.result(s)).toEqual({ winners: [], draw: true, summary: 'Everyone left' });
  });
  it('early ticks are refused', () => {
    expect(errOf(G.tick!(mk(), T, rnd))).toBe('Not yet');
  });
});

describe('host skip', () => {
  it('only the host; skips ranking and the reveal', () => {
    const s = mk();
    bad(act(s, 'ben', { type: 'skip' }), 'Only the host can skip');
    bad(G.action(s, 'ann', { type: 'skip' }, rnd), 'Only the host can skip');
    good(act(s, 'ann', { type: 'skip' }));
    expect(s.phase).toBe('reveal');
    good(act(s, 'ann', { type: 'skip' }));
    expect(s.round).toBe(2);
  });
});

describe('hidden information', () => {
  it('only shows your own tiers until the reveal', () => {
    const s = mk();
    rankAll(s, 'ann', SAME);
    good(act(s, 'ben', { type: 'place', item: 2, tier: 4 }));
    const v = G.view(s, 'ben');
    expect(v.mine).toEqual([null, null, 4, null, null, null, null, null]);
    expect(v.placed).toEqual({ ann: 8, ben: 1, cat: 0 });
    expect(v.result).toBeNull();
    expect(JSON.stringify(v)).not.toContain('"ann":[');
    const spec = G.view(s, null);
    expect(spec.role).toBe('spectator');
    expect(spec.mine).toBeNull();
    expect(spec.items).toEqual(CATEGORIES[s.r.cat].items);
    fire(s);
    const after = G.view(s, 'cat');
    expect(after.result!.lists.ann).toEqual(SAME);
    expect(after.result!.lists.ben[2]).toBe(4);
  });
});

describe('joining and leaving', () => {
  it('late joiners play from the next round', () => {
    const s = mk();
    good(G.playerJoined!(s, 'dan'));
    good(G.playerJoined!(s, 'dan'));
    expect(s.waiting).toEqual(['dan']);
    expect(G.view(s, 'dan').role).toBe('waiting');
    bad(act(s, 'dan', { type: 'place', item: 0, tier: 0 }), 'You’re not in this round');
    fire(s);
    fire(s);
    expect(s.r.order).toEqual(['ann', 'ben', 'cat', 'dan']);
    expect(s.r.tiers.dan).toHaveLength(8);
    s.phase = 'over';
    good(G.playerJoined!(s, 'eve'));
    expect(s.waiting).toEqual([]);
  });

  it('a leaver while ranking: others all locked → reveal', () => {
    const s = mk({}, P);
    for (const p of ['ann', 'ben', 'cat']) {
      rankAll(s, p, SAME);
      good(act(s, p, { type: 'lock' }));
    }
    good(G.playerLeft!(s, 'dan'));
    expect(s.phase).toBe('reveal');
    expect(s.r.result!.counted).toEqual(['ann', 'ben', 'cat']);
  });

  it('a leaver while ranking: others not locked → keep going', () => {
    const s = mk({}, P);
    good(G.playerLeft!(s, 'dan'));
    expect(s.phase).toBe('rank');
    expect(s.r.tiers.dan).toBeUndefined();
  });

  it('a leaver during the reveal when the rest are ready', () => {
    const s = mk({}, P);
    fire(s);
    for (const p of ['ann', 'ben', 'cat']) good(act(s, p, { type: 'ready' }));
    good(G.playerLeft!(s, 'dan'));
    expect(s.deadline).toBe(T);
    fire(s);
    expect(s.round).toBe(2);
  });

  it('a leaver during the reveal when others are not ready keeps the timer', () => {
    const s = mk({}, P);
    fire(s);
    const d = s.deadline;
    good(G.playerLeft!(s, 'dan'));
    expect(s.deadline).toBe(d);
  });

  it('waiting leavers and leaving after the end are harmless', () => {
    const s = mk();
    good(G.playerJoined!(s, 'dan'));
    good(G.playerLeft!(s, 'dan'));
    expect(s.waiting).toEqual([]);
    s.phase = 'over';
    good(G.playerLeft!(s, 'ann'));
    expect(s.phase).toBe('over');
  });

  it('ends early below two players', () => {
    const s = mk({}, ['ann', 'ben']);
    good(G.playerLeft!(s, 'ben'));
    expect(s.phase).toBe('over');
    expect(G.result(s)!.summary).toMatch(/too few players left/);
  });

  it('only late joiners left → the timer starts their round', () => {
    const s = mk({}, ['ann', 'ben']);
    good(G.playerJoined!(s, 'cat'));
    good(G.playerJoined!(s, 'dan'));
    good(G.playerLeft!(s, 'ann'));
    good(G.playerLeft!(s, 'ben'));
    expect(s.deadline).toBe(T);
    fire(s);
    expect(s.round).toBe(2);
    expect(s.r.order).toEqual(['cat', 'dan']);
  });

  it('a new round with too few players ends the game', () => {
    const s = mk();
    fire(s);
    s.players = ['ann'];
    fire(s);
    expect(s.phase).toBe('over');
    expect(s.endedEarly).toBe(true);
  });
});
