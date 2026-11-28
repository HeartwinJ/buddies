import { describe, it, expect } from 'vitest';
import { tictactoe, type TicTacToeState } from './tictactoe.ts';
import { isError } from './types.ts';

const P = ['alice', 'bob'];
const fresh = () => tictactoe.setup({ players: P, options: {}, random: Math.random });
const place = (s: TicTacToeState, who: string, cell: number) => tictactoe.action(s, who, { type: 'place', cell }, Math.random);

/** Alternate moves starting with seat 0; throws on an illegal move. */
function play(cells: number[], s = fresh()) {
  for (const cell of cells) {
    const r = place(s, s.seats[s.turn], cell);
    if (isError(r)) throw new Error(`cell ${cell}: ${r.error}`);
    s = r.state;
  }
  return s;
}

describe('setup', () => {
  it('empty 3x3 board, seat 0 to move, no result', () => {
    const s = fresh();
    expect(s.board).toEqual(Array(9).fill(null));
    expect(s.turn).toBe(0);
    expect(s.winLine).toBeNull();
    expect(tictactoe.result(s)).toBeNull();
  });
  it('seats only the first two players', () => {
    expect(tictactoe.setup({ players: ['a', 'b', 'c'], options: {}, random: Math.random }).seats).toEqual(['a', 'b']);
  });
  it('meta: exactly 2 players', () => {
    expect(tictactoe.meta.minPlayers).toBe(2);
    expect(tictactoe.meta.maxPlayers).toBe(2);
  });
});

describe('moves and turn order', () => {
  it('a legal move marks the cell and passes the turn', () => {
    const s = fresh();
    const r = place(s, 'alice', 4);
    expect(isError(r)).toBe(false);
    expect(s.board[4]).toBe(0);
    expect(s.turn).toBe(1);
    expect(isError(place(s, 'bob', 0))).toBe(false);
    expect(s.board[0]).toBe(1);
    expect(s.turn).toBe(0);
  });
  it('view is the public state for players and spectators', () => {
    const s = play([4]);
    expect(tictactoe.view(s, 'alice')).toBe(s);
    expect(tictactoe.view(s, null)).toBe(s);
  });
});

describe('illegal moves', () => {
  const s = play([4]);
  const bad = (pid: string, a: unknown, err: string) => expect(tictactoe.action(s, pid, a as any, Math.random)).toEqual({ error: err });
  it('out of turn rejected', () => bad('alice', { type: 'place', cell: 0 }, 'Not your turn'));
  it('non-player rejected', () => bad('carol', { type: 'place', cell: 0 }, 'You are not playing'));
  it('unknown action rejected', () => bad('bob', { type: 'drop', col: 0 }, 'Unknown action'));
  it('null action rejected', () => bad('bob', null, 'Unknown action'));
  it('occupied cell rejected', () => bad('bob', { type: 'place', cell: 4 }, 'Invalid cell'));
  it('out of range rejected', () => {
    bad('bob', { type: 'place', cell: -1 }, 'Invalid cell');
    bad('bob', { type: 'place', cell: 9 }, 'Invalid cell');
    bad('bob', { type: 'place', cell: 1.5 }, 'Invalid cell');
    bad('bob', { type: 'place', cell: '1' }, 'Invalid cell');
  });
  it('rejected actions do not change state', () => {
    expect(s.board.filter((c) => c !== null)).toHaveLength(1);
    expect(s.turn).toBe(1);
  });
});

describe('wins', () => {
  const cases: [string, number[], number[], string][] = [
    ['row', [0, 3, 1, 4, 2], [0, 1, 2], 'alice'],
    ['column', [1, 0, 4, 2, 7], [1, 4, 7], 'alice'],
    ['diagonal', [0, 1, 4, 2, 8], [0, 4, 8], 'alice'],
    ['anti-diagonal', [2, 0, 4, 1, 6], [2, 4, 6], 'alice'],
    ['second player', [0, 2, 1, 4, 8, 6], [2, 4, 6], 'bob'],
  ];
  for (const [name, moves, line, winner] of cases) {
    it(`${name} win`, () => {
      const s = play(moves);
      expect(s.winLine).toEqual(line);
      expect(tictactoe.result(s)).toEqual({ winners: [winner], summary: 'Three in a row!' });
    });
  }
  it('move after win rejected', () => {
    const s = play([0, 3, 1, 4, 2]);
    expect(place(s, 'bob', 8)).toEqual({ error: 'Game is over' });
  });
});

describe('draw', () => {
  // X O X / X O O / O X X
  const s = play([0, 1, 2, 4, 3, 5, 7, 6, 8]);
  it('full board without a line is a draw', () => {
    expect(s.winLine).toBeNull();
    expect(tictactoe.result(s)).toEqual({ winners: [], draw: true, summary: 'Board full' });
  });
  it('move after draw rejected', () => {
    expect(isError(place(s, s.seats[s.turn], 0))).toBe(true);
  });
});
