import { describe, it, expect, beforeEach } from 'vitest';
import {
  fakeout as G,
  clock,
  cleanText,
  editDistance,
  normalize,
  revealMs,
  sameText,
  tooClose,
  FAKE_MAX,
  type FakeState,
} from './fakeout.ts';
import { PROMPTS } from './fakeout-prompts.ts';
import { isError, type ActionReturn } from './types.ts';

let seed = 11;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;

let T = 1_000_000;
clock.now = () => T;

const P = ['ann', 'ben', 'cat', 'dan'];
const HOST = { hostId: 'ann' };
const mk = (o: Record<string, string | number> = {}, players = P.slice(0, 3), previous?: unknown) =>
  G.setup({ players, options: { rounds: 5, writeSecs: 45, pickSecs: 20, ...o }, random: rnd, previous });
const act = (s: FakeState, p: string, a: unknown, ctx: { hostId: string } | undefined = HOST) => G.action(s, p, a as any, rnd, ctx);
const errOf = (r: ActionReturn<FakeState>) => (isError(r) ? r.error : null);
const good = (r: ActionReturn<FakeState>) => expect(errOf(r)).toBeNull();
const bad = (r: ActionReturn<FakeState>, msg?: string) => {
  expect(isError(r)).toBe(true);
  if (msg) expect(errOf(r)).toBe(msg);
};
const fire = (s: FakeState) => {
  const at = G.nextTick!(s);
  if (at == null) throw new Error('no timer');
  T = Math.max(T, at);
  const r = G.tick!(s, T, rnd);
  if (isError(r)) throw new Error(r.error);
};
/** Force a known prompt: index of "A group of flamingos is called a ___." */
const FLAMINGO = PROMPTS.findIndex((p) => p.a === 'flamboyance');
const setPrompt = (s: FakeState, i = FLAMINGO) => (s.r.prompt = i);
const truthId = (s: FakeState) => s.r.choices.find((c) => c.truth)!.id;
const choiceOf = (s: FakeState, author: string) => s.r.choices.find((c) => c.authors.includes(author))!.id;
const writeAll = (s: FakeState, texts: Record<string, string>) => {
  for (const [p, t] of Object.entries(texts)) good(act(s, p, { type: 'fake', text: t }));
};

beforeEach(() => {
  T = 1_000_000;
});

describe('prompt bank', () => {
  it('has 120+ prompts, each with exactly one blank and an answer', () => {
    expect(PROMPTS.length).toBeGreaterThanOrEqual(120);
    for (const p of PROMPTS) {
      expect(p.q.split('___').length, p.q).toBe(2);
      expect(p.a.trim(), p.q).not.toBe('');
    }
  });
  it('has no duplicate prompts', () => {
    expect(new Set(PROMPTS.map((p) => p.q)).size).toBe(PROMPTS.length);
  });
  it('every answer counts as too close to itself', () => {
    for (const p of PROMPTS) {
      expect(tooClose(p.a, [p.a]), p.a).toBe(true);
      for (const alt of p.alts ?? []) expect(tooClose(alt, [p.a, ...(p.alts ?? [])]), alt).toBe(true);
    }
  });
});

describe('helpers', () => {
  it('normalize strips accents, case and punctuation', () => {
    expect(normalize('  Crème  Brûlée! ')).toBe('creme brulee');
    expect(normalize('Salt & Pepper')).toBe('salt and pepper');
  });
  it('editDistance', () => {
    expect(editDistance('kitten', 'sitting')).toBe(3);
    expect(editDistance('', 'abc')).toBe(3);
  });
  it('sameText ignores articles, case and plurals', () => {
    expect(sameText('A Pebble', 'pebbles')).toBe(true);
    expect(sameText('pebble', 'rock')).toBe(false);
    expect(sameText('glass', 'glas')).toBe(false);
    expect(sameText('boxes', 'box')).toBe(true);
  });
  it('tooClose catches equal, typos, articles and containment', () => {
    const ans = ['flamboyance'];
    expect(tooClose('Flamboyance', ans)).toBe(true);
    expect(tooClose('the flamboyance', ans)).toBe(true);
    expect(tooClose('flamboyanse', ans)).toBe(true);
    expect(tooClose('flambyance', ans)).toBe(true);
    expect(tooClose('a pink flamboyance', ans)).toBe(true);
    expect(tooClose('flutter', ans)).toBe(false);
    expect(tooClose('!!!', ans)).toBe(false);
  });
  it('tooClose leaves short words and numbers to exact matches', () => {
    expect(tooClose('116', ['116'])).toBe(true);
    expect(tooClose('115', ['116'])).toBe(false);
    expect(tooClose('30th', ['40th'])).toBe(false);
    expect(tooClose('Mare', ['Mars'])).toBe(false);
    expect(tooClose('seven', ['eleven'])).toBe(false);
    expect(tooClose('x', ['', 'y'])).toBe(false);
  });
  it('cleanText collapses whitespace', () => expect(cleanText('  a \n b ')).toBe('a b'));
  it('revealMs grows with the number of answers', () => expect(revealMs(5)).toBeGreaterThan(revealMs(2)));
});

describe('setup and options', () => {
  it('starts in the write phase with a deadline', () => {
    const s = mk();
    expect(s.phase).toBe('write');
    expect(s.round).toBe(1);
    expect(s.deadline).toBe(T + 45_000);
    expect(s.r.order).toEqual(['ann', 'ben', 'cat']);
    expect(s.scores).toEqual({ ann: 0, ben: 0, cat: 0 });
  });
  it('falls back to defaults for bad options', () => {
    const s = mk({ rounds: 99, writeSecs: 'x', pickSecs: 1 });
    expect(s.rounds).toBe(7);
    expect(s.writeMs).toBe(60_000);
    expect(s.pickMs).toBe(30_000);
  });
  it('carries used prompts over on a rematch and avoids them', () => {
    const used = PROMPTS.map((_, i) => i).filter((i) => i !== 5);
    const s = mk({}, P.slice(0, 3), { used: [...used, -1, 9999, 'x'] });
    expect(s.r.prompt).toBe(5);
  });
  it('recycles prompts once all are used', () => {
    const s = mk({}, P.slice(0, 3), { used: PROMPTS.map((_, i) => i) });
    expect(s.used).toEqual([s.r.prompt]);
  });
});

describe('writing', () => {
  it('accepts fakes, validates them, and moves to picking when all are in', () => {
    const s = mk();
    setPrompt(s);
    bad(act(s, 'ann', { type: 'fake', text: '   ' }), 'Write a fake answer');
    bad(act(s, 'ann', { type: 'fake', text: 'x'.repeat(FAKE_MAX + 1) }), `Keep it short (${FAKE_MAX} characters max)`);
    bad(act(s, 'ann', { type: 'fake', text: '?!' }), 'Use some letters or numbers');
    bad(act(s, 'ann', { type: 'fake', text: 'Flamboyance' }), 'That’s too close to the truth — try another');
    bad(act(s, 'zed', { type: 'fake', text: 'flock' }), 'You’re not in this round');
    bad(act(s, 'ann', { type: 'pick', choice: 'c0' }), 'Not picking yet');
    bad(act(s, 'ann', { type: 'ready' }), 'Nothing to get ready for');
    bad(act(s, 'ann', { type: 'nope' }), 'Unknown action');
    bad(act(s, 'ann', null), 'Unknown action');
    good(act(s, 'ann', { type: 'fake', text: 'flutter' }));
    good(act(s, 'ann', { type: 'fake', text: 'blush' })); // can change it
    expect(s.r.fakes.ann).toBe('blush');
    good(act(s, 'ben', { type: 'fake', text: 'pinkness' }));
    expect(s.phase).toBe('write');
    good(act(s, 'cat', { type: 'fake', text: 'stand' }));
    expect(s.phase).toBe('pick');
    expect(s.r.choices).toHaveLength(4);
    expect(s.r.choices.filter((c) => c.truth)).toHaveLength(1);
    expect(s.r.choices.map((c) => c.id)).toEqual(['c0', 'c1', 'c2', 'c3']);
    expect(s.deadline).toBe(T + 20_000);
    bad(act(s, 'ann', { type: 'fake', text: 'more' }), 'Writing time is over');
  });

  it('merges identical fakes into one choice with several authors', () => {
    const s = mk();
    setPrompt(s);
    writeAll(s, { ann: 'A blush', ben: 'blushes', cat: 'stand' });
    expect(s.r.choices).toHaveLength(3);
    expect(s.r.choices.find((c) => c.text === 'A blush')!.authors).toEqual(['ann', 'ben']);
  });

  it('the write timer moves on with whatever was written', () => {
    const s = mk();
    setPrompt(s);
    good(act(s, 'ann', { type: 'fake', text: 'blush' }));
    fire(s);
    expect(s.phase).toBe('pick');
    expect(s.r.choices).toHaveLength(2);
  });

  it('with no fakes at all it skips straight to the reveal', () => {
    const s = mk();
    fire(s);
    expect(s.phase).toBe('reveal');
    expect(s.r.choices).toHaveLength(1);
    expect(s.r.points).toEqual({ ann: 0, ben: 0, cat: 0 });
  });
});

describe('picking and scoring', () => {
  it('scores +2 for the truth and +1 per player fooled', () => {
    const s = mk({}, P);
    setPrompt(s);
    writeAll(s, { ann: 'blush', ben: 'pinkness', cat: 'stand', dan: 'flock' });
    bad(act(s, 'ann', { type: 'pick', choice: choiceOf(s, 'ann') }), 'You can’t pick your own answer');
    bad(act(s, 'ann', { type: 'pick', choice: 'nope' }), 'Pick one of the answers');
    bad(act(s, 'zed', { type: 'pick', choice: truthId(s) }), 'You’re not in this round');
    good(act(s, 'ann', { type: 'pick', choice: truthId(s) }));
    good(act(s, 'ben', { type: 'pick', choice: choiceOf(s, 'ann') }));
    good(act(s, 'cat', { type: 'pick', choice: choiceOf(s, 'ann') }));
    expect(s.phase).toBe('pick');
    good(act(s, 'dan', { type: 'pick', choice: choiceOf(s, 'ben') }));
    expect(s.phase).toBe('reveal');
    expect(s.r.points).toEqual({ ann: 4, ben: 1, cat: 0, dan: 0 });
    expect(s.scores).toEqual({ ann: 4, ben: 1, cat: 0, dan: 0 });
    // Least-picked fakes first, the truth last.
    expect(s.r.revealOrder.at(-1)).toBe(truthId(s));
    expect(s.r.revealOrder[0]).toBe(choiceOf(s, 'cat'));
    expect(s.history[0]).toMatchObject({ round: 1, answer: 'flamboyance', found: ['ann'] });
    expect(s.deadline).toBe(T + revealMs(5));
  });

  it('shared fakes score for every author', () => {
    const s = mk({}, P);
    setPrompt(s);
    writeAll(s, { ann: 'blush', ben: 'blush', cat: 'stand', dan: 'flock' });
    good(act(s, 'cat', { type: 'pick', choice: choiceOf(s, 'ann') }));
    good(act(s, 'dan', { type: 'pick', choice: choiceOf(s, 'ann') }));
    good(act(s, 'ann', { type: 'pick', choice: truthId(s) }));
    good(act(s, 'ben', { type: 'pick', choice: choiceOf(s, 'cat') }));
    expect(s.r.points).toEqual({ ann: 4, ben: 2, cat: 1, dan: 0 });
  });

  it('picks can change; the pick timer ends the phase', () => {
    const s = mk();
    setPrompt(s);
    writeAll(s, { ann: 'blush', ben: 'pinkness', cat: 'stand' });
    good(act(s, 'ann', { type: 'pick', choice: choiceOf(s, 'ben') }));
    good(act(s, 'ann', { type: 'pick', choice: truthId(s) }));
    fire(s);
    expect(s.phase).toBe('reveal');
    expect(s.r.points).toEqual({ ann: 2, ben: 0, cat: 0 });
  });
});

describe('reveal, rounds and the end', () => {
  it('ready from everyone starts the next round; the game ends after the last round', () => {
    const s = mk({ rounds: 5 });
    for (let round = 1; round <= 5; round++) {
      expect(s.round).toBe(round);
      fire(s); // write → reveal (no fakes)
      expect(s.phase).toBe('reveal');
      if (round === 5) break;
      bad(act(s, 'zed', { type: 'ready' }), 'You’re not in this round');
      good(act(s, 'ann', { type: 'ready' }));
      good(act(s, 'ann', { type: 'ready', ready: false }));
      good(act(s, 'ann', { type: 'ready', ready: true }));
      good(act(s, 'ben', { type: 'ready' }));
      expect(s.round).toBe(round);
      good(act(s, 'cat', { type: 'ready' }));
    }
    expect(G.result(s)).toBeNull();
    fire(s);
    expect(s.phase).toBe('over');
    expect(G.nextTick!(s)).toBeNull();
    expect(errOf(G.tick!(s, T, rnd))).toBe('No timer');
    bad(act(s, 'ann', { type: 'ready' }), 'The game is over');
    expect(G.result(s)).toMatchObject({ draw: true, winners: [] });
    expect(new Set(s.used).size).toBe(5);
  });

  it('result names the top scorer', () => {
    const s = mk({}, P);
    setPrompt(s);
    writeAll(s, { ann: 'blush', ben: 'pinkness', cat: 'stand', dan: 'flock' });
    for (const p of ['ann', 'ben', 'cat']) good(act(s, p, { type: 'pick', choice: truthId(s) }));
    good(act(s, 'dan', { type: 'pick', choice: choiceOf(s, 'ann') }));
    s.round = s.rounds;
    fire(s);
    expect(G.result(s)).toEqual({ winners: ['ann'], summary: 'Top score: 3 points' });
  });

  it('shared top score', () => {
    const s = mk();
    s.scores = { ann: 2, ben: 2, cat: 1 };
    s.phase = 'over';
    expect(G.result(s)).toEqual({ winners: ['ann', 'ben'], summary: 'Shared top score: 2 points' });
  });

  it('timer ticks too early are refused', () => {
    const s = mk();
    expect(errOf(G.tick!(s, T, rnd))).toBe('Not yet');
  });
});

describe('host skip', () => {
  it('only the host can skip; skips each phase', () => {
    const s = mk();
    setPrompt(s);
    bad(act(s, 'ben', { type: 'skip' }), 'Only the host can skip');
    bad(G.action(s, 'ann', { type: 'skip' }, rnd), 'Only the host can skip');
    good(act(s, 'ben', { type: 'fake', text: 'blush' }));
    good(act(s, 'ann', { type: 'skip' }));
    expect(s.phase).toBe('pick');
    good(act(s, 'ann', { type: 'skip' }));
    expect(s.phase).toBe('reveal');
    good(act(s, 'ann', { type: 'skip' }));
    expect(s.phase).toBe('write');
    expect(s.round).toBe(2);
  });
});

describe('hidden information', () => {
  it('hides fakes, authors, the truth and picks until the reveal', () => {
    const s = mk();
    setPrompt(s);
    good(act(s, 'ann', { type: 'fake', text: 'blush' }));
    let v = G.view(s, 'ben');
    expect(v.myFake).toBeNull();
    expect(v.wrote).toEqual(['ann']);
    expect(v.choices).toEqual([]);
    expect(JSON.stringify(v)).not.toContain('blush');
    expect(JSON.stringify(v)).not.toContain('flamboyance');
    expect(G.view(s, 'ann').myFake).toBe('blush');
    writeAll(s, { ben: 'pinkness', cat: 'stand' });
    good(act(s, 'ben', { type: 'pick', choice: choiceOf(s, 'ann') }));
    v = G.view(s, 'ann');
    expect(v.choices).toHaveLength(4);
    for (const c of v.choices) {
      expect(c.truth).toBeUndefined();
      expect(c.authors).toBeUndefined();
      expect(c.pickedBy).toBeUndefined();
    }
    expect(v.choices.filter((c) => c.mine).map((c) => c.id)).toEqual([choiceOf(s, 'ann')]);
    expect(v.picked).toEqual(['ben']);
    expect(v.myPick).toBeNull();
    expect(G.view(s, 'ben').myPick).toBe(choiceOf(s, 'ann'));
    expect(v.answer).toBeNull();
    expect(v.revealOrder).toEqual([]);
    expect(v.points).toBeNull();
    const spec = G.view(s, null);
    expect(spec.role).toBe('spectator');
    expect(spec.myFake).toBeNull();
    expect(spec.choices.every((c) => !c.mine)).toBe(true);
    fire(s);
    v = G.view(s, 'cat');
    expect(v.answer).toBe('flamboyance');
    expect(v.choices.find((c) => c.id === choiceOf(s, 'ann'))).toMatchObject({ authors: ['ann'], pickedBy: ['ben'], truth: false });
    expect(v.points).toEqual({ ann: 1, ben: 0, cat: 0 });
    expect(v.revealOrder.at(-1)).toBe(truthId(s));
  });
});

describe('joining and leaving', () => {
  it('late joiners wait for the next round', () => {
    const s = mk();
    good(G.playerJoined!(s, 'dan'));
    good(G.playerJoined!(s, 'dan'));
    expect(s.waiting).toEqual(['dan']);
    expect(G.view(s, 'dan').role).toBe('waiting');
    bad(act(s, 'dan', { type: 'fake', text: 'zzz' }), 'You’re not in this round');
    fire(s);
    good(act(s, 'ann', { type: 'skip' }));
    expect(s.r.order).toEqual(['ann', 'ben', 'cat', 'dan']);
    expect(s.waiting).toEqual([]);
    expect(G.view(s, 'dan').role).toBe('player');
  });

  it('nobody joins a finished game', () => {
    const s = mk();
    s.phase = 'over';
    good(G.playerJoined!(s, 'dan'));
    expect(s.waiting).toEqual([]);
  });

  it('a leaver during writing no longer blocks the phase', () => {
    const s = mk({}, P);
    setPrompt(s);
    writeAll(s, { ann: 'blush', ben: 'pinkness', cat: 'stand' });
    good(G.playerLeft!(s, 'dan'));
    expect(s.deadline).toBe(T);
    fire(s);
    expect(s.phase).toBe('pick');
    expect(s.r.choices).toHaveLength(4);
  });

  it('a leaver who wrote during writing has their fake removed', () => {
    const s = mk({}, P);
    setPrompt(s);
    writeAll(s, { dan: 'flock' });
    good(G.playerLeft!(s, 'dan'));
    expect(s.r.fakes).toEqual({});
    expect(s.phase).toBe('write');
  });

  it('a leaver during picking: their fake stays but scores nothing, and the phase can finish', () => {
    const s = mk({}, P);
    setPrompt(s);
    writeAll(s, { ann: 'blush', ben: 'pinkness', cat: 'stand', dan: 'flock' });
    good(act(s, 'ann', { type: 'pick', choice: choiceOf(s, 'dan') }));
    good(act(s, 'ben', { type: 'pick', choice: truthId(s) }));
    good(act(s, 'cat', { type: 'pick', choice: truthId(s) }));
    good(G.playerLeft!(s, 'dan'));
    expect(s.phase).toBe('reveal');
    expect(s.r.points).toEqual({ ann: 0, ben: 2, cat: 2 });
  });

  it('a leaver during the reveal: the rest being ready starts the next round', () => {
    const s = mk({}, P);
    fire(s);
    for (const p of ['ann', 'ben', 'cat']) good(act(s, p, { type: 'ready' }));
    good(G.playerLeft!(s, 'dan'));
    expect(s.deadline).toBe(T);
    fire(s);
    expect(s.round).toBe(2);
    expect(s.r.order).toEqual(['ann', 'ben', 'cat']);
  });

  it('a leaver during the reveal when others are not ready keeps the timer', () => {
    const s = mk({}, P);
    fire(s);
    const d = s.deadline;
    good(G.playerLeft!(s, 'dan'));
    expect(s.deadline).toBe(d);
  });

  it('waiting players leaving and leaving after the game are harmless', () => {
    const s = mk();
    good(G.playerJoined!(s, 'dan'));
    good(G.playerLeft!(s, 'dan'));
    expect(s.waiting).toEqual([]);
    expect(s.phase).toBe('write');
    s.phase = 'over';
    good(G.playerLeft!(s, 'ann'));
    expect(s.phase).toBe('over');
  });

  it('ends early when fewer than two players remain', () => {
    const s = mk({}, ['ann', 'ben']);
    good(G.playerLeft!(s, 'ben'));
    expect(s.phase).toBe('over');
    expect(s.endedEarly).toBe(true);
    expect(G.result(s)).toEqual({ winners: ['ann'], summary: 'Top score: 0 points (too few players left)' });
  });

  it('when every round player left but someone is waiting, the timer starts a new round', () => {
    const s = mk({}, ['ann', 'ben']);
    good(G.playerJoined!(s, 'cat'));
    good(G.playerJoined!(s, 'dan'));
    good(G.playerLeft!(s, 'ann'));
    good(G.playerLeft!(s, 'ben'));
    expect(s.phase).toBe('write');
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

  it('everyone gone → draw', () => {
    const s = mk();
    s.players = [];
    s.phase = 'over';
    expect(G.result(s)).toEqual({ winners: [], draw: true, summary: 'Everyone left' });
  });
});
