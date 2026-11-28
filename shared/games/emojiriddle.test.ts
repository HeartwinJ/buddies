import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  ER_DESCRIBER_FIRST,
  ER_DESCRIBER_MORE,
  ER_GUESS_POINTS,
  ER_MAX_CLUE,
  ER_MIN_POINTS,
  ER_READY_MS,
  ER_REVEAL_MS,
  clock,
  editDistance,
  emojiriddle,
  hintFor,
  isEmojiClue,
  judgeGuess,
  normalizeGuess,
  type EmojiRiddleState,
} from './emojiriddle.ts';
import { GAP, PALETTE, PALETTE_SET, PHRASE_CATEGORIES } from './emojiriddle-content.ts';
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
const act = (s: EmojiRiddleState, p: string, a: unknown) => emojiriddle.action(s, p, a as never, rng(9));
const guess = (s: EmojiRiddleState, p: string, text: string) => {
  T += 1000;
  return act(s, p, { t: 'guess', text });
};

const fresh = (players = ['a', 'b', 'c'], options: Record<string, string | number> = {}, seed = 1) =>
  emojiriddle.setup({ players, options, random: rng(seed) });

function tick(s: EmojiRiddleState): EmojiRiddleState {
  const at = emojiriddle.nextTick!(s);
  if (at == null) throw new Error('no timer');
  T = Math.max(T, at);
  return ok(emojiriddle.tick!(s, T, rng(5)));
}
function toClue(s: EmojiRiddleState) {
  while (s.phase !== 'clue') s = tick(s);
  return s;
}

describe('content', () => {
  it('has 200+ unique phrases in categories', () => {
    const all = PHRASE_CATEGORIES.flatMap((c) => c.phrases);
    expect(all.length).toBeGreaterThanOrEqual(200);
    expect(new Set(all.map((p) => normalizeGuess(p))).size).toBe(all.length);
    for (const c of PHRASE_CATEGORIES) expect(c.phrases.length).toBeGreaterThanOrEqual(20);
  });
  it('has a ~300-emoji palette of real, unique emojis', () => {
    const all = PALETTE.flatMap((t) => t.emojis);
    expect(all.length).toBeGreaterThanOrEqual(280);
    expect(PALETTE_SET.size).toBe(all.length);
    const emoji = /^(?:\p{Extended_Pictographic}|[0-9#*]️?⃣)/u;
    for (const e of all) expect(e, e).toMatch(emoji);
    for (const e of all) expect(e, e).not.toMatch(/[a-z]/i);
  });
});

describe('helpers', () => {
  it('normalizes guesses', () => {
    expect(normalizeGuess('  The Fish & Chips!! ')).toBe('fish and chips');
    expect(normalizeGuess('Piece of Cake')).toBe('piece of cake');
    expect(normalizeGuess("Rock 'n' roll")).toBe('rock n roll');
  });
  it('measures edit distance', () => {
    expect(editDistance('kitten', 'sitting')).toBe(3);
    expect(editDistance('abcd', 'abdc')).toBe(1);
    expect(editDistance('a', 'abcdefgh', 2)).toBe(3);
  });
  it('judges guesses with typo tolerance', () => {
    expect(judgeGuess('piece of cake', 'Piece of cake')).toBe('correct');
    expect(judgeGuess('a piece-of-cake', 'Piece of cake')).toBe('correct');
    expect(judgeGuess('peice of cake', 'Piece of cake')).toBe('correct');
    expect(judgeGuess('piece of cakes!', 'Piece of cake')).toBe('correct');
    expect(judgeGuess('piece o pie', 'Piece of cake')).toBe('close');
    expect(judgeGuess('pizza', 'Piece of cake')).toBe('wrong');
    expect(judgeGuess('umbrela', 'Umbrella')).toBe('correct');
    expect(judgeGuess('zo', 'Zoo')).toBe('wrong');
    expect(judgeGuess('zoo', 'Zoo')).toBe('correct');
    expect(judgeGuess('teechr', 'Teacher')).toBe('close');
    expect(judgeGuess('', 'Teacher')).toBe('wrong');
    expect(judgeGuess('the', 'Teacher')).toBe('wrong');
  });
  it('builds hints', () => {
    expect(hintFor('Piece of cake', 0)).toBeNull();
    expect(hintFor('Piece of cake', 1)).toBe('_____ __ ____');
    expect(hintFor('Piece of cake', 2)).toBe('P____ O_ C___');
  });
  it('accepts only palette emojis as clues', () => {
    expect(isEmojiClue(['🍕', GAP, '🐱'])).toBe(true);
    expect(isEmojiClue([])).toBe(true);
    expect(isEmojiClue(['a'])).toBe(false);
    expect(isEmojiClue(['🍕a'])).toBe(false);
    expect(isEmojiClue([7])).toBe(false);
    expect(isEmojiClue('🍕')).toBe(false);
    expect(isEmojiClue(Array(ER_MAX_CLUE + 1).fill('🍕'))).toBe(false);
  });
});

describe('setup and turn flow', () => {
  it('starts with the first describer in the ready phase', () => {
    const s = fresh();
    expect(s.phase).toBe('ready');
    expect(s.describer).toBe('a');
    expect(s.round).toBe(1);
    expect(s.rounds).toBe(1);
    expect(s.turnMs).toBe(90_000);
    expect(s.phrase).not.toBe('');
    expect(s.deadline).toBe(T + ER_READY_MS);
  });
  it('reads options', () => {
    const s = fresh(['a', 'b'], { time: 60, rounds: 3, category: 'food' });
    expect(s.turnMs).toBe(60_000);
    expect(s.rounds).toBe(3);
    expect(PHRASE_CATEGORIES.find((c) => c.id === 'food')!.phrases).toContain(s.phrase);
    expect(s.phraseCategory).toBe('Food & drink');
    const d = fresh(['a', 'b'], { time: 5, rounds: 9, category: 'nope' });
    expect(d.turnMs).toBe(90_000);
    expect(d.rounds).toBe(1);
    expect(d.category).toBe('mixed');
  });
  it('hides the phrase from guessers and spectators', () => {
    let s = fresh();
    expect(emojiriddle.view(s, 'a').phrase).toBe(s.phrase);
    expect(emojiriddle.view(s, 'a').canSkip).toBe(true);
    expect(emojiriddle.view(s, 'b').phrase).toBeNull();
    expect(emojiriddle.view(s, 'b').canSkip).toBe(false);
    expect(emojiriddle.view(s, null).phrase).toBeNull();
    s = toClue(s);
    for (const who of ['b', 'c', null]) {
      const v = emojiriddle.view(s, who);
      expect(v.phrase).toBeNull();
      expect(JSON.stringify(v)).not.toContain(s.phrase);
    }
  });
  it('rotates describers and ends after the last round', () => {
    let s = fresh(['a', 'b'], { rounds: 2 });
    const seen: string[] = [];
    while (s.phase !== 'over') {
      if (s.phase === 'ready') seen.push(s.describer!);
      s = tick(s);
    }
    expect(seen).toEqual(['a', 'b', 'a', 'b']);
    expect(s.round).toBe(2);
    expect(emojiriddle.nextTick!(s)).toBeNull();
    expect(emojiriddle.result(s)).toEqual({ winners: [], draw: true, summary: 'Everyone tied with 0 points' });
    expect(err(act(s, 'a', { t: 'guess', text: 'x' }))).toMatch(/over/);
    expect(emojiriddle.view(s, 'b').phrase).toBe(s.phrase);
  });
  it('does not repeat phrases', () => {
    let s = fresh(['a', 'b', 'c'], { rounds: 3 });
    const phrases: string[] = [];
    while (s.phase !== 'over') {
      if (s.phase === 'ready') phrases.push(s.phrase);
      s = tick(s);
    }
    expect(phrases).toHaveLength(9);
    expect(new Set(phrases).size).toBe(9);
  });
  it('refills the phrase pool once a category is used up', () => {
    const s = fresh(['a', 'b'], { category: 'places' });
    const places = PHRASE_CATEGORIES.find((c) => c.id === 'places')!.phrases;
    s.used = [...places];
    s.phase = 'reveal';
    s.deadline = T;
    const n = tick(s);
    expect(places).toContain(n.phrase);
    expect(n.used).toEqual([n.phrase]);
  });
});

describe('clues', () => {
  it('the describer sets the clue live, validated server side', () => {
    let s = fresh();
    s = ok(act(s, 'a', { t: 'clue', clue: ['🍕', GAP, '🐱'] }));
    expect(emojiriddle.view(s, 'b').clue).toEqual(['🍕', GAP, '🐱']);
    expect(err(act(s, 'a', { t: 'clue', clue: ['hello'] }))).toMatch(/only use emojis/);
    expect(err(act(s, 'a', { t: 'clue', clue: ['🍕', 'p'] }))).toMatch(/only use emojis/);
    expect(err(act(s, 'a', { t: 'clue', clue: 'x' }))).toMatch(/up to/);
    expect(err(act(s, 'a', { t: 'clue', clue: Array(25).fill('🍕') }))).toMatch(/up to/);
    expect(err(act(s, 'b', { t: 'clue', clue: ['🍕'] }))).toMatch(/Only the describer/);
    expect(err(act(s, 'zz', { t: 'clue', clue: ['🍕'] }))).toMatch(/watching/);
    expect(err(act(s, 'a', { t: 'bogus' }))).toBe('Unknown action');
    s.phase = 'reveal';
    expect(err(act(s, 'a', { t: 'clue', clue: ['🍕'] }))).toMatch(/over/);
  });
  it('the describer can swap the phrase once, before anyone guessed', () => {
    let s = fresh();
    const first = s.phrase;
    s = ok(act(s, 'a', { t: 'clue', clue: ['🍕'] }));
    expect(err(act(s, 'b', { t: 'skip' }))).toMatch(/Only the describer/);
    s = ok(act(s, 'a', { t: 'skip' }));
    expect(s.phrase).not.toBe(first);
    expect(s.clue).toEqual([]);
    expect(emojiriddle.view(s, 'a').canSkip).toBe(false);
    expect(err(act(s, 'a', { t: 'skip' }))).toMatch(/already skipped/);
    let s2 = toClue(fresh());
    s2 = ok(guess(s2, 'b', s2.phrase));
    expect(err(act(s2, 'a', { t: 'skip' }))).toMatch(/already guessed/);
    s2.phase = 'reveal';
    expect(err(act(s2, 'a', { t: 'skip' }))).toMatch(/over/);
  });
});

describe('guessing and scoring', () => {
  it('scores by order and rewards the describer', () => {
    let s = toClue(fresh(['a', 'b', 'c', 'd', 'e', 'f', 'g']));
    const order = ['c', 'b', 'd', 'e', 'f', 'g'];
    for (const p of order.slice(0, 5)) s = ok(guess(s, p, s.phrase.toUpperCase()));
    expect(s.scores.c).toBe(ER_GUESS_POINTS[0]);
    expect(s.scores.b).toBe(ER_GUESS_POINTS[1]);
    expect(s.scores.f).toBe(ER_MIN_POINTS);
    expect(s.scores.a).toBe(ER_DESCRIBER_FIRST + 4 * ER_DESCRIBER_MORE);
    expect(s.phase).toBe('clue');
    // A player who guessed sees the phrase; others still don't.
    expect(emojiriddle.view(s, 'c').phrase).toBe(s.phrase);
    expect(emojiriddle.view(s, 'g').phrase).toBeNull();
    s = ok(guess(s, 'g', s.phrase));
    expect(s.phase).toBe('reveal');
    expect(s.endReason).toBe('all');
    expect(s.deadline).toBe(T + ER_REVEAL_MS);
    expect(emojiriddle.view(s, null).phrase).toBe(s.phrase);
    expect(emojiriddle.view(s, 'a').turnPoints.c).toBe(10);
  });
  it('validates guesses', () => {
    let s = fresh();
    expect(err(guess(s, 'b', 'x'))).toMatch(/No guessing/);
    s = toClue(s);
    expect(err(guess(s, 'a', 'x'))).toMatch(/describing/);
    expect(err(guess(s, 'b', 5 as never))).toBe('Bad guess');
    expect(err(guess(s, 'b', '   '))).toBe('Type a guess');
    s = ok(guess(s, 'b', 'definitely wrong'));
    expect(err(act(s, 'b', { t: 'guess', text: 'again' }))).toMatch(/Slow down/);
    s = ok(guess(s, 'b', s.phrase));
    expect(err(guess(s, 'b', s.phrase))).toMatch(/already got it/);
  });
  it('wrong guesses are public, near misses private, correct guesses never leak the text', () => {
    let s = toClue(fresh());
    s.phrase = 'Teacher';
    s = ok(guess(s, 'b', 'banana'));
    s = ok(guess(s, 'b', 'teechr'));
    s = ok(guess(s, 'c', 'teacher'));
    const vb = emojiriddle.view(s, 'b');
    expect(vb.feed.some((e) => e.kind === 'close')).toBe(true);
    const vc = emojiriddle.view(s, 'c');
    expect(vc.feed.some((e) => e.kind === 'close')).toBe(false);
    expect(vc.feed.some((e) => e.kind === 'guess' && e.text === 'banana')).toBe(true);
    expect(JSON.stringify(emojiriddle.view(s, 'b').feed)).not.toMatch(/"teacher"/i);
  });
  it('trims the feed', () => {
    let s = toClue(fresh());
    for (let i = 0; i < 80; i++) s = ok(guess(s, 'b', `nope ${i}`));
    expect(s.feed.length).toBe(60);
  });
});

describe('timers and hints', () => {
  it('reveals word lengths, then first letters, then ends the turn', () => {
    let s = toClue(fresh(['a', 'b'], { time: 60 }));
    s.phrase = 'Piece of cake';
    const start = s.clueStart!;
    expect(emojiriddle.view(s, 'b').hint).toBeNull();
    expect(emojiriddle.nextTick!(s)).toBe(start + 24_000);
    T = start + 1000;
    expect(ok(emojiriddle.tick!(s, T, rng())).hints).toBe(0);
    s = tick(s);
    expect(s.hints).toBe(1);
    expect(emojiriddle.view(s, 'b').hint).toBe('_____ __ ____');
    expect(emojiriddle.nextTick!(s)).toBe(start + 42_000);
    s = tick(s);
    expect(emojiriddle.view(s, 'b').hint).toBe('P____ O_ C___');
    expect(emojiriddle.nextTick!(s)).toBe(s.deadline);
    s = tick(s);
    expect(s.phase).toBe('reveal');
    expect(s.endReason).toBe('time');
    expect(emojiriddle.view(s, 'b').hint).toBeNull();
    T = s.deadline! - 1;
    expect(ok(emojiriddle.tick!(s, T, rng())).phase).toBe('reveal');
    s = tick(s);
    expect(s.describer).toBe('b');
  });
  it('early ticks in ready do nothing', () => {
    const s = fresh();
    expect(ok(emojiriddle.tick!(s, T + 1, rng())).phase).toBe('ready');
    s.phase = 'over';
    expect(ok(emojiriddle.tick!(s, T + 1e9, rng())).phase).toBe('over');
  });
});

describe('joining and leaving', () => {
  it('joining during ready plays now; later joiners wait for the next turn', () => {
    let s = fresh(['a', 'b']);
    s = ok(emojiriddle.playerJoined!(s, 'c'));
    expect(s.order).toEqual(['a', 'b', 'c']);
    s = toClue(s);
    s = ok(emojiriddle.playerJoined!(s, 'd'));
    s = ok(emojiriddle.playerJoined!(s, 'd'));
    expect(s.waiting).toEqual(['d']);
    expect(err(guess(s, 'd', 'x'))).toMatch(/next turn/);
    // d doesn't block "everyone guessed".
    s = ok(guess(s, 'b', s.phrase));
    s = ok(guess(s, 'c', s.phrase));
    expect(s.phase).toBe('reveal');
    s = tick(s);
    expect(s.order).toEqual(['a', 'b', 'c', 'd']);
    expect(s.scores.d).toBe(0);
    expect(s.describer).toBe('b');
  });
  it('the describer leaving ends the turn and the next player describes', () => {
    let s = toClue(fresh(['a', 'b', 'c']));
    s = ok(emojiriddle.playerLeft!(s, 'a'));
    expect(s.phase).toBe('reveal');
    expect(s.endReason).toBe('left');
    s = tick(s);
    expect(s.describer).toBe('b');
  });
  it('a guesser leaving can complete "everyone guessed"', () => {
    let s = toClue(fresh(['a', 'b', 'c']));
    s = ok(guess(s, 'b', s.phrase));
    s = ok(emojiriddle.playerLeft!(s, 'c'));
    expect(s.phase).toBe('reveal');
    s = ok(emojiriddle.playerLeft!(s, 'nobody'));
    expect(s.order).toEqual(['a', 'b']);
  });
  it('an earlier player leaving keeps the rotation in place', () => {
    const nextDescriber = (st: EmojiRiddleState) => {
      const cur = st.turnId;
      while (st.turnId === cur) st = tick(st);
      return st;
    };
    let s = nextDescriber(fresh(['a', 'b', 'c', 'd']));
    expect(s.describer).toBe('b');
    s = ok(emojiriddle.playerLeft!(s, 'a'));
    expect(s.describer).toBe('b');
    expect(s.phase).toBe('ready');
    s = nextDescriber(s);
    expect(s.describer).toBe('c');
  });
  it('the game ends when fewer than two players are left', () => {
    let s = toClue(fresh(['a', 'b']));
    s = ok(guess(s, 'b', s.phrase));
    s = ok(emojiriddle.playerLeft!(s, 'a'));
    expect(s.phase).toBe('over');
    expect(emojiriddle.result(s)).toEqual({ winners: ['b'], summary: `${ER_GUESS_POINTS[0]} points` });
    expect(ok(emojiriddle.playerLeft!(s, 'b')).order).toEqual(['b']);
    expect(ok(emojiriddle.playerJoined!(s, 'z')).order).toEqual(['b']);
  });
  it('a late joiner keeps a two-player game going', () => {
    let s = toClue(fresh(['a', 'b']));
    s = ok(emojiriddle.playerJoined!(s, 'c'));
    s = ok(emojiriddle.playerLeft!(s, 'b'));
    expect(s.phase).toBe('reveal');
    s = ok(emojiriddle.playerLeft!(s, 'c'));
    expect(s.phase).toBe('over');
    let t = toClue(fresh(['a', 'b']));
    t = ok(emojiriddle.playerJoined!(t, 'c'));
    t = ok(emojiriddle.playerLeft!(t, 'b'));
    t = tick(t);
    expect(t.order).toEqual(['a', 'c']);
    expect(t.describer).toBe('c');
  });
  it('everyone leaving is a draw', () => {
    const s = fresh(['a', 'b']);
    s.order = [];
    s.phase = 'over';
    expect(emojiriddle.result(s)).toEqual({ winners: [], draw: true, summary: 'Everyone left' });
  });
});
