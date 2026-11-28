import { describe, it, expect, afterEach } from 'vitest';
import {
  FM_DECK,
  FM_ORDER,
  FM_SYMBOLS,
  FM_TIMING,
  buildDeck,
  findmatch,
  layoutCard,
  matchOf,
  type FmState,
  type FmView,
} from './findmatch.ts';
import { isError, type ActionReturn } from './types.ts';

function rng(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const unwrap = <S>(r: ActionReturn<S>, what: string): S => {
  if (isError(r)) throw new Error(`${what}: ${r.error}`);
  return r.state;
};
const errOf = <S>(r: ActionReturn<S>) => (isError(r) ? r.error : null);

// ---------- game flow helpers ----------
const realNow = Date.now;
afterEach(() => {
  Date.now = realNow;
});
function act(s: FmState, id: string, a: unknown, now: number) {
  Date.now = () => now;
  try {
    return findmatch.action(s, id, a as any, rng());
  } finally {
    Date.now = realNow;
  }
}
function runTick(s: FmState, clock: { now: number }, seed = 7): FmState {
  const at = findmatch.nextTick!(s);
  if (at == null) throw new Error('no timer scheduled');
  clock.now = Math.max(clock.now, at);
  return unwrap(findmatch.tick!(s, clock.now, rng(seed + clock.now)), `tick in ${s.phase}`);
}
const toPlay = (s: FmState, clock: { now: number }) => {
  while (s.phase !== 'play') s = runTick(s, clock);
  return s;
};
const matchFor = (s: FmState, id: string) => matchOf(s.cards[id].symbols, s.centre!.symbols);
const wrongFor = (s: FmState, id: string) => s.cards[id].symbols.find((x) => x !== matchFor(s, id))!;
const tap = (s: FmState, id: string, symbol: number, now: number) => act(s, id, { type: 'tap', round: s.round, symbol }, now);

describe('card construction', () => {
  for (const n of [2, 3, 5, 7]) {
    const deck = buildDeck(n);
    const N = n * n + n + 1;
    it(`order ${n}: ${N} cards`, () => {
      expect(deck.length).toBe(N);
    });
    it(`order ${n}: every card has ${n + 1} distinct symbols`, () => {
      expect(deck.every((c) => c.length === n + 1 && new Set(c).size === n + 1)).toBe(true);
    });
    it(`order ${n}: symbols are 0..${N - 1}`, () => {
      expect(deck.every((c) => c.every((s) => Number.isInteger(s) && s >= 0 && s < N))).toBe(true);
    });
    it(`order ${n}: every symbol is on exactly ${n + 1} cards`, () => {
      const uses = new Array(N).fill(0);
      deck.forEach((c) => c.forEach((s) => uses[s]++));
      expect(uses.every((u) => u === n + 1)).toBe(true);
    });
    it(`order ${n}: every pair of cards shares exactly one symbol`, () => {
      let pairsOk = true;
      for (let i = 0; i < deck.length; i++) {
        for (let j = i + 1; j < deck.length; j++) {
          if (deck[i].filter((s) => deck[j].includes(s)).length !== 1) pairsOk = false;
        }
      }
      expect(pairsOk).toBe(true);
    });
  }
  it('game deck: order 7, 57 cards', () => {
    expect(FM_DECK.length).toBe(57);
    expect(FM_ORDER).toBe(7);
  });
  it('57 distinct emoji symbols', () => {
    expect(FM_SYMBOLS.length).toBe(57);
    expect(new Set(FM_SYMBOLS).size).toBe(57);
  });
  it('matchOf finds the shared symbol', () => {
    expect(matchOf(FM_DECK[0], FM_DECK[1])).toBe(FM_DECK[0].find((s) => FM_DECK[1].includes(s)));
  });
  it('matchOf returns -1 when nothing is shared', () => {
    expect(matchOf([1, 2], [3, 4])).toBe(-1);
  });
  it('layout keeps the symbols and gives each a rotation and size', () => {
    const l = layoutCard(FM_DECK[5], rng(3));
    expect([...l.symbols].sort((a, b) => a - b)).toEqual([...FM_DECK[5]].sort((a, b) => a - b));
    expect(l.rot.length).toBe(8);
    expect(l.size.every((k) => k >= 0.7 && k <= 1.25)).toBe(true);
    expect(l.rot.every((r) => r >= 0 && r <= 360)).toBe(true);
  });
});

describe('game flow', () => {
  it('setup defaults and options', () => {
    const s0 = findmatch.setup({ players: ['a', 'b', 'c'], options: {}, random: rng() });
    // defaults: 10 rounds, starts with intro
    expect(s0.rounds).toBe(10);
    expect(s0.phase).toBe('intro');
    // rounds option
    expect(findmatch.setup({ players: ['a', 'b'], options: { rounds: 5 }, random: rng() }).rounds).toBe(5);
    // invalid rounds fall back
    expect(findmatch.setup({ players: ['a', 'b'], options: { rounds: 7 }, random: rng() }).rounds).toBe(10);
    expect(findmatch.meta.minPlayers).toBe(2);
    expect(findmatch.meta.maxPlayers).toBe(8);
    expect(findmatch.meta.joinMidGame).toBe(true);
  });

  it('intro schedules an immediate tick; views before play show no cards', () => {
    const s = findmatch.setup({ players: ['a', 'b'], options: {}, random: rng() });
    expect(findmatch.nextTick!(s)).toBe(0);
    const v = findmatch.view(s, 'a');
    expect(v.centre).toBeNull();
    expect(v.mine).toBeNull();
    expect(v.playing).toEqual([]);
    expect(v.reveal).toBeNull();
    expect(v.lockedUntil).toBe(0);
    // taps before play are ignored quietly
    const r = act(s, 'a', { type: 'tap', round: 0, symbol: 0 }, 1);
    expect(r).toEqual({ state: s, skipView: true });
  });

  it('a full round: deal, hidden info, lockouts, scoring, reveal, timeout', () => {
    const s0 = findmatch.setup({ players: ['a', 'b', 'c'], options: {}, random: rng() });
    const clock = { now: 1_000_000 };
    let s = runTick(s0, clock);
    // countdown before the first round
    expect(s.phase).toBe('ready');
    expect(s.deadline).toBe(clock.now + FM_TIMING.start);
    s = runTick(s, clock);
    // round 1 deals a centre card and one card per player
    expect(s.phase).toBe('play');
    expect(s.centre).not.toBeNull();
    expect(Object.keys(s.cards).length).toBe(3);
    // all dealt cards are different
    const all = [s.centre!, ...Object.values(s.cards)].map((c) => [...c.symbols].sort((x, y) => x - y).join());
    expect(new Set(all).size).toBe(4);
    // each player shares exactly one symbol with the centre
    expect(['a', 'b', 'c'].every((id) => s.cards[id].symbols.filter((x) => s.centre!.symbols.includes(x)).length === 1)).toBe(true);

    // player sees own card, no reveal yet
    const va = findmatch.view(s, 'a') as FmView;
    expect(va.mine!.symbols).toEqual(s.cards.a.symbols);
    expect(va.reveal).toBeNull();
    expect(va.playing.sort()).toEqual(['a', 'b', 'c']);
    // view doesn't include other players' cards
    const json = JSON.stringify(va);
    expect(json.includes(JSON.stringify(s.cards.b.symbols))).toBe(false);
    expect(json.includes(JSON.stringify(s.cards.c.symbols))).toBe(false);
    // spectator sees only the centre
    const spec = findmatch.view(s, null) as FmView;
    expect(spec.mine).toBeNull();
    expect(spec.centre).not.toBeNull();
    expect(spec.lockedUntil).toBe(0);
    for (const id of ['a', 'b', 'c']) expect(JSON.stringify(spec).includes(JSON.stringify(s.cards[id].symbols))).toBe(false);

    // round timer does not fire early
    expect(errOf(findmatch.tick!(s, clock.now + 1000, rng()))).toBe('Too early');

    // wrong tap locks you out
    const t = clock.now + 1200;
    s = unwrap(tap(s, 'a', wrongFor(s, 'a'), t), 'wrong tap');
    expect(s.phase).toBe('play');
    expect(s.players.a.misses).toBe(1);
    expect(s.players.a.lockedUntil).toBe(t + FM_TIMING.lockout);
    // taps during the lockout are refused
    expect(errOf(tap(s, 'a', matchFor(s, 'a'), t + 500))).toBe('Wait a moment after a wrong tap');
    // view shows your lockout
    expect((findmatch.view(s, 'a') as FmView).lockedUntil).toBe(t + FM_TIMING.lockout);
    // tapping a centre symbol not on your card is a miss
    const offCard = s.centre!.symbols.find((x) => !s.cards.b.symbols.includes(x))!;
    s = unwrap(tap(s, 'b', offCard, t + 600), 'centre-only tap');
    expect(s.players.b.misses).toBe(1);
    expect(s.phase).toBe('play');
    // symbols on neither card are rejected
    expect(errOf(tap(s, 'c', 999, t + 600))).toBe('Invalid symbol');
    expect(errOf(tap(s, 'c', 1.5, t + 600))).toBe('Invalid symbol');

    // first correct tap scores and ends the round
    const tWin = t + FM_TIMING.lockout + 10;
    const roundBefore = s.round;
    s = unwrap(tap(s, 'a', matchFor(s, 'a'), tWin), 'correct tap');
    expect(s.phase).toBe('reveal');
    expect(s.winner).toBe('a');
    expect(s.players.a.score).toBe(1);
    // records how fast it was found
    expect(s.winMs).toBe(tWin - s.roundStart);
    expect(s.players.a.best).toBe(s.winMs);
    // a slower correct tap doesn't score
    const late = tap({ ...s, phase: s.phase } as FmState, 'c', matchFor(s, 'c'), tWin + 5);
    expect(isError(late)).toBe(false);
    expect(s.players.c.score).toBe(0);
    expect(s.winner).toBe('a');
    // stale taps from an old round are ignored quietly
    expect(isError(act(s, 'c', { type: 'tap', round: roundBefore - 1, symbol: 0 }, tWin + 5))).toBe(false);

    // reveal shows winner, their symbol and your match
    const rv = findmatch.view(s, 'c') as FmView;
    expect(rv.reveal?.winner).toBe('a');
    expect(rv.reveal?.myMatch).toBe(matchFor(s, 'c'));
    expect(rv.reveal?.symbol).toBe(matchFor(s, 'a'));
    expect(rv.reveal?.winnerCard).toEqual(s.cards.a);
    expect(rv.lockedUntil).toBe(0);
    // spectators get the reveal but no match of their own
    expect((findmatch.view(s, null) as FmView).reveal?.myMatch).toBeNull();
    // standings sorted by score
    expect(rv.standings[0].id).toBe('a');
    expect(rv.standings[0].rank).toBe(1);
    expect(rv.standings[1].rank).toBe(2);

    // next round starts after the reveal
    s = unwrap(tap(s, 'b', 0, tWin), 'noop');
    s = runTick(s, clock);
    expect(s.phase).toBe('play');
    expect(s.round).toBe(1);
    expect(s.players.a.lockedUntil).toBe(0);

    // round times out with no winner
    const startedAt = s.roundStart;
    s = runTick(s, clock);
    expect(s.phase).toBe('reveal');
    expect(s.winner).toBeNull();
    expect(s.winMs).toBeNull();
    expect(clock.now).toBe(startedAt + FM_TIMING.round);
    const nv = findmatch.view(s, 'a') as FmView;
    expect(nv.reveal?.winner).toBeNull();
    expect(nv.reveal?.winnerCard).toBeNull();
  });

  it('a slower find does not replace the best time; a faster one does', () => {
    const clock = { now: 10_000 };
    let s = findmatch.setup({ players: ['a', 'b'], options: { rounds: 5 }, random: rng(2) });
    s = toPlay(s, clock);
    s = unwrap(tap(s, 'a', matchFor(s, 'a'), s.roundStart + 500), 'win 1');
    expect(s.players.a.best).toBe(500);
    s = toPlay(s, clock);
    s = unwrap(tap(s, 'a', matchFor(s, 'a'), s.roundStart + 900), 'win 2');
    expect(s.players.a.best).toBe(500);
    s = toPlay(s, clock);
    s = unwrap(tap(s, 'a', matchFor(s, 'a'), s.roundStart + 200), 'win 3');
    expect(s.players.a.best).toBe(200);
  });

  it('rejects outsiders, leavers and unknown actions; any action clears away', () => {
    const s = findmatch.setup({ players: ['a', 'b'], options: {}, random: rng() });
    expect(errOf(act(s, 'zz', { type: 'tap', round: 0, symbol: 0 }, 1))).toBe('You are not playing');
    findmatch.playerDisconnected!(s, 'a');
    expect(s.players.a.away).toBe(true);
    expect(errOf(act(s, 'a', { type: 'wat' }, 1))).toBe('Unknown action');
    expect(s.players.a.away).toBe(false);
    findmatch.playerLeft!(s, 'b');
    expect(errOf(act(s, 'b', { type: 'tap', round: 0, symbol: 0 }, 1))).toBe('You are not playing');
  });

  it('tick refuses once the game is over', () => {
    const s = findmatch.setup({ players: ['a', 'b'], options: {}, random: rng() });
    s.phase = 'done';
    expect(errOf(findmatch.tick!(s, 0, rng()))).toBe('Game over');
    expect(findmatch.nextTick!(s)).toBeNull();
  });
});

describe('full game, result, joins and leaves', () => {
  it('plays five rounds with a mid-game joiner and a leaver', () => {
    const clock = { now: 2_000_000 };
    let s = findmatch.setup({ players: ['a', 'b'], options: { rounds: 5 }, random: rng(4) });
    s = toPlay(s, clock);
    // mid-round joiner waits for the next round
    s = unwrap(findmatch.playerJoined!(s, 'z'), 'join');
    expect(errOf(tap(s, 'z', s.centre!.symbols[0], clock.now + 10))).toBe('You can play from the next round');
    expect((findmatch.view(s, 'z') as FmView).mine).toBeNull();
    const winners = ['a', 'b', 'a', 'z', 'a'];
    for (let r = 0; r < 5; r++) {
      s = toPlay(s, clock);
      // round in play
      expect(s.round).toBe(r);
      // joiner gets a card next round
      if (r === 1) expect(s.cards.z).toBeDefined();
      s = unwrap(tap(s, winners[r], matchFor(s, winners[r]), clock.now + 100), 'win');
      if (r === 2) s = unwrap(findmatch.playerLeft!(s, 'b'), 'leave');
      s = runTick(s, clock);
    }
    // game ends after the last round
    expect(s.phase).toBe('done');
    expect(findmatch.nextTick!(s)).toBeNull();
    // most points wins
    const res = findmatch.result(s);
    expect(res?.winners).toEqual(['a']);
    expect(res?.summary).toMatch(/3 points/);
    expect(res?.summary).toBe('Won with 3 points of 5');
    // players who left drop off the standings
    expect((findmatch.view(s, 'a') as FmView).standings.every((x) => x.id !== 'b')).toBe(true);
    // a finished game shows no cards
    const v = findmatch.view(s, 'a') as FmView;
    expect(v.centre).toBeNull();
    expect(v.mine).toBeNull();
    expect(Object.values(s.players).every((p) => p.lockedUntil === 0)).toBe(true);
  });

  it('all tied → draw; no result before the end', () => {
    const clock = { now: 3_000_000 };
    let s = findmatch.setup({ players: ['a', 'b'], options: { rounds: 5 }, random: rng(9) });
    for (const w of ['a', 'b', null, 'a', 'b']) {
      s = toPlay(s, clock);
      if (w) s = unwrap(tap(s, w, matchFor(s, w), clock.now + 50), 'win');
      s = runTick(s, clock);
    }
    const res = findmatch.result(s);
    expect(res?.draw).toBe(true);
    expect(res?.winners.length).toBe(0);
    expect(res?.summary).toBe('Everyone tied on 2 points');
    expect(findmatch.result(findmatch.setup({ players: ['a', 'b'], options: {}, random: rng() }))).toBeNull();
  });

  it('result: shared win among some players, singular point, everyone left', () => {
    const s = findmatch.setup({ players: ['a', 'b', 'c'], options: { rounds: 5 }, random: rng() });
    s.phase = 'done';
    s.players.a.score = 2;
    s.players.b.score = 2;
    expect(findmatch.result(s)).toEqual({ winners: ['a', 'b'], summary: 'Tied on 2 points' });
    s.players.a.score = 1;
    s.players.b.score = 0;
    expect(findmatch.result(s)).toEqual({ winners: ['a'], summary: 'Won with 1 point of 5' });
    for (const id of ['a', 'b', 'c']) findmatch.playerLeft!(s, id);
    expect(findmatch.result(s)).toEqual({ winners: [], draw: true, summary: 'Everyone left' });
  });

  it('rejoin, disconnect and reconnect hooks', () => {
    const s = findmatch.setup({ players: ['a', 'b'], options: {}, random: rng() });
    s.players.a.score = 4;
    findmatch.playerLeft!(s, 'a');
    expect(s.players.a.left).toBe(true);
    findmatch.playerJoined!(s, 'a');
    // a returning player keeps their score and seat order
    expect(s.players.a).toMatchObject({ left: false, away: false, score: 4, seq: 0 });
    findmatch.playerJoined!(s, 'n');
    expect(s.players.n.seq).toBe(2);
    findmatch.playerDisconnected!(s, 'b');
    expect((findmatch.view(s, null) as FmView).standings.find((x) => x.id === 'b')?.away).toBe(true);
    findmatch.playerReconnected!(s, 'b');
    expect(s.players.b.away).toBe(false);
    // unknown players are ignored
    expect(findmatch.playerReconnected!(s, 'ghost')).toEqual({ state: s });
    expect(findmatch.playerDisconnected!(s, 'ghost')).toEqual({ state: s });
    expect(s.players.ghost).toBeUndefined();
  });

  it('standings tie-break by seat order and share ranks', () => {
    const s = findmatch.setup({ players: ['a', 'b', 'c'], options: {}, random: rng() });
    s.players.c.score = 1;
    const st = (findmatch.view(s, null) as FmView).standings;
    expect(st.map((x) => [x.id, x.rank])).toEqual([
      ['c', 1],
      ['a', 2],
      ['b', 2],
    ]);
  });
});
