// Unit tests for the Quick Quiz module and its question bank. Run: npx tsx scripts/test-quiz.ts
import {
  QUIZ_CATEGORIES,
  QUIZ_TIMING,
  quiz,
  setQuizBank,
  speedPoints,
  streakBonus,
  type QuizState,
  type QuizView,
} from '../shared/games/quiz.ts';
import { QUIZ_QUESTIONS } from '../shared/games/quiz-questions.ts';
import { isError, type ActionReturn } from '../shared/games/types.ts';

let failures = 0;
const ok = (cond: unknown, msg: string) => {
  if (cond) console.log('ok -', msg);
  else {
    failures++;
    console.error('FAIL -', msg);
  }
};

/** Small deterministic PRNG so runs are reproducible. */
function rng(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

setQuizBank(QUIZ_QUESTIONS);

const unwrap = <S>(r: ActionReturn<S>, what: string): S => {
  if (isError(r)) throw new Error(`${what}: ${r.error}`);
  return r.state;
};

const T0 = 1_000_000;
const fresh = (players = ['a', 'b', 'c'], options: Record<string, string | number> = {}, seed = 1, previous?: unknown) =>
  quiz.setup({ players, options, random: rng(seed), previous });

/** Runs the next timer: returns the time it ran at. */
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
/** Runs an action at server time `now` (the module reads Date.now()); `host` is the room host. */
const realNow = Date.now;
function act(s: QuizState, id: string, a: unknown, now: number, host = 'nobody') {
  Date.now = () => now;
  try {
    return quiz.action(s, id, a as any, rng(), { hostId: host });
  } finally {
    Date.now = realNow;
  }
}
const answer = (s: QuizState, id: string, choice: number, now: number) => act(s, id, { type: 'answer', choice }, now);

// ---------- question bank integrity ----------
{
  const ids = new Set<string>();
  const texts = new Set<string>();
  let bad = 0;
  for (const q of QUIZ_QUESTIONS) {
    if (ids.has(q.id)) (bad++, console.error('  duplicate id', q.id));
    ids.add(q.id);
    const norm = q.text.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (texts.has(norm)) (bad++, console.error('  duplicate question', q.text));
    texts.add(norm);
    if (q.options.length < 2 || q.options.length > 4) (bad++, console.error('  option count', q.id));
    if (!Number.isInteger(q.answer) || q.answer < 0 || q.answer >= q.options.length) (bad++, console.error('  answer index', q.id));
    if (new Set(q.options.map((o) => o.trim().toLowerCase())).size !== q.options.length) (bad++, console.error('  duplicate options', q.id));
    if (q.options.some((o) => !o.trim()) || !q.text.trim()) (bad++, console.error('  empty text', q.id));
    if (!QUIZ_CATEGORIES.some((c) => c.id === q.category)) (bad++, console.error('  category', q.id));
    if (q.difficulty !== 'easy' && q.difficulty !== 'hard') (bad++, console.error('  difficulty', q.id));
    if (q.options.length === 2 && !(q.options.includes('True') && q.options.includes('False'))) (bad++, console.error('  2 options but not T/F', q.id));
  }
  ok(bad === 0, `question bank integrity (${QUIZ_QUESTIONS.length} questions)`);
  ok(QUIZ_QUESTIONS.length >= 380, 'about 400 questions');
  const table: string[] = [];
  for (const c of QUIZ_CATEGORIES) {
    const e = QUIZ_QUESTIONS.filter((q) => q.category === c.id && q.difficulty === 'easy').length;
    const h = QUIZ_QUESTIONS.filter((q) => q.category === c.id && q.difficulty === 'hard').length;
    table.push(`${c.id}: ${e} easy + ${h} hard`);
    ok(e + h >= 30 && e >= 15 && h >= 15, `${c.label} has enough questions (${e} easy, ${h} hard)`);
  }
  console.log('  ' + table.join(' · '));
}

// ---------- setup and options ----------
{
  const s = fresh();
  ok(s.questions.length === 10 && s.timeMs === 15000, 'defaults: 10 questions, 15s');
  ok(new Set(s.questions.map((q) => q.id)).size === s.questions.length, 'no repeated question within a game');
  ok(fresh(['a'], { count: 20, time: 10 }).questions.length === 20 && fresh(['a'], { time: 10 }).timeMs === 10000, 'count/time options');
  ok(fresh(['a'], { count: 7, time: 99 }).questions.length === 10 && fresh(['a'], { time: 99 }).timeMs === 15000, 'invalid options fall back');
  for (const c of QUIZ_CATEGORIES) {
    for (const d of ['easy', 'hard', 'mixed']) {
      const g = fresh(['a'], { count: 20, category: c.id, difficulty: d });
      const matching = g.questions.filter((q) => q.category === c.id && (d === 'mixed' || q.difficulty === d)).length;
      const avail = QUIZ_QUESTIONS.filter((q) => q.category === c.id && (d === 'mixed' || q.difficulty === d)).length;
      if (g.questions.length !== 20 || matching !== Math.min(20, avail)) ok(false, `filter ${c.id}/${d}: ${matching} matching of ${g.questions.length}`);
      if (avail < 20 && !g.notice) ok(false, `filter ${c.id}/${d} should explain the top-up`);
    }
  }
  ok(true, 'every category × difficulty filter gives 20 questions (topped up with a notice when short)');
  const sport = fresh(['a'], { count: 10, category: 'sport', difficulty: 'hard' });
  ok(sport.questions.every((q) => q.category === 'sport' && q.difficulty === 'hard') && !sport.notice, 'category + difficulty filter respected');
  ok(fresh(['a'], { category: 'nope' }).questions.length === 10, 'unknown category → mixed');
  // Option shuffling keeps the answer pointing at the right text.
  let shuffledOk = true;
  let moved = 0;
  for (let seed = 1; seed < 30; seed++) {
    for (const q of fresh(['a'], { count: 20 }, seed).questions) {
      const orig = QUIZ_QUESTIONS.find((x) => x.id === q.id)!;
      if (q.options[q.answer] !== orig.options[orig.answer]) shuffledOk = false;
      if (q.answer !== orig.answer) moved++;
      if (orig.options.length === 2 && q.options[0] !== 'True') shuffledOk = false;
    }
  }
  ok(shuffledOk, 'shuffled options keep the correct answer (true/false stays True, False)');
  ok(moved > 100, 'correct option position varies');
  // Rematch avoids the previous game's questions.
  const g1 = fresh(['a'], { count: 20 }, 3);
  const g2 = fresh(['a'], { count: 20 }, 4, g1);
  ok(!g2.questions.some((q) => g1.questions.some((p) => p.id === q.id)), 'rematch avoids previous questions');
  const c1 = fresh(['a'], { count: 20, category: 'sport' }, 5);
  const c2 = fresh(['a'], { count: 20, category: 'sport' }, 6, c1);
  const overlap = c2.questions.filter((q) => c1.questions.some((p) => p.id === q.id)).length;
  const sportCount = QUIZ_QUESTIONS.filter((q) => q.category === 'sport').length;
  ok(overlap === Math.max(0, 40 - sportCount), `small pool rematch reuses as few as possible (${overlap})`);
}

// ---------- phases via tick ----------
{
  const clock = { now: T0 };
  let s = fresh();
  ok(s.phase === 'intro' && quiz.nextTick!(s) === 0, 'starts in intro with an immediate tick');
  s = runTick(s, clock);
  ok(s.phase === 'ready' && s.deadline === T0 + QUIZ_TIMING.firstReady, 'intro → ready with countdown');
  ok(isError(quiz.tick!(s, T0 + 100, rng())), 'early tick refused');
  s = runTick(s, clock);
  ok(s.phase === 'question' && s.deadline === clock.now + 15000, 'ready → question with the time limit');
  const qAt = clock.now;
  s = runTick(s, clock);
  ok(s.phase === 'reveal' && clock.now === qAt + 15000, 'question → reveal at the deadline (nobody answered)');
  ok(Object.values(s.last!.points).every((p) => p === 0), 'no answer = 0 points');
  s = runTick(s, clock);
  ok(s.phase === 'ready' && s.index === 1 && s.deadline === clock.now + QUIZ_TIMING.ready, 'reveal → next question ready');
  while (s.phase !== 'done') s = runTick(s, clock);
  ok(s.index === 9 && quiz.nextTick!(s) === null, 'done after the last question, no more timers');
  const r = quiz.result(s);
  ok(r?.draw === true, 'all on 0 → draw');
  ok(quiz.result(fresh()) === null, 'no result mid-game');
}

// ---------- answers, validation, early reveal, scoring ----------
{
  const clock = { now: T0 };
  let s = toQuestion(fresh(), clock);
  const start = s.qStart;
  const end = s.qEnd;
  const bad = (id: string, a: unknown, msg: string) => ok(isError(act(s, id, a, start + 100)), msg);
  bad('a', { type: 'answer', choice: 4 }, 'out of range answer rejected');
  bad('a', { type: 'answer', choice: -1 }, 'negative answer rejected');
  bad('a', { type: 'answer', choice: 1.5 }, 'fractional answer rejected');
  bad('a', { type: 'answer', choice: '1' }, 'string answer rejected');
  bad('a', { type: 'dance' }, 'unknown action rejected');
  bad('a', null, 'null action rejected');
  bad('zed', { type: 'answer', choice: 0 }, 'non-player rejected');
  bad('a', { type: 'next' }, 'next during question rejected');

  s = unwrap(answer(s, 'a', correctOf(s), start), 'a answers');
  ok(isError(answer(s, 'a', wrongOf(s), start + 10)), 'second answer rejected');
  ok(!s.hurry && quiz.nextTick!(s) === end, 'not everyone answered: timer stays at the deadline');
  s = unwrap(answer(s, 'b', correctOf(s), start + (end - start) / 2), 'b answers');
  s = unwrap(answer(s, 'c', wrongOf(s), start + 1000), 'c answers');
  ok(s.hurry && quiz.nextTick!(s) === 0, 'all answered → immediate tick');
  clock.now = start + 6000;
  s = runTick(s, clock);
  ok(s.phase === 'reveal', 'early reveal when everyone answered');
  ok(s.last!.points.a === 1000, `instant correct = 1000 (${s.last!.points.a})`);
  ok(s.last!.points.b === 750, `half-time correct = 750 (${s.last!.points.b})`);
  ok(s.last!.points.c === 0 && s.players.c.streak === 0, 'wrong = 0 and resets streak');
  ok(speedPoints(0, 100, 100) === 500 && speedPoints(0, 100, 0) === 1000 && speedPoints(0, 100, 200) === 500, 'speed points range 500–1000');
  ok(isError(answer(s, 'c', 0, clock.now)), 'answer during reveal rejected');
  // view during reveal shows picks and the answer
  const v = quiz.view(s, 'a');
  ok(v.reveal?.answer === correctOf(s) && v.reveal.picks.c === wrongOf(s), 'reveal view has answer and picks');
  ok(v.reveal!.counts.reduce((x, y) => x + y, 0) === 3, 'reveal counts');
  ok(v.standings[0].id === 'a' && v.standings[0].rank === 1 && v.standings[2].id === 'c', 'standings sorted');

  // next votes
  s = unwrap(act(s, 'a', { type: 'next' }, clock.now), 'a next');
  ok(!s.hurry, 'one vote is not enough');
  s = unwrap(act(s, 'b', { type: 'next' }, clock.now), 'b next');
  s = unwrap(act(s, 'c', { type: 'next' }, clock.now), 'c next');
  ok(s.hurry && quiz.nextTick!(s) === 0, 'everyone pressed next → skip the reveal');
  s = runTick(s, clock);
  ok(s.phase === 'ready' && s.index === 1, 'skipped to the next question');
  ok(isError(answer(s, 'a', 0, clock.now)), 'answer during get-ready rejected');
  // The host alone can skip a reveal.
  s = toQuestion(s, clock);
  s = runTick(s, clock);
  s = unwrap(act(s, 'b', { type: 'next' }, clock.now, 'c'), 'b next');
  ok(!s.hurry, 'non-host next is just a vote');
  s = unwrap(act(s, 'c', { type: 'next' }, clock.now, 'c'), 'host next');
  ok(s.hurry && quiz.nextTick!(s) === 0, 'host next skips the reveal');
}

// ---------- streaks ----------
{
  ok(streakBonus(1) === 0 && streakBonus(2) === 0 && streakBonus(3) === 100 && streakBonus(4) === 200 && streakBonus(5) === 300 && streakBonus(9) === 300, 'streak bonus table');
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
  ok(JSON.stringify(got) === JSON.stringify([1000, 1000, 1100, 1200, 0, 1000]), `streak points ${got.join(',')}`);
  ok(s.players.a.score === 5300 && s.players.a.correct === 5, 'score and correct count');
}

// ---------- hidden information ----------
{
  const clock = { now: T0 };
  let s = fresh(['a', 'b', 'c']);
  const leaks = (v: QuizView, phase: string) => {
    const json = JSON.stringify(v);
    const q = s.questions[s.index];
    if (v.reveal) return ok(false, `${phase}: reveal present`);
    if (/"answer"|"pick"|"picks"|"points"/.test(json)) return ok(false, `${phase}: answer-ish key in view`);
    if (json.includes(q.id)) return ok(false, `${phase}: question id in view`);
    ok(true, `${phase}: no answer in serialized view`);
  };
  for (const id of ['a', 'b', null]) leaks(quiz.view(s, id), `intro view (${id})`);
  s = runTick(s, clock);
  const rv = quiz.view(s, 'a');
  ok(rv.question && rv.question.text === null && rv.question.options === null, 'get-ready hides the question text');
  leaks(rv, 'ready view');
  s = runTick(s, clock);
  const c = correctOf(s);
  s = unwrap(answer(s, 'a', c, clock.now + 100), 'a answers');
  s = unwrap(answer(s, 'b', wrongOf(s), clock.now + 200), 'b answers');
  const va = quiz.view(s, 'a');
  const vb = quiz.view(s, 'b');
  const vc = quiz.view(s, 'c');
  const vs = quiz.view(s, null);
  ok(va.myPick === c && vb.myPick === wrongOf(s) && vc.myPick === null && vs.myPick === null, 'only your own pick is in your view');
  ok(JSON.stringify(va.answered.sort()) === '["a","b"]', 'who answered is shared (not what)');
  for (const [v, who] of [[va, 'a'], [vb, 'b'], [vc, 'c'], [vs, 'spectator']] as const) {
    const json = JSON.stringify({ ...v, myPick: null });
    const bad = /"answer"|"picks"|"points"|"at"/.test(json) || json.includes(s.questions[s.index].id) || v.reveal !== null;
    ok(!bad, `question view for ${who} leaks no answer or picks`);
    ok(v.standings.every((x) => x.score === 0), `scores unchanged before the reveal (${who})`);
  }
  // Options in view match the question; nothing distinguishes the correct one.
  ok(JSON.stringify(vc.question!.options) === JSON.stringify(s.questions[s.index].options), 'view sends options only');
  s = unwrap(answer(s, 'c', 0, clock.now + 300), 'c');
  s = runTick(s, clock);
  ok(quiz.view(s, 'c').reveal?.answer === c, 'answer revealed in reveal phase');
  s = runTick(s, clock);
  leaks(quiz.view(s, 'a'), 'next get-ready view');
}

// ---------- join / leave / disconnect ----------
{
  const clock = { now: T0 };
  let s = toQuestion(fresh(['a', 'b']), clock);
  s = unwrap(quiz.playerJoined!(s, 'n'), 'join');
  ok(s.players.n.score === 0 && !s.eligible.includes('n'), 'newcomer joins with 0, not eligible for the current question');
  ok(isError(answer(s, 'n', 0, clock.now)), 'newcomer cannot answer the current question');
  s = unwrap(answer(s, 'a', correctOf(s), clock.now), 'a');
  s = unwrap(quiz.playerDisconnected!(s, 'b'), 'b disconnects');
  ok(s.hurry, 'disconnected player does not hold up the reveal (newcomer not counted)');
  s = unwrap(quiz.playerReconnected!(s, 'b'), 'b back');
  ok(!s.hurry, 'reconnected player is waited for again');
  s = unwrap(quiz.playerLeft!(s, 'b'), 'b leaves');
  ok(s.hurry, 'leaver no longer counted');
  s = runTick(s, clock);
  ok(s.phase === 'reveal' && quiz.view(s, 'a').standings.every((x) => x.id !== 'b'), 'leaver dropped from standings');
  s = runTick(s, clock);
  s = toQuestion(s, clock);
  ok(s.eligible.includes('n') && !s.eligible.includes('b'), 'newcomer can answer from the next question');
  s = unwrap(answer(s, 'n', correctOf(s), s.qStart), 'n answers');
  ok(!s.hurry, 'still waiting for a');
  s = unwrap(answer(s, 'a', wrongOf(s), s.qStart), 'a answers');
  ok(s.hurry, 'all present answered');
  s = runTick(s, clock);
  ok(s.players.n.score === 1000, 'newcomer scores');
  // Returning leaver gets their score back; a fully-disconnected room keeps running on timers without hurrying.
  s = unwrap(quiz.playerJoined!(s, 'b'), 'b returns');
  ok(!s.players.b.left && quiz.view(s, 'a').standings.some((x) => x.id === 'b'), 'returning player is back in the standings');
  s = runTick(s, clock);
  s = runTick(s, clock);
  for (const id of ['a', 'b', 'n']) s = unwrap(quiz.playerDisconnected!(s, id), 'away');
  ok(s.phase === 'question' && !s.hurry && quiz.nextTick!(s) === s.qEnd, 'nobody present: no early reveal, timer continues');
  ok(isError(act(s, 'b', { type: 'answer', choice: 0 }, s.qEnd + 5000)) , 'late answer rejected');
  const ans = answer(s, 'b', correctOf(s), s.qStart + 10);
  ok(!isError(ans) && !s.players.b.away, 'acting marks you present again');
}

// ---------- end of game, ties ----------
{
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
  const r = quiz.result(s)!;
  ok(r && !r.draw && r.winners.length === 2 && r.winners.includes('a') && r.winners.includes('b'), 'tie → multiple winners');
  const v = quiz.view(s, 'c');
  ok(v.phase === 'done' && v.question === null && v.standings[0].rank === 1 && v.standings[1].rank === 1 && v.standings[2].rank === 3, 'final standings with shared rank');
  ok(isError(act(s, 'a', { type: 'answer', choice: 0 }, clock.now)), 'no answers after the end');

  let solo = fresh(['a'], { count: 10 });
  while (solo.phase !== 'done') {
    solo = toQuestion(solo, clock);
    solo = unwrap(answer(solo, 'a', correctOf(solo), solo.qStart), 'a');
    solo = runTick(solo, clock);
    solo = runTick(solo, clock);
  }
  const rs = quiz.result(solo)!;
  ok(rs.winners.length === 1 && rs.winners[0] === 'a' && !rs.draw, 'solo game has a winner');
}

if (failures) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log('\nall quiz tests passed');
