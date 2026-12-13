import { describe, it, expect } from 'vitest';
import {
  cornerstone,
  ORIENTATIONS,
  PIECES,
  PIECE_COUNT,
  TOTAL_SQUARES,
  EMPTY,
  transform,
  normalize,
  placementError,
  placedCells,
  cornerSquares,
  placements,
  playablePieces,
  colourScore,
  moverOf,
  type CornerstoneState,
  type CornerstoneAction,
} from './cornerstone.ts';
import { isError } from './types.ts';

const P4 = ['a', 'b', 'c', 'd'];
const setup = (players: string[], options: Record<string, string> = {}) =>
  cornerstone.setup({ players, options, random: Math.random });
const place = (s: CornerstoneState, who: string, a: Omit<CornerstoneAction, 'type'>) =>
  cornerstone.action(s, who, { type: 'place', ...a }, Math.random);

/** Seeded PRNG for the random playouts. */
function lcg(seed: number) {
  let x = seed >>> 0;
  return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/** Plays random legal moves until the game ends; returns the number of moves. */
function playout(s: CornerstoneState, seed: number) {
  const rnd = lcg(seed);
  let n = 0;
  while (!s.over && n < 500) {
    const all = placements(s, s.turn);
    expect(all.length).toBeGreaterThan(0);
    const p = all[Math.floor(rnd() * all.length)];
    const r = place(s, moverOf(s)!, p);
    expect(isError(r)).toBe(false);
    n++;
  }
  return n;
}

describe('pieces', () => {
  it('has the 21 shapes of 1–5 squares, 89 squares in all', () => {
    expect(PIECE_COUNT).toBe(21);
    expect(TOTAL_SQUARES).toBe(89);
    const bySize = [1, 2, 3, 4, 5].map((n) => PIECES.filter((p) => p.length === n).length);
    expect(bySize).toEqual([1, 1, 2, 5, 12]);
  });

  it('all shapes are distinct under rotation and mirroring', () => {
    const canon = PIECES.map((_, id) =>
      ORIENTATIONS[id].map((o) => JSON.stringify(o.cells)).sort()[0],
    );
    expect(new Set(canon).size).toBe(21);
  });

  it('has the right number of distinct orientations (91 in all)', () => {
    expect(ORIENTATIONS[0]).toHaveLength(1); // single square
    expect(ORIENTATIONS[5]).toHaveLength(1); // 2×2
    expect(ORIENTATIONS[18]).toHaveLength(1); // plus sign
    expect(ORIENTATIONS.reduce((n, o) => n + o.length, 0)).toBe(91);
  });

  it('every piece is connected along sides', () => {
    for (const p of PIECES) {
      const key = (c: number[]) => c.join(',');
      const set = new Set(p.map(key));
      const seen = new Set([key(p[0])]);
      const stack = [p[0]];
      while (stack.length) {
        const [r, c] = stack.pop()!;
        for (const n of [[r + 1, c], [r - 1, c], [r, c + 1], [r, c - 1]])
          if (set.has(key(n)) && !seen.has(key(n))) {
            seen.add(key(n));
            stack.push(n as [number, number]);
          }
      }
      expect(seen.size).toBe(p.length);
    }
  });

  it('turns clockwise and mirrors', () => {
    // L of four: X.. / XXX
    expect(transform(7, 0, false)).toEqual(normalize([[0, 0], [1, 0], [1, 1], [1, 2]]));
    expect(transform(7, 1, false)).toEqual([[0, 0], [0, 1], [1, 0], [2, 0]]);
    expect(transform(7, 0, true)).toEqual([[0, 2], [1, 0], [1, 1], [1, 2]]);
    expect(transform(7, 4, false)).toEqual(transform(7, 0, false));
    expect(transform(7, -1, false)).toEqual(transform(7, 3, false));
  });
});

describe('setup', () => {
  it('4 players: one colour each on the big board, start corners clockwise from top-left', () => {
    const s = setup(P4);
    expect(s.size).toBe(20);
    expect(s.owners).toEqual(P4);
    expect(s.starts).toEqual([0, 19, 399, 380]);
    expect(s.hands.every((h) => h.length === 21)).toBe(true);
    expect(s.board.every((c) => c === EMPTY)).toBe(true);
  });

  it('2 players: two colours each by default, alternating', () => {
    const s = setup(['a', 'b']);
    expect(s.size).toBe(20);
    expect(s.owners).toEqual(['a', 'b', 'a', 'b']);
  });

  it('2 players on the small board: one colour each', () => {
    const s = setup(['a', 'b'], { duo: 'small' });
    expect(s.size).toBe(14);
    expect(s.owners).toEqual(['a', 'b']);
    expect(s.starts).toEqual([4 * 14 + 4, 9 * 14 + 9]);
  });

  it('3 players: the spare colour is shared by default, or left out', () => {
    expect(setup(['a', 'b', 'c']).owners).toEqual(['a', 'b', 'c', null]);
    const none = setup(['a', 'b', 'c'], { spare: 'none' });
    expect(none.owners).toEqual(['a', 'b', 'c']);
    expect(none.starts).toHaveLength(3);
  });

  it('seats at most 4', () => {
    expect(setup(['a', 'b', 'c', 'd', 'e']).players).toHaveLength(4);
  });
});

describe('placement rules', () => {
  it('the first piece must cover the start square', () => {
    const s = setup(P4);
    expect(placementError(s, 0, placedCells(20, PIECES[1], 1, 1))).toMatch(/start square/);
    expect(placementError(s, 0, placedCells(20, PIECES[1], 0, 0))).toBeNull();
    expect(cornerSquares(s, 0)).toEqual([0]);
  });

  it('pieces can’t leave the board', () => {
    const s = setup(P4);
    expect(placedCells(20, PIECES[4], 0, 17)).toBeNull();
    expect(placementError(s, 0, null)).toMatch(/board/);
  });

  it('later pieces must touch corner to corner, never side to side, and not overlap', () => {
    const s = setup(P4);
    expect(isError(place(s, 'a', { piece: 0, rot: 0, flip: false, row: 0, col: 0 }))).toBe(false);
    // Back to colour 0 after the others play their first piece.
    place(s, 'b', { piece: 0, rot: 0, flip: false, row: 0, col: 19 });
    place(s, 'c', { piece: 0, rot: 0, flip: false, row: 19, col: 19 });
    place(s, 'd', { piece: 0, rot: 0, flip: false, row: 19, col: 0 });
    expect(s.turn).toBe(0);
    expect(cornerSquares(s, 0)).toEqual([21]);
    expect(placementError(s, 0, placedCells(20, PIECES[1], 0, 1))).toMatch(/side/);
    expect(placementError(s, 0, placedCells(20, PIECES[1], 0, 0))).toMatch(/covers/);
    expect(placementError(s, 0, placedCells(20, PIECES[1], 3, 3))).toMatch(/corner/);
    expect(isError(place(s, 'a', { piece: 1, rot: 0, flip: false, row: 1, col: 1 }))).toBe(false);
    expect(s.board[21]).toBe(0);
    expect(s.board[22]).toBe(0);
  });

  it('other colours may touch along a side', () => {
    const s = setup(['a', 'b'], { duo: 'small' });
    s.board[4 * 14 + 5] = 1; // colour 1 next to colour 0's start
    expect(placementError(s, 0, placedCells(14, PIECES[0], 4, 4))).toBeNull();
  });

  it('placements are all legal; every piece but the plus sign fits a corner start', () => {
    const s = setup(P4);
    const all = placements(s, 0);
    for (const p of all) expect(placementError(s, 0, p.cells)).toBeNull();
    expect(new Set(all.map((p) => p.piece)).size).toBe(20);
    expect(playablePieces(s, 0)).not.toContain(18);
    expect(playablePieces(setup(['a', 'b'], { duo: 'small' }), 0)).toHaveLength(21);
  });
});

describe('actions', () => {
  it('rejects wrong player, wrong turn, bad input, played pieces and illegal spots', () => {
    const s = setup(P4);
    const ok = { piece: 0, rot: 0, flip: false, row: 0, col: 0 };
    expect(place(s, 'zed', ok)).toEqual({ error: 'You are not playing' });
    expect(place(s, 'b', ok)).toEqual({ error: 'Not your turn' });
    expect(cornerstone.action(s, 'a', { type: 'nope' } as never, Math.random)).toEqual({ error: 'Unknown action' });
    expect(place(s, 'a', { ...ok, piece: 99 })).toEqual({ error: 'Unknown piece' });
    expect(place(s, 'a', { ...ok, row: 0.5 })).toEqual({ error: 'Invalid placement' });
    expect(place(s, 'a', { ...ok, flip: 'x' as never })).toEqual({ error: 'Invalid placement' });
    expect(isError(place(s, 'a', { ...ok, row: 5 }))).toBe(true);
    expect(isError(place(s, 'a', ok))).toBe(false);
    expect(s.hands[0]).not.toContain(0);
    expect(s.lastMove).toEqual({ colour: 0, piece: 0, cells: [0], by: 'a' });
    expect(s.moveNo).toBe(1);
    expect(s.turn).toBe(1);
  });

  it('a played piece can’t be played again', () => {
    const s = setup(['a', 'b'], { duo: 'small' });
    place(s, 'a', { piece: 0, rot: 0, flip: false, row: 4, col: 4 });
    place(s, 'b', { piece: 0, rot: 0, flip: false, row: 9, col: 9 });
    expect(place(s, 'a', { piece: 0, rot: 0, flip: false, row: 5, col: 5 })).toEqual({ error: 'That piece has been played' });
  });

  it('two players with two colours each alternate colours', () => {
    const s = setup(['a', 'b']);
    expect(moverOf(s)).toBe('a');
    place(s, 'a', { piece: 0, rot: 0, flip: false, row: 0, col: 0 });
    expect(moverOf(s)).toBe('b');
    place(s, 'b', { piece: 0, rot: 0, flip: false, row: 0, col: 19 });
    expect(s.turn).toBe(2);
    expect(moverOf(s)).toBe('a');
  });

  it('the shared colour is placed by each player in turn', () => {
    const s = setup(['a', 'b', 'c']);
    const movers: string[] = [];
    const corner = [[0, 0], [0, 19], [19, 19], [19, 0]];
    for (let k = 0; k < 4; k++) {
      movers.push(moverOf(s)!);
      place(s, moverOf(s)!, { piece: 0, rot: 0, flip: false, row: corner[k][0], col: corner[k][1] });
    }
    expect(movers).toEqual(['a', 'b', 'c', 'a']);
    expect(s.sharedNext).toBe(1);
    // Next time round the shared colour goes to b.
    const p = () => placements(s, s.turn, { limit: 1 })[0];
    for (let k = 0; k < 3; k++) place(s, moverOf(s)!, p());
    expect(s.turn).toBe(3);
    expect(moverOf(s)).toBe('b');
  });

  it('a colour that can’t move is out and skipped', () => {
    const s = setup(['a', 'b'], { duo: 'small' });
    // Fill the board except around colour 0's start so colour 1 is boxed in after a's move.
    s.board = s.board.map(() => 1);
    s.board[4 * 14 + 4] = EMPTY;
    s.board[4 * 14 + 5] = EMPTY;
    s.hands[0] = PIECES.map((_, i) => i); // first piece
    s.hands[1] = [0, 1]; // not first, and no free corners
    expect(place(s, 'a', { piece: 0, rot: 0, flip: false, row: 4, col: 4 })).toEqual({ state: s });
    expect(s.out).toEqual([true, true]);
    expect(s.newlyOut).toEqual([0, 1]);
    expect(s.over).toBe(true);
    expect(moverOf(s)).toBeNull();
  });
});

describe('scoring', () => {
  it('−1 per square in hand, +15 for placing everything, +5 more ending on the single square', () => {
    const s = setup(['a', 'b'], { duo: 'small' });
    expect(colourScore(s, 0)).toBe(-89);
    s.hands[0] = [];
    s.lastPiece[0] = 3;
    expect(colourScore(s, 0)).toBe(15);
    s.lastPiece[0] = 0;
    expect(colourScore(s, 0)).toBe(20);
    s.hands[0] = [0, 10];
    expect(colourScore(s, 0)).toBe(-6);
  });

  it('view adds scores, the mover and playable pieces; nothing hidden', () => {
    const s = setup(['a', 'b']);
    const v = cornerstone.view(s, 'a');
    expect(v.scores).toEqual({ a: -178, b: -178 });
    expect(v.colourScores).toEqual([-89, -89, -89, -89]);
    expect(v.mover).toBe('a');
    expect(v.playable).toHaveLength(20);
    expect(cornerstone.view(s, null)).toEqual(v);
  });

  it('the shared colour scores for nobody', () => {
    const s = setup(['a', 'b', 'c']);
    s.hands[3] = [];
    expect(cornerstone.view(s, 'a').scores).toEqual({ a: -89, b: -89, c: -89 });
  });

  it('result: highest score wins, ties share, all level is a draw', () => {
    const s = setup(['a', 'b', 'c', 'd']);
    expect(cornerstone.result(s)).toBeNull();
    s.over = true;
    expect(cornerstone.result(s)).toEqual({ winners: [], draw: true, summary: 'Level on −89' });
    s.hands[1] = [0];
    s.hands[2] = [0];
    const r = cornerstone.result(s)!;
    expect(r.winners).toEqual(['b', 'c']);
    expect(r.summary).toBe('Scores −1 · −1 · −89 · −89');
    s.hands[2] = [];
    s.lastPiece[2] = 0;
    expect(cornerstone.result(s)!.winners).toEqual(['c']);
    expect(cornerstone.result(s)!.summary).toMatch(/^Scores \+20/);
  });
});

describe('full games', () => {
  for (const [label, players, options] of [
    ['4 players', P4, {}],
    ['3 players, shared colour', ['a', 'b', 'c'], {}],
    ['3 players, no spare', ['a', 'b', 'c'], { spare: 'none' }],
    ['2 players, two colours', ['a', 'b'], {}],
    ['2 players, small board', ['a', 'b'], { duo: 'small' }],
  ] as const) {
    it(`random playout ends with a result: ${label}`, () => {
      const s = setup([...players], { ...options });
      const n = playout(s, 42);
      expect(n).toBeGreaterThan(10);
      expect(s.over).toBe(true);
      expect(s.out.every(Boolean)).toBe(true);
      const used = s.board.filter((c) => c !== EMPTY).length;
      expect(used).toBe(s.hands.reduce((sum, h) => sum + TOTAL_SQUARES - h.reduce((m, id) => m + PIECES[id].length, 0), 0));
      expect(cornerstone.result(s)).not.toBeNull();
    });
  }
});

describe('turn timer', () => {
  const spec = cornerstone.turnTimer!;
  it('waits on the mover, keyed by move', () => {
    const s = setup(P4);
    expect(spec.waiting(s)).toEqual({ player: 'a', key: '0' });
    s.over = true;
    expect(spec.waiting(s)).toBeNull();
  });
  it('timeout places one of the biggest pieces that fit', () => {
    const s = setup(P4);
    const r = spec.timeout(s, 'a', lcg(3));
    expect(isError(r)).toBe(false);
    expect(s.lastMove!.cells).toHaveLength(5);
    expect(s.lastMove!.cells).toContain(0);
    expect(s.turn).toBe(1);
  });
});
