import { describe, it, expect } from 'vitest';
import {
  oddoneout as G,
  clock,
  cleanText,
  clueUsesWord,
  editDistance,
  guessMatches,
  normalize,
  CLUE_MAX,
  DEAL_MS,
  GUESS_MS,
  PASSED,
  REVEAL_MS,
  VOTE_MS,
  type OddState,
  type OddView,
} from './oddoneout.ts';
import { CATEGORIES } from './oddoneout-words.ts';
import { isError, type ActionReturn } from './types.ts';

let seed = 7;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;

let T = 1_000_000;
clock.now = () => T;

const P = ['ann', 'ben', 'cat', 'dan', 'eve'];
const HOST = { hostId: 'ann' };
const opts = (o: Record<string, string | number> = {}) => ({ rounds: 5, laps: 2, clueSecs: 30, discussSecs: 60, decoy: 'off', ...o });
const mk = (o: Record<string, string | number> = {}, players = P.slice(0, 4)) => G.setup({ players, options: opts(o), random: rnd });
const act = (s: OddState, p: string, a: unknown, ctx: { hostId: string } | undefined = HOST) => G.action(s, p, a as any, rnd, ctx);
const errOf = (r: ActionReturn<OddState>) => (isError(r) ? r.error : null);
const good = (r: ActionReturn<OddState>, m: string) => expect(errOf(r), m).toBeNull();
const bad = (r: ActionReturn<OddState>, m: string, msg?: string) => {
  expect(isError(r), m).toBe(true);
  if (msg) expect(errOf(r), m).toBe(msg);
};
/** Run the timer: jump to the next deadline and tick. */
const fire = (s: OddState) => {
  const at = G.nextTick!(s);
  if (at == null) throw new Error('no timer');
  T = Math.max(T, at);
  const r = G.tick!(s, T, rnd);
  if (isError(r)) throw new Error(r.error);
};
/** Force a known secret word (unique tokens make leak checks reliable). */
const WORD = 'Quibblezork';
const DECOY = 'Frumpleglax';
const setWord = (s: OddState, decoy = false) => {
  s.r.word = WORD;
  if (decoy) s.r.decoy = DECOY;
};
const others = (s: OddState) => s.r.order.filter((p) => p !== s.r.odd);
const giveAllClues = (s: OddState) => {
  let i = 0;
  while (s.phase === 'clues') {
    const p = s.r.queue[0].p;
    good(act(s, p, { type: 'clue', text: `hint${i++}` }), `clue by ${p}`);
  }
};
const toVote = (s: OddState) => {
  if (s.phase === 'deal') fire(s);
  giveAllClues(s);
  expect(s.phase, 'clues done → discuss').toBe('discuss');
  good(act(s, 'ann', { type: 'skip' }), 'host skips discussion');
  expect(s.phase, 'now voting').toBe('vote');
};

describe('helpers', () => {
  it('exact guess (case-insensitive)', () => expect(guessMatches('quibblezork', WORD)).toBe(true));
  it('one deletion accepted for long word', () => expect(guessMatches(' Quiblezork ', WORD)).toBe(true));
  it('one substitution accepted', () => expect(guessMatches('Quibblezorc', WORD)).toBe(true));
  it('two edits rejected', () => expect(guessMatches('Quiblezorc', WORD)).toBe(false));
  it('short words need exact match', () => {
    expect(guessMatches('owl', 'Owl')).toBe(true);
    expect(guessMatches('owls', 'Owl')).toBe(false);
    expect(guessMatches('cwl', 'Owl')).toBe(false);
  });
  it('spaces/punctuation ignored', () => {
    expect(guessMatches('icecream', 'Ice cream')).toBe(true);
    expect(guessMatches('Ice-Cream', 'Ice cream')).toBe(true);
  });
  it('accents ignored', () => expect(guessMatches('Café', 'Cafe')).toBe(true));
  it('empty guess never matches', () => expect(guessMatches('', 'Owl')).toBe(false));
  it('word / plural / phrase rejected', () => {
    expect(clueUsesWord('pizza', 'Pizza')).toBe(true);
    expect(clueUsesWord('Pizzas', 'Pizza')).toBe(true);
    expect(clueUsesWord('big pizza', 'Pizza')).toBe(true);
  });
  it('punctuated / joined forms rejected', () => {
    expect(clueUsesWord('P-I-Z-Z-A', 'Pizza')).toBe(true);
    expect(clueUsesWord('icecream', 'Ice cream')).toBe(true);
  });
  it('unrelated clue accepted', () => {
    expect(clueUsesWord('cheese', 'Pizza')).toBe(false);
    expect(clueUsesWord('battle', 'Bat')).toBe(false);
  });
  it('short words: plural tokens and "es" plurals rejected; empty word never matches', () => {
    expect(clueUsesWord('two bats', 'Bat')).toBe(true);
    expect(clueUsesWord('foxes', 'Fox')).toBe(true);
    expect(clueUsesWord('big foxes', 'Fox')).toBe(true);
    expect(clueUsesWord('anything', '')).toBe(false);
  });
  it('normalize / editDistance / cleanText', () => {
    expect(normalize('  Crème-Brûlée! ')).toBe('cremebrulee');
    expect(normalize(undefined as unknown as string)).toBe('');
    expect(editDistance('kitten', 'sitting')).toBe(3);
    expect(editDistance('', 'abc')).toBe(3);
    expect(cleanText('  a \n  b ')).toBe('a b');
    expect(cleanText(null)).toBe('');
  });
  it('word bank: ≥20 categories', () => expect(CATEGORIES.length).toBeGreaterThanOrEqual(20));
  it('each category has ≥15 unique words', () => {
    for (const c of CATEGORIES) {
      expect(c.words.length, c.name).toBeGreaterThanOrEqual(15);
      expect(new Set(c.words).size, c.name).toBe(c.words.length);
    }
  });
});

describe('dealing', () => {
  it('deals the word to everyone but the odd one', () => {
    const s = mk();
    expect(s.phase, 'starts in deal phase with a timer').toBe('deal');
    expect(s.round).toBe(1);
    expect(s.deadline).toBe(T + DEAL_MS);
    expect(s.r.order, 'odd one picked among players, no decoy').toContain(s.r.odd);
    expect(s.r.decoy).toBeNull();
    expect(CATEGORIES.find((c) => c.name === s.r.category)?.words, 'word belongs to its category').toContain(s.r.word);
    for (const p of s.r.order) {
      const v = G.view(s, p);
      if (p === s.r.odd) {
        expect(v.myWord, 'odd one sees no word and is told').toBeNull();
        expect(v.youAreOdd).toBe(true);
      } else {
        expect(v.myWord, `${p} sees the word`).toBe(s.r.word);
        expect(v.youAreOdd).toBe(false);
      }
      expect(v.category, `${p} sees the category`).toBe(s.r.category);
      expect(v.role).toBe('player');
    }
    const sv = G.view(s, null);
    expect(sv.myWord, 'spectator: category only').toBeNull();
    expect(sv.role).toBe('spectator');
    expect(sv.category).toBe(s.r.category);
    expect(JSON.stringify(sv).includes(`"${s.r.word}"`)).toBe(false);
    expect(sv.phaseMs).toBe(DEAL_MS);

    // Ready-up skips the deal timer.
    for (const p of s.r.order.slice(0, -1)) good(act(s, p, { type: 'ready' }), 'ready');
    expect(s.phase, 'still dealing until all ready').toBe('deal');
    good(act(s, s.r.order.at(-1)!, { type: 'ready' }), 'last ready');
    expect(s.phase, 'all ready → clues').toBe('clues');
    bad(act(s, 'zed', { type: 'ready' }), 'outsider cannot ready');
  });
  it('decoy mode', () => {
    const d = mk({ decoy: 'on' });
    expect(d.r.decoy, 'decoy differs from the word').toBeTypeOf('string');
    expect(d.r.decoy).not.toBe(d.r.word);
    expect(CATEGORIES.find((c) => c.name === d.r.category)?.words, 'decoy is from the same category').toContain(d.r.decoy);
    const ov = G.view(d, d.r.odd);
    expect(ov.myWord, 'decoy odd one sees the decoy and is not told').toBe(d.r.decoy);
    expect(ov.youAreOdd).toBe(false);
    expect(ov.decoyMode).toBe(true);
  });
});

describe('clue turns', () => {
  it('turn order, validation, timeouts', () => {
    const s = mk({ laps: 2 });
    setWord(s);
    bad(act(s, s.r.order[0], { type: 'clue', text: 'early' }), 'no clues during the deal', 'Not the clue phase');
    fire(s);
    expect(s.phase, 'deal timer → clues').toBe('clues');
    const order = s.r.order;
    expect(order, 'two laps of four turns').toHaveLength(4);
    expect(s.r.queue).toHaveLength(8);
    const v0 = G.view(s, order[1]);
    expect(v0.turn, 'first player in order has the turn').toBe(order[0]);
    expect(v0.lap).toBe(0);
    bad(act(s, order[1], { type: 'clue', text: 'nope' }), 'out-of-turn clue rejected', 'Not your turn');
    const first = order[0];
    if (first !== s.r.odd) {
      bad(act(s, first, { type: 'clue', text: WORD.toUpperCase() }), 'secret word rejected as a clue', 'You can’t say the secret word!');
      bad(act(s, first, { type: 'clue', text: `${WORD}s` }), 'plural of the word rejected');
    }
    bad(act(s, first, { type: 'clue', text: '   ' }), 'empty clue rejected', 'Type a clue');
    bad(act(s, first, { type: 'clue', text: 'x'.repeat(CLUE_MAX + 1) }), 'clue over 24 chars rejected', 'Keep it short (24 characters max)');
    good(act(s, first, { type: 'clue', text: '  a   short  one ' }), 'short clue accepted');
    expect(s.r.clues[first][0].text, 'clue whitespace cleaned').toBe('a short one');
    expect(G.view(s, null).turn, 'turn moves on').toBe(order[1]);
    fire(s);
    expect(s.r.clues[order[1]][0], 'timeout → passed').toEqual({ text: PASSED, passed: true });
    expect(s.deadline, 'next turn gets a fresh timer').toBe(T + 30_000);
    expect(G.view(s, null).turn, 'turn after a pass').toBe(order[2]);
    expect(errOf(G.tick!(s, T + 1, rnd)), 'tick before the deadline is a no-op').toBe('Not yet');
    giveAllClues(s);
    expect(s.phase, 'after all laps → discussion').toBe('discuss');
    const v = G.view(s, null);
    expect(order.every((p) => v.clues[p].length === 2), 'clue table: every player has two clues').toBe(true);
    expect(v.turn).toBeNull();
    expect(s.deadline, 'discussion timer from option').toBe(T + 60_000);
  });
  it('odd one (no decoy) is never told a clue is the word', () => {
    const s2 = mk({ laps: 1 });
    setWord(s2);
    fire(s2);
    while (s2.r.queue[0].p !== s2.r.odd) act(s2, s2.r.queue[0].p, { type: 'clue', text: 'ok' });
    good(act(s2, s2.r.odd, { type: 'clue', text: WORD }), 'odd one (no decoy) is never told a clue is the word');
  });
  it('decoy holder cannot say their (decoy) word but may say the real one', () => {
    const s3 = mk({ laps: 1, decoy: 'on' });
    setWord(s3, true);
    fire(s3);
    while (s3.r.queue[0].p !== s3.r.odd) act(s3, s3.r.queue[0].p, { type: 'clue', text: 'ok' });
    bad(act(s3, s3.r.odd, { type: 'clue', text: DECOY }), 'decoy holder cannot say their (decoy) word');
    good(act(s3, s3.r.odd, { type: 'clue', text: WORD }), 'decoy holder saying the real word is not flagged');
  });
});

describe('discussion', () => {
  it('non-host cannot skip; everyone ready → vote', () => {
    const s = mk();
    fire(s);
    giveAllClues(s);
    bad(act(s, 'ben', { type: 'skip' }, HOST), 'non-host cannot skip', 'Only the host can skip');
    for (const p of s.r.order) good(act(s, p, { type: 'ready' }), 'ready to vote');
    expect(s.phase, 'everyone ready → vote with 30s timer').toBe('vote');
    expect(s.deadline).toBe(T + VOTE_MS);
  });
  it('ready toggles; discussion timer → vote', () => {
    const s2 = mk();
    fire(s2);
    giveAllClues(s2);
    good(act(s2, s2.r.order[0], { type: 'ready' }), 'one ready');
    good(act(s2, s2.r.order[0], { type: 'ready' }), 'toggle unready');
    expect(s2.r.ready, 'ready toggles off').toEqual([]);
    good(act(s2, s2.r.order[0], { type: 'ready', ready: true }), 'explicit ready');
    good(act(s2, s2.r.order[0], { type: 'ready', ready: true }), 'explicit ready is idempotent');
    expect(s2.r.ready).toEqual([s2.r.order[0]]);
    fire(s2);
    expect(s2.phase, 'discussion timer → vote').toBe('vote');
  });
});

describe('votes', () => {
  it('vote rules, privacy and timeout', () => {
    const s = mk();
    setWord(s);
    toVote(s);
    const [a, b, c] = s.r.order;
    bad(act(s, a, { type: 'vote', target: a }), 'no self-vote', 'You can’t vote for yourself');
    bad(act(s, a, { type: 'vote', target: 'zed' }), 'cannot vote for an outsider', 'Pick a player in this round');
    bad(act(s, 'zed', { type: 'vote', target: a }), 'outsider cannot vote', 'You’re not in this round');
    good(act(s, a, { type: 'vote', target: b }), 'vote');
    good(act(s, a, { type: 'vote', target: c }), 'change vote');
    expect(s.r.votes[a], 'vote changed').toBe(c);
    const vb = G.view(s, b);
    expect(vb.voted, 'others see who voted, not for whom').toEqual([a]);
    expect(vb.votes).toBeNull();
    expect(vb.myVote).toBeNull();
    expect(G.view(s, a).myVote, 'you see your own vote').toBe(c);
    good(act(s, b, { type: 'vote', target: c }), 'vote');
    expect(s.phase, 'still voting until everyone voted').toBe('vote');
    fire(s);
    expect(s.r.resolved, 'vote timeout resolves; most votes accused').toBe(true);
    expect(s.r.accused).toBe(c);
    expect(s.phase, 'next phase depends on whether accused is the odd one').toBe(c === s.r.odd ? 'guess' : 'reveal');
  });
});

describe('scoring branches', () => {
  function round(o: Record<string, string | number>, plan: (s: OddState) => void) {
    const s = mk(o);
    setWord(s);
    toVote(s);
    plan(s);
    return s;
  }
  const caught = (o: Record<string, string | number> = {}) =>
    round(o, (s) => {
      // x, y → odd one; z → x; odd one → z. Odd one: 2 votes, x: 1, z: 1.
      const [x, y, z] = others(s);
      act(s, x, { type: 'vote', target: s.r.odd });
      act(s, y, { type: 'vote', target: s.r.odd });
      act(s, z, { type: 'vote', target: x });
      act(s, s.r.odd, { type: 'vote', target: z });
    });

  it('tie → no one caught; odd one +2', () => {
    const s = round({}, (s) => {
      const [a, b, c, d] = s.r.order;
      act(s, a, { type: 'vote', target: b });
      act(s, b, { type: 'vote', target: a });
      act(s, c, { type: 'vote', target: d });
      act(s, d, { type: 'vote', target: c });
    });
    expect(s.phase, 'tie → no one caught').toBe('reveal');
    expect(s.r.outcome).toBe('tie');
    expect(s.r.accused).toBeNull();
    expect(s.scores[s.r.odd], 'tie: odd one +2').toBe(2);
    expect(others(s).map((p) => s.scores[p])).toEqual([0, 0, 0]);
  });
  it('no votes → odd one escapes', () => {
    const s = round({}, (s) => fire(s));
    expect(s.r.outcome).toBe('tie');
    expect(s.scores[s.r.odd]).toBe(2);
  });
  it('innocent accused → escaped', () => {
    const s = round({}, (s) => {
      const innocent = others(s)[0];
      for (const p of s.r.order) act(s, p, { type: 'vote', target: p === innocent ? s.r.odd : innocent });
    });
    expect(s.r.outcome, 'innocent accused → escaped').toBe('escaped');
    expect(s.r.accused).not.toBe(s.r.odd);
    expect(s.scores[s.r.odd], 'escaped: odd one +2').toBe(2);
    expect(others(s).map((p) => s.scores[p])).toEqual([0, 0, 0]);
  });
  it('caught, wrong guess', () => {
    const s = caught();
    expect(s.phase, 'odd one caught → guess phase (30s)').toBe('guess');
    expect(s.deadline).toBe(T + GUESS_MS);
    const [x, y, z] = others(s);
    bad(act(s, x, { type: 'guess', text: WORD }), 'only the odd one can guess', 'Only the odd one guesses');
    bad(act(s, s.r.odd, { type: 'guess', text: '  ' }), 'empty guess rejected', 'Type your guess');
    const ov = G.view(s, s.r.odd);
    expect(ov.youAreOdd, 'guessing odd one still cannot see the word').toBe(true);
    expect(ov.myWord).toBeNull();
    expect(ov.word).toBeNull();
    expect(JSON.stringify(ov).includes(WORD)).toBe(false);
    const spec = G.view(s, null);
    expect(spec.odd, 'spectator knows the odd one now but not the word').toBe(s.r.odd);
    expect(spec.word).toBeNull();
    expect(JSON.stringify(spec).includes(WORD)).toBe(false);
    good(act(s, s.r.odd, { type: 'guess', text: 'banana' }), 'guess');
    expect(s.phase, 'wrong guess → caught').toBe('reveal');
    expect(s.r.outcome).toBe('caught');
    expect(s.scores[s.r.odd], 'caught: odd one 0').toBe(0);
    expect([s.scores[x], s.scores[y], s.scores[z]], 'caught: everyone else +1, odd-voters +1 extra').toEqual([2, 2, 1]);
    const rv = G.view(s, null);
    expect(rv.word, 'reveal shows word, odd one, votes, guess, points').toBe(WORD);
    expect(rv.odd).toBe(s.r.odd);
    expect(rv.votes).toEqual(s.r.votes);
    expect(rv.points).toEqual(s.r.points);
    expect(rv.guess).toBe('banana');
    expect(rv.history, 'history records the round').toHaveLength(1);
    expect(rv.history[0].outcome).toBe('caught');
    bad(act(s, s.r.odd, { type: 'guess', text: 'again' }), 'no guessing at the reveal', 'Not guessing now');
  });
  it('guess timeout → caught', () => {
    const s = caught();
    fire(s);
    expect(s.r.outcome).toBe('caught');
    expect(s.r.guess).toBeNull();
  });
  it('correct (close) guess: odd +2, others 0', () => {
    const s = caught();
    good(act(s, s.r.odd, { type: 'guess', text: 'quiblezork' }), 'close guess');
    expect(s.r.outcome).toBe('guessed');
    expect(s.scores[s.r.odd]).toBe(2);
    expect(others(s).map((p) => s.scores[p])).toEqual([0, 0, 0]);
  });
  it('decoy: caught odd one learns they were odd; decoy shown at reveal', () => {
    const s = caught({ decoy: 'on' });
    s.r.decoy = DECOY;
    const ov = G.view(s, s.r.odd);
    expect(ov.youAreOdd, 'decoy odd one told once caught, still no word').toBe(true);
    expect(ov.myWord).toBe(DECOY);
    expect(JSON.stringify(ov).includes(WORD)).toBe(false);
    act(s, s.r.odd, { type: 'guess', text: 'nope' });
    const rv = G.view(s, null);
    expect(rv.decoy, 'reveal shows word and decoy').toBe(DECOY);
    expect(rv.word).toBe(WORD);
  });
});

describe('hidden information: no leaks before the reveal', () => {
  for (const decoy of ['off', 'on']) {
    it(`decoy ${decoy}`, () => {
      const s = mk({ decoy, laps: 1 }, P);
      setWord(s, decoy === 'on');
      G.playerJoined!(s, 'fay');
      const odd = s.r.odd;
      const personal = (v: OddView) => {
        const { myWord, youAreOdd, myVote, role, ...rest } = v;
        void myWord, void youAreOdd, void myVote, void role;
        return JSON.stringify(rest);
      };
      const check = (label: string) => {
        const views = Object.fromEntries([...s.r.order, 'fay', 'zed'].map((p) => [p, G.view(s, p)]));
        const spec = G.view(s, null);
        for (const [p, v] of Object.entries(views)) {
          const j = JSON.stringify(v);
          const m = `${label}/${decoy}: ${p}`;
          expect(v.odd, `${m} has no reveal fields`).toBeNull();
          expect(v.accused, m).toBeNull();
          expect(v.word, m).toBeNull();
          expect(v.votes, m).toBeNull();
          if (p === odd || !s.r.order.includes(p)) expect(j.includes(WORD), `${m} cannot see the word`).toBe(false);
          if (p !== odd) expect(j.includes(DECOY), `${m} cannot see the decoy`).toBe(false);
          expect(personal(v), `${m}'s shared view equals the spectator view`).toBe(personal(spec));
        }
        expect(JSON.stringify(spec).includes(WORD), `${label}/${decoy}: spectator sees no word`).toBe(false);
        expect(spec.myWord).toBeNull();
        if (decoy === 'on') {
          const a = views[odd];
          const b = views[s.r.order.find((p) => p !== odd)!];
          expect(a.youAreOdd, `${label}: decoy odd one looks like everyone else`).toBe(false);
          expect(b.youAreOdd).toBe(false);
          expect(a.myWord).toBeTypeOf('string');
        }
      };
      check('deal');
      fire(s);
      act(s, s.r.queue[0].p, { type: 'clue', text: 'warm' });
      check('clues');
      giveAllClues(s);
      check('discuss');
      act(s, 'ann', { type: 'skip' });
      act(s, s.r.order[0], { type: 'vote', target: s.r.order[1] });
      check('vote');
    });
  }
});

describe('rounds, rotation, game end', () => {
  it('five rounds rotate odd one, starter and category', () => {
    const s = mk({ rounds: 5, laps: 1 }, P);
    const odds: string[] = [];
    const starters: string[] = [];
    const cats: string[] = [];
    for (let i = 0; i < 5; i++) {
      odds.push(s.r.odd);
      starters.push(s.r.order[0]);
      cats.push(s.r.category);
      expect(s.round, `round ${i + 1}`).toBe(i + 1);
      toVote(s);
      fire(s); // vote timeout → tie
      expect(s.phase, 'reveal with timer').toBe('reveal');
      expect(s.deadline).toBe(T + REVEAL_MS);
      expect(G.result(s), 'no result mid-game').toBeNull();
      if (i < 4) {
        fire(s);
        expect(s.phase, 'reveal timer → next round').toBe('deal');
      }
    }
    expect(new Set(odds).size, `different odd one every round (${odds.join(',')})`).toBe(5);
    expect(new Set(starters).size, 'clue order start rotates').toBe(5);
    expect(cats.every((c, i) => i === 0 || c !== cats[i - 1]), 'category never repeats back to back').toBe(true);
    good(act(s, 'ann', { type: 'skip' }), 'host continues after final reveal');
    expect(s.phase, 'game over after the last round').toBe('over');
    expect(G.nextTick!(s)).toBeNull();
    const res = G.result(s)!;
    expect(res, 'all tied → draw').toEqual({ winners: [], draw: true, summary: 'Everyone tied on 2 points' });
    bad(act(s, 'ann', { type: 'ready' }), 'no actions after the end', 'The game is over');
    expect(errOf(G.tick!(s, T + 1e9, rnd))).toBe('No timer');
    expect(G.view(s, null).phaseMs).toBe(0);
  });
  it('ties on top → multiple winners', () => {
    const s = mk({ rounds: 3, laps: 1 });
    s.round = 3;
    s.scores = { [s.players[0]]: 5, [s.players[1]]: 3, [s.players[2]]: 5, [s.players[3]]: 1 };
    s.phase = 'reveal';
    s.deadline = T;
    fire(s);
    const res = G.result(s)!;
    expect(s.phase).toBe('over');
    expect([...res.winners].sort()).toEqual([s.players[0], s.players[2]].sort());
    expect(res.summary).toBe('Shared top score: 5 points');
  });
  it('a single top scorer wins; 1 point is singular', () => {
    const s = mk({ rounds: 3 });
    s.phase = 'over';
    s.scores = { ann: 1, ben: 0, cat: 0, dan: 0 };
    expect(G.result(s)).toEqual({ winners: ['ann'], summary: 'Top score: 1 point' });
  });
  it('everyone left → draw', () => {
    const s = mk();
    s.phase = 'over';
    s.players = [];
    expect(G.result(s)).toEqual({ winners: [], draw: true, summary: 'Everyone left' });
  });
  it('fewer than 3 players at round end → game over early', () => {
    const s = mk({ rounds: 5 });
    s.phase = 'reveal';
    s.players = s.players.slice(0, 2);
    s.deadline = T;
    fire(s);
    expect(s.phase).toBe('over');
    expect(s.endedEarly).toBe(true);
  });
});

describe('phase guards and host skip', () => {
  it('rejects actions in the wrong phase', () => {
    const s = mk();
    bad(act(s, 'ann', { type: 'vote', target: 'ben' }), 'no voting during the deal', 'Not voting yet');
    bad(act(s, 'ann', { type: 'guess', text: 'x' }), 'no guessing during the deal', 'Not guessing now');
    bad(act(s, 'ann', { type: 'dance' }), 'unknown action', 'Unknown action');
    bad(act(s, 'ann', null), 'null action', 'Unknown action');
    bad(G.action(s, 'ann', { type: 'skip' }, rnd), 'no ctx → not host', 'Only the host can skip');
    good(act(s, 'ann', { type: 'skip' }), 'host skips the deal');
    expect(s.phase).toBe('clues');
    bad(act(s, s.r.queue[0].p, { type: 'ready' }), 'nothing to ready for in clues', 'Nothing to get ready for');
    bad(act(s, 'ann', { type: 'skip' }), 'cannot skip the clue phase', 'Can’t skip now');
  });
  it('phaseMs follows the current phase', () => {
    const s = mk({ clueSecs: 45, discussSecs: 90 });
    fire(s);
    expect(G.view(s, null).phaseMs).toBe(45_000);
    giveAllClues(s);
    expect(G.view(s, null).phaseMs).toBe(90_000);
  });
  it('invalid options fall back to defaults', () => {
    const s = G.setup({ players: P.slice(0, 3), options: { rounds: 99, laps: 0, clueSecs: 1, discussSecs: 'x' }, random: rnd });
    expect([s.rounds, s.laps, s.clueMs, s.discussMs, s.decoy]).toEqual([5, 2, 45_000, 90_000, false]);
    expect(G.meta.minPlayers).toBe(3);
    expect(G.meta.maxPlayers).toBe(12);
  });
  it('tick with no deadline reports no timer', () => {
    const s = mk();
    s.deadline = null;
    expect(errOf(G.tick!(s, T, rnd))).toBe('No timer');
  });
  it('odd one rotation restarts after everyone had a turn, avoiding back-to-back repeats', () => {
    const s = mk({ rounds: 7, laps: 1 }, P.slice(0, 3));
    const odds: string[] = [];
    for (let i = 0; i < 6; i++) {
      odds.push(s.r.odd);
      s.phase = 'reveal';
      s.history.push({ round: s.round, category: s.r.category, word: s.r.word, decoy: null, odd: s.r.odd, accused: null, guess: null, outcome: 'tie', points: {} });
      s.deadline = T;
      fire(s);
    }
    odds.push(s.r.odd);
    expect(new Set(odds.slice(0, 3)).size).toBe(3);
    expect(new Set(odds.slice(3, 6)).size).toBe(3);
    for (let i = 1; i < odds.length; i++) expect(odds[i], `round ${i + 1}`).not.toBe(odds[i - 1]);
  });
  it('words are reused once every word has been used', () => {
    const s = mk({ rounds: 7 });
    s.usedWords = CATEGORIES.flatMap((c) => c.words);
    s.phase = 'reveal';
    s.deadline = T;
    fire(s);
    expect(s.phase).toBe('deal');
    expect(CATEGORIES.some((c) => c.name === s.r.category && c.words.includes(s.r.word))).toBe(true);
  });
  it('zero laps-equivalent: empty queue goes straight to discussion', () => {
    const s = mk({ laps: 1 });
    s.r.queue = [];
    fire(s);
    expect(s.phase).toBe('discuss');
  });
});

describe('join / leave', () => {
  it('newcomer waits, then plays from the next round', () => {
    const s = mk({ laps: 1 });
    G.playerJoined!(s, 'eve');
    expect(s.waiting, 'newcomer waits').toEqual(['eve']);
    expect(s.r.order).not.toContain('eve');
    G.playerJoined!(s, 'eve');
    G.playerJoined!(s, 'ann');
    expect(s.waiting, 'rejoin / existing player is a no-op').toEqual(['eve']);
    const ev = G.view(s, 'eve');
    expect(ev.role, 'newcomer spectates without the word').toBe('waiting');
    expect(ev.myWord).toBeNull();
    expect(JSON.stringify(ev).includes(`"${s.r.word}"`)).toBe(false);
    fire(s);
    bad(act(s, 'eve', { type: 'clue', text: 'hi' }), 'waiting player has no clue turn');
    toVote(s);
    bad(act(s, 'eve', { type: 'vote', target: s.r.order[0] }), 'waiting player cannot vote');
    fire(s);
    fire(s); // reveal → next round
    expect(s.round, 'newcomer plays from the next round').toBe(2);
    expect(s.r.order).toContain('eve');
    expect(s.waiting).toEqual([]);
    expect(G.view(s, 'eve').role, 'newcomer is a player now').toBe('player');
  });
  it('joining after the game is over is ignored', () => {
    const s = mk();
    s.phase = 'over';
    G.playerJoined!(s, 'zed');
    expect(s.waiting).toEqual([]);
  });
  it('a non-odd player leaves on their clue turn; votes for a leaver are dropped', () => {
    const s = mk({ laps: 2 }, P);
    fire(s);
    while (s.r.queue[0].p === s.r.odd) act(s, s.r.odd, { type: 'clue', text: 'hmm' });
    const leaver = s.r.queue[0].p;
    T += 5000;
    G.playerLeft!(s, leaver);
    expect(s.r.order, 'leaver removed from turn order').not.toContain(leaver);
    expect(s.r.queue.every((t) => t.p !== leaver)).toBe(true);
    expect(s.phase, 'next player gets a fresh turn timer').toBe('clues');
    expect(s.deadline).toBe(T + 30_000);
    giveAllClues(s);
    act(s, 'ann', { type: 'skip' });
    expect(s.phase === 'vote' || !s.r.order.includes('ann'), 'voting').toBe(true);
    const [a, b, c] = s.r.order.filter((p) => p !== s.r.odd);
    act(s, a, { type: 'vote', target: b });
    act(s, c, { type: 'vote', target: b });
    G.playerLeft!(s, b);
    expect(s.r.votes, 'votes for a leaver are dropped').not.toHaveProperty(a);
    expect(s.r.votes).not.toHaveProperty(c);
    expect(s.phase, 'still voting').toBe('vote');
    act(s, a, { type: 'vote', target: s.r.odd });
    act(s, c, { type: 'vote', target: s.r.odd });
    act(s, s.r.odd, { type: 'vote', target: a });
    expect(s.phase, 'all remaining voted → resolved').toBe('guess');
  });
  it('the odd one leaves mid-round → reveal, no points, next round', () => {
    const s = mk({ laps: 1 }, P);
    fire(s);
    const odd = s.r.odd;
    G.playerLeft!(s, odd);
    expect(s.phase, 'odd one left → reveal').toBe('reveal');
    expect(s.r.outcome).toBe('left');
    expect(Object.values(s.r.points).every((n) => n === 0), 'no points').toBe(true);
    expect(G.view(s, null).word, 'word revealed').toBe(s.r.word);
    fire(s);
    expect(s.phase, 'next round without them').toBe('deal');
    expect(s.round).toBe(2);
    expect(s.r.order).not.toContain(odd);
  });
  it('fewer than 3 remain → game ends with current scores', () => {
    const s = mk({}, P.slice(0, 3));
    s.scores[s.players[0]] = 3;
    const keep = s.players[0];
    G.playerLeft!(s, s.players[2]);
    expect(s.phase, 'fewer than 3 → game over').toBe('over');
    expect(s.endedEarly).toBe(true);
    const res = G.result(s)!;
    expect(res.winners, 'result uses current scores').toEqual([keep]);
    expect(res.summary).toMatch(/too few/);
    G.playerLeft!(s, s.players[0]);
    expect(s.phase).toBe('over');
  });
  it('round aborted when too few remain in it; next round includes the newcomer', () => {
    const s = mk({}, P.slice(0, 3));
    G.playerJoined!(s, 'eve');
    const leaver = s.r.order.find((p) => p !== s.r.odd)!;
    G.playerLeft!(s, leaver);
    expect(s.phase, 'round aborted when too few remain in it').toBe('reveal');
    expect(s.r.outcome).toBe('aborted');
    fire(s);
    expect(s.phase, 'next round includes the newcomer').toBe('deal');
    expect(s.r.order).toHaveLength(3);
    expect(s.r.order).toContain('eve');
  });
  it('last unready player leaves at the reveal → deadline pulled to now', () => {
    const s = mk({}, P);
    toVote(s);
    fire(s);
    const [first, ...rest] = s.r.order;
    for (const p of rest) act(s, p, { type: 'ready' });
    expect(s.phase, 'waiting for one').toBe('reveal');
    G.playerLeft!(s, first);
    expect(s.deadline, 'deadline pulled to now').toBe(T);
    fire(s);
    expect(s.phase, 'next round').toBe('deal');
    expect(s.round).toBe(2);
  });
  it('a waiting player leaving does not affect the round', () => {
    const s = mk({}, P);
    G.playerJoined!(s, 'fay');
    const before = JSON.stringify(s.r);
    G.playerLeft!(s, 'fay');
    expect(s.waiting).toEqual([]);
    expect(JSON.stringify(s.r)).toBe(before);
  });
  it('a player leaving between rounds while not in the round (joined late) is only removed from players', () => {
    const s = mk({}, P);
    s.players.push('zed');
    G.playerLeft!(s, 'zed');
    expect(s.players).not.toContain('zed');
    expect(s.phase).toBe('deal');
  });
  it('leaving at the reveal while others are not ready keeps the timer', () => {
    const s = mk({}, P);
    toVote(s);
    fire(s);
    const d = s.deadline;
    G.playerLeft!(s, s.r.order[0]);
    expect(s.deadline).toBe(d);
  });
  it('remaining all ready in deal/discuss → phase advances when someone leaves', () => {
    const s = mk({}, P);
    const leaver = others(s)[0];
    for (const p of s.r.order) if (p !== leaver) act(s, p, { type: 'ready' });
    expect(s.phase).toBe('deal');
    G.playerLeft!(s, leaver);
    expect(s.phase).toBe('clues');

    const d = mk({ laps: 1 }, P);
    fire(d);
    giveAllClues(d);
    const leaver2 = others(d)[0];
    for (const p of d.r.order) if (p !== leaver2) act(d, p, { type: 'ready' });
    G.playerLeft!(d, leaver2);
    expect(d.phase).toBe('vote');
  });
  it('the last clue-giver leaving ends the clue phase', () => {
    const s = mk({ laps: 1 }, P);
    fire(s);
    const last = others(s)[0];
    s.r.queue = [{ p: last, lap: 0 }];
    G.playerLeft!(s, last);
    expect(s.phase).toBe('discuss');
    expect(s.deadline).toBe(T + 60_000);
  });
  it('the only player yet to vote leaving resolves the vote', () => {
    const s = mk({}, P);
    toVote(s);
    const [x, y] = others(s);
    for (const p of s.r.order) if (p !== x) act(s, p, { type: 'vote', target: p === y ? s.r.odd : y });
    expect(s.phase).toBe('vote');
    G.playerLeft!(s, x);
    expect(s.r.resolved).toBe(true);
    expect(s.r.accused).toBe(y);
    expect(s.r.outcome).toBe('escaped');
  });
  it('leaving when it is not your clue turn keeps the current deadline', () => {
    const s = mk({ laps: 1 }, P);
    fire(s);
    const d = s.deadline;
    const notTurn = others(s).find((p) => p !== s.r.queue[0].p)!;
    T += 1000;
    G.playerLeft!(s, notTurn);
    expect(s.phase).toBe('clues');
    expect(s.deadline).toBe(d);
  });
});
