import { describe, it, expect } from 'vitest';
import { reversi, flipsFor, validMoves, countDiscs, initialBoard, SIZE, type Disc, type ReversiState } from './reversi.ts';
import { isError } from './types.ts';

const at = (r: number, c: number) => r * SIZE + c;
const P = ['alice', 'bob'];
const fresh = () => reversi.setup({ players: P, options: {}, random: Math.random });
const emptyBoard = (): Disc[] => Array(SIZE * SIZE).fill(null);
const withBoard = (board: Disc[], turn: 0 | 1 = 0): ReversiState => ({ ...fresh(), board, turn });
const place = (s: ReversiState, who: string, cell: number) => reversi.action(s, who, { type: 'place', cell }, Math.random);
const DIRS = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];

describe('opening', () => {
  const s = fresh();
  const v = reversi.view(s, 'alice');
  it('opening has 2 discs each', () => {
    expect(v.counts).toEqual([2, 2]);
  });
  it('black has the 4 standard opening moves', () => {
    expect([...v.valid].sort((a, b) => a - b)).toEqual([at(2, 3), at(3, 2), at(4, 5), at(5, 4)].sort((a, b) => a - b));
  });
  it('seat 0 (black) moves first', () => {
    expect(s.turn).toBe(0);
  });
  it('initialBoard puts white on d4/e5 and black on e4/d5', () => {
    const b = initialBoard();
    expect([b[at(3, 3)], b[at(4, 4)], b[at(3, 4)], b[at(4, 3)]]).toEqual([1, 1, 0, 0]);
    expect(b.filter((d) => d === null)).toHaveLength(60);
  });
  it('seats only the first two players', () => {
    expect(reversi.setup({ players: ['a', 'b', 'c'], options: {}, random: Math.random }).seats).toEqual(['a', 'b']);
  });
  it('spectator view equals player view (no hidden info)', () => {
    expect(reversi.view(s, null)).toEqual(v);
  });
});

describe('flips in all 8 directions at once', () => {
  const b = emptyBoard();
  const centre = at(3, 3);
  for (const [dr, dc] of DIRS) {
    b[at(3 + dr, 3 + dc)] = 1;
    b[at(3 + 2 * dr, 3 + 2 * dc)] = 0;
  }
  it('flipsFor finds all 8 directions', () => {
    expect(flipsFor(b, centre, 0)).toHaveLength(8);
  });
  it('move accepted, all 8 neighbours flipped, lastMove records flips', () => {
    const s = withBoard(b);
    expect(isError(place(s, 'alice', centre))).toBe(false);
    expect(DIRS.every(([dr, dc]) => s.board[at(3 + dr, 3 + dc)] === 0)).toBe(true);
    expect(s.lastMove?.flips).toHaveLength(8);
    expect(s.lastMove?.cell).toBe(centre);
  });
});

describe('each direction individually, with multi-disc runs', () => {
  for (const [dr, dc] of DIRS) {
    it(`direction (${dr},${dc}) flips a run of 3`, () => {
      const b = emptyBoard();
      const r0 = dr === 0 ? 3 : dr > 0 ? 0 : 7;
      const c0 = dc === 0 ? 3 : dc > 0 ? 0 : 7;
      for (let k = 1; k <= 3; k++) b[at(r0 + k * dr, c0 + k * dc)] = 1;
      b[at(r0 + 4 * dr, c0 + 4 * dc)] = 0;
      const f = flipsFor(b, at(r0, c0), 0);
      expect(f).toHaveLength(3);
      // ordered by distance from the placed cell
      expect(f[0]).toBe(at(r0 + dr, c0 + dc));
    });
  }
});

describe('no anchor => no flip; no wrap-around', () => {
  it('no wrap-around across rows', () => {
    const b = emptyBoard();
    b[at(0, 7)] = 1;
    b[at(1, 0)] = 0;
    expect(flipsFor(b, at(0, 6), 0)).toHaveLength(0);
  });
  it('run without anchor flips nothing', () => {
    const b = emptyBoard();
    b[at(0, 7)] = 1;
    b[at(1, 0)] = 0;
    b[at(0, 5)] = 1;
    expect(flipsFor(b, at(0, 4), 0)).toHaveLength(0);
  });
  it('flipsFor on an occupied cell is empty', () => {
    expect(flipsFor(initialBoard(), at(3, 3), 0)).toEqual([]);
  });
  it('countDiscs counts per seat', () => {
    expect(countDiscs([0, 0, 1, null] as Disc[])).toEqual([2, 1]);
  });
});

describe('validation', () => {
  const s = fresh();
  it('out-of-turn rejected', () => expect(place(s, 'bob', at(2, 3))).toEqual({ error: 'Not your turn' }));
  it('non-player rejected', () => expect(place(s, 'carol', at(2, 3))).toEqual({ error: 'You are not playing' }));
  it('out-of-bounds rejected', () => expect(place(s, 'alice', 64)).toEqual({ error: 'Invalid square' }));
  it('non-integer rejected', () => expect(place(s, 'alice', 1.5)).toEqual({ error: 'Invalid square' }));
  it('occupied rejected', () => expect(place(s, 'alice', at(3, 3))).toEqual({ error: 'That square is taken' }));
  it('non-flipping move rejected', () => expect(place(s, 'alice', at(0, 0))).toEqual({ error: 'That move doesn’t flip anything' }));
  it('unknown action rejected', () =>
    expect(reversi.action(s, 'alice', { type: 'nope' } as any, Math.random)).toEqual({ error: 'Unknown action' }));
  it('null action rejected', () => expect(reversi.action(s, 'alice', null as any, Math.random)).toEqual({ error: 'Unknown action' }));
  it('legal opening move flips d4 and passes turn', () => {
    const r = place(s, 'alice', at(2, 3));
    expect(isError(r)).toBe(false);
    expect(s.turn).toBe(1);
    expect(s.board[at(3, 3)]).toBe(0);
    expect(s.moveNo).toBe(1);
  });
});

describe('auto-pass, then end detection', () => {
  const b = emptyBoard();
  b[at(0, 0)] = 0;
  b[at(0, 1)] = 1;
  b[at(7, 0)] = 0;
  b[at(7, 1)] = 1;
  const s = withBoard(b, 0);
  it('black plays c1 (flips b1); white has no moves and auto-passes', () => {
    expect(isError(place(s, 'alice', at(0, 2)))).toBe(false);
    expect(validMoves(s.board, 1)).toHaveLength(0);
    expect(s.passed).toBe(1);
    expect(s.turn).toBe(0);
    expect(s.over).toBe(false);
    expect(reversi.result(s)).toBeNull();
  });
  it('black moves again; neither can move: game over; black wins on discs', () => {
    expect(isError(place(s, 'alice', at(7, 2)))).toBe(false);
    expect(s.over).toBe(true);
    expect(s.passed).toBeNull();
    const res = reversi.result(s);
    expect(res).toEqual({ winners: ['alice'], summary: '6–0 on discs' });
  });
  it('moves after game over rejected; no valid moves shown after end', () => {
    expect(place(s, 'bob', at(5, 5))).toEqual({ error: 'Game is over' });
    expect(reversi.view(s, null).valid).toHaveLength(0);
  });
});

describe('draw and white win on a full board', () => {
  it('32–32 is a draw; 31–33 white wins', () => {
    const s = fresh();
    s.board = Array.from({ length: 64 }, (_, i) => (i < 32 ? 0 : 1)) as Disc[];
    s.over = true;
    expect(reversi.result(s)).toEqual({ winners: [], draw: true, summary: '32–32' });
    s.board[0] = 1;
    expect(reversi.result(s)?.winners[0]).toBe('bob');
  });
});

describe('random playouts', () => {
  it('200 random games end correctly', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let g = 0; g < 200; g++) {
      const s = fresh();
      let guard = 0;
      while (!s.over && guard++ < 100) {
        const v = reversi.view(s, null);
        expect(v.valid.length).toBeGreaterThan(0);
        const cell = v.valid[Math.floor(rnd() * v.valid.length)];
        const r = reversi.action(s, P[s.turn], { type: 'place', cell }, rnd);
        expect(isError(r) ? r.error : null).toBeNull();
      }
      expect(s.over).toBe(true);
      expect(validMoves(s.board, 0).length + validMoves(s.board, 1).length).toBe(0);
    }
  });
});
