import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  LD_CATS,
  LD_HARD_LETTERS,
  LD_INTRO_MS,
  LD_RESULTS_MS,
  LD_REVIEW_MS,
  answerKey,
  clock,
  isAlliterative,
  judgeRound,
  letterdash,
  normalizeAnswer,
  startsWithLetter,
  type LetterDashState,
} from './letterdash.ts';
import { LETTER_DASH_CATEGORIES } from './letterdash-categories.ts';
import { isError, type ActionReturn } from './types.ts';

function rng(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

let T = 1_000_000;
const realNow = clock.now;
clock.now = () => T;
afterAll(() => {
  clock.now = realNow;
});
beforeEach(() => {
  T = 1_000_000;
});

const ok = <S>(r: ActionReturn<S>): S => {
  if (isError(r)) throw new Error(r.error);
  return r.state;
};
const err = <S>(r: ActionReturn<S>) => (isError(r) ? r.error : null);
const act = (s: LetterDashState, p: string, a: unknown) => letterdash.action(s, p, a as never, rng(3));

function fresh(players = ['a', 'b', 'c'], options: Record<string, string | number> = {}, seed = 1) {
  return letterdash.setup({ players, options, random: rng(seed) });
}

/** Runs the scheduled timer. */
function tick(s: LetterDashState): LetterDashState {
  const at = letterdash.nextTick!(s);
  if (at == null) throw new Error('no timer');
  T = Math.max(T, at);
  return ok(letterdash.tick!(s, T, rng(5)));
}

function toFill(s: LetterDashState) {
  while (s.phase !== 'fill') s = tick(s);
  return s;
}

/** Answers for a player: list of 8 strings (missing → blank). */
function fill(s: LetterDashState, p: string, list: string[]) {
  const answers = Array.from({ length: LD_CATS }, (_, i) => list[i] ?? '');
  return ok(act(s, p, { t: 'done', answers }));
}

describe('content', () => {
  it('has 100+ unique categories', () => {
    expect(LETTER_DASH_CATEGORIES.length).toBeGreaterThanOrEqual(100);
    expect(new Set(LETTER_DASH_CATEGORIES.map((c) => c.toLowerCase())).size).toBe(LETTER_DASH_CATEGORIES.length);
  });
});

describe('answer helpers', () => {
  it('normalizes and keys answers', () => {
    expect(normalizeAnswer('  Crème-Brûlée!! ')).toBe('creme brulee');
    expect(answerKey('The Pancakes')).toBe(answerKey('pancake'));
    expect(answerKey('Glass')).toBe('glass');
    expect(answerKey('bus')).toBe('bus');
  });
  it('checks the first letter, also after an article', () => {
    expect(startsWithLetter('The Hague', 'h')).toBe(true);
    expect(startsWithLetter('The Hague', 'T')).toBe(true);
    expect(startsWithLetter('apple', 'B')).toBe(false);
    expect(startsWithLetter('', 'B')).toBe(false);
  });
  it('detects alliteration', () => {
    expect(isAlliterative('Big Blue Balloon', 'B')).toBe(true);
    expect(isAlliterative('Bag of Beans', 'B')).toBe(true);
    expect(isAlliterative('Banana', 'B')).toBe(false);
    expect(isAlliterative('Big Red Ball', 'B')).toBe(false);
  });
});

describe('setup', () => {
  it('starts in the intro with a letter and 8 categories, hidden from everyone', () => {
    const s = fresh();
    expect(s.phase).toBe('intro');
    expect(s.round).toBe(1);
    expect(s.rounds).toBe(3);
    expect(s.fillMs).toBe(90_000);
    expect(s.categories).toHaveLength(LD_CATS);
    expect(new Set(s.categories).size).toBe(LD_CATS);
    expect(LD_HARD_LETTERS).not.toContain(s.letter);
    expect(s.deadline).toBe(T + LD_INTRO_MS);
    const v = letterdash.view(s, 'a');
    expect(v.letter).toBeNull();
    expect(v.categories).toBeNull();
    expect(v.board).toBeNull();
  });
  it('reads options and falls back on bad values', () => {
    const s = fresh(['a', 'b'], { time: 60, rounds: 5, letters: 'all', bonus: 'on' });
    expect(s.fillMs).toBe(60_000);
    expect(s.rounds).toBe(5);
    expect(s.allLetters).toBe(true);
    expect(s.bonus).toBe(true);
    const d = fresh(['a', 'b'], { time: 7, rounds: 99 });
    expect(d.fillMs).toBe(90_000);
    expect(d.rounds).toBe(3);
  });
  it('never repeats a letter until the pool is used up, nor categories', () => {
    const s = fresh(['a', 'b'], { rounds: 8 });
    const letters = [s.letter];
    const cats = [...s.categories];
    let st = s;
    for (let r = 2; r <= 8; r++) {
      st = toFill(st);
      st = fill(st, 'a', []);
      st = fill(st, 'b', []);
      st = ok(act(st, 'a', { t: 'ready' }));
      st = ok(act(st, 'b', { t: 'ready' }));
      if (st.phase === 'results') {
        st = ok(act(st, 'a', { t: 'ready' }));
        st = ok(act(st, 'b', { t: 'ready' }));
      }
      letters.push(st.letter);
      cats.push(...st.categories);
    }
    expect(new Set(letters).size).toBe(8);
    expect(new Set(cats).size).toBe(cats.length);
  });
});

describe('fill phase', () => {
  it('only shows your own answers, and only to you', () => {
    let s = toFill(fresh());
    expect(s.deadline).toBe(T + 90_000);
    s = ok(act(s, 'a', { t: 'answer', i: 0, text: '  secret   word ' }));
    expect(s.answers.a[0]).toBe('secret word');
    const va = letterdash.view(s, 'a');
    expect(va.letter).toBe(s.letter);
    expect(va.mine?.[0]).toBe('secret word');
    const vb = letterdash.view(s, 'b');
    expect(vb.mine?.[0]).toBe('');
    expect(JSON.stringify(vb)).not.toContain('secret');
    const spec = letterdash.view(s, null);
    expect(spec.mine).toBeNull();
    expect(JSON.stringify(spec)).not.toContain('secret');
    expect(spec.board).toBeNull();
  });
  it('typing skips the view broadcast', () => {
    const s = toFill(fresh());
    const r = act(s, 'a', { t: 'answer', i: 3, text: 'x' });
    expect(isError(r) ? null : r.skipView).toBe(true);
  });
  it('validates answers', () => {
    let s = fresh();
    expect(err(act(s, 'a', { t: 'answer', i: 0, text: 'x' }))).toMatch(/Not writing/);
    expect(err(act(s, 'a', { t: 'done' }))).toMatch(/Not writing/);
    expect(err(act(s, 'a', { t: 'edit' }))).toMatch(/Not writing/);
    s = toFill(s);
    expect(err(act(s, 'a', { t: 'answer', i: 8, text: 'x' }))).toBe('Bad answer');
    expect(err(act(s, 'a', { t: 'answer', i: 1.5, text: 'x' }))).toBe('Bad answer');
    expect(err(act(s, 'a', { t: 'answer', i: 0, text: 5 }))).toBe('Bad answer');
    expect(err(act(s, 'a', { t: 'done', answers: ['x'] }))).toBe('Bad answers');
    expect(err(act(s, 'a', { t: 'done', answers: 'x' }))).toBe('Bad answers');
    expect(err(act(s, 'a', { t: 'done', answers: Array(8).fill(1) }))).toBe('Bad answers');
    expect(err(act(s, 'z', { t: 'done' }))).toMatch(/watching/);
    expect(err(act(s, 'a', { t: 'nope' }))).toBe('Unknown action');
    expect(err(act(s, 'a', { t: 'vote', c: 0, target: 'b', reject: true }))).toMatch(/review/);
    expect(err(act(s, 'a', { t: 'ready' }))).toMatch(/Nothing/);
    const long = ok(act(s, 'a', { t: 'answer', i: 0, text: 'y'.repeat(100) }));
    expect(long.answers.a[0]).toHaveLength(40);
  });
  it('done locks answers until edit; everyone done ends the round early', () => {
    let s = toFill(fresh());
    s = ok(act(s, 'a', { t: 'done' }));
    expect(s.done).toEqual(['a']);
    expect(err(act(s, 'a', { t: 'answer', i: 0, text: 'x' }))).toMatch(/Done/);
    s = ok(act(s, 'a', { t: 'edit' }));
    expect(s.done).toEqual([]);
    s = ok(act(s, 'a', { t: 'done' }));
    s = ok(act(s, 'a', { t: 'done' }));
    expect(s.done).toEqual(['a']);
    s = ok(act(s, 'b', { t: 'done' }));
    expect(s.phase).toBe('fill');
    s = ok(act(s, 'c', { t: 'done' }));
    expect(s.phase).toBe('review');
    expect(s.deadline).toBe(T + LD_REVIEW_MS);
  });
  it('the timer ends the round with whatever was typed', () => {
    let s = toFill(fresh());
    s = ok(act(s, 'a', { t: 'answer', i: 0, text: 'Typed' }));
    T += 1000;
    expect(ok(letterdash.tick!(s, T, rng())).phase).toBe('fill'); // early tick is a no-op
    s = tick(s);
    expect(s.phase).toBe('review');
    expect(letterdash.view(s, 'b').board?.[0][0].text).toBe('Typed');
  });
});

/** Puts a fresh 3-player game into review with a fixed letter. */
function reviewWith(answers: Record<string, string[]>, opts: Record<string, string | number> = {}) {
  let s = toFill(fresh(Object.keys(answers), opts));
  s.letter = 'B';
  for (const [p, list] of Object.entries(answers)) s = fill(s, p, list);
  expect(s.phase).toBe('review');
  return s;
}

describe('review and scoring', () => {
  it('scores unique answers, zeroes duplicates, blanks and wrong letters', () => {
    const s = reviewWith({
      a: ['Banana', 'Bus', 'Apple', '', 'Bed'],
      b: ['the bananas', 'Bike', 'Bread', '', 'Bench'],
      c: ['Blueberry', 'BUS!', 'Bagel', 'Box', 'Bath'],
    });
    const board = judgeRound(s);
    const v = (c: number, p: string) => board[c].find((x) => x.player === p)!;
    expect(v(0, 'a').verdict).toBe('dup');
    expect(v(0, 'b').verdict).toBe('dup');
    expect(v(0, 'c')).toMatchObject({ verdict: 'ok', points: 1 });
    expect(v(1, 'a').verdict).toBe('dup');
    expect(v(1, 'b').points).toBe(1);
    expect(v(2, 'a').verdict).toBe('letter');
    expect(v(3, 'a').verdict).toBe('empty');
    expect(letterdash.view(s, null).board).toEqual(board);
  });
  it('a majority of the other players rejects an answer', () => {
    let s = reviewWith({ a: ['Blorp'], b: ['Bear'], c: ['Bean'] });
    s = ok(act(s, 'b', { t: 'vote', c: 0, target: 'a', reject: true }));
    expect(judgeRound(s)[0][0].verdict).toBe('ok'); // 1 of 2 is not a majority
    s = ok(act(s, 'c', { t: 'vote', c: 0, target: 'a', reject: true }));
    expect(judgeRound(s)[0][0]).toMatchObject({ verdict: 'rejected', points: 0, votes: ['b', 'c'] });
    // Taking a vote back.
    s = ok(act(s, 'c', { t: 'vote', c: 0, target: 'a', reject: false }));
    expect(judgeRound(s)[0][0].verdict).toBe('ok');
    s = ok(act(s, 'b', { t: 'vote', c: 0, target: 'a', reject: false }));
    expect(s.votes).toEqual({});
  });
  it('a rejected answer no longer cancels out a duplicate', () => {
    let s = reviewWith({ a: ['Bat'], b: ['bat'] });
    expect(judgeRound(s)[0].map((c) => c.verdict)).toEqual(['dup', 'dup']);
    s = ok(act(s, 'a', { t: 'vote', c: 0, target: 'b', reject: true }));
    expect(judgeRound(s)[0].map((c) => c.verdict)).toEqual(['ok', 'rejected']);
  });
  it('validates votes', () => {
    const s = reviewWith({ a: ['Bat', 'Apple'], b: ['Bee', ''] });
    expect(err(act(s, 'a', { t: 'vote', c: 0, target: 'a', reject: true }))).toMatch(/own/);
    expect(err(act(s, 'a', { t: 'vote', c: 9, target: 'b', reject: true }))).toBe('Bad category');
    expect(err(act(s, 'a', { t: 'vote', c: 0, target: 'zz', reject: true }))).toBe('Unknown player');
    expect(err(act(s, 'a', { t: 'vote', c: 0, target: 'b', reject: 'yes' }))).toBe('Bad vote');
    expect(err(act(s, 'a', { t: 'vote', c: 1, target: 'b', reject: true }))).toMatch(/scores nothing/);
    expect(err(act(s, 'b', { t: 'vote', c: 1, target: 'a', reject: true }))).toMatch(/scores nothing/);
    expect(err(act(s, 'a', { t: 'done' }))).toMatch(/Not writing/);
  });
  it('alliteration bonus scores 2 when on', () => {
    const on = reviewWith({ a: ['Big Brown Bear'], b: ['Bear'] }, { bonus: 'on' });
    expect(judgeRound(on)[0][0]).toMatchObject({ points: 2, bonus: true });
    expect(judgeRound(on)[0][1]).toMatchObject({ points: 1, bonus: false });
    const off = reviewWith({ a: ['Big Brown Bear'], b: ['Bear'] });
    expect(judgeRound(off)[0][0]).toMatchObject({ points: 1, bonus: false });
  });
  it('everyone ready (or the review timer) applies scores and shows results', () => {
    let s = reviewWith({ a: ['Bat', 'Bun'], b: ['Bee', 'bun'] });
    s = ok(act(s, 'a', { t: 'ready' }));
    expect(s.phase).toBe('review');
    s = ok(act(s, 'b', { t: 'ready' }));
    expect(s.phase).toBe('results');
    expect(s.scores).toEqual({ a: 1, b: 1 });
    expect(s.history).toEqual([{ round: 1, letter: 'B', points: { a: 1, b: 1 } }]);
    expect(s.deadline).toBe(T + LD_RESULTS_MS);
    expect(letterdash.view(s, 'a').board).not.toBeNull();
    // Results → next round on the timer.
    s = tick(s);
    expect(s.phase).toBe('intro');
    expect(s.round).toBe(2);
    expect(s.answers.a).toEqual(Array(8).fill(''));
    // Review timer path.
    s = toFill(s);
    s = tick(s);
    expect(s.phase).toBe('review');
    s = tick(s);
    expect(s.phase).toBe('results');
  });
});

describe('game end', () => {
  it('ends after the last round with a winner', () => {
    let s = fresh(['a', 'b'], { rounds: 2 });
    for (let r = 1; r <= 2; r++) {
      s = toFill(s);
      s.letter = 'B';
      s = fill(s, 'a', ['Bat', 'Bun']);
      s = fill(s, 'b', ['Bee']);
      s = tick(s);
      if (r === 1) {
        expect(letterdash.result(s)).toBeNull();
        s = tick(s);
      }
    }
    expect(s.phase).toBe('over');
    expect(letterdash.nextTick!(s)).toBeNull();
    expect(letterdash.result(s)).toEqual({ winners: ['a'], summary: '4 points' });
    expect(err(act(s, 'a', { t: 'ready' }))).toMatch(/over/);
    expect(letterdash.view(s, 'a').board).not.toBeNull();
    expect(ok(letterdash.tick!(s, T + 1e9, rng())).phase).toBe('over');
  });
  it('reports a draw when everyone ties', () => {
    let s = fresh(['a', 'b'], { rounds: 2 });
    s = toFill(s);
    s.rounds = 1;
    s = fill(s, 'a', []);
    s = fill(s, 'b', []);
    s = tick(s);
    expect(s.phase).toBe('over');
    expect(letterdash.result(s)).toEqual({ winners: [], draw: true, summary: 'Everyone tied on 0 points' });
  });
});

describe('joining and leaving', () => {
  it('joining during the intro plays right away, later waits for the next round', () => {
    let s = fresh(['a', 'b']);
    s = ok(letterdash.playerJoined!(s, 'c'));
    expect(s.players).toEqual(['a', 'b', 'c']);
    expect(s.answers.c).toHaveLength(8);
    s = toFill(s);
    s = ok(letterdash.playerJoined!(s, 'd'));
    expect(s.waiting).toEqual(['d']);
    expect(ok(letterdash.playerJoined!(s, 'd')).waiting).toEqual(['d']);
    expect(err(act(s, 'd', { t: 'done' }))).toMatch(/next round/);
    expect(letterdash.view(s, 'd').mine).toBeNull();
    // Waiting players don't block "everyone done".
    s = fill(s, 'a', []);
    s = fill(s, 'b', []);
    s = fill(s, 'c', []);
    expect(s.phase).toBe('review');
    s = tick(s);
    s = tick(s);
    expect(s.players).toEqual(['a', 'b', 'c', 'd']);
    expect(s.scores.d).toBe(0);
    expect(s.waiting).toEqual([]);
  });
  it('a leaver no longer blocks the round, and their votes go away', () => {
    let s = toFill(fresh(['a', 'b', 'c']));
    s = fill(s, 'a', []);
    s = fill(s, 'b', []);
    s = ok(letterdash.playerLeft!(s, 'c'));
    expect(s.phase).toBe('review');
    expect(s.answers.c).toBeUndefined();
    s = ok(letterdash.playerJoined!(s, 'd'));
    s = ok(letterdash.playerJoined!(s, 'e'));
    s = ok(letterdash.playerLeft!(s, 'e'));
    expect(s.waiting).toEqual(['d']);
    s = ok(letterdash.playerLeft!(s, 'zz'));
    expect(s.players).toEqual(['a', 'b']);
  });
  it('removes votes by and on a leaver', () => {
    let s = reviewWith({ a: ['Bat'], b: ['Bee'], c: ['Bun'], d: ['Bow'] });
    s = ok(act(s, 'a', { t: 'vote', c: 0, target: 'b', reject: true }));
    s = ok(act(s, 'c', { t: 'vote', c: 0, target: 'b', reject: true }));
    s = ok(act(s, 'b', { t: 'vote', c: 0, target: 'c', reject: true }));
    s = ok(act(s, 'b', { t: 'ready' }));
    s = ok(letterdash.playerLeft!(s, 'a'));
    expect(s.votes).toEqual({ '0:b': ['c'], '0:c': ['b'] });
    s = ok(letterdash.playerLeft!(s, 'b'));
    expect(s.votes).toEqual({});
    expect(s.ready).toEqual([]);
    s = ok(act(s, 'c', { t: 'ready' }));
    s = ok(act(s, 'd', { t: 'ready' }));
    expect(s.phase).toBe('results');
  });
  it('the game ends when fewer than two players are left', () => {
    let s = toFill(fresh(['a', 'b']));
    s = ok(letterdash.playerLeft!(s, 'b'));
    expect(s.phase).toBe('over');
    expect(letterdash.result(s)).toEqual({ winners: ['a'], summary: '0 points' });
    expect(ok(letterdash.playerLeft!(s, 'a')).players).toEqual(['a']);
    expect(ok(letterdash.playerJoined!(s, 'q')).players).toEqual(['a']);
  });
  it('if only late joiners remain, a new round starts with them', () => {
    let s = toFill(fresh(['a', 'b']));
    s = ok(letterdash.playerJoined!(s, 'c'));
    s = ok(letterdash.playerJoined!(s, 'd'));
    s = ok(letterdash.playerLeft!(s, 'a'));
    s = ok(letterdash.playerLeft!(s, 'b'));
    expect(s.phase).toBe('intro');
    expect(s.players).toEqual(['c', 'd']);
    expect(s.round).toBe(2);
  });
  it('everyone leaving is a draw', () => {
    let s = fresh(['a', 'b']);
    s.players = [];
    s.phase = 'over';
    expect(letterdash.result(s)).toEqual({ winners: [], draw: true, summary: 'Everyone left' });
  });
});

describe('letter and category pools', () => {
  it('recycles the letters and categories once every one has been used', () => {
    let s = fresh(['a', 'b'], { rounds: 5 });
    const pool = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').filter((l) => !LD_HARD_LETTERS.includes(l));
    s.usedLetters = [...pool];
    s.usedCats = LETTER_DASH_CATEGORIES.slice(0, LETTER_DASH_CATEGORIES.length - LD_CATS + 1);
    while (s.round === 1) s = tick(s);
    expect(s.round).toBe(2);
    expect(s.usedLetters).toEqual([s.letter]);
    expect(s.usedCats).toEqual(s.categories);
    expect(s.categories).toHaveLength(LD_CATS);
  });
});
