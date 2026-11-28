import { describe, it, expect } from 'vitest';
import { mancala, ownPits, ownerOf, isStore, opposite, sideEmpty, type MancalaState } from './mancala.ts';
import { isError } from './types.ts';

const P = ['alice', 'bob'];
const fresh = (seeds: string | number = 4) => mancala.setup({ players: P, options: { seeds }, random: Math.random });
const withPits = (pits: number[], turn: 0 | 1 = 0): MancalaState => ({ ...fresh(), pits, turn });
const sow = (s: MancalaState, who: string, pit: number) => mancala.action(s, who, { type: 'sow', pit }, Math.random);
const errOf = (r: ReturnType<typeof sow>) => (isError(r) ? r.error : null);

describe('setup and options', () => {
  it('default 4 seeds per pit, empty stores', () => {
    expect(fresh().pits).toEqual([4, 4, 4, 4, 4, 4, 0, 4, 4, 4, 4, 4, 4, 0]);
  });
  it('seed option 3/6 respected (string or number)', () => {
    expect(fresh('6').pits[0]).toBe(6);
    expect(fresh(3).pits[12]).toBe(3);
    expect(fresh(5).seedsPerPit).toBe(5);
  });
  it('invalid seed option falls back to 4', () => {
    expect(fresh(99).pits[0]).toBe(4);
    expect(fresh('x').pits[0]).toBe(4);
  });
  it('seats only the first two players; seat 0 starts', () => {
    const s = mancala.setup({ players: ['a', 'b', 'c'], options: {}, random: Math.random });
    expect(s.seats).toEqual(['a', 'b']);
    expect(s.turn).toBe(0);
    expect(s.over).toBe(false);
    expect(s.lastMove).toBeNull();
  });
  it('meta: 2 players, seeds option defaults to 4', () => {
    expect(mancala.meta.minPlayers).toBe(2);
    expect(mancala.meta.maxPlayers).toBe(2);
    expect(mancala.meta.options?.[0]).toMatchObject({ key: 'seeds', default: 4 });
  });
});

describe('helpers', () => {
  it('pit geometry', () => {
    expect(ownPits(0)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(ownPits(1)).toEqual([7, 8, 9, 10, 11, 12]);
    expect(ownerOf(6)).toBe(0);
    expect(ownerOf(7)).toBe(1);
    expect(isStore(6) && isStore(13)).toBe(true);
    expect(isStore(5)).toBe(false);
    expect(opposite(0)).toBe(12);
    expect(sideEmpty([0, 0, 0, 0, 0, 0, 5, 1, 0, 0, 0, 0, 0, 0], 0)).toBe(true);
    expect(sideEmpty([0, 0, 0, 0, 0, 0, 5, 1, 0, 0, 0, 0, 0, 0], 1)).toBe(false);
  });
});

describe('validation', () => {
  it('out-of-turn rejected', () => {
    expect(errOf(sow(fresh(), 'bob', 7))).toBe('Not your turn');
  });
  it('non-player rejected', () => {
    expect(errOf(sow(fresh(), 'carol', 0))).toBe('You are not playing');
  });
  it("can't sow from opponent's pit", () => {
    expect(errOf(sow(fresh(), 'alice', 7))).toBe('Pick one of your own pits');
  });
  it("can't sow from a store", () => {
    expect(errOf(sow(fresh(), 'alice', 6))).toBe('Pick one of your own pits');
  });
  it('out-of-bounds rejected', () => {
    const s = fresh();
    expect(isError(sow(s, 'alice', -1))).toBe(true);
    expect(isError(sow(s, 'alice', 14))).toBe(true);
    expect(isError(sow(s, 'alice', 2.5))).toBe(true);
  });
  it('bad action rejected', () => {
    const s = fresh();
    expect(mancala.action(s, 'alice', { type: 'x' } as any, Math.random)).toEqual({ error: 'Unknown action' });
    expect(mancala.action(s, 'alice', null as any, Math.random)).toEqual({ error: 'Unknown action' });
  });
  it('empty pit rejected', () => {
    const s = fresh();
    s.pits[1] = 0;
    expect(errOf(sow(s, 'alice', 1))).toBe('That pit is empty');
  });
});

describe('plain sow passes the turn', () => {
  const s = fresh();
  const r = sow(s, 'alice', 0);
  it('sow pit 0', () => {
    expect(isError(r)).toBe(false);
  });
  it('seeds sown counter-clockwise one per pit', () => {
    expect(s.pits).toEqual([0, 5, 5, 5, 5, 4, 0, 4, 4, 4, 4, 4, 4, 0]);
  });
  it('turn passes; lastMove path recorded', () => {
    expect(s.turn).toBe(1);
    expect(s.lastMove?.path).toEqual([1, 2, 3, 4]);
    expect(s.lastMove?.pit).toBe(0);
    expect(s.moveNo).toBe(1);
  });
  it('lastMove keeps the board before the move', () => {
    expect(s.lastMove?.before[0]).toBe(4);
  });
});

describe('extra turn: last seed in own store', () => {
  it('sow pit 2 (4 seeds → ends in store); extra turn for seat 0; then turn passes', () => {
    const s = fresh();
    expect(isError(sow(s, 'alice', 2))).toBe(false);
    expect(s.pits[6]).toBe(1);
    expect(s.turn).toBe(0);
    expect(s.lastMove?.extraTurn).toBe(true);
    expect(isError(sow(s, 'alice', 5))).toBe(false);
    expect(s.turn).toBe(1);
    expect(s.lastMove?.extraTurn).toBe(false);
  });
  it('extra turn for seat 1 (store 13)', () => {
    const t = fresh();
    t.turn = 1;
    expect(isError(sow(t, 'bob', 9))).toBe(false);
    expect(t.pits[13]).toBe(1);
    expect(t.turn).toBe(1);
  });
});

describe('capture', () => {
  it('no capture when opposite pit is empty', () => {
    //                 0  1  2  3  4  5  S0 7  8  9 10 11 12 S1
    const s = withPits([0, 0, 1, 0, 2, 0, 0, 3, 5, 0, 0, 0, 0, 0], 0);
    expect(isError(sow(s, 'alice', 2))).toBe(false);
    expect(s.lastMove?.capture).toBeNull();
    expect(s.pits[3]).toBe(1);
  });
  it('capture recorded; captured seeds moved to store, turn passes', () => {
    const d = withPits([1, 0, 0, 0, 2, 0, 0, 3, 0, 0, 0, 7, 0, 0], 0);
    expect(isError(sow(d, 'alice', 0))).toBe(false);
    expect(d.lastMove?.capture).toEqual({ pit: 1, opposite: 11, seeds: 8 });
    expect([d.pits[1], d.pits[11], d.pits[6], d.turn]).toEqual([0, 0, 8, 1]);
  });
  it('seat 1 captures into store 13', () => {
    const e = withPits([0, 0, 0, 0, 5, 1, 0, 1, 0, 0, 0, 0, 1, 0], 1);
    expect(isError(sow(e, 'bob', 7))).toBe(false);
    expect(e.lastMove?.capture).toEqual({ pit: 8, opposite: 4, seeds: 6 });
    expect(e.pits[13]).toBe(6);
    expect(e.pits[4]).toBe(0);
  });
  it("no capture in opponent's pit", () => {
    const f = withPits([1, 0, 0, 0, 0, 3, 0, 0, 4, 0, 0, 0, 0, 0], 0);
    expect(isError(sow(f, 'alice', 5))).toBe(false);
    expect(f.lastMove?.capture).toBeNull();
  });
});

describe('store skipping', () => {
  it("seat 0 sows 13 seeds around the board, skipping seat 1's store", () => {
    const s = withPits([13, 1, 1, 1, 1, 1, 0, 1, 1, 1, 1, 1, 1, 0], 0);
    expect(isError(sow(s, 'alice', 0))).toBe(false);
    expect(s.lastMove!.path).not.toContain(13);
    expect(s.lastMove!.path).toHaveLength(13);
    expect(s.lastMove!.path.at(-1)).toBe(0);
    expect(s.lastMove!.capture?.pit).toBe(0);
    expect(s.lastMove!.capture?.opposite).toBe(12);
  });
  it("seat 1 sows 10 from pit 12, skipping seat 0's store; seed count conserved", () => {
    const t = withPits([1, 1, 1, 1, 1, 1, 0, 1, 1, 1, 1, 1, 10, 0], 1);
    expect(isError(sow(t, 'bob', 12))).toBe(false);
    expect(t.lastMove!.path).not.toContain(6);
    expect(t.pits[6]).toBe(0);
    expect(t.lastMove!.path).toEqual([13, 0, 1, 2, 3, 4, 5, 7, 8, 9]);
    expect(t.pits.reduce((a, b) => a + b, 0)).toBe(21);
  });
});

describe('end sweep', () => {
  it("seat 0's side empty: game ends, seat 1 sweeps; most seeds wins", () => {
    //                 0  1  2  3  4  5  S0  7  8  9 10 11 12 S1
    const s = withPits([0, 0, 0, 0, 0, 1, 10, 2, 0, 3, 0, 0, 1, 9], 0);
    expect(isError(sow(s, 'alice', 5))).toBe(false);
    expect(s.over).toBe(true);
    expect(s.lastMove?.sweep).toEqual([0, 6]);
    expect(s.pits[6]).toBe(11);
    expect(s.pits[13]).toBe(15);
    expect(s.lastMove?.extraTurn).toBe(false);
    expect(mancala.result(s)).toEqual({ winners: ['bob'], summary: '15–11 in the stores' });
    expect(errOf(sow(s, 'alice', 0))).toBe('Game is over');
  });
  it('capture empties opponent side; seat 0 sweeps its remaining 2 seeds', () => {
    const c = withPits([1, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 4, 0, 5], 0);
    expect(isError(sow(c, 'alice', 0))).toBe(false);
    expect(c.over).toBe(true);
    expect(c.pits[6]).toBe(7);
    expect(c.pits[13]).toBe(5);
    expect(mancala.result(c)?.winners).toEqual(['alice']);
  });
  it('equal stores is a draw', () => {
    const d = withPits([0, 0, 0, 0, 0, 0, 12, 0, 0, 0, 0, 0, 0, 12], 0);
    d.over = true;
    expect(mancala.result(d)).toEqual({ winners: [], draw: true, summary: '12–12' });
  });
  it('no result mid-game', () => {
    expect(mancala.result(fresh())).toBeNull();
  });
});

describe('view', () => {
  it('is the full (public) state for players and spectators', () => {
    const s = fresh();
    expect(mancala.view(s, 'alice')).toBe(s);
    expect(mancala.view(s, null)).toEqual(s);
  });
});

describe('random playouts', () => {
  it('300 random games conserve seeds and end with everything in stores', () => {
    let seed = 11;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let g = 0; g < 300; g++) {
      const n = [3, 4, 5, 6][g % 4];
      const s = fresh(n);
      let guard = 0;
      while (!s.over && guard++ < 500) {
        const mine = [0, 1, 2, 3, 4, 5].map((k) => s.turn * 7 + k).filter((i) => s.pits[i] > 0);
        expect(mine.length).toBeGreaterThan(0);
        const r = sow(s, P[s.turn], mine[Math.floor(rnd() * mine.length)]);
        expect(errOf(r)).toBeNull();
        expect(s.pits.reduce((a, b) => a + b, 0)).toBe(n * 12);
      }
      expect(s.over).toBe(true);
      expect(s.pits[6] + s.pits[13]).toBe(n * 12);
    }
  });
});
