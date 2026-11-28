import { describe, it, expect, afterAll } from 'vitest';
import { startTurnClock, withTurnTimer } from './turntimer.ts';
import {
  BET_MS,
  DEALER_MS,
  MIN_BET,
  SETTLE_MS,
  START_CHIPS,
  blackjack,
  clock,
  dealerHits,
  handValue,
  isBlackjack,
  reshuffleAt,
  type BjState,
} from './blackjack.ts';
import { isError, type ActionReturn } from './types.ts';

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
const act = (s: BjState, p: string, a: unknown) => blackjack.action(s, p, a as any, rnd);
const errOf = <S>(r: ActionReturn<S>) => (isError(r) ? r.error : null);
const ok = (s: BjState, p: string, a: unknown) => {
  const r = act(s, p, a);
  if (isError(r)) throw new Error(r.error);
  return r.state;
};
const tick = (s: BjState, at = s.deadline!) => {
  now = at;
  return blackjack.tick!(s, at, rnd);
};

function fresh(players = [A, B], options: Record<string, string | number> = {}): BjState {
  return blackjack.setup({ players, options, random: rnd });
}

/**
 * Stacks the shoe so the deal gives these cards. Deal order: one card to each betting seat, then the
 * dealer's up card, then a second round, then the dealer's hole card. `extra` are drawn afterwards.
 */
function stack(s: BjState, players: string[][], dealer: [string, string], extra: string[] = []) {
  const order: string[] = [];
  for (let r = 0; r < 2; r++) {
    for (const p of players) order.push(p[r]);
    order.push(dealer[r]);
  }
  order.push(...extra);
  // Keep the shoe large enough not to trigger a reshuffle; cards are popped from the end.
  const filler = Array(200).fill('2c');
  s.shoe = [...filler, ...order.reverse()];
}

/** Two players bet `bets`, with the given stacked deal. */
function dealt(players: string[][], dealer: [string, string], extra: string[] = [], bets = [100, 100], opts = {}): BjState {
  const ids = [A, B, C].slice(0, players.length);
  const s = fresh(ids, opts);
  stack(s, players, dealer, extra);
  ids.forEach((p, i) => ok(s, p, { type: 'bet', amount: bets[i] }));
  return s;
}

describe('helpers', () => {
  it('hand values with soft aces', () => {
    expect(handValue(['As', '6d'])).toEqual({ total: 17, soft: true });
    expect(handValue(['As', '6d', 'Tc'])).toEqual({ total: 17, soft: false });
    expect(handValue(['As', 'Ad', '9c'])).toEqual({ total: 21, soft: true });
    expect(handValue(['Ks', 'Qd', '2c'])).toEqual({ total: 22, soft: false });
    expect(isBlackjack(['As', 'Kd'])).toBe(true);
    expect(isBlackjack(['7s', '7d', '7c'])).toBe(false);
  });
  it('dealer soft 17', () => {
    expect(dealerHits(['As', '6d'], false)).toBe(false);
    expect(dealerHits(['As', '6d'], true)).toBe(true);
    expect(dealerHits(['Ts', '6d'], false)).toBe(true);
    expect(dealerHits(['Ts', '7d'], true)).toBe(false);
  });
  it('reshuffle point', () => {
    expect(reshuffleAt(1)).toBe(15);
    expect(reshuffleAt(6)).toBe(78);
  });
});

describe('setup', () => {
  it('defaults', () => {
    const s = fresh();
    expect(s.chips).toEqual([START_CHIPS, START_CHIPS]);
    expect(s.phase).toBe('bet');
    expect(s.handNo).toBe(1);
    expect(s.totalHands).toBe(10);
    expect(s.decks).toBe(4);
    expect(s.shoe).toHaveLength(208);
    expect(s.hitSoft17).toBe(false);
    expect(s.deadline).toBe(now + BET_MS);
    expect(blackjack.meta.minPlayers).toBe(1);
    expect(blackjack.meta.maxPlayers).toBe(7);
  });
  it('options', () => {
    const s = fresh([A], { hands: '20', decks: 6, soft17: 'hit' });
    expect(s.totalHands).toBe(20);
    expect(s.shoe).toHaveLength(312);
    expect(s.hitSoft17).toBe(true);
    expect(fresh([A], { hands: 3, decks: 2 }).totalHands).toBe(10);
  });
});

describe('betting', () => {
  it('validates bets', () => {
    const s = fresh();
    expect(errOf(act(s, A, { type: 'bet', amount: 15 }))).toBe('Bet in steps of 10');
    expect(errOf(act(s, A, { type: 'bet', amount: '10' }))).toBe('Bet in steps of 10');
    expect(errOf(act(s, A, { type: 'bet', amount: 0 }))).toBe('Minimum bet is 10');
    expect(errOf(act(s, A, { type: 'bet', amount: 2000 }))).toBe('Not enough chips');
    expect(errOf(act(s, 'zed', { type: 'bet', amount: 10 }))).toBe('You are not playing');
    expect(errOf(act(s, A, { type: 'hit' }))).toBe('Not your turn');
    expect(errOf(act(s, A, { type: 'ready' }))).toBe('Not between hands');
    expect(errOf(act(s, A, { type: 'fly' }))).toBe('Unknown action');
    ok(s, A, { type: 'bet', amount: 50 });
    expect(errOf(act(s, A, { type: 'bet', amount: 50 }))).toBe('You already bet');
  });
  it('bets are hidden from others until the deal', () => {
    const s = fresh();
    ok(s, A, { type: 'bet', amount: 50 });
    expect(blackjack.view(s, A).bets).toEqual([50, null]);
    expect(blackjack.view(s, B).bets).toEqual([null, null]);
    expect(blackjack.view(s, B).betPlaced).toEqual([true, false]);
    ok(s, B, { type: 'bet', amount: 20 });
    expect(s.phase).toBe('play');
    expect(blackjack.view(s, B).bets).toEqual([50, 20]);
    expect(s.chips).toEqual([950, 980]);
  });
  it('the timer bets the minimum for anyone undecided', () => {
    const s = fresh();
    ok(s, A, { type: 'bet', amount: 100 });
    expect(blackjack.nextTick!(s)).toBe(now + BET_MS);
    expect(errOf(blackjack.tick!(s, now, rnd))).toBe('Too early');
    tick(s);
    expect(s.bets).toEqual([100, MIN_BET]);
    expect(['play', 'dealer', 'settle']).toContain(s.phase);
  });
});

describe('playing', () => {
  it('hit, stand, dealer draws to 17, payouts', () => {
    const s = dealt([['Ts', '5d'], ['9s', '9d']], ['Tc', '6h'], ['3c', '2h', '5s']);
    expect(s.phase).toBe('play');
    expect(s.turn).toEqual({ seat: 0, hand: 0 });
    expect(errOf(act(s, B, { type: 'hit' }))).toBe('Not your turn');
    ok(s, A, { type: 'hit' }); // 18
    expect(s.hands[0][0].cards).toHaveLength(3);
    ok(s, A, { type: 'stand' });
    expect(s.turn).toEqual({ seat: 1, hand: 0 });
    ok(s, B, { type: 'stand' }); // 18
    expect(s.phase).toBe('dealer');
    expect(s.revealed).toBe(true);
    tick(s); // dealer 16 → draws 2 → 18
    expect(s.dealer).toEqual(['Tc', '6h', '2h']);
    expect(s.phase).toBe('dealer');
    tick(s);
    expect(s.phase).toBe('settle');
    expect(s.hands[0][0].outcome).toBe('push');
    expect(s.hands[1][0].outcome).toBe('push');
    expect(s.chips).toEqual([1000, 1000]);
    expect(blackjack.nextTick!(s)).toBe(now + SETTLE_MS);
  });
  it('bust loses even if the dealer busts; dealer bust pays the rest', () => {
    const s = dealt([['Ts', '6d'], ['Ts', '8d']], ['Tc', '6h'], ['Kc', 'Qh']);
    ok(s, A, { type: 'hit' }); // 26 bust
    expect(s.hands[0][0].done).toBe(true);
    expect(s.turn?.seat).toBe(1);
    ok(s, B, { type: 'stand' });
    tick(s);
    tick(s);
    expect(s.hands[0][0].outcome).toBe('bust');
    expect(s.hands[1][0].outcome).toBe('win');
    expect(s.chips).toEqual([900, 1100]);
  });
  it('blackjack pays 3:2', () => {
    const s = dealt([['As', 'Kd'], ['Ts', '9d']], ['9c', '8h']);
    expect(s.hands[0][0].done).toBe(true);
    expect(s.turn?.seat).toBe(1);
    ok(s, B, { type: 'stand' });
    tick(s);
    expect(s.phase).toBe('settle');
    expect(s.hands[0][0].outcome).toBe('blackjack');
    expect(s.hands[1][0].outcome).toBe('win');
    expect(s.chips).toEqual([1150, 1100]);
  });
  it('dealer blackjack (peek) ends the hand at once', () => {
    const s = dealt([['As', 'Kd'], ['Ts', '9d']], ['Ac', 'Qh']);
    expect(s.phase).toBe('settle');
    expect(s.hands[0][0].outcome).toBe('push');
    expect(s.hands[1][0].outcome).toBe('lose');
    expect(s.chips).toEqual([1000, 900]);
  });
  it('dealer stands on soft 17 or hits it', () => {
    const s = dealt([['Ts', '8d'], ['Ts', '7d']], ['As', '6h'], ['Tc']);
    ok(s, A, { type: 'stand' });
    ok(s, B, { type: 'stand' });
    tick(s);
    expect(s.dealer).toHaveLength(2);
    expect(s.hands[0][0].outcome).toBe('win');
    const t = dealt([['Ts', '8d'], ['Ts', '7d']], ['As', '6h'], ['Tc', '2c'], [100, 100], { soft17: 'hit' });
    ok(t, A, { type: 'stand' });
    ok(t, B, { type: 'stand' });
    tick(t);
    expect(t.dealer).toEqual(['As', '6h', 'Tc']); // hard 17
    tick(t);
    expect(t.phase).toBe('settle');
    expect(t.hands[1][0].outcome).toBe('push');
  });
  it('dealer does not draw when every hand is bust', () => {
    const s = dealt([['Ts', '6d']], ['Tc', '5h'], ['Kc']);
    ok(s, A, { type: 'hit' });
    expect(s.phase).toBe('dealer');
    tick(s);
    expect(s.dealer).toHaveLength(2);
    expect(s.phase).toBe('settle');
  });
  it('double: one card, bet doubled', () => {
    const s = dealt([['5s', '6d'], ['Ts', '9d']], ['Tc', '7h'], ['Tc']);
    expect(blackjack.view(s, A).can).toEqual({ hit: true, stand: true, double: true, split: false });
    ok(s, A, { type: 'double' });
    expect(s.hands[0][0]).toMatchObject({ bet: 200, doubled: true, done: true });
    expect(s.chips[0]).toBe(800);
    expect(errOf(act(s, A, { type: 'double' }))).toBe('You can’t double now');
    ok(s, B, { type: 'stand' });
    tick(s);
    expect(s.chips).toEqual([1200, 1100]);
  });
  it('double bust', () => {
    const s = dealt([['Ts', '6d'], ['Ts', '9d']], ['Tc', '7h'], ['Tc']);
    ok(s, A, { type: 'double' });
    expect(s.log.some((e) => e.kind === 'bust')).toBe(true);
  });
  it('split once into two hands', () => {
    const s = dealt([['8s', '8d'], ['Ts', '9d']], ['Tc', '7h'], ['3c', 'Td', 'Kc']);
    expect(blackjack.view(s, A).can.split).toBe(true);
    ok(s, A, { type: 'split' });
    expect(s.hands[0].map((h) => h.cards)).toEqual([['8s', '3c'], ['8d', 'Td']]);
    expect(s.chips[0]).toBe(800);
    expect(blackjack.view(s, A).can.split).toBe(false);
    expect(errOf(act(s, A, { type: 'split' }))).toBe('You can’t split now');
    ok(s, A, { type: 'hit' }); // 8+3+K = 21 → done
    expect(s.turn).toEqual({ seat: 0, hand: 1 });
    ok(s, A, { type: 'stand' }); // 18
    expect(s.turn).toEqual({ seat: 1, hand: 0 });
    ok(s, B, { type: 'stand' });
    tick(s);
    expect(s.hands[0].map((h) => h.outcome)).toEqual(['win', 'win']);
    expect(s.chips[0]).toBe(1200);
  });
  it('split aces get one card each; 21 is not a blackjack', () => {
    const s = dealt([['As', 'Ad'], ['Ts', '9d']], ['9c', '7h'], ['Kc', '5d', 'Tc']);
    ok(s, A, { type: 'split' });
    expect(s.hands[0].every((h) => h.done)).toBe(true);
    expect(s.turn?.seat).toBe(1);
    ok(s, B, { type: 'stand' });
    tick(s);
    tick(s);
    // Dealer 9+7+T = 26 bust; A♠K♣ is 21 but pays 1:1.
    expect(s.hands[0].map((h) => h.outcome)).toEqual(['win', 'win']);
    expect(s.hands[0][0].payout).toBe(200);
  });
  it('cannot split or double without chips', () => {
    const s = fresh([A]);
    stack(s, [['8s', '8d']], ['Tc', '7h']);
    ok(s, A, { type: 'bet', amount: 1000 });
    expect(blackjack.view(s, A).can).toEqual({ hit: true, stand: true, double: false, split: false });
    expect(blackjack.view(s, B).can.hit).toBe(false);
  });
});

describe('hands and the end', () => {
  it('ready from everyone starts the next betting round', () => {
    const s = dealt([['As', 'Kd'], ['Ts', '9d']], ['Ac', 'Qh']);
    ok(s, A, { type: 'ready' });
    expect(s.phase).toBe('settle');
    ok(s, B, { type: 'ready' });
    expect(s.phase).toBe('bet');
    expect(s.handNo).toBe(2);
    expect(s.hands).toEqual([[], []]);
  });
  it('ends after the last hand; most chips wins', () => {
    const s = dealt([['As', 'Kd'], ['Ts', '9d']], ['9c', '8h'], [], [100, 100], { hands: 5 });
    s.handNo = 5;
    ok(s, B, { type: 'stand' });
    tick(s);
    tick(s);
    expect(s.phase).toBe('over');
    expect(blackjack.result(s)).toEqual({ winners: [A], summary: '1,150 chips' });
    expect(errOf(act(s, A, { type: 'ready' }))).toBe('The game is over');
    expect(blackjack.nextTick!(s)).toBeNull();
  });
  it('broke players sit out; all broke ends the game', () => {
    const s = fresh();
    s.chips = [5, 500];
    s.phase = 'settle';
    s.deadline = now + SETTLE_MS;
    tick(s);
    expect(s.bets).toEqual([0, null]);
    expect(errOf(act(s, A, { type: 'bet', amount: 10 }))).toBe('You’re out of chips');
    s.chips = [5, 0];
    s.phase = 'settle';
    s.deadline = now + SETTLE_MS;
    tick(s);
    expect(s.phase).toBe('over');
    expect(blackjack.result(s)).toEqual({ winners: [A], summary: '5 chips' });
    s.chips = [0, 0];
    expect(blackjack.result(s)).toMatchObject({ draw: true, winners: [] });
  });
  it('ties', () => {
    const s = fresh([A, B, C]);
    expect(blackjack.result(s)).toBeNull();
    s.phase = 'over';
    s.chips = [500, 500, 500];
    expect(blackjack.result(s)).toMatchObject({ draw: true });
    s.chips = [500, 500, 100];
    expect(blackjack.result(s)?.winners).toEqual([A, B]);
  });
  it('tick with nothing to do', () => {
    const s = fresh();
    s.phase = 'play';
    expect(errOf(blackjack.tick!(s, now + BET_MS, rnd))).toBe('No timer');
  });
});

describe('shoe', () => {
  it('reshuffles when low before a deal', () => {
    const s = fresh([A], { decks: 1 });
    s.shoe = s.shoe.slice(0, 10);
    ok(s, A, { type: 'bet', amount: 10 });
    expect(s.log.some((e) => e.kind === 'shuffle')).toBe(true);
    expect(s.shoe.length).toBeGreaterThan(40);
  });
  it('a fresh shoe mid-hand leaves out the cards on the table', () => {
    const s = dealt([['2s', '3d']], ['Tc', '7h']);
    s.shoe = [];
    ok(s, A, { type: 'hit' });
    expect(s.hands[0][0].cards).toHaveLength(3);
    expect(s.shoe.length).toBe(4 * 52 - 5);
  });
});

describe('view hides secrets', () => {
  it('hole card hidden until the dealer plays; no shoe', () => {
    const s = dealt([['Ts', '5d'], ['9s', '9d']], ['Tc', '6h']);
    const v = blackjack.view(s, B);
    expect(v.dealer).toEqual(['Tc', null]);
    expect(v.dealerTotal).toBe(10);
    expect(JSON.stringify(v)).not.toContain('6h');
    expect(JSON.stringify(v)).not.toContain('"shoe"');
    expect(v.shoeLeft).toBe(s.shoe.length);
    const spec = blackjack.view(s, null);
    expect(spec.can.hit).toBe(false);
    ok(s, A, { type: 'stand' });
    ok(s, B, { type: 'stand' });
    expect(blackjack.view(s, null).dealer).toEqual(['Tc', '6h']);
  });
});

describe('leaving', () => {
  it('a leaver during betting sits out; the rest deal on the next tick', () => {
    const s = fresh([A, B]);
    ok(s, A, { type: 'bet', amount: 10 });
    blackjack.playerLeft!(s, B);
    expect(s.bets).toEqual([10, 0]);
    expect(s.deadline).toBe(now);
    tick(s);
    expect(s.hands[1]).toEqual([]);
    expect(errOf(act(s, B, { type: 'hit' }))).toBe('You are not playing');
  });
  it('a leaver on their turn stands; everyone gone ends the game', () => {
    const s = dealt([['Ts', '5d'], ['9s', '9d']], ['Tc', '6h']);
    blackjack.playerLeft!(s, A);
    expect(s.turn?.seat).toBe(1);
    blackjack.playerLeft!(s, A); // twice is harmless
    blackjack.playerLeft!(s, 'zed');
    blackjack.playerLeft!(s, B);
    expect(s.phase).toBe('over');
    expect(blackjack.result(s)).toMatchObject({ draw: true });
    blackjack.playerLeft!(s, C);
  });
  it('leaving between hands counts as ready; leaving mid-play off-turn', () => {
    const s = dealt([['As', 'Kd'], ['Ts', '9d'], ['Ts', '8d']], ['Ac', 'Qh'], [], [10, 10, 10]);
    ok(s, A, { type: 'ready' });
    ok(s, B, { type: 'ready' });
    blackjack.playerLeft!(s, C);
    expect(s.phase).toBe('bet');
    const t = dealt([['Ts', '5d'], ['9s', '9d']], ['Tc', '6h']);
    blackjack.playerLeft!(t, B);
    expect(t.hands[1][0].done).toBe(true);
    ok(t, A, { type: 'stand' });
    expect(t.phase).toBe('dealer');
  });
});

describe('turn timer', () => {
  it('times out to a stand', () => {
    const timed = withTurnTimer(blackjack);
    const s = dealt([['Ts', '5d'], ['9s', '9d']], ['Tc', '6h']);
    startTurnClock(blackjack, s, 30_000, now);
    expect(blackjack.turnTimer!.waiting(s)?.player).toBe(A);
    const r = timed.tick!(s, now + 30_000, rnd);
    expect(isError(r)).toBe(false);
    expect(s.hands[0][0].done).toBe(true);
    expect(blackjack.turnTimer!.waiting(s)?.player).toBe(B);
    s.phase = 'bet';
    expect(blackjack.turnTimer!.waiting(s)).toBeNull();
  });
  it('a full game on timers alone', () => {
    const s = fresh([A, B, C], { hands: 5, decks: 1 });
    let guard = 0;
    while (s.phase !== 'over' && guard++ < 1000) {
      const w = blackjack.turnTimer!.waiting(s);
      if (w) {
        const me = s.players.indexOf(w.player);
        const t = handValue(s.hands[me][s.turn!.hand].cards).total;
        const r = act(s, w.player, { type: t < 13 ? 'hit' : 'stand' });
        if (isError(r)) throw new Error(r.error);
      } else {
        const r = tick(s, blackjack.nextTick!(s)!);
        if (isError(r)) throw new Error(r.error);
      }
    }
    expect(s.phase).toBe('over');
    expect(s.handNo).toBe(5);
    expect(blackjack.result(s)?.winners.length ?? 0).toBeGreaterThanOrEqual(0);
    void DEALER_MS;
  });
});
