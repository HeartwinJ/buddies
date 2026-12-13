import { describe, it, expect } from 'vitest';
import { startTurnClock, turnClockOf, withTurnTimer } from './turntimer.ts';
import { buildPots, clock, FOLD_END_MS, FOLD_SHOW_MS, HAND_END_MS, optionsFor, poker, RIVER_MS, RUNOUT_MS, showMs, showOrder, SHOW_BASE_MS, SHOW_HAND_MS, SHOW_POT_MS, type PokerState } from './poker.ts';
import { isError } from './types.ts';

let seed = 17;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
let now = 1_000_000;
clock.now = () => now;
const P = ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'];
const mk = (count: number, options: Record<string, number> = {}) => poker.setup({ players: P.slice(0, count), options, random: rnd });
const act = (s: PokerState, seat: number, a: unknown) => poker.action(s, s.seats[seat].id, a as any, rnd);
const errOf = (r: ReturnType<typeof act>) => (isError(r) ? r.error : null);
const must = (s: PokerState, seat: number, a: unknown, m: string) => {
  expect(errOf(act(s, seat, a)), m).toBeNull();
};
const chipsTotal = (s: PokerState) => s.seats.reduce((a, p) => a + p.chips + (s.street === 'handEnd' || s.street === 'over' ? 0 : p.total), 0);

/** Fixes hole cards and the board for the current hand (deck pops: burn, flop×3, burn, turn, burn, river). */
function rig(s: PokerState, holes: string[][], board: string[]) {
  holes.forEach((h, i) => (s.seats[i].hole = h));
  const [f1, f2, f3, t, r] = board;
  s.deck = ['2c', r, '2d', t, '2h', f3, f2, f1, '2s'];
}
/** Plays an all-in runout through to the showdown (a street per tick). */
function runOut(s: PokerState) {
  for (let g = 0; g < 6 && s.runout; g++) {
    now = s.deadline! + 1;
    poker.tick!(s, now, rnd);
  }
}
/** Ends the current hand at once with everyone folding to the big blind, then deals the next. */
function foldRound(s: PokerState) {
  for (let g = 0; g < 10 && !['handEnd', 'over'].includes(s.street); g++) act(s, s.turn, { type: 'fold' });
  now = s.deadline! + 1;
  poker.tick!(s, now, rnd);
}
function bust(s: PokerState, seats: number[]) {
  // Simulate busting between hands: the hand is over, these seats lost everything.
  for (const i of seats) {
    const p = s.seats[i];
    const k = s.seats.findIndex((q, j) => !q.out && !seats.includes(j));
    s.seats[k].chips += p.chips;
    p.chips = 0;
    p.out = true;
    p.place = s.seats.filter((q) => !q.out).length + 1;
  }
}

describe('setup, blinds, order (3 players)', () => {
  it('plays a full hand with correct order, raises and an uncontested win', () => {
    const s = mk(3);
    expect([s.button, s.sbSeat, s.bbSeat], 'button on the last seat; seats 0/1 post blinds').toEqual([2, 0, 1]);
    expect(s.seats.map((p) => p.bet), 'blinds posted').toEqual([10, 20, 0]);
    expect(s.seats.every((p) => p.hole.length === 2), 'two hole cards each').toBe(true);
    expect(s.deck).toHaveLength(46);
    expect(s.turn, 'first to act pre-flop is left of the big blind').toBe(2);
    expect(errOf(act(s, 0, { type: 'call' })), 'out of turn rejected').toBe('Not your turn');
    expect(errOf(act(s, 2, { type: 'check' })), 'cannot check facing a bet').toBe('You need to call 20 or fold');
    expect(errOf(act(s, 2, { type: 'raise', to: 30 })), 'raise below the minimum rejected').toBe('The minimum is 40');
    expect(errOf(act(s, 2, { type: 'raise', to: 5000 })), 'raise above the stack rejected').toBe('You don’t have that many chips');
    expect(errOf(act(s, 2, { type: 'raise', to: 40.5 })), 'non-integer raise rejected').toBe('Pick an amount');
    must(s, 2, { type: 'call' }, 'button calls');
    must(s, 0, { type: 'call' }, 'small blind completes');
    expect(s.turn, 'big blind gets the option').toBe(1);
    expect(s.street).toBe('preflop');
    must(s, 1, { type: 'check' }, 'big blind checks');
    expect(s.street, 'flop dealt; first live seat left of the button acts').toBe('flop');
    expect(s.board).toHaveLength(3);
    expect(s.turn).toBe(0);
    expect(s.seats.every((p) => p.bet === 0), 'bets collected').toBe(true);
    expect(s.currentBet).toBe(0);
    must(s, 0, { type: 'check' }, 'check');
    must(s, 1, { type: 'raise', to: 20 }, 'bet the minimum (big blind)');
    expect(errOf(act(s, 2, { type: 'raise', to: 30 })), 'min raise is the last raise size').toBe('The minimum is 40');
    must(s, 2, { type: 'raise', to: 60 }, 'raise to 60');
    expect(s.minRaise, 'min raise increment updated').toBe(40);
    must(s, 0, { type: 'fold' }, 'fold');
    must(s, 1, { type: 'call' }, 'call');
    expect(s.street, 'turn dealt; folded seat skipped').toBe('turn');
    expect(s.board).toHaveLength(4);
    expect(s.turn).toBe(1);
    expect(chipsTotal(s), 'chips conserved mid-hand').toBe(3000);
    const pot = s.seats.reduce((a, p) => a + p.total, 0);
    must(s, 1, { type: 'raise', to: 100 }, 'bet');
    must(s, 2, { type: 'fold' }, 'fold → uncontested');
    expect(s.street, 'last player wins the pot without a showdown').toBe('handEnd');
    expect(s.result?.uncontested).toBe(true);
    expect(s.result!.won[1]).toBe(pot + 100);
    expect(s.result!.shown, 'no cards shown when everyone folds').toHaveLength(0);
    const v = poker.view(s, 'p0');
    expect(v.seats[1].hole, 'folded-out hands stay hidden').toBeNull();
    expect(v.seats[2].hole).toBeNull();
    expect(chipsTotal(s), 'chips conserved after the hand').toBe(3000);
    expect(s.deadline).toBe(now + FOLD_SHOW_MS + FOLD_END_MS);
    now = s.deadline! + 1;
    poker.tick!(s, now, rnd);
    expect([s.hand, s.button, s.sbSeat, s.bbSeat], 'button and blinds move').toEqual([2, 0, 1, 2]);
  });
});

describe('heads-up', () => {
  it('button posts the small blind and acts first pre-flop only', () => {
    const s = mk(2);
    expect([s.button, s.sbSeat, s.bbSeat], 'heads-up: button posts the small blind').toEqual([1, 1, 0]);
    expect(s.turn, 'heads-up: button acts first pre-flop').toBe(1);
    must(s, 1, { type: 'call' }, 'call');
    expect(s.turn, 'big blind option').toBe(0);
    must(s, 0, { type: 'check' }, 'check');
    expect(s.street, 'heads-up: big blind acts first after the flop').toBe('flop');
    expect(s.turn).toBe(0);
  });
});

describe('hidden information', () => {
  const s = mk(4);
  const v = poker.view(s, 'p0');
  const json = JSON.stringify(v);
  it('own hole cards visible', () => expect(v.seats[0].hole).toEqual(s.seats[0].hole));
  it('other hole cards hidden', () => expect(v.seats.slice(1).map((x) => x.hole)).toEqual([null, null, null]));
  it('no other hole card anywhere in the view', () =>
    expect(s.seats.slice(1).some((p) => p.hole.some((c) => json.includes(`"${c}"`)))).toBe(false));
  it('deck never in the view', () => expect(s.deck.some((c) => json.includes(`"${c}"`))).toBe(false));
  it('spectator sees no hole cards', () => {
    const spec = poker.view(s, null);
    expect(spec.seats.every((x) => x.hole === null)).toBe(true);
    expect(spec.options).toBeNull();
    const sj = JSON.stringify(spec);
    expect(s.seats.some((p) => p.hole.some((c) => sj.includes(`"${c}"`)))).toBe(false);
  });
  it('options only for the player to act', () => {
    expect(poker.view(s, s.seats[s.turn].id).options).not.toBeNull();
    for (let i = 0; i < 4; i++) if (i !== s.turn) expect(poker.view(s, P[i]).options).toBeNull();
  });
  it('inHand and pot are reported for everyone', () => {
    expect(v.seats.every((x) => x.inHand)).toBe(true);
    expect(v.pot).toBe(30);
    expect(v.blindsUpIn).toBe(10);
  });
});

describe('showdown, split pot with odd chip', () => {
  it('splits two broadway straights and mucks the loser', () => {
    const s = mk(3);
    rig(s, [['Ah', 'Kd'], ['As', 'Kc'], ['2c', '3c']], ['Qs', 'Jd', 'Th', '4c', '7d']);
    expect(errOf(act(s, 2, { type: 'raise', to: 39 })), 'pre-flop min raise is to 40').toBe('The minimum is 40');
    must(s, 2, { type: 'raise', to: 41 }, 'raise to 41');
    must(s, 0, { type: 'call' }, 'call');
    must(s, 1, { type: 'call' }, 'call');
    for (let k = 0; k < 3; k++) for (let t = 0; t < 3 && s.street !== 'handEnd'; t++) act(s, s.turn, { type: 'check' });
    expect(s.street, 'showdown after the river').toBe('handEnd');
    expect(s.board).toHaveLength(5);
    const r = s.result!;
    expect(r.showMs, 'two hands shown, one pot').toBe(SHOW_BASE_MS + 2 * SHOW_HAND_MS + SHOW_POT_MS);
    expect(s.deadline, 'the showdown sequence is added to the pause').toBe(now + r.showMs + HAND_END_MS);
    expect(r.pots.map((p) => p.amount), 'one pot of 123').toEqual([123]);
    expect(r.pots[0].winners, 'two broadway straights split').toEqual([0, 1]);
    expect([r.won[0], r.won[1]], 'odd chip to the first winner left of the button').toEqual([62, 61]);
    expect(r.shown.map((x) => x.seat), 'no river bet: first left of the button shows first; the tie shows').toEqual([0, 1]);
    expect(r.shown[0].name).toBe('Straight, ace high');
    expect(r.mucked, 'the losing hand is mucked').toEqual([2]);
    const v = poker.view(s, 'p2');
    expect(v.seats[0].hole, 'showdown reveals hole cards to everyone').toEqual(['Ah', 'Kd']);
    expect(v.seats[2].hole, 'you still see your own mucked cards').toEqual(['2c', '3c']);
    for (const viewer of ['p0', 'p1', null]) {
      const vv = poker.view(s, viewer);
      const json = JSON.stringify(vv);
      expect(json.includes('"2c"') || json.includes('"3c"'), `mucked cards hidden from ${viewer ?? 'spectators'}`).toBe(false);
      expect(vv.seats[2].hole).toBeNull();
    }
    expect(chipsTotal(s), 'chips conserved').toBe(3000);
  });
});

describe('showdown order: the river’s last aggressor shows first; later losers muck', () => {
  it('aggressor shows, losers muck in turn order', () => {
    const s = mk(4);
    rig(s, [['7h', '2d'], ['Ah', 'Ad'], ['Kh', 'Kd'], ['8c', '3d']], ['As', '9c', '5d', 'Js', '4h']);
    for (const seat of [2, 3, 0]) must(s, seat, { type: 'call' }, `seat ${seat} calls`);
    must(s, 1, { type: 'check' }, 'BB checks');
    for (let k = 0; k < 8 && s.street !== 'river'; k++) act(s, s.turn, { type: 'check' });
    expect(s.street, 'river, seat 0 to act').toBe('river');
    expect(s.turn).toBe(0);
    must(s, 0, { type: 'check' }, 'check');
    must(s, 1, { type: 'check' }, 'check');
    must(s, 2, { type: 'raise', to: 40 }, 'seat 2 bets the river');
    must(s, 3, { type: 'call' }, 'call');
    must(s, 0, { type: 'call' }, 'call');
    must(s, 1, { type: 'call' }, 'call');
    const r = s.result!;
    expect(r.shown.map((x) => x.seat), 'aggressor shows first, then only the winner').toEqual([2, 1]);
    expect(r.mucked, 'hands that cannot win are mucked in turn order').toEqual([3, 0]);
    expect(r.pots[0].winners, 'winner unaffected by mucking').toEqual([1]);
    for (const viewer of ['p1', 'p2', null]) {
      const v = poker.view(s, viewer);
      const json = JSON.stringify(v);
      expect(v.seats[0].hole, `mucked cards never in ${viewer ?? 'spectator'}'s view`).toBeNull();
      expect(v.seats[3].hole).toBeNull();
      expect(['7h', '2d', '8c', '3d'].filter((c) => json.includes(`"${c}"`))).toEqual([]);
    }
    expect(poker.view(s, 'p3').seats[3].hole, 'a mucker sees only their own cards').toEqual(['8c', '3d']);
    expect(poker.view(s, 'p3').seats[0].hole).toBeNull();
    expect(JSON.stringify(s.log).includes('"7h"'), 'mucked cards not in the log').toBe(false);
  });
});

describe('showOrder', () => {
  const st = { aggressor: -1, button: 0, seats: [{}, {}, {}, {}] as never[] };
  const scores = [0, 50, 10, 30];
  it('side-pot contenders show when they can still win that pot', () => {
    const r = showOrder(st, [1, 2, 3], [{ eligible: [1, 2, 3] }, { eligible: [2, 3] }], (i) => scores[i]);
    expect(r).toEqual({ shown: [1, 2, 3], mucked: [] });
  });
  it('beaten in every pot → muck', () => {
    const r2 = showOrder(st, [1, 2, 3], [{ eligible: [1, 2, 3] }, { eligible: [1, 3] }], (i) => scores[i]);
    expect(r2).toEqual({ shown: [1], mucked: [2, 3] });
  });
  it('aggressor first, then round the table', () => {
    const r3 = showOrder({ ...st, aggressor: 3 }, [1, 2, 3], [{ eligible: [1, 2, 3] }], (i) => scores[i]);
    expect(r3).toEqual({ shown: [3, 1], mucked: [2] });
  });
  it('an uncontested excess pot does not force a show', () => {
    const r4 = showOrder(st, [1, 2], [{ eligible: [1, 2] }, { eligible: [2] }], (i) => scores[i]);
    expect(r4.mucked).toEqual([2]);
  });
});

describe('dead button', () => {
  it('SB then BB bust: dead button and dead small blind', () => {
    const s = mk(5); // button 4, SB 0, BB 1
    foldRound(s); // hand 2: button 0, SB 1, BB 2
    expect([s.button, s.sbSeat, s.bbSeat], 'normal rotation').toEqual([0, 1, 2]);
    for (let g = 0; g < 10 && s.street !== 'handEnd'; g++) act(s, s.turn, { type: 'fold' });
    bust(s, [1]);
    now = s.deadline! + 1;
    poker.tick!(s, now, rnd);
    expect([s.bbSeat, s.sbSeat, s.button], 'SB busts → dead button on the empty seat').toEqual([3, 2, 1]);
    expect(s.turn, 'pre-flop action starts left of the big blind').toBe(4);
    for (let g = 0; g < 10 && s.street !== 'handEnd'; g++) act(s, s.turn, { type: 'fold' });
    bust(s, [3]);
    now = s.deadline! + 1;
    poker.tick!(s, now, rnd);
    expect([s.bbSeat, s.sbSeat, s.button], 'BB busts → dead small blind, button moves to last SB').toEqual([4, -1, 2]);
    expect(s.seats.reduce((a, p) => a + p.total, 0), 'only the big blind is posted').toBe(20);
    expect(s.log.slice(-2).some((e) => e.kind === 'blind' && !e.big)).toBe(false);
    expect(s.turn, 'action starts left of the big blind').toBe(0);
    const v = poker.view(s, 'p0');
    expect([v.sbSeat, v.button], 'view: no small blind marker').toEqual([-1, 2]);
    for (let g = 0; g < 10 && s.street !== 'handEnd'; g++) act(s, s.turn, { type: 'fold' });
    now = s.deadline! + 1;
    poker.tick!(s, now, rnd);
    expect([s.bbSeat, s.sbSeat, s.button], 'next hand: BB to 0, SB 4, dead button on seat 3').toEqual([0, 4, 3]);
    foldRound(s);
    expect([s.bbSeat, s.sbSeat, s.button], 'back to normal once past the empty seats').toEqual([2, 0, 4]);
  });
  it('both blinds bust in the same hand (multi-bust)', () => {
    const s = mk(6);
    for (let g = 0; g < 10 && s.street !== 'handEnd'; g++) act(s, s.turn, { type: 'fold' });
    bust(s, [0, 1]);
    now = s.deadline! + 1;
    poker.tick!(s, now, rnd);
    expect([s.bbSeat, s.sbSeat, s.button], 'both blinds bust → BB to next player, dead SB, dead button').toEqual([2, -1, 0]);
    const bbs = [s.bbSeat];
    for (let h = 0; h < 7; h++) {
      foldRound(s);
      bbs.push(s.bbSeat);
    }
    expect(bbs, 'big blind visits every live player in order').toEqual([2, 3, 4, 5, 2, 3, 4, 5]);
  });
  it('busting down to heads-up: no one posts the big blind twice in a row', () => {
    const s = mk(4);
    for (let g = 0; g < 10 && s.street !== 'handEnd'; g++) act(s, s.turn, { type: 'fold' });
    bust(s, [0, 3]);
    now = s.deadline! + 1;
    poker.tick!(s, now, rnd);
    expect([s.bbSeat, s.sbSeat, s.button], 'heads-up after a double bust: last BB becomes button/SB, BB moves on').toEqual([2, 1, 1]);
    foldRound(s);
    expect([s.bbSeat, s.sbSeat, s.button], 'heads-up alternates').toEqual([1, 2, 2]);
  });
  it('dead-button random games: blinds always valid', () => {
    for (let g = 0; g < 80; g++) {
      const count = 3 + (g % 6);
      const s = mk(count, { chips: 500, blindsUp: 10 });
      let lastBb = -1;
      let bad = '';
      for (let steps = 0; steps < 20000 && s.street !== 'over' && !bad; steps++) {
        if (s.runout) {
          runOut(s);
          continue;
        }
        if (s.street === 'handEnd') {
          now = s.deadline! + 1;
          poker.tick!(s, now, rnd);
          if ((s.street as string) === 'over') break;
          const liveN = s.seats.filter((p) => !p.out).length;
          if (s.seats[s.bbSeat].out || (s.sbSeat >= 0 && s.seats[s.sbSeat].out)) bad = 'blind posted by an out seat';
          if (liveN >= 3 && s.bbSeat === lastBb) bad = 'big blind twice in a row';
          lastBb = s.bbSeat;
          continue;
        }
        if (lastBb < 0) lastBb = s.bbSeat;
        const o = poker.view(s, s.seats[s.turn].id).options!;
        const x = rnd();
        act(s, s.turn, x < 0.3 ? { type: 'allin' } : x < 0.5 && !o.canCheck ? { type: 'fold' } : { type: o.canCheck ? 'check' : 'call' });
      }
      expect(bad, `dead-button random game ${g}`).toBe('');
    }
  });
});

describe('side pots', () => {
  it('main pot and one side pot', () => {
    expect(buildPots([{ total: 100, folded: false }, { total: 300, folded: false }, { total: 300, folded: false }])).toEqual([
      { amount: 300, eligible: [0, 1, 2] },
      { amount: 400, eligible: [1, 2] },
    ]);
  });
  it('folded chips go in the main pot; an uncalled excess is its own pot for its owner', () => {
    expect(buildPots([{ total: 50, folded: true }, { total: 100, folded: false }, { total: 200, folded: false }])).toEqual([
      { amount: 250, eligible: [1, 2] },
      { amount: 100, eligible: [2] },
    ]);
  });
  it('chips of a folded bigger bettor stay in the pot', () => {
    expect(buildPots([{ total: 300, folded: true }, { total: 100, folded: false }, { total: 100, folded: false }])).toEqual([
      { amount: 500, eligible: [1, 2] },
    ]);
  });
  it('no contributions → no pots; equal-eligibility levels merge; only-folded chips with no pot below get an empty pot', () => {
    expect(buildPots([{ total: 0, folded: false }])).toEqual([]);
    expect(buildPots([{ total: 50, folded: true }, { total: 100, folded: false }])).toEqual([{ amount: 150, eligible: [1] }]);
    expect(buildPots([{ total: 50, folded: true }, { total: 0, folded: false }])).toEqual([{ amount: 50, eligible: [] }]);
  });
  it('short stack all-in wins the main pot; next best wins the side pot', () => {
    const s = mk(3);
    s.seats[0].chips = 90;
    rig(s, [['Ah', 'Ad'], ['Kh', 'Kd'], ['Qh', 'Qd']], ['2s', '7c', '9d', '4h', '3s']);
    must(s, 2, { type: 'raise', to: 300 }, 'p2 raises to 300');
    must(s, 0, { type: 'allin' }, 'p0 all-in for 100 (call)');
    expect(s.seats[0].allIn, 'short all-in recorded').toBe(true);
    expect(s.seats[0].total).toBe(100);
    must(s, 1, { type: 'call' }, 'p1 calls 300');
    expect(s.street, 'flop').toBe('flop');
    for (let k = 0; k < 3; k++) {
      must(s, 1, { type: 'check' }, 'check');
      must(s, 2, { type: 'check' }, 'check');
    }
    const r = s.result!;
    expect(r.pots, 'main + side pot').toHaveLength(2);
    expect(r.pots[0], 'aces win the main pot').toMatchObject({ amount: 300, winners: [0] });
    expect(r.pots[1], 'kings win the side pot').toMatchObject({ amount: 400, winners: [1] });
    expect(s.seats.map((p) => p.chips), 'stacks after the hand').toEqual([300, 1100, 700]);
  });
});

describe('all-in raising rules', () => {
  it('short all-in does not reopen raising', () => {
    const s = mk(3);
    s.seats[2].chips = 50;
    must(s, 2, { type: 'call' }, 'button calls 20');
    must(s, 0, { type: 'raise', to: 40 }, 'SB raises to 40');
    must(s, 1, { type: 'call' }, 'BB calls');
    must(s, 2, { type: 'allin' }, 'button all-in for 50');
    expect(s.currentBet, 'current bet 50').toBe(50);
    const o0 = poker.view(s, 'p0').options;
    expect(o0, 'SB may only call or fold').toMatchObject({ canRaise: false, toCall: 10 });
    expect(errOf(act(s, 0, { type: 'raise', to: 100 })), 'SB re-raise rejected').toBe('You can only call or fold');
    must(s, 0, { type: 'call' }, 'SB calls');
    must(s, 1, { type: 'call' }, 'BB calls');
    expect(s.street, 'round closes').toBe('flop');
  });
  it('a full-size all-in raise does reopen', () => {
    const s = mk(3);
    s.seats[2].chips = 80;
    must(s, 2, { type: 'call' }, 'button calls 20');
    must(s, 0, { type: 'raise', to: 40 }, 'SB raises to 40');
    must(s, 1, { type: 'call' }, 'BB calls');
    must(s, 2, { type: 'allin' }, 'button all-in for 80 (a full raise of 40)');
    expect(poker.view(s, 'p0').options, 'full raise reopens; min re-raise to 120').toMatchObject({ canRaise: true, minTo: 120 });
  });
  it('everyone all-in: hands go face up and the board runs out a street per tick', () => {
    const s = mk(2);
    must(s, 1, { type: 'allin' }, 'button shoves');
    const before = now;
    must(s, 0, { type: 'call' }, 'big blind calls');
    expect(s.runout).toBe(true);
    expect(s.board, 'cards up first, no board yet').toHaveLength(0);
    expect(s.deadline).toBe(before + RUNOUT_MS);
    expect(poker.nextTick!(s)).toBe(s.deadline);
    const v = poker.view(s, 'p0');
    expect(v.runout).toBe(true);
    expect(v.seats[1].hole, 'the other hand is face up').toEqual(s.seats[1].hole);
    expect(poker.view(s, 'p9').seats[0].hole, 'spectators see both too').toEqual(s.seats[0].hole);
    expect(v.options, 'nobody acts during the runout').toBeNull();
    expect(errOf(act(s, 0, { type: 'check' }))).toBe('Not your turn');
    expect(errOf(poker.tick!(s, s.deadline! - 100, rnd))).toBe('Too early');
    const boards: number[] = [];
    const pauses: number[] = [];
    while (s.runout) {
      now = s.deadline!;
      poker.tick!(s, now, rnd);
      boards.push(s.board.length);
      if (s.runout) pauses.push(s.deadline! - now);
    }
    expect(boards, 'flop, turn, river, then the showdown').toEqual([3, 4, 5, 5]);
    expect(pauses, 'a longer pause before the river').toEqual([RUNOUT_MS, RIVER_MS, RUNOUT_MS]);
    expect(s.board, 'board run out to showdown').toHaveLength(5);
    expect(['over', 'handEnd']).toContain(s.street);
    expect(s.seats[0].chips + s.seats[1].chips, 'chips conserved').toBe(2000);
  });
});

describe('elimination and game end', () => {
  it('busts a player and plays to one winner', () => {
    const s = mk(3, { chips: 500 });
    expect(s.seats.every((p) => p.chips + p.total === 500), 'starting chips option').toBe(true);
    rig(s, [['Ah', 'Ad'], ['Kh', 'Kd'], ['7h', '2d']], ['As', 'Ac', '9d', '4h', '3s']);
    must(s, 2, { type: 'fold' }, 'fold');
    must(s, 0, { type: 'allin' }, 'SB all-in');
    must(s, 1, { type: 'allin' }, 'BB calls all-in');
    runOut(s);
    expect(s.seats[1].out, 'busted player is out in 3rd').toBe(true);
    expect(s.seats[1].place).toBe(3);
    expect(s.street, 'game continues with two players').toBe('handEnd');
    now = s.deadline! + 1;
    poker.tick!(s, now, rnd);
    expect(s.seats.filter((p) => p.hole.length).length, 'eliminated player not dealt in').toBe(2);
    expect(s.seats[1].hole).toHaveLength(0);
    expect(s.sbSeat, 'heads-up after elimination').toBe(s.button);
    for (let guard = 0; guard < 500 && s.street !== 'over'; guard++) {
      if (s.street === 'handEnd' || s.runout) {
        now = s.deadline! + 1;
        poker.tick!(s, now, rnd);
        continue;
      }
      const r = act(s, s.turn, { type: s.seats[s.turn].bet < s.currentBet ? 'call' : 'allin' });
      expect(errOf(r)).toBeNull();
    }
    expect(s.street, 'game ends with one player left').toBe('over');
    const res = poker.result(s);
    expect(res?.winners, 'winner holds every chip').toHaveLength(1);
    expect(s.seats.find((p) => p.id === res!.winners[0])!.chips).toBe(1500);
    expect(res!.summary).toMatch(/^Won all the chips in \d+ hands$/);
    expect(errOf(act(s, 0, { type: 'fold' })), 'no actions after the end').toBe('The game is over');
    expect(poker.nextTick!(s)).toBeNull();
  });
});

describe('ready skips the pause; blinds go up', () => {
  it('ready and blind levels', () => {
    const s = mk(3, { blindsUp: 10 });
    must(s, 2, { type: 'fold' }, 'fold');
    must(s, 0, { type: 'fold' }, 'fold');
    expect(s.street, 'hand over').toBe('handEnd');
    expect(errOf(act(s, 0, { type: 'check' })), 'no betting between hands').toBe('The hand is over');
    for (const i of [0, 1, 2]) act(s, i, { type: 'ready' });
    expect(s.hand, 'everyone ready → next hand').toBe(2);
    expect(s.street).toBe('preflop');
    s.hand = 10;
    for (let i = 0; i < 3; i++) if (s.turn >= 0 && s.street === 'preflop') act(s, s.turn, { type: 'fold' });
    for (const i of [0, 1, 2]) act(s, i, { type: 'ready' });
    expect([s.hand, s.sb, s.bb], 'blinds double after 10 hands').toEqual([11, 20, 40]);
    expect(s.log.some((e) => e.kind === 'blinds' && e.sb === 20 && e.bb === 40)).toBe(true);
    const never = mk(3, { blindsUp: 0 });
    never.hand = 50;
    for (let i = 0; i < 3; i++) if (never.street === 'preflop') act(never, never.turn, { type: 'fold' });
    for (const i of [0, 1, 2]) act(never, i, { type: 'ready' });
    expect(never.sb, 'blinds never rise when off').toBe(10);
    expect(poker.view(never, 'p0').blindsUpIn).toBeNull();
  });
});

describe('random games', () => {
  it('chips always conserved, games finish with places 1..n', () => {
    let finished = 0;
    for (let g = 0; g < 150; g++) {
      const count = 2 + (g % 7);
      const s = mk(count, { chips: 500, blindsUp: 10 });
      const total = 500 * count;
      let bad = '';
      for (let steps = 0; steps < 20000 && s.street !== 'over'; steps++) {
        if (s.street === 'handEnd' || s.runout) {
          now = s.deadline! + 1;
          poker.tick!(s, now, rnd);
          continue;
        }
        const o = poker.view(s, s.seats[s.turn].id).options;
        if (!o) {
          bad = `no options for seat ${s.turn} on ${s.street}`;
          break;
        }
        const x = rnd();
        let a: unknown;
        if (x < 0.12 && !o.canCheck) a = { type: 'fold' };
        else if (x < 0.25 && o.canRaise) a = { type: 'raise', to: o.minTo + Math.floor(rnd() * (o.maxTo - o.minTo + 1)) };
        else if (x < 0.3) a = { type: 'allin' };
        else a = { type: o.canCheck ? 'check' : 'call' };
        const r = act(s, s.turn, a);
        if (isError(r)) {
          bad = `${JSON.stringify(a)}: ${r.error}`;
          break;
        }
        if (chipsTotal(s) !== total) {
          bad = `chips ${chipsTotal(s)} ≠ ${total}`;
          break;
        }
        if (s.seats.some((p) => p.chips < 0)) {
          bad = 'negative chips';
          break;
        }
      }
      expect(bad, `random game ${g}`).toBe('');
      if (s.street === 'over') {
        finished++;
        const places = s.seats.map((p) => p.place).sort();
        expect(places, `random game ${g}: places`).toEqual(Array.from({ length: count }, (_, i) => i + 1));
      }
    }
    expect(finished, 'random games finish').toBeGreaterThanOrEqual(140);
  });
});

describe('turn timer (option)', () => {
  it('folds facing a bet, checks otherwise, follows the action', () => {
    const T = withTurnTimer(poker);
    const s = startTurnClock(T, mk(3), 30_000);
    const c = turnClockOf(s)!;
    const t0 = s.turn;
    expect(c.player, 'timer: the player to act is on the clock').toBe(s.seats[t0].id);
    T.tick!(s, c.deadline!, rnd);
    expect(s.seats[t0].folded, 'timer: facing a bet → folds').toBe(true);
    expect(isError(T.action(s, s.seats[s.turn].id, { type: 'call' }, rnd)), 'next player calls').toBe(false);
    const t2 = s.turn;
    T.tick!(s, c.deadline!, rnd);
    expect(s.seats[t2].folded, 'timer: nothing to call → checks').toBe(false);
    expect(s.street).toBe('flop');
    expect(c.player, 'timer: the clock follows the action').toBe(s.seats[s.turn].id);
  });
  it('waiting is null between hands; key changes with each action', () => {
    const s = mk(3);
    const w1 = poker.turnTimer!.waiting(s);
    expect(w1).toEqual({ player: 'p2', key: `1:${s.seq}` });
    act(s, 2, { type: 'fold' });
    expect(poker.turnTimer!.waiting(s)!.key).not.toBe(w1!.key);
    act(s, 0, { type: 'fold' });
    expect(s.street).toBe('handEnd');
    expect(poker.turnTimer!.waiting(s)).toBeNull();
  });
});

describe('setup options and meta', () => {
  it('meta limits', () => {
    expect(poker.meta.minPlayers).toBe(2);
    expect(poker.meta.maxPlayers).toBe(8);
  });
  it('invalid options fall back to defaults', () => {
    const s = mk(3, { chips: 123, blindsUp: 7 });
    expect(s.startChips).toBe(1000);
    expect(s.levelHands).toBe(10);
    const t = mk(3, { chips: 2000, blindsUp: 20 });
    expect(t.startChips).toBe(2000);
    expect(t.levelHands).toBe(20);
  });
  it('eight players are dealt in', () => {
    const s = mk(8);
    expect(s.seats.every((p) => p.hole.length === 2)).toBe(true);
    expect(s.deck).toHaveLength(52 - 16);
  });
});

describe('action validation and timing', () => {
  it('rejects non-players, unknown actions and early ready', () => {
    const s = mk(3);
    expect(errOf(poker.action(s, 'nobody', { type: 'fold' }, rnd))).toBe('You are not playing');
    expect(errOf(act(s, 2, { type: 'dance' }))).toBe('Unknown action');
    expect(errOf(act(s, 2, null))).toBe('Unknown action');
    expect(errOf(act(s, 0, { type: 'ready' }))).toBe('The hand is still going');
  });
  it('call with nothing to call is logged as a check', () => {
    const s = mk(3);
    act(s, 2, { type: 'call' });
    act(s, 0, { type: 'call' });
    const before = s.seats[1].chips;
    must(s, 1, { type: 'call' }, 'BB "calls" with nothing to call');
    expect(s.seats[1].chips).toBe(before);
    expect(s.log.filter((e) => e.kind === 'check').map((e) => (e as { by: number }).by)).toEqual([1]);
  });
  it('a bet into an unopened pot is logged as a bet', () => {
    const s = mk(2);
    act(s, 1, { type: 'call' });
    act(s, 0, { type: 'check' });
    must(s, 0, { type: 'raise', to: 40 }, 'bet');
    const last = s.log[s.log.length - 1];
    expect(last).toMatchObject({ kind: 'raise', by: 0, to: 40, bet: true, allIn: false });
  });
  it('all-in that cannot cover the call is logged as an all-in call', () => {
    const s = mk(3);
    s.seats[2].chips = 15;
    must(s, 2, { type: 'allin' }, 'short shove');
    const last = s.log[s.log.length - 1];
    expect(last).toMatchObject({ kind: 'call', by: 2, amount: 15, allIn: true });
    expect(s.currentBet).toBe(20);
  });
  it('tick is rejected before the deadline and outside handEnd; nextTick reports the deadline', () => {
    const s = mk(3);
    expect(poker.nextTick!(s)).toBeNull();
    expect(errOf(poker.tick!(s, now + 1e9, rnd))).toBe('Too early');
    act(s, 2, { type: 'fold' });
    act(s, 0, { type: 'fold' });
    expect(poker.nextTick!(s)).toBe(s.deadline);
    expect(errOf(poker.tick!(s, s.deadline! - 51, rnd))).toBe('Too early');
    expect(errOf(poker.tick!(s, s.deadline! - 50, rnd))).toBeNull();
    expect(s.hand).toBe(2);
  });
  it('optionsFor returns null for an unknown seat or out of turn', () => {
    const s = mk(3);
    expect(optionsFor(s, 9)).toBeNull();
    expect(optionsFor(s, 0)).toBeNull();
    expect(optionsFor(s, 2)).toEqual({ toCall: 20, canCheck: false, canRaise: true, minTo: 40, maxTo: 1000 });
  });
  it('result is null mid-game; a game with nobody left is a draw', () => {
    const s = mk(2);
    expect(poker.result(s)).toBeNull();
    s.street = 'over';
    s.seats.forEach((p) => (p.out = true));
    expect(poker.result(s)).toEqual({ winners: [], draw: true });
    s.seats[0].out = false;
    s.hand = 1;
    expect(poker.result(s)).toEqual({ winners: ['p0'], summary: 'Won all the chips in 1 hand' });
  });
  it('log is capped at 60 entries with increasing seq', () => {
    const s = mk(2);
    for (let h = 0; h < 40; h++) foldRound(s);
    expect(s.log.length).toBeLessThanOrEqual(60);
    expect(s.log[s.log.length - 1].seq).toBe(s.seq);
    expect(s.seq).toBeGreaterThan(60);
  });
  it('both blinds short all-in: the board runs out without any betting', () => {
    const s = mk(2);
    // Next hand: give both players tiny stacks so posting blinds puts them all-in.
    act(s, 1, { type: 'fold' });
    s.seats[0].chips = 5;
    s.seats[1].chips = 5;
    now = s.deadline! + 1;
    poker.tick!(s, now, rnd);
    expect(s.runout).toBe(true);
    expect(s.turn).toBe(-1);
    runOut(s);
    expect(['handEnd', 'over']).toContain(s.street);
    expect(s.board).toHaveLength(5);
  });
  it('showMs: a fold win is short; a showdown grows with hands shown and pots', () => {
    expect(showMs({ uncontested: true, shown: [], pots: [{ amount: 1, eligible: [0], winners: [0] }] })).toBe(FOLD_SHOW_MS);
    const hand = { seat: 0, hole: [], name: '', best: [] };
    expect(showMs({ uncontested: false, shown: [hand, hand, hand], pots: [{ amount: 1, eligible: [], winners: [] }, { amount: 1, eligible: [], winners: [] }] })).toBe(
      SHOW_BASE_MS + 3 * SHOW_HAND_MS + 2 * SHOW_POT_MS,
    );
  });
});
