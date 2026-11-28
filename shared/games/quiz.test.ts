import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import {
  QUIZ_CATEGORIES,
  QUIZ_TIMING,
  categoryLabel,
  pickQuestions,
  quiz,
  quizBank,
  setQuizBank,
  speedPoints,
  streakBonus,
  type QuizQuestion,
  type QuizState,
  type QuizView,
} from './quiz.ts';
import { QUIZ_QUESTIONS } from './quiz-questions.ts';
import { isError, type ActionReturn } from './types.ts';

/** Small deterministic PRNG so runs are reproducible. */
function rng(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

setQuizBank(QUIZ_QUESTIONS);

// The module reads Date.now() inside action(); act() pins it with fake timers.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterAll(() => {
  vi.useRealTimers();
});

const unwrap = <S>(r: ActionReturn<S>, what: string): S => {
  if (isError(r)) throw new Error(`${what}: ${r.error}`);
  return r.state;
};
const errOf = <S>(r: ActionReturn<S>) => (isError(r) ? r.error : null);

const T0 = 1_000_000;
const fresh = (players = ['a', 'b', 'c'], options: Record<string, string | number> = {}, seed = 1, previous?: unknown) =>
  quiz.setup({ players, options, random: rng(seed), previous });

/** Runs the next timer: returns the new state. */
function runTick(s: QuizState, clock: { now: number }): QuizState {
  const at = quiz.nextTick!(s);
  if (at == null) throw new Error('no timer scheduled');
  clock.now = Math.max(clock.now, at);
  return unwrap(quiz.tick!(s, clock.now, rng()), `tick in ${s.phase}`);
}

/** From a fresh game, advances to the first question's answering phase. */
function toQuestion(s: QuizState, clock: { now: number }) {
  while (s.phase !== 'question') s = runTick(s, clock);
  return s;
}

const correctOf = (s: QuizState) => s.questions[s.index].answer;
const wrongOf = (s: QuizState) => (correctOf(s) + 1) % s.questions[s.index].options.length;
/** Runs an action at server time `now`; `host` is the room host. */
function act(s: QuizState, id: string, a: unknown, now: number, host = 'nobody') {
  vi.setSystemTime(now);
  return quiz.action(s, id, a as any, rng(), { hostId: host });
}
const answer = (s: QuizState, id: string, choice: number, now: number) => act(s, id, { type: 'answer', choice }, now);

describe('question bank integrity', () => {
  it(`question bank integrity (${QUIZ_QUESTIONS.length} questions)`, () => {
    const ids = new Set<string>();
    const texts = new Set<string>();
    const bad: string[] = [];
    for (const q of QUIZ_QUESTIONS) {
      if (ids.has(q.id)) bad.push(`duplicate id ${q.id}`);
      ids.add(q.id);
      const norm = q.text.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (texts.has(norm)) bad.push(`duplicate question ${q.text}`);
      texts.add(norm);
      if (q.options.length < 2 || q.options.length > 4) bad.push(`option count ${q.id}`);
      if (!Number.isInteger(q.answer) || q.answer < 0 || q.answer >= q.options.length) bad.push(`answer index ${q.id}`);
      if (new Set(q.options.map((o) => o.trim().toLowerCase())).size !== q.options.length) bad.push(`duplicate options ${q.id}`);
      if (q.options.some((o) => !o.trim()) || !q.text.trim()) bad.push(`empty text ${q.id}`);
      if (!QUIZ_CATEGORIES.some((c) => c.id === q.category)) bad.push(`category ${q.id}`);
      if (q.difficulty !== 'easy' && q.difficulty !== 'hard') bad.push(`difficulty ${q.id}`);
      if (q.options.length === 2 && !(q.options.includes('True') && q.options.includes('False'))) bad.push(`2 options but not T/F ${q.id}`);
    }
    expect(bad).toEqual([]);
  });
  it('about 400 questions', () => {
    expect(QUIZ_QUESTIONS.length).toBeGreaterThanOrEqual(380);
  });
  it.each(QUIZ_CATEGORIES.map((c) => [c.label, c.id]))('%s has enough questions', (_label, id) => {
    const e = QUIZ_QUESTIONS.filter((q) => q.category === id && q.difficulty === 'easy').length;
    const h = QUIZ_QUESTIONS.filter((q) => q.category === id && q.difficulty === 'hard').length;
    expect(e + h).toBeGreaterThanOrEqual(30);
    expect(e).toBeGreaterThanOrEqual(15);
    expect(h).toBeGreaterThanOrEqual(15);
  });
  it('the registered bank is the full question list', () => {
    expect(quizBank()).toBe(QUIZ_QUESTIONS);
  });
});

describe('setup and options', () => {
  it('defaults: 10 questions, 15s', () => {
    const s = fresh();
    expect(s.questions).toHaveLength(10);
    expect(s.timeMs).toBe(15000);
    expect(s.phase).toBe('intro');
    expect(s.notice).toBeNull();
  });
  it('no repeated question within a game', () => {
    const s = fresh();
    expect(new Set(s.questions.map((q) => q.id)).size).toBe(s.questions.length);
  });
  it('count/time options', () => {
    expect(fresh(['a'], { count: 20, time: 10 }).questions).toHaveLength(20);
    expect(fresh(['a'], { time: 10 }).timeMs).toBe(10000);
  });
  it('invalid options fall back', () => {
    expect(fresh(['a'], { count: 7, time: 99 }).questions).toHaveLength(10);
    expect(fresh(['a'], { time: 99 }).timeMs).toBe(15000);
  });
  it('every category × difficulty filter gives 20 questions (topped up with a notice when short)', () => {
    for (const c of QUIZ_CATEGORIES) {
      for (const d of ['easy', 'hard', 'mixed']) {
        const g = fresh(['a'], { count: 20, category: c.id, difficulty: d });
        const matching = g.questions.filter((q) => q.category === c.id && (d === 'mixed' || q.difficulty === d)).length;
        const avail = QUIZ_QUESTIONS.filter((q) => q.category === c.id && (d === 'mixed' || q.difficulty === d)).length;
        expect(g.questions).toHaveLength(20);
        expect(matching).toBe(Math.min(20, avail));
        if (avail < 20) expect(g.notice).toBeTruthy();
      }
    }
  });
  it('category + difficulty filter respected', () => {
    const sport = fresh(['a'], { count: 10, category: 'sport', difficulty: 'hard' });
    expect(sport.questions.every((q) => q.category === 'sport' && q.difficulty === 'hard')).toBe(true);
    expect(sport.notice).toBeNull();
  });
  it('unknown category → mixed', () => {
    expect(fresh(['a'], { category: 'nope' }).questions).toHaveLength(10);
  });
  it('shuffled options keep the correct answer (true/false stays True, False); correct option position varies', () => {
    let moved = 0;
    for (let seed = 1; seed < 30; seed++) {
      for (const q of fresh(['a'], { count: 20 }, seed).questions) {
        const orig = QUIZ_QUESTIONS.find((x) => x.id === q.id)!;
        expect(q.options[q.answer]).toBe(orig.options[orig.answer]);
        if (q.answer !== orig.answer) moved++;
        if (orig.options.length === 2) expect(q.options[0]).toBe('True');
      }
    }
    expect(moved).toBeGreaterThan(100);
  });
  it('rematch avoids previous questions', () => {
    const g1 = fresh(['a'], { count: 20 }, 3);
    const g2 = fresh(['a'], { count: 20 }, 4, g1);
    expect(g2.questions.some((q) => g1.questions.some((p) => p.id === q.id))).toBe(false);
    expect(g2.recent.slice(0, 20)).toEqual(g2.questions.map((q) => q.id));
    expect(g2.recent).toEqual(expect.arrayContaining(g1.questions.map((q) => q.id)));
  });
  it('small pool rematch reuses as few as possible', () => {
    const c1 = fresh(['a'], { count: 20, category: 'sport' }, 5);
    const c2 = fresh(['a'], { count: 20, category: 'sport' }, 6, c1);
    const overlap = c2.questions.filter((q) => c1.questions.some((p) => p.id === q.id)).length;
    const sportCount = QUIZ_QUESTIONS.filter((q) => q.category === 'sport').length;
    expect(overlap).toBe(Math.max(0, 40 - sportCount));
  });
  it('a previous state without a recent list is ignored', () => {
    expect(fresh(['a'], {}, 1, { recent: 'nope' }).recent).toHaveLength(10);
    expect(fresh(['a'], {}, 1, null).recent).toHaveLength(10);
  });
  it('recent list is capped at 200 ids', () => {
    const prev = { recent: Array.from({ length: 300 }, (_, i) => `x-${i}`) };
    expect(fresh(['a'], {}, 1, prev).recent).toHaveLength(200);
  });
  it('players are registered with zero scores in arrival order', () => {
    const s = fresh(['a', 'b']);
    expect(s.players).toEqual({
      a: { score: 0, streak: 0, correct: 0, left: false, away: false, seq: 0 },
      b: { score: 0, streak: 0, correct: 0, left: false, away: false, seq: 1 },
    });
  });
  it('meta: 1–12 players, joinable mid-game', () => {
    expect(quiz.meta.minPlayers).toBe(1);
    expect(quiz.meta.maxPlayers).toBe(12);
    expect(quiz.meta.joinMidGame).toBe(true);
  });
});

describe('empty question bank', () => {
  it('no questions → done immediately with a notice', () => {
    setQuizBank([]);
    try {
      const s = fresh();
      expect(s.questions).toEqual([]);
      expect(s.phase).toBe('done');
      expect(s.notice).toBe('No questions available');
      expect(quiz.nextTick!(s)).toBeNull();
      expect(errOf(quiz.tick!(s, T0, rng()))).toBe('Game over');
      expect(quiz.view(s, 'a').question).toBeNull();
      expect(quiz.result(s)).toEqual({ winners: [], draw: true, summary: 'Everyone tied on 0 points' });
    } finally {
      setQuizBank(QUIZ_QUESTIONS);
    }
  });
});

describe('pickQuestions', () => {
  const mkQ = (id: string, category: any, difficulty: any): QuizQuestion => ({ id, category, difficulty, text: id, options: ['x', 'y'], answer: 0 });
  const bank = [mkQ('s1', 'sport', 'easy'), mkQ('s2', 'sport', 'hard'), mkQ('m1', 'music', 'easy'), mkQ('m2', 'music', 'hard')];
  it('no notice when the filter has enough', () => {
    const r = pickQuestions(bank, 1, 'sport', 'easy', new Set(), rng());
    expect(r.picked.map((q) => q.id)).toEqual(['s1']);
    expect(r.notice).toBeNull();
  });
  it('topped up from the same category at any difficulty', () => {
    const r = pickQuestions(bank, 2, 'sport', 'easy', new Set(), rng());
    expect(r.picked.map((q) => q.id).sort()).toEqual(['s1', 's2']);
    expect(r.notice).toBe('Not enough easy Sport questions, so some others are mixed in');
  });
  it('difficulty-only filter topped up', () => {
    const r = pickQuestions(bank, 3, 'mixed', 'hard', new Set(), rng());
    expect(r.notice).toBe('Not enough hard questions, so some others are mixed in');
  });
  it('topped up from anything', () => {
    const r = pickQuestions(bank, 4, 'sport', 'mixed', new Set(), rng());
    expect(r.picked).toHaveLength(4);
    expect(r.notice).toBe('Not enough of those questions, so some others are mixed in');
  });
  it('unseen questions come before recent ones', () => {
    const r = pickQuestions(bank, 1, 'sport', 'mixed', new Set(['s1']), rng());
    expect(r.picked.map((q) => q.id)).toEqual(['s2']);
  });
  it('categoryLabel falls back to the id', () => {
    expect(categoryLabel('sport')).toBe('Sport');
    expect(categoryLabel('zzz')).toBe('zzz');
  });
});

describe('phases via tick', () => {
  const clock = { now: T0 };
  let s = fresh();
  it('starts in intro with an immediate tick', () => {
    expect(s.phase).toBe('intro');
    expect(quiz.nextTick!(s)).toBe(0);
  });
  it('intro → ready with countdown', () => {
    s = runTick(s, clock);
    expect(s.phase).toBe('ready');
    expect(s.deadline).toBe(T0 + QUIZ_TIMING.firstReady);
  });
  it('early tick refused', () => {
    expect(errOf(quiz.tick!(s, T0 + 100, rng()))).toBe('Too early');
  });
  it('tick within the slack is accepted', () => {
    const t = fresh();
    quiz.tick!(t, T0, rng());
    expect(isError(quiz.tick!(t, t.deadline! - QUIZ_TIMING.slack, rng()))).toBe(false);
    expect(t.phase).toBe('question');
  });
  it('ready → question with the time limit', () => {
    s = runTick(s, clock);
    expect(s.phase).toBe('question');
    expect(s.deadline).toBe(clock.now + 15000);
    expect(s.eligible).toEqual(['a', 'b', 'c']);
  });
  it('question → reveal at the deadline (nobody answered)', () => {
    const qAt = clock.now;
    s = runTick(s, clock);
    expect(s.phase).toBe('reveal');
    expect(clock.now).toBe(qAt + 15000);
  });
  it('no answer = 0 points', () => {
    expect(Object.values(s.last!.points)).toEqual([0, 0, 0]);
  });
  it('reveal → next question ready', () => {
    s = runTick(s, clock);
    expect(s.phase).toBe('ready');
    expect(s.index).toBe(1);
    expect(s.deadline).toBe(clock.now + QUIZ_TIMING.ready);
  });
  it('done after the last question, no more timers', () => {
    while (s.phase !== 'done') s = runTick(s, clock);
    expect(s.index).toBe(9);
    expect(quiz.nextTick!(s)).toBeNull();
    expect(s.deadline).toBeNull();
  });
  it('all on 0 → draw', () => {
    expect(quiz.result(s)).toEqual({ winners: [], draw: true, summary: 'Everyone tied on 0 points' });
  });
  it('no result mid-game', () => {
    expect(quiz.result(fresh())).toBeNull();
  });
});

describe('answers, validation, early reveal, scoring', () => {
  const clock = { now: T0 };
  let s = toQuestion(fresh(), clock);
  const start = s.qStart;
  const end = s.qEnd;
  it.each([
    ['out of range answer rejected', 'a', { type: 'answer', choice: 4 }, 'Invalid answer'],
    ['negative answer rejected', 'a', { type: 'answer', choice: -1 }, 'Invalid answer'],
    ['fractional answer rejected', 'a', { type: 'answer', choice: 1.5 }, 'Invalid answer'],
    ['string answer rejected', 'a', { type: 'answer', choice: '1' }, 'Invalid answer'],
    ['unknown action rejected', 'a', { type: 'dance' }, 'Unknown action'],
    ['null action rejected', 'a', null, 'Unknown action'],
    ['non-player rejected', 'zed', { type: 'answer', choice: 0 }, 'You are not playing'],
    ['next during question rejected', 'a', { type: 'next' }, 'Nothing to skip'],
  ])('%s', (_msg, id, a, err) => {
    expect(errOf(act(s, id as string, a, start + 100))).toBe(err);
  });
  it('a answers; second answer rejected', () => {
    s = unwrap(answer(s, 'a', correctOf(s), start), 'a answers');
    expect(errOf(answer(s, 'a', wrongOf(s), start + 10))).toBe('You already answered');
  });
  it('not everyone answered: timer stays at the deadline', () => {
    expect(s.hurry).toBe(false);
    expect(quiz.nextTick!(s)).toBe(end);
  });
  it('all answered → immediate tick', () => {
    s = unwrap(answer(s, 'b', correctOf(s), start + (end - start) / 2), 'b answers');
    s = unwrap(answer(s, 'c', wrongOf(s), start + 1000), 'c answers');
    expect(s.hurry).toBe(true);
    expect(quiz.nextTick!(s)).toBe(0);
  });
  it('early reveal when everyone answered', () => {
    clock.now = start + 6000;
    s = runTick(s, clock);
    expect(s.phase).toBe('reveal');
  });
  it('instant correct = 1000', () => {
    expect(s.last!.points.a).toBe(1000);
  });
  it('half-time correct = 750', () => {
    expect(s.last!.points.b).toBe(750);
  });
  it('wrong = 0 and resets streak', () => {
    expect(s.last!.points.c).toBe(0);
    expect(s.players.c.streak).toBe(0);
  });
  it('speed points range 500–1000', () => {
    expect(speedPoints(0, 100, 100)).toBe(500);
    expect(speedPoints(0, 100, 0)).toBe(1000);
    expect(speedPoints(0, 100, 200)).toBe(500);
    expect(speedPoints(50, 50, 50)).toBe(500);
  });
  it('answer during reveal rejected', () => {
    expect(errOf(answer(s, 'c', 0, clock.now))).toBe('Not accepting answers right now');
  });
  it('reveal view has answer and picks', () => {
    const v = quiz.view(s, 'a');
    expect(v.reveal?.answer).toBe(correctOf(s));
    expect(v.reveal?.picks.c).toBe(wrongOf(s));
    expect(v.myPick).toBe(correctOf(s));
  });
  it('reveal counts', () => {
    expect(quiz.view(s, 'a').reveal!.counts.reduce((x, y) => x + y, 0)).toBe(3);
  });
  it('standings sorted', () => {
    const v = quiz.view(s, 'a');
    expect(v.standings[0].id).toBe('a');
    expect(v.standings[0].rank).toBe(1);
    expect(v.standings[2].id).toBe('c');
    expect(v.standings[0].prevRank).toBe(1);
  });
  it('one vote is not enough', () => {
    s = unwrap(act(s, 'a', { type: 'next' }, clock.now), 'a next');
    s = unwrap(act(s, 'a', { type: 'next' }, clock.now), 'a next twice');
    expect(s.hurry).toBe(false);
    expect(s.nextVotes).toEqual(['a']);
    const v = quiz.view(s, null);
    expect(v.nextVotes).toEqual(['a']);
    expect(v.nextNeeded).toBe(3);
  });
  it('everyone pressed next → skip the reveal', () => {
    s = unwrap(act(s, 'b', { type: 'next' }, clock.now), 'b next');
    s = unwrap(act(s, 'c', { type: 'next' }, clock.now), 'c next');
    expect(s.hurry).toBe(true);
    expect(quiz.nextTick!(s)).toBe(0);
  });
  it('skipped to the next question', () => {
    s = runTick(s, clock);
    expect(s.phase).toBe('ready');
    expect(s.index).toBe(1);
  });
  it('answer during get-ready rejected', () => {
    expect(errOf(answer(s, 'a', 0, clock.now))).toBe('Not accepting answers right now');
  });
  it('non-host next is just a vote; host next skips the reveal', () => {
    s = toQuestion(s, clock);
    s = runTick(s, clock);
    s = unwrap(act(s, 'b', { type: 'next' }, clock.now, 'c'), 'b next');
    expect(s.hurry).toBe(false);
    s = unwrap(act(s, 'c', { type: 'next' }, clock.now, 'c'), 'host next');
    expect(s.hurry).toBe(true);
    expect(quiz.nextTick!(s)).toBe(0);
  });
  it('an answer just after the deadline counts as at the deadline; later is too late', () => {
    const c2 = { now: T0 };
    const t = toQuestion(fresh(), c2);
    expect(errOf(answer(t, 'a', correctOf(t), t.qEnd + 501))).toBe('Too late');
    unwrap(answer(t, 'a', correctOf(t), t.qEnd + 400), 'grace');
    expect(t.answers.a.at).toBe(t.qEnd);
  });
});

describe('streaks', () => {
  it('streak bonus table', () => {
    expect([1, 2, 3, 4, 5, 9].map(streakBonus)).toEqual([0, 0, 100, 200, 300, 300]);
  });
  it('streak points, score and correct count', () => {
    const clock = { now: T0 };
    let s = fresh(['a'], { count: 10 });
    const got: number[] = [];
    for (let i = 0; i < 6; i++) {
      s = toQuestion(s, clock);
      s = unwrap(answer(s, 'a', i === 4 ? wrongOf(s) : correctOf(s), s.qStart), 'answer');
      s = runTick(s, clock);
      got.push(s.last!.points.a);
      s = runTick(s, clock);
    }
    expect(got).toEqual([1000, 1000, 1100, 1200, 0, 1000]);
    expect(s.players.a.score).toBe(5300);
    expect(s.players.a.correct).toBe(5);
  });
});

describe('hidden information', () => {
  const clock = { now: T0 };
  let s = fresh(['a', 'b', 'c']);
  const expectNoLeak = (v: QuizView) => {
    const json = JSON.stringify(v);
    const q = s.questions[s.index];
    expect(v.reveal).toBeNull();
    expect(json).not.toMatch(/"answer"|"pick"|"picks"|"points"/);
    expect(json).not.toContain(q.id);
  };
  it.each(['a', 'b', null])('intro view (%s): no answer in serialized view', (id) => {
    const v = quiz.view(s, id);
    expectNoLeak(v);
    expect(v.question).toBeNull();
  });
  it('get-ready hides the question text', () => {
    s = runTick(s, clock);
    const rv = quiz.view(s, 'a');
    expect(rv.question).not.toBeNull();
    expect(rv.question!.text).toBeNull();
    expect(rv.question!.options).toBeNull();
    expect(rv.question!.category).toBe(s.questions[0].category);
    // ready view: no answer in serialized view
    expectNoLeak(rv);
    expectNoLeak(quiz.view(s, null));
  });
  let c = 0;
  let va: QuizView, vb: QuizView, vc: QuizView, vs: QuizView;
  it('only your own pick is in your view', () => {
    s = runTick(s, clock);
    c = correctOf(s);
    s = unwrap(answer(s, 'a', c, clock.now + 100), 'a answers');
    s = unwrap(answer(s, 'b', wrongOf(s), clock.now + 200), 'b answers');
    va = quiz.view(s, 'a');
    vb = quiz.view(s, 'b');
    vc = quiz.view(s, 'c');
    vs = quiz.view(s, null);
    expect(va.myPick).toBe(c);
    expect(vb.myPick).toBe(wrongOf(s));
    expect(vc.myPick).toBeNull();
    expect(vs.myPick).toBeNull();
  });
  it('who answered is shared (not what)', () => {
    expect([...va.answered].sort()).toEqual(['a', 'b']);
  });
  it.each(['a', 'b', 'c', 'spectator'])('question view for %s leaks no answer or picks; scores unchanged before the reveal', (who) => {
    const v = { a: va, b: vb, c: vc, spectator: vs }[who]!;
    const json = JSON.stringify({ ...v, myPick: null });
    expect(json).not.toMatch(/"answer"|"picks"|"points"|"at"/);
    expect(json).not.toContain(s.questions[s.index].id);
    expect(v.reveal).toBeNull();
    expect(v.standings.every((x) => x.score === 0)).toBe(true);
  });
  it('view sends options only', () => {
    expect(vc.question!.options).toEqual(s.questions[s.index].options);
  });
  it('answer revealed in reveal phase', () => {
    s = unwrap(answer(s, 'c', 0, clock.now + 300), 'c');
    s = runTick(s, clock);
    expect(quiz.view(s, 'c').reveal?.answer).toBe(c);
    expect(quiz.view(s, null).reveal?.answer).toBe(c);
  });
  it('next get-ready view: no answer in serialized view', () => {
    s = runTick(s, clock);
    expectNoLeak(quiz.view(s, 'a'));
    expect(quiz.view(s, 'a').myPick).toBeNull();
    expect(quiz.view(s, 'a').answered).toEqual([]);
  });
});

describe('join / leave / disconnect', () => {
  const clock = { now: T0 };
  let s = toQuestion(fresh(['a', 'b']), clock);
  it('newcomer joins with 0, not eligible for the current question', () => {
    s = unwrap(quiz.playerJoined!(s, 'n'), 'join');
    expect(s.players.n.score).toBe(0);
    expect(s.players.n.seq).toBe(2);
    expect(s.eligible).not.toContain('n');
  });
  it('newcomer cannot answer the current question', () => {
    expect(errOf(answer(s, 'n', 0, clock.now))).toBe('You can answer from the next question');
  });
  it('disconnected player does not hold up the reveal (newcomer not counted)', () => {
    s = unwrap(answer(s, 'a', correctOf(s), clock.now), 'a');
    s = unwrap(quiz.playerDisconnected!(s, 'b'), 'b disconnects');
    expect(s.hurry).toBe(true);
    expect(quiz.view(s, 'a').standings.find((x) => x.id === 'b')!.away).toBe(true);
  });
  it('reconnected player is waited for again', () => {
    s = unwrap(quiz.playerReconnected!(s, 'b'), 'b back');
    expect(s.hurry).toBe(false);
  });
  it('leaver no longer counted', () => {
    s = unwrap(quiz.playerLeft!(s, 'b'), 'b leaves');
    expect(s.hurry).toBe(true);
  });
  it('a player who left cannot act', () => {
    expect(errOf(answer(s, 'b', 0, clock.now))).toBe('You are not playing');
  });
  it('leaver dropped from standings', () => {
    s = runTick(s, clock);
    expect(s.phase).toBe('reveal');
    expect(quiz.view(s, 'a').standings.map((x) => x.id)).not.toContain('b');
  });
  it('newcomer can answer from the next question', () => {
    s = runTick(s, clock);
    s = toQuestion(s, clock);
    expect(s.eligible).toContain('n');
    expect(s.eligible).not.toContain('b');
  });
  it('still waiting for a; then all present answered', () => {
    s = unwrap(answer(s, 'n', correctOf(s), s.qStart), 'n answers');
    expect(s.hurry).toBe(false);
    s = unwrap(answer(s, 'a', wrongOf(s), s.qStart), 'a answers');
    expect(s.hurry).toBe(true);
  });
  it('newcomer scores', () => {
    s = runTick(s, clock);
    expect(s.players.n.score).toBe(1000);
  });
  it('returning player is back in the standings', () => {
    s = unwrap(quiz.playerJoined!(s, 'b'), 'b returns');
    expect(s.players.b.left).toBe(false);
    expect(quiz.view(s, 'a').standings.some((x) => x.id === 'b')).toBe(true);
  });
  it('nobody present: no early reveal, timer continues', () => {
    s = runTick(s, clock);
    s = runTick(s, clock);
    for (const id of ['a', 'b', 'n']) s = unwrap(quiz.playerDisconnected!(s, id), 'away');
    expect(s.phase).toBe('question');
    expect(s.hurry).toBe(false);
    expect(quiz.nextTick!(s)).toBe(s.qEnd);
  });
  it('late answer rejected', () => {
    expect(errOf(act(s, 'b', { type: 'answer', choice: 0 }, s.qEnd + 5000))).toBe('Too late');
  });
  it('acting marks you present again', () => {
    const ans = answer(s, 'b', correctOf(s), s.qStart + 10);
    expect(isError(ans)).toBe(false);
    expect(s.players.b.away).toBe(false);
  });
  it('unknown players are ignored by leave / disconnect / reconnect', () => {
    const before = JSON.stringify(s.players);
    unwrap(quiz.playerLeft!(s, 'ghost'), 'ghost leaves');
    unwrap(quiz.playerDisconnected!(s, 'ghost'), 'ghost away');
    unwrap(quiz.playerReconnected!(s, 'ghost'), 'ghost back');
    expect(JSON.stringify(s.players)).toBe(before);
  });
  it('leaving during the reveal withdraws your next vote; the rest can then skip', () => {
    const c2 = { now: T0 };
    let t = toQuestion(fresh(['a', 'b']), c2);
    t = runTick(t, c2);
    t = unwrap(act(t, 'b', { type: 'next' }, c2.now), 'b next');
    t = unwrap(quiz.playerLeft!(t, 'b'), 'b leaves');
    expect(t.nextVotes).toEqual([]);
    expect(t.hurry).toBe(false);
    t = unwrap(act(t, 'a', { type: 'next' }, c2.now), 'a next');
    expect(t.hurry).toBe(true);
  });
  it('joining outside question/reveal leaves hurry off', () => {
    const t = fresh(['a']);
    unwrap(quiz.playerJoined!(t, 'z'), 'join in intro');
    expect(t.hurry).toBe(false);
  });
});

describe('end of game, ties', () => {
  const clock = { now: T0 };
  let s = fresh(['a', 'b', 'c'], { count: 10 });
  while (s.phase !== 'done') {
    s = toQuestion(s, clock);
    s = unwrap(answer(s, 'a', correctOf(s), s.qStart + 500), 'a');
    s = unwrap(answer(s, 'b', correctOf(s), s.qStart + 500), 'b');
    s = unwrap(answer(s, 'c', wrongOf(s), s.qStart + 500), 'c');
    s = runTick(s, clock);
    s = runTick(s, clock);
  }
  it('tie → multiple winners', () => {
    const r = quiz.result(s)!;
    expect(r.draw).toBeUndefined();
    expect([...r.winners].sort()).toEqual(['a', 'b']);
    expect(r.summary).toMatch(/^Tied on [\d,]+ points$/);
  });
  it('final standings with shared rank', () => {
    const v = quiz.view(s, 'c');
    expect(v.phase).toBe('done');
    expect(v.question).toBeNull();
    expect(v.standings.map((x) => x.rank)).toEqual([1, 1, 3]);
    expect(v.reveal).toBeNull();
  });
  it('no answers after the end', () => {
    expect(errOf(act(s, 'a', { type: 'answer', choice: 0 }, clock.now))).toBe('Not accepting answers right now');
  });
  it('solo game has a winner', () => {
    let solo = fresh(['a'], { count: 10 });
    while (solo.phase !== 'done') {
      solo = toQuestion(solo, clock);
      solo = unwrap(answer(solo, 'a', correctOf(solo), solo.qStart), 'a');
      solo = runTick(solo, clock);
      solo = runTick(solo, clock);
    }
    const rs = quiz.result(solo)!;
    expect(rs.winners).toEqual(['a']);
    expect(rs.draw).toBeUndefined();
    expect(rs.summary).toMatch(/^Won with [\d,]+ points$/);
  });
  it('everyone left → draw', () => {
    const t = fresh(['a', 'b']);
    t.phase = 'done';
    quiz.playerLeft!(t, 'a');
    quiz.playerLeft!(t, 'b');
    expect(quiz.result(t)).toEqual({ winners: [], draw: true, summary: 'Everyone left' });
  });
});
