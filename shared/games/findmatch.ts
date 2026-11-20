import type { ActionReturn, GameModule, PlayerId } from './types.ts';

/**
 * Find Match: a real-time speed game for 2–8 players (in the style of "spot it").
 * Each round there is a centre card and every player gets a card of their own. Any two cards share exactly
 * one symbol, so each player's card has exactly one symbol in common with the centre. The first player to
 * tap that symbol scores the round; a wrong tap locks that player out for a moment.
 *
 * Cards come from a finite projective plane of prime order n: n²+n+1 cards of n+1 symbols each, any two
 * cards sharing exactly one symbol. We use n = 7 → 57 cards of 8 symbols (57 symbols).
 *
 * The server decides who was first simply by the order taps arrive in. view() only ever sends the centre
 * card and your own card; the matching symbols are revealed once the round is over.
 */

export const FM_ORDER = 7;

/** 57 distinct, easy-to-tell-apart emoji (one per symbol of the order-7 plane). */
export const FM_SYMBOLS = [
  '🍎', '🍌', '🍇', '🍉', '🍓', '🍒', '🍍', '🥕', '🌽', '🍄',
  '🌵', '🌻', '🌈', '⭐', '🌙', '☀️', '❄️', '🔥', '💧', '⚡',
  '🐶', '🐱', '🐭', '🐰', '🦊', '🐼', '🐸', '🐵', '🐔', '🐧',
  '🐢', '🐙', '🦋', '🐝', '🐞', '🐬', '🦄', '🦖', '🎈', '🎁',
  '🎸', '🎲', '⚽', '🏀', '🚗', '🚀', '✈️', '⛵', '🔑', '💡',
  '⏰', '📚', '✏️', '✂️', '🎩', '👓', '❤️',
] as const;

/**
 * Builds the cards of the projective plane of prime order n (as symbol indices 0..n²+n).
 * Points: (x, y) → x·n + y, slope m → n² + m, vertical → n² + n.
 * Lines: y = m·x + b (plus slope point m), x = c (plus vertical point), and the line at infinity.
 */
export function buildDeck(n: number): number[][] {
  const cards: number[][] = [];
  for (let m = 0; m < n; m++) {
    for (let b = 0; b < n; b++) {
      const card: number[] = [];
      for (let x = 0; x < n; x++) card.push(x * n + ((m * x + b) % n));
      card.push(n * n + m);
      cards.push(card);
    }
  }
  for (let c = 0; c < n; c++) {
    const card: number[] = [];
    for (let y = 0; y < n; y++) card.push(c * n + y);
    card.push(n * n + n);
    cards.push(card);
  }
  const inf: number[] = [];
  for (let m = 0; m <= n; m++) inf.push(n * n + m);
  cards.push(inf);
  return cards;
}

export const FM_DECK = buildDeck(FM_ORDER);

/** The symbol two cards have in common (the first one, or -1 if none). */
export function matchOf(a: readonly number[], b: readonly number[]): number {
  for (const s of a) if (b.includes(s)) return s;
  return -1;
}

export const FM_ROUNDS = [5, 10, 15, 20] as const;

/** Phase lengths in ms. */
export const FM_TIMING = {
  /** Countdown before the first round. */
  start: 3000,
  /** A round with no winner ends after this long (nobody found it). */
  round: 60000,
  /** Showing who found it before the next round. */
  reveal: 2600,
  /** Wrong-tap lockout. */
  lockout: 1500,
  /** A tick this early (ms) is still accepted. */
  slack: 30,
} as const;

// ---------- state ----------

/** One card as laid out on screen: symbols in slot order (slot 0 is the middle), rotation (deg) and size. */
export interface FmCard {
  symbols: number[];
  rot: number[];
  size: number[];
  /** Turn of the whole ring of slots (deg), so cards don't all look alike. */
  spin: number;
}

interface PlayerRec {
  score: number;
  misses: number;
  /** Fastest find (ms), null until they've found one. */
  best: number | null;
  left: boolean;
  away: boolean;
  seq: number;
  /** Locked out until this epoch ms after a wrong tap. */
  lockedUntil: number;
}

export type FmPhase = 'intro' | 'ready' | 'play' | 'reveal' | 'done';

export interface FmState {
  rounds: number;
  /** 0-based index of the current round. */
  round: number;
  phase: FmPhase;
  deadline: number | null;
  /** When the current round's cards appeared (epoch ms). */
  roundStart: number;
  centre: FmCard | null;
  /** Cards dealt this round, by player (only these players can play this round). */
  cards: Record<PlayerId, FmCard>;
  players: Record<PlayerId, PlayerRec>;
  /** Result of the round once it's over. */
  winner: PlayerId | null;
  winSymbol: number | null;
  winMs: number | null;
}

export type FmAction = { type: 'tap'; round: number; symbol: number };

export interface FmStanding {
  id: PlayerId;
  score: number;
  rank: number;
  misses: number;
  best: number | null;
  away: boolean;
}

export interface FmView {
  phase: FmPhase;
  round: number;
  rounds: number;
  deadline: number | null;
  centre: FmCard | null;
  /** Your card this round (null when spectating or you joined mid-round). */
  mine: FmCard | null;
  /** Locked out until (epoch ms), 0 if not. */
  lockedUntil: number;
  /** Players with a card this round. */
  playing: PlayerId[];
  /** Once the round is over. */
  reveal: {
    winner: PlayerId | null;
    /** The symbol the winner found (on the centre card). */
    symbol: number | null;
    ms: number | null;
    /** Your own match with the centre (null if you had no card). */
    myMatch: number | null;
    /** The winner's card, so everyone can see what they matched. */
    winnerCard: FmCard | null;
  } | null;
  standings: FmStanding[];
}

// ---------- helpers ----------

function shuffle<T>(arr: T[], random: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** Lays a card out: shuffled slot order, random rotation and size per symbol. */
export function layoutCard(card: readonly number[], random: () => number): FmCard {
  const symbols = shuffle([...card], random);
  return {
    symbols,
    rot: symbols.map(() => Math.round(random() * 360)),
    size: symbols.map(() => Math.round((0.72 + random() * 0.5) * 100) / 100),
    spin: Math.round(random() * 360),
  };
}

const active = (s: FmState) => Object.keys(s.players).filter((id) => !s.players[id].left);

function startRound(s: FmState, now: number, random: () => number) {
  const ids = active(s);
  const order = shuffle(FM_DECK.map((_, i) => i), random);
  s.centre = layoutCard(FM_DECK[order[0]], random);
  s.cards = {};
  ids.forEach((id, i) => (s.cards[id] = layoutCard(FM_DECK[order[1 + (i % (order.length - 1))]], random)));
  for (const id of ids) s.players[id].lockedUntil = 0;
  s.phase = 'play';
  s.roundStart = now;
  s.deadline = now + FM_TIMING.round;
  s.winner = null;
  s.winSymbol = null;
  s.winMs = null;
}

function endRound(s: FmState, now: number, winner: PlayerId | null, symbol: number | null) {
  s.phase = 'reveal';
  s.deadline = now + FM_TIMING.reveal;
  s.winner = winner;
  s.winSymbol = symbol;
  s.winMs = winner ? now - s.roundStart : null;
  if (winner) {
    const p = s.players[winner];
    p.score++;
    if (p.best == null || s.winMs! < p.best) p.best = s.winMs;
  }
}

function ranks(s: FmState): Record<PlayerId, number> {
  const ids = active(s);
  const out: Record<PlayerId, number> = {};
  for (const id of ids) out[id] = 1 + ids.filter((o) => s.players[o].score > s.players[id].score).length;
  return out;
}

// ---------- module ----------

export const findmatch: GameModule<FmState, FmAction, FmView> = {
  meta: {
    id: 'findmatch',
    name: 'Find Match',
    description: 'Spot the one symbol your card shares with the middle card — first to tap it scores.',
    icon: '👀',
    minPlayers: 2,
    maxPlayers: 8,
    joinMidGame: true,
    options: [
      { key: 'rounds', label: 'Rounds', type: 'select', choices: FM_ROUNDS.map((n) => ({ value: n, label: String(n) })), default: 10 },
    ],
  },

  setup({ players, options }) {
    const rounds = (FM_ROUNDS as readonly number[]).includes(Number(options.rounds)) ? Number(options.rounds) : 10;
    const state: FmState = {
      rounds,
      round: 0,
      phase: 'intro',
      deadline: null,
      roundStart: 0,
      centre: null,
      cards: {},
      players: {},
      winner: null,
      winSymbol: null,
      winMs: null,
    };
    players.forEach(
      (id, i) => (state.players[id] = { score: 0, misses: 0, best: null, left: false, away: false, seq: i, lockedUntil: 0 }),
    );
    return state;
  },

  action(state, playerId, action) {
    const now = Date.now();
    const p = state.players[playerId];
    if (!p || p.left) return { error: 'You are not playing' };
    p.away = false;
    if (action?.type !== 'tap') return { error: 'Unknown action' };
    // A tap for a round that's already over (someone was faster): quietly ignored.
    if (state.phase !== 'play' || action.round !== state.round) return { state, skipView: true };
    const mine = state.cards[playerId];
    if (!mine) return { error: 'You can play from the next round' };
    if (now < p.lockedUntil) return { error: 'Wait a moment after a wrong tap' };
    const sym = action.symbol;
    if (!Number.isInteger(sym) || !(mine.symbols.includes(sym) || state.centre!.symbols.includes(sym))) {
      return { error: 'Invalid symbol' };
    }
    if (sym === matchOf(mine.symbols, state.centre!.symbols)) {
      endRound(state, now, playerId, sym);
    } else {
      p.misses++;
      p.lockedUntil = now + FM_TIMING.lockout;
    }
    return { state };
  },

  nextTick(state) {
    if (state.phase === 'done') return null;
    if (state.phase === 'intro') return 0;
    return state.deadline;
  },

  tick(state, now, random) {
    if (state.phase === 'done') return { error: 'Game over' };
    if (state.phase !== 'intro' && state.deadline != null && now < state.deadline - FM_TIMING.slack) return { error: 'Too early' };
    switch (state.phase) {
      case 'intro':
        state.phase = 'ready';
        state.deadline = now + FM_TIMING.start;
        break;
      case 'ready':
        startRound(state, now, random);
        break;
      case 'play':
        endRound(state, now, null, null);
        break;
      case 'reveal':
        if (state.round + 1 < state.rounds) {
          state.round++;
          startRound(state, now, random);
        } else {
          state.phase = 'done';
          state.deadline = null;
          for (const p of Object.values(state.players)) p.lockedUntil = 0;
        }
        break;
    }
    return { state };
  },

  view(state, playerId) {
    const r = ranks(state);
    const ids = active(state);
    const P = state.players;
    ids.sort((a, b) => P[b].score - P[a].score || P[a].seq - P[b].seq);
    const standings: FmStanding[] = ids.map((id) => ({
      id,
      score: P[id].score,
      rank: r[id],
      misses: P[id].misses,
      best: P[id].best,
      away: P[id].away,
    }));
    const live = state.phase === 'play' || state.phase === 'reveal';
    const mine = live && playerId ? (state.cards[playerId] ?? null) : null;
    const reveal: FmView['reveal'] =
      state.phase === 'reveal' && state.centre
        ? {
            winner: state.winner,
            symbol: state.winSymbol,
            ms: state.winMs,
            myMatch: mine ? matchOf(mine.symbols, state.centre.symbols) : null,
            winnerCard: state.winner ? (state.cards[state.winner] ?? null) : null,
          }
        : null;
    return {
      phase: state.phase,
      round: state.round,
      rounds: state.rounds,
      deadline: state.deadline,
      centre: live ? state.centre : null,
      mine,
      lockedUntil: state.phase === 'play' && playerId && P[playerId] ? P[playerId].lockedUntil : 0,
      playing: live ? Object.keys(state.cards) : [],
      reveal,
      standings,
    };
  },

  result(state) {
    if (state.phase !== 'done') return null;
    const ids = active(state);
    if (ids.length === 0) return { winners: [], draw: true, summary: 'Everyone left' };
    const best = Math.max(...ids.map((id) => state.players[id].score));
    const winners = ids.filter((id) => state.players[id].score === best);
    const pts = `${best} point${best === 1 ? '' : 's'}`;
    if (winners.length > 1 && winners.length === ids.length) return { winners: [], draw: true, summary: `Everyone tied on ${pts}` };
    return { winners, summary: winners.length > 1 ? `Tied on ${pts}` : `Won with ${pts} of ${state.rounds}` };
  },

  playerJoined(state, playerId) {
    const p = state.players[playerId];
    if (p) {
      p.left = false;
      p.away = false;
    } else {
      const seq = Object.keys(state.players).length;
      state.players[playerId] = { score: 0, misses: 0, best: null, left: false, away: false, seq, lockedUntil: 0 };
    }
    return { state };
  },

  playerLeft(state, playerId) {
    return mark(state, playerId, 'left');
  },

  playerDisconnected(state, playerId) {
    return mark(state, playerId, 'away');
  },

  playerReconnected(state, playerId) {
    const p = state.players[playerId];
    if (p) p.away = false;
    return { state };
  },
};

function mark(state: FmState, playerId: PlayerId, what: 'left' | 'away'): ActionReturn<FmState> {
  const p = state.players[playerId];
  if (p) p[what] = true;
  return { state };
}
