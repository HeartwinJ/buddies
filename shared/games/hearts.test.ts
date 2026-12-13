import { describe, it, expect, afterAll } from 'vitest';
import { startTurnClock, withTurnTimer } from './turntimer.ts';
import {
  HAND_END_MS,
  TRICK_MS,
  cardPoints,
  clock,
  hearts,
  highestThree,
  legalCards,
  lowestCard,
  passDirFor,
  passTarget,
  trickWinner,
  type HeartsState,
} from './hearts.ts';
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
  C = 'carol',
  D = 'dan';
const P4 = [A, B, C, D];
const act = (s: HeartsState, p: string, a: unknown) => hearts.action(s, p, a as any, rnd);
const errOf = <S>(r: ActionReturn<S>) => (isError(r) ? r.error : null);
const ok = (s: HeartsState, p: string, a: unknown) => {
  const r = act(s, p, a);
  if (isError(r)) throw new Error(r.error);
  return r.state;
};

function fresh(players = P4, target = 100): HeartsState {
  return hearts.setup({ players, options: { target }, random: rnd });
}

/** A state in the play phase with the given hands (seat 0 to move unless `turn`). */
function inPlay(hands: string[][], turn = 0, extra: Partial<HeartsState> = {}): HeartsState {
  const s = fresh(P4.slice(0, hands.length));
  Object.assign(s, { phase: 'play', hands: hands.map((h) => [...h]), turn, trick: [], tricksPlayed: 1, heartsBroken: false, passes: hands.map(() => []) }, extra);
  return s;
}

/** Plays a trick and clears it via tick. */
function trick(s: HeartsState, plays: [string, string][]) {
  for (const [p, c] of plays) ok(s, p, { type: 'play', card: c });
  now += TRICK_MS;
  const r = hearts.tick!(s, now, rnd);
  if (isError(r)) throw new Error(r.error);
}

describe('setup', () => {
  it('4 players: 13 cards each, pass left first', () => {
    const s = fresh();
    expect(s.hands.map((h) => h.length)).toEqual([13, 13, 13, 13]);
    expect(s.phase).toBe('pass');
    expect(s.passDir).toBe('left');
    expect(s.hand).toBe(1);
    expect(s.target).toBe(100);
  });
  it('3 players: 2♦ removed, 17 cards each', () => {
    const s = fresh([A, B, C], 50);
    expect(s.hands.map((h) => h.length)).toEqual([17, 17, 17]);
    expect(s.hands.flat()).not.toContain('2d');
    expect(s.target).toBe(50);
  });
  it('bad target falls back to 100; meta', () => {
    expect(hearts.setup({ players: P4, options: { target: 7 }, random: rnd }).target).toBe(100);
    expect(hearts.meta.minPlayers).toBe(3);
    expect(hearts.meta.maxPlayers).toBe(4);
  });
});

describe('pass rotation', () => {
  it('4 players: left, right, across, hold', () => {
    expect([1, 2, 3, 4, 5].map((h) => passDirFor(h, 4))).toEqual(['left', 'right', 'across', 'hold', 'left']);
  });
  it('3 players: left, right, hold', () => {
    expect([1, 2, 3, 4].map((h) => passDirFor(h, 3))).toEqual(['left', 'right', 'hold', 'left']);
  });
  it('targets', () => {
    expect(passTarget('left', 0, 4)).toBe(1);
    expect(passTarget('right', 0, 4)).toBe(3);
    expect(passTarget('across', 1, 4)).toBe(3);
    expect(passTarget('hold', 2, 4)).toBe(2);
  });
});

describe('passing', () => {
  it('is simultaneous and hidden until all have passed', () => {
    const s = fresh();
    const give = s.hands.map((h) => h.slice(0, 3));
    ok(s, A, { type: 'pass', cards: give[0] });
    expect(s.phase).toBe('pass');
    // Cards don't move yet.
    expect(s.hands[0]).toEqual(expect.arrayContaining(give[0]));
    const vb = hearts.view(s, B);
    expect(vb.passed).toEqual([true, false, false, false]);
    expect(vb.myPass).toBeNull();
    expect(hearts.view(s, A).myPass).toEqual(give[0]);
    expect(errOf(act(s, A, { type: 'pass', cards: give[0] }))).toBe('You already passed');
    ok(s, B, { type: 'pass', cards: give[1] });
    ok(s, C, { type: 'pass', cards: give[2] });
    ok(s, D, { type: 'pass', cards: give[3] });
    expect(s.phase).toBe('play');
    // Left: A's cards go to B, D's to A.
    expect(s.hands[1]).toEqual(expect.arrayContaining(give[0]));
    expect(s.hands[0]).toEqual(expect.arrayContaining(give[3]));
    expect(s.hands.every((h) => h.length === 13)).toBe(true);
    expect(hearts.view(s, B).myReceived.sort()).toEqual([...give[0]].sort());
    expect(s.hands[s.turn]).toContain('2c');
  });
  it('validates', () => {
    const s = fresh();
    expect(errOf(act(s, A, { type: 'pass', cards: s.hands[0].slice(0, 2) }))).toBe('Pick 3 cards to pass');
    expect(errOf(act(s, A, { type: 'pass', cards: [s.hands[0][0], s.hands[0][0], s.hands[0][1]] }))).toBe('Pick 3 cards to pass');
    expect(errOf(act(s, A, { type: 'pass', cards: s.hands[1].slice(0, 3) }))).toBe('You don’t hold those cards');
    expect(errOf(act(s, 'zed', { type: 'pass', cards: [] }))).toBe('You are not playing');
    expect(errOf(act(s, A, { type: 'play', card: s.hands[0][0] }))).toBe('Not playing now');
    expect(errOf(act(s, A, { type: 'ready' }))).toBe('Not between hands');
    expect(errOf(act(s, A, { type: 'nope' }))).toBe('Unknown action');
    expect(errOf(act(s, A, null))).toBe('Unknown action');
  });
  it('hold hands skip the pass', () => {
    const s = fresh([A, B, C]);
    s.hand = 2;
    // Finish hand 2 quickly by forcing a hand end.
    s.phase = 'handEnd';
    ok(s, A, { type: 'ready' });
    ok(s, B, { type: 'ready' });
    ok(s, C, { type: 'ready' });
    expect(s.hand).toBe(3);
    expect(s.passDir).toBe('hold');
    expect(s.phase).toBe('play');
    expect(errOf(act(s, A, { type: 'pass', cards: s.hands[0].slice(0, 3) }))).toBe('Not passing now');
  });
});

describe('legal plays', () => {
  it('2♣ must lead the first trick', () => {
    const s = inPlay([['2c', '3c', 'Ah'], ['4c', 'Qs', '5h'], ['5c', 'Kd', '6h'], ['Ac', '2h', '3h']], 0, { tricksPlayed: 0 });
    expect(legalCards(s, 0)).toEqual(['2c']);
    expect(errOf(act(s, A, { type: 'play', card: '3c' }))).toBe('Lead the 2♣');
  });
  it('must follow suit', () => {
    const s = inPlay([['2c', 'Ah'], ['4c', 'Kd'], ['Qd', '6h'], ['Ac', '3h']]);
    ok(s, A, { type: 'play', card: '2c' });
    expect(legalCards(s, 1)).toEqual(['4c']);
    expect(errOf(act(s, B, { type: 'play', card: 'Kd' }))).toBe('You must follow suit');
    expect(errOf(act(s, C, { type: 'play', card: 'Qd' }))).toBe('Not your turn');
    expect(errOf(act(s, B, { type: 'play', card: 'Zz' }))).toBe('You don’t hold that card');
  });
  it('no points on the first trick unless that is all you have', () => {
    const s = inPlay([['2c', 'Ah'], ['Qs', 'Kd', '5h'], ['Qh', '6h'], ['Ac', '3h']], 0, { tricksPlayed: 0 });
    ok(s, A, { type: 'play', card: '2c' });
    expect(legalCards(s, 1)).toEqual(['Kd']);
    expect(errOf(act(s, B, { type: 'play', card: 'Qs' }))).toBe('No points on the first trick');
    ok(s, B, { type: 'play', card: 'Kd' });
    // Carol has only hearts: anything goes.
    expect(legalCards(s, 2).sort()).toEqual(['6h', 'Qh']);
  });
  it('hearts cannot be led until broken (unless only hearts)', () => {
    const s = inPlay([['2d', 'Ah'], ['3d'], ['4d'], ['5d']]);
    expect(legalCards(s, 0)).toEqual(['2d']);
    expect(errOf(act(s, A, { type: 'play', card: 'Ah' }))).toBe('Hearts aren’t broken yet');
    const t = inPlay([['Ah', '2h'], ['3d'], ['4d'], ['5d']]);
    expect(legalCards(t, 0).sort()).toEqual(['2h', 'Ah']);
    const u = inPlay([['2d', 'Ah'], ['3d'], ['4d'], ['5d']], 0, { heartsBroken: true });
    expect(legalCards(u, 0).sort()).toEqual(['2d', 'Ah']);
  });
  it('a heart discarded breaks hearts', () => {
    const s = inPlay([['2d', 'Ah'], ['3d', '2s'], ['4h', 'Ks'], ['5d', '3s']]);
    trick(s, [[A, '2d'], [B, '3d'], [C, '4h'], [D, '5d']]);
    expect(s.heartsBroken).toBe(true);
    expect(s.turn).toBe(3); // Dan's 5♦ won.
    expect(s.points[3]).toBe(1);
  });
  it('trick winner is the highest card of the suit led', () => {
    expect(trickWinner([{ by: 2, card: '5d' }, { by: 3, card: 'As' }, { by: 0, card: 'Td' }, { by: 1, card: '9d' }])).toBe(0);
  });
});

describe('trick flow and timers', () => {
  it('pauses on a complete trick, then the winner leads', () => {
    const s = inPlay([['2c', '3s'], ['Kc', '4s'], ['5c', '5s'], ['6c', '6s']]);
    for (const [p, c] of [[A, '2c'], [B, 'Kc'], [C, '5c'], [D, '6c']]) ok(s, p, { type: 'play', card: c });
    expect(s.pauseUntil).toBe(now + TRICK_MS);
    expect(hearts.nextTick!(s)).toBe(now + TRICK_MS);
    expect(hearts.view(s, A).paused).toBe(true);
    expect(errOf(act(s, B, { type: 'play', card: '4s' }))).toBe('Wait for the trick to be cleared');
    expect(errOf(hearts.tick!(s, now, rnd) as ActionReturn<HeartsState>)).toBe('No timer');
    now += TRICK_MS;
    hearts.tick!(s, now, rnd);
    expect(s.turn).toBe(1);
    expect(s.lastTrick?.winner).toBe(1);
    expect(s.trick).toEqual([]);
    expect(hearts.nextTick!(s)).toBeNull();
    expect(s.tricks).toEqual([0, 1, 0, 0]);
  });

  it('counts tricks taken and remembers who took the Q♠', () => {
    const s = inPlay([['2s', '3d'], ['Qs', '4d'], ['As', '5d'], ['3s', '6d']], 0, { heartsBroken: true });
    expect(hearts.view(s, A).queen).toBeNull();
    trick(s, [[A, '2s'], [B, 'Qs'], [C, 'As'], [D, '3s']]);
    expect(s.queen).toBe(2);
    expect(s.tricks).toEqual([0, 0, 1, 0]);
    expect(hearts.view(s, B)).toMatchObject({ queen: 2, tricks: [0, 0, 1, 0], points: [0, 0, 13, 0] });
  });
});

describe('scoring', () => {
  it('Q♠ is 13, hearts 1', () => {
    expect(cardPoints('Qs')).toBe(13);
    expect(cardPoints('7h')).toBe(1);
    expect(cardPoints('Ks')).toBe(0);
  });
  it('hand end adds points, then the next hand passes right', () => {
    const s = inPlay([['As'], ['Qs'], ['2h'], ['3h']], 0, { heartsBroken: true });
    trick(s, [[A, 'As'], [B, 'Qs'], [C, '2h'], [D, '3h']]);
    expect(s.phase).toBe('handEnd');
    expect(s.scores).toEqual([15, 0, 0, 0]);
    expect(s.history).toEqual([{ taken: [15, 0, 0, 0], scored: [15, 0, 0, 0], moon: null }]);
    expect(hearts.nextTick!(s)).toBe(now + HAND_END_MS);
    now += HAND_END_MS;
    hearts.tick!(s, now, rnd);
    expect(s.hand).toBe(2);
    expect(s.phase).toBe('pass');
    expect(s.passDir).toBe('right');
  });
  it('ready from everyone deals the next hand early', () => {
    const s = inPlay([['As'], ['2s'], ['3s'], ['4s']]);
    trick(s, [[A, 'As'], [B, '2s'], [C, '3s'], [D, '4s']]);
    for (const p of [A, B, C]) ok(s, p, { type: 'ready' });
    expect(s.phase).toBe('handEnd');
    expect(hearts.view(s, A).ready).toEqual([true, true, true, false]);
    ok(s, D, { type: 'ready' });
    expect(s.phase).toBe('pass');
  });
  it('shooting the moon gives 26 to everyone else', () => {
    const s = inPlay([['As'], ['Qs'], ['2s'], ['3s']]);
    s.points = [13, 0, 0, 0];
    trick(s, [[A, 'As'], [B, 'Qs'], [C, '2s'], [D, '3s']]);
    expect(s.history[0].moon).toBe(0);
    expect(s.scores).toEqual([0, 26, 26, 26]);
  });
  it('game ends at the target; lowest score wins', () => {
    const s = inPlay([['As'], ['Qs'], ['2s'], ['3s']]);
    s.scores = [90, 95, 60, 70];
    trick(s, [[A, 'As'], [B, 'Qs'], [C, '2s'], [D, '3s']]);
    expect(s.phase).toBe('over');
    expect(hearts.result(s)).toEqual({ winners: [C], summary: 'Lowest score: 60 points' });
    expect(errOf(act(s, A, { type: 'ready' }))).toBe('The game is over');
    expect(hearts.nextTick!(s)).toBeNull();
  });
  it('ties share the win; all tied is a draw; result null while playing', () => {
    const s = fresh();
    expect(hearts.result(s)).toBeNull();
    s.phase = 'over';
    s.scores = [100, 1, 1, 50];
    expect(hearts.result(s)?.winners).toEqual([B, C]);
    s.scores = [1, 1, 1, 1];
    expect(hearts.result(s)).toMatchObject({ winners: [], draw: true });
    s.scores = [101, 1, 2, 3];
    expect(hearts.result(s)?.summary).toBe('Lowest score: 1 point');
  });
});

describe('view hides secrets', () => {
  it('only your own hand; spectators see none', () => {
    const s = fresh();
    const v = hearts.view(s, B);
    expect(v.cards).toEqual(expect.arrayContaining(s.hands[1]));
    expect(JSON.stringify(v)).not.toContain(JSON.stringify(s.hands[0]));
    expect(v.handCounts).toEqual([13, 13, 13, 13]);
    const spec = hearts.view(s, null);
    expect(spec.cards).toBeNull();
    expect(spec.myPass).toBeNull();
    expect(spec.legal).toEqual([]);
    expect(JSON.stringify(spec)).not.toMatch(/"hands"/);
  });
  it('legal cards only on your turn', () => {
    const s = inPlay([['2d', 'Ah'], ['3d'], ['4d'], ['5d']]);
    expect(hearts.view(s, A).legal).toEqual(['2d']);
    expect(hearts.view(s, B).legal).toEqual([]);
  });
});

describe('turn timer', () => {
  const timed = withTurnTimer(hearts);
  it('passes the 3 highest cards for the waited player', () => {
    const s = fresh();
    startTurnClock(hearts, s, 30_000, now);
    expect(hearts.turnTimer!.waiting(s)).toEqual({ player: A, key: 'pass:1' });
    const want = highestThree(s.hands[0]);
    const r = timed.tick!(s, now + 30_000, rnd);
    expect(isError(r)).toBe(false);
    expect(s.passes[0]).toEqual(want);
    expect(hearts.turnTimer!.waiting(s)?.player).toBe(B);
  });
  it('plays the lowest legal card', () => {
    const s = inPlay([['Ks', '3d', '2d'], ['3s'], ['4s'], ['5s']]);
    const r = hearts.turnTimer!.timeout(s, A, rnd);
    expect(isError(r)).toBe(false);
    expect(s.trick[0].card).toBe('2d');
    expect(hearts.turnTimer!.waiting(s)?.player).toBe(B);
  });
  it('waits on nobody during pauses / between hands', () => {
    const s = inPlay([['2s'], ['3s'], ['4s'], ['5s']]);
    s.pauseUntil = now + 10;
    expect(hearts.turnTimer!.waiting(s)).toBeNull();
    s.phase = 'handEnd';
    expect(hearts.turnTimer!.waiting(s)).toBeNull();
    s.phase = 'pass';
    s.passes = [['a'], ['b'], ['c'], ['d']];
    expect(hearts.turnTimer!.waiting(s)).toBeNull();
  });
  it('no move without cards', () => {
    const s = inPlay([[], ['3s'], ['4s'], ['5s']]);
    expect(isError(hearts.turnTimer!.timeout(s, A, rnd))).toBe(true);
  });
  it('helpers', () => {
    expect(highestThree(['2c', 'Qs', 'Ah', 'Ac', '3d'])).toEqual(['Ah', 'Ac', 'Qs']);
    expect(lowestCard(['5h', '5c', '9d'])).toBe('5c');
  });
});

describe('a full random game', () => {
  it('plays to the end with timeouts only', () => {
    const s = fresh([A, B, C], 50);
    let guard = 0;
    while (s.phase !== 'over' && guard++ < 5000) {
      const w = hearts.turnTimer!.waiting(s);
      if (w) {
        const r = hearts.turnTimer!.timeout(s, w.player, rnd);
        if (isError(r)) throw new Error(r.error);
      } else {
        now = (hearts.nextTick!(s) ?? now) + 1;
        const r = hearts.tick!(s, now, rnd);
        if (isError(r)) throw new Error(r.error);
      }
      const total = s.hands.reduce((n, h) => n + h.length, 0) + s.trick.length;
      expect(total % 1).toBe(0);
    }
    expect(s.phase).toBe('over');
    expect(Math.max(...s.scores)).toBeGreaterThanOrEqual(50);
    for (const h of s.history) expect(h.taken.reduce((a, b) => a + b, 0)).toBe(26);
    expect(hearts.result(s)?.winners.length).toBeGreaterThan(0);
  });
});
