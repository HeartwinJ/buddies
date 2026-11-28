import { describe, it, expect } from 'vitest';
import { ADJ, EDGES, MILLS, POINTS, QUIET_LIMIT, legalMoves, millAt, morris, removable, type MorrisAction, type MorrisState, type Seat } from './morris.ts';
import { isError, type ActionReturn } from './types.ts';
import { startTurnClock, turnClockOf, withTurnTimer } from './turntimer.ts';

const A = 'alice', B = 'bob';
const rnd = () => 0.5;
const mk = (opts: Record<string, string> = {}) => morris.setup({ players: [A, B], options: opts, random: rnd });
const errOf = (r: ActionReturn<MorrisState>) => (isError(r) ? r.error : null);
const act = (s: MorrisState, p: string, a: MorrisAction) => morris.action(s, p, a, rnd);
const ok = (s: MorrisState, p: string, a: MorrisAction) => {
  const r = act(s, p, a);
  if (isError(r)) throw new Error(`${JSON.stringify(a)}: ${r.error}`);
  return r.state;
};
/** A moving-phase state with the given pieces: seat 0 at `w`, seat 1 at `b`. */
function moving(w: number[], b: number[], turn: Seat = 0, opts: Record<string, string> = {}): MorrisState {
  const s = mk(opts);
  s.inHand = [0, 0];
  s.board = Array(24).fill(null);
  for (const p of w) s.board[p] = 0;
  for (const p of b) s.board[p] = 1;
  s.turn = turn;
  return s;
}

describe('board geometry', () => {
  it('has 24 points, 32 lines, 16 mills, each point in exactly two mills', () => {
    expect(POINTS.length).toBe(24);
    expect(EDGES.length).toBe(32);
    expect(MILLS.length).toBe(16);
    for (let p = 0; p < 24; p++) expect(MILLS.filter((m) => m.includes(p)).length).toBe(2);
    // Every mill is a straight line of adjacent points.
    for (const [a, b, c] of MILLS) {
      expect(ADJ[a]).toContain(b);
      expect(ADJ[b]).toContain(c);
    }
    expect(ADJ[4].sort((x, y) => x - y)).toEqual([1, 3, 5, 7]);
    expect(ADJ[0].sort((x, y) => x - y)).toEqual([1, 9]);
  });
});

describe('setup and validation', () => {
  it('starts in the placing phase with 9 each', () => {
    const s = morris.setup({ players: [A, B, 'c'], options: {}, random: rnd });
    expect(s.seats).toEqual([A, B]);
    expect(s.inHand).toEqual([9, 9]);
    expect(s.flying).toBe(true);
    expect(s.drawRule).toBe(true);
    const v = morris.view(s, A);
    expect(v.phase).toBe('place');
    expect(v.places.length).toBe(24);
    expect(v.onBoard).toEqual([0, 0]);
    const o = mk({ flying: 'off', drawRule: 'off' });
    expect(o.flying).toBe(false);
    expect(o.drawRule).toBe(false);
    expect(morris.meta).toMatchObject({ id: 'morris', minPlayers: 2, maxPlayers: 2 });
  });

  it('rejects bad actions', () => {
    const s = mk();
    expect(errOf(act(s, 'carol', { type: 'place', to: 0 }))).toBe('You are not playing');
    expect(errOf(act(s, B, { type: 'place', to: 0 }))).toBe('Not your turn');
    expect(errOf(act(s, A, { type: 'jump' } as any))).toBe('Unknown action');
    expect(errOf(act(s, A, undefined as any))).toBe('Unknown action');
    expect(errOf(act(s, A, { type: 'move', from: 0, to: 1 }))).toBe('Place a piece first');
    expect(errOf(act(s, A, { type: 'remove', at: 0 }))).toBe('Place a piece first');
    expect(errOf(act(s, A, { type: 'place', to: 24 }))).toBe('Invalid point');
    expect(errOf(act(s, A, { type: 'place', to: 1.5 }))).toBe('Invalid point');
    ok(s, A, { type: 'place', to: 0 });
    expect(errOf(act(s, B, { type: 'place', to: 0 }))).toBe('That point is taken');
    expect(s.turn).toBe(1);
    expect(s.inHand).toEqual([8, 9]);
    expect(s.lastMove).toEqual({ by: 0, from: null, to: 0, removed: null, mill: null });
  });
});

describe('placing phase', () => {
  it('a mill while placing removes a piece, not from a mill', () => {
    const s = mk();
    ok(s, A, { type: 'place', to: 0 });
    ok(s, B, { type: 'place', to: 9 });
    ok(s, A, { type: 'place', to: 1 });
    ok(s, B, { type: 'place', to: 10 });
    ok(s, A, { type: 'place', to: 2 }); // mill 0-1-2
    expect(s.removing).toBe(true);
    expect(s.turn).toBe(0);
    const v = morris.view(s, A);
    expect(v.phase).toBe('remove');
    expect(v.removable.sort()).toEqual([10, 9].sort());
    expect(errOf(act(s, A, { type: 'place', to: 5 }))).toBe('Remove one of their pieces first');
    expect(errOf(act(s, A, { type: 'remove', at: 0 }))).toBe('Pick one of their pieces');
    expect(errOf(act(s, A, { type: 'remove', at: 99 }))).toBe('Invalid point');
    ok(s, A, { type: 'remove', at: 9 });
    expect(s.board[9]).toBeNull();
    expect(s.turn).toBe(1);
    expect(s.lastMove).toMatchObject({ to: 2, removed: 9, mill: [0, 1, 2] });
  });

  it('pieces in mills are protected unless all are in mills', () => {
    const board = Array(24).fill(null);
    for (const p of [0, 1, 2, 5]) board[p] = 1;
    expect(removable(board, 1)).toEqual([5]);
    board[5] = null;
    expect(removable(board, 1)).toEqual([0, 1, 2]);
    const s = moving([3, 4, 6, 9], [0, 1, 2, 23]);
    s.removing = true;
    expect(errOf(act(s, A, { type: 'remove', at: 1 }))).toBe('That piece is in a mill');
  });

  it('switches to moving once all 18 are placed', () => {
    const s = mk();
    // Alternate on points that never form a mill.
    const a = [0, 2, 4, 6, 10, 12, 16, 18, 22];
    const b = [1, 3, 5, 7, 9, 11, 13, 15, 17];
    for (let i = 0; i < 9; i++) {
      ok(s, A, { type: 'place', to: a[i] });
      ok(s, B, { type: 'place', to: b[i] });
    }
    expect(s.inHand).toEqual([0, 0]);
    const v = morris.view(s, A);
    expect(v.phase).toBe('move');
    expect(v.places).toEqual([]);
    expect(v.moves.length).toBeGreaterThan(0);
    expect(errOf(act(s, A, { type: 'place', to: 23 }))).toBe('Move a piece');
  });
});

describe('moving phase', () => {
  it('slides to adjacent empty points only', () => {
    const s = moving([0, 4, 8, 21], [2, 13, 17, 23], 0);
    expect(errOf(act(s, A, { type: 'move', from: 0, to: 3 }))).toBe('Pieces move along a line to the next point');
    expect(errOf(act(s, A, { type: 'move', from: 2, to: 14 }))).toBe('Not your piece');
    expect(errOf(act(s, A, { type: 'move', from: 0, to: 4 }))).toBe('That point is taken');
    expect(errOf(act(s, A, { type: 'move', from: 0, to: -1 }))).toBe('Invalid point');
    ok(s, A, { type: 'move', from: 0, to: 1 });
    expect(s.board[0]).toBeNull();
    expect(s.board[1]).toBe(0);
    expect(s.turn).toBe(1);
  });

  it('forming a mill by moving removes a piece; opening and closing a mill counts again', () => {
    const s = moving([0, 1, 14, 20, 21], [3, 5, 7, 16, 18], 0);
    ok(s, A, { type: 'move', from: 14, to: 2 });
    expect(s.removing).toBe(true);
    ok(s, A, { type: 'remove', at: 7 });
    ok(s, B, { type: 'move', from: 3, to: 4 });
    ok(s, A, { type: 'move', from: 2, to: 14 });
    ok(s, B, { type: 'move', from: 4, to: 7 });
    ok(s, A, { type: 'move', from: 14, to: 2 });
    expect(s.removing).toBe(true);
  });

  it('flying with three pieces (when on)', () => {
    const s = moving([0, 9, 4], [10, 11, 12, 13, 22], 0);
    expect(morris.view(s, A).canFly).toBe(true);
    ok(s, A, { type: 'move', from: 4, to: 23 });
    const off = moving([0, 9, 4], [10, 11, 12, 13, 22], 0, { flying: 'off' });
    expect(morris.view(off, A).canFly).toBe(false);
    expect(errOf(act(off, A, { type: 'move', from: 4, to: 23 }))).toBe('Pieces move along a line to the next point');
  });

  it('reduced to two pieces loses', () => {
    const s = moving([0, 1, 13], [21, 22, 5], 0);
    ok(s, A, { type: 'move', from: 13, to: 14 }); // not a mill (2-14-23 needs 2,23)
    ok(s, B, { type: 'move', from: 5, to: 4 });
    expect(morris.result(s)).toBeNull();
    const t = moving([0, 1, 14], [21, 22, 5], 0);
    ok(t, A, { type: 'move', from: 14, to: 2 });
    ok(t, A, { type: 'remove', at: 5 });
    expect(morris.result(t)).toEqual({ winners: [A], summary: 'Down to two pieces' });
    expect(morris.view(t, A).phase).toBe('over');
    expect(errOf(act(t, B, { type: 'move', from: 21, to: 9 }))).toBe('Game is over');
  });

  it('a blocked player loses', () => {
    // Seat 1 on corners 0, 2, 23; seat 0 holds 1, 14, 22 and seals 9.
    const s = moving([1, 14, 22, 10], [0, 2, 23], 0, { flying: 'off' });
    ok(s, A, { type: 'move', from: 10, to: 9 });
    expect(morris.result(s)).toEqual({ winners: [A], summary: 'No legal moves left' });
    expect(legalMoves(s, 1)).toEqual([]);
  });

  it('draw after the quiet limit (when on)', () => {
    const s = moving([0, 4, 8, 21], [2, 13, 17, 23], 0);
    s.quiet = QUIET_LIMIT - 1;
    ok(s, A, { type: 'move', from: 0, to: 1 });
    expect(morris.result(s)).toEqual({ winners: [], draw: true, summary: `${QUIET_LIMIT} turns without a mill` });
    const t = moving([0, 4, 8, 21], [2, 13, 17, 23], 0, { drawRule: 'off' });
    t.quiet = QUIET_LIMIT - 1;
    ok(t, A, { type: 'move', from: 0, to: 1 });
    expect(morris.result(t)).toBeNull();
  });

  it('millAt finds the closed line', () => {
    const b = Array(24).fill(null);
    b[6] = b[11] = b[15] = 1;
    expect(millAt(b, 11, 1)).toEqual([6, 11, 15]);
    expect(millAt(b, 11, 0)).toBeNull();
  });
});

describe('view', () => {
  it('is the same for everyone (nothing hidden) and JSON-safe', () => {
    const s = mk();
    ok(s, A, { type: 'place', to: 4 });
    expect(morris.view(s, A)).toEqual(morris.view(s, B));
    expect(morris.view(s, null)).toEqual(morris.view(s, A));
    expect(JSON.parse(JSON.stringify(s))).toEqual(s);
  });
});

describe('turn timer', () => {
  it('places, moves, and removes for a player who runs out of time', () => {
    const tt = morris.turnTimer!;
    const s = mk();
    expect(tt.waiting(s)).toEqual({ player: A, key: '0:m' });
    expect(isError(tt.timeout(s, B, rnd))).toBe(true);
    expect(isError(tt.timeout(s, A, rnd))).toBe(false);
    expect(s.inHand[0]).toBe(8);
    expect(s.turn).toBe(1);
    // Removal pending: the timeout removes a piece.
    const r = moving([0, 1, 14], [21, 22, 5, 9], 0);
    ok(r, A, { type: 'move', from: 14, to: 2 });
    expect(tt.waiting(r)).toEqual({ player: A, key: `${r.moveNo}:r` });
    tt.timeout(r, A, () => 0);
    expect(r.turn).toBe(1);
    expect(r.board.filter((x) => x === 1).length).toBe(3);
    // Moving phase: a random legal move.
    const m = moving([0, 4, 8, 21], [2, 13, 17, 23], 0);
    tt.timeout(m, A, () => 0);
    expect(m.turn).toBe(1);
    // A timed-out move that closes a mill also removes a piece.
    const c = moving([0, 1, 14, 18], [3, 21, 22, 23], 0, { flying: 'off' });
    c.board[18] = null; // only piece moves: 0->9, 1->2, 1->4, 14->2, 14->13
    tt.timeout(c, A, () => 0.7); // picks 14->2 (index 3 of 5) → mill 0-1-2
    expect(c.lastMove?.mill).toEqual([0, 1, 2]);
    expect(c.lastMove?.removed).not.toBeNull();
    expect(c.turn).toBe(1);
    // No legal moves (defensive branch).
    const blocked = moving([0], [1, 9], 0, { flying: 'off' });
    expect(errOf(tt.timeout(blocked, A, rnd))).toBe('No legal moves');
  });

  it('works through the turn-timer wrapper', () => {
    const mod = withTurnTimer(morris);
    const s = mod.setup({ players: [A, B], options: { turnTimer: 30 }, random: rnd });
    startTurnClock(morris, s, 30_000, 0);
    expect(mod.nextTick!(s)).toBe(30_000);
    expect(isError(mod.tick!(s, 30_000, rnd))).toBe(false);
    expect(s.inHand[0]).toBe(8);
    expect(turnClockOf(s)?.player).toBe(B);
  });
});
