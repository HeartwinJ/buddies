import type { GameModule, GameResult, PlayerId } from './types.ts';
import { shuffledDeck, type Card } from './cards.ts';
import { evaluate } from './poker-eval.ts';

/**
 * Texas Hold'em for 2–8 players, played for chips (no real money) until one player has them all.
 *
 * Blinds follow the dead-button rule: from hand 2 on, the big blind moves to the next player still in after
 * last hand's big blind; last hand's big blind posts the small blind (if they busted, no small blind is posted
 * that hand); the button goes to last hand's small-blind seat, even if that player has busted (a "dead"
 * button on an empty seat). So nobody skips the big blind or posts it twice in a row. Heads-up: the big blind
 * still moves on one; the other player has the button, posts the small blind, acts first pre-flop and last
 * after. Everyone gets two hole
 * cards; betting rounds pre-flop, after the flop (3 board cards), the turn and the river. On your turn: fold,
 * check (nothing to call), call, bet/raise, or go all-in. A raise must be at least the size of the previous
 * bet/raise in that round (minimum the big blind); an all-in for less doesn't reopen the raising for players
 * who have already acted. Side pots are built from what each player put in; at the showdown each pot goes to
 * the best five-card hand among the players in it (split evenly; an odd chip goes to the first winner left
 * of the button). A player with no chips is out. Blinds can double every N hands.
 *
 * Showdown: the last player to bet or raise on the river shows first; if nobody did (or the board was run
 * out all-in), the first player still in left of the button. Going round from there, a player shows only if
 * their hand beats or ties the best hand already shown in at least one contested pot they're in; otherwise
 * it's mucked automatically (there's no "always show" choice). Every pot winner therefore shows.
 *
 * All-in runout: once the betting is closed with at most one player able to bet and two or more still in, the
 * hands still in turn face up and the rest of the board comes out one street at a time (a pause before each,
 * a longer one before the river), so everyone watches it happen.
 *
 * Hidden information: hole cards are only in their owner's view, until a runout or a showdown reveals them
 * (the showdown only the hands that are shown). Mucked hands and the deck are never in any other player's view.
 */

/** Time to read the result after the showdown has played out. */
export const HAND_END_MS = 6_000;
export const FOLD_END_MS = 3_000;
/** All-in runout: the pause with the cards up before each street, and before the river. */
export const RUNOUT_MS = 1_800;
export const RIVER_MS = 2_600;
/**
 * The clients' showdown sequence (hands turned over one by one, then each pot pushed to its winners). The
 * server adds its length to the hand-end pause, so the result is still on screen for the full HAND_END_MS.
 */
export const SHOW_BASE_MS = 900;
export const SHOW_HAND_MS = 900;
export const SHOW_POT_MS = 1_000;
/** A pot pushed to the last player in, without a showdown. */
export const FOLD_SHOW_MS = 1_000;

/** Length of the showdown sequence for a hand result. */
export function showMs(r: Pick<HandResult, 'uncontested' | 'shown' | 'pots'>): number {
  return r.uncontested ? FOLD_SHOW_MS : SHOW_BASE_MS + r.shown.length * SHOW_HAND_MS + r.pots.length * SHOW_POT_MS;
}

/** Deadlines need wall-clock time inside action(); tests may replace `clock.now`. */
export const clock = { now: () => Date.now() };

export type Street = 'preflop' | 'flop' | 'turn' | 'river' | 'handEnd' | 'over';

export interface Seat {
  id: PlayerId;
  chips: number;
  hole: Card[];
  /** Chips put in during the current betting round. */
  bet: number;
  /** Chips put in during this hand. */
  total: number;
  folded: boolean;
  allIn: boolean;
  /** Has acted in this betting round since the last full raise. */
  acted: boolean;
  /** May still raise in this betting round (false after a short all-in that didn't reopen the betting). */
  raiseOpen: boolean;
  /** Eliminated (no chips). */
  out: boolean;
  /** Finishing place once eliminated (1 = winner). */
  place: number | null;
}

export interface PotResult {
  amount: number;
  /** Seats that could win this pot. */
  eligible: number[];
  winners: number[];
}

export interface HandResult {
  hand: number;
  /** True when everyone else folded (no cards shown). */
  uncontested: boolean;
  pots: PotResult[];
  /** Chips each seat won this hand (net of nothing — gross amount collected). */
  won: number[];
  /** Showdown hands in the order they were shown (only seats that showed). */
  shown: { seat: number; hole: Card[]; name: string; best: Card[] }[];
  /** Seats that reached the showdown but mucked (cards stay hidden). */
  mucked: number[];
  /** Length of the clients' showdown sequence (included in the hand-end deadline). */
  showMs: number;
}

export type PokerLog =
  | { seq: number; kind: 'blind'; by: number; amount: number; big: boolean }
  | { seq: number; kind: 'fold' | 'check'; by: number }
  | { seq: number; kind: 'call'; by: number; amount: number; allIn: boolean }
  | { seq: number; kind: 'raise'; by: number; to: number; allIn: boolean; bet: boolean }
  | { seq: number; kind: 'street'; street: 'flop' | 'turn' | 'river'; cards: Card[] }
  | { seq: number; kind: 'win'; by: number; amount: number; name: string | null }
  | { seq: number; kind: 'out'; by: number; place: number }
  | { seq: number; kind: 'blinds'; sb: number; bb: number };

export interface PokerState {
  seats: Seat[];
  startChips: number;
  /** Double the blinds every this many hands (0 = never). */
  levelHands: number;
  baseBlind: number;
  sb: number;
  bb: number;
  hand: number;
  /** May be a seat whose player is out (a dead button). */
  button: number;
  /** Seat that posted the small blind, or -1 when the small blind is dead this hand. */
  sbSeat: number;
  /** The small blind's position (= sbSeat, or the busted seat when the small blind is dead). */
  sbPos: number;
  bbSeat: number;
  /** Last player to bet or raise in the current betting round (-1 = none). */
  aggressor: number;
  deck: Card[];
  board: Card[];
  street: Street;
  /** The board is being run out all-in (hands up, a street per tick). */
  runout: boolean;
  turn: number;
  currentBet: number;
  /** Size of the last full bet/raise this round (the minimum raise increment). */
  minRaise: number;
  result: HandResult | null;
  deadline: number | null;
  ready: boolean[];
  log: PokerLog[];
  seq: number;
}

export type PokerAction =
  | { type: 'fold' }
  | { type: 'check' }
  | { type: 'call' }
  /** Raise (or bet) so that your total bet this round becomes `to`. */
  | { type: 'raise'; to: number }
  | { type: 'allin' }
  | { type: 'ready' };

export interface SeatView {
  id: PlayerId;
  chips: number;
  bet: number;
  total: number;
  folded: boolean;
  allIn: boolean;
  out: boolean;
  place: number | null;
  /** Hole cards: your own, or shown at the showdown. Null when hidden. */
  hole: Card[] | null;
  /** Holds (hidden) cards in this hand. */
  inHand: boolean;
}

export interface PokerView {
  seats: SeatView[];
  board: Card[];
  street: Street;
  /** The board is being run out all-in: the hands still in are face up. */
  runout: boolean;
  turn: number;
  button: number;
  sbSeat: number;
  bbSeat: number;
  sb: number;
  bb: number;
  hand: number;
  /** Hands until the blinds double (null = never). */
  blindsUpIn: number | null;
  pot: number;
  currentBet: number;
  /** Your options when it's your turn (null otherwise). */
  options: { toCall: number; canCheck: boolean; canRaise: boolean; minTo: number; maxTo: number } | null;
  result: HandResult | null;
  deadline: number | null;
  ready: boolean[];
  log: PokerLog[];
  seq: number;
}

const LOG_MAX = 60;
/** A log entry before it gets its sequence number (Omit distributed over the union). */
type NoSeq<T> = T extends unknown ? Omit<T, 'seq'> : never;

function push(s: PokerState, e: NoSeq<PokerLog>) {
  s.log.push({ ...(e as PokerLog), seq: ++s.seq });
  if (s.log.length > LOG_MAX) s.log.splice(0, s.log.length - LOG_MAX);
}

const n = (s: PokerState) => s.seats.length;
/** In the hand (dealt in, not folded). */
const live = (p: Seat) => !p.out && !p.folded && p.hole.length > 0;
/** Can still make betting decisions. */
const canAct = (p: Seat) => live(p) && !p.allIn;

/** Next seat after `from` (exclusive) matching `pred`, or -1. */
function nextSeat(s: PokerState, from: number, pred: (p: Seat) => boolean): number {
  for (let k = 1; k <= n(s); k++) {
    const i = (from + k) % n(s);
    if (pred(s.seats[i])) return i;
  }
  return -1;
}

/** Moves chips from a seat into its bet (capped at its stack). Returns the amount moved. */
function put(p: Seat, amount: number): number {
  const a = Math.max(0, Math.min(amount, p.chips));
  p.chips -= a;
  p.bet += a;
  p.total += a;
  if (p.chips === 0) p.allIn = true;
  return a;
}

function startHand(s: PokerState, random: () => number) {
  s.hand++;
  if (s.levelHands > 0) {
    const level = Math.floor((s.hand - 1) / s.levelHands);
    const sb = s.baseBlind * 2 ** level;
    if (sb !== s.sb) {
      s.sb = sb;
      s.bb = sb * 2;
      push(s, { kind: 'blinds', sb: s.sb, bb: s.bb });
    }
  }
  for (const p of s.seats) {
    p.hole = [];
    p.bet = 0;
    p.total = 0;
    p.folded = p.out;
    p.allIn = false;
    p.acted = false;
    p.raiseOpen = true;
  }
  const inPlay = (p: Seat) => !p.out;
  const players = s.seats.filter(inPlay).length;
  if (s.hand === 1) {
    if (!inPlay(s.seats[s.button])) s.button = nextSeat(s, s.button, inPlay);
    s.sbSeat = players === 2 ? s.button : nextSeat(s, s.button, inPlay);
    s.bbSeat = nextSeat(s, s.sbSeat, inPlay);
    s.sbPos = s.sbSeat;
  } else {
    // Dead-button rule: the big blind always moves on to the next player still in.
    const prevBb = s.bbSeat;
    const prevSbPos = s.sbPos;
    s.bbSeat = nextSeat(s, prevBb, inPlay);
    if (players === 2) {
      s.sbSeat = nextSeat(s, s.bbSeat, inPlay);
      s.button = s.sbSeat;
      s.sbPos = s.sbSeat;
    } else {
      s.sbSeat = inPlay(s.seats[prevBb]) ? prevBb : -1;
      s.sbPos = prevBb;
      s.button = prevSbPos;
    }
  }
  s.aggressor = -1;
  s.runout = false;
  s.deck = shuffledDeck(random);
  s.board = [];
  s.result = null;
  s.deadline = null;
  s.ready = s.seats.map(() => false);
  // Deal two cards each, one at a time starting left of the button.
  for (let r = 0; r < 2; r++) {
    let i = s.button;
    for (let k = 0; k < players; k++) {
      i = nextSeat(s, i, inPlay);
      s.seats[i].hole.push(s.deck.pop()!);
    }
  }
  if (s.sbSeat >= 0) push(s, { kind: 'blind', by: s.sbSeat, amount: put(s.seats[s.sbSeat], s.sb), big: false });
  push(s, { kind: 'blind', by: s.bbSeat, amount: put(s.seats[s.bbSeat], s.bb), big: true });
  s.street = 'preflop';
  // Normally the big blind; less if both blinds were short all-ins.
  s.currentBet = Math.max(s.sbSeat >= 0 ? s.seats[s.sbSeat].bet : 0, s.seats[s.bbSeat].bet);
  s.minRaise = s.bb;
  s.turn = nextSeat(s, s.bbSeat, canAct);
  if (bettingDone(s)) advanceStreet(s);
}

/** The betting round is over when nobody who can act still owes a decision. */
function bettingDone(s: PokerState): boolean {
  const actors = s.seats.filter(canAct);
  if (actors.length === 0) return true;
  if (actors.length === 1) {
    // A lone player who can still act only needs to respond to a bigger bet.
    return actors[0].bet >= s.currentBet;
  }
  return actors.every((p) => p.acted && p.bet === s.currentBet);
}

function dealStreet(s: PokerState) {
  s.deck.pop(); // burn
  if (s.street === 'preflop') {
    s.board.push(s.deck.pop()!, s.deck.pop()!, s.deck.pop()!);
    s.street = 'flop';
  } else if (s.street === 'flop') {
    s.board.push(s.deck.pop()!);
    s.street = 'turn';
  } else {
    s.board.push(s.deck.pop()!);
    s.street = 'river';
  }
  push(s, { kind: 'street', street: s.street as 'flop' | 'turn' | 'river', cards: s.street === 'flop' ? s.board.slice(0, 3) : s.board.slice(-1) });
}

/** Closes the betting round and moves to the next street (or the showdown). */
function advanceStreet(s: PokerState) {
  for (;;) {
    for (const p of s.seats) {
      p.bet = 0;
      p.acted = false;
      p.raiseOpen = true;
    }
    s.currentBet = 0;
    s.minRaise = s.bb;
    if (s.street === 'river') return showdown(s);
    // With at most one player able to bet, the board is run out: hands up, then a street at a time (tick).
    if (s.seats.filter(canAct).length <= 1) return startRunout(s);
    s.aggressor = -1;
    dealStreet(s);
    if (s.seats.filter(canAct).length <= 1) continue;
    s.turn = nextSeat(s, s.button, canAct);
    return;
  }
}

function startRunout(s: PokerState) {
  s.runout = true;
  s.turn = -1;
  s.aggressor = -1;
  s.deadline = clock.now() + (s.street === 'turn' ? RIVER_MS : RUNOUT_MS);
}

/** One step of the runout: the next street, or the showdown once the river is out. */
function runoutStep(s: PokerState, now: number) {
  if (s.street === 'river') return showdown(s);
  dealStreet(s);
  s.deadline = now + (s.street === 'turn' ? RIVER_MS : RUNOUT_MS);
}

/** Splits seat contributions into pots: [{amount, eligible}], returning uncalled chips to their owner. */
export function buildPots(seats: Pick<Seat, 'total' | 'folded'>[]): { amount: number; eligible: number[] }[] {
  const levels = [...new Set(seats.map((p) => p.total).filter((t) => t > 0))].sort((a, b) => a - b);
  const pots: { amount: number; eligible: number[] }[] = [];
  let prev = 0;
  for (const level of levels) {
    let amount = 0;
    const contributors: number[] = [];
    seats.forEach((p, i) => {
      const part = Math.min(p.total, level) - Math.min(p.total, prev);
      if (part > 0) {
        amount += part;
        contributors.push(i);
      }
    });
    const eligible = contributors.filter((i) => !seats[i].folded);
    prev = level;
    if (amount === 0) continue;
    const last = pots[pots.length - 1];
    if (eligible.length === 0 && last) {
      // Only folded players reached this level: it belongs to the pot below.
      last.amount += amount;
      continue;
    }
    if (last && last.eligible.join() === eligible.join()) last.amount += amount;
    else pots.push({ amount, eligible });
  }
  return pots;
}

/** Order in which odd chips are handed out: first seat left of the button first. */
function seatOrderFrom(s: PokerState, seats: number[]): number[] {
  return [...seats].sort((a, b) => ((a - s.button - 1 + n(s)) % n(s)) - ((b - s.button - 1 + n(s)) % n(s)));
}

/**
 * Who shows and who mucks at the showdown. The river's last aggressor shows first (else the first player in
 * left of the button); then, going round, each player shows only if they beat or tie the best hand shown so
 * far in at least one contested pot they're in.
 */
export function showOrder(
  s: Pick<PokerState, 'aggressor' | 'button' | 'seats'>,
  contenders: number[],
  pots: { eligible: number[] }[],
  score: (seat: number) => number,
): { shown: number[]; mucked: number[] } {
  const count = s.seats.length;
  const first = contenders.includes(s.aggressor) ? s.aggressor : (s.button + 1) % count;
  const order = [...contenders].sort((a, b) => ((a - first + count) % count) - ((b - first + count) % count));
  const contested = pots.map((p) => p.eligible.filter((i) => contenders.includes(i))).filter((e) => e.length > 1);
  const bestShown = contested.map(() => -Infinity);
  const shown: number[] = [];
  const mucked: number[] = [];
  for (const i of order) {
    const mine = contested.map((e, k) => (e.includes(i) ? k : -1)).filter((k) => k >= 0);
    if (mine.length === 0 || mine.some((k) => score(i) >= bestShown[k])) {
      shown.push(i);
      for (const k of mine) bestShown[k] = Math.max(bestShown[k], score(i));
    } else mucked.push(i);
  }
  return { shown, mucked };
}

function showdown(s: PokerState) {
  const contenders = s.seats.map((p, i) => (live(p) ? i : -1)).filter((i) => i >= 0);
  const values = new Map(contenders.map((i) => [i, evaluate([...s.seats[i].hole, ...s.board])]));
  const won = s.seats.map(() => 0);
  const pots: PotResult[] = buildPots(s.seats).map((pot) => {
    const elig = pot.eligible.filter((i) => values.has(i));
    const top = Math.max(...elig.map((i) => values.get(i)!.score));
    const winners = seatOrderFrom(s, elig.filter((i) => values.get(i)!.score === top));
    const share = Math.floor(pot.amount / winners.length);
    let odd = pot.amount - share * winners.length;
    for (const w of winners) {
      won[w] += share + (odd > 0 ? 1 : 0);
      odd--;
    }
    return { amount: pot.amount, eligible: pot.eligible, winners };
  });
  const { shown, mucked } = showOrder(s, contenders, pots, (i) => values.get(i)!.score);
  s.result = {
    hand: s.hand,
    uncontested: false,
    pots,
    won,
    shown: shown.map((i) => ({ seat: i, hole: s.seats[i].hole, name: values.get(i)!.name, best: values.get(i)!.best })),
    mucked,
    showMs: 0,
  };
  s.result.showMs = showMs(s.result);
  for (const [i, amount] of won.entries()) if (amount > 0) push(s, { kind: 'win', by: i, amount, name: values.get(i)!.name });
  finishHand(s, s.result.showMs + HAND_END_MS);
}

function foldWin(s: PokerState, winner: number) {
  const amount = s.seats.reduce((a, p) => a + p.total, 0);
  const won = s.seats.map((_, i) => (i === winner ? amount : 0));
  s.result = { hand: s.hand, uncontested: true, pots: [{ amount, eligible: [winner], winners: [winner] }], won, shown: [], mucked: [], showMs: FOLD_SHOW_MS };
  push(s, { kind: 'win', by: winner, amount, name: null });
  finishHand(s, FOLD_SHOW_MS + FOLD_END_MS);
}

function finishHand(s: PokerState, pauseMs: number) {
  s.result!.won.forEach((w, i) => (s.seats[i].chips += w));
  for (const p of s.seats) {
    p.bet = 0;
  }
  // Eliminations: players who started the hand and ended it broke. Ties for place share the better place
  // order by chips at the start of the hand (more chips → better place).
  const broke = s.seats
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => !p.out && p.chips === 0)
    .sort((a, b) => b.p.total - a.p.total);
  let remaining = s.seats.filter((p) => !p.out).length;
  for (const { p, i } of broke.reverse()) {
    p.out = true;
    p.place = remaining--;
    push(s, { kind: 'out', by: i, place: p.place });
  }
  const left = s.seats.filter((p) => !p.out);
  s.turn = -1;
  s.runout = false;
  if (left.length <= 1) {
    if (left[0]) left[0].place = 1;
    s.street = 'over';
    s.deadline = null;
    return;
  }
  s.street = 'handEnd';
  s.deadline = clock.now() + pauseMs;
}

/** After a seat acted: end the hand, close the round, or pass the turn. */
function afterAction(s: PokerState, from: number) {
  const inHand = s.seats.map((p, i) => (live(p) ? i : -1)).filter((i) => i >= 0);
  if (inHand.length === 1) return foldWin(s, inHand[0]);
  if (bettingDone(s)) return advanceStreet(s);
  s.turn = nextSeat(s, from, (p) => canAct(p) && (!p.acted || p.bet < s.currentBet));
}

/** Applies a raise to `to` for seat i (validated by the caller). */
function raiseTo(s: PokerState, i: number, to: number) {
  const p = s.seats[i];
  const wasBet = s.currentBet === 0;
  const inc = to - s.currentBet;
  put(p, to - p.bet);
  if (inc >= s.minRaise) {
    s.minRaise = inc;
    for (const q of s.seats) {
      if (q === p) continue;
      q.acted = false;
      q.raiseOpen = true;
    }
  } else {
    // Short all-in: those who already acted must respond but may not re-raise.
    for (const q of s.seats) {
      if (q === p) continue;
      if (q.acted) q.raiseOpen = false;
      q.acted = false;
    }
  }
  s.currentBet = to;
  s.aggressor = i;
  push(s, { kind: 'raise', by: i, to, allIn: p.allIn, bet: wasBet });
}

export function optionsFor(s: PokerState, i: number): PokerView['options'] {
  const p = s.seats[i];
  if (!p || s.turn !== i || !canAct(p) || !['preflop', 'flop', 'turn', 'river'].includes(s.street)) return null;
  const toCall = Math.min(s.currentBet - p.bet, p.chips);
  const maxTo = p.bet + p.chips;
  const minTo = Math.min(maxTo, s.currentBet + s.minRaise);
  // Raising needs chips beyond the call, and the raise right.
  const canRaise = p.raiseOpen && maxTo > s.currentBet;
  return { toCall, canCheck: s.currentBet === p.bet, canRaise, minTo, maxTo };
}

const num = (v: unknown, choices: number[], d: number) => (choices.includes(Number(v)) ? Number(v) : d);

export const poker: GameModule<PokerState, PokerAction, PokerView> = {
  meta: {
    id: 'poker',
    name: 'Poker',
    description: 'Texas Hold’em for chips — bluff, bet and knock everyone out.',
    icon: '♠️',
    minPlayers: 2,
    maxPlayers: 8,
    options: [
      {
        key: 'chips',
        label: 'Starting chips',
        type: 'select',
        choices: [
          { value: 500, label: '500' },
          { value: 1000, label: '1,000' },
          { value: 2000, label: '2,000' },
        ],
        default: 1000,
      },
      {
        key: 'blindsUp',
        label: 'Blinds double',
        type: 'select',
        choices: [
          { value: 10, label: 'Every 10 hands' },
          { value: 20, label: 'Every 20 hands' },
          { value: 0, label: 'Never' },
        ],
        default: 10,
      },
    ],
  },

  setup({ players, options, random }) {
    const startChips = num(options.chips, [500, 1000, 2000], 1000);
    const s: PokerState = {
      seats: players.map((id) => ({
        id, chips: startChips, hole: [], bet: 0, total: 0, folded: false, allIn: false, acted: false, raiseOpen: true, out: false, place: null,
      })),
      startChips,
      levelHands: num(options.blindsUp, [0, 10, 20], 10),
      baseBlind: 10,
      sb: 10,
      bb: 20,
      hand: 0,
      // The first hand's button is the last seat, so the first seat posts the small blind (3+ players).
      button: players.length - 1,
      sbSeat: 0,
      sbPos: 0,
      bbSeat: 0,
      aggressor: -1,
      deck: [],
      board: [],
      street: 'preflop',
      runout: false,
      turn: -1,
      currentBet: 0,
      minRaise: 20,
      result: null,
      deadline: null,
      ready: players.map(() => false),
      log: [],
      seq: 0,
    };
    startHand(s, random);
    return s;
  },

  action(s, playerId, a, random) {
    if (s.street === 'over') return { error: 'The game is over' };
    const i = s.seats.findIndex((p) => p.id === playerId);
    if (i < 0) return { error: 'You are not playing' };
    const p = s.seats[i];
    if (a?.type === 'ready') {
      if (s.street !== 'handEnd') return { error: 'The hand is still going' };
      s.ready[i] = true;
      if (s.seats.every((q, k) => q.out || s.ready[k])) startHand(s, random);
      return { state: s };
    }
    const opts = optionsFor(s, i);
    if (!opts) return { error: s.street === 'handEnd' ? 'The hand is over' : 'Not your turn' };
    switch (a?.type) {
      case 'fold':
        p.folded = true;
        push(s, { kind: 'fold', by: i });
        break;
      case 'check':
        if (!opts.canCheck) return { error: `You need to call ${opts.toCall} or fold` };
        push(s, { kind: 'check', by: i });
        break;
      case 'call': {
        if (opts.canCheck) {
          push(s, { kind: 'check', by: i });
          break;
        }
        const amount = put(p, opts.toCall);
        push(s, { kind: 'call', by: i, amount, allIn: p.allIn });
        break;
      }
      case 'raise': {
        const to = a.to;
        if (!Number.isInteger(to)) return { error: 'Pick an amount' };
        if (!opts.canRaise) return { error: 'You can only call or fold' };
        if (to > opts.maxTo) return { error: 'You don’t have that many chips' };
        if (to < opts.minTo) return { error: `The minimum is ${opts.minTo}` };
        raiseTo(s, i, to);
        break;
      }
      case 'allin': {
        if (opts.canRaise && opts.maxTo > s.currentBet) raiseTo(s, i, opts.maxTo);
        else {
          const amount = put(p, p.chips);
          push(s, { kind: 'call', by: i, amount, allIn: true });
        }
        break;
      }
      default:
        return { error: 'Unknown action' };
    }
    p.acted = true;
    afterAction(s, i);
    return { state: s };
  },

  nextTick(s) {
    return s.street === 'handEnd' || s.runout ? s.deadline : null;
  },

  tick(s, now, random) {
    if ((s.street !== 'handEnd' && !s.runout) || s.deadline == null || now < s.deadline - 50) return { error: 'Too early' };
    if (s.runout) runoutStep(s, now);
    else startHand(s, random);
    return { state: s };
  },

  view(s, playerId) {
    const me = s.seats.findIndex((p) => p.id === playerId);
    const shown = new Map((s.result?.shown ?? []).map((x) => [x.seat, x.hole]));
    return {
      seats: s.seats.map((p, i) => ({
        id: p.id,
        chips: p.chips,
        bet: p.bet,
        total: p.total,
        folded: p.folded,
        allIn: p.allIn,
        out: p.out,
        place: p.place,
        hole: i === me && p.hole.length ? p.hole : (shown.get(i) ?? (s.runout && live(p) ? p.hole : null)),
        inHand: live(p),
      })),
      board: s.board,
      street: s.street,
      runout: s.runout,
      turn: s.turn,
      button: s.button,
      sbSeat: s.sbSeat,
      bbSeat: s.bbSeat,
      sb: s.sb,
      bb: s.bb,
      hand: s.hand,
      blindsUpIn: s.levelHands > 0 ? s.levelHands - ((s.hand - 1) % s.levelHands) : null,
      pot: s.seats.reduce((a, p) => a + p.total, 0),
      currentBet: s.currentBet,
      options: me >= 0 ? optionsFor(s, me) : null,
      result: s.result,
      deadline: s.deadline,
      ready: s.ready,
      log: s.log,
      seq: s.seq,
    };
  },

  result(s): GameResult | null {
    if (s.street !== 'over') return null;
    const w = s.seats.find((p) => !p.out);
    return w ? { winners: [w.id], summary: `Won all the chips in ${s.hand} hand${s.hand === 1 ? '' : 's'}` } : { winners: [], draw: true };
  },

  // Optional turn timer (turntimer.ts): out of time → check if you can, otherwise fold.
  turnTimer: {
    waiting: (s) => (optionsFor(s, s.turn) ? { player: s.seats[s.turn].id, key: `${s.hand}:${s.seq}` } : null),
    timeout(s, pid, random) {
      const opts = optionsFor(s, s.turn);
      return poker.action(s, pid, { type: opts?.canCheck ? 'check' : 'fold' }, random);
    },
  },
};
