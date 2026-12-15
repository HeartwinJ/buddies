import { describe, it, expect, afterAll } from 'vitest';
import { startTurnClock, turnClockOf, withTurnTimer } from './turntimer.ts';
import { autoMove, revealMs, bidError, clock, countFor, liarsdice, minQty, type LiarsState } from './liarsdice.ts';
import { isError, type ActionReturn } from './types.ts';

let seed = 11;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
let now = 1_000_000;
const realNow = clock.now;
clock.now = () => now;
afterAll(() => {
  clock.now = realNow;
});

const A = 'alice',
  B = 'bob',
  C = 'carol';
const act = (s: LiarsState, p: string, a: unknown) => liarsdice.action(s, p, a as any, rnd);
const errOf = <S>(r: ActionReturn<S>) => (isError(r) ? r.error : null);

function mk(dice: number[][], opts: Record<string, string> = {}): LiarsState {
  const s = liarsdice.setup({ players: [A, B, C].slice(0, dice.length), options: opts, random: rnd });
  s.dice = dice.map((d) => [...d]);
  s.turn = 0;
  return s;
}

describe('setup', () => {
  const s = liarsdice.setup({ players: [A, B, C], options: {}, random: rnd });
  it('five dice each, rolled 1–6', () => {
    for (const d of s.dice) {
      expect(d).toHaveLength(5);
      for (const v of d) expect(v >= 1 && v <= 6).toBe(true);
    }
  });
  it('defaults: ones wild, no spot on, first player opens', () => {
    expect(s.rules).toEqual({ onesWild: true, spotOn: false });
    expect(s.turn).toBe(0);
    expect(s.round).toBe(1);
    expect(s.phase).toBe('bid');
  });
  it('options are read', () => {
    const t = liarsdice.setup({ players: [A, B], options: { onesWild: 'off', spotOn: 'on' }, random: rnd });
    expect(t.rules).toEqual({ onesWild: false, spotOn: true });
  });
});

describe('bid rules', () => {
  it('counts wild ones except for bids on ones', () => {
    expect(countFor([[1, 2, 3], [1, 3]], 3, true)).toBe(4);
    expect(countFor([[1, 2, 3], [1, 3]], 3, false)).toBe(2);
    expect(countFor([[1, 2, 3], [1, 3]], 1, true)).toBe(2);
  });
  it('without wilds: more dice, or same number higher face', () => {
    expect(bidError(null, { qty: 1, face: 1 }, 10, false)).toBeNull();
    expect(bidError({ qty: 3, face: 4 }, { qty: 3, face: 5 }, 10, false)).toBeNull();
    expect(bidError({ qty: 3, face: 4 }, { qty: 4, face: 2 }, 10, false)).toBeNull();
    expect(bidError({ qty: 3, face: 4 }, { qty: 3, face: 4 }, 10, false)).not.toBeNull();
    expect(bidError({ qty: 3, face: 4 }, { qty: 2, face: 6 }, 10, false)).not.toBeNull();
  });
  it('with wilds: halving rule for ones', () => {
    expect(bidError(null, { qty: 2, face: 1 }, 10, true)).toMatch(/open/);
    expect(bidError({ qty: 5, face: 4 }, { qty: 3, face: 1 }, 10, true)).toBeNull();
    expect(bidError({ qty: 5, face: 4 }, { qty: 2, face: 1 }, 10, true)).toMatch(/at least 3/);
    expect(bidError({ qty: 3, face: 1 }, { qty: 4, face: 1 }, 10, true)).toBeNull();
    expect(bidError({ qty: 3, face: 1 }, { qty: 3, face: 1 }, 10, true)).not.toBeNull();
    expect(bidError({ qty: 3, face: 1 }, { qty: 7, face: 2 }, 10, true)).toBeNull();
    expect(bidError({ qty: 3, face: 1 }, { qty: 6, face: 6 }, 10, true)).toMatch(/at least 7/);
  });
  it('rejects bad shapes and bids beyond the table', () => {
    expect(bidError(null, { qty: 11, face: 3 }, 10, true)).toMatch(/between/);
    expect(bidError(null, { qty: 0, face: 3 }, 10, true)).toMatch(/between/);
    expect(bidError(null, { qty: 2, face: 7 }, 10, true)).toMatch(/face/);
    expect(bidError(null, { qty: 1.5, face: 3 }, 10, true)).toMatch(/face/);
  });
  it('minQty finds the smallest legal number', () => {
    expect(minQty({ qty: 4, face: 5 }, 6, 10, true)).toBe(4);
    expect(minQty({ qty: 4, face: 5 }, 2, 10, true)).toBe(5);
    expect(minQty({ qty: 4, face: 5 }, 1, 10, true)).toBe(2);
    expect(minQty({ qty: 10, face: 6 }, 3, 10, true)).toBeNull();
  });
});

describe('actions', () => {
  it('validates player, turn, phase and type', () => {
    const s = mk([[2, 2], [3, 3]]);
    expect(errOf(act(s, 'zed', { type: 'liar' }))).toMatch(/not playing/);
    expect(errOf(act(s, B, { type: 'bid', qty: 1, face: 2 }))).toMatch(/Not your turn/);
    expect(errOf(act(s, A, { type: 'liar' }))).toMatch(/Nobody/);
    expect(errOf(act(s, A, { type: 'spot' }))).toMatch(/Nobody/);
    expect(errOf(act(s, A, { type: 'nope' }))).toMatch(/Unknown/);
    expect(errOf(act(s, A, null))).toMatch(/Unknown/);
    expect(errOf(act(s, A, { type: 'ready' }))).toMatch(/Not between/);
    expect(errOf(act(s, A, { type: 'bid', qty: 5, face: 2 }))).toMatch(/between/);
  });

  it('bids pass to the next player with dice and are logged', () => {
    const s = mk([[2], [], [4]]);
    expect(isError(act(s, A, { type: 'bid', qty: 1, face: 2 }))).toBe(false);
    expect(s.turn).toBe(2);
    expect(s.bids).toEqual([{ qty: 1, face: 2, by: 0 }]);
    expect(errOf(act(s, C, { type: 'bid', qty: 1, face: 2 }))).not.toBeNull();
    expect(errOf(act(s, C, { type: 'liar' }))).toBeNull();
  });

  it('Liar! on a true bid: the caller loses a die and opens next', () => {
    const s = mk([[2, 2, 5], [1, 6, 6]]);
    act(s, A, { type: 'bid', qty: 3, face: 2 }); // 2,2 + wild 1 = 3
    act(s, B, { type: 'liar' });
    expect(s.phase).toBe('reveal');
    expect(s.reveal).toMatchObject({ kind: 'liar', caller: 1, bidder: 0, actual: 3, loser: 1, eliminated: false });
    expect(s.dice[1]).toHaveLength(2);
    expect(s.turn).toBe(1);
    expect(s.deadline).toBe(now + revealMs(s.reveal!));
    expect(revealMs(s.reveal!)).toBe(1400 + 2 * 750 + 1700 + 1100 + 4000);
    expect(s.reveal!.round).toBe(1);
    expect(errOf(act(s, A, { type: 'bid', qty: 1, face: 2 }))).toMatch(/Not bidding/);
    expect(errOf(act(s, A, { type: 'liar' }))).toMatch(/Not bidding/);
  });

  it('Liar! on a false bid: the bidder loses a die', () => {
    const s = mk([[2, 2, 5], [3, 6, 6]], { onesWild: 'off' });
    act(s, A, { type: 'bid', qty: 3, face: 2 });
    act(s, B, { type: 'liar' });
    expect(s.reveal).toMatchObject({ actual: 2, loser: 0 });
    expect(s.dice[0]).toHaveLength(2);
    expect(s.turn).toBe(0);
  });

  it('everyone ready starts the next round early; dice are re-rolled', () => {
    const s = mk([[2, 2, 5], [3, 6, 6], [4]]);
    act(s, A, { type: 'bid', qty: 3, face: 2 });
    act(s, B, { type: 'liar' });
    act(s, A, { type: 'ready' });
    act(s, B, { type: 'ready' });
    expect(s.phase).toBe('reveal');
    act(s, C, { type: 'ready' });
    expect(s.phase).toBe('bid');
    expect(s.round).toBe(2);
    expect(s.bids).toEqual([]);
    expect(s.dice.map((d) => d.length)).toEqual([2, 3, 1]);
    // The last round's reveal stays visible.
    expect(s.reveal?.loser).toBe(0);
  });

  it('the reveal timer starts the next round', () => {
    const s = mk([[2, 2], [3, 6]]);
    act(s, A, { type: 'bid', qty: 1, face: 3 });
    act(s, B, { type: 'liar' });
    expect(liarsdice.nextTick!(s)).toBe(s.deadline);
    expect(isError(liarsdice.tick!(s, now, rnd))).toBe(true);
    expect(isError(liarsdice.tick!(s, s.deadline!, rnd))).toBe(false);
    expect(s.phase).toBe('bid');
    expect(liarsdice.nextTick!(s)).toBeNull();
    expect(isError(liarsdice.tick!(s, now + 60_000, rnd))).toBe(true);
  });

  it('an eliminated loser is skipped as the next opener', () => {
    const s = mk([[4], [3, 3], [5, 5]], { onesWild: 'off' });
    act(s, A, { type: 'bid', qty: 2, face: 4 });
    act(s, B, { type: 'liar' });
    expect(s.reveal).toMatchObject({ loser: 0, eliminated: true });
    expect(s.out).toEqual([0]);
    liarsdice.tick!(s, s.deadline!, rnd);
    expect(s.turn).toBe(1);
  });

  it('last player with dice wins', () => {
    const s = mk([[4], [3]], { onesWild: 'off' });
    act(s, A, { type: 'bid', qty: 1, face: 3 });
    act(s, B, { type: 'liar' });
    expect(s.phase).toBe('over');
    expect(liarsdice.result(s)).toEqual({ winners: [A], summary: 'Last one standing with 1 die' });
    expect(errOf(act(s, A, { type: 'ready' }))).toMatch(/over/);
    expect(liarsdice.nextTick!(s)).toBeNull();
  });

  it('result is null while playing', () => {
    expect(liarsdice.result(mk([[1], [2]]))).toBeNull();
  });
});

describe('spot on', () => {
  it('is rejected unless enabled', () => {
    const s = mk([[2], [2]]);
    act(s, A, { type: 'bid', qty: 1, face: 2 });
    expect(errOf(act(s, B, { type: 'spot' }))).toMatch(/off/);
  });
  it('exactly right wins back a die', () => {
    const s = mk([[2, 2, 2, 2, 2], [2, 6, 6, 6]], { spotOn: 'on', onesWild: 'off' });
    act(s, A, { type: 'bid', qty: 6, face: 2 });
    act(s, B, { type: 'spot' });
    expect(s.reveal).toMatchObject({ kind: 'spot', actual: 6, loser: null, gainer: 1 });
    expect(s.dice[1]).toHaveLength(5);
    expect(s.turn).toBe(1);
  });
  it('right with a full cup gains nothing', () => {
    const s = mk([[2, 2], [2, 6, 6, 6, 6]], { spotOn: 'on', onesWild: 'off' });
    act(s, A, { type: 'bid', qty: 3, face: 2 });
    act(s, B, { type: 'spot' });
    expect(s.reveal).toMatchObject({ loser: null, gainer: null });
    expect(s.dice[1]).toHaveLength(5);
  });
  it('wrong loses the caller a die', () => {
    const s = mk([[2, 2], [2, 6]], { spotOn: 'on' });
    act(s, A, { type: 'bid', qty: 2, face: 2 });
    act(s, B, { type: 'spot' });
    expect(s.reveal).toMatchObject({ actual: 3, loser: 1 });
    expect(s.dice[1]).toHaveLength(1);
  });
});

describe('view hides dice', () => {
  const s = mk([[6, 2, 4], [5, 5], [3]]);
  it('shows only your own dice, sorted', () => {
    const v = liarsdice.view(s, B);
    expect(v.mine).toEqual([5, 5]);
    expect(v.diceCounts).toEqual([3, 2, 1]);
    expect(v.total).toBe(6);
    expect(JSON.stringify(v)).not.toContain('"dice"');
    expect(liarsdice.view(s, A).mine).toEqual([2, 4, 6]);
  });
  it('spectators see no dice', () => {
    const v = liarsdice.view(s, null);
    expect(v.mine).toBeNull();
    expect(liarsdice.view(s, 'zed').mine).toBeNull();
  });
  it('the reveal only carries the finished round', () => {
    act(s, A, { type: 'bid', qty: 1, face: 6 });
    act(s, B, { type: 'liar' });
    expect(liarsdice.view(s, C).reveal?.dice).toEqual([[6, 2, 4], [5, 5], [3]]);
    liarsdice.tick!(s, s.deadline!, rnd);
    const v = liarsdice.view(s, C);
    // New dice for this round aren't in the old reveal.
    expect(v.reveal?.dice).toEqual([[6, 2, 4], [5, 5], [3]]);
  });
});

describe('turn timer', () => {
  it('waits on the bidder, not during the reveal', () => {
    const s = mk([[2], [3]]);
    expect(liarsdice.turnTimer!.waiting(s)).toEqual({ player: A, key: '1:0' });
    act(s, A, { type: 'bid', qty: 1, face: 3 });
    expect(liarsdice.turnTimer!.waiting(s)).toEqual({ player: B, key: '1:1' });
    act(s, B, { type: 'liar' });
    expect(liarsdice.turnTimer!.waiting(s)).toBeNull();
  });
  it('opening: bids one of the face it holds most (never ones when wild)', () => {
    const s = mk([[1, 1, 4, 4, 4], [3]]);
    expect(autoMove(s, 0)).toEqual({ type: 'bid', qty: 1, face: 4 });
  });
  it('makes the minimum raise when plausible', () => {
    const s = mk([[5, 5, 5], [3, 3, 2]]);
    act(s, A, { type: 'bid', qty: 2, face: 4 });
    // The smallest raise is halving to a single 1.
    expect(autoMove(s, 1)).toEqual({ type: 'bid', qty: 1, face: 1 });
    const t = mk([[5, 5, 5], [5, 3, 2]], { onesWild: 'off' });
    act(t, A, { type: 'bid', qty: 2, face: 4 });
    expect(autoMove(t, 1)).toMatchObject({ type: 'bid', qty: 2 });
  });
  it('calls Liar when every raise looks unlikely', () => {
    const s = mk([[5, 5, 5], [3, 3, 2]], { onesWild: 'off' });
    act(s, A, { type: 'bid', qty: 5, face: 6 });
    expect(autoMove(s, 1)).toEqual({ type: 'liar' });
    const s2 = mk([[6], [6]], { onesWild: 'off' });
    act(s2, A, { type: 'bid', qty: 2, face: 6 });
    expect(autoMove(s2, 1)).toEqual({ type: 'liar' });
  });
  it('timeout through the wrapper plays a move', () => {
    const wrapped = withTurnTimer(liarsdice);
    const s = mk([[2, 2], [3, 3]]);
    startTurnClock(liarsdice, s, 30_000, now);
    const c = turnClockOf(s)!;
    expect(c.player).toBe(A);
    const r = wrapped.tick!(s, c.deadline!, rnd);
    expect(isError(r)).toBe(false);
    expect(s.bids).toHaveLength(1);
    expect(turnClockOf(s)!.player).toBe(B);
    // Direct timeout too.
    expect(isError(liarsdice.turnTimer!.timeout(s, B, rnd))).toBe(false);
  });
});

describe('full game', () => {
  it('auto moves play a whole game to a single winner', () => {
    const s = liarsdice.setup({ players: [A, B, C], options: { spotOn: 'on' }, random: rnd });
    for (let i = 0; i < 2000 && s.phase !== 'over'; i++) {
      if (s.phase === 'reveal') liarsdice.tick!(s, s.deadline!, rnd);
      else {
        const r = liarsdice.turnTimer!.timeout(s, s.players[s.turn], rnd);
        expect(isError(r)).toBe(false);
      }
    }
    expect(s.phase).toBe('over');
    const res = liarsdice.result(s)!;
    expect(res.winners).toHaveLength(1);
    expect(s.out).toHaveLength(2);
  });
});

describe('nextAlive guard', () => {
  it('keeps the turn with the bidder when nobody else has dice left', () => {
    const s = mk([[2, 3], [], []]);
    const r = act(s, A, { type: 'bid', qty: 1, face: 2 });
    expect(errOf(r)).toBeNull();
    expect(s.turn).toBe(0);
  });

  it('a new round with no dice anywhere leaves the opener in place (degenerate state)', () => {
    const s = mk([[], [], []]);
    s.phase = 'reveal';
    s.turn = 1;
    s.deadline = now;
    expect(isError(liarsdice.tick!(s, now, rnd))).toBe(false);
    expect(s.turn).toBe(1);
    expect(s.phase).toBe('bid');
  });
});
