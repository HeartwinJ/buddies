import { describe, it, expect } from 'vitest';
import { gomoku, type GomokuState } from './gomoku.ts';
import { isError } from './types.ts';

const P = ['alice', 'bob'];
const fresh = (size: number | string = 15) => gomoku.setup({ players: P, options: { size }, random: Math.random });

/** Alternate moves starting with seat 0. Each move is [x, y]. */
function play(moves: [number, number][], s: GomokuState = fresh()) {
  for (const [x, y] of moves) {
    const r = gomoku.action(s, s.seats[s.turn], { type: 'place', x, y }, Math.random);
    if (isError(r)) throw new Error(`move ${x},${y}: ${r.error}`);
    s = r.state;
  }
  return s;
}
/** Interleave alice's moves with bob's filler moves. */
function interleave(a: [number, number][], b: [number, number][]) {
  const out: [number, number][] = [];
  a.forEach((m, i) => {
    out.push(m);
    if (i < a.length - 1) out.push(b[i]);
  });
  return out;
}
const far: [number, number][] = [[0, 14], [2, 14], [4, 14], [6, 14], [8, 14], [10, 14]];

describe('options', () => {
  it('default 15x15', () => {
    expect(fresh().size).toBe(15);
    expect(fresh().board).toHaveLength(225);
    expect(gomoku.setup({ players: P, options: {}, random: Math.random }).size).toBe(15);
  });
  it('19x19 option', () => {
    expect(fresh(19).size).toBe(19);
    expect(fresh('19').board).toHaveLength(361);
  });
  it('invalid size falls back to 15', () => expect(fresh(7).size).toBe(15));
  it('seats the first two players', () => {
    expect(gomoku.setup({ players: ['a', 'b', 'c'], options: {}, random: Math.random }).seats).toEqual(['a', 'b']);
  });
  it('view is the public state for players and spectators', () => {
    const s = fresh();
    expect(gomoku.view(s, 'bob')).toBe(s);
    expect(gomoku.view(s, null)).toBe(s);
  });
});

const lines: Record<string, [number, number][]> = {
  horizontal: [[3, 5], [4, 5], [5, 5], [6, 5], [7, 5]],
  vertical: [[9, 1], [9, 2], [9, 3], [9, 4], [9, 5]],
  diagonal: [[2, 2], [3, 3], [4, 4], [5, 5], [6, 6]],
  'anti-diagonal': [[10, 2], [9, 3], [8, 4], [7, 5], [6, 6]],
};

describe('wins in every direction', () => {
  for (const [name, line] of Object.entries(lines)) {
    describe(name, () => {
      const s = play(interleave(line, far));
      it(`${name} five wins`, () => {
        expect(gomoku.result(s)).toEqual({ winners: ['alice'], summary: 'Five in a row!' });
        expect(s.winLine).toHaveLength(5);
      });
      it(`${name} win line marks the stones`, () => {
        for (const [x, y] of line) expect(s.winLine).toContain(y * 15 + x);
      });
    });
  }
});

describe('non-wins and special lines', () => {
  it('four is not a win', () => {
    const s = play(interleave([[3, 5], [4, 5], [5, 5], [6, 5]], far));
    expect(gomoku.result(s)).toBeNull();
    expect(s.winLine).toBeNull();
  });
  it('six in a row wins (freestyle)', () => {
    const s = play(interleave([[1, 7], [2, 7], [3, 7], [5, 7], [6, 7], [4, 7]], far));
    expect(gomoku.result(s)).toEqual({ winners: ['alice'], summary: '6 in a row!' });
    expect(s.winLine).toHaveLength(6);
  });
  it('line broken by opponent is not a win', () => {
    const s = play([[0, 0], [4, 0], [1, 0], [10, 10], [2, 0], [11, 10], [3, 0], [12, 10], [5, 0]]);
    expect(gomoku.result(s)).toBeNull();
  });
  it('win along the edge on 19x19', () => {
    const s = play(interleave([[14, 18], [15, 18], [16, 18], [17, 18], [18, 18]], far), fresh(19));
    expect(gomoku.result(s)?.winners[0]).toBe('alice');
  });
  it('second player wins; last move tracked', () => {
    const s = play([[0, 0], [5, 5], [0, 2], [6, 5], [0, 4], [7, 5], [0, 6], [8, 5], [0, 8], [9, 5]]);
    expect(gomoku.result(s)?.winners[0]).toBe('bob');
    expect(s.lastMove).toBe(5 * 15 + 9);
  });
});

describe('illegal moves', () => {
  const s = play([[7, 7]]);
  const bad = (pid: string, a: unknown, err: string) => expect(gomoku.action(s, pid, a as any, Math.random)).toEqual({ error: err });
  it('out of turn rejected', () => bad('alice', { type: 'place', x: 0, y: 0 }, 'Not your turn'));
  it('non-player rejected', () => bad('carol', { type: 'place', x: 0, y: 0 }, 'You are not playing'));
  it('occupied point rejected', () => bad('bob', { type: 'place', x: 7, y: 7 }, 'That point is taken'));
  it('x out of bounds rejected', () => bad('bob', { type: 'place', x: 15, y: 0 }, 'Off the board'));
  it('y out of bounds rejected', () => bad('bob', { type: 'place', x: 0, y: -1 }, 'Off the board'));
  it('fractional rejected', () => bad('bob', { type: 'place', x: 0.5, y: 0 }, 'Off the board'));
  it('string coordinate rejected', () => bad('bob', { type: 'place', x: '1', y: 1 }, 'Off the board'));
  it('unknown action rejected', () => bad('bob', { type: 'drop', col: 1 }, 'Unknown action'));
  it('missing action rejected', () => bad('bob', undefined, 'Unknown action'));
  it('rejected actions do not change state', () => {
    expect(s.moves).toBe(1);
    expect(s.turn).toBe(1);
  });
  it('move after win rejected', () => {
    const won = play(interleave(lines.horizontal, far));
    expect(gomoku.action(won, 'bob', { type: 'place', x: 0, y: 0 }, Math.random)).toEqual({ error: 'Game is over' });
  });
});

describe('draw on full board (constructed)', () => {
  const s = fresh();
  // Pattern with no five in any direction: rows shift a 2-on/2-off pattern.
  for (let y = 0; y < 15; y++)
    for (let x = 0; x < 15; x++) s.board[y * 15 + x] = (Math.floor((x + 2 * (y % 2) + Math.floor(y / 2)) / 2) % 2) as 0 | 1;
  s.moves = 225;
  it('full board without five is a draw', () => {
    expect(gomoku.result(s)).toEqual({ winners: [], draw: true, summary: 'Board full' });
  });
  it('move after draw rejected', () => {
    expect(gomoku.action(s, s.seats[s.turn], { type: 'place', x: 0, y: 0 }, Math.random)).toEqual({ error: 'Game is over' });
  });
});
