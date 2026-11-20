// Unit tests for Find Match: the card construction and the round/scoring rules. Run: npx tsx scripts/test-findmatch.ts
import {
  FM_DECK,
  FM_ORDER,
  FM_SYMBOLS,
  FM_TIMING,
  buildDeck,
  findmatch,
  layoutCard,
  matchOf,
  type FmState,
  type FmView,
} from '../shared/games/findmatch.ts';
import { isError, type ActionReturn } from '../shared/games/types.ts';

let failures = 0;
const ok = (cond: unknown, msg: string) => {
  if (cond) console.log('ok -', msg);
  else {
    failures++;
    console.error('FAIL -', msg);
  }
};

function rng(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const unwrap = <S>(r: ActionReturn<S>, what: string): S => {
  if (isError(r)) throw new Error(`${what}: ${r.error}`);
  return r.state;
};

// ---------- card construction ----------
for (const n of [2, 3, 5, 7]) {
  const deck = buildDeck(n);
  const N = n * n + n + 1;
  ok(deck.length === N, `order ${n}: ${N} cards`);
  ok(deck.every((c) => c.length === n + 1 && new Set(c).size === n + 1), `order ${n}: every card has ${n + 1} distinct symbols`);
  ok(deck.every((c) => c.every((s) => Number.isInteger(s) && s >= 0 && s < N)), `order ${n}: symbols are 0..${N - 1}`);
  const uses = new Array(N).fill(0);
  deck.forEach((c) => c.forEach((s) => uses[s]++));
  ok(uses.every((u) => u === n + 1), `order ${n}: every symbol is on exactly ${n + 1} cards`);
  let pairsOk = true;
  for (let i = 0; i < deck.length; i++) {
    for (let j = i + 1; j < deck.length; j++) {
      if (deck[i].filter((s) => deck[j].includes(s)).length !== 1) pairsOk = false;
    }
  }
  ok(pairsOk, `order ${n}: every pair of cards shares exactly one symbol`);
}
ok(FM_DECK.length === 57 && FM_ORDER === 7, 'game deck: order 7, 57 cards');
ok(FM_SYMBOLS.length === 57 && new Set(FM_SYMBOLS).size === 57, '57 distinct emoji symbols');
ok(matchOf(FM_DECK[0], FM_DECK[1]) === FM_DECK[0].find((s) => FM_DECK[1].includes(s)), 'matchOf finds the shared symbol');
{
  const l = layoutCard(FM_DECK[5], rng(3));
  ok(
    [...l.symbols].sort((a, b) => a - b).join() === [...FM_DECK[5]].sort((a, b) => a - b).join() &&
      l.rot.length === 8 &&
      l.size.every((k) => k >= 0.7 && k <= 1.25) &&
      l.rot.every((r) => r >= 0 && r <= 360),
    'layout keeps the symbols and gives each a rotation and size',
  );
}

// ---------- game flow ----------
const realNow = Date.now;
function act(s: FmState, id: string, a: unknown, now: number) {
  Date.now = () => now;
  try {
    return findmatch.action(s, id, a as any, rng());
  } finally {
    Date.now = realNow;
  }
}
function runTick(s: FmState, clock: { now: number }, seed = 7): FmState {
  const at = findmatch.nextTick!(s);
  if (at == null) throw new Error('no timer scheduled');
  clock.now = Math.max(clock.now, at);
  return unwrap(findmatch.tick!(s, clock.now, rng(seed + clock.now)), `tick in ${s.phase}`);
}
const toPlay = (s: FmState, clock: { now: number }) => {
  while (s.phase !== 'play') s = runTick(s, clock);
  return s;
};
const matchFor = (s: FmState, id: string) => matchOf(s.cards[id].symbols, s.centre!.symbols);
const wrongFor = (s: FmState, id: string) => s.cards[id].symbols.find((x) => x !== matchFor(s, id))!;
const tap = (s: FmState, id: string, symbol: number, now: number) => act(s, id, { type: 'tap', round: s.round, symbol }, now);

{
  const s0 = findmatch.setup({ players: ['a', 'b', 'c'], options: {}, random: rng() });
  ok(s0.rounds === 10 && s0.phase === 'intro', 'defaults: 10 rounds, starts with intro');
  ok(findmatch.setup({ players: ['a', 'b'], options: { rounds: 5 }, random: rng() }).rounds === 5, 'rounds option');
  ok(findmatch.setup({ players: ['a', 'b'], options: { rounds: 7 }, random: rng() }).rounds === 10, 'invalid rounds fall back');

  const clock = { now: 1_000_000 };
  let s = runTick(s0, clock);
  ok(s.phase === 'ready' && s.deadline === clock.now + FM_TIMING.start, 'countdown before the first round');
  s = runTick(s, clock);
  ok(s.phase === 'play' && s.centre && Object.keys(s.cards).length === 3, 'round 1 deals a centre card and one card per player');
  const all = [s.centre!, ...Object.values(s.cards)].map((c) => [...c.symbols].sort((x, y) => x - y).join());
  ok(new Set(all).size === 4, 'all dealt cards are different');
  ok(['a', 'b', 'c'].every((id) => s.cards[id].symbols.filter((x) => s.centre!.symbols.includes(x)).length === 1), 'each player shares exactly one symbol with the centre');

  // Views never leak other players' cards or the match during play.
  const va = findmatch.view(s, 'a') as FmView;
  ok(va.mine && va.mine.symbols.join() === s.cards.a.symbols.join() && va.reveal === null, 'player sees own card, no reveal yet');
  const json = JSON.stringify(va);
  ok(!json.includes(JSON.stringify(s.cards.b.symbols)) && !json.includes(JSON.stringify(s.cards.c.symbols)), "view doesn't include other players' cards");
  const spec = findmatch.view(s, null) as FmView;
  ok(spec.mine === null && spec.centre !== null, 'spectator sees only the centre');

  // Too early ticks are refused.
  ok(isError(findmatch.tick!(s, clock.now + 1000, rng())), 'round timer does not fire early');

  // Wrong tap → lockout.
  const t = clock.now + 1200;
  s = unwrap(tap(s, 'a', wrongFor(s, 'a'), t), 'wrong tap');
  ok(s.phase === 'play' && s.players.a.misses === 1 && s.players.a.lockedUntil === t + FM_TIMING.lockout, 'wrong tap locks you out');
  ok(isError(tap(s, 'a', matchFor(s, 'a'), t + 500)), 'taps during the lockout are refused');
  ok((findmatch.view(s, 'a') as FmView).lockedUntil === t + FM_TIMING.lockout, 'view shows your lockout');
  // A centre symbol that isn't on your card is wrong too.
  const offCard = s.centre!.symbols.find((x) => !s.cards.b.symbols.includes(x))!;
  s = unwrap(tap(s, 'b', offCard, t + 600), 'centre-only tap');
  ok(s.players.b.misses === 1 && s.phase === 'play', 'tapping a centre symbol not on your card is a miss');
  ok(isError(tap(s, 'c', 999, t + 600)), 'symbols on neither card are rejected');

  // Correct tap (after lockout) scores; the first one wins.
  const tWin = t + FM_TIMING.lockout + 10;
  const roundBefore = s.round;
  s = unwrap(tap(s, 'a', matchFor(s, 'a'), tWin), 'correct tap');
  ok(s.phase === 'reveal' && s.winner === 'a' && s.players.a.score === 1, 'first correct tap scores and ends the round');
  ok(s.winMs === tWin - s.roundStart && s.players.a.best === s.winMs, 'records how fast it was found');
  const late = tap({ ...s, phase: s.phase } as FmState, 'c', matchFor(s, 'c'), tWin + 5);
  ok(!isError(late) && s.players.c.score === 0 && s.winner === 'a', "a slower correct tap doesn't score");
  ok(!isError(act(s, 'c', { type: 'tap', round: roundBefore - 1, symbol: 0 }, tWin + 5)), 'stale taps from an old round are ignored quietly');

  const rv = findmatch.view(s, 'c') as FmView;
  ok(rv.reveal?.winner === 'a' && rv.reveal.myMatch === matchFor(s, 'c') && rv.reveal.symbol === matchFor(s, 'a'), 'reveal shows winner, their symbol and your match');
  ok(rv.standings[0].id === 'a' && rv.standings[0].rank === 1 && rv.standings[1].rank === 2, 'standings sorted by score');

  // Lockouts reset between rounds; next round deals fresh cards.
  s = unwrap(tap(s, 'b', 0, tWin), 'noop');
  s = runTick(s, clock);
  ok(s.phase === 'play' && s.round === 1 && s.players.a.lockedUntil === 0, 'next round starts after the reveal');

  // Nobody finds it → round times out with no winner.
  const startedAt = s.roundStart;
  s = runTick(s, clock);
  ok(s.phase === 'reveal' && s.winner === null && clock.now === startedAt + FM_TIMING.round, 'round times out with no winner');
}

// ---------- full game, result, joins and leaves ----------
{
  const clock = { now: 2_000_000 };
  let s = findmatch.setup({ players: ['a', 'b'], options: { rounds: 5 }, random: rng(4) });
  s = toPlay(s, clock);
  // Someone joins mid-round: no card until the next round.
  s = unwrap(findmatch.playerJoined!(s, 'z'), 'join');
  ok(isError(tap(s, 'z', s.centre!.symbols[0], clock.now + 10)), 'mid-round joiner waits for the next round');
  const winners = ['a', 'b', 'a', 'z', 'a'];
  for (let r = 0; r < 5; r++) {
    s = toPlay(s, clock);
    ok(s.round === r, `round ${r + 1} in play`);
    if (r === 1) ok(!!s.cards.z, 'joiner gets a card next round');
    s = unwrap(tap(s, winners[r], matchFor(s, winners[r]), clock.now + 100), 'win');
    if (r === 2) s = unwrap(findmatch.playerLeft!(s, 'b'), 'leave');
    s = runTick(s, clock);
  }
  ok(s.phase === 'done' && findmatch.nextTick!(s) === null, 'game ends after the last round');
  const res = findmatch.result(s);
  ok(res && res.winners.join() === 'a' && /3 points/.test(res.summary ?? ''), 'most points wins');
  ok((findmatch.view(s, 'a') as FmView).standings.every((x) => x.id !== 'b'), 'players who left drop off the standings');
}
{
  const clock = { now: 3_000_000 };
  let s = findmatch.setup({ players: ['a', 'b'], options: { rounds: 5 }, random: rng(9) });
  for (const w of ['a', 'b', null, 'a', 'b']) {
    s = toPlay(s, clock);
    if (w) s = unwrap(tap(s, w, matchFor(s, w), clock.now + 50), 'win');
    s = runTick(s, clock);
  }
  const res = findmatch.result(s);
  ok(res?.draw === true && res.winners.length === 0, 'all tied → draw');
  ok(findmatch.result(findmatch.setup({ players: ['a', 'b'], options: {}, random: rng() })) === null, 'no result before the end');
}

if (failures) {
  console.error(`\n${failures} test(s) failed`);
  process.exit(1);
}
console.log('\nall find match tests passed');
