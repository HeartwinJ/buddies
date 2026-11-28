import { describe, it, expect } from 'vitest';
import { dots, adjacentBoxes, type DotsAction, type DotsState } from './dots.ts';
import { isError } from './types.ts';

const P = ['alice', 'bob'];
const fresh = (size: number | string = 3) => dots.setup({ players: P, options: { size }, random: Math.random });
const L = (dir: 'h' | 'v', r: number, c: number): DotsAction => ({ type: 'line', dir, r, c });

/** Each move is made by whoever's turn it is. */
function play(moves: DotsAction[], s: DotsState = fresh()) {
  for (const m of moves) {
    const r = dots.action(s, s.seats[s.turn], m, Math.random);
    if (isError(r)) throw new Error(`${m.dir}${m.r},${m.c}: ${r.error}`);
    s = r.state;
  }
  return s;
}

describe('setup and options', () => {
  it('4x4 setup sizes', () => {
    const s = fresh(4);
    expect([s.n, s.h.length, s.v.length, s.boxes.length]).toEqual([4, 20, 20, 16]);
  });
  it('3x3 and 6x6 options', () => {
    expect(fresh(6).boxes).toHaveLength(36);
    expect(fresh(3).boxes).toHaveLength(9);
    expect(fresh('5').n).toBe(5);
  });
  it('invalid size falls back to 4x4', () => {
    expect(fresh(9).n).toBe(4);
    expect(fresh('x').n).toBe(4);
  });
  it('seats the first two players; no result at start', () => {
    const s = dots.setup({ players: ['a', 'b', 'c'], options: {}, random: Math.random });
    expect(s.seats).toEqual(['a', 'b']);
    expect(s.n).toBe(4);
    expect(dots.result(s)).toBeNull();
  });
  it('view is the public state for players and spectators', () => {
    const s = fresh();
    expect(dots.view(s, 'alice')).toBe(s);
    expect(dots.view(s, null)).toBe(s);
  });
});

describe('adjacentBoxes', () => {
  it('edges on the border touch one box, inner edges two', () => {
    expect(adjacentBoxes(3, 'h', 0, 0)).toEqual([[0, 0]]);
    expect(adjacentBoxes(3, 'h', 3, 1)).toEqual([[2, 1]]);
    expect(adjacentBoxes(3, 'h', 1, 1)).toEqual([[0, 1], [1, 1]]);
    expect(adjacentBoxes(3, 'v', 1, 0)).toEqual([[1, 0]]);
    expect(adjacentBoxes(3, 'v', 1, 3)).toEqual([[1, 2]]);
    expect(adjacentBoxes(3, 'v', 1, 1)).toEqual([[1, 0], [1, 1]]);
  });
});

describe('turn passes when no box is completed', () => {
  const s = play([L('h', 0, 0)]);
  it('drawing a line passes the turn', () => {
    expect(s.turn).toBe(1);
    expect(s.h[0]).toBe(0);
  });
  it('last line tracked', () => {
    expect(s.lastLine).toEqual({ dir: 'h', r: 0, c: 0 });
  });
});

describe('completing a box scores and grants another turn', () => {
  // alice h0,0 · bob h1,0 · alice v0,0 · bob v0,1 completes box (0,0)
  const s = play([L('h', 0, 0), L('h', 1, 0), L('v', 0, 0), L('v', 0, 1)]);
  it('completer (bob) owns the box', () => {
    expect(s.boxes[0]).toBe(1);
    expect(s.scores).toEqual([0, 1]);
  });
  it('completer moves again', () => expect(s.turn).toBe(1));
  it('lastBoxes reports the new box', () => expect(s.lastBoxes).toEqual([0]));
  it('turn passes after a non-scoring extra move', () => {
    const s2 = play([L('h', 3, 2)], s);
    expect(s2.turn).toBe(0);
    expect(s2.lastBoxes).toHaveLength(0);
  });
});

describe('one line completing two boxes at once', () => {
  // Boxes (0,0) and (0,1) share v0,1. 7th move is by alice (a b a b a b a).
  const s = play([L('h', 0, 0), L('h', 0, 1), L('h', 1, 0), L('h', 1, 1), L('v', 0, 0), L('v', 0, 2), L('v', 0, 1)]);
  it('one line can complete two boxes', () => {
    expect(s.boxes[0]).toBe(0);
    expect(s.boxes[1]).toBe(0);
    expect(s.scores[0]).toBe(2);
  });
  it('double-box completer moves again', () => {
    expect(s.turn).toBe(0);
    expect(s.lastBoxes).toHaveLength(2);
  });
});

describe('illegal moves', () => {
  const s = play([L('h', 0, 0)]);
  const bad = (pid: string, a: unknown, err: string) => expect(dots.action(s, pid, a as any, Math.random)).toEqual({ error: err });
  it('out of turn rejected', () => bad('alice', L('h', 1, 1), 'Not your turn'));
  it('non-player rejected', () => bad('carol', L('h', 1, 1), 'You are not playing'));
  it('redrawing a line rejected', () => bad('bob', L('h', 0, 0), 'That line is already drawn'));
  it('h row out of bounds rejected', () => bad('bob', L('h', 4, 0), 'Invalid line'));
  it('h col out of bounds rejected', () => bad('bob', L('h', 0, 3), 'Invalid line'));
  it('v row out of bounds rejected', () => bad('bob', L('v', 3, 0), 'Invalid line'));
  it('v col out of bounds rejected', () => bad('bob', L('v', 0, 4), 'Invalid line'));
  it('negative index rejected', () => bad('bob', L('v', -1, 0), 'Invalid line'));
  it('fractional index rejected', () => bad('bob', L('v', 0.5, 0), 'Invalid line'));
  it('bad direction rejected', () => bad('bob', { type: 'line', dir: 'd', r: 0, c: 0 }, 'Invalid line'));
  it('string index rejected', () => bad('bob', { type: 'line', dir: 'h', r: '1', c: 0 }, 'Invalid line'));
  it('unknown action rejected', () => bad('bob', { type: 'drop', col: 0 }, 'Unknown action'));
  it('null action rejected', () => bad('bob', null, 'Unknown action'));
  it('rejected actions do not change state', () => {
    expect(s.moves).toBe(1);
    expect(s.turn).toBe(1);
  });
});

describe('full games: seeded random playouts', () => {
  let seed = 4242;
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const playout = (n: number) => {
    const s = fresh(n);
    while (!dots.result(s)) {
      const open: DotsAction[] = [];
      s.h.forEach((e, i) => e === null && open.push(L('h', Math.floor(i / n), i % n)));
      s.v.forEach((e, i) => e === null && open.push(L('v', Math.floor(i / (n + 1)), i % (n + 1))));
      const r = dots.action(s, s.seats[s.turn], open[Math.floor(rand() * open.length)], rand);
      if (isError(r)) throw new Error(r.error);
    }
    return s;
  };
  for (const n of [3, 4, 5, 6]) {
    describe(`${n}x${n}`, () => {
      const s = playout(n);
      const r = dots.result(s)!;
      it('game ends after every line is drawn', () => expect(s.moves).toBe(2 * n * (n + 1)));
      it('scores add up to the box count', () => expect(s.scores[0] + s.scores[1]).toBe(n * n));
      it('box owners match scores', () => expect(s.boxes.filter((b) => b === 0)).toHaveLength(s.scores[0]));
      it(`most boxes wins (${s.scores.join('-')})`, () => {
        const expected = s.scores[0] === s.scores[1] ? null : s.seats[s.scores[0] > s.scores[1] ? 0 : 1];
        if (expected === null) expect(r.draw).toBe(true);
        else {
          expect(r.winners).toEqual([expected]);
          expect(r.summary).toBe(`Won ${Math.max(...s.scores)}–${Math.min(...s.scores)} on boxes`);
        }
      });
      it('move after game end rejected', () => {
        expect(dots.action(s, s.seats[s.turn], L('h', 0, 0), rand)).toEqual({ error: 'Game is over' });
      });
    });
  }
  describe('tie', () => {
    let tie: DotsState | null = null;
    for (let i = 0; i < 2000 && !tie; i++) {
      const s = playout(4);
      if (s.scores[0] === s.scores[1]) tie = s;
    }
    it('found a tied 4x4 playout', () => expect(tie).not.toBeNull());
    it('tie (8-8) is a draw', () => {
      expect(dots.result(tie!)).toEqual({ winners: [], draw: true, summary: '8–8 tie' });
    });
  });
});
