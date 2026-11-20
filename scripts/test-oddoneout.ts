// Unit tests for the Odd One Out module (no server). Run: npx tsx scripts/test-oddoneout.ts
import {
  oddoneout as G,
  clock,
  clueUsesWord,
  guessMatches,
  DEAL_MS,
  GUESS_MS,
  PASSED,
  REVEAL_MS,
  VOTE_MS,
  type OddState,
  type OddView,
} from '../shared/games/oddoneout.ts';
import { CATEGORIES } from '../shared/games/oddoneout-words.ts';
import { isError, type ActionReturn } from '../shared/games/types.ts';

let failed = 0;
const ok = (c: unknown, m: string) => {
  if (c) console.log('ok -', m);
  else {
    failed++;
    console.error('FAIL -', m);
  }
};

let seed = 7;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;

let T = 1_000_000;
clock.now = () => T;

const P = ['ann', 'ben', 'cat', 'dan', 'eve'];
const HOST = { hostId: 'ann' };
const opts = (o: Record<string, string | number> = {}) => ({ rounds: 5, laps: 2, clueSecs: 30, discussSecs: 60, decoy: 'off', ...o });
const mk = (o: Record<string, string | number> = {}, players = P.slice(0, 4)) => G.setup({ players, options: opts(o), random: rnd });
const act = (s: OddState, p: string, a: unknown, ctx = HOST) => G.action(s, p, a as any, rnd, ctx);
const good = (r: ActionReturn<OddState>, m: string) => ok(!isError(r), m + (isError(r) ? ` (${r.error})` : ''));
const bad = (r: ActionReturn<OddState>, m: string) => ok(isError(r), m);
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
  ok(s.phase === 'discuss', 'clues done → discuss');
  good(act(s, 'ann', { type: 'skip' }), 'host skips discussion');
  ok(s.phase === 'vote', 'now voting');
};

// ---------- helpers ----------
{
  ok(guessMatches('quibblezork', WORD), 'exact guess (case-insensitive)');
  ok(guessMatches(' Quiblezork ', WORD), 'one deletion accepted for long word');
  ok(guessMatches('Quibblezorc', WORD), 'one substitution accepted');
  ok(!guessMatches('Quiblezorc', WORD), 'two edits rejected');
  ok(guessMatches('owl', 'Owl') && !guessMatches('owls', 'Owl') && !guessMatches('cwl', 'Owl'), 'short words need exact match');
  ok(guessMatches('icecream', 'Ice cream') && guessMatches('Ice-Cream', 'Ice cream'), 'spaces/punctuation ignored');
  ok(guessMatches('Café', 'Cafe'), 'accents ignored');
  ok(!guessMatches('', 'Owl'), 'empty guess never matches');
  ok(clueUsesWord('pizza', 'Pizza') && clueUsesWord('Pizzas', 'Pizza') && clueUsesWord('big pizza', 'Pizza'), 'word / plural / phrase rejected');
  ok(clueUsesWord('P-I-Z-Z-A', 'Pizza') && clueUsesWord('icecream', 'Ice cream'), 'punctuated / joined forms rejected');
  ok(!clueUsesWord('cheese', 'Pizza') && !clueUsesWord('battle', 'Bat'), 'unrelated clue accepted');
  // Word bank sanity.
  ok(CATEGORIES.length >= 20, `${CATEGORIES.length} categories`);
  ok(CATEGORIES.every((c) => c.words.length >= 15 && new Set(c.words).size === c.words.length), 'each category has ≥15 unique words');
}

// ---------- dealing ----------
{
  const s = mk();
  ok(s.phase === 'deal' && s.round === 1 && s.deadline === T + DEAL_MS, 'starts in deal phase with a timer');
  ok(s.r.order.includes(s.r.odd) && s.r.decoy === null, 'odd one picked among players, no decoy');
  ok(CATEGORIES.find((c) => c.name === s.r.category)?.words.includes(s.r.word), 'word belongs to its category');
  for (const p of s.r.order) {
    const v = G.view(s, p);
    if (p === s.r.odd) ok(v.myWord === null && v.youAreOdd, 'odd one sees no word and is told');
    else ok(v.myWord === s.r.word && !v.youAreOdd, `${p} sees the word`);
    ok(v.category === s.r.category && v.role === 'player', `${p} sees the category`);
  }
  const sv = G.view(s, null);
  ok(sv.myWord === null && sv.role === 'spectator' && sv.category === s.r.category, 'spectator: category only');

  const d = mk({ decoy: 'on' });
  ok(d.r.decoy && d.r.decoy !== d.r.word, 'decoy differs from the word');
  ok(CATEGORIES.find((c) => c.name === d.r.category)?.words.includes(d.r.decoy!), 'decoy is from the same category');
  const ov = G.view(d, d.r.odd);
  ok(ov.myWord === d.r.decoy && !ov.youAreOdd, 'decoy odd one sees the decoy and is not told');
  // Ready-up skips the deal timer.
  for (const p of s.r.order.slice(0, -1)) good(act(s, p, { type: 'ready' }), 'ready');
  ok(s.phase === 'deal', 'still dealing until all ready');
  good(act(s, s.r.order.at(-1)!, { type: 'ready' }), 'last ready');
  ok(s.phase === 'clues', 'all ready → clues');
  bad(act(s, 'zed', { type: 'ready' }), 'outsider cannot ready');
}

// ---------- clue turns ----------
{
  const s = mk({ laps: 2 });
  setWord(s);
  bad(act(s, s.r.order[0], { type: 'clue', text: 'early' }), 'no clues during the deal');
  fire(s);
  ok(s.phase === 'clues', 'deal timer → clues');
  const order = s.r.order;
  ok(order.length === 4 && s.r.queue.length === 8, 'two laps of four turns');
  const v0 = G.view(s, order[1]);
  ok(v0.turn === order[0] && v0.lap === 0, 'first player in order has the turn');
  bad(act(s, order[1], { type: 'clue', text: 'nope' }), 'out-of-turn clue rejected');
  const first = order[0];
  if (first !== s.r.odd) {
    bad(act(s, first, { type: 'clue', text: WORD.toUpperCase() }), 'secret word rejected as a clue');
    bad(act(s, first, { type: 'clue', text: `${WORD}s` }), 'plural of the word rejected');
  }
  bad(act(s, first, { type: 'clue', text: '   ' }), 'empty clue rejected');
  bad(act(s, first, { type: 'clue', text: 'x'.repeat(25) }), 'clue over 24 chars rejected');
  good(act(s, first, { type: 'clue', text: '  a   short  one ' }), 'short clue accepted');
  ok(s.r.clues[first][0].text === 'a short one', 'clue whitespace cleaned');
  ok(G.view(s, null).turn === order[1], 'turn moves on');
  const before = T;
  fire(s);
  ok(s.r.clues[order[1]][0].text === PASSED && s.r.clues[order[1]][0].passed, 'timeout → passed');
  ok(s.deadline === before + 30_000 || s.deadline === T + 30_000, 'next turn gets a fresh timer');
  ok(G.view(s, null).turn === order[2], 'turn after a pass');
  // Early tick does nothing.
  ok(isError(G.tick!(s, T + 1, rnd)), 'tick before the deadline is a no-op');
  giveAllClues(s);
  ok(s.phase === 'discuss', 'after all laps → discussion');
  const v = G.view(s, null);
  ok(order.every((p) => v.clues[p].length === 2), 'clue table: every player has two clues');
  ok(s.deadline === T + 60_000, 'discussion timer from option');

  // The odd one's clue matching the real word isn't rejected (rejecting it would leak the word).
  const s2 = mk({ laps: 1 });
  setWord(s2);
  fire(s2);
  while (s2.r.queue[0].p !== s2.r.odd) act(s2, s2.r.queue[0].p, { type: 'clue', text: 'ok' });
  good(act(s2, s2.r.odd, { type: 'clue', text: WORD }), 'odd one (no decoy) is never told a clue is the word');
  const s3 = mk({ laps: 1, decoy: 'on' });
  setWord(s3, true);
  fire(s3);
  while (s3.r.queue[0].p !== s3.r.odd) act(s3, s3.r.queue[0].p, { type: 'clue', text: 'ok' });
  bad(act(s3, s3.r.odd, { type: 'clue', text: DECOY }), 'decoy holder cannot say their (decoy) word');
  good(act(s3, s3.r.odd, { type: 'clue', text: WORD }), 'decoy holder saying the real word is not flagged');
}

// ---------- discussion ----------
{
  const s = mk();
  fire(s);
  giveAllClues(s);
  bad(act(s, 'ben', { type: 'skip' }, HOST), 'non-host cannot skip');
  for (const p of s.r.order) good(act(s, p, { type: 'ready' }), 'ready to vote');
  ok(s.phase === 'vote' && s.deadline === T + VOTE_MS, 'everyone ready → vote with 30s timer');
  const s2 = mk();
  fire(s2);
  giveAllClues(s2);
  good(act(s2, s2.r.order[0], { type: 'ready' }), 'one ready');
  good(act(s2, s2.r.order[0], { type: 'ready' }), 'toggle unready');
  ok(s2.r.ready.length === 0, 'ready toggles off');
  fire(s2);
  ok(s2.phase === 'vote', 'discussion timer → vote');
}

// ---------- votes ----------
{
  const s = mk();
  setWord(s);
  toVote(s);
  const [a, b, c, d] = s.r.order;
  bad(act(s, a, { type: 'vote', target: a }), 'no self-vote');
  bad(act(s, a, { type: 'vote', target: 'zed' }), 'cannot vote for an outsider');
  bad(act(s, 'zed', { type: 'vote', target: a }), 'outsider cannot vote');
  good(act(s, a, { type: 'vote', target: b }), 'vote');
  good(act(s, a, { type: 'vote', target: c }), 'change vote');
  ok(s.r.votes[a] === c, 'vote changed');
  const vb = G.view(s, b);
  ok(vb.voted.includes(a) && vb.votes === null && vb.myVote === null, 'others see who voted, not for whom');
  ok(G.view(s, a).myVote === c, 'you see your own vote');
  ok(!JSON.stringify(vb).includes(`"${c}"`) || vb.order.includes(c), 'vote target not exposed (sanity)');
  good(act(s, b, { type: 'vote', target: c }), 'vote');
  ok(s.phase === 'vote', 'still voting until everyone voted');
  // Timeout resolves with the votes so far: c has 2 → accused.
  fire(s);
  ok(s.r.resolved && s.r.accused === c, 'vote timeout resolves; most votes accused');
  ok(s.phase === (c === s.r.odd ? 'guess' : 'reveal'), 'next phase depends on whether accused is the odd one');
  void d;
}

// ---------- scoring branches ----------
function round(o: Record<string, string | number>, plan: (s: OddState) => void) {
  const s = mk(o);
  setWord(s);
  toVote(s);
  plan(s);
  return s;
}
// Tie → odd escapes.
{
  const s = round({}, (s) => {
    const [a, b, c, d] = s.r.order;
    act(s, a, { type: 'vote', target: b });
    act(s, b, { type: 'vote', target: a });
    act(s, c, { type: 'vote', target: d });
    act(s, d, { type: 'vote', target: c });
  });
  ok(s.phase === 'reveal' && s.r.outcome === 'tie' && s.r.accused === null, 'tie → no one caught');
  ok(s.scores[s.r.odd] === 2 && others(s).every((p) => s.scores[p] === 0), 'tie: odd one +2');
}
// No votes at all → tie.
{
  const s = round({}, (s) => fire(s));
  ok(s.r.outcome === 'tie' && s.scores[s.r.odd] === 2, 'no votes → odd one escapes');
}
// Wrong person accused → odd escapes.
{
  const s = round({}, (s) => {
    const innocent = others(s)[0];
    for (const p of s.r.order) act(s, p, { type: 'vote', target: p === innocent ? s.r.odd : innocent });
  });
  ok(s.r.outcome === 'escaped' && s.r.accused !== s.r.odd, 'innocent accused → escaped');
  ok(s.scores[s.r.odd] === 2 && others(s).every((p) => s.scores[p] === 0), 'escaped: odd one +2');
}
// Caught, wrong guess.
const caught = (o: Record<string, string | number> = {}) =>
  round(o, (s) => {
    // x, y → odd one; z → x; odd one → z. Odd one: 2 votes, x: 1, z: 1.
    const [x, y, z] = others(s);
    act(s, x, { type: 'vote', target: s.r.odd });
    act(s, y, { type: 'vote', target: s.r.odd });
    act(s, z, { type: 'vote', target: x });
    act(s, s.r.odd, { type: 'vote', target: z });
  });
{
  const s = caught();
  ok(s.phase === 'guess' && s.deadline === T + GUESS_MS, 'odd one caught → guess phase (30s)');
  const [x, y, z] = others(s);
  bad(act(s, x, { type: 'guess', text: WORD }), 'only the odd one can guess');
  const ov = G.view(s, s.r.odd);
  ok(ov.youAreOdd && ov.myWord === null && ov.word === null && !JSON.stringify(ov).includes(WORD), 'guessing odd one still cannot see the word');
  const spec = G.view(s, null);
  ok(spec.odd === s.r.odd && spec.word === null && !JSON.stringify(spec).includes(WORD), 'spectator knows the odd one now but not the word');
  good(act(s, s.r.odd, { type: 'guess', text: 'banana' }), 'guess');
  ok(s.phase === 'reveal' && s.r.outcome === 'caught', 'wrong guess → caught');
  ok(s.scores[s.r.odd] === 0, 'caught: odd one 0');
  ok(s.scores[x] === 2 && s.scores[y] === 2 && s.scores[z] === 1, 'caught: everyone else +1, odd-voters +1 extra');
  const rv = G.view(s, null);
  ok(rv.word === WORD && rv.odd === s.r.odd && rv.votes && rv.points && rv.guess === 'banana', 'reveal shows word, odd one, votes, guess, points');
  ok(rv.history.length === 1 && rv.history[0].outcome === 'caught', 'history records the round');
}
// Caught, guess timeout.
{
  const s = caught();
  fire(s);
  ok(s.r.outcome === 'caught' && s.r.guess === null, 'guess timeout → caught');
}
// Caught, close guess steals.
{
  const s = caught();
  good(act(s, s.r.odd, { type: 'guess', text: 'quiblezork' }), 'close guess');
  ok(s.r.outcome === 'guessed' && s.scores[s.r.odd] === 2 && others(s).every((p) => s.scores[p] === 0), 'correct guess: odd +2, others 0');
}
// Decoy: caught odd one learns they were odd; decoy shown at reveal.
{
  const s = caught({ decoy: 'on' });
  s.r.decoy = DECOY;
  const ov = G.view(s, s.r.odd);
  ok(ov.youAreOdd && ov.myWord === DECOY && !JSON.stringify(ov).includes(WORD), 'decoy odd one told once caught, still no word');
  act(s, s.r.odd, { type: 'guess', text: 'nope' });
  const rv = G.view(s, null);
  ok(rv.decoy === DECOY && rv.word === WORD, 'reveal shows word and decoy');
}

// ---------- hidden information: no leaks before the reveal ----------
{
  for (const decoy of ['off', 'on']) {
    const s = mk({ decoy, laps: 1 }, P);
    setWord(s, decoy === 'on');
    G.playerJoined!(s, 'fay');
    const odd = s.r.odd;
    const personal = (v: OddView) => {
      const { myWord, youAreOdd, myVote, role, ...rest } = v;
      return JSON.stringify(rest);
    };
    const check = (label: string) => {
      const views = Object.fromEntries([...s.r.order, 'fay', 'zed'].map((p) => [p, G.view(s, p)]));
      const spec = G.view(s, null);
      for (const [p, v] of Object.entries(views)) {
        const j = JSON.stringify(v);
        ok(v.odd === null && v.accused === null && v.word === null && v.votes === null, `${label}/${decoy}: ${p} has no reveal fields`);
        if (p === odd || !s.r.order.includes(p)) ok(!j.includes(WORD), `${label}/${decoy}: ${p} cannot see the word`);
        if (p !== odd) ok(!j.includes(DECOY), `${label}/${decoy}: ${p} cannot see the decoy`);
        // Everyone's view is the same apart from personal fields → nothing singles out the odd one.
        ok(personal(v) === personal(spec), `${label}/${decoy}: ${p}'s shared view equals the spectator view`);
      }
      ok(!JSON.stringify(spec).includes(WORD) && spec.myWord === null, `${label}/${decoy}: spectator sees no word`);
      if (decoy === 'on') {
        const a = views[odd];
        const b = views[s.r.order.find((p) => p !== odd)!];
        ok(a.youAreOdd === false && b.youAreOdd === false && typeof a.myWord === 'string', `${label}: decoy odd one looks like everyone else`);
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
  }
}

// ---------- rounds, rotation, game end ----------
{
  const s = mk({ rounds: 5, laps: 1 }, P);
  const odds: string[] = [];
  const starters: string[] = [];
  const cats: string[] = [];
  for (let i = 0; i < 5; i++) {
    odds.push(s.r.odd);
    starters.push(s.r.order[0]);
    cats.push(s.r.category);
    ok(s.round === i + 1, `round ${i + 1}`);
    toVote(s);
    fire(s); // vote timeout → tie
    ok(s.phase === 'reveal' && s.deadline === T + REVEAL_MS, 'reveal with timer');
    ok(G.result(s) === null, 'no result mid-game');
    if (i < 4) {
      fire(s);
      ok(s.phase === 'deal', 'reveal timer → next round');
    }
  }
  ok(new Set(odds).size === 5, `different odd one every round (${odds.join(',')})`);
  ok(new Set(starters).size === 5, 'clue order start rotates');
  ok(cats.every((c, i) => i === 0 || c !== cats[i - 1]), 'category never repeats back to back');
  good(act(s, 'ann', { type: 'skip' }), 'host continues after final reveal');
  ok(s.phase === 'over' && G.nextTick!(s) === null, 'game over after the last round');
  const res = G.result(s)!;
  // Every round was a tie, so each player was odd once with +2 → all tied.
  ok(res && res.draw && res.winners.length === 0, 'all tied → draw');
  bad(act(s, 'ann', { type: 'ready' }), 'no actions after the end');
}
{
  // Clear winner, and shared winners.
  const s = mk({ rounds: 3, laps: 1 });
  s.round = 3;
  s.scores = { [s.players[0]]: 5, [s.players[1]]: 3, [s.players[2]]: 5, [s.players[3]]: 1 };
  s.phase = 'reveal';
  s.deadline = T;
  fire(s);
  const res = G.result(s)!;
  ok(s.phase === 'over' && res.winners.length === 2 && res.winners.includes(s.players[0]) && res.winners.includes(s.players[2]), 'ties on top → multiple winners');
}

// ---------- join / leave ----------
{
  const s = mk({ laps: 1 });
  G.playerJoined!(s, 'eve');
  ok(s.waiting.includes('eve') && !s.r.order.includes('eve'), 'newcomer waits');
  const ev = G.view(s, 'eve');
  ok(ev.role === 'waiting' && ev.myWord === null, 'newcomer spectates without the word');
  fire(s);
  bad(act(s, 'eve', { type: 'clue', text: 'hi' }), 'waiting player has no clue turn');
  toVote(s);
  bad(act(s, 'eve', { type: 'vote', target: s.r.order[0] }), 'waiting player cannot vote');
  fire(s);
  fire(s); // reveal → next round
  ok(s.round === 2 && s.r.order.includes('eve') && s.waiting.length === 0, 'newcomer plays from the next round');
  ok(G.view(s, 'eve').role === 'player', 'newcomer is a player now');
}
{
  // A non-odd player leaves on their clue turn.
  const s = mk({ laps: 2 }, P);
  fire(s);
  while (s.r.queue[0].p === s.r.odd) act(s, s.r.odd, { type: 'clue', text: 'hmm' });
  const leaver = s.r.queue[0].p;
  T += 5000;
  G.playerLeft!(s, leaver);
  ok(!s.r.order.includes(leaver) && s.r.queue.every((t) => t.p !== leaver), 'leaver removed from turn order');
  ok(s.phase === 'clues' && s.deadline === T + 30_000, 'next player gets a fresh turn timer');
  giveAllClues(s);
  act(s, 'ann', { type: 'skip' });
  ok(s.phase === 'vote' || !s.r.order.includes('ann'), 'voting');
  // Someone votes for a player who then leaves: that vote is dropped.
  const [a, b, c] = s.r.order.filter((p) => p !== s.r.odd);
  act(s, a, { type: 'vote', target: b });
  act(s, c, { type: 'vote', target: b });
  G.playerLeft!(s, b);
  ok(!(a in s.r.votes) && !(c in s.r.votes), 'votes for a leaver are dropped');
  ok(s.phase === 'vote', 'still voting');
  // Remaining: odd, a, c → when everyone voted it resolves.
  act(s, a, { type: 'vote', target: s.r.odd });
  act(s, c, { type: 'vote', target: s.r.odd });
  act(s, s.r.odd, { type: 'vote', target: a });
  ok(s.phase === 'guess', 'all remaining voted → resolved');
}
{
  // The odd one leaves mid-round → reveal, no points, next round.
  const s = mk({ laps: 1 }, P);
  fire(s);
  const odd = s.r.odd;
  G.playerLeft!(s, odd);
  ok(s.phase === 'reveal' && s.r.outcome === 'left', 'odd one left → reveal');
  ok(Object.values(s.r.points).every((n) => n === 0), 'no points');
  ok(G.view(s, null).word === s.r.word, 'word revealed');
  fire(s);
  ok(s.phase === 'deal' && s.round === 2 && !s.r.order.includes(odd), 'next round without them');
}
{
  // Fewer than 3 remain → game ends with current scores.
  const s = mk({}, P.slice(0, 3));
  s.scores[s.players[0]] = 3;
  const keep = s.players[0];
  G.playerLeft!(s, s.players[2]);
  ok(s.phase === 'over' && s.endedEarly, 'fewer than 3 → game over');
  const res = G.result(s)!;
  ok(res.winners.length === 1 && res.winners[0] === keep && /too few/.test(res.summary ?? ''), 'result uses current scores');
}
{
  // 3 in the round + 1 waiting, one leaves → round aborted, game continues with the newcomer.
  const s = mk({}, P.slice(0, 3));
  G.playerJoined!(s, 'eve');
  const leaver = s.r.order.find((p) => p !== s.r.odd)!;
  G.playerLeft!(s, leaver);
  ok(s.phase === 'reveal' && s.r.outcome === 'aborted', 'round aborted when too few remain in it');
  fire(s);
  ok(s.phase === 'deal' && s.r.order.length === 3 && s.r.order.includes('eve'), 'next round includes the newcomer');
}
{
  // Everyone else ready at the reveal, last unready player leaves → the timer advances right away.
  const s = mk({}, P);
  toVote(s);
  fire(s);
  const [first, ...rest] = s.r.order;
  for (const p of rest) act(s, p, { type: 'ready' });
  ok(s.phase === 'reveal', 'waiting for one');
  G.playerLeft!(s, first);
  ok(s.deadline === T, 'deadline pulled to now');
  fire(s);
  ok(s.phase === 'deal' && s.round === 2, 'next round');
}

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log('\nall odd one out tests passed');
