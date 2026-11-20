import type { GameModule, PlayerId } from './types.ts';

/**
 * Classic Ludo for 2–4 players.
 *
 * Token positions are stored as "progress" relative to the owner's start square:
 *   -1        in the yard (base)
 *   0..50     on the shared 52-square loop (0 = own start square)
 *   51..55    own home column
 *   56        home (finished)
 * The loop square under progress p (0..50) for colour c is (c * 13 + p) % 52 — see trackSquare().
 *
 * Turn: roll (server-side dice) → pick a movable token. A 6 is needed to leave the yard; landing on
 * an opponent outside a safe square sends it back to its yard; reaching home needs the exact roll.
 * A 6, a capture or bringing a token home earns another roll; a third 6 in a row forfeits the turn.
 * When no token can move the turn passes automatically, and when every legal move is the same (e.g.
 * just one token can move) it is played automatically. First player with all tokens home wins.
 */

export const TRACK = 52;
export const HOME_COLUMN = 51;
export const HOME = 56;
export const BASE = -1;
/** Loop squares where nobody can be captured: the four start squares and the four stars. */
export const SAFE_SQUARES = [0, 8, 13, 21, 26, 34, 39, 47];
export const TOKEN_CHOICES = [4, 2];
export const COLOR_NAMES = ['Red', 'Green', 'Yellow', 'Blue'] as const;

export interface LudoMove {
  token: number;
  from: number;
  to: number;
}

export interface LudoEvent {
  /** Increments with every roll / move (clients replay each new event once). */
  seq: number;
  seat: number;
  /** The die rolled in this event, or null if this event is just the move of an earlier roll. */
  roll: number | null;
  move: LudoMove | null;
  /** Opponent tokens sent back to their yard by this move. */
  captures: { seat: number; token: number; from: number }[];
  /** Why the same player rolls again. */
  bonus: 'six' | 'capture' | 'home' | null;
  /** Why the turn passed without a move. */
  pass: 'no-move' | 'three-sixes' | null;
  /** The move was played automatically (it was the only option). */
  auto: boolean;
}

export interface LudoState {
  seats: PlayerId[];
  /** Board colour (0 red, 1 green, 2 yellow, 3 blue) of each seat. */
  colors: number[];
  tokensPer: number;
  /** tokens[seat][i] = progress. */
  tokens: number[][];
  turn: number;
  phase: 'roll' | 'move';
  /** The roll waiting to be used (phase 'move'). */
  dice: number | null;
  /** Consecutive 6s rolled in the current turn. */
  sixes: number;
  /** Token indices that can use `dice` (phase 'move'). */
  movable: number[];
  seq: number;
  last: LudoEvent | null;
  winner: number | null;
}

export type LudoAction = { type: 'roll' } | { type: 'move'; token: number };

export interface LudoView extends LudoState {}

/** Board colours used for 2, 3 and 4 players (2 players sit at opposite corners). */
export function colorsFor(n: number): number[] {
  return n === 2 ? [0, 2] : n === 3 ? [0, 1, 2] : [0, 1, 2, 3];
}

/** Loop square (0..51) of a token of `color` at progress p, or null if it isn't on the loop. */
export function trackSquare(color: number, p: number): number | null {
  if (p < 0 || p >= HOME_COLUMN) return null;
  return (color * 13 + p) % TRACK;
}

export const isSafe = (square: number) => SAFE_SQUARES.includes(square);

/** Progress after moving with `roll`, or null if the token can't move. */
export function target(p: number, roll: number): number | null {
  if (p === BASE) return roll === 6 ? 0 : null;
  if (p >= HOME) return null;
  const to = p + roll;
  return to <= HOME ? to : null;
}

export function movableTokens(tokens: number[], roll: number): number[] {
  return tokens.flatMap((p, i) => (target(p, roll) !== null ? [i] : []));
}

/** Opponent tokens (seat, token) on the loop square a token of `seat` would land on at progress `to`. */
export function capturesAt(s: Pick<LudoState, 'colors' | 'tokens'>, seat: number, to: number): { seat: number; token: number }[] {
  const sq = trackSquare(s.colors[seat], to);
  if (sq === null || isSafe(sq)) return [];
  const out: { seat: number; token: number }[] = [];
  s.tokens.forEach((toks, o) => {
    if (o === seat) return;
    toks.forEach((p, t) => {
      if (trackSquare(s.colors[o], p) === sq) out.push({ seat: o, token: t });
    });
  });
  return out;
}

const finished = (toks: number[]) => toks.every((p) => p === HOME);

function nextTurn(s: LudoState) {
  const n = s.seats.length;
  let t = s.turn;
  for (let k = 0; k < n; k++) {
    t = (t + 1) % n;
    if (!finished(s.tokens[t])) break;
  }
  s.turn = t;
  s.sixes = 0;
  s.phase = 'roll';
  s.dice = null;
  s.movable = [];
}

/** Moves `token` of the player to move with the current dice and settles the turn. Returns the event. */
function applyMove(s: LudoState, token: number, roll: number | null, auto: boolean): LudoEvent {
  const seat = s.turn;
  const dice = s.dice!;
  const from = s.tokens[seat][token];
  const to = target(from, dice)!;
  const caps = capturesAt(s, seat, to).map((c) => ({ ...c, from: s.tokens[c.seat][c.token] }));
  for (const c of caps) s.tokens[c.seat][c.token] = BASE;
  s.tokens[seat][token] = to;
  let bonus: LudoEvent['bonus'] = null;
  if (finished(s.tokens[seat])) {
    s.winner = seat;
  } else if (dice === 6) bonus = 'six';
  else if (caps.length) bonus = 'capture';
  else if (to === HOME) bonus = 'home';
  const ev: LudoEvent = { seq: ++s.seq, seat, roll, move: { token, from, to }, captures: caps, bonus, pass: null, auto };
  s.dice = null;
  s.movable = [];
  if (s.winner !== null) return ev;
  if (bonus) s.phase = 'roll';
  else nextTurn(s);
  return ev;
}

export const ludo: GameModule<LudoState, LudoAction, LudoView> = {
  meta: {
    id: 'ludo',
    name: 'Ludo',
    description: 'Roll the dice, race your tokens home and knock your friends back to the start.',
    icon: '🎲',
    minPlayers: 2,
    maxPlayers: 4,
    options: [
      {
        key: 'tokens',
        label: 'Tokens each',
        type: 'select',
        choices: [
          { value: 4, label: '4 (classic)' },
          { value: 2, label: '2 (quick)' },
        ],
        default: 4,
      },
    ],
  },

  setup({ players, options }) {
    const seats = players.slice(0, 4);
    const n = Number(options.tokens);
    const tokensPer = TOKEN_CHOICES.includes(n) ? n : 4;
    return {
      seats,
      colors: colorsFor(seats.length),
      tokensPer,
      tokens: seats.map(() => Array(tokensPer).fill(BASE)),
      turn: 0,
      phase: 'roll',
      dice: null,
      sixes: 0,
      movable: [],
      seq: 0,
      last: null,
      winner: null,
    };
  },

  action(state, playerId, action, random) {
    if (state.winner !== null) return { error: 'Game is over' };
    const seat = state.seats.indexOf(playerId);
    if (seat === -1) return { error: 'You are not playing' };
    if (seat !== state.turn) return { error: 'Not your turn' };

    if (action?.type === 'roll') {
      if (state.phase !== 'roll') return { error: 'Move a token first' };
      const roll = Math.min(6, 1 + Math.floor(random() * 6));
      state.sixes = roll === 6 ? state.sixes + 1 : 0;
      const base = { seat, roll, move: null, captures: [], bonus: null, auto: false };
      if (state.sixes >= 3) {
        state.last = { ...base, seq: ++state.seq, pass: 'three-sixes' };
        nextTurn(state);
        return { state };
      }
      const movable = movableTokens(state.tokens[seat], roll);
      if (movable.length === 0) {
        state.last = { ...base, seq: ++state.seq, pass: 'no-move' };
        // A 6 with nothing to move still earns the extra roll.
        if (roll === 6) state.phase = 'roll';
        else nextTurn(state);
        return { state };
      }
      state.dice = roll;
      state.movable = movable;
      // Every option leads to the same position (one token, or all in the yard): play it for them.
      if (new Set(movable.map((t) => state.tokens[seat][t])).size === 1) {
        state.last = applyMove(state, movable[0], roll, true);
        return { state };
      }
      state.phase = 'move';
      state.last = { ...base, seq: ++state.seq, pass: null };
      return { state };
    }

    if (action?.type === 'move') {
      if (state.phase !== 'move') return { error: 'Roll the dice first' };
      const t = action.token;
      if (!Number.isInteger(t) || !state.movable.includes(t)) return { error: 'That token can’t move' };
      state.last = applyMove(state, t, null, false);
      return { state };
    }

    return { error: 'Unknown action' };
  },

  view(state) {
    return state;
  },

  result(state) {
    if (state.winner === null) return null;
    return { winners: [state.seats[state.winner]], summary: 'All tokens home!' };
  },

  // Optional turn timer (turntimer.ts): out of time → roll for them, and move a random token if needed.
  turnTimer: {
    waiting: (s) => (s.winner === null ? { player: s.seats[s.turn], key: `${s.seq}:${s.phase}` } : null),
    timeout(s, pid, random) {
      if (s.phase === 'roll') {
        const r = ludo.action(s, pid, { type: 'roll' }, random);
        if ('error' in r || s.turn !== s.seats.indexOf(pid) || (s.phase as LudoState['phase']) !== 'move') return r;
      }
      const token = s.movable[Math.min(s.movable.length - 1, Math.floor(random() * s.movable.length))];
      return ludo.action(s, pid, { type: 'move', token }, random);
    },
  },
};
