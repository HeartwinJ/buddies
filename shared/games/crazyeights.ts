import type { GameModule, GameResult, PlayerId } from './types.ts';
import { SUITS, deal, isCard, rankOf, shuffle, shuffledDeck, suitOf, type Card, type Suit } from './cards.ts';

/**
 * Crazy Eights for 2–6 players (traditional shedding game, standard 52-card deck).
 * Deal 7 cards each with 2 players, 5 with more. The rest is the stock; its top card starts the discard pile
 * (an 8 is buried back in the stock first). On your turn play a card that matches the top card's suit or
 * rank; 8s are wild — play one on anything and name the suit to follow. If you can't (or don't want to)
 * play, draw from the stock. When the stock runs out, the discard pile (all but its top card) is shuffled
 * into a new stock. The first player to empty their hand wins the round.
 *
 * Lobby options:
 * - "Drawing": 'until' (default) — keep drawing one at a time until you can play (you can't pass while you
 *   could still draw); 'one' — draw one card, then play or pass.
 * - "Game length": one round, or rounds until someone reaches 100 points. The round winner scores the
 *   cards left in the other hands: 8 = 50, K/Q/J/10 = 10, A = 1, other cards their number.
 * If nobody can play or draw (every card is in a hand) and everyone passes in a row, the round is blocked:
 * the lowest hand wins it (a tie means nobody scores).
 *
 * Hidden information: view() shows only your own hand; the stock order and the card someone drew are never
 * shown to others.
 */

export const ROUND_END_MS = 15_000;
/** Deadlines need wall-clock time inside action(); tests may replace `clock.now`. */
export const clock = { now: () => Date.now() };

export const cardPoints = (c: Card) => {
  const r = rankOf(c);
  if (r === '8') return 50;
  if (r === 'A') return 1;
  if (r === 'T' || r === 'J' || r === 'Q' || r === 'K') return 10;
  return Number(r);
};
export const handPoints = (h: Card[]) => h.reduce((a, c) => a + cardPoints(c), 0);

export type EightsLog =
  | { seq: number; kind: 'play'; by: number; card: Card; suit?: Suit }
  /** card is only shown to the drawer. */
  | { seq: number; kind: 'draw'; by: number; card: Card | null }
  | { seq: number; kind: 'pass'; by: number }
  | { seq: number; kind: 'reshuffle'; n: number }
  | { seq: number; kind: 'out'; by: number }
  | { seq: number; kind: 'blocked' }
  /** Marks the start of a round: what follows it is that round's play. */
  | { seq: number; kind: 'round'; round: number };

export interface RoundResult {
  /** Round winner, or null when a blocked round was tied. */
  winner: number | null;
  points: number;
  blocked: boolean;
  /** Everyone's hand at the end of the round (public once the round is over). */
  hands: Card[][];
}

export interface EightsState {
  players: PlayerId[];
  rules: { draw: 'until' | 'one'; target: number };
  phase: 'play' | 'roundEnd' | 'over';
  round: number;
  hands: Card[][];
  stock: Card[];
  /** Bottom … top. */
  discard: Card[];
  /** Suit to follow (the top card's, or the one named with an 8). */
  suit: Suit;
  turn: number;
  /** Counts turns, so the turn timer restarts per turn (not per draw). */
  turnNo: number;
  /** Cards drawn by the current player this turn. */
  drawn: number;
  /** Consecutive passes (a full lap of passes with nothing to draw blocks the round). */
  passes: number;
  scores: number[];
  last: RoundResult | null;
  deadline: number | null;
  ready: boolean[];
  log: EightsLog[];
  seq: number;
}

export type EightsAction =
  | { type: 'play'; card: Card; suit?: Suit }
  | { type: 'draw' }
  | { type: 'pass' }
  | { type: 'ready' };

export interface EightsView {
  players: PlayerId[];
  rules: EightsState['rules'];
  phase: EightsState['phase'];
  round: number;
  hand: Card[] | null;
  handCounts: number[];
  stockCount: number;
  /** Top few discards, bottom … top. */
  discardTop: Card[];
  discardCount: number;
  suit: Suit;
  turn: number;
  drawn: number;
  /** What you may do right now (null when it isn't your turn). */
  can: { draw: boolean; pass: boolean } | null;
  scores: number[];
  last: RoundResult | null;
  deadline: number | null;
  ready: boolean[];
  log: EightsLog[];
  seq: number;
}

const LOG_MAX = 40;
type NoSeq<T> = T extends unknown ? Omit<T, 'seq'> : never;

function push(s: EightsState, e: NoSeq<EightsLog>) {
  s.log.push({ ...(e as EightsLog), seq: ++s.seq });
  if (s.log.length > LOG_MAX) s.log.splice(0, s.log.length - LOG_MAX);
}

/** Can `card` go on the pile right now? */
export function playable(s: Pick<EightsState, 'discard' | 'suit'>, card: Card): boolean {
  const t = s.discard[s.discard.length - 1];
  return rankOf(card) === '8' || suitOf(card) === s.suit || (!!t && rankOf(card) === rankOf(t));
}

/** Cards could be drawn (the stock, or a discard pile that can be reshuffled into one). */
const canDrawAny = (s: EightsState) => s.stock.length > 0 || s.discard.length > 1;

function canDraw(s: EightsState): boolean {
  if (!canDrawAny(s)) return false;
  return s.rules.draw === 'until' || s.drawn === 0;
}

function canPass(s: EightsState): boolean {
  const hasPlay = s.hands[s.turn].some((c) => playable(s, c));
  if (s.rules.draw === 'one') return s.drawn > 0 || !canDrawAny(s);
  return !hasPlay && !canDrawAny(s);
}

function nextTurn(s: EightsState) {
  s.turn = (s.turn + 1) % s.players.length;
  s.turnNo++;
  s.drawn = 0;
}

function startRound(s: EightsState, random: () => number) {
  s.round++;
  push(s, { kind: 'round', round: s.round });
  const n = s.players.length;
  const stock = shuffledDeck(random);
  s.hands = deal(stock, n, n === 2 ? 7 : 5);
  // Never start on an 8: bury it in the stock and turn the next card.
  let first = stock.pop()!;
  while (rankOf(first) === '8') {
    stock.splice(Math.min(stock.length, Math.floor(random() * stock.length)), 0, first);
    first = stock.pop()!;
  }
  s.stock = stock;
  s.discard = [first];
  s.suit = suitOf(first);
  s.phase = 'play';
  s.turn = (s.round - 1) % n;
  s.turnNo++;
  s.drawn = 0;
  s.passes = 0;
  s.deadline = null;
  s.ready = s.players.map(() => false);
}

function endRound(s: EightsState, winner: number | null, blocked: boolean) {
  const points = winner == null ? 0 : s.hands.reduce((a, h, i) => (i === winner ? a : a + handPoints(h)), 0);
  if (winner != null) s.scores[winner] += points;
  s.last = { winner, points, blocked, hands: s.hands.map((h) => [...h]) };
  const done = s.rules.target === 0 || s.scores.some((x) => x >= s.rules.target);
  if (done) {
    s.phase = 'over';
    s.deadline = null;
  } else {
    s.phase = 'roundEnd';
    s.deadline = clock.now() + ROUND_END_MS;
    s.ready = s.players.map(() => false);
  }
}

function drawOne(s: EightsState, random: () => number): Card | null {
  if (!s.stock.length && s.discard.length > 1) {
    const t = s.discard.pop()!;
    s.stock = shuffle(s.discard, random);
    s.discard = [t];
    push(s, { kind: 'reshuffle', n: s.stock.length });
  }
  const c = s.stock.pop() ?? null;
  if (c) s.hands[s.turn].push(c);
  return c;
}

const target = (v: unknown) => (Number(v) === 100 ? 100 : 0);

export const crazyeights: GameModule<EightsState, EightsAction, EightsView> = {
  meta: {
    id: 'crazyeights',
    name: 'Crazy Eights',
    description: 'Match the suit or rank, play wild 8s, and empty your hand first.',
    icon: '🎴',
    minPlayers: 2,
    maxPlayers: 6,
    options: [
      {
        key: 'draw',
        label: 'Drawing',
        type: 'select',
        choices: [
          { value: 'until', label: 'Draw until you can play' },
          { value: 'one', label: 'Draw one, then play or pass' },
        ],
        default: 'until',
      },
      {
        key: 'target',
        label: 'Game length',
        type: 'select',
        choices: [
          { value: 0, label: 'One round' },
          { value: 100, label: 'First to 100 points' },
        ],
        default: 0,
      },
    ],
  },

  setup({ players, options, random }) {
    const s: EightsState = {
      players: [...players],
      rules: { draw: options.draw === 'one' ? 'one' : 'until', target: target(options.target) },
      phase: 'play',
      round: 0,
      hands: [],
      stock: [],
      discard: [],
      suit: 'c',
      turn: 0,
      turnNo: 0,
      drawn: 0,
      passes: 0,
      scores: players.map(() => 0),
      last: null,
      deadline: null,
      ready: players.map(() => false),
      log: [],
      seq: 0,
    };
    startRound(s, random);
    return s;
  },

  action(s, playerId, a, random) {
    if (s.phase === 'over') return { error: 'The game is over' };
    const me = s.players.indexOf(playerId);
    if (me < 0) return { error: 'You are not playing' };
    if (a?.type === 'ready') {
      if (s.phase !== 'roundEnd') return { error: 'Not between rounds' };
      s.ready[me] = true;
      if (s.ready.every(Boolean)) startRound(s, random);
      return { state: s };
    }
    if (a?.type !== 'play' && a?.type !== 'draw' && a?.type !== 'pass') return { error: 'Unknown action' };
    if (s.phase !== 'play') return { error: 'Not playing now' };
    if (me !== s.turn) return { error: 'Not your turn' };
    const hand = s.hands[me];
    switch (a.type) {
      case 'play': {
        const card = a.card;
        if (!isCard(card) || !hand.includes(card)) return { error: 'You don’t hold that card' };
        if (!playable(s, card)) return { error: 'Match the suit or the rank (or play an 8)' };
        const eight = rankOf(card) === '8';
        let suit = suitOf(card);
        if (eight) {
          if (a.suit !== undefined && !SUITS.includes(a.suit)) return { error: 'Pick a suit' };
          if (a.suit === undefined && hand.length > 1) return { error: 'Name a suit for your 8' };
          suit = a.suit ?? suit;
        }
        hand.splice(hand.indexOf(card), 1);
        s.discard.push(card);
        s.suit = suit;
        s.passes = 0;
        push(s, eight ? { kind: 'play', by: me, card, suit } : { kind: 'play', by: me, card });
        if (hand.length === 0) {
          push(s, { kind: 'out', by: me });
          endRound(s, me, false);
          return { state: s };
        }
        nextTurn(s);
        return { state: s };
      }
      case 'draw': {
        if (!canDrawAny(s)) return { error: 'There is nothing left to draw' };
        if (!canDraw(s)) return { error: 'You already drew — play or pass' };
        const c = drawOne(s, random);
        s.drawn++;
        s.passes = 0;
        push(s, { kind: 'draw', by: me, card: c });
        return { state: s };
      }
      case 'pass': {
        if (!canPass(s)) {
          return { error: s.rules.draw === 'one' ? 'Draw a card first' : hand.some((c) => playable(s, c)) ? 'You have a card you can play' : 'Draw until you can play' };
        }
        push(s, { kind: 'pass', by: me });
        s.passes++;
        if (s.passes >= s.players.length && !canDrawAny(s)) {
          // Nobody can move: lowest hand wins.
          const pts = s.hands.map(handPoints);
          const low = Math.min(...pts);
          const lows = pts.map((p, i) => (p === low ? i : -1)).filter((i) => i >= 0);
          push(s, { kind: 'blocked' });
          endRound(s, lows.length === 1 ? lows[0] : null, true);
          return { state: s };
        }
        nextTurn(s);
        return { state: s };
      }
    }
  },

  nextTick(s) {
    return s.phase === 'roundEnd' ? s.deadline : null;
  },

  tick(s, now, random) {
    if (s.phase !== 'roundEnd' || s.deadline == null || now < s.deadline - 50) return { error: 'No timer' };
    startRound(s, random);
    return { state: s };
  },

  view(s, playerId) {
    const me = playerId ? s.players.indexOf(playerId) : -1;
    const mine = me >= 0 && s.phase === 'play' && s.turn === me;
    return {
      players: s.players,
      rules: s.rules,
      phase: s.phase,
      round: s.round,
      hand: me >= 0 ? s.hands[me] : null,
      handCounts: s.hands.map((h) => h.length),
      stockCount: s.stock.length,
      discardTop: s.discard.slice(-4),
      discardCount: s.discard.length,
      suit: s.suit,
      turn: s.turn,
      drawn: s.drawn,
      can: mine ? { draw: canDraw(s), pass: canPass(s) } : null,
      scores: s.scores,
      last: s.last,
      deadline: s.deadline,
      ready: s.ready,
      log: s.log.map((e) => (e.kind === 'draw' && e.by !== me && e.card ? { ...e, card: null } : e)),
      seq: s.seq,
    };
  },

  result(s): GameResult | null {
    if (s.phase !== 'over') return null;
    if (s.rules.target === 0) {
      const w = s.last?.winner;
      if (w == null) return { winners: [], draw: true, summary: 'Blocked — a tie for the lowest hand' };
      return { winners: [s.players[w]], summary: s.last!.blocked ? 'Lowest hand when the game was blocked' : 'Emptied their hand first' };
    }
    const best = Math.max(...s.scores);
    const winners = s.players.filter((_, i) => s.scores[i] === best);
    return { winners, summary: `${best} points` };
  },

  // Optional turn timer (turntimer.ts): out of time → play a legal card (saving 8s for last), else draw
  // (and play what you drew if you can), else pass.
  turnTimer: {
    waiting: (s) => (s.phase === 'play' ? { player: s.players[s.turn], key: `${s.round}:${s.turnNo}` } : null),
    timeout(s, pid, random) {
      const me = s.players.indexOf(pid);
      for (let guard = 0; guard < 60; guard++) {
        const move = autoMove(s, me);
        const r = crazyeights.action(s, pid, move, random);
        if ('error' in r || move.type !== 'draw' || s.turn !== me || s.phase !== 'play') return r;
      }
      return crazyeights.action(s, pid, { type: 'pass' }, random);
    },
  },
};

/** The default move for the current player: a legal non-8, else an 8 (naming the suit held most), else draw, else pass. */
export function autoMove(s: EightsState, me: number): EightsAction {
  const hand = s.hands[me];
  const plain = hand.filter((c) => rankOf(c) !== '8' && playable(s, c));
  if (plain.length) {
    // Shed the most valuable matching card.
    const card = [...plain].sort((a, b) => cardPoints(b) - cardPoints(a))[0];
    return { type: 'play', card };
  }
  const eight = hand.find((c) => rankOf(c) === '8');
  if (eight) {
    const rest = hand.filter((c) => c !== eight);
    const counts = SUITS.map((x) => rest.filter((c) => suitOf(c) === x).length);
    const suit = SUITS[counts.indexOf(Math.max(...counts))];
    return { type: 'play', card: eight, suit };
  }
  if (canDraw(s)) return { type: 'draw' };
  return { type: 'pass' };
}
