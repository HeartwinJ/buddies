import { describe, it, expect } from 'vitest';
import {
  arenaSize,
  decodeGrid,
  encodeGrid,
  LT_QUEUE,
  LT_SPEEDS,
  LT_TIMING,
  spawnPoints,
  step,
  trails,
  type Dir,
  type LtState,
  type LtView,
} from './trails.ts';
import { isError, type ActionReturn } from './types.ts';

function rng(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}
const unwrap = <S>(r: ActionReturn<S>, what = 'action'): S => {
  if (isError(r)) throw new Error(`${what}: ${r.error}`);
  return r.state;
};
const errOf = <S>(r: ActionReturn<S>) => (isError(r) ? r.error : null);

const clock = { now: 1_000_000 };
function tick(s: LtState, seed = 3): LtState {
  const at = trails.nextTick!(s);
  if (at == null) throw new Error('no timer');
  clock.now = Math.max(clock.now, at);
  return unwrap(trails.tick!(s, clock.now, rng(seed + clock.now)), `tick in ${s.phase}`);
}
function fresh(n = 2, options: Record<string, string | number> = {}): LtState {
  const ids = Array.from({ length: n }, (_, i) => `p${i + 1}`);
  return trails.setup({ players: ids, options: { target: 3, speed: 'normal', ...options }, random: rng(1) });
}
/** Setup → countdown → play. */
function playing(n = 2, options: Record<string, string | number> = {}): LtState {
  let s = fresh(n, options);
  s = tick(s); // intro → countdown
  expect(s.phase).toBe('countdown');
  s = tick(s); // countdown → play
  expect(s.phase).toBe('play');
  return s;
}
/** Clear the arena and put riders exactly where a test wants them. */
function place(s: LtState, spots: Record<string, { x: number; y: number; dir: Dir }>) {
  s.grid = new Array(s.w * s.h).fill(0);
  for (const [id, p] of Object.entries(spots)) {
    const r = s.riders[id];
    Object.assign(r, p, { alive: true, queue: [], crashedAt: null });
    s.grid[p.y * s.w + p.x] = r.slot + 1;
  }
}
const turn = (s: LtState, id: string, dir: number) => trails.action(s, id, { type: 'turn', dir: dir as Dir }, rng());

describe('grid encoding', () => {
  it('round-trips and compresses empty runs', () => {
    const g = [0, 0, 0, 1, 1, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 8];
    const enc = encodeGrid(g);
    expect(enc).toBe('3aa1b11h');
    expect(Array.from(decodeGrid(enc, g.length))).toEqual(g);
    expect(encodeGrid([0, 0])).toBe('2');
    expect(encodeGrid([3])).toBe('c');
    expect(Array.from(decodeGrid('', 3))).toEqual([0, 0, 0]);
  });
});

describe('setup', () => {
  it('sizes the arena by player count and validates options', () => {
    const s = fresh(4, { target: 5, speed: 'fast' });
    expect(s.target).toBe(5);
    expect(s.ms).toBe(LT_SPEEDS.fast);
    expect({ w: s.w, h: s.h }).toEqual(arenaSize(4));
    expect(s.phase).toBe('intro');
    const bad = fresh(2, { target: 99, speed: 'warp' });
    expect(bad.target).toBe(3);
    expect(bad.ms).toBe(LT_SPEEDS.normal);
    expect(arenaSize(1)).toEqual(arenaSize(2));
    expect(arenaSize(20)).toEqual(arenaSize(8));
  });

  it('spawn points are distinct, inside the arena and not aimed at a wall', () => {
    for (let n = 2; n <= 8; n++) {
      const { w, h } = arenaSize(n);
      const pts = spawnPoints(n, w, h);
      expect(new Set(pts.map((p) => `${p.x},${p.y}`)).size).toBe(n);
      for (const p of pts) {
        expect(p.x).toBeGreaterThanOrEqual(0);
        expect(p.y).toBeGreaterThanOrEqual(0);
        expect(p.x).toBeLessThan(w);
        expect(p.y).toBeLessThan(h);
        // At least 4 free cells ahead.
        const ax = p.x + [0, 1, 0, -1][p.dir] * 4;
        const ay = p.y + [-1, 0, 1, 0][p.dir] * 4;
        expect(ax >= 0 && ay >= 0 && ax < w && ay < h).toBe(true);
      }
    }
  });
});

describe('round flow', () => {
  it('intro → countdown (riders placed) → play on schedule', () => {
    let s = fresh(3);
    expect(trails.nextTick!(s)).toBe(0);
    s = tick(s);
    expect(s.phase).toBe('countdown');
    expect(s.deadline).toBe(clock.now + LT_TIMING.countdown);
    const riders = Object.values(s.riders);
    expect(riders.map((r) => r.slot).sort()).toEqual([0, 1, 2]);
    for (const r of riders) expect(s.grid[r.y * s.w + r.x]).toBe(r.slot + 1);
    // Too early is refused.
    expect(errOf(trails.tick!(s, clock.now, rng()))).toBe('Too early');
    s = tick(s);
    expect(s.phase).toBe('play');
    expect(trails.nextTick!(s)).toBe(clock.now + s.ms);
  });

  it('every tick moves each rider one cell and lays trail', () => {
    let s = playing(2);
    place(s, { p1: { x: 5, y: 5, dir: 1 }, p2: { x: 5, y: 20, dir: 3 } });
    s = tick(s);
    expect(s.t).toBe(1);
    expect([s.riders.p1.x, s.riders.p1.y]).toEqual([6, 5]);
    expect([s.riders.p2.x, s.riders.p2.y]).toEqual([4, 20]);
    expect(s.grid[5 * s.w + 5]).toBe(s.riders.p1.slot + 1);
    expect(s.grid[5 * s.w + 6]).toBe(s.riders.p1.slot + 1);
  });

  it('keeps a steady cadence and never schedules a burst after a late tick', () => {
    let s = playing(2);
    place(s, { p1: { x: 5, y: 5, dir: 1 }, p2: { x: 5, y: 20, dir: 1 } });
    const due = s.nextAt;
    clock.now = due + 500; // server stalled
    s = unwrap(trails.tick!(s, clock.now, rng()));
    expect(s.nextAt).toBeGreaterThanOrEqual(clock.now + s.ms / 2);
  });
});

describe('turning', () => {
  it('queues 90° turns, ignores reversing / same direction, caps the queue', () => {
    let s = playing(2);
    place(s, { p1: { x: 10, y: 10, dir: 1 }, p2: { x: 10, y: 25, dir: 1 } });
    expect(unwrap(turn(s, 'p1', 3)).riders.p1.queue).toEqual([]); // reverse
    expect(unwrap(turn(s, 'p1', 1)).riders.p1.queue).toEqual([]); // same
    const r = turn(s, 'p1', 0);
    expect(isError(r) ? null : r.skipView).toBe(true);
    expect(s.riders.p1.queue).toEqual([0]);
    turn(s, 'p1', 2); // reverse of the queued "up"
    expect(s.riders.p1.queue).toEqual([0]);
    turn(s, 'p1', 3);
    turn(s, 'p1', 2);
    expect(s.riders.p1.queue).toEqual([0, 3, 2]);
    turn(s, 'p1', 1);
    expect(s.riders.p1.queue.length).toBe(LT_QUEUE);
    // One queued turn per tick: up, left, down — a tight U-turn.
    s = tick(s);
    expect([s.riders.p1.x, s.riders.p1.y, s.riders.p1.dir]).toEqual([10, 9, 0]);
    s = tick(s);
    expect([s.riders.p1.x, s.riders.p1.y, s.riders.p1.dir]).toEqual([9, 9, 3]);
    s = tick(s);
    expect([s.riders.p1.x, s.riders.p1.y, s.riders.p1.dir]).toEqual([9, 10, 2]);
    expect(s.riders.p1.alive).toBe(true);
  });

  it('validates input', () => {
    const s = playing(2);
    expect(errOf(turn(s, 'zz', 0))).toBe('You are not playing');
    expect(errOf(trails.action(s, 'p1', { type: 'jump' } as never, rng()))).toBe('Unknown action');
    expect(errOf(trails.action(s, 'p1', null as never, rng()))).toBe('Unknown action');
    expect(errOf(turn(s, 'p1', 4))).toBe('Invalid direction');
    expect(errOf(turn(s, 'p1', 1.5))).toBe('Invalid direction');
    expect(errOf(trails.action(s, 'p1', { type: 'turn', dir: '1' } as never, rng()))).toBe('Invalid direction');
  });

  it('accepts turns during the countdown, drops them between rounds and after a crash', () => {
    let s = fresh(2);
    s = tick(s);
    const d = s.riders.p1.dir;
    const side = ((d + 1) % 4) as Dir;
    turn(s, 'p1', side);
    expect(s.riders.p1.queue).toEqual([side]);
    s = tick(s); // play
    s.riders.p2.alive = false;
    turn(s, 'p2', (s.riders.p2.dir + 1) % 4);
    expect(s.riders.p2.queue).toEqual([]);
    s.phase = 'roundover';
    turn(s, 'p1', (s.riders.p1.dir + 1) % 4);
    expect(s.riders.p1.queue).toEqual([side]);
  });
});

describe('collisions', () => {
  it('a wall knocks you out and the last rider wins the round', () => {
    let s = playing(2);
    place(s, { p1: { x: s.w - 1, y: 5, dir: 1 }, p2: { x: 5, y: 20, dir: 1 } });
    s = tick(s);
    expect(s.riders.p1.alive).toBe(false);
    expect(s.riders.p1.crashedAt).toBe(1);
    expect(s.riders.p2.alive).toBe(true);
    expect(s.phase).toBe('roundover');
    expect(s.roundWinner).toBe('p2');
    expect(s.riders.p2.wins).toBe(1);
    expect(s.deadline).toBe(clock.now + LT_TIMING.roundOver);
  });

  for (const [name, x, y, dir] of [
    ['top', 5, 0, 0],
    ['left', 0, 5, 3],
    ['bottom', 5, 999, 2],
  ] as const) {
    it(`crashes into the ${name} wall`, () => {
      let s = playing(2);
      place(s, { p1: { x, y: Math.min(y, s.h - 1), dir }, p2: { x: 20, y: 20, dir: 1 } });
      s = tick(s);
      expect(s.riders.p1.alive).toBe(false);
    });
  }

  it('trails (anyone’s, including your own) knock you out', () => {
    let s = playing(3);
    place(s, { p1: { x: 10, y: 10, dir: 1 }, p2: { x: 20, y: 20, dir: 1 }, p3: { x: 30, y: 5, dir: 1 } });
    s.grid[10 * s.w + 11] = s.riders.p2.slot + 1; // p2 trail ahead of p1
    s.grid[20 * s.w + 21] = s.riders.p2.slot + 1; // p2's own trail ahead of p2
    s = tick(s);
    expect(s.riders.p1.alive).toBe(false);
    expect(s.riders.p2.alive).toBe(false);
    expect(s.riders.p3.alive).toBe(true);
    // The crashed rider stays in place; its trail stays on the board.
    expect([s.riders.p1.x, s.riders.p1.y]).toEqual([10, 10]);
    expect(s.roundWinner).toBe('p3');
  });

  it('two riders entering the same cell both crash (a draw round)', () => {
    let s = playing(2);
    place(s, { p1: { x: 10, y: 10, dir: 1 }, p2: { x: 12, y: 10, dir: 3 } });
    s = tick(s);
    expect(s.riders.p1.alive).toBe(false);
    expect(s.riders.p2.alive).toBe(false);
    expect(s.grid[10 * s.w + 11]).toBe(0);
    expect(s.phase).toBe('roundover');
    expect(s.roundWinner).toBeNull();
    expect(s.riders.p1.wins + s.riders.p2.wins).toBe(0);
  });

  it('adjacent riders driving at each other both crash (each hits the other’s head)', () => {
    let s = playing(2);
    place(s, { p1: { x: 10, y: 10, dir: 1 }, p2: { x: 11, y: 10, dir: 3 } });
    s = tick(s);
    expect(s.riders.p1.alive).toBe(false);
    expect(s.riders.p2.alive).toBe(false);
    expect(s.roundWinner).toBeNull();
  });

  it('the cell a rider just left is solid trail', () => {
    let s = playing(3);
    // p1 at (10,10) heading right into (11,10) which p2 just left this same tick: p2's trail is there.
    place(s, { p1: { x: 10, y: 10, dir: 1 }, p2: { x: 11, y: 10, dir: 1 }, p3: { x: 30, y: 30, dir: 0 } });
    s = tick(s);
    expect(s.riders.p1.alive).toBe(false);
    expect(s.riders.p2.alive).toBe(true);
    expect(s.phase).toBe('play');
  });

  it('step() leaves dead riders alone', () => {
    const s = playing(3);
    place(s, { p1: { x: 10, y: 10, dir: 1 }, p2: { x: 20, y: 10, dir: 1 }, p3: { x: 30, y: 10, dir: 1 } });
    s.riders.p3.alive = false;
    step(s);
    expect([s.riders.p3.x, s.riders.p3.y]).toEqual([30, 10]);
  });
});

describe('match', () => {
  it('next round resets the arena; first to the target wins the match', () => {
    let s = playing(2, { target: 3 });
    for (let round = 0; round < 3; round++) {
      place(s, { p1: { x: 5, y: 5, dir: 1 }, p2: { x: s.w - 1, y: 20, dir: 1 } });
      s = tick(s);
      expect(s.roundWinner).toBe('p1');
      s = tick(s); // roundover → next countdown or done
      if (round < 2) {
        expect(s.phase).toBe('countdown');
        expect(s.round).toBe(round + 1);
        expect(s.grid.filter((c) => c).length).toBe(2);
        expect(trails.result(s)).toBeNull();
        s = tick(s);
      }
    }
    expect(s.phase).toBe('done');
    expect(trails.nextTick!(s)).toBeNull();
    expect(errOf(trails.tick!(s, clock.now + 10_000, rng()))).toBe('Game over');
    expect(trails.result(s)).toEqual({ winners: ['p1'], summary: 'First to 3 round wins' });
  });

  it('single-round matches end after one round', () => {
    let s = playing(2, { target: 1 });
    place(s, { p1: { x: 5, y: 5, dir: 1 }, p2: { x: s.w - 1, y: 20, dir: 1 } });
    s = tick(s);
    s = tick(s);
    expect(trails.result(s)?.summary).toBe('Last one riding');
  });

  it('a draw round gives nobody a point and plays on', () => {
    let s = playing(2, { target: 1 });
    place(s, { p1: { x: 10, y: 10, dir: 1 }, p2: { x: 12, y: 10, dir: 3 } });
    s = tick(s);
    s = tick(s);
    expect(s.phase).toBe('countdown');
  });

  it('result handles ties and everyone leaving', () => {
    const s = playing(3);
    s.phase = 'done';
    s.riders.p1.wins = 2;
    s.riders.p2.wins = 2;
    expect(trails.result(s)).toEqual({ winners: ['p1', 'p2'], summary: 'Tied on 2 rounds' });
    s.riders.p3.wins = 2;
    expect(trails.result(s)).toEqual({ winners: [], draw: true, summary: 'Everyone tied on 2' });
    for (const r of Object.values(s.riders)) r.left = true;
    expect(trails.result(s)).toEqual({ winners: [], draw: true, summary: 'Everyone left' });
  });
});

describe('players coming and going', () => {
  it('a late joiner watches until the next round, then rides', () => {
    let s = playing(2);
    s = unwrap(trails.playerJoined!(s, 'p3'));
    expect(s.riders.p3.slot).toBe(-1);
    expect(errOf(turn(s, 'p3', 0))).toBeNull();
    expect(s.riders.p3.queue).toEqual([]);
    const v = trails.view(s, 'p3');
    expect(v.riders.find((r) => r.id === 'p3')).toMatchObject({ slot: -1, alive: false });
    place(s, { p1: { x: 5, y: 5, dir: 1 }, p2: { x: s.w - 1, y: 20, dir: 1 } });
    s = tick(s);
    s = tick(s); // next round
    expect(s.riders.p3.slot).toBeGreaterThanOrEqual(0);
    expect(s.riders.p3.alive).toBe(true);
    expect({ w: s.w, h: s.h }).toEqual(arenaSize(3));
  });

  it('a rider who leaves mid-round crashes; the round ends if one is left', () => {
    let s = playing(3);
    place(s, { p1: { x: 5, y: 5, dir: 1 }, p2: { x: 5, y: 20, dir: 1 }, p3: { x: 5, y: 25, dir: 1 } });
    s = unwrap(trails.playerLeft!(s, 'p3'));
    expect(s.riders.p3.alive).toBe(false);
    expect(s.phase).toBe('play');
    // Still listed (their trail is on the board) but flagged.
    expect(trails.view(s, null).riders.find((r) => r.id === 'p3')?.left).toBe(true);
    // Rejoining brings them back for the next round with their wins.
    s.riders.p3.wins = 1;
    s = unwrap(trails.playerJoined!(s, 'p3'));
    expect(s.riders.p3.left).toBe(false);
    expect(s.riders.p3.wins).toBe(1);
    s = unwrap(trails.playerLeft!(s, 'p3'));
    s = unwrap(trails.playerLeft!(s, 'p2'));
    // Only p1 is left in the match: it ends.
    expect(s.phase).toBe('done');
    expect(trails.result(s)).toEqual({ winners: ['p1'], summary: 'Last rider in the arena' });
    expect(unwrap(trails.playerLeft!(s, 'nobody'))).toBe(s);
  });

  it('a leaver ends the round when only one rider is left moving', () => {
    let s = playing(3);
    place(s, { p1: { x: 5, y: 5, dir: 1 }, p2: { x: 5, y: 20, dir: 1 }, p3: { x: 5, y: 25, dir: 1 } });
    s.riders.p2.alive = false;
    s = unwrap(trails.playerLeft!(s, 'p3'));
    expect(s.phase).toBe('roundover');
    expect(s.roundWinner).toBe('p1');
  });

  it('marks away / back, and any input clears away', () => {
    let s = playing(2);
    s = unwrap(trails.playerDisconnected!(s, 'p2'));
    expect(trails.view(s, 'p1').riders.find((r) => r.id === 'p2')?.away).toBe(true);
    s = unwrap(trails.playerReconnected!(s, 'p2'));
    expect(s.riders.p2.away).toBe(false);
    s.riders.p2.away = true;
    turn(s, 'p2', 0);
    expect(s.riders.p2.away).toBe(false);
    expect(unwrap(trails.playerReconnected!(s, 'ghost'))).toBe(s);
  });

  it('only the first 8 present players ride a round', () => {
    let s = playing(8);
    s = unwrap(trails.playerJoined!(s, 'p9'));
    for (const id of Object.keys(s.riders)) if (id !== 'p1' && id !== 'p9') s.riders[id].alive = false;
    s = tick(s); // p1 alone → roundover
    s = tick(s);
    expect(s.riders.p9.slot).toBe(-1);
  });
});

describe('view', () => {
  it('is compact: 4 riders mid-round fit in a few KB', () => {
    let s = playing(4);
    for (let i = 0; i < 12; i++) s = tick(s);
    const v: LtView = trails.view(s, 'p1');
    const bytes = JSON.stringify(v).length;
    expect(bytes).toBeLessThan(1500);
    // Even a completely full arena stays small.
    s.grid = s.grid.map((_, i) => (i % 4) + 1);
    expect(JSON.stringify(trails.view(s, 'p1')).length).toBeLessThan(4000);
    expect(Array.from(decodeGrid(trails.view(s, null).grid, s.w * s.h))).toEqual(s.grid);
  });

  it('lists riders in slot order with waiting players last', () => {
    let s = playing(2);
    s = unwrap(trails.playerJoined!(s, 'late'));
    const ids = trails.view(s, null).riders.map((r) => r.id);
    expect(ids[ids.length - 1]).toBe('late');
  });
});
