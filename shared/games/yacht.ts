import type { ActionReturn, GameModule, PlayerId } from './types.ts';

/**
 * Yacht: the traditional dice-category game for 1–6 players.
 *
 * Each turn: roll five dice up to three times, holding any between rolls, then score the dice in one open
 * category of your scorecard (a zero if they don't fit). Thirteen rounds fill the card; highest total wins.
 * Upper section (ones … sixes) scores the matching dice; 63 or more there earns a 35-point bonus.
 */

export const CATEGORIES = [
  'ones',
  'twos',
  'threes',
  'fours',
  'fives',
  'sixes',
  'threeKind',
  'fourKind',
  'fullHouse',
  'smallStraight',
  'largeStraight',
  'yacht',
  'chance',
] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_NAMES: Record<Category, string> = {
  ones: 'Ones',
  twos: 'Twos',
  threes: 'Threes',
  fours: 'Fours',
  fives: 'Fives',
  sixes: 'Sixes',
  threeKind: 'Three of a kind',
  fourKind: 'Four of a kind',
  fullHouse: 'Full house',
  smallStraight: 'Small straight',
  largeStraight: 'Large straight',
  yacht: 'Yacht',
  chance: 'Chance',
};

export const UPPER: Category[] = ['ones', 'twos', 'threes', 'fours', 'fives', 'sixes'];
export const BONUS_AT = 63;
export const BONUS = 35;
export const ROLLS = 3;
export const DICE = 5;

export type Card = Partial<Record<Category, number>>;

export interface YachtState {
  seats: PlayerId[];
  cards: Card[];
  /** Seats whose player left the room (skipped, can't win). */
  gone: boolean[];
  turn: number;
  /** Current dice; 0 = not rolled yet this turn. */
  dice: number[];
  held: boolean[];
  /** Rolls used this turn (0..3). */
  rolls: number;
  /** Bumps on every roll (clients animate dice). */
  rollSeq: number;
  /** The last scoring move. */
  last: { seat: number; category: Category; score: number; dice: number[]; auto: boolean } | null;
  over: boolean;
}

export type YachtAction = { type: 'roll' } | { type: 'hold'; index: number } | { type: 'score'; category: Category };

export interface YachtView extends YachtState {
  /** What each open category would score for the current dice (empty before the first roll). */
  preview: Card;
  /** 1..13 */
  round: number;
}

const counts = (dice: number[]) => {
  const c = [0, 0, 0, 0, 0, 0, 0];
  for (const d of dice) c[d]++;
  return c;
};
const sum = (dice: number[]) => dice.reduce((a, b) => a + b, 0);

/** Score of `dice` in `cat`. */
export function scoreFor(cat: Category, dice: number[]): number {
  const c = counts(dice);
  const max = Math.max(...c);
  const has = (...v: number[]) => v.every((x) => c[x] > 0);
  switch (cat) {
    case 'ones':
    case 'twos':
    case 'threes':
    case 'fours':
    case 'fives':
    case 'sixes': {
      const face = UPPER.indexOf(cat) + 1;
      return c[face] * face;
    }
    case 'threeKind':
      return max >= 3 ? sum(dice) : 0;
    case 'fourKind':
      return max >= 4 ? sum(dice) : 0;
    case 'fullHouse':
      return c.includes(3) && c.includes(2) ? 25 : 0;
    case 'smallStraight':
      return has(1, 2, 3, 4) || has(2, 3, 4, 5) || has(3, 4, 5, 6) ? 30 : 0;
    case 'largeStraight':
      return has(1, 2, 3, 4, 5) || has(2, 3, 4, 5, 6) ? 40 : 0;
    case 'yacht':
      return max === 5 ? 50 : 0;
    case 'chance':
      return sum(dice);
  }
}

export interface Totals {
  upper: number;
  bonus: number;
  lower: number;
  total: number;
}

export function totals(card: Card): Totals {
  const upper = UPPER.reduce((a, k) => a + (card[k] ?? 0), 0);
  const bonus = upper >= BONUS_AT ? BONUS : 0;
  const lower = CATEGORIES.filter((k) => !UPPER.includes(k)).reduce((a, k) => a + (card[k] ?? 0), 0);
  return { upper, bonus, lower, total: upper + bonus + lower };
}

const filled = (card: Card) => CATEGORIES.filter((k) => card[k] !== undefined).length;

/** Which category to give up when nothing scores (cheapest first). Also breaks ties between equal scores. */
const SACRIFICE: Category[] = [
  'ones',
  'yacht',
  'twos',
  'fourKind',
  'largeStraight',
  'threes',
  'smallStraight',
  'fullHouse',
  'threeKind',
  'fours',
  'fives',
  'sixes',
  'chance',
];

/** The open category with the highest score for `dice` (ties: the cheapest to fill). */
export function bestCategory(card: Card, dice: number[]): Category {
  let best: Category | null = null;
  let bestScore = -1;
  for (const k of SACRIFICE) {
    if (card[k] !== undefined) continue;
    const v = scoreFor(k, dice);
    if (v > bestScore) {
      best = k;
      bestScore = v;
    }
  }
  return best!;
}

const rollDie = (random: () => number) => Math.min(6, 1 + Math.floor(random() * 6));

/** Moves to the next seat still playing with open categories; ends the game when nobody has any. */
function advance(s: YachtState) {
  s.dice = Array(DICE).fill(0);
  s.held = Array(DICE).fill(false);
  s.rolls = 0;
  const n = s.seats.length;
  for (let k = 1; k <= n; k++) {
    const t = (s.turn + k) % n;
    if (!s.gone[t] && filled(s.cards[t]) < CATEGORIES.length) {
      s.turn = t;
      return;
    }
  }
  s.over = true;
}

function doRoll(s: YachtState, random: () => number): ActionReturn<YachtState> {
  if (s.rolls >= ROLLS) return { error: 'No rolls left — pick a category' };
  if (s.rolls === 0) s.held = Array(DICE).fill(false);
  s.dice = s.dice.map((d, i) => (s.held[i] ? d : rollDie(random)));
  s.rolls++;
  s.rollSeq++;
  return { state: s };
}

function doScore(s: YachtState, cat: Category, auto = false): ActionReturn<YachtState> {
  if (s.rolls === 0) return { error: 'Roll the dice first' };
  if (!CATEGORIES.includes(cat)) return { error: 'Unknown category' };
  const card = s.cards[s.turn];
  if (card[cat] !== undefined) return { error: 'That box is already filled' };
  const score = scoreFor(cat, s.dice);
  card[cat] = score;
  s.last = { seat: s.turn, category: cat, score, dice: s.dice.slice(), auto };
  advance(s);
  return { state: s };
}

/** Round number (1..13) of the player to move. */
export const roundOf = (s: YachtState) => Math.min(CATEGORIES.length, filled(s.cards[s.turn]) + 1);

export const yacht: GameModule<YachtState, YachtAction, YachtView> = {
  meta: {
    id: 'yacht',
    name: 'Yacht',
    description: 'Five dice, three rolls, thirteen boxes to fill. Chase straights, full houses and the 50-point Yacht.',
    icon: '⛵',
    minPlayers: 1,
    maxPlayers: 6,
    // Only so a player who leaves is dropped (their turns skipped) instead of stopping everyone's game.
    joinMidGame: true,
    lateJoiners: 'watch',
  },

  setup({ players }) {
    const seats = players.slice(0, 6);
    return {
      seats,
      cards: seats.map(() => ({})),
      gone: seats.map(() => false),
      turn: 0,
      dice: Array(DICE).fill(0),
      held: Array(DICE).fill(false),
      rolls: 0,
      rollSeq: 0,
      last: null,
      over: false,
    };
  },

  action(state, playerId, action, random) {
    if (state.over) return { error: 'Game is over' };
    const seat = state.seats.indexOf(playerId);
    if (seat === -1 || state.gone[seat]) return { error: 'You are not playing' };
    if (seat !== state.turn) return { error: 'Not your turn' };
    switch (action?.type) {
      case 'roll':
        return doRoll(state, random);
      case 'hold': {
        const i = action.index;
        if (!Number.isInteger(i) || i < 0 || i >= DICE) return { error: 'No such die' };
        if (state.rolls === 0) return { error: 'Roll the dice first' };
        if (state.rolls >= ROLLS) return { error: 'No rolls left — pick a category' };
        state.held[i] = !state.held[i];
        return { state };
      }
      case 'score':
        return doScore(state, action.category);
      default:
        return { error: 'Unknown action' };
    }
  },

  view(state) {
    const preview: Card = {};
    if (!state.over && state.rolls > 0) {
      const card = state.cards[state.turn];
      for (const k of CATEGORIES) if (card[k] === undefined) preview[k] = scoreFor(k, state.dice);
    }
    return { ...state, preview, round: roundOf(state) };
  },

  result(state) {
    if (!state.over) return null;
    const live = state.seats.map((_, i) => i).filter((i) => !state.gone[i]);
    if (!live.length) return { winners: [], draw: true, summary: 'Everyone left' };
    const score = (i: number) => totals(state.cards[i]).total;
    const best = Math.max(...live.map(score));
    const winners = live.filter((i) => score(i) === best).map((i) => state.seats[i]);
    if (live.length === 1 && state.seats.length === 1) return { winners, summary: `Final score: ${best}` };
    if (winners.length > 1 && winners.length === live.length) return { winners: [], draw: true, summary: `Everyone tied on ${best}` };
    return { winners, summary: winners.length > 1 ? `Shared win on ${best} points` : `Top score: ${best} points` };
  },

  playerLeft(state, playerId) {
    const seat = state.seats.indexOf(playerId);
    if (seat === -1 || state.over || state.gone[seat]) return { state };
    state.gone[seat] = true;
    // On their turn: move on (this ends the game if nobody is left).
    if (state.turn === seat) advance(state);
    return { state };
  },

  // Optional turn timer: out of time → roll if you haven't, then score the best open category.
  turnTimer: {
    waiting: (s) => (s.over ? null : { player: s.seats[s.turn], key: `${s.turn}:${filled(s.cards[s.turn])}` }),
    timeout(s, _pid, random) {
      if (s.rolls === 0) doRoll(s, random);
      return doScore(s, bestCategory(s.cards[s.turn], s.dice), true);
    },
  },
};
