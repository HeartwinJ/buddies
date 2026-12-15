import { describe, it, expect } from 'vitest';
import { mindmeld as G, clock, singular, wordKey, activePlayers, REVEAL_MS, WORD_MAX, type MeldState } from './mindmeld.ts';
import { isError, type ActionReturn } from './types.ts';

let seed = 3;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;

let T = 1_000_000;
clock.now = () => T;

const P = ['ann', 'ben', 'cat', 'dan', 'eve', 'fay'];
const HOST = { hostId: 'ann' };
const mk = (o: Record<string, string | number> = {}, players = P.slice(0, 3)) =>
  G.setup({ players, options: { mode: 'all', lives: 5, secs: 30, ...o }, random: rnd });
const act = (s: MeldState, p: string, a: unknown, ctx: { hostId: string } | undefined = HOST) => G.action(s, p, a as never, rnd, ctx);
const errOf = (r: ActionReturn<MeldState>) => (isError(r) ? r.error : null);
const good = (r: ActionReturn<MeldState>) => expect(errOf(r)).toBeNull();
const bad = (r: ActionReturn<MeldState>, msg?: string | RegExp) => {
  expect(isError(r)).toBe(true);
  if (msg) expect(errOf(r)).toMatch(msg);
};
const fire = (s: MeldState) => {
  const at = G.nextTick!(s);
  if (at == null) throw new Error('no timer');
  T = Math.max(T, at);
  const r = G.tick!(s, T, rnd);
  if (isError(r)) throw new Error(r.error);
};
const say = (s: MeldState, words: Record<string, string>) => {
  for (const [p, w] of Object.entries(words)) good(act(s, p, { type: 'word', text: w }));
};

describe('word keys', () => {
  it('singularises simple plurals', () => {
    expect(singular('cats')).toBe('cat');
    expect(singular('berries')).toBe('berry');
    expect(singular('boxes')).toBe('box');
    expect(singular('glass')).toBe('glass');
    expect(singular('bus')).toBe('bus');
    expect(singular('is')).toBe('is');
  });
  it('ignores case, accents, spacing and punctuation', () => {
    expect(wordKey('  Ice   Creams ')).toBe(wordKey('icecream'));
    expect(wordKey('Café')).toBe(wordKey('cafe'));
    expect(wordKey('rock-and-roll!')).toBe('rockandroll');
    expect(wordKey('???')).toBe('');
  });
});

describe('setup', () => {
  it('puts everyone in one chain by default', () => {
    const s = mk();
    expect(s.mode).toBe('all');
    expect(s.chains).toHaveLength(1);
    expect(s.chains[0].members).toEqual(['ann', 'ben', 'cat']);
    expect(s.round).toBe(1);
    expect(s.phase).toBe('think');
    expect(s.lives).toBe(5);
    expect(s.deadline).toBe(T + 30_000);
  });
  it('reads options and falls back on bad ones', () => {
    expect(mk({ lives: 8, secs: 60 }).lives).toBe(8);
    expect(mk({ lives: 0 }).lives).toBeNull();
    expect(mk({ lives: 7 as number }).lives).toBe(5);
    expect(mk({ secs: 99 }).roundMs).toBe(30_000);
  });
  it('splits into pairs (odd one makes a trio) with 4+ players', () => {
    const s = mk({ mode: 'pairs' }, P.slice(0, 5));
    expect(s.mode).toBe('pairs');
    expect(s.chains.map((c) => c.members.length)).toEqual([2, 3]);
    expect(s.chains.flatMap((c) => c.members).sort()).toEqual(P.slice(0, 5).sort());
  });
  it('falls back to one chain with fewer than 4 players', () => {
    expect(mk({ mode: 'pairs' }).mode).toBe('all');
  });
});

describe('playing', () => {
  it('wins when everyone types the same word (ignoring case/plural)', () => {
    const s = mk();
    say(s, { ann: 'Cats', ben: 'cat' });
    expect(s.phase).toBe('think');
    say(s, { cat: ' CAT ' });
    expect(s.phase).toBe('over');
    expect(s.endReason).toBe('synced');
    expect(s.chains[0].syncedAt).toBe(1);
    expect(G.result(s)).toEqual({ winners: ['ann', 'ben', 'cat'], summary: 'Mind meld in 1 round!' });
    bad(act(s, 'ann', { type: 'word', text: 'x' }), /over/);
    expect(G.nextTick!(s)).toBeNull();
    bad(G.tick!(s, T, rnd), /timer/);
  });

  it('a miss costs a life, reveals words, then converges', () => {
    const s = mk();
    say(s, { ann: 'beach', ben: 'snow', cat: 'cake' });
    expect(s.phase).toBe('reveal');
    expect(s.lives).toBe(4);
    expect(s.chains[0].trail[0]).toEqual({ round: 1, words: { ann: 'beach', ben: 'snow', cat: 'cake' }, synced: false, short: false });
    bad(act(s, 'ann', { type: 'word', text: 'x' }), /next round/);
    fire(s);
    expect(s.round).toBe(2);
    expect(s.phase).toBe('think');
    bad(act(s, 'ann', { type: 'word', text: 'Beaches' }), /already/);
    say(s, { ann: 'winter', ben: 'winter', cat: 'party' });
    expect(s.lives).toBe(3);
    fire(s);
    say(s, { ann: 'holiday', ben: 'holidays', cat: 'Holiday' });
    expect(s.phase).toBe('over');
    expect(G.result(s)!.summary).toBe('Mind meld in 3 rounds!');
  });

  it('validates words', () => {
    const s = mk();
    bad(act(s, 'ann', { type: 'word', text: '   ' }), /Type a word/);
    bad(act(s, 'ann', { type: 'word', text: '!!' }), /Type a word/);
    bad(act(s, 'ann', { type: 'word', text: 'x'.repeat(WORD_MAX + 1) }), /short/);
    bad(act(s, 'zed', { type: 'word', text: 'hi' }), /not typing/);
    bad(act(s, 'ann', { type: 'nope' }), /Unknown/);
    bad(act(s, 'ann', null), /Unknown/);
    // Changing your word before the reveal is fine.
    good(act(s, 'ann', { type: 'word', text: 'one' }));
    good(act(s, 'ann', { type: 'word', text: 'two' }));
    expect(s.subs.ann).toBe('two');
  });

  it('timeout resolves with missing words as misses', () => {
    const s = mk();
    say(s, { ann: 'moon', ben: 'moon' });
    fire(s);
    expect(s.phase).toBe('reveal');
    expect(s.chains[0].trail[0].words.cat).toBeNull();
    expect(s.lives).toBe(4);
    bad(G.tick!(s, T + 1, rnd), /Not yet/);
  });

  it('loses when lives run out', () => {
    const s = mk();
    for (let i = 0; i < 5; i++) {
      say(s, { ann: `a${i}x`, ben: `b${i}x`, cat: `c${i}x` });
      if (i < 4) fire(s);
    }
    expect(s.phase).toBe('over');
    expect(s.endReason).toBe('lives');
    expect(G.result(s)).toEqual({ winners: [], summary: 'Out of lives after 5 rounds — no meld this time' });
  });

  it('unlimited lives never run out', () => {
    const s = mk({ lives: 0 });
    for (let i = 0; i < 12; i++) {
      say(s, { ann: `a${i}x`, ben: `b${i}x`, cat: `c${i}x` });
      fire(s);
    }
    expect(s.phase).toBe('think');
    expect(s.lives).toBeNull();
  });

  it('ready / skip / give up', () => {
    const s = mk();
    bad(act(s, 'ann', { type: 'ready' }), /Nothing/);
    bad(act(s, 'ann', { type: 'skip' }), /Can’t skip/);
    bad(act(s, 'ben', { type: 'skip' }), /host/);
    say(s, { ann: 'a', ben: 'b', cat: 'c' });
    bad(act(s, 'zed', { type: 'ready' }), /not in/);
    good(act(s, 'ann', { type: 'ready' }));
    good(act(s, 'ann', { type: 'ready' }));
    expect(s.ready).toEqual([]);
    good(act(s, 'ann', { type: 'ready', ready: true }));
    good(act(s, 'ben', { type: 'ready', ready: true }));
    expect(s.phase).toBe('reveal');
    good(act(s, 'cat', { type: 'ready', ready: true }));
    expect(s.phase).toBe('think');
    say(s, { ann: 'd', ben: 'e', cat: 'f' });
    good(act(s, 'ann', { type: 'skip' }));
    expect(s.round).toBe(3);
    bad(act(s, 'ben', { type: 'giveup' }), /host/);
    good(act(s, 'ann', { type: 'giveup' }));
    expect(s.endReason).toBe('gaveup');
    expect(G.result(s)!.summary).toMatch(/^Gave up after 3 rounds/);
    expect(G.result(mk())).toBeNull();
  });
});

describe('hidden info', () => {
  it('only shows who typed, and your own word', () => {
    const s = mk();
    say(s, { ann: 'secretword' });
    const vb = G.view(s, 'ben');
    expect(JSON.stringify(vb)).not.toContain('secretword');
    expect(vb.submitted).toEqual(['ann']);
    expect(vb.myWord).toBeNull();
    expect(vb.role).toBe('player');
    expect(G.view(s, 'ann').myWord).toBe('secretword');
    const spec = G.view(s, null);
    expect(spec.role).toBe('spectator');
    expect(JSON.stringify(spec)).not.toContain('secretword');
    say(s, { ben: 'x', cat: 'y' });
    expect(G.view(s, 'ben').chains[0].trail[0].words.ann).toBe('secretword');
    expect(G.view(s, 'ben').phaseMs).toBe(REVEAL_MS);
  });
});

describe('pairs mode', () => {
  const pairs = () => {
    const s = mk({ mode: 'pairs' }, P.slice(0, 4));
    const [a, b] = s.chains;
    return { s, a, b };
  };

  it('each pair melds on its own; melded pairs sit out; one life per round', () => {
    const { s, a, b } = pairs();
    const [a1, a2] = a.members;
    const [b1, b2] = b.members;
    say(s, { [a1]: 'tree', [a2]: 'Trees', [b1]: 'cup', [b2]: 'saucer' });
    expect(a.syncedAt).toBe(1);
    expect(s.lives).toBe(4);
    expect(G.view(s, a1).role).toBe('synced');
    fire(s);
    expect(activePlayers(s).sort()).toEqual([b1, b2].sort());
    bad(act(s, a1, { type: 'word', text: 'x' }), /not typing/);
    say(s, { [b1]: 'tea', [b2]: 'tea' });
    expect(s.phase).toBe('over');
    expect(G.result(s)).toEqual({ winners: [...s.players], summary: 'All 2 pairs melded — done in 2 rounds' });
  });

  it('partial win when lives run out', () => {
    const { s, a, b } = pairs();
    s.lives = 1;
    say(s, { [a.members[0]]: 'x', [a.members[1]]: 'x', [b.members[0]]: 'p', [b.members[1]]: 'q' });
    expect(s.endReason).toBe('lives');
    const r = G.result(s)!;
    expect(r.winners.sort()).toEqual([...a.members].sort());
    expect(r.summary).toBe('Out of lives — 1 of 2 pairs melded');
  });

  it('a lone player after a leave joins another pair', () => {
    const { s, a, b } = pairs();
    const lone = a.members[1];
    good(G.playerLeft!(s, a.members[0]) as ActionReturn<MeldState>);
    expect(b.members).toContain(lone);
    expect(s.chains.find((c) => c.id === a.id)).toBeUndefined();
    expect(s.phase).toBe('think');
  });

  it('newcomers form a new pair at the next round', () => {
    const { s } = pairs();
    G.playerJoined!(s, 'eve');
    G.playerJoined!(s, 'fay');
    G.playerJoined!(s, 'fay');
    expect(G.view(s, 'eve').role).toBe('waiting');
    for (const p of activePlayers(s)) good(act(s, p, { type: 'word', text: `w${p}` }));
    fire(s);
    expect(s.chains).toHaveLength(3);
    expect(s.chains[2].members).toEqual(['eve', 'fay']);
    expect(s.chains[2].trail).toEqual([]);
  });

  it('a single newcomer joins the smallest open chain', () => {
    const { s, b } = pairs();
    G.playerJoined!(s, 'eve');
    for (const p of activePlayers(s)) good(act(s, p, { type: 'word', text: `w${p}` }));
    fire(s);
    expect(s.chains.some((c) => c.members.includes('eve'))).toBe(true);
    expect(s.chains.map((c) => c.members.length).sort()).toEqual([2, 3]);
    void b;
  });

  it('when the last open pair is broken with no one to pair with, the game ends', () => {
    const { s, a, b } = pairs();
    say(s, { [a.members[0]]: 'x', [a.members[1]]: 'x' });
    T += 30_000;
    fire(s);
    fire(s);
    good(G.playerLeft!(s, b.members[0]) as ActionReturn<MeldState>);
    expect(s.phase).toBe('over');
    expect(s.endReason).toBe('left');
    expect(G.result(s)!.winners.sort()).toEqual([...a.members].sort());
  });
});

describe('joining and leaving (everyone mode)', () => {
  it('late joiners play from the next round', () => {
    const s = mk();
    good(G.playerJoined!(s, 'dan') as ActionReturn<MeldState>);
    expect(G.view(s, 'dan').role).toBe('waiting');
    bad(act(s, 'dan', { type: 'word', text: 'x' }), /next round/);
    say(s, { ann: 'a', ben: 'b', cat: 'c' });
    expect(s.phase).toBe('reveal');
    fire(s);
    expect(s.chains[0].members).toContain('dan');
    expect(G.view(s, 'dan').role).toBe('player');
    // Ignored once over / for known players.
    good(G.playerJoined!(s, 'dan') as ActionReturn<MeldState>);
    expect(s.waiting).toEqual([]);
  });

  it('a leaver no longer blocks the round', () => {
    const s = mk();
    say(s, { ann: 'x', ben: 'x' });
    good(G.playerLeft!(s, 'cat') as ActionReturn<MeldState>);
    expect(s.phase).toBe('over');
    expect(s.endReason).toBe('synced');
  });

  it('a leaver during the reveal: the rest being ready starts the round', () => {
    const s = mk();
    say(s, { ann: 'a', ben: 'b', cat: 'c' });
    good(act(s, 'ann', { type: 'ready', ready: true }));
    good(act(s, 'ben', { type: 'ready', ready: true }));
    good(G.playerLeft!(s, 'cat') as ActionReturn<MeldState>);
    expect(s.phase).toBe('think');
    expect(s.round).toBe(2);
  });

  it('ends when fewer than two remain', () => {
    const s = mk({}, ['ann', 'ben']);
    good(G.playerLeft!(s, 'zed') as ActionReturn<MeldState>);
    expect(s.phase).toBe('think');
    good(G.playerLeft!(s, 'ben') as ActionReturn<MeldState>);
    expect(s.phase).toBe('over');
    expect(G.result(s)!.summary).toMatch(/Not enough players/);
    good(G.playerLeft!(s, 'ann') as ActionReturn<MeldState>);
  });

  it('a short chain waits for a newcomer and the miss costs no life', () => {
    const s = mk({}, ['ann', 'ben']);
    G.playerJoined!(s, 'dan');
    good(G.playerLeft!(s, 'ben') as ActionReturn<MeldState>);
    expect(s.phase).toBe('think');
    say(s, { ann: 'solo' });
    expect(s.phase).toBe('reveal');
    expect(s.lives).toBe(5);
    expect(s.chains[0].trail[0].short).toBe(true);
    fire(s);
    expect(s.chains[0].members).toEqual(['ann', 'dan']);
  });
});

describe('leaving in pairs mode', () => {
  it('a lone player joins the biggest of several open pairs', () => {
    const s = mk({ mode: 'pairs' }, P.slice(0, 6));
    expect(s.chains).toHaveLength(3);
    const [a, b, c] = s.chains;
    b.members.push('zed');
    s.players.push('zed');
    const lone = a.members[1];
    good(G.playerLeft!(s, a.members[0]) as ActionReturn<MeldState>);
    expect(b.members).toContain(lone);
    expect(c.members).not.toContain(lone);
  });

  const meltedFirst = () => {
    const s = mk({ mode: 'pairs' }, P.slice(0, 4));
    const [a, b] = s.chains;
    say(s, { [a.members[0]]: 'x', [a.members[1]]: 'x', [b.members[0]]: 'p', [b.members[1]]: 'q' });
    fire(s);
    expect(s.round).toBe(2);
    return { s, a, b };
  };

  it('when the last open pair leaves, two newcomers start a fresh pair at once', () => {
    const { s, b } = meltedFirst();
    G.playerJoined!(s, 'eve');
    G.playerJoined!(s, 'fay');
    const [b1, b2] = b.members;
    good(G.playerLeft!(s, b2) as ActionReturn<MeldState>);
    expect(s.phase).toBe('think');
    expect(b.members).toEqual([b1]);
    good(G.playerLeft!(s, b1) as ActionReturn<MeldState>);
    expect(s.phase).toBe('think');
    expect(s.round).toBe(3);
    expect(s.chains.at(-1)!.members).toEqual(['eve', 'fay']);
  });

  it('when the last open pair leaves and one newcomer waits, the game ends', () => {
    const { s, b } = meltedFirst();
    G.playerJoined!(s, 'eve');
    const [b1, b2] = b.members;
    good(G.playerLeft!(s, b2) as ActionReturn<MeldState>);
    good(G.playerLeft!(s, b1) as ActionReturn<MeldState>);
    expect(s.phase).toBe('over');
    expect(s.endReason).toBe('left');
  });
});
