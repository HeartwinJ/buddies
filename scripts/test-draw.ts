// Unit tests for the Draw & Guess module (no server). Run: npx tsx scripts/test-draw.ts
import {
  draw,
  normalizeGuess,
  judgeGuess,
  hintFor,
  maxHints,
  CHOOSE_MS,
  REVEAL_MS,
  DRAWER_AWAY_MS,
  MAX_POINTS_PER_BATCH,
  MAX_POINTS_PER_STROKE,
  MAX_POINTS_TOTAL,
  type DrawState,
  type DrawEvent,
} from '../shared/games/draw.ts';
import { EASY_WORDS, HARD_WORDS, MEDIUM_WORDS } from '../shared/games/draw-words.ts';
import { GAME_BY_ID } from '../shared/games/registry.ts';
import { isError, type ActionReturn, type GameEvent } from '../shared/games/types.ts';

let failures = 0;
const ok = (cond: unknown, msg: string) => {
  if (cond) console.log('ok -', msg);
  else {
    failures++;
    console.error('FAIL -', msg);
  }
};

// Controllable clock (the module reads Date.now()).
let clock = 1_000_000;
Date.now = () => clock;
const advance = (ms: number) => (clock += ms);

let seed = 42;
const rnd = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};

const P = ['alice', 'bob', 'carol'];
const fresh = (opts: Record<string, string | number> = {}, players = P) =>
  draw.setup({ players, options: { drawTime: 80, rounds: 2, difficulty: 'mixed', ...opts }, random: rnd });

function act(s: DrawState, pid: string, a: unknown): ActionReturn<DrawState> {
  return draw.action(s, pid, a as never, rnd);
}
function must(s: DrawState, pid: string, a: unknown): { state: DrawState; events: GameEvent[]; skipView?: boolean } {
  const r = act(s, pid, a);
  if (isError(r)) throw new Error(`${pid} ${JSON.stringify(a)}: ${r.error}`);
  return { state: r.state, events: r.events ?? [], skipView: r.skipView };
}
/** Run the timer if it is due (like the server would). */
function runTimer(s: DrawState): DrawState {
  const at = draw.nextTick!(s);
  if (at == null) throw new Error('no timer');
  if (clock < at) clock = at;
  const r = draw.tick!(s, clock, rnd);
  if (isError(r)) throw new Error(r.error);
  return r.state;
}
/** Pick the first word for the current drawer and return it. */
function pick(s: DrawState): string {
  const w = s.choices[0];
  must(s, s.drawer!, { t: 'pick', i: 0 });
  return w;
}
const guessersOf = (s: DrawState) => s.order.filter((id) => id !== s.drawer);
const viewJSON = (s: DrawState, pid: string | null) => JSON.stringify(draw.view(s, pid));

// ---------- meta + registry ----------
ok(GAME_BY_ID.draw === draw, 'registered as "draw"');
ok(draw.meta.joinMidGame && draw.meta.minPlayers === 2 && draw.meta.maxPlayers === 12, 'meta: 2–12 players, join mid-game');

// ---------- word lists ----------
{
  const all = [...EASY_WORDS, ...MEDIUM_WORDS, ...HARD_WORDS];
  ok(EASY_WORDS.length >= 140 && MEDIUM_WORDS.length >= 140 && HARD_WORDS.length >= 95, `list sizes ${EASY_WORDS.length}/${MEDIUM_WORDS.length}/${HARD_WORDS.length}`);
  ok(new Set(all).size === all.length, 'no duplicate words');
  ok(all.every((w) => /^[a-z]+([ -][a-z]+)*$/.test(w)), 'words are lowercase letters with single spaces/hyphens');
}

// ---------- normalisation + judging ----------
{
  ok(normalizeGuess('  Ice   CREAM!! ') === 'ice cream', 'normalise case, punctuation, spaces');
  ok(normalizeGuess('Crème Brûlée') === 'creme brulee', 'normalise accents');
  ok(judgeGuess('ICE-cream', 'ice cream') === 'correct', 'hyphen vs space');
  ok(judgeGuess('icecream', 'ice cream') === 'correct', 'missing space still correct');
  ok(judgeGuess('hot air balloon', 'hot-air balloon') === 'correct', 'space vs hyphen');
  ok(judgeGuess('Pénguin', 'penguin') === 'correct', 'accented guess');
  ok(judgeGuess('pengiun', 'penguin') === 'close', 'swapped letters are close');
  ok(judgeGuess('penguins', 'penguin') === 'close', 'one extra letter is close');
  ok(judgeGuess('pengu', 'penguin') === 'wrong', 'two letters off is wrong');
  ok(judgeGuess('cot', 'cat') === 'wrong', 'short words never close');
  ok(judgeGuess('', 'cat') === 'wrong' && judgeGuess('!!!', 'cat') === 'wrong', 'empty guess wrong');
  ok(hintFor('hot-air balloon', []) === '___-___ _______', 'hint keeps spaces and hyphens');
  ok(maxHints('elephant') === 2 && maxHints('cat') === 1 && maxHints('ox') === 0, 'max hints ≈ 1/3 of letters');
}

// ---------- setup + word choice ----------
{
  const s = fresh();
  ok(s.phase === 'choose' && s.drawer === 'alice' && s.round === 1, 'first drawer is seat 0, choose phase');
  ok(s.choices.length === 3 && new Set(s.choices).size === 3, 'three distinct choices');
  ok(EASY_WORDS.includes(s.choices[0]) && MEDIUM_WORDS.includes(s.choices[1]) && HARD_WORDS.includes(s.choices[2]), 'mixed = easy/medium/hard');
  const easy = fresh({ difficulty: 'easy' });
  ok(easy.choices.every((w) => EASY_WORDS.includes(w)), 'easy difficulty');
  const hard = fresh({ difficulty: 'hard' });
  ok(hard.choices.every((w) => !EASY_WORDS.includes(w)), 'hard difficulty has no easy words');
  ok(fresh({ drawTime: 999, rounds: 'x' }).drawMs === 80_000, 'bad options fall back to defaults');
  ok(draw.nextTick!(s) === clock + CHOOSE_MS, 'choose timer = 15 s');
  ok(isError(act(s, 'bob', { t: 'pick', i: 0 })), 'only the drawer picks');
  ok(isError(act(s, 'alice', { t: 'pick', i: 3 })) && isError(act(s, 'alice', { t: 'pick', i: '0' })), 'bad pick index rejected');
  ok(draw.view(s, 'alice').choices?.length === 3, 'drawer sees choices');
  ok(draw.view(s, 'bob').choices === null && !s.choices.some((w) => viewJSON(s, 'bob').includes(`"${w}"`)), 'guessers never see choices');
  ok(isError(act(s, 'bob', { t: 'guess', text: 'x' })), 'no guessing while choosing');
  const w = s.choices[1];
  must(s, 'alice', { t: 'pick', i: 1 });
  ok(s.phase === 'draw' && s.word === w && s.deadline === clock + 80_000, 'pick starts drawing with the round timer');
}
{
  // auto-pick on timeout
  const s = fresh();
  const choices = [...s.choices];
  runTimer(s);
  ok(s.phase === 'draw' && choices.includes(s.word!), 'auto-pick after 15 s');
}

// ---------- guessing, privacy, scoring ----------
{
  const s = fresh();
  s.choices[0] = 'penguin';
  const word = pick(s);
  const v = draw.view(s, 'bob');
  ok(v.word === null && v.hint === hintFor(word, []), 'guesser sees only the hint');
  ok(draw.view(s, 'alice').word === word, 'drawer sees the word');
  for (const pid of ['bob', 'carol', null]) ok(!viewJSON(s, pid).includes(word), `view for ${pid} does not leak the word`);
  ok(isError(act(s, 'alice', { t: 'guess', text: word })), 'drawer cannot guess');

  must(s, 'bob', { t: 'guess', text: 'definitely not it' });
  ok(s.feed.at(-1)?.kind === 'guess', 'wrong guess goes to the feed');
  ok(viewJSON(s, 'carol').includes('definitely not it'), 'wrong guesses are public');
  ok(isError(act(s, 'bob', { t: 'guess', text: 'again' })), 'guess rate limit');
  advance(1000);

  // close guess (only for words ≥5 letters)
  const closeWord = 'Pengiun';
  {
    must(s, 'bob', { t: 'guess', text: closeWord });
    ok(draw.view(s, 'bob').feed.some((e) => e.kind === 'close'), 'close guess visible to the guesser');
    ok(!draw.view(s, 'carol').feed.some((e) => e.kind === 'close') && !viewJSON(s, 'carol').includes(closeWord), 'close guess hidden from others');
    ok(!viewJSON(s, 'alice').includes(closeWord), 'close guess hidden from the drawer');
    advance(1000);
  }

  // correct guess by bob 10 s into the turn
  clock = s.drawStart! + 10_000;
  must(s, 'bob', { t: 'guess', text: `  ${word.toUpperCase()} ` });
  const expectBob = Math.round(50 + 50 * (70 / 80)) + 10;
  ok(s.scores.bob === expectBob, `fast first guess scores ${expectBob} (got ${s.scores.bob})`);
  ok(s.scores.alice === 25, 'drawer scores per correct guesser');
  ok(s.feed.at(-1)?.kind === 'correct' && !JSON.stringify(s.feed.at(-1)).includes(word), 'correct guess shown without the word');
  ok(draw.view(s, 'bob').word === word, 'guesser who got it sees the word');
  ok(!viewJSON(s, 'carol').includes(word), 'others still do not see the word');
  ok(isError(act(s, 'bob', { t: 'guess', text: 'more' })), 'cannot guess after getting it');
  ok(s.phase === 'draw', 'turn continues while someone still guesses');

  clock = s.drawStart! + 60_000;
  must(s, 'carol', { t: 'guess', text: word });
  const expectCarol = Math.round(50 + 50 * (20 / 80));
  ok(s.scores.carol === expectCarol, `slower guess scores ${expectCarol}, no first bonus`);
  ok(s.scores.alice === 50, 'drawer +25 per guesser');
  ok(s.phase === 'reveal' && s.revealReason === 'all', 'turn ends when everyone guessed');
  ok(s.turnPoints.bob === expectBob && s.turnPoints.alice === 50, 'per-turn points kept for the reveal');
  ok(draw.view(s, 'carol').word === word && draw.view(s, null).word === word, 'reveal shows the word to everyone');
  ok(draw.nextTick!(s) === clock + REVEAL_MS, 'reveal lasts 5 s');
  runTimer(s);
  ok(s.phase === 'choose' && s.drawer === 'bob' && s.strokes.length === 0 && s.guessed.length === 0, 'next drawer after the reveal');
}

// ---------- hints + timer end ----------
{
  const s = fresh();
  s.choices = ['watermelon', 'cat', 'dog'];
  must(s, 'alice', { t: 'pick', i: 0 });
  const start = s.drawStart!;
  ok(draw.nextTick!(s) === start + 40_000, 'first hint at 50%');
  runTimer(s);
  ok(s.revealed.length === 2 && s.phase === 'draw', '50%: half the hint letters (2 of 3)');
  ok(draw.view(s, 'bob').hint!.replace(/_/g, '').length === 2, 'hint shows revealed letters');
  ok(draw.nextTick!(s) === start + 60_000, 'second hint at 75%');
  runTimer(s);
  ok(s.revealed.length === 3, '75%: all hint letters (never more than 1/3)');
  ok(!viewJSON(s, 'bob').includes('watermelon'), 'hints do not leak the word');
  ok(draw.nextTick!(s) === start + 80_000, 'then the round deadline');
  runTimer(s);
  ok(s.phase === 'reveal' && s.revealReason === 'time', 'timer ends the turn');
  ok(s.scores.alice === 0, 'no points when nobody guessed');
}

// ---------- rounds + game end + podium ----------
{
  const s = fresh({ rounds: 2 }, ['a', 'b']);
  const drawers: string[] = [];
  let turns = 0;
  while (s.phase !== 'over' && turns < 10) {
    drawers.push(s.drawer!);
    const w = pick(s);
    const g = guessersOf(s)[0];
    clock = s.drawStart! + 1000;
    must(s, g, { t: 'guess', text: w });
    ok(s.phase === 'reveal', `turn ${turns + 1} revealed`);
    runTimer(s);
    turns++;
  }
  ok(turns === 4 && drawers.join(',') === 'a,b,a,b', `each player draws twice (${drawers.join(',')})`);
  ok(s.phase === 'over' && draw.nextTick!(s) === null, 'game over, no timer');
  const res = draw.result(s);
  ok(res?.draw === true, 'equal scores → draw');
  const s2 = fresh({ rounds: 1 }, ['a', 'b']);
  const w2 = pick(s2);
  clock = s2.drawStart! + 1000;
  must(s2, 'b', { t: 'guess', text: w2 });
  runTimer(s2); // reveal → b draws
  pick(s2);
  runTimer(s2); // hint / deadline …
  while (s2.phase === 'draw') runTimer(s2);
  runTimer(s2); // reveal → over
  const r2 = draw.result(s2);
  ok(s2.phase === 'over' && r2 && !r2.draw && r2.winners.length === 1 && r2.winners[0] === 'b', 'highest score wins');
  const s3 = fresh({ rounds: 1 }, ['a', 'b', 'c']);
  s3.phase = 'over';
  s3.scores = { a: 100, b: 100, c: 20 };
  const r3 = draw.result(s3)!;
  ok(r3.winners.length === 2 && !r3.draw, 'ties → multiple winners');
  ok(isError(act(s3, 'a', { t: 'guess', text: 'x' })), 'no actions after the game');
}

// ---------- join / leave mid-game ----------
{
  const s = fresh({ rounds: 1 });
  pick(s);
  draw.playerJoined!(s, 'dave');
  ok(s.order.at(-1) === 'dave' && s.scores.dave === 0, 'joiner added to the drawing order with 0 points');
  ok(!draw.playerJoined!(s, 'dave') || s.order.filter((x) => x === 'dave').length === 1, 'join is idempotent');
  advance(1000);
  must(s, 'dave', { t: 'guess', text: 'nope' });
  ok(s.feed.at(-1)?.kind === 'guess', 'joiner can guess right away');
  // bob leaves (before the current drawer's turn index? no, after) — carol + dave remain to guess
  draw.playerLeft!(s, 'bob');
  ok(!s.order.includes('bob') && s.phase === 'draw', 'guesser leaving keeps the turn going');
  const w = s.word!;
  clock = s.drawStart! + 5000;
  must(s, 'carol', { t: 'guess', text: w });
  ok(s.phase === 'draw', 'still waiting for dave');
  draw.playerLeft!(s, 'dave');
  ok(s.phase === 'reveal' && s.revealReason === 'all', 'last missing guesser leaving ends the turn');
  draw.playerJoined!(s, 'dave');
  runTimer(s);
  ok(s.drawer === 'carol', 'next drawer is carol');
  runTimer(s); // auto-pick
  ok(s.phase === 'draw', 'auto-picked');
  // drawer leaves → reveal, next is dave
  draw.playerLeft!(s, 'carol');
  ok(s.phase === 'reveal' && s.revealReason === 'left', 'drawer leaving ends the turn');
  ok(draw.view(s, 'alice').word === s.word, 'word revealed after the drawer left');
  runTimer(s);
  ok(s.drawer === 'dave' && s.phase === 'choose', 'then the next player draws (dave, who joined late)');
  draw.playerLeft!(s, 'dave');
  ok(s.phase === 'over', 'fewer than 2 players → game over');
  const r = draw.result(s)!;
  ok(r.winners.includes('alice') && r.winners.length === 1, 'remaining player wins with current scores');
}

// ---------- disconnects ----------
{
  const s = fresh();
  pick(s);
  draw.playerDisconnected!(s, 'alice');
  ok(s.away.includes('alice') && s.drawerAwaySince === clock, 'drawer marked away');
  ok(draw.nextTick!(s) === clock + DRAWER_AWAY_MS, 'grace timer for an away drawer');
  must(s, 'alice', { t: 'sync' });
  ok(!s.away.includes('alice') && s.drawerAwaySince === null, 'sync/hello marks the drawer back');
  draw.playerDisconnected!(s, 'alice');
  runTimer(s);
  ok(s.phase === 'reveal' && s.revealReason === 'away', 'drawer away too long ends the turn');
  draw.playerDisconnected!(s, 'bob');
  runTimer(s);
  ok(s.drawer === 'carol', 'away players are skipped as drawers');
  const w = pick(s);
  clock = s.drawStart! + 1000;
  must(s, 'alice', { t: 'guess', text: w });
  ok(s.phase === 'reveal', 'away guessers do not block "everyone guessed"');
}

// ---------- strokes ----------
{
  const s = fresh();
  ok(isError(act(s, 'alice', { t: 'start', id: 1, c: 0, s: 1, p: [10, 10] })), 'no drawing while choosing');
  pick(s);
  ok(isError(act(s, 'bob', { t: 'start', id: 1, c: 0, s: 1, p: [10, 10] })), 'only the drawer draws');
  let r = must(s, 'alice', { t: 'start', id: 1, c: 2, s: 1, p: [10.4, 9999] });
  ok(r.skipView === true && r.events[0]?.to === 'others', 'start relayed to others with skipView');
  ok(s.strokes[0].p[0] === 10 && s.strokes[0].p[1] === 600, 'coords rounded + clamped');
  ok(isError(act(s, 'alice', { t: 'start', id: 1, c: 2, s: 1, p: [1, 1] })), 'duplicate stroke id rejected');
  ok(isError(act(s, 'alice', { t: 'start', id: 2, c: 12, s: 1, p: [1, 1] })), 'bad colour rejected');
  ok(isError(act(s, 'alice', { t: 'start', id: 2, c: 0, s: 4, p: [1, 1] })), 'bad size rejected');
  ok(isError(act(s, 'alice', { t: 'start', id: 2, c: 0, s: 0, p: [NaN, 1] })), 'NaN rejected');
  ok(isError(act(s, 'alice', { t: 'pts', id: 1, from: 1, p: [1, Infinity] })), 'Infinity rejected');
  ok(isError(act(s, 'alice', { t: 'pts', id: 1, from: 1, p: [1, 2, 3] })), 'odd point array rejected');
  ok(isError(act(s, 'alice', { t: 'pts', id: 1, from: 1, p: new Array((MAX_POINTS_PER_BATCH + 1) * 2).fill(5) })), 'oversized batch rejected');
  ok(isError(act(s, 'alice', { t: 'pts', id: 1, from: 1, p: 'abc' })), 'non-array rejected');
  r = must(s, 'alice', { t: 'pts', id: 1, from: 1, p: [20, 20, 30, 30] });
  ok(s.strokes[0].p.length === 6 && (r.events[0].data as DrawEvent).t === 'pts', 'points appended + relayed');
  must(s, 'alice', { t: 'pts', id: 1, from: 2, p: [31, 31] });
  ok(s.strokes[0].p.length === 6 && s.strokes[0].p[4] === 31, 'resend from an index replaces the tail');
  must(s, 'alice', { t: 'end', id: 1, p: [10, 600, 20, 20, 31, 31, 40, 40] });
  ok(s.strokes[0].done && s.strokes[0].p.length === 8 && s.totalPoints === 4, 'end stores the full stroke');
  ok(isError(act(s, 'alice', { t: 'pts', id: 1, from: 4, p: [1, 1] })), 'no points after end');
  ok(!viewJSON(s, 'bob').includes('"strokes"'), 'views do not carry strokes');
  r = must(s, 'bob', { t: 'sync' });
  const sync = r.events[0];
  ok(sync.to === 'bob' && (sync.data as DrawEvent).t === 'sync' && (sync.data as { strokes: unknown[] }).strokes.length === 1, 'sync sends the drawing to the requester');
  ok(r.skipView === true, 'sync skips views');
  const rev = s.drawRev;
  must(s, 'alice', { t: 'start', id: 2, c: -1, s: 3, p: [5, 5] });
  must(s, 'alice', { t: 'undo' });
  ok(s.strokes.length === 1 && s.drawRev === rev + 2 && s.totalPoints === 4, 'eraser stroke + undo');
  must(s, 'alice', { t: 'clear' });
  ok(s.strokes.length === 0 && s.totalPoints === 0, 'clear');
  ok(isError(act(s, 'alice', { t: 'undo' })), 'undo on empty canvas rejected');

  // per-stroke cap
  must(s, 'alice', { t: 'start', id: 3, c: 0, s: 0, p: [1, 1] });
  let from = 1;
  for (let i = 0; i < 10; i++) {
    const n = MAX_POINTS_PER_BATCH;
    const res = act(s, 'alice', { t: 'pts', id: 3, from, p: new Array(n * 2).fill(7) });
    if (isError(res)) break;
    from += n;
  }
  ok(s.strokes[0].p.length / 2 === MAX_POINTS_PER_STROKE, `stroke capped at ${MAX_POINTS_PER_STROKE} points`);
  must(s, 'alice', { t: 'end', id: 3, p: new Array(MAX_POINTS_PER_STROKE * 2).fill(3) });
  ok(isError(act(s, 'alice', { t: 'end', id: 4, p: new Array((MAX_POINTS_PER_STROKE + 1) * 2).fill(3) })), 'oversized end rejected');

  // total cap
  let id = 10;
  while (s.totalPoints + MAX_POINTS_PER_STROKE <= MAX_POINTS_TOTAL) {
    must(s, 'alice', { t: 'start', id, c: 0, s: 0, p: [1, 1] });
    must(s, 'alice', { t: 'end', id, p: new Array(MAX_POINTS_PER_STROKE * 2).fill(3) });
    id++;
  }
  must(s, 'alice', { t: 'start', id, c: 0, s: 0, p: [1, 1] });
  must(s, 'alice', { t: 'end', id, p: new Array(MAX_POINTS_PER_STROKE * 2).fill(3) });
  ok(s.totalPoints === MAX_POINTS_TOTAL, `total capped at ${MAX_POINTS_TOTAL} points (got ${s.totalPoints})`);
  ok(isError(act(s, 'alice', { t: 'start', id: id + 1, c: 0, s: 0, p: [1, 1] })), 'canvas full → new strokes rejected');
  // new turn resets the drawing
  for (const g of guessersOf(s)) {
    advance(400);
    must(s, g, { t: 'guess', text: s.word! });
  }
  runTimer(s);
  ok(s.strokes.length === 0 && s.totalPoints === 0 && s.drawRev === 0, 'drawing reset for the next turn');
  ok(isError(act(s, 'bob', { t: 'unknown' })) && isError(act(s, 'bob', null)), 'unknown actions rejected');
}

// ---------- the word never leaks: fuzz many turns ----------
{
  const s = fresh({ rounds: 3 }, ['a', 'b', 'c', 'd']);
  let checked = 0;
  for (let step = 0; step < 200 && s.phase !== 'over'; step++) {
    const secret = s.word;
    if (s.phase === 'choose') {
      for (const pid of ['b', 'c', 'd', 'a', null]) {
        if (pid === s.drawer) continue;
        const j = viewJSON(s, pid);
        ok(!s.choices.some((w) => j.includes(`"${w}"`)), `choose: choices hidden from ${pid}`), checked++;
      }
    }
    if (s.phase === 'draw' && secret) {
      for (const pid of ['a', 'b', 'c', 'd', null]) {
        const j = viewJSON(s, pid);
        const allowed = pid === s.drawer || (pid && s.guessed.includes(pid));
        if (!allowed && j.includes(`"${secret}"`)) ok(false, `draw: word leaked to ${pid}`);
        checked++;
      }
      // someone random guesses
      const g = guessersOf(s).filter((id) => !s.guessed.includes(id));
      if (g.length && rnd() < 0.5) {
        advance(500);
        must(s, g[0], { t: 'guess', text: rnd() < 0.5 ? secret : 'zzz' });
        continue;
      }
    }
    if (s.phase === 'choose' && rnd() < 0.5) {
      pick(s);
      continue;
    }
    const r = draw.tick!(s, (clock = draw.nextTick!(s) ?? clock), rnd);
    if (isError(r)) throw new Error(r.error);
  }
  ok(s.phase === 'over' && checked > 50, `fuzzed ${checked} views without leaks; game finished`);
}

if (failures) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log('\nall draw tests passed');
