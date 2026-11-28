import { describe, it, expect } from 'vitest';
import {
  blast,
  blastzone,
  BZ_FLAME,
  BZ_FUSE,
  BZ_H,
  BZ_MAX_BOMBS,
  BZ_SHRINK_EVERY,
  BZ_SPAWNS,
  BZ_SPEED,
  BZ_SPIRAL,
  BZ_TICK,
  BZ_TIMING,
  BZ_W,
  explode,
  layout,
  step,
  walkable,
  type BzState,
  type Dir,
} from './blastzone.ts';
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
const at = (x: number, y: number) => y * BZ_W + x;

const clock = { now: 5_000_000 };
function tick(s: BzState, seed = 3): BzState {
  const due = blastzone.nextTick!(s);
  if (due == null) throw new Error('no timer');
  clock.now = Math.max(clock.now, due);
  return unwrap(blastzone.tick!(s, clock.now, rng(seed + clock.now)), `tick in ${s.phase}`);
}
function ticks(s: BzState, n: number) {
  for (let i = 0; i < n; i++) s = tick(s);
  return s;
}
function fresh(n = 2, options: Record<string, string | number> = {}): BzState {
  const ids = Array.from({ length: n }, (_, i) => `p${i + 1}`);
  return blastzone.setup({ players: ids, options: { target: 3, limit: 90, ...options }, random: rng(1) });
}
function playing(n = 2, options: Record<string, string | number> = {}): BzState {
  let s = fresh(n, options);
  s = tick(s);
  expect(s.phase).toBe('countdown');
  s = tick(s);
  expect(s.phase).toBe('play');
  return s;
}
/** Empty arena (pillars only) with players where the test wants them. */
function arena(s: BzState, spots: Record<string, [number, number]>) {
  s.cells = s.cells.map((c) => (c === '#' ? '#' : '.'));
  s.hidden = {};
  s.items = {};
  s.bombs = [];
  s.flames = {};
  for (const [id, [x, y]] of Object.entries(spots)) Object.assign(s.players[id], { x, y, alive: true, held: -1, tap: -1, cool: 0 });
}
const move = (s: BzState, id: string, dir: number) => blastzone.action(s, id, { type: 'move', dir: dir as Dir }, rng());
const bomb = (s: BzState, id: string) => blastzone.action(s, id, { type: 'bomb' }, rng());

describe('arena', () => {
  it('the closing spiral covers every open cell once, outside in', () => {
    const open: number[] = [];
    for (let y = 1; y < BZ_H - 1; y++) for (let x = 1; x < BZ_W - 1; x++) if (!(x % 2 === 0 && y % 2 === 0)) open.push(at(x, y));
    expect([...BZ_SPIRAL].sort((a, b) => a - b)).toEqual(open.sort((a, b) => a - b));
    expect(BZ_SPIRAL[0]).toBe(at(1, 1));
    expect(BZ_SPIRAL[1]).toBe(at(2, 1));
  });

  it('layouts are deterministic, keep spawns clear and only hide power-ups under crates', () => {
    const a = layout(rng(9), 6);
    expect(layout(rng(9), 6)).toEqual(a);
    expect(layout(rng(10), 6)).not.toEqual(a);
    for (const p of BZ_SPAWNS) {
      expect(a.cells[at(p.x, p.y)]).toBe('.');
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const c = a.cells[at(p.x + dx, p.y + dy)];
        expect(c === '.' || c === '#').toBe(true);
      }
    }
    for (const c of Object.keys(a.hidden)) expect(a.cells[Number(c)]).toBe('x');
    const crates = a.cells.filter((c) => c === 'x').length;
    expect(crates).toBeGreaterThan(40);
    expect(Object.keys(a.hidden).length).toBeGreaterThan(5);
    expect(new Set(Object.values(a.hidden))).toEqual(new Set(['b', 'r', 's']));
    // Pillars on even/even, border all round.
    expect(a.cells[at(2, 2)]).toBe('#');
    expect(a.cells[at(0, 5)]).toBe('#');
    expect(a.cells[at(BZ_W - 1, 5)]).toBe('#');
  });
});

describe('setup & round flow', () => {
  it('validates options', () => {
    const s = fresh(2, { target: 5, limit: 60 });
    expect(s.target).toBe(5);
    expect(s.shrinkAt).toBe(Math.round(60_000 / BZ_TICK));
    const bad = fresh(2, { target: 4, limit: 1 });
    expect(bad.target).toBe(3);
    expect(bad.shrinkAt).toBe(Math.round(90_000 / BZ_TICK));
  });

  it('intro → countdown (players on spawns) → play', () => {
    let s = fresh(4);
    expect(blastzone.nextTick!(s)).toBe(0);
    s = tick(s);
    expect(s.phase).toBe('countdown');
    expect(s.deadline).toBe(clock.now + BZ_TIMING.countdown);
    const spots = Object.values(s.players).map((p) => `${p.x},${p.y}`);
    expect(new Set(spots).size).toBe(4);
    for (const p of Object.values(s.players)) {
      expect(BZ_SPAWNS.slice(0, 4).some((q) => q.x === p.x && q.y === p.y)).toBe(true);
      expect(p).toMatchObject({ alive: true, cap: 1, range: 2, speed: 0 });
    }
    expect(errOf(blastzone.tick!(s, clock.now, rng()))).toBe('Too early');
    s = tick(s);
    expect(s.phase).toBe('play');
    expect(blastzone.nextTick!(s)).toBe(clock.now + BZ_TICK);
    // A stalled server doesn't schedule a burst of catch-up ticks.
    clock.now += 1000;
    s = unwrap(blastzone.tick!(s, clock.now, rng()));
    expect(s.nextAt).toBeGreaterThanOrEqual(clock.now + BZ_TICK / 2);
  });
});

describe('movement', () => {
  it('a tap moves exactly one cell on the next tick', () => {
    let s = playing(2);
    arena(s, { p1: [1, 1], p2: [13, 11] });
    move(s, 'p1', 1);
    move(s, 'p1', -1); // released before the tick
    s = tick(s);
    expect([s.players.p1.x, s.players.p1.y]).toEqual([2, 1]);
    s = ticks(s, 5);
    expect([s.players.p1.x, s.players.p1.y]).toEqual([2, 1]);
    expect(s.players.p1.face).toBe(1);
  });

  it('holding keeps walking at the speed-defined rate; power-ups make it faster', () => {
    let s = playing(2);
    arena(s, { p1: [1, 1], p2: [13, 11] });
    move(s, 'p1', 1);
    const steps: number[] = [];
    let x = 1;
    for (let i = 0; i < 30; i++) {
      s = tick(s);
      if (s.players.p1.x !== x) {
        steps.push(s.t);
        x = s.players.p1.x;
      }
    }
    // 12 cells of row 1 at ~2.94 ticks per cell: first step at once, then every 2–3 ticks.
    expect(steps[0]).toBe(1);
    const gaps = steps.slice(1).map((t, i) => t - steps[i]);
    for (const g of gaps) expect(g === 2 || g === 3).toBe(true);
    expect(steps.length).toBe(Math.floor(1 + (30 * BZ_SPEED[0]) / 100));
    // Speed level 4: more than one cell every two ticks on average.
    let f = playing(2);
    arena(f, { p1: [1, 1], p2: [13, 11] });
    f.players.p1.speed = 4;
    move(f, 'p1', 1);
    f = ticks(f, 10);
    expect(f.players.p1.x - 1).toBe(Math.floor(1 + (10 * BZ_SPEED[4]) / 100));
  });

  it('pillars, crates, bombs and the border block; you can step off your own bomb', () => {
    let s = playing(2);
    arena(s, { p1: [1, 1], p2: [13, 11] });
    s.cells[at(1, 2)] = 'x';
    move(s, 'p1', 2); // crate below
    s = tick(s);
    expect([s.players.p1.x, s.players.p1.y]).toEqual([1, 1]);
    move(s, 'p1', 0); // border above
    s = tick(s);
    move(s, 'p1', 3); // border left
    s = tick(s);
    expect([s.players.p1.x, s.players.p1.y]).toEqual([1, 1]);
    expect(s.players.p1.face).toBe(3);
    expect(walkable(s, 2, 2)).toBe(false); // pillar
    expect(walkable(s, -1, 0)).toBe(false);
    // Drop a bomb and walk off it, then it blocks the way back.
    unwrap(bomb(s, 'p1'));
    move(s, 'p1', 1);
    move(s, 'p1', -1);
    s = tick(s);
    expect(s.players.p1.x).toBe(2);
    move(s, 'p1', 3);
    s = ticks(s, 3);
    expect(s.players.p1.x).toBe(2);
  });

  it('validates input and ignores it when you can’t move', () => {
    const s = playing(2);
    expect(errOf(move(s, 'zz', 1))).toBe('You are not playing');
    expect(errOf(move(s, 'p1', 7))).toBe('Invalid direction');
    expect(errOf(move(s, 'p1', '1' as never))).toBe('Invalid direction');
    expect(errOf(blastzone.action(s, 'p1', { type: 'fly' } as never, rng()))).toBe('Unknown action');
    expect(errOf(blastzone.action(s, 'p1', undefined as never, rng()))).toBe('Unknown action');
    s.players.p2.alive = false;
    const r = move(s, 'p2', 1);
    expect(!isError(r) && r.skipView).toBe(true);
    expect(s.players.p2.held).toBe(-1);
  });

  it('a direction held during the countdown starts walking at once', () => {
    let s = fresh(2);
    s = tick(s);
    const p = s.players.p1;
    const dir = (p.x === 1 ? 1 : 3) as Dir;
    move(s, 'p1', dir);
    expect(errOf(bomb(s, 'p1'))).toBeNull();
    expect(s.bombs).toEqual([]); // no bombs before the start
    const x0 = p.x;
    s = tick(s); // play
    s = tick(s);
    expect(s.players.p1.x).not.toBe(x0);
  });
});

describe('bombs & explosions', () => {
  it('limits bombs to your capacity and one per cell', () => {
    let s = playing(2);
    arena(s, { p1: [1, 1], p2: [13, 11] });
    const r = bomb(s, 'p1');
    expect(isError(r) ? null : r.skipView).toBeUndefined();
    expect(s.bombs).toEqual([{ x: 1, y: 1, owner: 'p1', fuse: BZ_FUSE, range: 2 }]);
    s.players.p1.cap = 3;
    bomb(s, 'p1'); // same cell
    expect(s.bombs.length).toBe(1);
    s.players.p1.cap = 1;
    s.players.p1.x = 3;
    bomb(s, 'p1');
    expect(s.bombs.length).toBe(1);
    s = tick(s);
    expect(s.bombs[0].fuse).toBe(BZ_FUSE - 1);
  });

  it('explodes in a cross after the fuse, stopping at pillars, and kills whoever is in it', () => {
    let s = playing(3);
    arena(s, { p1: [1, 1], p2: [3, 1], p3: [1, 5] });
    s.bombs.push({ x: 1, y: 1, owner: 'p1', fuse: BZ_FUSE, range: 3 });
    s = ticks(s, BZ_FUSE - 1);
    expect(s.bombs.length).toBe(1);
    expect(s.players.p2.alive).toBe(true);
    s = tick(s);
    expect(s.bombs.length).toBe(0);
    const fire = Object.keys(s.flames).map(Number).sort((a, b) => a - b);
    expect(fire).toEqual([at(1, 1), at(2, 1), at(3, 1), at(4, 1), at(1, 2), at(1, 3), at(1, 4)].sort((a, b) => a - b));
    expect(s.players.p1.alive).toBe(false); // stood on it
    expect(s.players.p2.alive).toBe(false);
    expect(s.players.p3.alive).toBe(true); // range 3 doesn't reach (1,5)
    expect(s.phase).toBe('roundover');
    expect(s.roundWinner).toBe('p3');
  });

  it('a pillar shields you', () => {
    const s = playing(2);
    arena(s, { p1: [3, 3], p2: [13, 11] });
    const r = blast(s, { x: 3, y: 2, owner: 'p1', fuse: 0, range: 3 });
    // (3,2) is between pillars (2,2) and (4,2): only up/down.
    expect(r.cells.sort((a, b) => a - b)).toEqual([at(3, 1), at(3, 2), at(3, 3), at(3, 4), at(3, 5)].sort((a, b) => a - b));
  });

  it('breaks only the first crate per arm and reveals what was under it', () => {
    let s = playing(2);
    arena(s, { p1: [9, 11], p2: [13, 11] });
    s.cells[at(3, 1)] = 'x';
    s.cells[at(4, 1)] = 'x';
    s.hidden[at(3, 1)] = 'r';
    s.hidden[at(4, 1)] = 'b';
    s.bombs.push({ x: 1, y: 1, owner: 'p1', fuse: 1, range: 5 });
    s = tick(s);
    expect(s.cells[at(3, 1)]).toBe('.');
    expect(s.cells[at(4, 1)]).toBe('x');
    expect(s.items[at(3, 1)]).toBe('r'); // survives the blast that revealed it
    expect(s.hidden[at(4, 1)]).toBe('b');
    expect(s.flames[at(3, 1)]).toBe(BZ_FLAME);
    expect(s.flames[at(4, 1)]).toBeUndefined();
    // Lingering flames don't burn it either.
    s = ticks(s, BZ_FLAME + 1);
    expect(s.items[at(3, 1)]).toBe('r');
    expect(Object.keys(s.flames)).toEqual([]);
  });

  it('a power-up on the floor is burnt and stops that arm', () => {
    let s = playing(2);
    arena(s, { p1: [9, 11], p2: [13, 11] });
    s.items[at(2, 1)] = 's';
    s.bombs.push({ x: 1, y: 1, owner: 'p1', fuse: 1, range: 4 });
    s = tick(s);
    expect(s.items[at(2, 1)]).toBeUndefined();
    expect(s.flames[at(2, 1)]).toBe(BZ_FLAME);
    expect(s.flames[at(3, 1)]).toBeUndefined();
  });

  it('chain reactions set off other bombs in the blast at once', () => {
    let s = playing(3);
    arena(s, { p1: [11, 11], p2: [13, 11], p3: [5, 3] });
    s.bombs.push({ x: 1, y: 1, owner: 'p1', fuse: 1, range: 2 });
    s.bombs.push({ x: 3, y: 1, owner: 'p2', fuse: BZ_FUSE, range: 2 });
    s.bombs.push({ x: 5, y: 1, owner: 'p2', fuse: BZ_FUSE, range: 2 });
    s.bombs.push({ x: 9, y: 1, owner: 'p2', fuse: BZ_FUSE, range: 1 }); // out of reach
    s = tick(s);
    expect(s.bombs.map((b) => b.x)).toEqual([9]);
    expect(s.flames[at(7, 1)]).toBe(BZ_FLAME); // from the third bomb
    expect(s.flames[at(5, 3)]).toBe(BZ_FLAME);
    expect(s.players.p3.alive).toBe(false);
    // Owners get their bombs back.
    s.players.p2.cap = 2;
    s.players.p2.x = 13;
    s.players.p2.y = 9;
    unwrap(bomb(s, 'p2'));
    expect(s.bombs.filter((b) => b.owner === 'p2').length).toBe(2);
  });

  it('walking into lingering flames is deadly; explode() is a no-op without due bombs', () => {
    let s = playing(3);
    arena(s, { p1: [5, 1], p2: [13, 11], p3: [11, 11] });
    s.flames[at(6, 1)] = 3;
    move(s, 'p1', 1);
    s = tick(s);
    expect(s.players.p1.x).toBe(6);
    expect(s.players.p1.alive).toBe(false);
    expect(s.players.p1.diedAt).toBe(s.t);
    const before = JSON.stringify(s);
    explode(s);
    expect(JSON.stringify(s)).toBe(before);
  });

  it('simultaneous deaths make a draw round', () => {
    let s = playing(2);
    arena(s, { p1: [1, 1], p2: [3, 1] });
    s.bombs.push({ x: 2, y: 1, owner: 'p1', fuse: 1, range: 1 });
    s = tick(s);
    expect(s.phase).toBe('roundover');
    expect(s.roundWinner).toBeNull();
    expect(s.players.p1.wins + s.players.p2.wins).toBe(0);
  });
});

describe('power-ups', () => {
  it('walking over one collects it, up to the caps', () => {
    let s = playing(2);
    arena(s, { p1: [1, 1], p2: [13, 11] });
    s.items[at(2, 1)] = 'b';
    s.items[at(3, 1)] = 'r';
    s.items[at(4, 1)] = 's';
    move(s, 'p1', 1);
    s = ticks(s, 9);
    expect(s.players.p1.x).toBeGreaterThanOrEqual(4);
    expect(s.players.p1).toMatchObject({ cap: 2, range: 3, speed: 1 });
    expect(s.items).toEqual({});
    s.players.p1.cap = BZ_MAX_BOMBS;
    s.items[at(s.players.p1.x + 1, 1)] = 'b';
    s = ticks(s, 3);
    expect(s.players.p1.cap).toBe(BZ_MAX_BOMBS);
  });
});

describe('closing arena', () => {
  it('walls the spiral after the time limit, crushing what is there', () => {
    let s = playing(3, { limit: 60 });
    arena(s, { p1: [1, 1], p2: [13, 11], p3: [11, 11] });
    s.players.p1.alive = true;
    s.bombs.push({ x: 2, y: 1, owner: 'p2', fuse: 999, range: 1 });
    s.items[at(3, 1)] = 'r';
    s.t = s.shrinkAt - 1;
    s = tick(s);
    expect(s.cells[BZ_SPIRAL[0]]).toBe('W');
    expect(s.players.p1.alive).toBe(false);
    expect(s.shrunk).toBe(1);
    s = ticks(s, BZ_SHRINK_EVERY - 1);
    expect(s.shrunk).toBe(1);
    s = tick(s);
    expect(s.cells[at(2, 1)]).toBe('W');
    expect(s.bombs).toEqual([]);
    s = ticks(s, BZ_SHRINK_EVERY);
    expect(s.items[at(3, 1)]).toBeUndefined();
    // Blasts stop at closing walls.
    const r = blast(s, { x: 5, y: 1, owner: 'p2', fuse: 0, range: 4 });
    expect(r.cells).not.toContain(at(3, 1));
  });

  it('eventually walls everything: a round always ends', () => {
    let s = playing(2, { limit: 60 });
    arena(s, { p1: [7, 5], p2: [7, 7] });
    s.t = s.shrinkAt;
    let guard = 0;
    while (s.phase === 'play' && guard++ < BZ_SPIRAL.length * BZ_SHRINK_EVERY + 5) s = tick(s);
    expect(s.phase).toBe('roundover');
    // Once full, shrinking stops.
    s.phase = 'play';
    const n = s.shrunk;
    step(s);
    expect(s.shrunk).toBe(n);
  });
});

describe('match', () => {
  it('rounds go on until someone reaches the target', () => {
    let s = playing(2, { target: 3 });
    for (let r = 0; r < 3; r++) {
      arena(s, { p1: [1, 1], p2: [13, 11] });
      s.players.p2.alive = false;
      s = tick(s);
      expect(s.roundWinner).toBe('p1');
      s = tick(s);
      if (r < 2) {
        expect(s.phase).toBe('countdown');
        expect(s.round).toBe(r + 1);
        expect(s.players.p2.alive).toBe(true);
        expect(blastzone.result(s)).toBeNull();
        s = tick(s);
      }
    }
    expect(s.phase).toBe('done');
    expect(blastzone.nextTick!(s)).toBeNull();
    expect(errOf(blastzone.tick!(s, clock.now + 1e6, rng()))).toBe('Game over');
    expect(blastzone.result(s)).toEqual({ winners: ['p1'], summary: 'First to 3 round wins' });
  });

  it('single round summary, ties and leavers in result()', () => {
    const s = playing(3, { target: 1 });
    s.phase = 'done';
    s.players.p1.wins = 1;
    expect(blastzone.result(s)?.summary).toBe('Last one standing');
    s.players.p2.wins = 1;
    expect(blastzone.result(s)).toEqual({ winners: ['p1', 'p2'], summary: 'Tied on 1 round' });
    s.players.p3.wins = 1;
    expect(blastzone.result(s)).toEqual({ winners: [], draw: true, summary: 'Everyone tied on 1' });
    for (const p of Object.values(s.players)) p.left = true;
    expect(blastzone.result(s)).toEqual({ winners: [], draw: true, summary: 'Everyone left' });
  });
});

describe('players coming and going', () => {
  it('late joiners watch until the next round; only 6 play a round', () => {
    let s = playing(6);
    s = unwrap(blastzone.playerJoined!(s, 'p7'));
    expect(s.players.p7.slot).toBe(-1);
    expect(blastzone.view(s, 'p7').players.at(-1)?.id).toBe('p7');
    for (const id of ['p2', 'p3', 'p4', 'p5']) s.players[id].alive = false;
    s = tick(s);
    expect(s.phase).toBe('play'); // p1 and p6 still standing
    s.players.p6.alive = false;
    s = tick(s);
    s = tick(s); // next round
    expect(s.players.p7.slot).toBe(-1); // 7th in line
    s = unwrap(blastzone.playerLeft!(s, 'p2'));
    s.players.p1.alive = true;
    for (const id of ['p3', 'p4', 'p5', 'p6']) s.players[id].alive = false;
    s = tick(s); // play
    s = tick(s); // roundover
    s = tick(s); // next round: p7 now plays
    expect(s.players.p7.slot).toBeGreaterThanOrEqual(0);
  });

  it('a leaver is out at once; the match ends when one player is left', () => {
    let s = playing(3);
    s = unwrap(blastzone.playerLeft!(s, 'p3'));
    expect(s.players.p3.alive).toBe(false);
    expect(s.phase).toBe('play');
    expect(blastzone.view(s, null).players.find((p) => p.id === 'p3')?.left).toBe(true);
    s = unwrap(blastzone.playerJoined!(s, 'p3'));
    expect(s.players.p3.left).toBe(false);
    s.players.p2.alive = false;
    s = unwrap(blastzone.playerLeft!(s, 'p3'));
    expect(s.phase).toBe('roundover');
    expect(s.roundWinner).toBe('p1');
    s = unwrap(blastzone.playerLeft!(s, 'p2'));
    expect(s.phase).toBe('done');
    expect(blastzone.result(s)).toEqual({ winners: ['p1'], summary: 'Last one in the arena' });
    expect(unwrap(blastzone.playerLeft!(s, 'ghost'))).toBe(s);
  });

  it('disconnecting stops your walking; reconnecting / acting clears away', () => {
    let s = playing(2);
    move(s, 'p1', 1);
    s = unwrap(blastzone.playerDisconnected!(s, 'p1'));
    expect(s.players.p1).toMatchObject({ away: true, held: -1 });
    s = unwrap(blastzone.playerReconnected!(s, 'p1'));
    expect(s.players.p1.away).toBe(false);
    s.players.p1.away = true;
    bomb(s, 'p1');
    expect(s.players.p1.away).toBe(false);
    expect(unwrap(blastzone.playerReconnected!(s, 'nobody'))).toBe(s);
  });
});

describe('view', () => {
  it('shows floor power-ups but never what is under a crate', () => {
    const s = playing(2);
    arena(s, { p1: [1, 1], p2: [13, 11] });
    s.cells[at(5, 1)] = 'x';
    s.hidden[at(5, 1)] = 'b';
    s.items[at(3, 1)] = 's';
    s.bombs.push({ x: 1, y: 1, owner: 'p2', fuse: 7, range: 2 });
    s.flames[at(9, 1)] = 2;
    const v = blastzone.view(s, 'p1');
    expect(v.grid.length).toBe(BZ_W * BZ_H);
    expect(v.grid[at(5, 1)]).toBe('x');
    expect(v.grid[at(3, 1)]).toBe('s');
    expect(JSON.stringify(v)).not.toContain('hidden');
    expect(v.bombs).toEqual([[1, 1, 7, s.players.p2.slot, 2]]);
    expect(v.flames).toEqual([at(9, 1)]);
  });

  it('is small: a 4-player view mid-round is well under 2 KB', () => {
    let s = playing(4);
    s = ticks(s, 20);
    expect(JSON.stringify(blastzone.view(s, 'p1')).length).toBeLessThan(2000);
  });
});
