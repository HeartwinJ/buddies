import { describe, it, expect, vi, afterEach } from 'vitest';
import { startTurnClock, turnClockOf, withTurnTimer } from './turntimer.ts';
import { MEMORY_ICON_SETS, MEMORY_REVEAL_MS, MEMORY_SIZES, memory, type MemoryState } from './memory.ts';
import { isError, type ActionReturn } from './types.ts';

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
const errOf = (r: ActionReturn<MemoryState>) => (isError(r) ? r.error : null);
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

describe('setup', () => {
  for (const size of MEMORY_SIZES) {
    for (const set of Object.keys(MEMORY_ICON_SETS)) {
      it(`setup ${size.value} ${set}: distinct pairs from the set`, () => {
        const s = fresh(['a', 'b', 'c'], { size: size.value, icons: set });
        const counts = new Map<string, number>();
        for (const f of s.faces) counts.set(f, (counts.get(f) ?? 0) + 1);
        expect(s.faces.length).toBe(size.rows * size.cols);
        expect([...counts.values()].every((n) => n === 2)).toBe(true);
        expect(counts.size).toBe(s.faces.length / 2);
        expect(s.faces.every((f) => MEMORY_ICON_SETS[set].icons.includes(f))).toBe(true);
      });
    }
  }
  for (const [k, set] of Object.entries(MEMORY_ICON_SETS)) {
    it(`icon set ${k} has no duplicates`, () => {
      expect(new Set(set.icons).size).toBe(set.icons.length);
    });
    it(`icon set ${k} is big enough for every grid`, () => {
      expect(set.icons.length).toBeGreaterThanOrEqual(Math.max(...MEMORY_SIZES.map((s) => (s.rows * s.cols) / 2)));
    });
  }
  it('invalid options fall back to defaults', () => {
    const d = fresh(['a', 'b'], { size: 'bogus', icons: 'nope' });
    expect(d.rows).toBe(4);
    expect(d.cols).toBe(6);
    expect(d.faces.every((f) => MEMORY_ICON_SETS.animals.icons.includes(f))).toBe(true);
  });
  it('layout depends on the random source', () => {
    expect(fresh(['a', 'b'], {}, 1).faces.join()).not.toBe(fresh(['a', 'b'], {}, 2).faces.join());
  });
  it('supports 2+ players', () => {
    expect(memory.meta.minPlayers).toBe(2);
    expect(memory.meta.maxPlayers).toBeGreaterThanOrEqual(4);
  });
  it('starts with everything face down and zeroed', () => {
    const s = fresh(['a', 'b', 'c']);
    expect(s.seats).toEqual(['a', 'b', 'c']);
    expect(s.scores).toEqual([0, 0, 0]);
    expect(s.matchedBy.every((m) => m === null)).toBe(true);
    expect(s.phase).toBe('pick');
    expect(s.turn).toBe(0);
    expect(s.last).toBeNull();
    expect(memory.nextTick!(s)).toBeNull();
  });
});

describe('hidden info', () => {
  it('no faces are visible at the start / spectator view leaks no faces / only flipped cards visible / hidden again after reveal', () => {
    let s = fresh(['a', 'b']);
    let v = memory.view(s, 'a');
    // no faces are visible at the start
    expect(v.cards.every((c) => c.face === null)).toBe(true);
    // spectator view leaks no faces
    expect(s.faces.some((f) => JSON.stringify(memory.view(s, null)).includes(f))).toBe(false);
    const [x, y] = mismatchOf(s);
    s = must(flip(s, 'a', x), 'flip 1');
    v = memory.view(s, 'b');
    // a flipped card is visible to everyone, and only that one
    expect(v.cards[x].face).toBe(s.faces[x]);
    expect(v.cards.filter((c) => c.face !== null).length).toBe(1);
    // the serialised view contains no face-down icons
    const json = JSON.stringify(v);
    expect(s.faces.filter((f) => f !== s.faces[x]).every((f) => !json.includes(f))).toBe(true);
    s = must(flip(s, 'a', y), 'flip 2');
    clock += MEMORY_REVEAL_MS;
    s = must(memory.tick!(s, clock, rng()), 'tick');
    v = memory.view(s, 'a');
    // after the reveal mismatched cards are hidden again
    expect(v.cards[x].face).toBeNull();
    expect(v.cards[y].face).toBeNull();
  });

  it('matched cards stay face up for everyone (incl. spectators) with their finder', () => {
    let s = fresh(['a', 'b']);
    const [p, q] = pairOf(s);
    s = must(flip(s, 'a', p), 'p');
    s = must(flip(s, 'a', q), 'q');
    const v = memory.view(s, null);
    expect(v.cards[p]).toEqual({ face: s.faces[p], by: 0 });
    expect(v.cards[q]).toEqual({ face: s.faces[q], by: 0 });
    expect(v.cards.filter((c) => c.face !== null).length).toBe(2);
    expect(v.pairsLeft).toBe(s.faces.length / 2 - 1);
    expect(v.last).toEqual({ cards: [p, q], match: true, seat: 0 });
    expect(v.streak).toBe(1);
  });

  it('view copies arrays and reports the next seat during a reveal', () => {
    let s = fresh(['a', 'b', 'c']);
    const [x, y] = mismatchOf(s);
    s = must(flip(s, 'a', x), 'x');
    s = must(flip(s, 'a', y), 'y');
    const v = memory.view(s, 'c');
    expect(v.phase).toBe('reveal');
    expect(v.turn).toBe(0);
    expect(v.next).toBe(1);
    expect(v.up).toEqual([x, y]);
    expect(v.up).not.toBe(s.up);
    expect(v.scores).not.toBe(s.scores);
    expect(v.flips).toBe(2);
    expect(v.deadline).toBe(clock + MEMORY_REVEAL_MS);
    expect(memory.view(fresh(), 'a').next).toBe(0);
  });
});

describe('turns', () => {
  it('turn rules', () => {
    let s = fresh(['a', 'b', 'c']);
    // cannot flip out of turn
    expect(errOf(flip(s, 'b', 0))).toBe('Not your turn');
    // non-players cannot flip
    expect(errOf(flip(s, 'z', 0))).toBe('You are not playing');
    // invalid indices are rejected
    expect(errOf(flip(s, 'a', -1))).toBe('Invalid card');
    expect(errOf(flip(s, 'a', 999))).toBe('Invalid card');
    expect(errOf(flip(s, 'a', 1.5))).toBe('Invalid card');
    // unknown actions are rejected
    expect(errOf(memory.action(s, 'a', { type: 'nope' } as any, rng()))).toBe('Unknown action');
    expect(errOf(memory.action(s, 'a', undefined as any, rng()))).toBe('Unknown action');

    // match → point and go again
    const [p, q] = pairOf(s);
    s = must(flip(s, 'a', p), 'flip p');
    // cannot flip the same card twice
    expect(errOf(flip(s, 'a', p))).toBe('That card is already face up');
    s = must(flip(s, 'a', q), 'flip q');
    // a match scores a point and keeps the pair
    expect(s.scores[0]).toBe(1);
    expect(s.matchedBy[p]).toBe(0);
    expect(s.matchedBy[q]).toBe(0);
    // after a match the same player goes again
    expect(s.turn).toBe(0);
    expect(s.phase).toBe('pick');
    expect(s.up.length).toBe(0);
    // cannot flip a matched card
    expect(errOf(flip(s, 'a', p))).toBe('That pair is already found');
    // no timer after a match
    expect(memory.nextTick!(s)).toBeNull();

    // mismatch → reveal → turn passes
    const [x, y] = mismatchOf(s);
    s = must(flip(s, 'a', x), 'flip x');
    s = must(flip(s, 'a', y), 'flip y');
    // a mismatch stays face-up for a reveal
    expect(s.phase).toBe('reveal');
    expect(s.turn).toBe(0);
    expect(s.up.length).toBe(2);
    expect(s.last).toEqual({ cards: [x, y], match: false, seat: 0 });
    // the reveal schedules a timer
    expect(memory.nextTick!(s)).toBe(clock + MEMORY_REVEAL_MS);
    // only the next player may act during the reveal
    expect(errOf(flip(s, 'a', x))).toBe('Wait for the cards to flip back');
    expect(errOf(flip(s, 'c', x))).toBe('Wait for the cards to flip back');
    // an early tick is rejected
    expect(errOf(memory.tick!(s, clock + 100, rng()))).toBe('Too early');
    // a tick within the slack window is accepted
    s = must(memory.tick!(s, clock + MEMORY_REVEAL_MS - 10, rng()), 'tick');
    // after the reveal the turn passes, score unchanged
    expect(s.phase).toBe('pick');
    expect(s.turn).toBe(1);
    expect(s.up.length).toBe(0);
    expect(s.scores[0]).toBe(1);
    expect(s.streak).toBe(0);
    expect(errOf(memory.tick!(s, clock + 1e9, rng()))).toBe('Nothing to do');

    // next player cuts the reveal short
    const [x2, y2] = mismatchOf(s);
    s = must(flip(s, 'b', x2), 'b flip 1');
    s = must(flip(s, 'b', y2), 'b flip 2');
    s = must(flip(s, 'c', x2), 'c flips during reveal');
    // the next player can flip during the reveal to skip it
    expect(s.turn).toBe(2);
    expect(s.phase).toBe('pick');
    expect(s.up).toEqual([x2]);
    // …and the other revealed card is hidden again
    expect(memory.view(s, 'a').cards[y2].face).toBeNull();

    // wraps around to the first seat
    const z = s.faces.findIndex((f, i) => i !== x2 && f !== s.faces[x2] && s.matchedBy[i] === null);
    s = must(flip(s, 'c', z), 'c flip 2');
    clock += 10_000;
    s = must(memory.tick!(s, clock, rng()), 'tick');
    // turn order wraps around
    expect(s.turn).toBe(0);
  });

  it('an invalid card during a reveal is rejected before the reveal is cut short', () => {
    let s = fresh(['a', 'b']);
    const [x, y] = mismatchOf(s);
    s = must(flip(s, 'a', x), 'x');
    s = must(flip(s, 'a', y), 'y');
    expect(errOf(flip(s, 'b', 999))).toBe('Invalid card');
    expect(s.phase).toBe('reveal');
  });

  it('the reveal deadline comes from Date.now()', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(5_000);
      const s = fresh(['a', 'b']);
      const [x, y] = mismatchOf(s);
      memory.action(s, 'a', { type: 'flip', index: x }, rng());
      memory.action(s, 'a', { type: 'flip', index: y }, rng());
      expect(s.deadline).toBe(5_000 + MEMORY_REVEAL_MS);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('full games / results', () => {
  it('running the table wins 8–0; no moves after the game is over', () => {
    const s = playOut(fresh(['a', 'b'], { size: '4x4' }), (seat) => seat === 0);
    const r = memory.result(s);
    expect(r?.winners).toEqual(['a']);
    expect(r?.summary).toBe('Won with 8 pairs');
    expect(s.scores.join()).toBe('8,0');
    expect(errOf(flip(s, 'a', 0))).toBe('Game is over');
    expect(memory.view(s, 'a').pairsLeft).toBe(0);
  });

  it('every pair is scored by exactly one player; winners have the top score', () => {
    const toggle = new Map<number, boolean>();
    const alt = (seat: number) => {
      const t = !toggle.get(seat);
      toggle.set(seat, t);
      return t;
    };
    const s = playOut(fresh(['a', 'b', 'c'], { size: '6x6' }), alt);
    const r = memory.result(s);
    expect(r).not.toBeNull();
    expect(s.scores.reduce((x, y) => x + y, 0)).toBe(18);
    const best = Math.max(...s.scores);
    expect(r!.draw || r!.winners.every((id) => s.scores[s.seats.indexOf(id)] === best)).toBe(true);
  });

  it('result summaries: none while pairs remain, shared win, draw, singular pair', () => {
    const s = fresh(['a', 'b', 'c'], { size: '4x4' });
    // no result while pairs remain
    expect(memory.result(s)).toBeNull();
    s.matchedBy = s.matchedBy.map(() => 0);
    s.scores = [3, 3, 2];
    // a shared top score is a shared win
    expect(memory.result(s)).toEqual({ winners: ['a', 'b'], summary: 'Tied on 3 pairs' });
    s.scores = [3, 3, 3];
    // everyone tied is a draw
    expect(memory.result(s)).toEqual({ winners: [], draw: true, summary: 'Everyone tied on 3 pairs' });
    s.scores = [1, 0, 0];
    expect(memory.result(s)?.summary).toBe('Won with 1 pair');
  });
});

describe('turn timer (option)', () => {
  it('out of time → two random cards flipped, then reveal / go again', () => {
    const T = withTurnTimer(memory);
    const s = T.setup({ players: ['a', 'b'], options: { size: '4x4', turnTimer: 30 }, random: rng(3) });
    const c = turnClockOf(s)!;
    // timer: a is on the clock
    expect(c.player).toBe('a');
    T.tick!(s, c.deadline!, rng(9));
    // timer: out of time → two random cards flipped
    expect(s.flips).toBe(2);
    if (s.phase === 'reveal') {
      // timer: no clock during the reveal
      expect(c.player).toBeNull();
      T.tick!(s, s.deadline!, rng(9));
      // timer: after the reveal b is on the clock
      expect(s.phase).toBe('pick');
      expect(c.player).toBe('b');
    } else {
      // timer: a lucky match → a goes again with a fresh clock
      expect(c.player).toBe('a');
      expect(s.up.length).toBe(0);
    }
  });

  it('timer: completes a half-flipped pair', () => {
    const T = withTurnTimer(memory);
    const t = T.setup({ players: ['a', 'b'], options: { size: '4x4', turnTimer: 30 }, random: rng(4) });
    T.action(t, 'a', { type: 'flip', index: 0 }, rng());
    T.tick!(t, turnClockOf(t)!.deadline!, rng(5));
    expect(t.flips).toBe(2);
    expect(t.last?.cards[0]).toBe(0);
  });

  it('waiting: on the current seat during pick, nobody during a reveal; key changes per pair', () => {
    let s = fresh(['a', 'b']);
    expect(memory.turnTimer!.waiting(s)).toEqual({ player: 'a', key: '0:0' });
    const [p, q] = pairOf(s);
    s = must(flip(s, 'a', p), 'p');
    expect(memory.turnTimer!.waiting(s)).toEqual({ player: 'a', key: '0:0' });
    s = must(flip(s, 'a', q), 'q');
    expect(memory.turnTimer!.waiting(s)).toEqual({ player: 'a', key: '0:2' });
    const [x, y] = mismatchOf(s);
    s = must(flip(s, 'a', x), 'x');
    s = must(flip(s, 'a', y), 'y');
    expect(memory.turnTimer!.waiting(s)).toBeNull();
  });

  it('timeout: a match ends the auto-move after one pair', () => {
    const s = fresh(['a', 'b']);
    const [p, q] = pairOf(s);
    must(flip(s, 'a', p), 'p');
    const down = s.faces.map((_, i) => i).filter((i) => i !== p);
    const pos = down.indexOf(q);
    const r = memory.turnTimer!.timeout(s, 'a', () => (pos + 0.5) / down.length);
    expect(isError(r)).toBe(false);
    expect(s.flips).toBe(2);
    expect(s.last).toEqual({ cards: [p, q], match: true, seat: 0 });
    expect(s.scores[0]).toBe(1);
    expect(s.phase).toBe('pick');
    expect(s.up).toEqual([]);
  });

  it('timeout: random() of 1 is clamped to the last face-down card', () => {
    const s = fresh(['a', 'b']);
    const r = memory.turnTimer!.timeout(s, 'a', () => 0.999999999);
    expect(isError(r)).toBe(false);
    expect(s.up.length === 2 || s.last?.match).toBeTruthy();
    expect(s.last!.cards[0]).toBe(s.faces.length - 1);
  });

  it('timeout: nothing to do for a player who is not up', () => {
    const s = fresh(['a', 'b']);
    expect(memory.turnTimer!.timeout(s, 'b', rng())).toEqual({ error: 'Nothing to flip' });
    expect(s.flips).toBe(0);
  });

  it('timeout: stops when no face-down cards are left', () => {
    const s = fresh(['a', 'b'], { size: '4x4' });
    s.matchedBy = s.matchedBy.map(() => 0);
    expect(memory.turnTimer!.timeout(s, 'a', rng())).toEqual({ error: 'Nothing to flip' });
  });

  it('startTurnClock puts a clock on a hand-built state', () => {
    const s = startTurnClock(memory, fresh(['a', 'b']), 30_000, 100);
    expect(turnClockOf(s)?.player).toBe('a');
    expect(turnClockOf(s)?.deadline).toBe(30_100);
  });
});

afterEach(() => {
  Date.now = realNow;
});
