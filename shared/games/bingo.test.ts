import { describe, it, expect, beforeEach } from 'vitest';
import {
  bingo as G,
  clock,
  ballLabel,
  calledCells,
  findWin,
  letterOf,
  makeCard,
  patternSets,
  shuffle,
  CENTER,
  DRY_MS,
  FREE,
  GRACE_MS,
  LOCK_MS,
  START_MS,
  type BingoState,
} from './bingo.ts';
import { isError, type ActionReturn } from './types.ts';

let seed = 3;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;

let T = 1_000_000;
clock.now = () => T;

const P = ['ann', 'ben', 'cat'];
const HOST = { hostId: 'ann' };
const mk = (o: Record<string, string | number> = {}, players = P) =>
  G.setup({ players, options: { pattern: 'line', cards: 1, caller: 'auto', speed: 6, autoDaub: 'off', ...o }, random: rnd });
const act = (s: BingoState, p: string, a: unknown, ctx: { hostId: string } = HOST) => G.action(s, p, a as any, rnd, ctx);
const errOf = (r: ActionReturn<BingoState>) => (isError(r) ? r.error : null);
const good = (r: ActionReturn<BingoState>) => expect(errOf(r)).toBeNull();
const bad = (r: ActionReturn<BingoState>, msg?: string | RegExp) => {
  expect(isError(r)).toBe(true);
  if (typeof msg === 'string') expect(errOf(r)).toBe(msg);
  else if (msg) expect(errOf(r)).toMatch(msg);
};
const fire = (s: BingoState) => {
  const at = G.nextTick!(s);
  if (at == null) throw new Error('no timer');
  T = Math.max(T, at);
  const r = G.tick!(s, T, rnd);
  if (isError(r)) throw new Error(r.error);
};
/** Put the given numbers at the front of the bag. */
const rig = (s: BingoState, nums: number[]) => {
  s.bag = [...nums, ...s.bag.filter((n) => !nums.includes(n))];
};
/** Top row of a player's first card. */
const topRow = (s: BingoState, p: string, card = 0) => s.cards[p][card].slice(0, 5);

beforeEach(() => {
  T = 1_000_000;
});

describe('helpers', () => {
  it('letters and labels', () => {
    expect(letterOf(1)).toBe('B');
    expect(letterOf(15)).toBe('B');
    expect(letterOf(16)).toBe('I');
    expect(letterOf(45)).toBe('N');
    expect(letterOf(75)).toBe('O');
    expect(ballLabel(52)).toBe('G 52');
  });
  it('cards follow column ranges with a free centre', () => {
    for (let k = 0; k < 50; k++) {
      const c = makeCard(rnd);
      expect(c[CENTER]).toBe(FREE);
      for (let i = 0; i < 25; i++) {
        if (i === CENTER) continue;
        const col = i % 5;
        expect(c[i]).toBeGreaterThanOrEqual(col * 15 + 1);
        expect(c[i]).toBeLessThanOrEqual(col * 15 + 15);
      }
      expect(new Set(c).size).toBe(25);
    }
  });
  it('patterns', () => {
    expect(patternSets('line')).toHaveLength(12);
    expect(findWin([0, 1, 2, 3, 4], 'line')).toEqual([0, 1, 2, 3, 4]);
    expect(findWin([2, 7, 17, 22], 'line')).toEqual([2, 7, 12, 17, 22]);
    expect(findWin([0, 6, 18, 24], 'line')).toEqual([0, 6, 12, 18, 24]);
    expect(findWin([0, 1, 2, 3], 'line')).toBeNull();
    expect(findWin([0, 4, 20, 24], 'corners')).toEqual([0, 4, 20, 24]);
    expect(findWin([0, 4, 20], 'corners')).toBeNull();
    expect(findWin(Array.from({ length: 24 }, (_, i) => i), 'full')).toBeNull();
    expect(findWin(Array.from({ length: 25 }, (_, i) => i).filter((i) => i !== CENTER), 'full')).toHaveLength(25);
  });
  it('calledCells includes the centre', () => {
    const c = makeCard(rnd);
    expect(calledCells(c, [c[0], c[24]])).toEqual([0, CENTER, 24]);
  });
  it('shuffle keeps elements', () => expect(shuffle([1, 2, 3], rnd).sort()).toEqual([1, 2, 3]));
});

describe('setup', () => {
  it('unique cards per player, full bag, starting phase', () => {
    const s = mk({ cards: 3 }, ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l']);
    const keys = Object.values(s.cards).flat().map((c) => c.join());
    expect(keys).toHaveLength(36);
    expect(new Set(keys).size).toBe(36);
    expect(s.bag.slice().sort((a, b) => a - b)).toEqual(Array.from({ length: 75 }, (_, i) => i + 1));
    expect(s.phase).toBe('starting');
    expect(s.deadline).toBe(T + START_MS);
  });
  it('options with fallbacks', () => {
    const s = mk({ pattern: 'corners', cards: 9, caller: 'host', speed: 4, autoDaub: 'on' });
    expect(s).toMatchObject({ pattern: 'corners', cardsPer: 1, auto: false, intervalMs: 4000, autoDaub: true });
    expect(mk({ pattern: 'full' }).pattern).toBe('full');
    expect(mk({ pattern: 'zzz' }).pattern).toBe('line');
  });
  it('meta', () => expect(G.meta).toMatchObject({ id: 'bingo', minPlayers: 1, maxPlayers: 12, joinMidGame: true }));
});

describe('calling', () => {
  it('auto caller calls a ball every interval', () => {
    const s = mk();
    bad(G.tick!(s, T, rnd), 'Not yet');
    fire(s);
    expect(s.phase).toBe('calling');
    expect(s.called).toHaveLength(1);
    expect(s.deadline).toBe(T + 6000);
    fire(s);
    expect(s.called).toHaveLength(2);
    bad(act(s, 'ann', { type: 'call' }), 'Balls are called automatically');
  });
  it('host caller', () => {
    const s = mk({ caller: 'host' });
    bad(act(s, 'ann', { type: 'call' }), 'Not started yet');
    fire(s);
    expect(s.called).toHaveLength(1);
    expect(G.nextTick!(s)).toBeNull();
    bad(act(s, 'ben', { type: 'call' }), 'Only the host calls the balls');
    good(act(s, 'ann', { type: 'call' }));
    expect(s.called).toHaveLength(2);
  });
  it('after the last ball there is a claim window, then no winner', () => {
    const s = mk({ caller: 'host' });
    fire(s);
    while (s.bag.length) good(act(s, 'ann', { type: 'call' }));
    expect(s.called).toHaveLength(75);
    expect(s.deadline).toBe(T + DRY_MS);
    bad(act(s, 'ann', { type: 'call' }), 'No balls left');
    fire(s);
    expect(s.phase).toBe('over');
    expect(G.result(s)).toMatchObject({ draw: true, winners: [] });
  });
  it('auto caller runs out too', () => {
    const s = mk();
    fire(s);
    while (s.bag.length) fire(s);
    expect(s.deadline).toBe(T + DRY_MS);
    fire(s);
    expect(s.phase).toBe('over');
    bad(act(s, 'ann', { type: 'bingo' }), 'The game is over');
    expect(G.nextTick!(s)).toBeNull();
    bad(G.tick!(s, T, rnd), 'No timer');
  });
});

describe('daubing and claims', () => {
  it('daub only called numbers, toggle off, validation', () => {
    const s = mk();
    const row = topRow(s, 'ann');
    rig(s, [row[0]]);
    fire(s);
    good(act(s, 'ann', { type: 'daub', card: 0, cell: 0 }));
    expect(s.daubs.ann[0]).toEqual([0]);
    good(act(s, 'ann', { type: 'daub', card: 0, cell: 0 }));
    expect(s.daubs.ann[0]).toEqual([]);
    bad(act(s, 'ann', { type: 'daub', card: 0, cell: 1 }), 'That number hasn’t been called');
    bad(act(s, 'ann', { type: 'daub', card: 1, cell: 0 }), 'No such card');
    bad(act(s, 'ann', { type: 'daub', card: 0, cell: CENTER }), 'Pick a number');
    bad(act(s, 'ann', { type: 'daub', card: 0, cell: 25 }), 'Pick a number');
    bad(act(s, 'zed', { type: 'daub', card: 0, cell: 0 }), 'You have no card');
    bad(act(s, 'zed', { type: 'bingo' }), 'You have no card');
    bad(act(s, 'ann', { type: 'what' }), 'Unknown action');
  });
  it('claim before balls; false bingo locks out', () => {
    const s = mk();
    bad(act(s, 'ann', { type: 'bingo' }), 'No balls yet!');
    fire(s);
    const r = act(s, 'ann', { type: 'bingo' });
    good(r);
    expect(!isError(r) && r.events?.[0].data).toEqual({ kind: 'false', player: 'ann' });
    expect(s.lockedUntil.ann).toBe(T + LOCK_MS);
    expect(s.feed.at(-1)).toMatchObject({ kind: 'false', player: 'ann' });
    bad(act(s, 'ann', { type: 'bingo' }), /call again in 8s/);
    T += LOCK_MS;
    good(act(s, 'ann', { type: 'bingo' }));
    expect(s.wins).toHaveLength(0);
  });
  it('a valid line wins; same-ball claims share; grace ends the game', () => {
    const s = mk();
    // Make ben's top row equal ann's so both complete on the same ball.
    s.cards.ben[0] = [...s.cards.ann[0]];
    const row = topRow(s, 'ann');
    rig(s, row);
    fire(s);
    for (let i = 1; i < 5; i++) fire(s);
    for (const p of ['ann', 'ben']) for (let c = 0; c < 5; c++) good(act(s, p, { type: 'daub', card: 0, cell: c }));
    good(act(s, 'ann', { type: 'bingo' }));
    expect(s.phase).toBe('grace');
    expect(s.deadline).toBe(T + GRACE_MS);
    bad(act(s, 'ann', { type: 'bingo' }), 'You already have bingo');
    good(act(s, 'ben', { type: 'bingo' }));
    expect(s.wins.map((w) => w.player)).toEqual(['ann', 'ben']);
    expect(s.wins[0]).toMatchObject({ card: 0, cells: [0, 1, 2, 3, 4], ball: 5 });
    fire(s);
    expect(s.phase).toBe('over');
    const r = G.result(s)!;
    expect(r.winners).toEqual(['ann', 'ben']);
    expect(r.summary).toContain('2 winners');
  });
  it('host calling is blocked during grace', () => {
    const s = mk({ caller: 'host', autoDaub: 'on', pattern: 'corners' });
    const c = s.cards.cat[0];
    rig(s, [c[0], c[4], c[20], c[24]]);
    fire(s);
    for (let i = 0; i < 3; i++) good(act(s, 'ann', { type: 'call' }));
    bad(act(s, 'cat', { type: 'daub', card: 0, cell: 0 }), 'Auto-daub is on');
    good(act(s, 'cat', { type: 'bingo' }));
    expect(s.wins).toHaveLength(1);
    bad(act(s, 'ann', { type: 'call' }), 'Checking for more winners…');
    fire(s);
    expect(G.result(s)?.summary).toBe('Four corners on ball 4!');
  });
  it('claims need daubs, not just called numbers (manual mode); full house', () => {
    const s = mk({ pattern: 'full' });
    rig(s, s.cards.ann[0].filter((n) => n !== FREE));
    fire(s);
    for (let i = 1; i < 24; i++) fire(s);
    good(act(s, 'ann', { type: 'bingo' }));
    expect(s.wins).toHaveLength(0);
    T += LOCK_MS;
    for (let i = 0; i < 25; i++) if (i !== CENTER) good(act(s, 'ann', { type: 'daub', card: 0, cell: i }));
    good(act(s, 'ann', { type: 'bingo' }));
    expect(s.wins).toHaveLength(1);
    fire(s);
    expect(G.result(s)?.summary).toBe('Full house on ball 24!');
  });
  it('second card can win', () => {
    const s = mk({ cards: 2, autoDaub: 'on' });
    const col = [0, 5, 10, 15, 20].map((i) => s.cards.ben[1][i]);
    rig(s, col);
    for (let i = 0; i < 5; i++) fire(s);
    good(act(s, 'ben', { type: 'bingo' }));
    expect(s.wins[0]).toMatchObject({ player: 'ben', card: 1, cells: [0, 5, 10, 15, 20] });
  });
});

describe('view', () => {
  it('hides the bag and other cards; reveals winning cards', () => {
    const s = mk({ autoDaub: 'on' });
    const row = topRow(s, 'ann');
    rig(s, row);
    for (let i = 0; i < 5; i++) fire(s);
    const v = G.view(s, 'ben');
    expect(v.seated).toBe(true);
    expect(v.cards).toEqual(s.cards.ben);
    expect(v.recent).toEqual(row.slice().reverse());
    expect(v.remaining).toBe(70);
    expect(JSON.stringify(v)).not.toContain(s.cards.ann[0].join(','));
    expect(JSON.stringify(v)).not.toContain('bag');
    expect(G.view(s, 'ann').daubs[0]).toEqual([0, 1, 2, 3, 4, CENTER]);
    expect(v.lockedUntil).toBeNull();
    good(act(s, 'ann', { type: 'bingo' }));
    const after = G.view(s, 'ben');
    expect(after.winCards['ann:0']).toEqual(s.cards.ann[0]);
    const spec = G.view(s, null);
    expect(spec.seated).toBe(false);
    expect(spec.cards).toEqual([]);
    expect(spec.daubs).toEqual([]);
    good(act(s, 'ben', { type: 'bingo' }));
    expect(G.view(s, 'ben').lockedUntil).toBe(T + LOCK_MS);
  });
});

describe('joining and leaving', () => {
  it('late joiner gets unique cards deterministically', () => {
    const a = mk({ cards: 2 });
    seed = 3;
    const s1 = mk({ cards: 2 });
    seed = 3;
    const s2 = mk({ cards: 2 });
    good(G.playerJoined!(s1, 'dan'));
    good(G.playerJoined!(s2, 'dan'));
    expect(s1.cards.dan).toEqual(s2.cards.dan);
    expect(s1.cards.dan).toHaveLength(2);
    expect(s1.players).toContain('dan');
    good(G.playerJoined!(s1, 'dan'));
    expect(s1.players.filter((p) => p === 'dan')).toHaveLength(1);
    a.phase = 'over';
    good(G.playerJoined!(a, 'eve'));
    expect(a.cards.eve).toBeUndefined();
  });
  it('leavers lose their cards; winners keep theirs; empty room ends', () => {
    const s = mk({ autoDaub: 'on' });
    rig(s, topRow(s, 'ann'));
    for (let i = 0; i < 5; i++) fire(s);
    good(act(s, 'ann', { type: 'bingo' }));
    good(G.playerLeft!(s, 'ann'));
    expect(s.cards.ann).toBeDefined();
    good(G.playerLeft!(s, 'ben'));
    expect(s.cards.ben).toBeUndefined();
    good(G.playerLeft!(s, 'zed'));
    good(G.playerLeft!(s, 'cat'));
    expect(s.phase).toBe('over');
    expect(G.result(s)?.winners).toEqual(['ann']);
    const s2 = mk();
    s2.phase = 'over';
    good(G.playerLeft!(s2, 'ann'));
  });
  it('result is null while playing', () => expect(G.result(mk())).toBeNull());
});
