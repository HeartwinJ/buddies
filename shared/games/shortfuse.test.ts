import { afterEach, describe, expect, it, vi } from 'vitest';
import { FUSE_CATEGORIES, category } from './shortfuse-categories.ts';
import { allowance, compile, distance, match, normalize, type FuseCategory } from './shortfuse-match.ts';
import {
  FUSES,
  FUSE_FLOOR_MS,
  GEM_POINTS,
  INTRO_MS,
  POP_MS,
  RESULTS_MS,
  REVIEW_MS,
  clock,
  shortfuse as F,
  tierPoints,
  type FuseAction,
  type FuseState,
} from './shortfuse.ts';
import { isError } from './types.ts';

afterEach(() => vi.restoreAllMocks());

const TEST_CAT: FuseCategory = {
  id: 'test',
  name: 'Test things',
  common: 'apple|banana|cherry',
  uncommon: 'eggplant/aubergine/brinjal|grapefruit',
  rare: 'mangosteen|rambutan|durian',
  gem: 'mangosteen',
};

describe('matching', () => {
  const c = compile(TEST_CAT);
  it('normalizes case, accents, punctuation, "the" and plurals', () => {
    expect(normalize('  The Côte-d’Ivoire! ')).toBe('cotedivoire');
    expect(normalize('Apples')).toBe('apple');
    expect(normalize('glass')).toBe('glass');
    expect(normalize('bus')).toBe('bus');
    expect(normalize('Salt & Pepper')).toBe('saltandpepper');
    expect(normalize('...')).toBe('');
    expect(normalize('C++')).toBe(normalize('C plus plus'));
    expect(normalize('C#')).toBe(normalize('c sharp'));
  });
  it('compiles tiers, aliases and the gem', () => {
    expect(c.answers).toHaveLength(8);
    expect(c.answers[3]).toMatchObject({ display: 'eggplant', tier: 2, keys: ['eggplant', 'aubergine', 'brinjal'] });
    expect(c.answers[c.gem].display).toBe('mangosteen');
    expect(compile({ ...TEST_CAT, common: 'apple||banana' }).answers).toHaveLength(7);
  });
  it('matches exactly, by alias, and with small typos', () => {
    expect(match(c, 'APPLES')?.display).toBe('apple');
    expect(match(c, 'Aubergine')?.display).toBe('eggplant');
    expect(match(c, 'banan')?.display).toBe('banana');
    expect(match(c, 'mangostene')?.display).toBe('mangosteen');
    expect(match(c, 'grpaefruit')?.display).toBe('grapefruit'); // a swap counts as one typo
    expect(match(c, 'appel')?.display).toBe('apple');
    expect(match(c, 'appl')).toBeNull(); // too short for a typo
    expect(match(c, 'kiwi')).toBeNull();
    expect(match(c, '!!')).toBeNull();
  });
  it('rejects a typo that is equally close to two answers', () => {
    const t = compile({ ...TEST_CAT, common: 'mango|tango|banana' });
    expect(match(t, 'xango')).toBeNull();
    expect(match(t, 'mangp')?.display).toBe('mango');
  });
  it('distance gives up early and allowances grow with length', () => {
    expect(distance('abc', 'abcdef', 1)).toBe(2);
    expect(distance('kitten', 'sitting', 3)).toBe(3);
    expect(distance('abcdef', 'zzzzzz', 1)).toBe(2);
    expect([allowance(4), allowance(5), allowance(10)]).toEqual([0, 1, 2]);
  });
});

describe('categories', () => {
  it('has plenty of well-formed categories', () => {
    expect(FUSE_CATEGORIES.length).toBeGreaterThanOrEqual(90);
    const ids = FUSE_CATEGORIES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const src of FUSE_CATEGORIES) {
      const c = category(src.id)!;
      expect(c.answers.length, src.id).toBeGreaterThanOrEqual(30);
      expect(c.gem, `${src.id} gem`).toBeGreaterThanOrEqual(0);
      expect(c.answers[c.gem].tier, `${src.id} gem tier`).toBe(3);
      // No key belongs to two different answers.
      const owner = new Map<string, number>();
      for (const a of c.answers)
        for (const k of a.keys) {
          if (owner.has(k)) expect(owner.get(k), `${src.id}: ${k}`).toBe(a.id);
          owner.set(k, a.id);
        }
    }
    expect(category('nope')).toBeUndefined();
    expect(category(FUSE_CATEGORIES[0].id)).toBe(category(FUSE_CATEGORIES[0].id));
  });
});

// ---------- game ----------

const rnd = () => 0.5;
function fresh(players = ['a', 'b', 'c'], options: Record<string, string | number> = {}) {
  vi.spyOn(clock, 'now').mockReturnValue(0);
  const s = F.setup({ players, options, random: rnd });
  s.cat = 'test';
  return s;
}
// Use the test category through the real lookup.
vi.mock('./shortfuse-categories.ts', async (orig) => {
  const real = (await orig()) as typeof import('./shortfuse-categories.ts');
  const { compile: comp } = await import('./shortfuse-match.ts');
  const test = comp({
    id: 'test',
    name: 'Test things',
    common: 'apple|banana|cherry',
    uncommon: 'eggplant/aubergine/brinjal|grapefruit',
    rare: 'mangosteen|rambutan|durian',
    gem: 'mangosteen',
  });
  return { ...real, category: (id: string) => (id === 'test' ? test : real.category(id)) };
});

function at(t: number) {
  vi.spyOn(clock, 'now').mockReturnValue(t);
}
function act(s: FuseState, who: string, a: FuseAction) {
  const r = F.action(s, who, a, rnd);
  if (isError(r)) throw new Error(r.error);
  return r;
}
const err = (s: FuseState, who: string, a: unknown) => {
  const r = F.action(s, who, a as FuseAction, rnd);
  return isError(r) ? r.error : null;
};
function tick(s: FuseState, now: number) {
  at(now);
  const r = F.tick!(s, now, rnd);
  if (isError(r)) throw new Error(r.error);
  return r;
}

describe('fuse mode', () => {
  it('sets up: intro with a category, everyone on full lives, first player holds', () => {
    const s = F.setup({ players: ['a', 'b'], options: {}, random: rnd });
    expect(s.mode).toBe('fuse');
    expect(s.phase).toBe('intro');
    expect(FUSE_CATEGORIES.some((c) => c.id === s.cat)).toBe(true);
    expect(s.lives).toEqual({ a: 3, b: 3 });
    expect(s.holder).toBe('a');
    expect(s.fuseRange).toEqual(FUSES.normal);
    const t = F.setup({ players: ['a', 'b'], options: { lives: 1, fuse: 'short' }, random: rnd });
    expect(t.lives.a).toBe(1);
    expect(t.fuseRange).toEqual(FUSES.short);
    expect(F.setup({ players: ['a'], options: { lives: 9, fuse: 'x' }, random: rnd }).maxLives).toBe(3);
  });

  it('intro → play: the fuse is lit for a hidden time in range', () => {
    const s = fresh();
    expect(F.nextTick!(s)).toBe(INTRO_MS);
    expect(tick(s, 100).skipView).toBe(true);
    tick(s, INTRO_MS);
    expect(s.phase).toBe('play');
    expect(s.fuseEnd - INTRO_MS).toBeGreaterThanOrEqual(FUSES.normal[0]);
    expect(s.fuseEnd - INTRO_MS).toBeLessThan(FUSES.normal[1]);
    expect(F.nextTick!(s)).toBe(s.fuseEnd);
    expect(F.view(s, 'a')).not.toHaveProperty('fuseEnd');
  });

  it('answers pass the fuse on; misses and repeats don’t', () => {
    const s = fresh();
    tick(s, INTRO_MS);
    expect(err(s, 'b', { type: 'answer', text: 'apple' })).toBe('It’s not your fuse');
    const miss = act(s, 'a', { type: 'answer', text: 'kiwi' });
    expect(miss.events?.[0].data).toEqual({ t: 'miss', p: 'a', text: 'kiwi', why: 'unknown' });
    expect(act(s, 'a', { type: 'answer', text: '  ' }).skipView).toBe(true);
    const hit = act(s, 'a', { type: 'answer', text: 'Aubergines' });
    expect(hit.events?.[0].data).toEqual({ t: 'hit', p: 'a', text: 'eggplant', tier: 2, gem: false });
    expect(s.holder).toBe('b');
    expect(s.said).toHaveLength(1);
    expect(act(s, 'b', { type: 'answer', text: 'brinjal' }).events?.[0].data).toMatchObject({ why: 'used' });
    expect(s.answered.a).toBe(1);
  });

  it('a pass never leaves less than the floor', () => {
    const s = fresh();
    tick(s, INTRO_MS);
    at(s.fuseEnd - 1000);
    act(s, 'a', { type: 'answer', text: 'apple' });
    expect(s.fuseEnd).toBe(clock.now() + FUSE_FLOOR_MS);
  });

  it('the gem gives a life back, up to the start', () => {
    const s = fresh();
    tick(s, INTRO_MS);
    act(s, 'a', { type: 'answer', text: 'mangosteen' });
    expect(s.lives.a).toBe(3);
    s.lives.b = 1;
    s.said = [];
    act(s, 'b', { type: 'answer', text: 'mangosteen' });
    expect(s.lives.b).toBe(2);
  });

  it('typing is relayed to the others while you hold it', () => {
    const s = fresh();
    expect(act(s, 'a', { type: 'typing', text: 'app' }).events).toBeUndefined();
    tick(s, INTRO_MS);
    expect(act(s, 'a', { type: 'typing', text: 'app' })).toMatchObject({ skipView: true, events: [{ to: 'others', data: { t: 'typing', p: 'a', text: 'app' } }] });
    expect(act(s, 'b', { type: 'typing', text: 'x' }).events).toBeUndefined();
    expect(act(s, 'a', { type: 'typing', text: 'x'.repeat(80) }).events?.[0].data).toMatchObject({ text: 'x'.repeat(40) });
  });

  it('pop: the holder loses a life, then a new category with the next player', () => {
    const s = fresh();
    tick(s, INTRO_MS);
    act(s, 'a', { type: 'answer', text: 'apple' });
    expect(tick(s, s.fuseEnd - 1).skipView).toBe(true);
    const r = tick(s, s.fuseEnd);
    expect(r.events?.[0].data).toEqual({ t: 'pop', p: 'b', out: false });
    expect(s.phase).toBe('pop');
    expect(s.lives.b).toBe(2);
    expect(s.popped).toEqual({ player: 'b', gem: 'mangosteen', answers: 1 });
    expect(err(s, 'c', { type: 'answer', text: 'banana' })).toBe('Not now');
    const end = s.deadline!;
    expect(tick(s, end - 1).skipView).toBe(true);
    tick(s, end);
    expect(s.phase).toBe('intro');
    expect(s.holder).toBe('c');
    expect(s.cat).not.toBe('test');
    expect(s.said).toEqual([]);
  });

  it('knocked-out players are skipped; the last one standing wins', () => {
    const s = fresh(['a', 'b', 'c'], { lives: 1 });
    tick(s, INTRO_MS);
    tick(s, s.fuseEnd); // a pops
    expect(s.lives.a).toBe(0);
    expect(s.outOrder).toEqual(['a']);
    tick(s, s.deadline!);
    expect(s.holder).toBe('b');
    s.cat = 'test';
    tick(s, s.deadline!);
    act(s, 'b', { type: 'answer', text: 'apple' });
    expect(s.holder).toBe('c');
    act(s, 'c', { type: 'answer', text: 'banana' });
    expect(s.holder).toBe('b'); // a is skipped
    tick(s, s.fuseEnd); // b pops
    expect(F.result(s)).toBeNull();
    tick(s, s.deadline!);
    expect(s.phase).toBe('over');
    expect(F.result(s)).toEqual({ winners: ['c'], summary: 'Last one standing' });
    expect(F.nextTick!(s)).toBeNull();
    expect(err(s, 'c', { type: 'answer', text: 'x' })).toBe('Game is over');
  });

  it('solo: play until you run out of lives', () => {
    const s = fresh(['a'], { lives: 1 });
    tick(s, INTRO_MS);
    act(s, 'a', { type: 'answer', text: 'apple' });
    expect(s.holder).toBe('a');
    tick(s, s.fuseEnd);
    tick(s, s.deadline!);
    expect(F.result(s)).toEqual({ winners: [], summary: '1 answer before the last pop' });
    const t = fresh(['a'], { lives: 1 });
    tick(t, INTRO_MS);
    tick(t, t.fuseEnd);
    tick(t, t.deadline!);
    expect(F.result(t)!.summary).toBe('0 answers before the last pop');
  });

  it('everyone gone at once is a draw', () => {
    const s = fresh(['a', 'b']);
    s.lives = { a: 0, b: 0 };
    s.phase = 'over';
    expect(F.result(s)).toEqual({ winners: [], draw: true, summary: 'Everyone popped' });
  });

  it('a holder who leaves passes the fuse; leaving can end the game', () => {
    const s = fresh(['a', 'b', 'c']);
    tick(s, INTRO_MS);
    F.playerLeft!(s, 'a');
    expect(s.holder).toBe('b');
    F.playerLeft!(s, 'c');
    expect(s.phase).toBe('over');
    expect(F.result(s)!.winners).toEqual(['b']);
    F.playerLeft!(s, 'b');
    expect(s.players).toEqual([]);
  });

  it('leaving during a pop lets the pop finish; the last leaver ends it', () => {
    const s = fresh(['a', 'b', 'c']);
    tick(s, INTRO_MS);
    tick(s, s.fuseEnd);
    F.playerLeft!(s, 'a'); // the popped player leaves mid-pop
    expect(s.phase).toBe('pop');
    tick(s, s.deadline!);
    expect(s.holder).toBe('b');
    const t = fresh(['a']);
    F.playerLeft!(t, 'a');
    expect(t.phase).toBe('over');
  });

  it('validates actions', () => {
    const s = fresh();
    expect(err(s, 'zed', { type: 'answer', text: 'apple' })).toBe('You are not playing');
    expect(err(s, 'a', { type: 'answer', text: 'apple' })).toBe('Not now');
    expect(err(s, 'a', { type: 'dance' })).toBe('Unknown action');
    expect(err(s, 'a', { type: 'ready' })).toBe('Not now');
    expect(err(s, 'a', { type: 'withdraw', text: 'x' })).toBe('Not now');
    expect(err(s, 'a', { type: 'vote', owner: 'b', text: 'x', yes: true })).toBe('Not now');
    expect(err(s, 'a', null)).toBe('Unknown action');
  });

  it('categories don’t repeat, even across a rematch, until they run out', () => {
    const s = fresh();
    const next = F.setup({ players: ['a'], options: {}, random: rnd, previous: s });
    expect(next.usedCats.slice(0, -1)).toEqual(s.usedCats);
    expect(s.usedCats).not.toContain(next.cat);
    const full = { ...s, usedCats: FUSE_CATEGORIES.map((c) => c.id) };
    const again = F.setup({ players: ['a'], options: {}, random: rnd, previous: full });
    expect(again.usedCats).toHaveLength(2);
  });
});

describe('deep dive', () => {
  const dive = (players = ['a', 'b', 'c'], opts: Record<string, string | number> = {}) => {
    const s = fresh(players, { mode: 'dive', ...opts });
    tick(s, INTRO_MS);
    return s;
  };

  it('sets up rounds and time', () => {
    const s = dive(['a'], { rounds: 3, time: 45 });
    expect([s.round, s.rounds, s.diveMs]).toEqual([1, 3, 45_000]);
    expect(s.deadline).toBe(INTRO_MS + 45_000);
    const d = F.setup({ players: ['a'], options: { mode: 'dive', rounds: 99, time: 1 }, random: rnd });
    expect([d.rounds, d.diveMs]).toEqual([5, 60_000]);
  });

  it('finds are private while diving; repeats and unlisted answers are handled', () => {
    const s = dive();
    expect(act(s, 'a', { type: 'answer', text: 'apple' }).events?.[0]).toEqual({ to: 'a', data: { t: 'hit', p: 'a', text: 'apple', tier: 1, gem: false } });
    act(s, 'b', { type: 'answer', text: 'apple' });
    expect(act(s, 'a', { type: 'answer', text: 'apples' }).events?.[0].data).toEqual({ t: 'dup', text: 'apple' });
    expect(act(s, 'a', { type: 'answer', text: 'kiwi' }).events?.[0].data).toEqual({ t: 'unlisted', text: 'kiwi' });
    expect(act(s, 'a', { type: 'answer', text: 'Kiwis' }).events?.[0].data).toEqual({ t: 'dup', text: 'Kiwis' });
    const v = F.view(s, 'b');
    expect(v.found).toEqual({ b: [expect.objectContaining({ text: 'apple' })] });
    expect(v.counts).toEqual({ a: 2, b: 1, c: 0 });
    act(s, 'a', { type: 'withdraw', text: 'kiwi' });
    expect(s.unlisted.a).toEqual([]);
  });

  it('caps unlisted answers', () => {
    const s = dive();
    for (let k = 0; k < 20; k++) act(s, 'a', { type: 'answer', text: `zzq${k}x` });
    expect(err(s, 'a', { type: 'answer', text: 'zzqend' })).toBe('That’s enough unlisted answers');
  });

  it('scores tiers, the gem and unique finds; votes accept unlisted answers', () => {
    const s = dive();
    act(s, 'a', { type: 'answer', text: 'apple' }); // shared with b: 1
    act(s, 'a', { type: 'answer', text: 'mangosteen' }); // gem, unique: 3 + 10 + 1
    act(s, 'a', { type: 'answer', text: 'kiwi' }); // accepted: 2 + 1
    act(s, 'b', { type: 'answer', text: 'apple' }); // 1
    act(s, 'b', { type: 'answer', text: 'pinecone' }); // rejected
    tick(s, s.deadline!);
    expect(s.phase).toBe('review');
    expect(s.deadline).toBe(clock.now() + REVIEW_MS);
    expect(err(s, 'a', { type: 'vote', owner: 'a', text: 'kiwi', yes: true })).toBe('You can’t vote on your own answer');
    expect(err(s, 'b', { type: 'vote', owner: 'a', text: 'nope', yes: true })).toBe('No such answer');
    act(s, 'b', { type: 'vote', owner: 'a', text: 'kiwi', yes: true });
    act(s, 'c', { type: 'vote', owner: 'a', text: 'kiwi', yes: true });
    act(s, 'c', { type: 'vote', owner: 'b', text: 'pinecone', yes: true });
    act(s, 'c', { type: 'vote', owner: 'b', text: 'pinecone', yes: false });
    tick(s, s.deadline!);
    expect(s.phase).toBe('results');
    expect(s.roundPoints).toEqual({ a: 1 + 3 + GEM_POINTS + 1 + 2 + 1, b: 1, c: 0 });
    const v = F.view(s, 'c');
    expect(v.reveal?.gem).toBe('mangosteen');
    expect(v.reveal?.missed).toEqual(['rambutan', 'durian']);
    expect(v.found.a).toHaveLength(3);
  });

  it('everyone done moves on early; solo skips the vote', () => {
    const s = dive(['a', 'b']);
    act(s, 'a', { type: 'answer', text: 'kiwi' });
    act(s, 'a', { type: 'ready' });
    act(s, 'a', { type: 'ready' });
    expect(s.phase).toBe('play');
    act(s, 'b', { type: 'ready' });
    expect(s.phase).toBe('review');
    act(s, 'a', { type: 'ready' });
    act(s, 'b', { type: 'ready' });
    expect(s.phase).toBe('results');
    const solo = dive(['a']);
    act(solo, 'a', { type: 'answer', text: 'kiwi' });
    act(solo, 'a', { type: 'ready' });
    expect(solo.phase).toBe('results');
    expect(solo.roundPoints.a).toBe(0); // nobody to vote it in
  });

  it('runs the rounds and ranks the totals', () => {
    const s = dive(['a', 'b'], { rounds: 3 });
    act(s, 'a', { type: 'answer', text: 'apple' });
    tick(s, s.deadline!); // results
    tick(s, s.deadline! - 1);
    tick(s, s.deadline!); // round 2 intro
    expect(s.round).toBe(2);
    expect(s.phase).toBe('intro');
    for (const _ of [2, 3]) {
      s.cat = 'test';
      tick(s, s.deadline!); // play
      tick(s, s.deadline!); // results
      if (s.round < 3) tick(s, s.deadline!);
    }
    expect(s.round).toBe(3);
    tick(s, s.deadline!);
    expect(s.phase).toBe('over');
    expect(F.result(s)).toEqual({ winners: ['a'], summary: '2 points · 2 · 0' });
    expect(F.view(s, 'a').reveal).not.toBeNull();
  });

  it('a tie is a draw; solo shows the points', () => {
    const s = dive(['a', 'b']);
    s.phase = 'over';
    expect(F.result(s)).toEqual({ winners: [], draw: true, summary: 'Level on 0' });
    const solo = dive(['a']);
    solo.scores.a = 1;
    solo.phase = 'over';
    expect(F.result(solo)).toEqual({ winners: ['a'], summary: '1 point' });
  });

  it('leavers: votes drop, and the round moves on if everyone left is ready', () => {
    const s = dive(['a', 'b', 'c']);
    act(s, 'a', { type: 'answer', text: 'kiwi' });
    act(s, 'a', { type: 'ready' });
    act(s, 'b', { type: 'ready' });
    F.playerLeft!(s, 'c');
    expect(s.phase).toBe('review');
    act(s, 'b', { type: 'vote', owner: 'a', text: 'kiwi', yes: true });
    act(s, 'a', { type: 'ready' });
    F.playerLeft!(s, 'b');
    expect(s.phase).toBe('results');
    expect(s.unlisted.a[0].yes).toEqual([]);
    F.playerLeft!(s, 'zed');
    const t = dive(['a', 'b']);
    F.playerLeft!(t, 'b');
    expect(t.phase).toBe('play');
    const o = dive(['a', 'b']);
    o.phase = 'over';
    F.playerLeft!(o, 'b');
    expect(o.phase).toBe('over');
  });

  it('withdraw and ready only while diving or voting', () => {
    const s = dive();
    tick(s, s.deadline!);
    expect(s.phase).toBe('results');
    expect(err(s, 'a', { type: 'ready' })).toBe('Not now');
    expect(err(s, 'a', { type: 'withdraw', text: 'x' })).toBe('Not now');
  });

  it('points per tier', () => {
    expect([tierPoints(1, false), tierPoints(3, true)]).toEqual([1, 13]);
    expect(POP_MS).toBeGreaterThan(0);
    expect(RESULTS_MS).toBeGreaterThan(0);
  });
});
