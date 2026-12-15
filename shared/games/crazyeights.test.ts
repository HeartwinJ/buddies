import { describe, it, expect, afterAll } from 'vitest';
import { startTurnClock, turnClockOf, withTurnTimer } from './turntimer.ts';
import { ROUND_END_MS, autoMove, cardPoints, clock, crazyeights, handPoints, playable, type EightsState } from './crazyeights.ts';
import { isError, type ActionReturn } from './types.ts';
import { rankOf } from './cards.ts';

let seed = 3;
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
const act = (s: EightsState, p: string, a: unknown) => crazyeights.action(s, p, a as any, rnd);
const errOf = <S>(r: ActionReturn<S>) => (isError(r) ? r.error : null);

function mk(hands: string[][], topCard: string, stock: string[] = ['2c', '3c', '4c'], opts: Record<string, string | number> = {}): EightsState {
  const s = crazyeights.setup({ players: [A, B, C].slice(0, hands.length), options: opts, random: rnd });
  s.hands = hands.map((h) => [...h]);
  s.discard = [topCard];
  s.suit = topCard[1] as any;
  s.stock = [...stock];
  s.turn = 0;
  return s;
}

describe('setup', () => {
  it('deals 7 each with two players, 5 with more; never starts on an 8', () => {
    for (let k = 0; k < 30; k++) {
      const s2 = crazyeights.setup({ players: [A, B], options: {}, random: rnd });
      expect(s2.hands.map((h) => h.length)).toEqual([7, 7]);
      expect(s2.stock.length + s2.discard.length).toBe(52 - 14);
      expect(rankOf(s2.discard[0])).not.toBe('8');
      expect(s2.suit).toBe(s2.discard[0][1]);
    }
    const s3 = crazyeights.setup({ players: [A, B, C], options: {}, random: rnd });
    expect(s3.hands.map((h) => h.length)).toEqual([5, 5, 5]);
  });
  it('the log marks where each round starts', () => {
    const s = crazyeights.setup({ players: [A, B], options: {}, random: rnd });
    expect(s.log).toEqual([{ seq: 1, kind: 'round', round: 1 }]);
  });
  it('reads options', () => {
    const s = crazyeights.setup({ players: [A, B], options: { draw: 'one', target: 100 }, random: rnd });
    expect(s.rules).toEqual({ draw: 'one', target: 100 });
    const d = crazyeights.setup({ players: [A, B], options: {}, random: rnd });
    expect(d.rules).toEqual({ draw: 'until', target: 0 });
  });
});

describe('scoring helpers', () => {
  it('values cards', () => {
    expect(cardPoints('8h')).toBe(50);
    expect(cardPoints('Kd')).toBe(10);
    expect(cardPoints('Ts')).toBe(10);
    expect(cardPoints('As')).toBe(1);
    expect(cardPoints('7c')).toBe(7);
    expect(handPoints(['8h', 'As', '3c'])).toBe(54);
  });
  it('playable: suit, rank or an 8', () => {
    const p = { discard: ['5h'], suit: 'h' as const };
    expect(playable(p, '9h')).toBe(true);
    expect(playable(p, '5s')).toBe(true);
    expect(playable(p, '8c')).toBe(true);
    expect(playable(p, '9s')).toBe(false);
    // After an 8 named spades, spades match.
    expect(playable({ discard: ['8h'], suit: 's' }, '2s')).toBe(true);
    expect(playable({ discard: ['8h'], suit: 's' }, '2h')).toBe(false);
  });
});

describe('play', () => {
  it('validates player, phase, turn, card', () => {
    const s = mk([['9h', '2s'], ['3d']], '5h');
    expect(errOf(act(s, 'zed', { type: 'draw' }))).toMatch(/not playing/);
    expect(errOf(act(s, B, { type: 'draw' }))).toMatch(/Not your turn/);
    expect(errOf(act(s, A, { type: 'play', card: '3d' }))).toMatch(/don’t hold/);
    expect(errOf(act(s, A, { type: 'play', card: 'zz' }))).toMatch(/don’t hold/);
    expect(errOf(act(s, A, { type: 'play', card: '2s' }))).toMatch(/Match/);
    expect(errOf(act(s, A, { type: 'jump' }))).toMatch(/Unknown/);
    expect(errOf(act(s, A, null))).toMatch(/Unknown/);
    expect(errOf(act(s, A, { type: 'ready' }))).toMatch(/Not between/);
  });
  it('a matching card goes on the pile and the turn passes', () => {
    const s = mk([['9h', '2s'], ['3d', '4d']], '5h');
    expect(errOf(act(s, A, { type: 'play', card: '9h' }))).toBeNull();
    expect(s.discard).toEqual(['5h', '9h']);
    expect(s.turn).toBe(1);
    expect(s.hands[0]).toEqual(['2s']);
  });
  it('an 8 needs a suit (unless it is your last card) and sets it', () => {
    const s = mk([['8c', '2s'], ['3d', '8d']], '5h');
    expect(errOf(act(s, A, { type: 'play', card: '8c' }))).toMatch(/Name a suit/);
    expect(errOf(act(s, A, { type: 'play', card: '8c', suit: 'x' }))).toMatch(/Pick a suit/);
    expect(errOf(act(s, A, { type: 'play', card: '8c', suit: 's' }))).toBeNull();
    expect(s.suit).toBe('s');
    expect(s.log.at(-1)).toMatchObject({ kind: 'play', card: '8c', suit: 's' });
    expect(errOf(act(s, B, { type: 'play', card: '3d' }))).toMatch(/Match/);
    act(s, B, { type: 'play', card: '8d', suit: 'h' });
    expect(errOf(act(s, A, { type: 'play', card: '2s' }))).toMatch(/Match/);
  });
  it('emptying your hand wins a one-round game', () => {
    const s = mk([['8c'], ['3d', 'Kd']], '5h');
    act(s, A, { type: 'play', card: '8c' });
    expect(s.phase).toBe('over');
    expect(s.last).toMatchObject({ winner: 0, points: 13, blocked: false });
    expect(crazyeights.result(s)).toEqual({ winners: [A], summary: 'Emptied their hand first' });
    expect(errOf(act(s, A, { type: 'draw' }))).toMatch(/over/);
  });
  it('result is null mid-game', () => {
    expect(crazyeights.result(mk([['2c'], ['3c']], '5h'))).toBeNull();
  });
});

describe('drawing', () => {
  it('until mode: draw repeatedly, no pass while you can draw', () => {
    const s = mk([['2s'], ['3d']], '5h', ['9h', '4c', 'Jc']);
    expect(errOf(act(s, A, { type: 'pass' }))).toMatch(/Draw until/);
    act(s, A, { type: 'draw' });
    act(s, A, { type: 'draw' });
    expect(s.hands[0]).toEqual(['2s', 'Jc', '4c']);
    expect(s.turn).toBe(0);
    act(s, A, { type: 'draw' });
    expect(errOf(act(s, A, { type: 'pass' }))).toMatch(/can play/);
    act(s, A, { type: 'play', card: '9h' });
    expect(s.turn).toBe(1);
    expect(s.drawn).toBe(0);
  });
  it('one mode: one draw, then play or pass', () => {
    const s = mk([['2s'], ['3d']], '5h', ['4c', 'Jc'], { draw: 'one' });
    expect(errOf(act(s, A, { type: 'pass' }))).toMatch(/Draw a card first/);
    act(s, A, { type: 'draw' });
    expect(errOf(act(s, A, { type: 'draw' }))).toMatch(/already drew/);
    expect(errOf(act(s, A, { type: 'pass' }))).toBeNull();
    expect(s.turn).toBe(1);
  });
  it('reshuffles the discard pile (all but the top) into the stock', () => {
    const s = mk([['2s'], ['3d']], '5h', []);
    s.discard = ['Ac', 'Ad', '5h'];
    act(s, A, { type: 'draw' });
    expect(s.discard).toEqual(['5h']);
    expect(s.stock).toHaveLength(1);
    expect(s.hands[0]).toHaveLength(2);
    expect(s.log.some((e) => e.kind === 'reshuffle')).toBe(true);
  });
  it('nothing to draw: pass; a full lap of passes blocks the round and the lowest hand wins', () => {
    const s = mk([['2s', '3s'], ['Kd']], '5h', []);
    expect(errOf(act(s, A, { type: 'draw' }))).toMatch(/nothing left/);
    act(s, A, { type: 'pass' });
    act(s, B, { type: 'pass' });
    expect(s.phase).toBe('over');
    expect(s.last).toMatchObject({ winner: 0, points: 10, blocked: true });
    expect(crazyeights.result(s)!.summary).toMatch(/blocked/);
  });
  it('a blocked tie is a draw', () => {
    const s = mk([['2s'], ['2d']], '5h', []);
    act(s, A, { type: 'pass' });
    act(s, B, { type: 'pass' });
    expect(s.last?.winner).toBeNull();
    expect(crazyeights.result(s)).toMatchObject({ winners: [], draw: true });
  });
});

describe('multi-round scoring', () => {
  it('round end → ready / tick → next round, starter rotates', () => {
    const s = mk([['9h'], ['3d']], '5h', ['2c'], { target: 100 });
    act(s, A, { type: 'play', card: '9h' });
    expect(s.phase).toBe('roundEnd');
    expect(s.scores).toEqual([3, 0]);
    expect(s.deadline).toBe(now + ROUND_END_MS);
    expect(errOf(act(s, A, { type: 'draw' }))).toMatch(/Not playing/);
    act(s, A, { type: 'ready' });
    expect(s.phase).toBe('roundEnd');
    act(s, B, { type: 'ready' });
    expect(s.phase).toBe('play');
    expect(s.round).toBe(2);
    expect(s.turn).toBe(1);
    // Next round ends by timer.
    s.hands = [['4c'], ['Qh']];
    s.discard = ['5h'];
    s.suit = 'h';
    act(s, B, { type: 'play', card: 'Qh' });
    expect(crazyeights.nextTick!(s)).toBe(s.deadline);
    expect(isError(crazyeights.tick!(s, now, rnd))).toBe(true);
    expect(isError(crazyeights.tick!(s, now + ROUND_END_MS, rnd))).toBe(false);
    expect(s.round).toBe(3);
    expect(crazyeights.nextTick!(s)).toBeNull();
    expect(isError(crazyeights.tick!(s, now + 2 * ROUND_END_MS, rnd))).toBe(true);
  });
  it('highest score wins at the end', () => {
    const s = mk([['9h'], ['8d', '8s', 'Kd']], '5h', ['2c'], { target: 100 });
    s.scores = [0, 40];
    act(s, A, { type: 'play', card: '9h' });
    expect(s.phase).toBe('over');
    expect(crazyeights.result(s)).toEqual({ winners: [A], summary: '110 points' });
  });
});

describe('view', () => {
  it('hides other hands, the stock and others’ drawn cards', () => {
    const s = mk([['2s'], ['3d', '4d']], '5h', ['9c', 'Jc']);
    act(s, A, { type: 'draw' });
    const va = crazyeights.view(s, A);
    const vb = crazyeights.view(s, B);
    expect(va.hand).toEqual(['2s', 'Jc']);
    expect(vb.hand).toEqual(['3d', '4d']);
    expect(vb.handCounts).toEqual([2, 2]);
    expect(va.log.at(-1)).toMatchObject({ kind: 'draw', card: 'Jc' });
    expect(vb.log.at(-1)).toMatchObject({ kind: 'draw', card: null });
    expect(JSON.stringify(vb)).not.toContain('Jc');
    expect(JSON.stringify(vb)).not.toContain('9c');
    expect(vb.stockCount).toBe(1);
    expect(va.can).toEqual({ draw: true, pass: false });
    expect(vb.can).toBeNull();
    const spec = crazyeights.view(s, null);
    expect(spec.hand).toBeNull();
    expect(JSON.stringify(spec)).not.toContain('Jc');
  });
});

describe('turn timer', () => {
  it('waits per turn, not per draw', () => {
    const s = mk([['2s'], ['3d']], '5h', ['9c', 'Jc']);
    const k = crazyeights.turnTimer!.waiting(s);
    act(s, A, { type: 'draw' });
    expect(crazyeights.turnTimer!.waiting(s)).toEqual(k);
    s.phase = 'roundEnd';
    expect(crazyeights.turnTimer!.waiting(s)).toBeNull();
  });
  it('autoMove prefers a plain card, then an 8 with the suit held most, then draw, then pass', () => {
    const s = mk([['8c', '9h', '5s', 'Kh'], ['3d']], '5h');
    expect(autoMove(s, 0)).toEqual({ type: 'play', card: 'Kh' });
    s.hands[0] = ['8c', '2d', '3d', '4s'];
    expect(autoMove(s, 0)).toEqual({ type: 'play', card: '8c', suit: 'd' });
    s.hands[0] = ['2d'];
    expect(autoMove(s, 0)).toEqual({ type: 'draw' });
    s.stock = [];
    expect(autoMove(s, 0)).toEqual({ type: 'pass' });
  });
  it('timeout draws until it can play, then plays', () => {
    const s = mk([['2d'], ['3d']], '5h', ['7h', '4c', 'Jc']);
    expect(isError(crazyeights.turnTimer!.timeout(s, A, rnd))).toBe(false);
    expect(s.discard.at(-1)).toBe('7h');
    expect(s.turn).toBe(1);
  });
  it('timeout in one-draw mode draws then passes', () => {
    const s = mk([['2d'], ['3d']], '5h', ['4c', 'Jc'], { draw: 'one' });
    crazyeights.turnTimer!.timeout(s, A, rnd);
    expect(s.hands[0]).toEqual(['2d', 'Jc']);
    expect(s.turn).toBe(1);
  });
  it('works through the wrapper', () => {
    const wrapped = withTurnTimer(crazyeights);
    const s = mk([['9h', '2c'], ['3d']], '5h');
    startTurnClock(crazyeights, s, 30_000, now);
    const c = turnClockOf(s)!;
    expect(c.player).toBe(A);
    expect(isError(wrapped.tick!(s, c.deadline!, rnd))).toBe(false);
    expect(s.discard.at(-1)).toBe('9h');
    expect(turnClockOf(s)!.player).toBe(B);
  });
});

describe('full games', () => {
  for (const opts of [{}, { draw: 'one', target: 100 }] as Record<string, string | number>[]) {
    it(`auto play finishes (${JSON.stringify(opts)})`, () => {
      const s = crazyeights.setup({ players: [A, B, C], options: opts, random: rnd });
      for (let i = 0; i < 5000 && s.phase !== 'over'; i++) {
        if (s.phase === 'roundEnd') crazyeights.tick!(s, s.deadline!, rnd);
        else expect(isError(crazyeights.turnTimer!.timeout(s, s.players[s.turn], rnd))).toBe(false);
        // Cards are conserved.
        expect(s.hands.flat().length + s.stock.length + s.discard.length).toBe(52);
      }
      expect(s.phase).toBe('over');
      expect(crazyeights.result(s)).not.toBeNull();
    });
  }
});

describe('turn timer: endless drawing guard', () => {
  it('stops drawing after 60 cards and tries to pass instead', () => {
    // Drawing "until you can play" from a (test-only) stock of 70 unplayable cards.
    const s = mk([['3d'], ['4d']], '2c', Array(70).fill('5h'));
    const r = crazyeights.turnTimer!.timeout(s, A, rnd);
    expect(s.hands[0]).toHaveLength(61);
    expect(errOf(r)).toBe('Draw until you can play');
    expect(s.turn).toBe(0);
  });
});
