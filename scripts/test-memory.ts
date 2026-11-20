// Unit tests for the Memory module. Run: npx tsx scripts/test-memory.ts
import { startTurnClock, turnClockOf, withTurnTimer } from '../shared/games/turntimer.ts';
import { MEMORY_ICON_SETS, MEMORY_REVEAL_MS, MEMORY_SIZES, memory, type MemoryState } from '../shared/games/memory.ts';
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

/** Fake server clock (the module reads Date.now() when a reveal starts). */
const realNow = Date.now;
let clock = 1_000_000;
function flip(s: MemoryState, id: string, index: number): ActionReturn<MemoryState> {
  Date.now = () => clock;
  try {
    return memory.action(s, id, { type: 'flip', index }, rng());
  } finally {
    Date.now = realNow;
  }
}
const must = (r: ActionReturn<MemoryState>, what: string): MemoryState => {
  if (isError(r)) throw new Error(`${what}: ${r.error}`);
  return r.state;
};
const fresh = (players = ['a', 'b'], options: Record<string, string | number> = {}, seed = 1) =>
  memory.setup({ players, options, random: rng(seed) });

/** Two unmatched cards with the same face. */
function pairOf(s: MemoryState): [number, number] {
  for (let i = 0; i < s.faces.length; i++) {
    if (s.matchedBy[i] !== null) continue;
    const j = s.faces.findIndex((f, k) => k !== i && f === s.faces[i] && s.matchedBy[k] === null);
    if (j >= 0) return [i, j];
  }
  throw new Error('no pair');
}
/** Two unmatched cards with different faces. */
function mismatchOf(s: MemoryState): [number, number] {
  const open = s.faces.map((_, i) => i).filter((i) => s.matchedBy[i] === null);
  for (const i of open) for (const j of open) if (s.faces[i] !== s.faces[j]) return [i, j];
  throw new Error('no mismatch');
}

// ---------- setup ----------
{
  for (const size of MEMORY_SIZES) {
    for (const set of Object.keys(MEMORY_ICON_SETS)) {
      const s = fresh(['a', 'b', 'c'], { size: size.value, icons: set });
      const counts = new Map<string, number>();
      for (const f of s.faces) counts.set(f, (counts.get(f) ?? 0) + 1);
      const good =
        s.faces.length === size.rows * size.cols &&
        [...counts.values()].every((n) => n === 2) &&
        counts.size === s.faces.length / 2 &&
        s.faces.every((f) => MEMORY_ICON_SETS[set].icons.includes(f));
      ok(good, `setup ${size.value} ${set}: ${s.faces.length / 2} distinct pairs from the set`);
    }
  }
  for (const [k, set] of Object.entries(MEMORY_ICON_SETS)) {
    ok(new Set(set.icons).size === set.icons.length, `icon set ${k} has no duplicates`);
    ok(set.icons.length >= Math.max(...MEMORY_SIZES.map((s) => (s.rows * s.cols) / 2)), `icon set ${k} is big enough for every grid`);
  }
  const d = fresh(['a', 'b'], { size: 'bogus', icons: 'nope' });
  ok(d.rows === 4 && d.cols === 6 && d.faces.every((f) => MEMORY_ICON_SETS.animals.icons.includes(f)), 'invalid options fall back to defaults');
  ok(fresh(['a', 'b'], {}, 1).faces.join() !== fresh(['a', 'b'], {}, 2).faces.join(), 'layout depends on the random source');
  ok(memory.meta.minPlayers === 2 && memory.meta.maxPlayers >= 4, 'supports 2+ players');
}

// ---------- hidden info ----------
{
  let s = fresh(['a', 'b']);
  let v = memory.view(s, 'a');
  ok(v.cards.every((c) => c.face === null), 'no faces are visible at the start');
  ok(!s.faces.some((f) => JSON.stringify(memory.view(s, null)).includes(f)), 'spectator view leaks no faces');
  const [x, y] = mismatchOf(s);
  s = must(flip(s, 'a', x), 'flip 1');
  v = memory.view(s, 'b');
  ok(v.cards[x].face === s.faces[x] && v.cards.filter((c) => c.face !== null).length === 1, 'a flipped card is visible to everyone, and only that one');
  const json = JSON.stringify(v);
  ok(s.faces.filter((f) => f !== s.faces[x]).every((f) => !json.includes(f)), 'the serialised view contains no face-down icons');
  s = must(flip(s, 'a', y), 'flip 2');
  clock += MEMORY_REVEAL_MS;
  s = must(memory.tick!(s, clock, rng()), 'tick');
  v = memory.view(s, 'a');
  ok(v.cards[x].face === null && v.cards[y].face === null, 'after the reveal mismatched cards are hidden again');
}

// ---------- turns ----------
{
  let s = fresh(['a', 'b', 'c']);
  ok(isError(flip(s, 'b', 0)), 'cannot flip out of turn');
  ok(isError(flip(s, 'z', 0)), 'non-players cannot flip');
  ok(isError(flip(s, 'a', -1)) && isError(flip(s, 'a', 999)) && isError(flip(s, 'a', 1.5)), 'invalid indices are rejected');
  ok(isError(memory.action(s, 'a', { type: 'nope' } as any, rng())), 'unknown actions are rejected');

  // match → point and go again
  const [p, q] = pairOf(s);
  s = must(flip(s, 'a', p), 'flip p');
  ok(isError(flip(s, 'a', p)), 'cannot flip the same card twice');
  s = must(flip(s, 'a', q), 'flip q');
  ok(s.scores[0] === 1 && s.matchedBy[p] === 0 && s.matchedBy[q] === 0, 'a match scores a point and keeps the pair');
  ok(s.turn === 0 && s.phase === 'pick' && s.up.length === 0, 'after a match the same player goes again');
  ok(isError(flip(s, 'a', p)), 'cannot flip a matched card');
  ok(memory.nextTick!(s) === null, 'no timer after a match');

  // mismatch → reveal → turn passes
  const [x, y] = mismatchOf(s);
  s = must(flip(s, 'a', x), 'flip x');
  s = must(flip(s, 'a', y), 'flip y');
  ok(s.phase === 'reveal' && s.turn === 0 && s.up.length === 2, 'a mismatch stays face-up for a reveal');
  ok(memory.nextTick!(s) === clock + MEMORY_REVEAL_MS, 'the reveal schedules a timer');
  ok(isError(flip(s, 'a', x)) && isError(flip(s, 'c', x)), 'only the next player may act during the reveal');
  ok(isError(memory.tick!(s, clock + 100, rng())), 'an early tick is rejected');
  s = must(memory.tick!(s, clock + MEMORY_REVEAL_MS, rng()), 'tick');
  ok(s.phase === 'pick' && s.turn === 1 && s.up.length === 0 && s.scores[0] === 1, 'after the reveal the turn passes, score unchanged');

  // next player cuts the reveal short
  const [x2, y2] = mismatchOf(s);
  s = must(flip(s, 'b', x2), 'b flip 1');
  s = must(flip(s, 'b', y2), 'b flip 2');
  s = must(flip(s, 'c', x2), 'c flips during reveal');
  ok(s.turn === 2 && s.phase === 'pick' && s.up.length === 1 && s.up[0] === x2, 'the next player can flip during the reveal to skip it');
  ok(memory.view(s, 'a').cards[y2].face === null, '…and the other revealed card is hidden again');

  // wraps around to the first seat
  const z = s.faces.findIndex((f, i) => i !== x2 && f !== s.faces[x2] && s.matchedBy[i] === null);
  s = must(flip(s, 'c', z), 'c flip 2');
  clock += 10_000;
  s = must(memory.tick!(s, clock, rng()), 'tick');
  ok(s.turn === 0, 'turn order wraps around');
}

// ---------- full games / results ----------
/** Plays to the end; on each turn `findPair(seat)` decides whether that player finds a pair or misses. */
function playOut(s: MemoryState, findPair: (seat: number) => boolean): MemoryState {
  let guard = 0;
  while (!memory.result(s) && guard++ < 1000) {
    if (s.phase === 'reveal') {
      clock += MEMORY_REVEAL_MS;
      s = must(memory.tick!(s, clock, rng()), 'tick');
      continue;
    }
    const id = s.seats[s.turn];
    const remaining = s.matchedBy.filter((m) => m === null).length;
    const [i, j] = findPair(s.turn) || remaining === 2 ? pairOf(s) : mismatchOf(s);
    s = must(flip(s, id, i), 'flip');
    s = must(flip(s, id, j), 'flip');
  }
  return s;
}
{
  let s = playOut(fresh(['a', 'b'], { size: '4x4' }), (seat) => seat === 0);
  let r = memory.result(s);
  ok(r && r.winners.length === 1 && r.winners[0] === 'a' && s.scores.join() === '8,0', 'running the table wins 8–0');
  ok(isError(flip(s, 'a', 0)), 'no moves after the game is over');

  // Each player alternates between finding a pair and missing.
  const toggle = new Map<number, boolean>();
  const alt = (seat: number) => {
    const t = !toggle.get(seat);
    toggle.set(seat, t);
    return t;
  };
  s = playOut(fresh(['a', 'b', 'c'], { size: '6x6' }), alt);
  r = memory.result(s);
  ok(r && s.scores.reduce((x, y) => x + y, 0) === 18, 'every pair is scored by exactly one player');
  const best = Math.max(...s.scores);
  ok(r && (r.draw || r.winners.every((id) => s.scores[s.seats.indexOf(id)] === best)), 'winners have the top score');

  s = fresh(['a', 'b', 'c'], { size: '4x4' });
  ok(memory.result(s) === null, 'no result while pairs remain');
  s.matchedBy = s.matchedBy.map(() => 0);
  s.scores = [3, 3, 2];
  r = memory.result(s);
  ok(r && !r.draw && r.winners.join() === 'a,b', 'a shared top score is a shared win');
  s.scores = [3, 3, 3];
  r = memory.result(s);
  ok(r && r.draw && r.winners.length === 0, 'everyone tied is a draw');
}


// ---- turn timer (option) ----
{
  const T = withTurnTimer(memory);
  const s = T.setup({ players: ['a', 'b'], options: { size: '4x4', turnTimer: 30 }, random: rng(3) });
  const c = turnClockOf(s)!;
  ok(c.player === 'a', 'timer: a is on the clock');
  T.tick!(s, c.deadline!, rng(9));
  ok(s.flips === 2, 'timer: out of time → two random cards flipped');
  if (s.phase === 'reveal') {
    ok(c.player === null, 'timer: no clock during the reveal');
    T.tick!(s, s.deadline!, rng(9));
    ok(s.phase === 'pick' && c.player === 'b', 'timer: after the reveal b is on the clock');
  } else ok(c.player === 'a' && s.up.length === 0, 'timer: a lucky match → a goes again with a fresh clock');

  // One card already up: only the second is flipped.
  const t = T.setup({ players: ['a', 'b'], options: { size: '4x4', turnTimer: 30 }, random: rng(4) });
  T.action(t, 'a', { type: 'flip', index: 0 }, rng());
  T.tick!(t, turnClockOf(t)!.deadline!, rng(5));
  ok(t.flips === 2 && t.last?.cards[0] === 0, 'timer: completes a half-flipped pair');
}

if (failures) {
  console.error(`\n${failures} memory test(s) failed`);
  process.exit(1);
}
console.log('\nall memory tests passed');
