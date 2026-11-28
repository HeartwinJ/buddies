import type { ActionReturn, GameModule, PlayerId } from './types.ts';

/**
 * Memory (Concentration) for 2–6 players.
 * Players take turns flipping two face-down cards. A matching pair is kept (+1) and — classic rules — the same
 * player goes again. A mismatch stays face-up for a short reveal (server timer), then flips back and the turn
 * passes. Once every pair is found, the most pairs wins.
 *
 * view() never includes the icon of a face-down card: only face-up and matched cards carry their face.
 */

export const MEMORY_SIZES = [
  { value: '4x4', label: '4×4 (8 pairs)', rows: 4, cols: 4 },
  { value: '4x6', label: '4×6 (12 pairs)', rows: 4, cols: 6 },
  { value: '6x6', label: '6×6 (18 pairs)', rows: 6, cols: 6 },
  { value: '6x8', label: '6×8 (24 pairs)', rows: 6, cols: 8 },
] as const;

const ANIMALS = [
  '🐶', '🐱', '🐭', '🐰', '🦊', '🐻', '🐼', '🐨', '🐯', '🦁', '🐮', '🐷', '🐸', '🐵', '🐔', '🐧',
  '🦉', '🦄', '🐝', '🦋', '🐢', '🐙', '🦀', '🐬', '🦒', '🐘', '🦔', '🦜',
];
const FOOD = [
  '🍎', '🍌', '🍇', '🍓', '🍒', '🍑', '🍍', '🥝', '🥑', '🥕', '🌽', '🍄', '🥨', '🧀', '🍕', '🍔',
  '🌮', '🍩', '🍪', '🧁', '🍦', '🍿', '🥐', '🍉', '🥥', '🍋', '🌶️', '🍫',
];
export const MEMORY_ICON_SETS: Record<string, { label: string; icons: string[] }> = {
  animals: { label: 'Animals', icons: ANIMALS },
  food: { label: 'Food', icons: FOOD },
  mixed: { label: 'Mixed', icons: [...ANIMALS, ...FOOD] },
};

/** How long a mismatched pair stays face-up before flipping back (ms). */
export const MEMORY_REVEAL_MS = 1500;
/** A tick this early (ms) is still accepted (timers can fire a hair early). */
const SLACK = 30;

export interface MemoryState {
  seats: PlayerId[];
  rows: number;
  cols: number;
  /** Face of every card (hidden from views unless face-up or matched). */
  faces: string[];
  /** Seat index that found each card's pair, or null if still in play. */
  matchedBy: (number | null)[];
  /** Unmatched cards currently face-up (0–2, in flip order). */
  up: number[];
  /** 'pick': the current player may flip. 'reveal': a mismatch is showing until `deadline`. */
  phase: 'pick' | 'reveal';
  deadline: number | null;
  turn: number;
  /** Pairs found per seat. */
  scores: number[];
  /** Total cards flipped this game (a move counter for sounds/animations). */
  flips: number;
  /** The last completed pair of flips. */
  last: { cards: [number, number]; match: boolean; seat: number } | null;
  /** Matches in a row by the current player (for "go again" hints). */
  streak: number;
}

export type MemoryAction = { type: 'flip'; index: number };

export interface MemoryCardView {
  /** The icon, only when face-up or matched. */
  face: string | null;
  /** Seat index that found this pair, or null. */
  by: number | null;
}

export interface MemoryView {
  seats: PlayerId[];
  rows: number;
  cols: number;
  cards: MemoryCardView[];
  up: number[];
  phase: 'pick' | 'reveal';
  deadline: number | null;
  turn: number;
  /** Seat to play after the current reveal. */
  next: number;
  scores: number[];
  flips: number;
  last: MemoryState['last'];
  streak: number;
  pairsLeft: number;
}

function shuffle<T>(arr: T[], random: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** Ends a mismatch reveal: flips the two cards back and passes the turn. */
function endReveal(s: MemoryState) {
  s.up = [];
  s.phase = 'pick';
  s.deadline = null;
  s.turn = (s.turn + 1) % s.seats.length;
  s.streak = 0;
}

export const memory: GameModule<MemoryState, MemoryAction, MemoryView> = {
  meta: {
    id: 'memory',
    name: 'Memory',
    description: 'Flip two cards a turn and remember where things are. Find a pair to keep it and go again.',
    icon: '🗂️',
    minPlayers: 2,
    maxPlayers: 6,
    options: [
      {
        key: 'size',
        label: 'Grid',
        type: 'select',
        choices: MEMORY_SIZES.map((s) => ({ value: s.value, label: s.label })),
        default: '4x6',
      },
      {
        key: 'icons',
        label: 'Pictures',
        type: 'select',
        choices: Object.entries(MEMORY_ICON_SETS).map(([value, s]) => ({ value, label: s.label })),
        default: 'animals',
      },
    ],
  },

  setup({ players, options, random }) {
    const size = MEMORY_SIZES.find((s) => s.value === options.size) ?? MEMORY_SIZES[1];
    const set = MEMORY_ICON_SETS[String(options.icons)] ?? MEMORY_ICON_SETS.animals;
    const pairs = (size.rows * size.cols) / 2;
    const icons = shuffle([...set.icons], random).slice(0, pairs);
    const faces = shuffle([...icons, ...icons], random);
    return {
      seats: [...players],
      rows: size.rows,
      cols: size.cols,
      faces,
      matchedBy: faces.map(() => null),
      up: [],
      phase: 'pick',
      deadline: null,
      turn: 0,
      scores: players.map(() => 0),
      flips: 0,
      last: null,
      streak: 0,
    };
  },

  action(state, playerId, action) {
    if (memory.result(state)) return { error: 'Game is over' };
    const seat = state.seats.indexOf(playerId);
    if (seat === -1) return { error: 'You are not playing' };
    if (action?.type !== 'flip') return { error: 'Unknown action' };
    const i = action.index;
    if (!Number.isInteger(i) || i < 0 || i >= state.faces.length) return { error: 'Invalid card' };

    if (state.phase === 'reveal') {
      // The next player may cut the reveal short by flipping straight away.
      if (seat !== (state.turn + 1) % state.seats.length) return { error: 'Wait for the cards to flip back' };
      endReveal(state);
    }
    if (seat !== state.turn) return { error: 'Not your turn' };
    if (state.matchedBy[i] !== null) return { error: 'That pair is already found' };
    if (state.up.includes(i)) return { error: 'That card is already face up' };

    state.up.push(i);
    state.flips++;
    if (state.up.length < 2) return { state };

    const [a, b] = state.up as [number, number];
    const match = state.faces[a] === state.faces[b];
    state.last = { cards: [a, b], match, seat };
    if (match) {
      state.matchedBy[a] = state.matchedBy[b] = seat;
      state.scores[seat]++;
      state.up = [];
      state.streak++;
      // Classic rules: a match earns another turn.
    } else {
      state.phase = 'reveal';
      state.deadline = Date.now() + MEMORY_REVEAL_MS;
    }
    return { state };
  },

  nextTick(state) {
    return state.phase === 'reveal' ? state.deadline : null;
  },

  tick(state, now) {
    if (state.phase !== 'reveal') return { error: 'Nothing to do' };
    if (state.deadline != null && now < state.deadline - SLACK) return { error: 'Too early' };
    endReveal(state);
    return { state };
  },

  view(state) {
    const showing = new Set(state.up);
    return {
      seats: state.seats,
      rows: state.rows,
      cols: state.cols,
      cards: state.faces.map((face, i) => ({
        face: showing.has(i) || state.matchedBy[i] !== null ? face : null,
        by: state.matchedBy[i],
      })),
      up: [...state.up],
      phase: state.phase,
      deadline: state.deadline,
      turn: state.turn,
      next: state.phase === 'reveal' ? (state.turn + 1) % state.seats.length : state.turn,
      scores: [...state.scores],
      flips: state.flips,
      last: state.last,
      streak: state.streak,
      pairsLeft: state.matchedBy.filter((m) => m === null).length / 2,
    };
  },

  result(state) {
    if (state.matchedBy.some((m) => m === null)) return null;
    const best = Math.max(...state.scores);
    const winners = state.seats.filter((_, i) => state.scores[i] === best);
    const pairs = `${best} pair${best === 1 ? '' : 's'}`;
    if (winners.length === state.seats.length) return { winners: [], draw: true, summary: `Everyone tied on ${pairs}` };
    if (winners.length > 1) return { winners, summary: `Tied on ${pairs}` };
    return { winners, summary: `Won with ${pairs}` };
  },

  // Optional turn timer (turntimer.ts): out of time → random face-down cards are flipped for you.
  turnTimer: {
    // The clock covers one pair of flips; a match (another go) starts a fresh one.
    waiting: (s) => (s.phase === 'pick' ? { player: s.seats[s.turn], key: `${s.turn}:${s.flips - s.up.length}` } : null),
    timeout(s, pid, random) {
      let r: ActionReturn<MemoryState> = { error: 'Nothing to flip' };
      while (s.phase === 'pick' && s.seats[s.turn] === pid && s.up.length < 2) {
        const down = s.faces.flatMap((_, i) => (s.matchedBy[i] === null && !s.up.includes(i) ? [i] : []));
        if (!down.length) break;
        r = memory.action(s, pid, { type: 'flip', index: down[Math.min(down.length - 1, Math.floor(random() * down.length))] }, random);
        if ('error' in r) break;
        if (s.up.length === 0) break; // a match: the pair is done
      }
      return r;
    },
  },
};
