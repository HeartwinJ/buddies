import type { GameModule, GameResult, PlayerId } from './types.ts';

/**
 * Liar's Dice for 2–6 players (a traditional bluffing game, public domain).
 * Everyone starts with 5 dice hidden under a cup. Each round all dice are re-rolled; you see only your own.
 * Starting with the round's opener and going round the table, each player either raises the bid
 * ("there are at least N dice showing F on the whole table") or calls "Liar!" on the previous bid.
 * On a call every cup is lifted: if the bid holds, the caller loses a die, otherwise the bidder does.
 * Whoever lost a die opens the next round (or the next player still in, if they're out). Last one with dice wins.
 *
 * Bids must go up: more dice, or the same number of a higher face.
 * Lobby options:
 * - "Ones wild" (on by default): 1s count towards every other face. You can't open on 1s, and bidding on 1s
 *   uses the classic halving rule: from a bid of N of a face you may bid ceil(N/2) ones; from N ones you must
 *   go to at least 2N+1 of another face.
 * - "Spot on" (off by default): instead of raising or calling Liar, claim the bid is exactly right. If it is,
 *   you win back a lost die (up to 5); if not, you lose a die.
 *
 * The reveal's deadline leaves time for the table to lift the cups one by one (revealMs).
 *
 * Hidden information: view() shows only your own dice while bidding; everyone's dice appear only in the
 * reveal after a call.
 */

export const START_DICE = 5;

// The reveal is paced on the table (the cups come up one by one, then the verdict); the next round waits for it.
/** The call: "Liar!" / "Spot on!" before the first cup comes up. */
export const CALL_MS = 1400;
/** Each cup lifted and its dice counted. */
export const CUP_MS = 750;
/** The count against the bid, and who was right. */
export const VERDICT_MS = 1700;
/** A die taken away (or given back). */
export const LOSE_MS = 1100;
/** Someone is out. */
export const OUT_MS = 1400;
/** Time to take it in before the next round starts by itself. */
export const READ_MS = 4000;

/** How long the table takes to show a reveal. */
export function revealShowMs(r: Reveal): number {
  const cups = r.dice.filter((d) => d.length > 0).length;
  return CALL_MS + cups * CUP_MS + VERDICT_MS + (r.loser != null || r.gainer != null ? LOSE_MS : 0) + (r.eliminated ? OUT_MS : 0);
}

/** From the call to the next round starting by itself. */
export const revealMs = (r: Reveal) => revealShowMs(r) + READ_MS;

/** Deadlines need wall-clock time inside action(); tests may replace `clock.now`. */
export const clock = { now: () => Date.now() };

export interface Bid {
  qty: number;
  face: number;
}

export interface BidEntry extends Bid {
  by: number;
}

export interface Reveal {
  /** The round it ended. */
  round: number;
  kind: 'liar' | 'spot';
  /** Who called. */
  caller: number;
  /** Who made the bid being challenged. */
  bidder: number;
  bid: Bid;
  /** Every player's dice at the call (empty for players already out). */
  dice: number[][];
  /** How many dice counted for the bid (wild 1s included). */
  actual: number;
  /** Who lost a die (null when a correct "spot on" won one back). */
  loser: number | null;
  /** Who won a die back (correct spot on). */
  gainer: number | null;
  /** The loser is out of the game. */
  eliminated: boolean;
}

export type LiarsLog =
  | { seq: number; kind: 'bid'; by: number; qty: number; face: number }
  | { seq: number; kind: 'call'; by: number; spot: boolean }
  | { seq: number; kind: 'round'; round: number; opener: number };

export interface LiarsState {
  players: PlayerId[];
  rules: { onesWild: boolean; spotOn: boolean };
  /** Each player's current dice (length = dice left). */
  dice: number[][];
  phase: 'bid' | 'reveal' | 'over';
  round: number;
  turn: number;
  /** Bids made this round, oldest first. */
  bids: BidEntry[];
  /** The last call's result (kept through the next round's bidding as "last round"). */
  reveal: Reveal | null;
  /** Reveal phase: when the next round starts. */
  deadline: number | null;
  ready: boolean[];
  /** Elimination order (first out first). */
  out: number[];
  log: LiarsLog[];
  seq: number;
}

export type LiarsAction =
  | { type: 'bid'; qty: number; face: number }
  | { type: 'liar' }
  | { type: 'spot' }
  | { type: 'ready' };

export interface LiarsView {
  players: PlayerId[];
  rules: LiarsState['rules'];
  /** Your dice (null for spectators). */
  mine: number[] | null;
  diceCounts: number[];
  total: number;
  phase: LiarsState['phase'];
  round: number;
  turn: number;
  bids: BidEntry[];
  reveal: Reveal | null;
  deadline: number | null;
  ready: boolean[];
  out: number[];
  log: LiarsLog[];
  seq: number;
}

const LOG_MAX = 40;
type NoSeq<T> = T extends unknown ? Omit<T, 'seq'> : never;

function push(s: LiarsState, e: NoSeq<LiarsLog>) {
  s.log.push({ ...(e as LiarsLog), seq: ++s.seq });
  if (s.log.length > LOG_MAX) s.log.splice(0, s.log.length - LOG_MAX);
}

const roll = (random: () => number) => Math.min(6, 1 + Math.floor(random() * 6));
export const totalDice = (dice: number[][]) => dice.reduce((a, d) => a + d.length, 0);
const alive = (s: LiarsState) => s.dice.map((d, i) => (d.length > 0 ? i : -1)).filter((i) => i >= 0);

/** Next player (after `from`) who still has dice. */
function nextAlive(s: LiarsState, from: number): number {
  const n = s.players.length;
  for (let k = 1; k <= n; k++) {
    const i = (from + k) % n;
    if (s.dice[i].length > 0) return i;
  }
  return from;
}

/** How many dice count for a bid on `face`. */
export function countFor(dice: number[][], face: number, onesWild: boolean): number {
  let c = 0;
  for (const d of dice) for (const v of d) if (v === face || (onesWild && face !== 1 && v === 1)) c++;
  return c;
}

/**
 * Whether `next` is a legal bid after `prev` (null = opening bid), with `total` dice on the table.
 * Returns null when legal, or a short reason.
 */
export function bidError(prev: Bid | null, next: Bid, total: number, onesWild: boolean): string | null {
  const { qty, face } = next;
  if (!Number.isInteger(qty) || !Number.isInteger(face) || face < 1 || face > 6) return 'Pick a face from 1 to 6';
  if (qty < 1 || qty > total) return `Bid between 1 and ${total} dice`;
  if (!prev) return onesWild && face === 1 ? 'You can’t open on 1s while they’re wild' : null;
  if (!onesWild || (prev.face !== 1 && face !== 1)) {
    return qty > prev.qty || (qty === prev.qty && face > prev.face) ? null : 'Raise the number, or keep it and pick a higher face';
  }
  if (prev.face !== 1) return qty >= Math.ceil(prev.qty / 2) ? null : `Bid at least ${Math.ceil(prev.qty / 2)} ones`;
  if (face === 1) return qty > prev.qty ? null : 'Bid more ones';
  return qty >= prev.qty * 2 + 1 ? null : `Bid at least ${prev.qty * 2 + 1} after ones`;
}

/** The smallest legal quantity for `face` after `prev`, or null if none fits on the table. */
export function minQty(prev: Bid | null, face: number, total: number, onesWild: boolean): number | null {
  for (let q = 1; q <= total; q++) if (!bidError(prev, { qty: q, face }, total, onesWild)) return q;
  return null;
}

const lastBid = (s: LiarsState): BidEntry | null => s.bids[s.bids.length - 1] ?? null;

function startRound(s: LiarsState, opener: number, random: () => number) {
  s.round++;
  s.dice = s.dice.map((d) => d.map(() => roll(random)));
  s.phase = 'bid';
  s.bids = [];
  s.turn = s.dice[opener].length ? opener : nextAlive(s, opener);
  s.deadline = null;
  s.ready = s.players.map(() => false);
  push(s, { kind: 'round', round: s.round, opener: s.turn });
}

function call(s: LiarsState, me: number, spot: boolean) {
  const bid = lastBid(s)!;
  const actual = countFor(s.dice, bid.face, s.rules.onesWild);
  let loser: number | null;
  let gainer: number | null = null;
  if (spot) {
    if (actual === bid.qty) {
      loser = null;
      if (s.dice[me].length < START_DICE) {
        gainer = me;
      }
    } else loser = me;
  } else loser = actual >= bid.qty ? me : bid.by;
  push(s, { kind: 'call', by: me, spot });
  s.reveal = {
    round: s.round,
    kind: spot ? 'spot' : 'liar',
    caller: me,
    bidder: bid.by,
    bid: { qty: bid.qty, face: bid.face },
    dice: s.dice.map((d) => [...d]),
    actual,
    loser,
    gainer,
    eliminated: false,
  };
  if (loser != null) {
    s.dice[loser].pop();
    if (s.dice[loser].length === 0) {
      s.reveal.eliminated = true;
      s.out.push(loser);
    }
  }
  if (gainer != null) s.dice[gainer].push(1);
  // The loser (or the spot-on caller) opens the next round.
  s.turn = loser ?? me;
  if (alive(s).length <= 1) {
    s.phase = 'over';
    s.deadline = null;
    return;
  }
  s.phase = 'reveal';
  s.deadline = clock.now() + revealMs(s.reveal);
  s.ready = s.players.map(() => false);
}

const onOff = (v: unknown, d: boolean) => (v === 'on' ? true : v === 'off' ? false : d);

export const liarsdice: GameModule<LiarsState, LiarsAction, LiarsView> = {
  meta: {
    id: 'liarsdice',
    name: 'Liar’s Dice',
    description: 'Hidden dice, bold bids — call “Liar!” when someone’s bluffing.',
    icon: '🤫',
    minPlayers: 2,
    maxPlayers: 6,
    options: [
      {
        key: 'onesWild',
        label: 'Ones wild',
        type: 'select',
        choices: [
          { value: 'on', label: 'On' },
          { value: 'off', label: 'Off' },
        ],
        default: 'on',
      },
      {
        key: 'spotOn',
        label: '“Spot on” calls',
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
    const s: LiarsState = {
      players: [...players],
      rules: { onesWild: onOff(options.onesWild, true), spotOn: onOff(options.spotOn, false) },
      dice: players.map(() => Array(START_DICE).fill(1)),
      phase: 'bid',
      round: 0,
      turn: 0,
      bids: [],
      reveal: null,
      deadline: null,
      ready: players.map(() => false),
      out: [],
      log: [],
      seq: 0,
    };
    startRound(s, 0, random);
    return s;
  },

  action(s, playerId, a, random) {
    if (s.phase === 'over') return { error: 'The game is over' };
    const me = s.players.indexOf(playerId);
    if (me < 0) return { error: 'You are not playing' };
    switch (a?.type) {
      case 'bid': {
        if (s.phase !== 'bid') return { error: 'Not bidding now' };
        if (me !== s.turn) return { error: 'Not your turn' };
        const bid = { qty: Number(a.qty), face: Number(a.face) };
        const err = bidError(lastBid(s), bid, totalDice(s.dice), s.rules.onesWild);
        if (err) return { error: err };
        s.bids.push({ ...bid, by: me });
        push(s, { kind: 'bid', by: me, ...bid });
        s.turn = nextAlive(s, me);
        return { state: s };
      }
      case 'liar':
      case 'spot': {
        if (s.phase !== 'bid') return { error: 'Not bidding now' };
        if (me !== s.turn) return { error: 'Not your turn' };
        if (!lastBid(s)) return { error: 'Nobody has bid yet' };
        if (a.type === 'spot' && !s.rules.spotOn) return { error: '“Spot on” is off in this game' };
        call(s, me, a.type === 'spot');
        return { state: s };
      }
      case 'ready': {
        if (s.phase !== 'reveal') return { error: 'Not between rounds' };
        s.ready[me] = true;
        if (alive(s).every((i) => s.ready[i])) startRound(s, s.turn, random);
        return { state: s };
      }
    }
    return { error: 'Unknown action' };
  },

  nextTick(s) {
    return s.phase === 'reveal' ? s.deadline : null;
  },

  tick(s, now, random) {
    if (s.phase !== 'reveal' || s.deadline == null || now < s.deadline - 50) return { error: 'No timer' };
    startRound(s, s.turn, random);
    return { state: s };
  },

  view(s, playerId) {
    const me = playerId ? s.players.indexOf(playerId) : -1;
    return {
      players: s.players,
      rules: s.rules,
      mine: me >= 0 ? [...s.dice[me]].sort((a, b) => a - b) : null,
      diceCounts: s.dice.map((d) => d.length),
      total: totalDice(s.dice),
      phase: s.phase,
      round: s.round,
      turn: s.turn,
      bids: s.bids,
      // The reveal holds dice from a finished round only — the current round's dice never leave the server.
      reveal: s.reveal,
      deadline: s.deadline,
      ready: s.ready,
      out: s.out,
      log: s.log,
      seq: s.seq,
    };
  },

  result(s): GameResult | null {
    if (s.phase !== 'over') return null;
    const left = alive(s);
    const winner = left.length === 1 ? left[0] : s.turn;
    const n = s.dice[winner].length;
    return { winners: [s.players[winner]], summary: `Last one standing with ${n} ${n === 1 ? 'die' : 'dice'}` };
  },

  // Optional turn timer (turntimer.ts): out of time → the smallest legal raise, or "Liar!" if that raise
  // looks unlikely and there is a bid to call.
  turnTimer: {
    waiting: (s) => (s.phase === 'bid' ? { player: s.players[s.turn], key: `${s.round}:${s.bids.length}` } : null),
    timeout(s, pid, random) {
      const me = s.players.indexOf(pid);
      const move = autoMove(s, me);
      return liarsdice.action(s, pid, move, random);
    },
  },
};

/** The fallback move for player `me`: a safe-ish minimum raise, or a call when every raise looks unlikely. */
export function autoMove(s: LiarsState, me: number): LiarsAction {
  const prev = lastBid(s);
  const total = totalDice(s.dice);
  const wild = s.rules.onesWild;
  const unknown = total - s.dice[me].length;
  // Expected count of `face` given my own dice and fair dice elsewhere.
  const expect = (face: number) => countFor([s.dice[me]], face, wild) + unknown * (wild && face !== 1 ? 1 / 3 : 1 / 6);
  let best: Bid | null = null;
  let bestScore = -Infinity;
  for (let f = 1; f <= 6; f++) {
    const q = minQty(prev, f, total, wild);
    if (q == null) continue;
    // Smallest quantity first; among equals, the face I'm most confident in.
    const score = -q * 100 + (expect(f) - q);
    if (score > bestScore) {
      best = { qty: q, face: f };
      bestScore = score;
    }
  }
  if (prev && (!best || expect(best.face) < best.qty - 0.5)) return { type: 'liar' };
  return best ? { type: 'bid', ...best } : { type: 'liar' };
}
