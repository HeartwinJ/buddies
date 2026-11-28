import { describe, it, expect } from 'vitest';
import { turnClockOf, withTurnTimer } from './turntimer.ts';
import { CATEGORIES, bestCategory, scoreFor, totals, yacht, type Card, type Category, type YachtState } from './yacht.ts';
import { isError, type ActionReturn } from './types.ts';

const A = 'alice';
const B = 'bob';
const C = 'carol';
/** Deterministic Park–Miller PRNG. */
const lcg = (seed = 7) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
/** A random() that yields the given die faces in order (then repeats the last). */
const faces = (...f: number[]) => {
  let i = 0;
  return () => (f[Math.min(i++, f.length - 1)] - 1) / 6 + 0.01;
};
const fresh = (players = [A, B]) => yacht.setup({ players, options: {}, random: lcg(1) });
const errOf = <S>(r: ActionReturn<S>) => (isError(r) ? r.error : null);
const act = (s: YachtState, who: string, a: unknown, random: () => number = lcg(3)) => yacht.action(s, who, a as never, random);
const roll = (s: YachtState, who: string, ...f: number[]) => act(s, who, { type: 'roll' }, faces(...f));
const score = (s: YachtState, who: string, category: Category) => act(s, who, { type: 'score', category });

describe('scoring', () => {
  it('upper section', () => {
    expect(scoreFor('ones', [1, 1, 2, 3, 1])).toBe(3);
    expect(scoreFor('sixes', [6, 6, 6, 2, 1])).toBe(18);
    expect(scoreFor('fours', [1, 2, 3, 5, 6])).toBe(0);
  });
  it('kinds, full house, straights, yacht, chance', () => {
    expect(scoreFor('threeKind', [3, 3, 3, 1, 6])).toBe(16);
    expect(scoreFor('threeKind', [3, 3, 2, 1, 6])).toBe(0);
    expect(scoreFor('fourKind', [5, 5, 5, 5, 2])).toBe(22);
    expect(scoreFor('fourKind', [5, 5, 5, 2, 2])).toBe(0);
    expect(scoreFor('fourKind', [4, 4, 4, 4, 4])).toBe(20);
    expect(scoreFor('fullHouse', [2, 2, 3, 3, 3])).toBe(25);
    expect(scoreFor('fullHouse', [3, 3, 3, 3, 3])).toBe(0);
    expect(scoreFor('fullHouse', [2, 2, 3, 3, 4])).toBe(0);
    expect(scoreFor('smallStraight', [1, 2, 3, 4, 6])).toBe(30);
    expect(scoreFor('smallStraight', [3, 4, 5, 6, 6])).toBe(30);
    expect(scoreFor('smallStraight', [2, 3, 5, 4, 2])).toBe(30);
    expect(scoreFor('smallStraight', [1, 2, 3, 5, 6])).toBe(0);
    expect(scoreFor('largeStraight', [5, 4, 3, 2, 1])).toBe(40);
    expect(scoreFor('largeStraight', [2, 3, 4, 5, 6])).toBe(40);
    expect(scoreFor('largeStraight', [1, 2, 3, 4, 6])).toBe(0);
    expect(scoreFor('yacht', [6, 6, 6, 6, 6])).toBe(50);
    expect(scoreFor('yacht', [6, 6, 6, 6, 5])).toBe(0);
    expect(scoreFor('chance', [1, 2, 3, 4, 6])).toBe(16);
  });
  it('totals and the upper bonus at 63', () => {
    const card: Card = { ones: 3, twos: 6, threes: 9, fours: 12, fives: 15, sixes: 18, chance: 20 };
    expect(totals(card)).toEqual({ upper: 63, bonus: 35, lower: 20, total: 118 });
    card.sixes = 12;
    expect(totals(card)).toEqual({ upper: 57, bonus: 0, lower: 20, total: 77 });
    expect(totals({}).total).toBe(0);
  });
  it('best category: highest score, cheapest sacrifice on ties', () => {
    expect(bestCategory({}, [6, 6, 6, 6, 6])).toBe('yacht');
    expect(bestCategory({}, [1, 2, 3, 4, 5])).toBe('largeStraight');
    expect(bestCategory({ largeStraight: 40 }, [1, 2, 3, 4, 5])).toBe('smallStraight');
    // 3 of a kind and chance tie at 18 → keep chance open
    expect(bestCategory({}, [5, 5, 5, 2, 1])).toBe('threeKind');
    // Nothing scores → give up ones first, then yacht
    const all = Object.fromEntries(CATEGORIES.filter((k) => !['ones', 'yacht', 'sixes'].includes(k)).map((k) => [k, 0]));
    expect(bestCategory(all, [2, 3, 4, 5, 5])).toBe('ones');
    expect(bestCategory({ ...all, ones: 0 }, [2, 3, 4, 5, 5])).toBe('yacht');
  });
});

describe('setup and turns', () => {
  it('starts empty with seat 0 to roll; 1–6 players', () => {
    const s = fresh();
    expect(s.cards).toEqual([{}, {}]);
    expect(s.dice).toEqual([0, 0, 0, 0, 0]);
    expect(s.rolls).toBe(0);
    expect(s.turn).toBe(0);
    expect(yacht.result(s)).toBeNull();
    expect(yacht.meta.minPlayers).toBe(1);
    expect(yacht.meta.maxPlayers).toBe(6);
    expect(fresh(['a', 'b', 'c', 'd', 'e', 'f', 'g']).seats).toHaveLength(6);
    const v = yacht.view(s, null);
    expect(v.preview).toEqual({});
    expect(v.round).toBe(1);
  });

  it('validates actions', () => {
    const s = fresh();
    expect(errOf(act(s, 'zed', { type: 'roll' }))).toBe('You are not playing');
    expect(errOf(act(s, B, { type: 'roll' }))).toBe('Not your turn');
    expect(errOf(act(s, A, { type: 'nope' }))).toBe('Unknown action');
    expect(errOf(act(s, A, { type: 'hold', index: 0 }))).toBe('Roll the dice first');
    expect(errOf(score(s, A, 'chance'))).toBe('Roll the dice first');
    roll(s, A, 2, 2, 3, 4, 5);
    expect(errOf(act(s, A, { type: 'hold', index: 5 }))).toBe('No such die');
    expect(errOf(act(s, A, { type: 'hold', index: 1.5 }))).toBe('No such die');
    expect(errOf(score(s, A, 'bogus' as Category))).toBe('Unknown category');
  });

  it('roll, hold, roll again; at most three rolls; then score and pass the turn', () => {
    const s = fresh();
    roll(s, A, 2, 2, 3, 4, 6);
    expect(s.dice).toEqual([2, 2, 3, 4, 6]);
    expect(s.rolls).toBe(1);
    act(s, A, { type: 'hold', index: 0 });
    act(s, A, { type: 'hold', index: 1 });
    act(s, A, { type: 'hold', index: 4 });
    act(s, A, { type: 'hold', index: 4 }); // release again
    expect(s.held).toEqual([true, true, false, false, false]);
    roll(s, A, 2, 5, 5);
    expect(s.dice).toEqual([2, 2, 2, 5, 5]);
    const v = yacht.view(s, B);
    expect(v.preview.fullHouse).toBe(25);
    expect(v.preview.twos).toBe(6);
    expect(v.preview.yacht).toBe(0);
    roll(s, A, 1, 1, 1);
    expect(s.rolls).toBe(3);
    expect(s.dice).toEqual([2, 2, 1, 1, 1]);
    expect(errOf(roll(s, A, 6))).toBe('No rolls left — pick a category');
    expect(errOf(act(s, A, { type: 'hold', index: 2 }))).toBe('No rolls left — pick a category');
    expect(errOf(score(s, A, 'fullHouse'))).toBeNull();
    expect(s.cards[0].fullHouse).toBe(25);
    expect(s.last).toMatchObject({ seat: 0, category: 'fullHouse', score: 25, auto: false });
    expect(s.turn).toBe(1);
    expect(s.rolls).toBe(0);
    expect(s.held).toEqual([false, false, false, false, false]);
    // A's box can't be reused next time
    roll(s, B, 6, 6, 6, 6, 6);
    score(s, B, 'yacht');
    roll(s, A, 3, 3, 3, 4, 4);
    expect(errOf(score(s, A, 'fullHouse'))).toBe('That box is already filled');
    expect(yacht.view(s, A).preview.fullHouse).toBeUndefined();
    expect(yacht.view(s, A).round).toBe(2);
  });

  it('the first roll of a turn ignores stale holds', () => {
    const s = fresh([A]);
    roll(s, A, 1, 2, 3, 4, 5);
    act(s, A, { type: 'hold', index: 0 });
    score(s, A, 'largeStraight');
    expect(s.held).toEqual([false, false, false, false, false]);
    expect(s.turn).toBe(0);
  });

  it('a full game: 13 rounds, highest total wins', () => {
    const s = fresh([A, B]);
    for (let r = 0; r < 13; r++) {
      for (const p of [A, B]) {
        roll(s, p, ...(p === A ? [6, 6, 6, 6, 6] : [1, 1, 1, 1, 1]));
        score(s, p, CATEGORIES[r]);
      }
    }
    expect(s.over).toBe(true);
    expect(errOf(roll(s, A, 1))).toBe('Game is over');
    const res = yacht.result(s)!;
    expect(res.winners).toEqual([A]);
    // A: sixes 30 + 3K 30 + 4K 30 + yacht 50 + chance 30 = 170; upper 30 → no bonus
    expect(res.summary).toBe(`Top score: ${totals(s.cards[0]).total} points`);
    expect(totals(s.cards[0]).total).toBe(170);
    expect(yacht.view(s, A).preview).toEqual({});
  });

  it('ties: shared win, and everyone tied is a draw; solo summary', () => {
    const s = fresh([A, B, C]);
    s.cards = [{ chance: 10 }, { chance: 10 }, { chance: 5 }];
    s.over = true;
    expect(yacht.result(s)).toEqual({ winners: [A, B], summary: 'Shared win on 10 points' });
    s.cards[2].chance = 10;
    expect(yacht.result(s)).toEqual({ winners: [], draw: true, summary: 'Everyone tied on 10' });
    const solo = fresh([A]);
    solo.cards = [{ yacht: 50 }];
    solo.over = true;
    expect(yacht.result(solo)).toEqual({ winners: [A], summary: 'Final score: 50' });
  });
});

describe('players leaving', () => {
  it('a leaver is skipped and cannot win', () => {
    const s = fresh([A, B, C]);
    roll(s, A, 1, 2, 3, 4, 5);
    yacht.playerLeft!(s, B);
    expect(s.gone).toEqual([false, true, false]);
    expect(s.turn).toBe(0);
    score(s, A, 'chance');
    expect(s.turn).toBe(2);
    expect(errOf(roll(s, B, 1))).toBe('You are not playing');
    // leaving on your own turn passes it on and clears the dice
    roll(s, C, 6, 6, 6, 6, 6);
    yacht.playerLeft!(s, C);
    expect(s.turn).toBe(0);
    expect(s.rolls).toBe(0);
    // unknown / repeat leavers are ignored
    yacht.playerLeft!(s, 'zed');
    yacht.playerLeft!(s, C);
    s.cards[1] = { chance: 300 };
    s.over = true;
    expect(yacht.result(s)?.winners).toEqual([A]);
  });
  it('everyone leaving ends the game', () => {
    const s = fresh([A, B]);
    yacht.playerLeft!(s, B);
    yacht.playerLeft!(s, A);
    expect(s.over).toBe(true);
    expect(yacht.result(s)).toEqual({ winners: [], draw: true, summary: 'Everyone left' });
  });
});

describe('turn timer', () => {
  it('waits on the player to move; nothing when over', () => {
    const s = fresh();
    expect(yacht.turnTimer!.waiting(s)).toEqual({ player: A, key: '0:0' });
    roll(s, A, 1, 2, 3, 4, 5);
    // rolling doesn't restart the clock
    expect(yacht.turnTimer!.waiting(s)?.key).toBe('0:0');
    s.over = true;
    expect(yacht.turnTimer!.waiting(s)).toBeNull();
  });
  it('timeout rolls if needed and scores the best box', () => {
    const T = withTurnTimer(yacht);
    const s = T.setup({ players: [A, B], options: { turnTimer: 30 }, random: lcg(2) }) as YachtState;
    const c = turnClockOf(s)!;
    expect(c.player).toBe(A);
    T.tick!(s, c.deadline!, faces(4, 4, 4, 4, 4));
    expect(s.cards[0]).toEqual({ yacht: 50 });
    expect(s.last).toMatchObject({ seat: 0, category: 'yacht', auto: true });
    expect(turnClockOf(s)!.player).toBe(B);
    // after rolling: scores the current dice
    roll(s, B, 1, 2, 3, 4, 6);
    yacht.turnTimer!.timeout(s, B, lcg(1));
    expect(s.cards[1]).toEqual({ smallStraight: 30 });
  });
  it('a game played entirely by timeouts finishes', () => {
    let s = fresh([A, B, C]);
    const rnd = lcg(9);
    for (let n = 0; n < 100 && !yacht.result(s); n++) {
      const w = yacht.turnTimer!.waiting(s)!;
      const r = yacht.turnTimer!.timeout(s, w.player, rnd);
      if (isError(r)) throw new Error(r.error);
      s = r.state;
    }
    expect(s.over).toBe(true);
    expect(s.cards.every((c) => Object.keys(c).length === 13)).toBe(true);
    expect(yacht.result(s)!.winners.length).toBeGreaterThan(0);
  });
});
