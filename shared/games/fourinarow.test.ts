import { describe, it, expect } from 'vitest';
import { fourinarow, landingRow, COLS, ROWS, type FourInARowState } from './fourinarow.ts';
import { isError } from './types.ts';

const P = ['alice', 'bob'];
const fresh = () => fourinarow.setup({ players: P, options: {}, random: Math.random });

/** Play columns alternately starting with seat 0. Returns the state; throws on illegal move. */
function play(cols: number[], s: FourInARowState = fresh()) {
  for (const col of cols) {
    const r = fourinarow.action(s, s.seats[s.turn], { type: 'drop', col }, Math.random);
    if (isError(r)) throw new Error(`move ${col}: ${r.error}`);
    s = r.state;
  }
  return s;
}
const idx = (row: number, col: number) => row * COLS + col;
const bottom = ROWS - 1;

describe('setup', () => {
  it('empty 7x6 board, seat 0 to move, first two players seated', () => {
    const s = fourinarow.setup({ players: ['a', 'b', 'c'], options: {}, random: Math.random });
    expect(s.board).toHaveLength(42);
    expect(s.board.every((c) => c === null)).toBe(true);
    expect(s.seats).toEqual(['a', 'b']);
    expect(s.turn).toBe(0);
    expect(fourinarow.result(s)).toBeNull();
  });
  it('view is the public state for everyone', () => {
    const s = play([3]);
    expect(fourinarow.view(s, 'alice')).toBe(s);
    expect(fourinarow.view(s, null)).toBe(s);
  });
});

describe('gravity', () => {
  const s = play([3, 3]);
  it('discs stack with gravity', () => {
    expect(s.board[idx(bottom, 3)]).toBe(0);
    expect(s.board[idx(bottom - 1, 3)]).toBe(1);
    expect(landingRow(s.board, 3)).toBe(bottom - 2);
  });
  it('last move tracked', () => {
    expect(s.lastMove).toBe(idx(bottom - 1, 3));
  });
});

describe('horizontal', () => {
  const s = play([0, 0, 1, 1, 2, 2, 3]);
  it('horizontal win', () => {
    expect(fourinarow.result(s)).toEqual({ winners: ['alice'], summary: 'Four in a row!' });
  });
  it('horizontal win line', () => {
    expect(s.winLine).toEqual([0, 1, 2, 3].map((c) => idx(bottom, c)));
  });
});

describe('vertical', () => {
  const s = play([4, 5, 4, 5, 4, 5, 4]);
  it('vertical win', () => expect(fourinarow.result(s)?.winners[0]).toBe('alice'));
  it('vertical win line', () => {
    expect(s.winLine).toHaveLength(4);
    expect(s.winLine!.every((i) => i % COLS === 4)).toBe(true);
  });
});

describe('diagonal up-right (/)', () => {
  const s = play([0, 1, 1, 2, 2, 3, 2, 3, 3, 6, 3]);
  it('diagonal / win', () => expect(fourinarow.result(s)?.winners[0]).toBe('alice'));
  it('diagonal / win line', () => {
    expect(s.winLine).toEqual([idx(bottom - 3, 3), idx(bottom - 2, 2), idx(bottom - 1, 1), idx(bottom, 0)]);
  });
});

describe('diagonal down-right (\\)', () => {
  const s = play([6, 5, 5, 4, 4, 3, 4, 3, 3, 0, 3]);
  it('diagonal \\ win', () => expect(fourinarow.result(s)?.winners[0]).toBe('alice'));
  it('diagonal \\ win line', () => {
    expect(s.winLine).toHaveLength(4);
    expect(s.winLine).toContain(idx(bottom, 6));
    expect(s.winLine).toContain(idx(bottom - 3, 3));
  });
});

describe('other wins', () => {
  it('second player wins', () => {
    const s = play([6, 0, 6, 1, 5, 2, 5, 3]);
    expect(fourinarow.result(s)?.winners[0]).toBe('bob');
    expect(s.turn).toBe(1); // turn does not pass after a win
  });
  it('gap fill makes five, all highlighted', () => {
    const s = play([0, 0, 1, 1, 3, 3, 4, 4, 2]);
    expect(fourinarow.result(s)?.winners[0]).toBe('alice');
    expect(s.winLine).toHaveLength(5);
  });
});

describe('illegal moves', () => {
  const s = fresh();
  const bad = (pid: string, a: unknown, err: string) => expect(fourinarow.action(s, pid, a as any, Math.random)).toEqual({ error: err });
  it('out of turn rejected', () => bad('bob', { type: 'drop', col: 0 }, 'Not your turn'));
  it('non-player rejected', () => bad('carol', { type: 'drop', col: 0 }, 'You are not playing'));
  it('negative column rejected', () => bad('alice', { type: 'drop', col: -1 }, 'Invalid column'));
  it('column 7 rejected', () => bad('alice', { type: 'drop', col: 7 }, 'Invalid column'));
  it('fractional column rejected', () => bad('alice', { type: 'drop', col: 1.5 }, 'Invalid column'));
  it('string column rejected', () => bad('alice', { type: 'drop', col: '3' }, 'Invalid column'));
  it('unknown action rejected', () => bad('alice', { type: 'place', cell: 3 }, 'Unknown action'));
  it('null action rejected', () => bad('alice', null, 'Unknown action'));
  it('rejected actions do not change state', () => {
    expect(s.moves).toBe(0);
    expect(s.board.every((c) => c === null)).toBe(true);
  });
  it('full column rejected', () => {
    const full = play([0, 0, 0, 0, 0, 0]);
    expect(landingRow(full.board, 0)).toBe(-1);
    expect(fourinarow.action(full, full.seats[full.turn], { type: 'drop', col: 0 }, Math.random)).toEqual({
      error: 'That column is full',
    });
  });
  it('move after win rejected', () => {
    const won = play([0, 0, 1, 1, 2, 2, 3]);
    expect(fourinarow.action(won, 'bob', { type: 'drop', col: 5 }, Math.random)).toEqual({ error: 'Game is over' });
  });
});

describe('draw (seeded random playouts until one fills the board without a winner)', () => {
  let seed = 12345;
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  let drawn: FourInARowState | null = null;
  for (let game = 0; game < 50000 && !drawn; game++) {
    const s = fresh();
    while (!fourinarow.result(s)) {
      const open = [...Array(COLS).keys()].filter((c) => s.board[c] === null);
      const col = open[Math.floor(rand() * open.length)];
      const r = fourinarow.action(s, s.seats[s.turn], { type: 'drop', col }, rand);
      if (isError(r)) throw new Error(r.error);
    }
    if (fourinarow.result(s)?.draw) drawn = s;
  }
  it('found a drawn playout', () => expect(drawn).not.toBeNull());
  it('draw fills the board with no line', () => {
    expect(drawn!.moves).toBe(COLS * ROWS);
    expect(drawn!.winLine).toBeNull();
  });
  it('draw has no winners', () => {
    expect(fourinarow.result(drawn!)).toEqual({ winners: [], draw: true, summary: 'Board full' });
  });
  it('move after draw rejected', () => {
    expect(isError(fourinarow.action(drawn!, drawn!.seats[drawn!.turn], { type: 'drop', col: 0 }, Math.random))).toBe(true);
  });
});
