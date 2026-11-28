import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import {
  draw,
  editDistance,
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
} from './draw.ts';
import { EASY_WORDS, HARD_WORDS, MEDIUM_WORDS } from './draw-words.ts';
import { GAME_BY_ID } from './registry.ts';
import { isError, type ActionReturn, type GameEvent } from './types.ts';

// Controllable clock (the module reads Date.now()).
let clock = 1_000_000;
const advance = (ms: number) => (clock += ms);
beforeAll(() => {
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
});
afterAll(() => {
  vi.restoreAllMocks();
});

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
const errOf = (r: ActionReturn<DrawState>) => (isError(r) ? r.error : null);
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

describe('meta + registry', () => {
  it('registered as "draw"', () => {
    expect(GAME_BY_ID.draw).toBe(draw);
  });
  it('meta: 2–12 players, join mid-game', () => {
    expect(draw.meta.joinMidGame).toBe(true);
    expect(draw.meta.minPlayers).toBe(2);
    expect(draw.meta.maxPlayers).toBe(12);
  });
});

describe('word lists', () => {
  const all = [...EASY_WORDS, ...MEDIUM_WORDS, ...HARD_WORDS];
  it('list sizes', () => {
    expect(EASY_WORDS.length).toBeGreaterThanOrEqual(140);
    expect(MEDIUM_WORDS.length).toBeGreaterThanOrEqual(140);
    expect(HARD_WORDS.length).toBeGreaterThanOrEqual(95);
  });
  it('no duplicate words', () => {
    expect(new Set(all).size).toBe(all.length);
  });
  it('words are lowercase letters with single spaces/hyphens', () => {
    expect(all.filter((w) => !/^[a-z]+([ -][a-z]+)*$/.test(w))).toEqual([]);
  });
});

describe('normalisation + judging', () => {
  it('normalise case, punctuation, spaces', () => {
    expect(normalizeGuess('  Ice   CREAM!! ')).toBe('ice cream');
  });
  it('normalise accents', () => {
    expect(normalizeGuess('Crème Brûlée')).toBe('creme brulee');
  });
  it('normalise nullish input', () => {
    expect(normalizeGuess(undefined as unknown as string)).toBe('');
  });
  it('hyphen vs space', () => {
    expect(judgeGuess('ICE-cream', 'ice cream')).toBe('correct');
  });
  it('missing space still correct', () => {
    expect(judgeGuess('icecream', 'ice cream')).toBe('correct');
  });
  it('space vs hyphen', () => {
    expect(judgeGuess('hot air balloon', 'hot-air balloon')).toBe('correct');
  });
  it('accented guess', () => {
    expect(judgeGuess('Pénguin', 'penguin')).toBe('correct');
  });
  it('swapped letters are close', () => {
    expect(judgeGuess('pengiun', 'penguin')).toBe('close');
  });
  it('one extra letter is close', () => {
    expect(judgeGuess('penguins', 'penguin')).toBe('close');
  });
  it('two letters off is wrong', () => {
    expect(judgeGuess('pengu', 'penguin')).toBe('wrong');
  });
  it('short words never close', () => {
    expect(judgeGuess('cot', 'cat')).toBe('wrong');
  });
  it('empty guess wrong', () => {
    expect(judgeGuess('', 'cat')).toBe('wrong');
    expect(judgeGuess('!!!', 'cat')).toBe('wrong');
  });
  it('edit distance', () => {
    expect(editDistance('abc', 'abc')).toBe(0);
    expect(editDistance('abcd', 'abdc')).toBe(1);
    expect(editDistance('kitten', 'sitting')).toBe(3);
    expect(editDistance('a', 'abcdef')).toBe(3);
  });
  it('hint keeps spaces and hyphens', () => {
    expect(hintFor('hot-air balloon', [])).toBe('___-___ _______');
    expect(hintFor('cat', [1])).toBe('_a_');
  });
  it('max hints ≈ 1/3 of letters', () => {
    expect(maxHints('elephant')).toBe(2);
    expect(maxHints('cat')).toBe(1);
    expect(maxHints('ox')).toBe(0);
  });
});

describe('setup + word choice', () => {
  let s: DrawState;
  beforeAll(() => {
    s = fresh();
  });
  it('first drawer is seat 0, choose phase', () => {
    expect(s.phase).toBe('choose');
    expect(s.drawer).toBe('alice');
    expect(s.round).toBe(1);
    expect(s.turnId).toBe(1);
  });
  it('three distinct choices', () => {
    expect(s.choices).toHaveLength(3);
    expect(new Set(s.choices).size).toBe(3);
  });
  it('mixed = easy/medium/hard', () => {
    expect(EASY_WORDS).toContain(s.choices[0]);
    expect(MEDIUM_WORDS).toContain(s.choices[1]);
    expect(HARD_WORDS).toContain(s.choices[2]);
  });
  it('easy difficulty', () => {
    const easy = fresh({ difficulty: 'easy' });
    for (const w of easy.choices) expect(EASY_WORDS).toContain(w);
  });
  it('hard difficulty has no easy words', () => {
    const hard = fresh({ difficulty: 'hard' });
    for (const w of hard.choices) expect(EASY_WORDS).not.toContain(w);
    expect(MEDIUM_WORDS).toContain(hard.choices[0]);
    expect(HARD_WORDS).toContain(hard.choices[1]);
  });
  it('bad options fall back to defaults', () => {
    const b = fresh({ drawTime: 999, rounds: 'x', difficulty: 'weird' });
    expect(b.drawMs).toBe(80_000);
    expect(b.rounds).toBe(2);
    expect(b.difficulty).toBe('mixed');
  });
  it('options are honoured', () => {
    const b = fresh({ drawTime: 120, rounds: 3, difficulty: 'easy' });
    expect(b.drawMs).toBe(120_000);
    expect(b.rounds).toBe(3);
  });
  it('choose timer = 15 s', () => {
    expect(draw.nextTick!(s)).toBe(clock + CHOOSE_MS);
  });
  it('only the drawer picks', () => {
    expect(errOf(act(s, 'bob', { t: 'pick', i: 0 }))).toBe('Not your turn to pick');
  });
  it('bad pick index rejected', () => {
    expect(errOf(act(s, 'alice', { t: 'pick', i: 3 }))).toBe('Bad choice');
    expect(errOf(act(s, 'alice', { t: 'pick', i: '0' }))).toBe('Bad choice');
  });
  it('drawer sees choices', () => {
    expect(draw.view(s, 'alice').choices).toHaveLength(3);
  });
  it('guessers never see choices', () => {
    expect(draw.view(s, 'bob').choices).toBeNull();
    expect(draw.view(s, null).choices).toBeNull();
    for (const w of s.choices) {
      expect(viewJSON(s, 'bob')).not.toContain(`"${w}"`);
      expect(viewJSON(s, null)).not.toContain(`"${w}"`);
    }
  });
  it('no guessing while choosing', () => {
    expect(errOf(act(s, 'bob', { t: 'guess', text: 'x' }))).toBe('No guessing right now');
  });
  it('watchers cannot act', () => {
    expect(errOf(act(s, 'stranger', { t: 'guess', text: 'x' }))).toBe('You are watching this game');
  });
  it('choose timer does nothing before the deadline', () => {
    draw.tick!(s, clock + 1, rnd);
    expect(s.phase).toBe('choose');
  });
  it('pick starts drawing with the round timer', () => {
    const w = s.choices[1];
    must(s, 'alice', { t: 'pick', i: 1 });
    expect(s.phase).toBe('draw');
    expect(s.word).toBe(w);
    expect(s.deadline).toBe(clock + 80_000);
    expect(s.feed.at(-1)).toMatchObject({ kind: 'drawing', by: 'alice' });
    expect(s.usedWords).toEqual([w]);
  });
  it('picking again is not allowed once drawing', () => {
    expect(errOf(act(s, 'alice', { t: 'pick', i: 0 }))).toBe('Not your turn to pick');
  });
  it('auto-pick after 15 s', () => {
    const t = fresh();
    const choices = [...t.choices];
    runTimer(t);
    expect(t.phase).toBe('draw');
    expect(choices).toContain(t.word);
  });
  it('used words are avoided until the list runs out', () => {
    const t = fresh({ difficulty: 'easy' });
    t.usedWords = EASY_WORDS.filter((w) => w !== 'apple');
    t.phase = 'reveal';
    t.deadline = clock;
    runTimer(t);
    expect(t.choices[0]).toBe('apple');
    // apple is then used too → the whole list is available again for the other two picks
    for (const w of t.choices) expect(EASY_WORDS).toContain(w);
  });
});

describe('guessing, privacy, scoring', () => {
  let s: DrawState;
  let word = '';
  let expectBob = 0;
  beforeAll(() => {
    s = fresh();
    s.choices[0] = 'penguin';
    word = pick(s);
  });
  it('guesser sees only the hint', () => {
    const v = draw.view(s, 'bob');
    expect(v.word).toBeNull();
    expect(v.hint).toBe(hintFor(word, []));
  });
  it('drawer sees the word', () => {
    expect(draw.view(s, 'alice').word).toBe(word);
  });
  it.each(['bob', 'carol', null])('view for %s does not leak the word', (pid) => {
    expect(viewJSON(s, pid)).not.toContain(word);
  });
  it('drawer cannot guess', () => {
    expect(errOf(act(s, 'alice', { t: 'guess', text: word }))).toBe('You are drawing');
  });
  it('malformed guesses rejected', () => {
    expect(errOf(act(s, 'bob', { t: 'guess', text: 42 }))).toBe('Bad guess');
    expect(errOf(act(s, 'bob', { t: 'guess', text: '   ' }))).toBe('Type a guess');
  });
  it('wrong guess goes to the feed', () => {
    must(s, 'bob', { t: 'guess', text: 'definitely not it' });
    expect(s.feed.at(-1)?.kind).toBe('guess');
  });
  it('wrong guesses are public', () => {
    expect(viewJSON(s, 'carol')).toContain('definitely not it');
    expect(viewJSON(s, null)).toContain('definitely not it');
  });
  it('guess rate limit', () => {
    expect(errOf(act(s, 'bob', { t: 'guess', text: 'again' }))).toBe('Slow down a little');
    advance(1000);
  });
  it('guesses are trimmed and truncated', () => {
    must(s, 'carol', { t: 'guess', text: '  a   b ' + 'x'.repeat(100) });
    const e = s.feed.at(-1) as { text: string };
    expect(e.text.startsWith('a b x')).toBe(true);
    expect(e.text).toHaveLength(60);
    advance(1000);
  });
  const closeWord = 'Pengiun';
  it('close guess visible to the guesser', () => {
    must(s, 'bob', { t: 'guess', text: closeWord });
    expect(draw.view(s, 'bob').feed.some((e) => e.kind === 'close')).toBe(true);
  });
  it('close guess hidden from others', () => {
    expect(draw.view(s, 'carol').feed.some((e) => e.kind === 'close')).toBe(false);
    expect(viewJSON(s, 'carol')).not.toContain(closeWord);
    expect(viewJSON(s, null)).not.toContain(closeWord);
  });
  it('close guess hidden from the drawer', () => {
    expect(viewJSON(s, 'alice')).not.toContain(closeWord);
    advance(1000);
  });
  it('fast first guess scores with the first bonus', () => {
    clock = s.drawStart! + 10_000;
    must(s, 'bob', { t: 'guess', text: `  ${word.toUpperCase()} ` });
    expectBob = Math.round(50 + 50 * (70 / 80)) + 10;
    expect(s.scores.bob).toBe(expectBob);
  });
  it('drawer scores per correct guesser', () => {
    expect(s.scores.alice).toBe(25);
  });
  it('correct guess shown without the word', () => {
    expect(s.feed.at(-1)?.kind).toBe('correct');
    expect(JSON.stringify(s.feed.at(-1))).not.toContain(word);
  });
  it('guesser who got it sees the word', () => {
    expect(draw.view(s, 'bob').word).toBe(word);
  });
  it('others still do not see the word', () => {
    expect(viewJSON(s, 'carol')).not.toContain(word);
    expect(viewJSON(s, null)).not.toContain(word);
  });
  it('cannot guess after getting it', () => {
    expect(errOf(act(s, 'bob', { t: 'guess', text: 'more' }))).toBe('You already got it');
  });
  it('turn continues while someone still guesses', () => {
    expect(s.phase).toBe('draw');
  });
  it('slower guess scores less, no first bonus', () => {
    clock = s.drawStart! + 60_000;
    must(s, 'carol', { t: 'guess', text: word });
    expect(s.scores.carol).toBe(Math.round(50 + 50 * (20 / 80)));
  });
  it('drawer +25 per guesser', () => {
    expect(s.scores.alice).toBe(50);
  });
  it('turn ends when everyone guessed', () => {
    expect(s.phase).toBe('reveal');
    expect(s.revealReason).toBe('all');
    expect(s.feed.at(-1)).toMatchObject({ kind: 'word', word });
  });
  it('per-turn points kept for the reveal', () => {
    expect(s.turnPoints.bob).toBe(expectBob);
    expect(s.turnPoints.alice).toBe(50);
  });
  it('reveal shows the word to everyone', () => {
    expect(draw.view(s, 'carol').word).toBe(word);
    expect(draw.view(s, null).word).toBe(word);
    expect(draw.view(s, 'carol').hint).toBeNull();
  });
  it('reveal lasts 5 s', () => {
    expect(draw.nextTick!(s)).toBe(clock + REVEAL_MS);
    draw.tick!(s, clock + 1, rnd);
    expect(s.phase).toBe('reveal');
  });
  it('next drawer after the reveal', () => {
    runTimer(s);
    expect(s.phase).toBe('choose');
    expect(s.drawer).toBe('bob');
    expect(s.strokes).toHaveLength(0);
    expect(s.guessed).toHaveLength(0);
  });
});

describe('hints + timer end', () => {
  let s: DrawState;
  let start = 0;
  beforeAll(() => {
    s = fresh();
    s.choices = ['watermelon', 'cat', 'dog'];
    must(s, 'alice', { t: 'pick', i: 0 });
    start = s.drawStart!;
  });
  it('first hint at 50%', () => {
    expect(draw.nextTick!(s)).toBe(start + 40_000);
  });
  it('no hints before 50%', () => {
    draw.tick!(s, start + 10_000, rnd);
    expect(s.revealed).toHaveLength(0);
  });
  it('50%: half the hint letters (2 of 3)', () => {
    runTimer(s);
    expect(s.revealed).toHaveLength(2);
    expect(s.phase).toBe('draw');
  });
  it('hint shows revealed letters', () => {
    expect(draw.view(s, 'bob').hint!.replace(/_/g, '')).toHaveLength(2);
  });
  it('second hint at 75%', () => {
    expect(draw.nextTick!(s)).toBe(start + 60_000);
  });
  it('75%: all hint letters (never more than 1/3)', () => {
    runTimer(s);
    expect(s.revealed).toHaveLength(3);
  });
  it('hints do not leak the word', () => {
    expect(viewJSON(s, 'bob')).not.toContain('watermelon');
  });
  it('then the round deadline', () => {
    expect(draw.nextTick!(s)).toBe(start + 80_000);
  });
  it('timer ends the turn', () => {
    runTimer(s);
    expect(s.phase).toBe('reveal');
    expect(s.revealReason).toBe('time');
  });
  it('no points when nobody guessed', () => {
    expect(s.scores.alice).toBe(0);
  });
});

describe('rounds + game end + podium', () => {
  it('each player draws twice; game over, no timer; equal scores → draw', () => {
    const s = fresh({ rounds: 2 }, ['a', 'b']);
    const drawers: string[] = [];
    let turns = 0;
    while (s.phase !== 'over' && turns < 10) {
      drawers.push(s.drawer!);
      const w = pick(s);
      const g = guessersOf(s)[0];
      clock = s.drawStart! + 1000;
      must(s, g, { t: 'guess', text: w });
      // turn N revealed
      expect(s.phase).toBe('reveal');
      runTimer(s);
      turns++;
    }
    expect(turns).toBe(4);
    expect(drawers).toEqual(['a', 'b', 'a', 'b']);
    expect(s.phase).toBe('over');
    expect(draw.nextTick!(s)).toBeNull();
    expect(draw.result(s)?.draw).toBe(true);
    expect(draw.result(s)?.summary).toMatch(/^Everyone tied with \d+ points$/);
  });
  it('highest score wins', () => {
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
    expect(s2.phase).toBe('over');
    expect(r2?.draw).toBeUndefined();
    expect(r2?.winners).toEqual(['b']);
  });
  it('ties → multiple winners', () => {
    const s3 = fresh({ rounds: 1 }, ['a', 'b', 'c']);
    s3.phase = 'over';
    s3.scores = { a: 100, b: 100, c: 20 };
    const r3 = draw.result(s3)!;
    expect(r3.winners).toEqual(['a', 'b']);
    expect(r3.draw).toBeUndefined();
    expect(r3.summary).toBe('100 points');
    // no actions after the game
    expect(errOf(act(s3, 'a', { t: 'guess', text: 'x' }))).toBe('The game is over');
  });
  it('no result mid-game', () => {
    expect(draw.result(fresh())).toBeNull();
  });
  it('everyone left → draw', () => {
    const s = fresh();
    s.phase = 'over';
    s.order = [];
    expect(draw.result(s)).toEqual({ winners: [], draw: true, summary: 'Everyone left' });
  });
  it('tick does nothing once over', () => {
    const s = fresh();
    s.phase = 'over';
    expect(draw.tick!(s, clock, rnd)).toEqual({ state: s });
    expect(draw.nextTick!(s)).toBeNull();
  });
});

describe('join / leave mid-game', () => {
  let s: DrawState;
  beforeAll(() => {
    s = fresh({ rounds: 1 });
    pick(s);
  });
  it('joiner added to the drawing order with 0 points', () => {
    draw.playerJoined!(s, 'dave');
    expect(s.order.at(-1)).toBe('dave');
    expect(s.scores.dave).toBe(0);
  });
  it('join is idempotent', () => {
    draw.playerJoined!(s, 'dave');
    expect(s.order.filter((x) => x === 'dave')).toHaveLength(1);
  });
  it('joiner can guess right away', () => {
    advance(1000);
    must(s, 'dave', { t: 'guess', text: 'nope' });
    expect(s.feed.at(-1)?.kind).toBe('guess');
  });
  it('guesser leaving keeps the turn going', () => {
    draw.playerLeft!(s, 'bob');
    expect(s.order).not.toContain('bob');
    expect(s.phase).toBe('draw');
  });
  it('still waiting for dave', () => {
    clock = s.drawStart! + 5000;
    must(s, 'carol', { t: 'guess', text: s.word! });
    expect(s.phase).toBe('draw');
  });
  it('last missing guesser leaving ends the turn', () => {
    draw.playerLeft!(s, 'dave');
    expect(s.phase).toBe('reveal');
    expect(s.revealReason).toBe('all');
  });
  it('next drawer is carol', () => {
    draw.playerJoined!(s, 'dave');
    runTimer(s);
    expect(s.drawer).toBe('carol');
  });
  it('auto-picked', () => {
    runTimer(s);
    expect(s.phase).toBe('draw');
  });
  it('drawer leaving ends the turn', () => {
    draw.playerLeft!(s, 'carol');
    expect(s.phase).toBe('reveal');
    expect(s.revealReason).toBe('left');
  });
  it('word revealed after the drawer left', () => {
    expect(draw.view(s, 'alice').word).toBe(s.word);
  });
  it('then the next player draws (dave, who joined late)', () => {
    runTimer(s);
    expect(s.drawer).toBe('dave');
    expect(s.phase).toBe('choose');
  });
  it('unknown leaver is ignored', () => {
    const before = [...s.order];
    draw.playerLeft!(s, 'ghost');
    expect(s.order).toEqual(before);
  });
  it('fewer than 2 players → game over', () => {
    draw.playerLeft!(s, 'dave');
    expect(s.phase).toBe('over');
    expect(s.revealReason).toBe('left');
  });
  it('remaining player wins with current scores', () => {
    const r = draw.result(s)!;
    expect(r.winners).toEqual(['alice']);
  });
  it('join / leave / disconnect after the game are no-ops', () => {
    draw.playerJoined!(s, 'zed');
    draw.playerLeft!(s, 'alice');
    draw.playerDisconnected!(s, 'alice');
    expect(s.order).toEqual(['alice']);
    expect(s.away).toEqual([]);
  });
  it('leaving during the reveal to fewer than 2 ends the game without another reveal', () => {
    const t = fresh({}, ['a', 'b']);
    t.phase = 'reveal';
    t.revealReason = 'time';
    draw.playerLeft!(t, 'b');
    expect(t.phase).toBe('over');
    expect(t.revealReason).toBe('time');
  });
  it('a leaver before the current drawer shifts the turn index back', () => {
    const t = fresh({ rounds: 1 }, ['a', 'b', 'c', 'd']);
    pick(t); // a draws
    t.phase = 'reveal';
    t.deadline = clock;
    runTimer(t); // b draws (cur = 1)
    expect(t.cur).toBe(1);
    draw.playerLeft!(t, 'a');
    expect(t.cur).toBe(0);
    expect(t.drawer).toBe('b');
    expect(t.phase).toBe('choose');
  });
});

describe('disconnects', () => {
  let s: DrawState;
  beforeAll(() => {
    s = fresh();
    pick(s);
  });
  it('drawer marked away', () => {
    draw.playerDisconnected!(s, 'alice');
    expect(s.away).toContain('alice');
    expect(s.drawerAwaySince).toBe(clock);
  });
  it('disconnect is idempotent and ignores watchers', () => {
    const since = s.drawerAwaySince;
    advance(10);
    draw.playerDisconnected!(s, 'alice');
    draw.playerDisconnected!(s, 'stranger');
    expect(s.away).toEqual(['alice']);
    expect(s.drawerAwaySince).toBe(since);
    advance(-10);
  });
  it('grace timer for an away drawer', () => {
    expect(draw.nextTick!(s)).toBe(clock + DRAWER_AWAY_MS);
  });
  it('away players are shown in every view', () => {
    expect(draw.view(s, null).away).toEqual(['alice']);
  });
  it('sync/hello marks the drawer back', () => {
    const r = must(s, 'alice', { t: 'sync' });
    expect(s.away).not.toContain('alice');
    expect(s.drawerAwaySince).toBeNull();
    // coming back changes the view, so it is not skipped
    expect(r.skipView).toBe(false);
  });
  it('drawer away too long ends the turn', () => {
    draw.playerDisconnected!(s, 'alice');
    runTimer(s);
    expect(s.phase).toBe('reveal');
    expect(s.revealReason).toBe('away');
  });
  it('away players are skipped as drawers', () => {
    draw.playerDisconnected!(s, 'bob');
    runTimer(s);
    expect(s.drawer).toBe('carol');
  });
  it('away guessers do not block "everyone guessed"', () => {
    const w = pick(s);
    clock = s.drawStart! + 1000;
    must(s, 'alice', { t: 'guess', text: w });
    expect(s.phase).toBe('reveal');
  });
  it('a guesser disconnecting can end the turn when everyone else got it', () => {
    const t = fresh();
    const w = pick(t);
    clock = t.drawStart! + 1000;
    must(t, 'bob', { t: 'guess', text: w });
    expect(t.phase).toBe('draw');
    draw.playerDisconnected!(t, 'carol');
    expect(t.phase).toBe('reveal');
    expect(t.revealReason).toBe('all');
  });
  it('drawing while marked away brings you back and refreshes views', () => {
    const t = fresh();
    pick(t);
    draw.playerDisconnected!(t, 'alice');
    const r = must(t, 'alice', { t: 'start', id: 1, c: 0, s: 0, p: [1, 1] });
    expect(r.skipView).toBe(false);
    expect(t.away).toEqual([]);
    expect(t.drawerAwaySince).toBeNull();
  });
  it('rejoining marks you back', () => {
    const t = fresh();
    draw.playerDisconnected!(t, 'bob');
    draw.playerJoined!(t, 'bob');
    expect(t.away).toEqual([]);
  });
  it('a drawer who is away when their turn starts is timed from the start', () => {
    const t = fresh();
    draw.playerDisconnected!(t, 'bob');
    t.phase = 'reveal';
    t.deadline = clock;
    t.away = ['bob', 'carol', 'alice'];
    runTimer(t); // everyone away → the next seat still draws
    expect(t.drawer).toBe('bob');
    expect(t.drawerAwaySince).toBe(clock);
    runTimer(t); // auto-pick: grace timer keeps its start
    expect(t.phase).toBe('draw');
    expect(t.drawerAwaySince).toBe(clock - CHOOSE_MS);
  });
  it('a drawer who goes away while choosing gets the grace timer once the word is auto-picked', () => {
    const t = fresh();
    draw.playerDisconnected!(t, 'alice');
    expect(t.drawerAwaySince).toBeNull();
    runTimer(t);
    expect(t.phase).toBe('draw');
    expect(t.drawerAwaySince).toBe(clock);
  });
  it('the last round ends the game even when only away players remain to draw', () => {
    const t = fresh({ rounds: 1 }, ['a', 'b']);
    t.cur = 1;
    t.phase = 'reveal';
    t.deadline = clock;
    runTimer(t);
    expect(t.phase).toBe('over');
  });
});

describe('strokes', () => {
  let s: DrawState;
  let r: ReturnType<typeof must>;
  let id = 10;
  beforeAll(() => {
    s = fresh();
  });
  it('no drawing while choosing', () => {
    expect(errOf(act(s, 'alice', { t: 'start', id: 1, c: 0, s: 1, p: [10, 10] }))).toBe('You can’t draw right now');
    pick(s);
  });
  it('only the drawer draws', () => {
    expect(errOf(act(s, 'bob', { t: 'start', id: 1, c: 0, s: 1, p: [10, 10] }))).toBe('You can’t draw right now');
  });
  it('start relayed to others with skipView', () => {
    r = must(s, 'alice', { t: 'start', id: 1, c: 2, s: 1, p: [10.4, 9999] });
    expect(r.skipView).toBe(true);
    expect(r.events[0]?.to).toBe('others');
    expect((r.events[0].data as DrawEvent).t).toBe('start');
  });
  it('coords rounded + clamped', () => {
    expect(s.strokes[0].p).toEqual([10, 600]);
  });
  it('negative coords clamp to 0', () => {
    const t = fresh();
    pick(t);
    must(t, 'alice', { t: 'start', id: 1, c: 0, s: 0, p: [-5, 9999] });
    expect(t.strokes[0].p).toEqual([0, 600]);
  });
  it('duplicate stroke id rejected', () => {
    expect(errOf(act(s, 'alice', { t: 'start', id: 1, c: 2, s: 1, p: [1, 1] }))).toBe('Bad stroke');
  });
  it('bad stroke ids rejected', () => {
    expect(errOf(act(s, 'alice', { t: 'start', id: -1, c: 2, s: 1, p: [1, 1] }))).toBe('Bad stroke');
    expect(errOf(act(s, 'alice', { t: 'start', id: 'x', c: 2, s: 1, p: [1, 1] }))).toBe('Bad stroke');
  });
  it('bad colour rejected', () => {
    expect(errOf(act(s, 'alice', { t: 'start', id: 2, c: 12, s: 1, p: [1, 1] }))).toBe('Bad stroke');
  });
  it('bad size rejected', () => {
    expect(errOf(act(s, 'alice', { t: 'start', id: 2, c: 0, s: 4, p: [1, 1] }))).toBe('Bad stroke');
  });
  it('a start must have exactly one point', () => {
    expect(errOf(act(s, 'alice', { t: 'start', id: 2, c: 0, s: 0, p: [1, 1, 2, 2] }))).toBe('Bad stroke');
    expect(errOf(act(s, 'alice', { t: 'start', id: 2, c: 0, s: 0, p: [] }))).toBe('Bad stroke');
  });
  it('NaN rejected', () => {
    expect(errOf(act(s, 'alice', { t: 'start', id: 2, c: 0, s: 0, p: [NaN, 1] }))).toBe('Bad stroke');
  });
  it('Infinity rejected', () => {
    expect(errOf(act(s, 'alice', { t: 'pts', id: 1, from: 1, p: [1, Infinity] }))).toBe('Bad points');
  });
  it('odd point array rejected', () => {
    expect(errOf(act(s, 'alice', { t: 'pts', id: 1, from: 1, p: [1, 2, 3] }))).toBe('Bad points');
  });
  it('oversized batch rejected', () => {
    expect(errOf(act(s, 'alice', { t: 'pts', id: 1, from: 1, p: new Array((MAX_POINTS_PER_BATCH + 1) * 2).fill(5) }))).toBe(
      'Bad points',
    );
  });
  it('non-array rejected', () => {
    expect(errOf(act(s, 'alice', { t: 'pts', id: 1, from: 1, p: 'abc' }))).toBe('Bad points');
  });
  it('bad "from" index rejected', () => {
    expect(errOf(act(s, 'alice', { t: 'pts', id: 1, from: 0, p: [1, 1] }))).toBe('Bad points');
  });
  it('points for an unknown stroke rejected', () => {
    expect(errOf(act(s, 'alice', { t: 'pts', id: 99, from: 1, p: [1, 1] }))).toBe('Unknown stroke');
  });
  it('points appended + relayed', () => {
    r = must(s, 'alice', { t: 'pts', id: 1, from: 1, p: [20, 20, 30, 30] });
    expect(s.strokes[0].p).toHaveLength(6);
    expect(r.events[0].data).toEqual({ t: 'pts', turn: s.turnId, id: 1, from: 1, p: [20, 20, 30, 30] });
  });
  it('resend from an index replaces the tail', () => {
    must(s, 'alice', { t: 'pts', id: 1, from: 2, p: [31, 31] });
    expect(s.strokes[0].p).toHaveLength(6);
    expect(s.strokes[0].p[4]).toBe(31);
  });
  it('a gap is appended after what we have', () => {
    const t = fresh();
    pick(t);
    must(t, 'alice', { t: 'start', id: 1, c: 0, s: 0, p: [1, 1] });
    const g = must(t, 'alice', { t: 'pts', id: 1, from: 5, p: [9, 9] });
    expect(t.strokes[0].p).toEqual([1, 1, 9, 9]);
    expect((g.events[0].data as { from: number }).from).toBe(1);
  });
  it('end with a bad point list rejected', () => {
    expect(errOf(act(s, 'alice', { t: 'end', id: 1, p: [] }))).toBe('Bad points');
  });
  it('end stores the full stroke', () => {
    r = must(s, 'alice', { t: 'end', id: 1, p: [10, 600, 20, 20, 31, 31, 40, 40] });
    expect(s.strokes[0].done).toBe(true);
    expect(s.strokes[0].p).toHaveLength(8);
    expect(s.totalPoints).toBe(4);
    expect((r.events[0].data as DrawEvent).t).toBe('end');
  });
  it('no points after end', () => {
    expect(errOf(act(s, 'alice', { t: 'pts', id: 1, from: 4, p: [1, 1] }))).toBe('Unknown stroke');
  });
  it('views do not carry strokes', () => {
    expect(viewJSON(s, 'bob')).not.toContain('"strokes"');
    expect(viewJSON(s, null)).not.toContain('"strokes"');
  });
  it('sync sends the drawing to the requester; sync skips views', () => {
    r = must(s, 'bob', { t: 'sync' });
    const sync = r.events[0];
    expect(sync.to).toBe('bob');
    expect((sync.data as DrawEvent).t).toBe('sync');
    expect((sync.data as { strokes: unknown[] }).strokes).toHaveLength(1);
    expect(r.skipView).toBe(true);
  });
  it('spectators may sync too, and the copy is independent of state', () => {
    r = must(s, 'stranger', { t: 'sync' });
    const strokes = (r.events[0].data as { strokes: { p: number[] }[] }).strokes;
    strokes[0].p.push(1, 1);
    expect(s.strokes[0].p).toHaveLength(8);
  });
  it('eraser stroke + undo', () => {
    const rev = s.drawRev;
    must(s, 'alice', { t: 'start', id: 2, c: -1, s: 3, p: [5, 5] });
    const u = must(s, 'alice', { t: 'undo' });
    expect(s.strokes).toHaveLength(1);
    expect(s.drawRev).toBe(rev + 2);
    expect(s.totalPoints).toBe(4);
    expect(u.events[0].data).toEqual({ t: 'undo', turn: s.turnId, rev: s.drawRev });
  });
  it('clear', () => {
    const c = must(s, 'alice', { t: 'clear' });
    expect(s.strokes).toHaveLength(0);
    expect(s.totalPoints).toBe(0);
    expect((c.events[0].data as DrawEvent).t).toBe('clear');
  });
  it('undo on empty canvas rejected', () => {
    expect(errOf(act(s, 'alice', { t: 'undo' }))).toBe('Nothing to undo');
  });
  it('stroke capped at MAX_POINTS_PER_STROKE points', () => {
    must(s, 'alice', { t: 'start', id: 3, c: 0, s: 0, p: [1, 1] });
    let from = 1;
    let lastErr: string | null = null;
    for (let i = 0; i < 10; i++) {
      const n = MAX_POINTS_PER_BATCH;
      const res = act(s, 'alice', { t: 'pts', id: 3, from, p: new Array(n * 2).fill(7) });
      if (isError(res)) {
        lastErr = res.error;
        break;
      }
      from += n;
    }
    expect(s.strokes[0].p.length / 2).toBe(MAX_POINTS_PER_STROKE);
    // the next batch starts past the cap, so its index is out of range
    expect(lastErr).toBe('Bad points');
    // a batch appended right at the cap has no room left
    expect(errOf(act(s, 'alice', { t: 'pts', id: 3, from: MAX_POINTS_PER_STROKE, p: [1, 1] }))).toBe('Stroke too long');
  });
  it('oversized end rejected', () => {
    must(s, 'alice', { t: 'end', id: 3, p: new Array(MAX_POINTS_PER_STROKE * 2).fill(3) });
    expect(errOf(act(s, 'alice', { t: 'end', id: 4, p: new Array((MAX_POINTS_PER_STROKE + 1) * 2).fill(3) }))).toBe('Unknown stroke');
    must(s, 'alice', { t: 'start', id: 4, c: 0, s: 0, p: [1, 1] });
    expect(errOf(act(s, 'alice', { t: 'end', id: 4, p: new Array((MAX_POINTS_PER_STROKE + 1) * 2).fill(3) }))).toBe('Bad points');
  });
  it('total capped at MAX_POINTS_TOTAL points', () => {
    while (s.totalPoints + MAX_POINTS_PER_STROKE <= MAX_POINTS_TOTAL) {
      must(s, 'alice', { t: 'start', id, c: 0, s: 0, p: [1, 1] });
      must(s, 'alice', { t: 'end', id, p: new Array(MAX_POINTS_PER_STROKE * 2).fill(3) });
      id++;
    }
    must(s, 'alice', { t: 'start', id, c: 0, s: 0, p: [1, 1] });
    must(s, 'alice', { t: 'end', id, p: new Array(MAX_POINTS_PER_STROKE * 2).fill(3) });
    expect(s.totalPoints).toBe(MAX_POINTS_TOTAL);
  });
  it('canvas full → new strokes rejected', () => {
    expect(errOf(act(s, 'alice', { t: 'start', id: id + 1, c: 0, s: 0, p: [1, 1] }))).toBe('The canvas is full — undo or clear');
  });
  it('drawing reset for the next turn', () => {
    for (const g of guessersOf(s)) {
      advance(400);
      must(s, g, { t: 'guess', text: s.word! });
    }
    runTimer(s);
    expect(s.strokes).toHaveLength(0);
    expect(s.totalPoints).toBe(0);
    expect(s.drawRev).toBe(0);
  });
  it('unknown actions rejected', () => {
    expect(errOf(act(s, 'bob', { t: 'unknown' }))).toBe('Unknown action');
    expect(errOf(act(s, 'bob', null))).toBe('Unknown action');
  });
});

describe('feed', () => {
  it('keeps only the last 80 entries', () => {
    const s = fresh();
    pick(s);
    for (let i = 0; i < 100; i++) {
      advance(400);
      must(s, i % 2 ? 'bob' : 'carol', { t: 'guess', text: `nope ${i}` });
    }
    expect(s.feed).toHaveLength(80);
    expect(s.feed.at(-1)!.id).toBe(s.feedSeq);
  });
});

describe('the word never leaks: fuzz many turns', () => {
  it('fuzzed views without leaks; game finished', () => {
    const s = fresh({ rounds: 3 }, ['a', 'b', 'c', 'd']);
    let checked = 0;
    const leaks: string[] = [];
    for (let step = 0; step < 200 && s.phase !== 'over'; step++) {
      const secret = s.word;
      if (s.phase === 'choose') {
        for (const pid of ['b', 'c', 'd', 'a', null]) {
          if (pid === s.drawer) continue;
          const j = viewJSON(s, pid);
          if (s.choices.some((w) => j.includes(`"${w}"`))) leaks.push(`choose: choices shown to ${pid}`);
          checked++;
        }
      }
      if (s.phase === 'draw' && secret) {
        for (const pid of ['a', 'b', 'c', 'd', null]) {
          const j = viewJSON(s, pid);
          const allowed = pid === s.drawer || (pid && s.guessed.includes(pid));
          if (!allowed && j.includes(`"${secret}"`)) leaks.push(`draw: word leaked to ${pid}`);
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
      expect(isError(r)).toBe(false);
    }
    expect(leaks).toEqual([]);
    expect(s.phase).toBe('over');
    expect(checked).toBeGreaterThan(50);
  });
});
