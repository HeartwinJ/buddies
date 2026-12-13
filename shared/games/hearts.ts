import type { GameModule, GameResult, PlayerId } from './types.ts';
import { deal, newDeck, rankValue, removeCards, shuffle, suitOf, validCardList, type Card, type Suit } from './cards.ts';

/**
 * Hearts: a trick-taking game for 3–4 players where you want to take as few points as possible.
 * With 4 players each gets 13 cards; with 3 players the 2♦ is removed and each gets 17.
 *
 * Every hand starts with a pass of 3 cards, rotating left → right → across → hold (3 players: left → right
 * → hold). Passing is simultaneous: everyone picks, and the cards only move once all have chosen.
 * The holder of the 2♣ leads it to the first trick. You must follow the suit led if you can; otherwise you
 * may play anything — except that on the first trick you may not play a heart or the Q♠ unless you have
 * nothing else. Hearts can't be led until one has been played on an earlier trick ("broken"), unless you
 * hold only hearts. The highest card of the suit led wins the trick and leads the next one.
 *
 * Scoring: each heart taken is 1 point, the Q♠ is 13. Take all 26 ("shoot the moon") and everyone else
 * gets 26 instead. The game ends when someone reaches the target (50 or 100); the lowest score wins.
 *
 * Hidden information: view() shows only your own hand and your own pass; the deck is never sent.
 */

export type PassDir = 'left' | 'right' | 'across' | 'hold';
export const PASS_ROTATION: Record<number, PassDir[]> = {
  3: ['left', 'right', 'hold'],
  4: ['left', 'right', 'across', 'hold'],
};
export const QUEEN = 'Qs';
export const MOON = 26;
/** How long a finished trick stays on the table before it is cleared. */
export const TRICK_MS = 1_700;
/** Pause between hands (score table) before the next deal, unless everyone is ready earlier. */
export const HAND_END_MS = 20_000;

/** Deadlines need wall-clock time inside action(); tests may replace `clock.now`. */
export const clock = { now: () => Date.now() };

export interface TrickPlay {
  by: number;
  card: Card;
}

export interface HandRecord {
  /** Points taken in that hand (before the moon adjustment). */
  taken: number[];
  /** Points actually scored (after shooting the moon). */
  scored: number[];
  moon: number | null;
}

export interface HeartsState {
  players: PlayerId[];
  target: number;
  /** Hands dealt so far (1-based number of the current hand). */
  hand: number;
  phase: 'pass' | 'play' | 'handEnd' | 'over';
  passDir: PassDir;
  hands: Card[][];
  /** Cards each seat chose to pass (null until chosen). */
  passes: (Card[] | null)[];
  /** Cards each seat received in this hand's pass (empty on a hold hand). */
  received: Card[][];
  trick: TrickPlay[];
  /** The last completed trick and who took it. */
  lastTrick: { plays: TrickPlay[]; winner: number } | null;
  turn: number;
  tricksPlayed: number;
  heartsBroken: boolean;
  /** Points taken so far in this hand. */
  points: number[];
  /** Tricks taken so far in this hand. */
  tricks: number[];
  /** Who took the Q♠ this hand. */
  queen: number | null;
  scores: number[];
  history: HandRecord[];
  /** While a completed trick is shown on the table: when it is cleared. */
  pauseUntil: number | null;
  /** Between hands: when the next one is dealt. */
  deadline: number | null;
  ready: boolean[];
  seq: number;
}

export type HeartsAction = { type: 'pass'; cards: Card[] } | { type: 'play'; card: Card } | { type: 'ready' };

export interface HeartsView {
  players: PlayerId[];
  target: number;
  hand: number;
  phase: HeartsState['phase'];
  passDir: PassDir;
  /** Your hand (null for spectators). */
  cards: Card[] | null;
  handCounts: number[];
  /** Who has chosen their pass. */
  passed: boolean[];
  /** Your chosen pass, if any. */
  myPass: Card[] | null;
  /** Cards you received this hand (shown until the first trick is over). */
  myReceived: Card[];
  trick: TrickPlay[];
  lastTrick: HeartsState['lastTrick'];
  turn: number;
  tricksPlayed: number;
  heartsBroken: boolean;
  points: number[];
  tricks: number[];
  queen: number | null;
  scores: number[];
  history: HandRecord[];
  paused: boolean;
  deadline: number | null;
  ready: boolean[];
  /** Cards you may play right now (empty when it isn't your turn). */
  legal: Card[];
  seq: number;
}

const isHeart = (c: Card) => suitOf(c) === 'h';
export const cardPoints = (c: Card) => (isHeart(c) ? 1 : c === QUEEN ? 13 : 0);
/** Sort for display: clubs, diamonds, spades, hearts; low to high. */
const SUIT_ORDER: Suit[] = ['c', 'd', 's', 'h'];
export const sortHearts = (cards: Card[]) =>
  [...cards].sort((a, b) => SUIT_ORDER.indexOf(suitOf(a)) - SUIT_ORDER.indexOf(suitOf(b)) || rankValue(a[0]) - rankValue(b[0]));

/** Seat that `from` passes to. */
export function passTarget(dir: PassDir, from: number, n: number): number {
  if (dir === 'left') return (from + 1) % n;
  if (dir === 'right') return (from - 1 + n) % n;
  if (dir === 'across') return (from + 2) % n;
  return from;
}

export function passDirFor(handNo: number, n: number): PassDir {
  const rot = PASS_ROTATION[n] ?? PASS_ROTATION[4];
  return rot[(handNo - 1) % rot.length];
}

/** Cards `seat` may legally play now (state must be in the play phase). */
export function legalCards(s: Pick<HeartsState, 'hands' | 'trick' | 'tricksPlayed' | 'heartsBroken'>, seat: number): Card[] {
  const hand = s.hands[seat] ?? [];
  if (!hand.length) return [];
  const first = s.tricksPlayed === 0;
  if (s.trick.length === 0) {
    if (first && hand.includes('2c')) return ['2c'];
    if (!s.heartsBroken) {
      const nonHearts = hand.filter((c) => !isHeart(c));
      if (nonHearts.length) return nonHearts;
    }
    return [...hand];
  }
  const led = suitOf(s.trick[0].card);
  const follow = hand.filter((c) => suitOf(c) === led);
  if (follow.length) return follow;
  if (first) {
    const clean = hand.filter((c) => cardPoints(c) === 0);
    if (clean.length) return clean;
  }
  return [...hand];
}

/** Seat that wins a complete trick: highest card of the suit led. */
export function trickWinner(trick: TrickPlay[]): number {
  const led = suitOf(trick[0].card);
  let best = trick[0];
  for (const p of trick) if (suitOf(p.card) === led && rankValue(p.card[0]) > rankValue(best.card[0])) best = p;
  return best.by;
}

function startHand(s: HeartsState, random: () => number) {
  s.hand++;
  const n = s.players.length;
  const deck = newDeck().filter((c) => !(n === 3 && c === '2d'));
  shuffle(deck, random);
  s.hands = deal(deck, n, 'all').map(sortHearts);
  s.passDir = passDirFor(s.hand, n);
  s.passes = Array(n).fill(null);
  s.received = Array.from({ length: n }, () => []);
  s.trick = [];
  s.lastTrick = null;
  s.tricksPlayed = 0;
  s.heartsBroken = false;
  s.points = Array(n).fill(0);
  s.tricks = Array(n).fill(0);
  s.queen = null;
  s.pauseUntil = null;
  s.deadline = null;
  s.ready = Array(n).fill(false);
  if (s.passDir === 'hold') startPlay(s);
  else s.phase = 'pass';
}

function startPlay(s: HeartsState) {
  s.phase = 'play';
  s.turn = Math.max(0, s.hands.findIndex((h) => h.includes('2c')));
}

function doPasses(s: HeartsState) {
  const n = s.players.length;
  for (let i = 0; i < n; i++) removeCards(s.hands[i], s.passes[i]!);
  for (let i = 0; i < n; i++) {
    const to = passTarget(s.passDir, i, n);
    s.hands[to].push(...s.passes[i]!);
    s.received[to] = [...s.passes[i]!];
  }
  s.hands = s.hands.map(sortHearts);
  startPlay(s);
}

function endHand(s: HeartsState, now: number) {
  const n = s.players.length;
  const taken = [...s.points];
  const moon = taken.findIndex((p) => p === MOON);
  const scored = moon >= 0 ? taken.map((_, i) => (i === moon ? 0 : MOON)) : taken;
  scored.forEach((p, i) => (s.scores[i] += p));
  s.history.push({ taken, scored, moon: moon >= 0 ? moon : null });
  s.ready = Array(n).fill(false);
  if (s.scores.some((x) => x >= s.target)) {
    s.phase = 'over';
    s.deadline = null;
  } else {
    s.phase = 'handEnd';
    s.deadline = now + HAND_END_MS;
  }
}

/** Clears a completed trick: the winner takes the points and leads; the hand may end. */
function collectTrick(s: HeartsState, now: number) {
  const winner = trickWinner(s.trick);
  for (const p of s.trick) s.points[winner] += cardPoints(p.card);
  s.tricks[winner]++;
  if (s.trick.some((p) => p.card === QUEEN)) s.queen = winner;
  s.lastTrick = { plays: s.trick, winner };
  s.trick = [];
  s.tricksPlayed++;
  s.turn = winner;
  s.pauseUntil = null;
  if (s.hands.every((h) => h.length === 0)) endHand(s, now);
}

/** The 3 highest cards of a hand (by rank; Q♠ and high hearts go first). */
export function highestThree(hand: Card[]): Card[] {
  const danger = (c: Card) => rankValue(c[0]) * 10 + (c === QUEEN ? 5 : isHeart(c) ? 3 : suitOf(c) === 's' ? 2 : 0);
  return [...hand].sort((a, b) => danger(b) - danger(a)).slice(0, 3);
}

/** The lowest card among `cards` (by rank; on ties prefer clubs, diamonds, spades, hearts). */
export function lowestCard(cards: Card[]): Card {
  return [...cards].sort((a, b) => rankValue(a[0]) - rankValue(b[0]) || SUIT_ORDER.indexOf(suitOf(a)) - SUIT_ORDER.indexOf(suitOf(b)))[0];
}

export const hearts: GameModule<HeartsState, HeartsAction, HeartsView> = {
  meta: {
    id: 'hearts',
    name: 'Hearts',
    description: 'Dodge the hearts and the Queen of Spades — or shoot the moon.',
    icon: '♥️',
    minPlayers: 3,
    maxPlayers: 4,
    options: [
      {
        key: 'target',
        label: 'Play to',
        type: 'select',
        choices: [
          { value: 50, label: '50 points' },
          { value: 100, label: '100 points' },
        ],
        default: 100,
      },
    ],
  },

  setup({ players, options, random }) {
    const n = players.length;
    const s: HeartsState = {
      players: [...players],
      target: Number(options.target) === 50 ? 50 : 100,
      hand: 0,
      phase: 'pass',
      passDir: 'left',
      hands: [],
      passes: [],
      received: [],
      trick: [],
      lastTrick: null,
      turn: 0,
      tricksPlayed: 0,
      heartsBroken: false,
      points: Array(n).fill(0),
      tricks: Array(n).fill(0),
      queen: null,
      scores: Array(n).fill(0),
      history: [],
      pauseUntil: null,
      deadline: null,
      ready: Array(n).fill(false),
      seq: 0,
    };
    startHand(s, random);
    return s;
  },

  action(s, playerId, a, random) {
    if (s.phase === 'over') return { error: 'The game is over' };
    const me = s.players.indexOf(playerId);
    if (me < 0) return { error: 'You are not playing' };
    switch (a?.type) {
      case 'pass': {
        if (s.phase !== 'pass') return { error: 'Not passing now' };
        if (s.passes[me]) return { error: 'You already passed' };
        if (!validCardList(a.cards, 3, 3)) return { error: 'Pick 3 cards to pass' };
        if (!a.cards.every((c) => s.hands[me].includes(c))) return { error: 'You don’t hold those cards' };
        s.passes[me] = [...a.cards];
        s.seq++;
        if (s.passes.every(Boolean)) doPasses(s);
        return { state: s };
      }
      case 'play': {
        if (s.phase !== 'play') return { error: 'Not playing now' };
        if (s.pauseUntil != null) return { error: 'Wait for the trick to be cleared' };
        if (me !== s.turn) return { error: 'Not your turn' };
        if (typeof a.card !== 'string' || !s.hands[me].includes(a.card)) return { error: 'You don’t hold that card' };
        if (!legalCards(s, me).includes(a.card)) {
          if (s.trick.length && s.hands[me].some((c) => suitOf(c) === suitOf(s.trick[0].card))) return { error: 'You must follow suit' };
          if (s.tricksPlayed === 0 && s.trick.length === 0) return { error: 'Lead the 2♣' };
          if (s.tricksPlayed === 0) return { error: 'No points on the first trick' };
          return { error: 'Hearts aren’t broken yet' };
        }
        removeCards(s.hands[me], [a.card]);
        s.trick.push({ by: me, card: a.card });
        if (isHeart(a.card)) s.heartsBroken = true;
        s.seq++;
        if (s.trick.length === s.players.length) s.pauseUntil = clock.now() + TRICK_MS;
        else s.turn = (me + 1) % s.players.length;
        return { state: s };
      }
      case 'ready': {
        if (s.phase !== 'handEnd') return { error: 'Not between hands' };
        s.ready[me] = true;
        if (s.ready.every(Boolean)) startHand(s, random);
        return { state: s };
      }
    }
    return { error: 'Unknown action' };
  },

  nextTick(s) {
    if (s.phase === 'play') return s.pauseUntil;
    if (s.phase === 'handEnd') return s.deadline;
    return null;
  },

  tick(s, now, random) {
    if (s.phase === 'play' && s.pauseUntil != null && now >= s.pauseUntil - 50) {
      collectTrick(s, now);
      return { state: s };
    }
    if (s.phase === 'handEnd' && s.deadline != null && now >= s.deadline - 50) {
      startHand(s, random);
      return { state: s };
    }
    return { error: 'No timer' };
  },

  view(s, playerId) {
    const me = playerId ? s.players.indexOf(playerId) : -1;
    const myTurn = me >= 0 && s.phase === 'play' && s.pauseUntil == null && s.turn === me;
    return {
      players: s.players,
      target: s.target,
      hand: s.hand,
      phase: s.phase,
      passDir: s.passDir,
      cards: me >= 0 ? sortHearts(s.hands[me]) : null,
      handCounts: s.hands.map((h) => h.length),
      passed: s.passes.map(Boolean),
      myPass: me >= 0 ? s.passes[me] : null,
      myReceived: me >= 0 && s.tricksPlayed === 0 ? s.received[me] : [],
      trick: s.trick,
      lastTrick: s.lastTrick,
      turn: s.turn,
      tricksPlayed: s.tricksPlayed,
      heartsBroken: s.heartsBroken,
      points: s.points,
      tricks: s.tricks,
      queen: s.queen,
      scores: s.scores,
      history: s.history,
      paused: s.pauseUntil != null,
      deadline: s.deadline,
      ready: s.ready,
      legal: myTurn ? legalCards(s, me) : [],
      seq: s.seq,
    };
  },

  result(s): GameResult | null {
    if (s.phase !== 'over') return null;
    const low = Math.min(...s.scores);
    const winners = s.players.filter((_, i) => s.scores[i] === low);
    if (winners.length === s.players.length) return { winners: [], draw: true, summary: `Everyone tied on ${low} points` };
    return { winners, summary: `Lowest score: ${low} point${low === 1 ? '' : 's'}` };
  },

  // Optional turn timer: out of time → pass your 3 highest cards, or play your lowest legal card.
  turnTimer: {
    waiting(s) {
      if (s.phase === 'pass') {
        const i = s.passes.findIndex((p) => !p);
        return i >= 0 ? { player: s.players[i], key: `pass:${s.hand}` } : null;
      }
      if (s.phase === 'play' && s.pauseUntil == null) return { player: s.players[s.turn], key: `${s.hand}:${s.seq}` };
      return null;
    },
    timeout(s, pid, random) {
      const me = s.players.indexOf(pid);
      if (s.phase === 'pass') return hearts.action(s, pid, { type: 'pass', cards: highestThree(s.hands[me]) }, random);
      const legal = legalCards(s, me);
      return legal.length ? hearts.action(s, pid, { type: 'play', card: lowestCard(legal) }, random) : { error: 'No cards' };
    },
  },
};
