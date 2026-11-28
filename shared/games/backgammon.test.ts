import { describe, it, expect } from 'vitest';
import { turnClockOf, withTurnTimer } from './turntimer.ts';
import {
  BAR,
  OFF,
  allHome,
  backgammon,
  idx,
  initialPos,
  legalSteps,
  maxUsable,
  own,
  pips,
  pointOf,
  winValue,
  type BgState,
} from './backgammon.ts';
import { isError, type ActionReturn } from './types.ts';

const A = 'alice';
const B = 'bob';
/** Deterministic Park–Miller PRNG. */
const lcg = (seed = 7) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
/** A random() that yields the given die faces in order (then repeats the last). */
const dice = (...faces: number[]) => {
  let i = 0;
  return () => (faces[Math.min(i++, faces.length - 1)] - 1) / 6 + 0.01;
};
const fresh = () => backgammon.setup({ players: [A, B], options: {}, random: lcg(1) });
const errOf = <S>(r: ActionReturn<S>) => (isError(r) ? r.error : null);
const act = (s: BgState, who: string, a: unknown, random = lcg(3)) => backgammon.action(s, who, a as never, random);

/** State where seat `turn` is about to roll, with an empty board plus the given checkers (mover's numbering). */
function custom(spec: { a?: [number, number][]; b?: [number, number][]; barA?: number; barB?: number; offA?: number; offB?: number }, turn: 0 | 1 = 0) {
  const s = fresh();
  s.points = Array(24).fill(0);
  for (const [p, n] of spec.a ?? []) s.points[idx(0, p)] += n;
  for (const [p, n] of spec.b ?? []) s.points[idx(1, p)] -= n;
  s.bar = [spec.barA ?? 0, spec.barB ?? 0];
  s.off = [spec.offA ?? 0, spec.offB ?? 0];
  s.phase = 'roll';
  s.turn = turn;
  s.opening = [null, null];
  return s;
}
/** Rolls the given two dice for the player to move. */
const rollAs = (s: BgState, d1: number, d2: number) => act(s, s.seats[s.turn], { type: 'roll' }, dice(d1, d2));
const mv = (s: BgState, from: number, die: number) => act(s, s.seats[s.turn], { type: 'move', from, die });

describe('setup and coordinates', () => {
  it('standard starting position, opening phase', () => {
    const s = fresh();
    expect(s.phase).toBe('opening');
    for (const seat of [0, 1]) {
      expect(own(s, seat, 24)).toBe(2);
      expect(own(s, seat, 13)).toBe(5);
      expect(own(s, seat, 8)).toBe(3);
      expect(own(s, seat, 6)).toBe(5);
      expect(pips(s, seat)).toBe(167);
    }
    expect(s.points.reduce((a, v) => a + v, 0)).toBe(0);
    expect(backgammon.result(s)).toBeNull();
    expect(backgammon.meta.minPlayers).toBe(2);
    expect(backgammon.meta.maxPlayers).toBe(2);
  });
  it('point numbering is mirrored for the two seats', () => {
    for (let p = 1; p <= 24; p++) {
      expect(pointOf(0, idx(0, p))).toBe(p);
      expect(pointOf(1, idx(1, p))).toBe(p);
      expect(idx(1, p)).toBe(23 - idx(0, p));
    }
  });
  it('view is public and adds the legal steps', () => {
    const s = fresh();
    const v = backgammon.view(s, null);
    expect(v.legal).toEqual([]);
    expect(v.canDone).toBe(false);
    expect(backgammon.view(s, A).points).toEqual(s.points);
  });
});

describe('opening roll', () => {
  it('each player rolls one die; the higher starts with both dice', () => {
    const s = fresh();
    expect(errOf(act(s, 'carol', { type: 'roll' }))).toBe('You are not playing');
    expect(errOf(act(s, A, { type: 'move', from: 6, die: 1 }))).toBe('Roll the dice first');
    act(s, B, { type: 'roll' }, dice(5));
    expect(s.opening).toEqual([null, 5]);
    expect(errOf(act(s, B, { type: 'roll' }, dice(2)))).toBe('Waiting for your opponent to roll');
    act(s, A, { type: 'roll' }, dice(3));
    expect(s.turn).toBe(1);
    expect(s.phase).toBe('move');
    expect(s.dice).toEqual([5, 3]);
    expect(s.need).toBe(2);
  });
  it('a tie re-rolls', () => {
    const s = fresh();
    act(s, A, { type: 'roll' }, dice(4));
    act(s, B, { type: 'roll' }, dice(4));
    expect(s.phase).toBe('opening');
    expect(s.opening).toEqual([null, null]);
    expect(s.openingTie).toBe(4);
    act(s, A, { type: 'roll' }, dice(6));
    act(s, B, { type: 'roll' }, dice(1));
    expect(s.turn).toBe(0);
    expect(s.dice).toEqual([6, 1]);
    expect(s.openingTie).toBeNull();
  });
});

describe('moving', () => {
  it('validates turn, phase and steps; undo and done', () => {
    const s = custom({ a: [[24, 2], [13, 5], [8, 3], [6, 5]], b: [[24, 2], [13, 5], [8, 3], [6, 5]] });
    expect(errOf(act(s, A, { type: 'move', from: 13, die: 3 }))).toBe('Roll the dice first');
    expect(errOf(act(s, A, { type: 'done' }))).toBe('Not your turn');
    expect(errOf(act(s, A, { type: 'undo' }))).toBe('Not your turn');
    expect(errOf(act(s, B, { type: 'roll' }))).toBe('Not your turn');
    expect(errOf(act(s, A, { type: 'dance' }))).toBe('Unknown action');
    rollAs(s, 3, 1);
    expect(errOf(rollAs(s, 3, 1))).toBe('You already rolled');
    expect(errOf(act(s, B, { type: 'move', from: 13, die: 3 }))).toBe('Not your turn');
    expect(errOf(act(s, A, { type: 'undo' }))).toBe('Nothing to undo');
    // 6 is blocked from 13? No die 6 here at all.
    expect(errOf(mv(s, 13, 6))).toBe('That move isn’t allowed');
    expect(errOf(mv(s, 'x' as never, 3))).toBe('That move isn’t allowed');
    // 24 → 21 with the 3 lands on an empty point; 24 → 23 fine too. Opponent's 6-point (our 19) is blocked by 5.
    expect(errOf(mv(s, 8, 3))).toBeNull();
    expect(errOf(act(s, A, { type: 'done' }))).toBe('You still have a die to play');
    expect(s.left).toEqual([1]);
    expect(errOf(mv(s, 6, 1))).toBeNull();
    expect(own(s, 0, 5)).toBe(2);
    expect(backgammon.view(s, A).canDone).toBe(true);
    // undo the last step, play it differently
    expect(errOf(act(s, A, { type: 'undo' }))).toBeNull();
    expect(own(s, 0, 5)).toBe(1);
    expect(own(s, 0, 6)).toBe(5);
    expect(s.left).toEqual([1]);
    mv(s, 24, 1);
    expect(own(s, 0, 23)).toBe(1);
    expect(errOf(act(s, A, { type: 'done' }))).toBeNull();
    expect(s.turn).toBe(1);
    expect(s.phase).toBe('roll');
    expect(s.last?.moves.map((m) => [m.from, m.to])).toEqual([[8, 5], [24, 23]]);
  });

  it('blocked points (2+ opponents) cannot be landed on', () => {
    const s = custom({ a: [[13, 1]], b: [[13, 2]] }); // opponent's 13 = our 12
    rollAs(s, 1, 2);
    const v = backgammon.view(s, A);
    expect(v.legal.find((x) => x.from === 13 && x.die === 1)).toBeUndefined();
    expect(errOf(mv(s, 13, 1))).toBe('That move isn’t allowed');
  });

  it('hitting a blot sends it to the bar; it must enter first', () => {
    // b's blot on b's 15 is a's 10 — three pips from a's 13.
    const s = custom({ a: [[13, 2], [6, 2]], b: [[15, 1], [6, 2]] });
    rollAs(s, 3, 5);
    mv(s, 13, 3);
    expect(s.bar[1]).toBe(1);
    expect(s.played[0].hit).toBe(true);
    // undo restores the blot
    act(s, A, { type: 'undo' });
    expect(s.bar[1]).toBe(0);
    expect(opp1(s, 10)).toBe(1);
    mv(s, 13, 3);
    mv(s, 13, 5);
    act(s, A, { type: 'done' });
    // b must enter from the bar: only BAR moves are legal
    rollAs(s, 4, 2);
    const v = backgammon.view(s, B);
    expect(v.legal.length).toBeGreaterThan(0);
    expect(v.legal.every((x) => x.from === BAR)).toBe(true);
    expect(errOf(mv(s, 6, 2))).toBe('That move isn’t allowed');
    expect(errOf(mv(s, BAR, 4))).toBeNull();
    expect(own(s, 1, 21)).toBe(1);
    expect(s.bar[1]).toBe(0);
  });

  it('a player who cannot enter passes automatically', () => {
    // a's home points 1..6 are b's 19..24 — block all six entry points with a's checkers.
    const s = custom({ a: [[1, 2], [2, 2], [3, 2], [4, 2], [5, 2], [6, 2]], barB: 1, b: [[6, 14]] }, 1);
    rollAs(s, 3, 5);
    expect(s.turn).toBe(0);
    expect(s.phase).toBe('roll');
    expect(s.last).toMatchObject({ seat: 1, kind: 'pass', dice: [3, 5] });
  });

  it('doubles give four moves', () => {
    const s = custom({ a: [[13, 4]], b: [[24, 2]] });
    rollAs(s, 2, 2);
    expect(s.left).toEqual([2, 2, 2, 2]);
    expect(s.need).toBe(4);
    for (let k = 0; k < 4; k++) expect(errOf(mv(s, 13 - 2 * (k % 2), 2))).toBeNull();
    expect(s.left).toEqual([]);
    expect(backgammon.view(s, A).legal).toEqual([]);
    expect(errOf(act(s, A, { type: 'done' }))).toBeNull();
  });

  it('must use both dice when possible (a first step that dead-ends is not offered)', () => {
    // Checkers on 10 and 3, dice 6-2, a's 2 blocked. 10→8 (2) leaves no 6 to play, so it is not legal;
    // 10→4 (6) then 3→1 (2), or 3→1 (2) then 10→4 (6), use both dice.
    const s = custom({ a: [[10, 1], [3, 1]], b: [] });
    s.points[idx(0, 2)] = -2;
    rollAs(s, 6, 2);
    expect(s.need).toBe(2);
    const v = backgammon.view(s, A);
    expect(v.legal).toContainEqual({ from: 10, to: 4, die: 6 });
    expect(v.legal).toContainEqual({ from: 3, to: 1, die: 2 });
    expect(v.legal).not.toContainEqual({ from: 10, to: 8, die: 2 });
    expect(errOf(mv(s, 10, 2))).toBe('That move isn’t allowed');
  });

  it('if only one die can be played, it must be the larger', () => {
    // Checker on 9: 9-5=4 open, 9-3=6 open, but 4-3=1 blocked and 6-5=1 blocked. Larger (5) must be played.
    const s = custom({ a: [[9, 1], [24, 1]], b: [] });
    s.points[idx(0, 1)] = -2;
    s.points[idx(0, 19)] = -2; // block 24 with the 5
    s.points[idx(0, 21)] = -2; // block 24 with the 3
    rollAs(s, 3, 5);
    expect(s.need).toBe(1);
    expect(backgammon.view(s, A).legal).toEqual([{ from: 9, to: 4, die: 5 }]);
    expect(legalSteps(s, 0, [3, 5], 1, 0)).toHaveLength(1);
    expect(maxUsable(s, 0, [3, 5])).toBe(1);
    mv(s, 9, 5);
    expect(backgammon.view(s, A).canDone).toBe(true);
    act(s, A, { type: 'done' });
    expect(s.turn).toBe(1);
  });

  it('only the smaller die playable → it is allowed', () => {
    const s = custom({ a: [[9, 1]], b: [] });
    s.points[idx(0, 4)] = -2; // block the 5
    s.points[idx(0, 1)] = -2; // block 6 → 1 after the 3
    rollAs(s, 3, 5);
    expect(s.need).toBe(1);
    expect(backgammon.view(s, A).legal).toEqual([{ from: 9, to: 6, die: 3 }]);
  });
});

/** Opponent (seat 1) checkers on seat 0's point p. */
const opp1 = (s: BgState, p: number) => Math.max(0, -s.points[idx(0, p)]);

describe('bearing off', () => {
  it('needs every checker home', () => {
    const s = custom({ a: [[7, 1], [3, 1]], b: [[24, 1]] });
    expect(allHome(s, 0)).toBe(false);
    rollAs(s, 3, 4);
    expect(backgammon.view(s, A).legal.some((x) => x.to === OFF)).toBe(false);
    mv(s, 7, 4); // 7 → 3, now all home
    expect(backgammon.view(s, A).legal).toContainEqual({ from: 3, to: OFF, die: 3 });
  });
  it('exact die, and a higher die only from the highest point', () => {
    const s = custom({ a: [[5, 1], [2, 1]], b: [[24, 1]] });
    rollAs(s, 6, 1);
    const v = backgammon.view(s, A);
    expect(v.legal).toContainEqual({ from: 5, to: OFF, die: 6 });
    expect(v.legal).not.toContainEqual({ from: 2, to: OFF, die: 6 });
    expect(v.legal).toContainEqual({ from: 5, to: 4, die: 1 });
  });
  it('bearing off the last checker wins; gammon / backgammon / single', () => {
    // b has borne off nothing and has no checker in a's home board (b's 12 is a's 13): a gammon.
    const s = custom({ a: [[1, 1], [2, 1]], b: [[12, 15]], offA: 13 });
    rollAs(s, 2, 1);
    mv(s, 2, 2);
    expect(backgammon.result(s)).toBeNull();
    mv(s, 1, 1);
    expect(s.phase).toBe('over');
    expect(backgammon.result(s)).toEqual({ winners: [A], summary: 'Gammon! (2 points)' });
    expect(errOf(act(s, B, { type: 'roll' }))).toBe('Game is over');
    // single / backgammon
    const p = initialPos();
    p.off = [15, 1];
    expect(winValue(p, 0)).toBe(1);
    p.off = [15, 0];
    p.points = Array(24).fill(0);
    p.points[idx(1, 20)] = -15; // b's 20 = a's 5 → in winner's home
    expect(winValue(p, 0)).toBe(3);
    p.points[idx(1, 20)] = 0;
    p.points[idx(1, 10)] = -14;
    p.bar = [0, 1];
    expect(winValue(p, 0)).toBe(3);
    p.bar = [0, 0];
    expect(winValue(p, 0)).toBe(2);
  });
  it('single win and backgammon summaries', () => {
    const s = custom({ a: [[1, 1]], b: [[1, 14]], offB: 1, offA: 14 });
    rollAs(s, 1, 2);
    mv(s, 1, 2);
    expect(backgammon.result(s)?.summary).toBe('All checkers borne off (1 point)');
    const t = custom({ a: [[1, 1]], barB: 15, offA: 14 });
    rollAs(t, 1, 2);
    mv(t, 1, 2);
    expect(backgammon.result(t)?.summary).toBe('Backgammon! (3 points)');
  });
});

describe('turn timer', () => {
  it('waiting: opening seats in order, then the mover', () => {
    const s = fresh();
    const w = backgammon.turnTimer!.waiting;
    expect(w(s)?.player).toBe(A);
    act(s, A, { type: 'roll' }, dice(2));
    expect(w(s)?.player).toBe(B);
    act(s, B, { type: 'roll' }, dice(5));
    expect(w(s)?.player).toBe(B);
    s.phase = 'over';
    expect(w(s)).toBeNull();
  });
  it('timeout rolls and plays a full legal move', () => {
    const T = withTurnTimer(backgammon);
    const s = T.setup({ players: [A, B], options: { turnTimer: 30 }, random: lcg(2) }) as BgState;
    const c = turnClockOf(s)!;
    expect(c.player).toBe(A);
    T.tick!(s, c.deadline!, dice(6)); // opening: A rolls 6
    expect(s.opening[0]).toBe(6);
    const c2 = turnClockOf(s)!;
    T.tick!(s, c2.deadline!, dice(1)); // B rolls 1 → A starts with 6-1 and the timer waits on A
    expect(s.turn).toBe(0);
    expect(s.phase).toBe('move');
    const c3 = turnClockOf(s)!;
    expect(c3.player).toBe(A);
    T.tick!(s, c3.deadline!, lcg(5));
    expect(s.turn).toBe(1);
    expect(s.phase).toBe('roll');
    expect(s.last).toMatchObject({ seat: 0, kind: 'timeout', dice: [6, 1] });
    expect(s.last!.moves).toHaveLength(2);
    expect(pips(s, 0)).toBe(167 - 7);
  });
  it('timeout from the roll phase, and mid-move after some steps', () => {
    const s = custom({ a: [[13, 3]], b: [[24, 2]] });
    const r = backgammon.turnTimer!.timeout(s, A, lcg(4));
    expect(isError(r)).toBe(false);
    expect(s.turn).toBe(1);
    expect(pips(s, 0)).toBeLessThan(39);
    rollAs(s, 2, 3);
    mv(s, 24, 2);
    backgammon.turnTimer!.timeout(s, B, lcg(4));
    expect(s.turn).toBe(0);
    expect(s.last?.moves).toHaveLength(2);
  });
  it('random full games always finish with 15 checkers each', () => {
    const rnd = lcg(11);
    for (let g = 0; g < 20; g++) {
      let s = backgammon.setup({ players: [A, B], options: {}, random: rnd });
      for (let n = 0; n < 3000 && !backgammon.result(s); n++) {
        const w = backgammon.turnTimer!.waiting(s)!;
        const r = backgammon.turnTimer!.timeout(s, w.player, rnd);
        if (isError(r)) throw new Error(r.error);
        s = r.state;
        for (const seat of [0, 1]) {
          let tot = s.bar[seat] + s.off[seat];
          for (let p = 1; p <= 24; p++) tot += own(s, seat, p);
          expect(tot).toBe(15);
        }
      }
      const res = backgammon.result(s)!;
      expect(res.winners).toHaveLength(1);
      expect([1, 2, 3]).toContain(s.stake);
    }
  });
});
