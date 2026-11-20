import type { GameModule, GameResult, PlayerId } from './types.ts';
import { RANKS, deal, rankOf, shuffledDeck, sortCards, type Card, type Rank } from './cards.ts';

/**
 * Go Fish for 2–6 players.
 * Deal 7 cards each (5 with 4+ players). On your turn ask another player for a rank you hold: they hand
 * over every card of that rank and you go again. If they have none, "go fish": draw from the pond; drawing
 * the rank you asked for lets you go again, otherwise the turn passes. Four of a kind (a book) is laid down
 * automatically. A player with an empty hand draws one card on their turn (if the pond is empty they sit
 * out). When all 13 books are made, most books wins.
 *
 * Hidden information: view() shows only your own hand; others' hands and the pond are counts. A card you
 * fish is shown to you only (and to everyone if it was the rank you asked for).
 */

export type GoFishLog =
  /** by asked from for `rank` and received `got` cards (0 → go fish). */
  | { seq: number; kind: 'ask'; by: number; from: number; rank: Rank; got: number }
  /** by drew a card from the pond (after a "go fish", or because their hand was empty / no one had cards). */
  | { seq: number; kind: 'fish'; by: number; card: Card | null; lucky: boolean; empty?: boolean; reason?: 'empty' | 'alone' }
  | { seq: number; kind: 'book'; by: number; rank: Rank }
  | { seq: number; kind: 'pass'; by: number; reason: 'empty' };

export interface GoFishState {
  players: PlayerId[];
  hands: Card[][];
  pond: Card[];
  books: Rank[][];
  turn: number;
  log: GoFishLog[];
  seq: number;
  over: boolean;
}

export type GoFishAction = { type: 'ask'; target: PlayerId; rank: Rank };

export interface GoFishView {
  players: PlayerId[];
  /** Your hand, sorted; null for spectators. */
  hand: Card[] | null;
  handCounts: number[];
  pondCount: number;
  books: Rank[][];
  turn: number;
  log: GoFishLog[];
  seq: number;
  over: boolean;
}

const LOG_MAX = 40;
/** A log entry before it gets its sequence number (Omit distributed over the union). */
type NoSeq<T> = T extends unknown ? Omit<T, 'seq'> : never;

const handSize = (n: number) => (n <= 3 ? 7 : 5);

function push(s: GoFishState, e: NoSeq<GoFishLog>) {
  s.log.push({ ...(e as GoFishLog), seq: ++s.seq });
  if (s.log.length > LOG_MAX) s.log.splice(0, s.log.length - LOG_MAX);
}

/** Lays down any complete books in player p's hand. */
function collectBooks(s: GoFishState, p: number) {
  const hand = s.hands[p];
  for (const r of RANKS) {
    if (hand.filter((c) => rankOf(c) === r).length === 4) {
      s.hands[p] = hand.filter((c) => rankOf(c) !== r);
      s.books[p].push(r);
      push(s, { kind: 'book', by: p, rank: r });
      return collectBooks(s, p);
    }
  }
}

const totalBooks = (s: GoFishState) => s.books.reduce((a, b) => a + b.length, 0);

/** Draws one card from the pond for player p; returns it (or null if the pond is empty). */
function draw(s: GoFishState, p: number): Card | null {
  const c = s.pond.pop() ?? null;
  if (c) s.hands[p].push(c);
  return c;
}

/**
 * Brings the game to a state where the current player can ask someone, or the game is over:
 * empty hands draw (or are skipped when the pond is dry), and a player nobody else can be asked by draws
 * and passes.
 */
function settle(s: GoFishState) {
  for (let guard = 0; guard < 500; guard++) {
    if (totalBooks(s) >= 13) {
      s.over = true;
      return;
    }
    const p = s.turn;
    if (s.hands[p].length === 0) {
      if (s.pond.length) {
        const c = draw(s, p);
        push(s, { kind: 'fish', by: p, card: c, lucky: false, reason: 'empty' });
        collectBooks(s, p);
        continue;
      }
      push(s, { kind: 'pass', by: p, reason: 'empty' });
      s.turn = (p + 1) % s.players.length;
      continue;
    }
    const someone = s.hands.some((h, i) => i !== p && h.length > 0);
    if (someone) return;
    // Nobody to ask: draw one and pass.
    if (s.pond.length) {
      const c = draw(s, p);
      push(s, { kind: 'fish', by: p, card: c, lucky: false, reason: 'alone' });
      collectBooks(s, p);
    }
    s.turn = (p + 1) % s.players.length;
  }
  // Unreachable in practice; never hang the server.
  s.over = true;
}

export const gofish: GameModule<GoFishState, GoFishAction, GoFishView> = {
  meta: {
    id: 'gofish',
    name: 'Go Fish',
    description: 'Ask for cards, go fish, and collect the most books of four.',
    icon: '🐟',
    minPlayers: 2,
    maxPlayers: 6,
  },

  setup({ players, random }) {
    const pond = shuffledDeck(random);
    const hands = deal(pond, players.length, handSize(players.length));
    const s: GoFishState = {
      players: [...players],
      hands,
      pond,
      books: players.map(() => []),
      turn: 0,
      log: [],
      seq: 0,
      over: false,
    };
    // A dealt four of a kind is booked straight away.
    players.forEach((_, i) => collectBooks(s, i));
    settle(s);
    return s;
  },

  action(s, playerId, a) {
    if (s.over) return { error: 'The game is over' };
    const me = s.players.indexOf(playerId);
    if (me < 0) return { error: 'You are not playing' };
    if (a?.type !== 'ask') return { error: 'Unknown action' };
    if (me !== s.turn) return { error: 'Not your turn' };
    const from = s.players.indexOf(a.target);
    if (from < 0 || from === me) return { error: 'Pick another player to ask' };
    if (s.hands[from].length === 0) return { error: 'They have no cards' };
    const rank = a.rank;
    if (!RANKS.includes(rank)) return { error: 'Pick a rank' };
    if (!s.hands[me].some((c) => rankOf(c) === rank)) return { error: 'You can only ask for a rank you hold' };

    const given = s.hands[from].filter((c) => rankOf(c) === rank);
    push(s, { kind: 'ask', by: me, from, rank, got: given.length });
    if (given.length) {
      s.hands[from] = s.hands[from].filter((c) => rankOf(c) !== rank);
      s.hands[me].push(...given);
      collectBooks(s, me);
      // Go again.
    } else if (s.pond.length) {
      const c = draw(s, me)!;
      const lucky = rankOf(c) === rank;
      push(s, { kind: 'fish', by: me, card: c, lucky, empty: false });
      collectBooks(s, me);
      if (!lucky) s.turn = (me + 1) % s.players.length;
    } else {
      push(s, { kind: 'fish', by: me, card: null, lucky: false, empty: true });
      s.turn = (me + 1) % s.players.length;
    }
    settle(s);
    return { state: s };
  },

  view(s, playerId) {
    const me = playerId ? s.players.indexOf(playerId) : -1;
    return {
      players: s.players,
      hand: me >= 0 ? sortCards(s.hands[me]) : null,
      handCounts: s.hands.map((h) => h.length),
      pondCount: s.pond.length,
      books: s.books,
      turn: s.turn,
      // A fished card is private to the fisher unless it was the rank they asked for.
      log: s.log.map((e) => (e.kind === 'fish' && e.card && !e.lucky && e.by !== me ? { ...e, card: null } : e)),
      seq: s.seq,
      over: s.over,
    };
  },

  result(s): GameResult | null {
    if (!s.over) return null;
    const counts = s.books.map((b) => b.length);
    const best = Math.max(...counts);
    const winners = s.players.filter((_, i) => counts[i] === best);
    if (winners.length === s.players.length) return { winners: [], draw: true, summary: `Everyone made ${best} books` };
    return { winners, summary: winners.length > 1 ? `Tied on ${best} books` : `${best} books` };
  },

  // Optional turn timer (turntimer.ts): out of time → ask a random player for a random rank you hold.
  turnTimer: {
    waiting: (s) => (s.over ? null : { player: s.players[s.turn], key: String(s.seq) }),
    timeout(s, pid, random) {
      const me = s.players.indexOf(pid);
      const pick = <T,>(xs: T[]) => xs[Math.min(xs.length - 1, Math.floor(random() * xs.length))];
      const targets = s.players.filter((_, i) => i !== me && s.hands[i].length > 0);
      const ranks = [...new Set(s.hands[me].map(rankOf))];
      if (!targets.length || !ranks.length) return { error: 'Nothing to ask' };
      return gofish.action(s, pid, { type: 'ask', target: pick(targets), rank: pick(ranks) }, random);
    },
  },
};
