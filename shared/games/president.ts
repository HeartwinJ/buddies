import type { GameModule, GameResult, PlayerId } from './types.ts';
import { deal, rankOf, removeCards, shuffledDeck, sortCards, validCardList, type Card, type Rank } from './cards.ts';

/**
 * President (also known as "Asshole" or "Scum"): a climbing / shedding game for 3–7 players.
 * The whole deck is dealt. Ranks run 3 (low) … K, A, 2 (high); suits don't matter.
 * The leader plays a single, pair, triple or four of a kind. Going round, each player must beat it with the
 * same number of cards of a higher rank, or pass — a pass sits you out until the trick is won. When everyone
 * else has passed, the last player to play wins the trick and leads the next one (if they're out of cards,
 * the next player still in leads). Get rid of all your cards to finish.
 *
 * Finishing order gives the roles: President, Vice-President, Citizens, Vice-Scum, Scum (3 players: just
 * President, Citizen, Scum). Points per round: (players − 1) for the President down to 0 for the Scum.
 * From round 2 the Scum gives their 2 best cards to the President, who gives back any 2; the Vice-Scum and
 * Vice-President swap 1 the same way (with 3 players the President and Scum swap 1). The Scum leads round 2+;
 * round 1 is led by whoever holds the 3♣. Most points after the last round wins.
 *
 * Optional variants (lobby options, off by default):
 * - "2s clear the pile": playing a 2 (or a matching set of 2s) ends the trick at once and the same player
 *   leads again.
 * - "Four of a kind is a bomb": four of a kind can be played on anything (any count, any rank, or as a lead)
 *   and ends the trick at once; the bomber leads again.
 * If the player who cleared the pile has just gone out, the next player still in leads.
 *
 * Hidden information: view() shows only your own hand; swapped cards are seen only by the two players
 * swapping.
 */

export const ORDER = ['3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A', '2'] as const;
export const presValue = (r: Rank | string) => ORDER.indexOf(r as (typeof ORDER)[number]);
export const sortPres = (cards: Card[]) => sortCards(cards, ORDER);

export const SWAP_MS = 45_000;
export const ROUND_END_MS = 12_000;

/** Deadlines need wall-clock time inside action(); tests may replace `clock.now`. */
export const clock = { now: () => Date.now() };

export type Role = 'president' | 'vice' | 'citizen' | 'viceScum' | 'scum';
export const ROLE_NAME: Record<Role, string> = {
  president: 'President',
  vice: 'Vice-President',
  citizen: 'Citizen',
  viceScum: 'Vice-Scum',
  scum: 'Scum',
};

export interface Swap {
  /** Lower role: gives their best cards automatically. */
  low: number;
  /** Higher role: chooses which cards to give back. */
  high: number;
  count: number;
  fromLow: Card[];
  fromHigh: Card[] | null;
}

export interface Play {
  by: number;
  cards: Card[];
}

export type PresLog =
  | { seq: number; kind: 'play'; by: number; cards: Card[] }
  | { seq: number; kind: 'pass'; by: number }
  /** `clear` is set when a 2 or a bomb ended the trick early. */
  | { seq: number; kind: 'trick'; by: number; clear?: 'two' | 'bomb' }
  | { seq: number; kind: 'out'; by: number; place: number }
  /** A new round was dealt (marks where its entries start). */
  | { seq: number; kind: 'round'; round: number };

/** Optional house rules. */
export interface PresRules {
  twosClear: boolean;
  bombs: boolean;
}

export interface PresState {
  players: PlayerId[];
  rounds: number;
  rules: PresRules;
  round: number;
  phase: 'swap' | 'play' | 'roundEnd' | 'over';
  deadline: number | null;
  hands: Card[][];
  /** Plays in the current trick, oldest first; the last one is the one to beat. */
  pile: Play[];
  passed: boolean[];
  turn: number;
  /** Seats in finishing order this round. */
  finished: number[];
  /** Roles from the last finished round (by seat), null in round 1. */
  roles: Role[] | null;
  scores: number[];
  swaps: Swap[];
  ready: boolean[];
  log: PresLog[];
  seq: number;
}

export type PresAction = { type: 'play'; cards: Card[] } | { type: 'pass' } | { type: 'give'; cards: Card[] } | { type: 'ready' };

export interface PresView {
  players: PlayerId[];
  rounds: number;
  rules: PresRules;
  round: number;
  phase: PresState['phase'];
  deadline: number | null;
  hand: Card[] | null;
  handCounts: number[];
  pile: Play[];
  passed: boolean[];
  turn: number;
  finished: number[];
  roles: Role[] | null;
  scores: number[];
  /** Who swaps with whom (public), without the cards. */
  swaps: { low: number; high: number; count: number; done: boolean }[];
  /** Your own swap, with the cards (only for the two players involved). */
  mySwap: (Swap & { youAre: 'low' | 'high' }) | null;
  ready: boolean[];
  log: PresLog[];
  seq: number;
}

const LOG_MAX = 40;
/** A log entry before it gets its sequence number (Omit distributed over the union). */
type NoSeq<T> = T extends unknown ? Omit<T, 'seq'> : never;

export function rolesFor(order: number[], n: number): Role[] {
  const roles: Role[] = Array(n).fill('citizen');
  order.forEach((seat, place) => {
    const fromEnd = n - 1 - place;
    if (place === 0) roles[seat] = 'president';
    else if (fromEnd === 0) roles[seat] = 'scum';
    else if (n >= 4 && place === 1) roles[seat] = 'vice';
    else if (n >= 4 && fromEnd === 1) roles[seat] = 'viceScum';
  });
  return roles;
}

function push(s: PresState, e: NoSeq<PresLog>) {
  s.log.push({ ...(e as PresLog), seq: ++s.seq });
  if (s.log.length > LOG_MAX) s.log.splice(0, s.log.length - LOG_MAX);
}

/** The best `count` cards of a hand (highest ranks). */
function best(hand: Card[], count: number): Card[] {
  return sortPres(hand).slice(-count);
}

function startRound(s: PresState, random: () => number, now: number) {
  s.round++;
  push(s, { kind: 'round', round: s.round });
  const n = s.players.length;
  const deck = shuffledDeck(random);
  s.hands = deal(deck, n, 'all');
  s.pile = [];
  s.passed = Array(n).fill(false);
  s.finished = [];
  s.ready = Array(n).fill(false);
  s.swaps = [];
  if (!s.roles) {
    s.turn = Math.max(0, s.hands.findIndex((h) => h.includes('3c')));
    s.phase = 'play';
    s.deadline = null;
    return;
  }
  const seat = (r: Role) => s.roles!.indexOf(r);
  const pairs: [Role, Role, number][] = n >= 4 ? [['scum', 'president', 2], ['viceScum', 'vice', 1]] : [['scum', 'president', 1]];
  for (const [lowRole, highRole, count] of pairs) {
    const low = seat(lowRole);
    const high = seat(highRole);
    if (low < 0 || high < 0) continue;
    const give = best(s.hands[low], count);
    removeCards(s.hands[low], give);
    s.hands[high].push(...give);
    s.swaps.push({ low, high, count, fromLow: give, fromHigh: null });
  }
  s.turn = Math.max(0, seat('scum'));
  s.phase = 'swap';
  s.deadline = now + SWAP_MS;
}

function finishSwap(s: PresState, sw: Swap, cards: Card[]) {
  removeCards(s.hands[sw.high], cards);
  s.hands[sw.low].push(...cards);
  sw.fromHigh = cards;
  if (s.swaps.every((x) => x.fromHigh)) {
    s.phase = 'play';
    s.deadline = null;
  }
}

const active = (s: PresState, i: number) => s.hands[i].length > 0;

function endRound(s: PresState, now: number) {
  const n = s.players.length;
  const last = s.hands.findIndex((h) => h.length > 0);
  if (last >= 0 && !s.finished.includes(last)) {
    s.finished.push(last);
    push(s, { kind: 'out', by: last, place: s.finished.length });
  }
  for (let i = 0; i < n; i++) if (!s.finished.includes(i)) s.finished.push(i);
  s.finished.forEach((seat, place) => (s.scores[seat] += n - 1 - place));
  s.roles = rolesFor(s.finished, n);
  s.pile = [];
  if (s.round >= s.rounds) {
    s.phase = 'over';
    s.deadline = null;
  } else {
    s.phase = 'roundEnd';
    s.deadline = now + ROUND_END_MS;
    s.ready = Array(n).fill(false);
  }
}

/** Moves the turn on after seat `from` played or passed; resolves the trick when everyone else has passed. */
function advance(s: PresState, from: number) {
  const n = s.players.length;
  if (s.hands.filter((h) => h.length > 0).length <= 1) return endRound(s, clock.now());
  const lastBy = s.pile.length ? s.pile[s.pile.length - 1].by : -1;
  for (let k = 1; k <= n; k++) {
    const i = (from + k) % n;
    if (i === lastBy) break;
    if (active(s, i) && !s.passed[i]) {
      s.turn = i;
      return;
    }
  }
  // Trick won by the last player to play.
  endTrick(s, lastBy);
}

/** Ends the trick: `by` (or the next player still in, if they're out) leads the next one. */
function endTrick(s: PresState, by: number, clear?: 'two' | 'bomb') {
  const n = s.players.length;
  push(s, clear ? { kind: 'trick', by, clear } : { kind: 'trick', by });
  s.pile = [];
  s.passed = Array(n).fill(false);
  let lead = by;
  for (let k = 0; k < n && !active(s, lead); k++) lead = (by + 1 + k) % n;
  s.turn = lead;
}

/** Whether a (valid, single-rank) play ends the trick at once under the house rules. */
export function clearsPile(rules: PresRules | undefined, cards: Card[]): 'two' | 'bomb' | null {
  if (rules?.bombs && cards.length === 4) return 'bomb';
  if (rules?.twosClear && rankOf(cards[0]) === '2') return 'two';
  return null;
}

export function presidentPlayError(s: Pick<PresState, 'pile'> & { rules?: PresRules }, cards: Card[]): string | null {
  const r = rankOf(cards[0]);
  if (!cards.every((c) => rankOf(c) === r)) return 'Play cards of one rank';
  const top = s.pile[s.pile.length - 1];
  if (!top) return null;
  if (s.rules?.bombs && cards.length === 4) return null;
  if (cards.length !== top.cards.length) return `Play ${top.cards.length === 1 ? 'a single card' : `${top.cards.length} cards`}`;
  if (presValue(r) <= presValue(rankOf(top.cards[0]))) return 'Play a higher rank (or pass)';
  return null;
}

const num = (v: unknown, choices: number[], d: number) => (choices.includes(Number(v)) ? Number(v) : d);

export const president: GameModule<PresState, PresAction, PresView> = {
  meta: {
    id: 'president',
    name: 'President',
    description: 'Shed your cards first to become President — a.k.a. “Asshole”.',
    icon: '👑',
    minPlayers: 3,
    maxPlayers: 7,
    options: [
      {
        key: 'rounds',
        label: 'Rounds',
        type: 'select',
        choices: [
          { value: 1, label: '1' },
          { value: 3, label: '3' },
          { value: 5, label: '5' },
        ],
        default: 3,
      },
      {
        key: 'twosClear',
        label: '2s clear the pile',
        type: 'select',
        choices: [
          { value: 'off', label: 'Off' },
          { value: 'on', label: 'On' },
        ],
        default: 'off',
      },
      {
        key: 'bombs',
        label: 'Four of a kind is a bomb',
        type: 'select',
        choices: [
          { value: 'off', label: 'Off' },
          { value: 'on', label: 'On' },
        ],
        default: 'off',
      },
    ],
  },

  setup({ players, options, random }) {
    const n = players.length;
    const s: PresState = {
      players: [...players],
      rounds: num(options.rounds, [1, 3, 5], 3),
      rules: { twosClear: options.twosClear === 'on', bombs: options.bombs === 'on' },
      round: 0,
      phase: 'play',
      deadline: null,
      hands: [],
      pile: [],
      passed: Array(n).fill(false),
      turn: 0,
      finished: [],
      roles: null,
      scores: Array(n).fill(0),
      swaps: [],
      ready: Array(n).fill(false),
      log: [],
      seq: 0,
    };
    startRound(s, random, clock.now());
    return s;
  },

  action(s, playerId, a, random) {
    if (s.phase === 'over') return { error: 'The game is over' };
    const me = s.players.indexOf(playerId);
    if (me < 0) return { error: 'You are not playing' };
    switch (a?.type) {
      case 'give': {
        if (s.phase !== 'swap') return { error: 'Not swapping now' };
        const sw = s.swaps.find((x) => x.high === me && !x.fromHigh);
        if (!sw) return { error: 'You have nothing to give' };
        if (!validCardList(a.cards, sw.count, sw.count)) return { error: `Pick ${sw.count} card${sw.count > 1 ? 's' : ''} to give` };
        if (!a.cards.every((c) => s.hands[me].includes(c))) return { error: 'You don’t hold those cards' };
        finishSwap(s, sw, a.cards);
        return { state: s };
      }
      case 'play': {
        if (s.phase !== 'play') return { error: 'Not playing now' };
        if (me !== s.turn) return { error: 'Not your turn' };
        if (!validCardList(a.cards, 1, 4)) return { error: 'Pick 1 to 4 cards' };
        if (!a.cards.every((c) => s.hands[me].includes(c))) return { error: 'You don’t hold those cards' };
        const err = presidentPlayError(s, a.cards);
        if (err) return { error: err };
        removeCards(s.hands[me], a.cards);
        s.pile.push({ by: me, cards: sortPres(a.cards) });
        push(s, { kind: 'play', by: me, cards: a.cards });
        if (s.hands[me].length === 0) {
          s.finished.push(me);
          push(s, { kind: 'out', by: me, place: s.finished.length });
        }
        const clear = clearsPile(s.rules, a.cards);
        if (clear && s.hands.filter((h) => h.length > 0).length > 1) endTrick(s, me, clear);
        else advance(s, me);
        return { state: s };
      }
      case 'pass': {
        if (s.phase !== 'play') return { error: 'Not playing now' };
        if (me !== s.turn) return { error: 'Not your turn' };
        if (s.pile.length === 0) return { error: 'You’re leading — play something' };
        s.passed[me] = true;
        push(s, { kind: 'pass', by: me });
        advance(s, me);
        return { state: s };
      }
      case 'ready': {
        if (s.phase !== 'roundEnd') return { error: 'Not between rounds' };
        s.ready[me] = true;
        if (s.ready.every(Boolean)) startRound(s, random, clock.now());
        return { state: s };
      }
    }
    return { error: 'Unknown action' };
  },

  nextTick(s) {
    return s.phase === 'swap' || s.phase === 'roundEnd' ? s.deadline : null;
  },

  tick(s, now, random) {
    if (s.deadline == null || now < s.deadline - 50) return { error: 'Too early' };
    if (s.phase === 'swap') {
      // Out of time: give back the lowest cards.
      for (const sw of s.swaps) if (!sw.fromHigh) finishSwap(s, sw, sortPres(s.hands[sw.high]).slice(0, sw.count));
      return { state: s };
    }
    if (s.phase === 'roundEnd') {
      startRound(s, random, now);
      return { state: s };
    }
    return { error: 'No timer' };
  },

  view(s, playerId) {
    const me = playerId ? s.players.indexOf(playerId) : -1;
    const mine = s.swaps.find((x) => x.low === me || x.high === me);
    return {
      players: s.players,
      rounds: s.rounds,
      rules: s.rules,
      round: s.round,
      phase: s.phase,
      deadline: s.deadline,
      hand: me >= 0 ? sortPres(s.hands[me]) : null,
      handCounts: s.hands.map((h) => h.length),
      pile: s.pile,
      passed: s.passed,
      turn: s.turn,
      finished: s.finished,
      roles: s.roles,
      scores: s.scores,
      swaps: s.swaps.map((x) => ({ low: x.low, high: x.high, count: x.count, done: !!x.fromHigh })),
      mySwap: mine ? { ...mine, youAre: mine.low === me ? 'low' : 'high' } : null,
      ready: s.ready,
      log: s.log,
      seq: s.seq,
    };
  },

  result(s): GameResult | null {
    if (s.phase !== 'over') return null;
    const top = Math.max(...s.scores);
    const winners = s.players.filter((_, i) => s.scores[i] === top);
    if (winners.length === s.players.length) return { winners: [], draw: true, summary: `Everyone tied on ${top} points` };
    return { winners, summary: s.rounds === 1 ? 'Became President' : `${top} points` };
  },

  // Optional turn timer (turntimer.ts): out of time → pass, or when leading, play your lowest single card.
  turnTimer: {
    waiting: (s) => (s.phase === 'play' ? { player: s.players[s.turn], key: `${s.round}:${s.seq}` } : null),
    timeout(s, pid, random) {
      if (s.pile.length) return president.action(s, pid, { type: 'pass' }, random);
      const low = sortPres(s.hands[s.players.indexOf(pid)])[0];
      return low ? president.action(s, pid, { type: 'play', cards: [low] }, random) : { error: 'No cards' };
    },
  },
};
