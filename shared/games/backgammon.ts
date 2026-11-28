import type { ActionReturn, GameModule, PlayerId } from './types.ts';

/**
 * Backgammon for 2 players (no doubling cube).
 *
 * Board storage: `points[i]` (i = 0..23) holds a signed checker count — positive for seat 0, negative for seat 1.
 * Each seat sees its own point numbers 1..24 (it moves from 24 down to 1 and bears off below 1):
 *   seat 0: point p ↔ index p - 1        (home board = indices 0..5)
 *   seat 1: point p ↔ index 24 - p       (home board = indices 23..18)
 * In moves, point 25 means the bar and point 0 means borne off — always in the mover's own numbering.
 *
 * Turn: roll → play the dice one checker step at a time (each step may be undone) → "Done". The player must
 * use as many dice as possible, and if only one of two different dice can be used, the larger one when possible.
 * The opening roll: each player rolls one die (ties re-roll); the higher die starts and plays both dice.
 */

export const CHECKERS = 15;
export const BAR = 25;
export const OFF = 0;

export interface Pos {
  points: number[];
  bar: [number, number];
  off: [number, number];
}

export interface Step {
  /** Mover's point 1..24, or 25 for the bar. */
  from: number;
  /** Mover's point 1..24, or 0 for borne off. */
  to: number;
  die: number;
}

export interface PlayedStep extends Step {
  hit: boolean;
}

export interface BgState extends Pos {
  seats: PlayerId[];
  phase: 'opening' | 'roll' | 'move' | 'over';
  turn: 0 | 1;
  /** Opening roll: each seat's single die (null = not rolled yet). */
  opening: [number | null, number | null];
  /** The last tied opening roll (shown while re-rolling), or null. */
  openingTie: number | null;
  /** This turn's dice (2 values), or null before rolling. */
  dice: number[] | null;
  /** Dice values not used yet this turn. */
  left: number[];
  /** Number of dice this turn must use (computed when rolled). */
  need: number;
  /** Steps played this turn (undoable until Done). */
  played: PlayedStep[];
  /** Position at the start of the turn's moves (for undo). */
  start: Pos | null;
  /** Bumps on every roll (clients animate the dice when it changes). */
  rollSeq: number;
  /** Bumps on every state change that moves checkers. */
  seq: number;
  /** What happened last, for the status line. */
  last: { seat: number; kind: 'pass' | 'done' | 'timeout'; dice: number[]; moves: PlayedStep[] } | null;
  winner: number | null;
  /** 1 = single game, 2 = gammon, 3 = backgammon. */
  stake: number;
}

export type BgAction =
  | { type: 'roll' }
  | { type: 'move'; from: number; die: number }
  | { type: 'undo' }
  | { type: 'done' };

export interface BgView extends BgState {
  /** Steps the player to move may take next (empty unless phase 'move'). */
  legal: Step[];
  /** All dice used (or nothing more can be played): the player may press Done. */
  canDone: boolean;
}

// ---------- coordinates ----------

/** Board index of the mover's point p (1..24). */
export const idx = (seat: number, p: number) => (seat === 0 ? p - 1 : 24 - p);
/** The mover's point number for board index i. */
export const pointOf = (seat: number, i: number) => (seat === 0 ? i + 1 : 24 - i);

/** Checkers of `seat` on its own point p (bar for 25). */
export function own(pos: Pos, seat: number, p: number): number {
  if (p === BAR) return pos.bar[seat];
  if (p < 1 || p > 24) return 0;
  const v = pos.points[idx(seat, p)];
  return seat === 0 ? Math.max(0, v) : Math.max(0, -v);
}

/** Opponent checkers on the mover's point p. */
export function opp(pos: Pos, seat: number, p: number): number {
  if (p < 1 || p > 24) return 0;
  const v = pos.points[idx(seat, p)];
  return seat === 0 ? Math.max(0, -v) : Math.max(0, v);
}

export function initialPos(): Pos {
  const points = Array(24).fill(0);
  // Each side: 2 on its 24, 5 on 13, 3 on 8, 5 on 6.
  for (const [p, n] of [[24, 2], [13, 5], [8, 3], [6, 5]]) {
    points[idx(0, p)] += n;
    points[idx(1, p)] -= n;
  }
  return { points, bar: [0, 0], off: [0, 0] };
}

const clonePos = (p: Pos): Pos => ({ points: p.points.slice(), bar: [p.bar[0], p.bar[1]], off: [p.off[0], p.off[1]] });

/** Pip count: how far `seat`'s checkers still have to travel. */
export function pips(pos: Pos, seat: number): number {
  let n = pos.bar[seat] * 25;
  for (let p = 1; p <= 24; p++) n += own(pos, seat, p) * p;
  return n;
}

/** Every checker of `seat` is in its home board (points 1..6) or already off. */
export function allHome(pos: Pos, seat: number): boolean {
  if (pos.bar[seat]) return false;
  for (let p = 7; p <= 24; p++) if (own(pos, seat, p)) return false;
  return true;
}

// ---------- moves ----------

/** The single step `seat` can make from p with die d, or null. */
export function stepFor(pos: Pos, seat: number, p: number, d: number): Step | null {
  if (own(pos, seat, p) === 0) return null;
  if (pos.bar[seat] > 0 && p !== BAR) return null;
  const to = p - d;
  if (to >= 1) return opp(pos, seat, to) <= 1 ? { from: p, to, die: d } : null;
  if (!allHome(pos, seat)) return null;
  if (to === 0) return { from: p, to: OFF, die: d };
  // Higher die than needed: only from the highest occupied point.
  for (let q = p + 1; q <= 6; q++) if (own(pos, seat, q)) return null;
  return { from: p, to: OFF, die: d };
}

/** All single steps for `seat` with any of the dice values in `dice`. */
export function singleSteps(pos: Pos, seat: number, dice: number[]): Step[] {
  const out: Step[] = [];
  for (const d of new Set(dice)) {
    if (pos.bar[seat]) {
      const s = stepFor(pos, seat, BAR, d);
      if (s) out.push(s);
      continue;
    }
    for (let p = 24; p >= 1; p--) {
      const s = stepFor(pos, seat, p, d);
      if (s) out.push(s);
    }
  }
  return out;
}

/** Applies a step in place; returns whether it hit a blot. */
export function applyStep(pos: Pos, seat: number, s: Step): boolean {
  const sign = seat === 0 ? 1 : -1;
  if (s.from === BAR) pos.bar[seat]--;
  else pos.points[idx(seat, s.from)] -= sign;
  if (s.to === OFF) {
    pos.off[seat]++;
    return false;
  }
  const i = idx(seat, s.to);
  let hit = false;
  if (pos.points[i] === -sign) {
    pos.points[i] = 0;
    pos.bar[1 - seat]++;
    hit = true;
  }
  pos.points[i] += sign;
  return hit;
}

const without = (dice: number[], d: number) => {
  const a = dice.slice();
  a.splice(a.indexOf(d), 1);
  return a;
};

/** Whether `seat` can play `n` more dice from `pos` using `dice`. */
function canPlay(pos: Pos, seat: number, dice: number[], n: number): boolean {
  if (n <= 0) return true;
  for (const s of singleSteps(pos, seat, dice)) {
    const next = clonePos(pos);
    applyStep(next, seat, s);
    if (canPlay(next, seat, without(dice, s.die), n - 1)) return true;
  }
  return false;
}

/** The most dice `seat` can use from `pos` with `dice`. */
export function maxUsable(pos: Pos, seat: number, dice: number[]): number {
  for (let n = dice.length; n > 0; n--) if (canPlay(pos, seat, dice, n)) return n;
  return 0;
}

/**
 * The steps that keep a full legal play possible: `need` dice must be used in total and `played` have been.
 * With two different dice of which only one can be used, it must be the larger when that one is playable.
 */
export function legalSteps(pos: Pos, seat: number, left: number[], need: number, played: number): Step[] {
  const rest = need - played;
  if (rest <= 0) return [];
  let steps = singleSteps(pos, seat, left).filter((s) => {
    const next = clonePos(pos);
    applyStep(next, seat, s);
    return canPlay(next, seat, without(left, s.die), rest - 1);
  });
  if (need === 1 && played === 0 && left.length === 2 && left[0] !== left[1]) {
    const hi = Math.max(...left);
    if (steps.some((s) => s.die === hi)) steps = steps.filter((s) => s.die === hi);
  }
  return steps;
}

const legalOf = (s: BgState) => (s.phase === 'move' ? legalSteps(s, s.turn, s.left, s.need, s.played.length) : []);

/** Rolls one die with the game's PRNG. */
const rollDie = (random: () => number) => Math.min(6, 1 + Math.floor(random() * 6));

/** Starts the mover's turn with `dice` (2 values): computes how many must be used, or passes if none. */
function startMoves(s: BgState, dice: number[]) {
  s.dice = dice;
  s.left = dice[0] === dice[1] ? [dice[0], dice[0], dice[0], dice[0]] : dice.slice();
  s.need = maxUsable(s, s.turn, s.left);
  s.played = [];
  s.start = clonePos(s);
  s.rollSeq++;
  s.phase = 'move';
  if (s.need === 0) {
    s.last = { seat: s.turn, kind: 'pass', dice, moves: [] };
    endTurn(s);
  }
}

function endTurn(s: BgState) {
  s.turn = (1 - s.turn) as 0 | 1;
  s.phase = 'roll';
  s.left = [];
  s.need = 0;
  s.played = [];
  s.start = null;
}

/** How many points the winner scores: 1, gammon 2, backgammon 3. */
export function winValue(pos: Pos, winner: number): number {
  const loser = 1 - winner;
  if (pos.off[loser] > 0) return 1;
  if (pos.bar[loser] > 0) return 3;
  // Loser still has a checker in the winner's home board (winner's points 1..6 = loser's 19..24).
  for (let p = 19; p <= 24; p++) if (own(pos, loser, p)) return 3;
  return 2;
}

function doRoll(s: BgState, seat: number, random: () => number): ActionReturn<BgState> {
  if (s.phase === 'opening') {
    if (s.opening[seat] !== null) return { error: 'Waiting for your opponent to roll' };
    s.opening[seat] = rollDie(random);
    s.seq++;
    const [a, b] = s.opening;
    if (a !== null && b !== null) {
      if (a === b) {
        s.openingTie = a;
        s.opening = [null, null];
      } else {
        s.openingTie = null;
        s.turn = a > b ? 0 : 1;
        startMoves(s, s.turn === 0 ? [a, b] : [b, a]);
      }
    }
    return { state: s };
  }
  if (seat !== s.turn) return { error: 'Not your turn' };
  if (s.phase !== 'roll') return { error: 'You already rolled' };
  s.seq++;
  startMoves(s, [rollDie(random), rollDie(random)]);
  return { state: s };
}

function doMove(s: BgState, seat: number, from: unknown, die: unknown): ActionReturn<BgState> {
  if (seat !== s.turn) return { error: 'Not your turn' };
  if (s.phase !== 'move') return { error: 'Roll the dice first' };
  const step = legalOf(s).find((x) => x.from === from && x.die === die);
  if (!step) return { error: 'That move isn’t allowed' };
  const hit = applyStep(s, seat, step);
  s.played.push({ ...step, hit });
  s.left = without(s.left, step.die);
  s.seq++;
  if (s.off[seat] === CHECKERS) {
    s.winner = seat;
    s.stake = winValue(s, seat);
    s.phase = 'over';
    s.left = [];
  }
  return { state: s };
}

function doUndo(s: BgState, seat: number): ActionReturn<BgState> {
  if (seat !== s.turn || s.phase !== 'move') return { error: 'Not your turn' };
  if (!s.played.length || !s.start) return { error: 'Nothing to undo' };
  const keep = s.played.slice(0, -1);
  const start = clonePos(s.start);
  s.points = start.points;
  s.bar = start.bar;
  s.off = start.off;
  s.left = s.dice![0] === s.dice![1] ? [s.dice![0], s.dice![0], s.dice![0], s.dice![0]] : s.dice!.slice();
  s.played = [];
  for (const p of keep) {
    applyStep(s, seat, p);
    s.played.push(p);
    s.left = without(s.left, p.die);
  }
  s.seq++;
  return { state: s };
}

function doDone(s: BgState, seat: number, kind: 'done' | 'timeout' = 'done'): ActionReturn<BgState> {
  if (seat !== s.turn || s.phase !== 'move') return { error: 'Not your turn' };
  if (s.played.length < s.need) return { error: s.need - s.played.length === 1 ? 'You still have a die to play' : 'You still have dice to play' };
  s.last = { seat, kind, dice: s.dice!, moves: s.played };
  s.seq++;
  endTurn(s);
  return { state: s };
}

export const backgammon: GameModule<BgState, BgAction, BgView> = {
  meta: {
    id: 'backgammon',
    name: 'Backgammon',
    description: 'The ancient race around the board: roll, hit blots and bear off all fifteen first.',
    icon: '🎯',
    minPlayers: 2,
    maxPlayers: 2,
  },

  setup({ players }) {
    return {
      seats: players.slice(0, 2),
      ...initialPos(),
      phase: 'opening',
      turn: 0,
      opening: [null, null],
      openingTie: null,
      dice: null,
      left: [],
      need: 0,
      played: [],
      start: null,
      rollSeq: 0,
      seq: 0,
      last: null,
      winner: null,
      stake: 0,
    };
  },

  action(state, playerId, action, random) {
    if (state.phase === 'over') return { error: 'Game is over' };
    const seat = state.seats.indexOf(playerId);
    if (seat === -1) return { error: 'You are not playing' };
    switch (action?.type) {
      case 'roll':
        return doRoll(state, seat, random);
      case 'move':
        return doMove(state, seat, action.from, action.die);
      case 'undo':
        return doUndo(state, seat);
      case 'done':
        return doDone(state, seat);
      default:
        return { error: 'Unknown action' };
    }
  },

  view(state) {
    const legal = legalOf(state);
    return { ...state, legal, canDone: state.phase === 'move' && state.played.length >= state.need };
  },

  result(state) {
    if (state.winner === null) return null;
    const kind = state.stake === 3 ? 'Backgammon!' : state.stake === 2 ? 'Gammon!' : 'All checkers borne off';
    return { winners: [state.seats[state.winner]], summary: `${kind} (${state.stake} point${state.stake > 1 ? 's' : ''})` };
  },

  // Optional turn timer: out of time → roll for them, then play a random legal full move and finish the turn.
  turnTimer: {
    waiting(s) {
      if (s.phase === 'over') return null;
      if (s.phase === 'opening') {
        const seat = s.opening[0] === null ? 0 : 1;
        return { player: s.seats[seat], key: `open:${s.seq}` };
      }
      return { player: s.seats[s.turn], key: `${s.rollSeq}:${s.phase}` };
    },
    timeout(s, pid, random) {
      const seat = s.seats.indexOf(pid);
      if (s.phase === 'opening') return doRoll(s, seat, random);
      if (s.phase === 'roll') {
        const r = doRoll(s, seat, random);
        if ('error' in r) return r;
      }
      while (s.phase === 'move' && s.turn === seat) {
        const legal = legalOf(s);
        if (!legal.length) return doDone(s, seat, 'timeout');
        const step = legal[Math.min(legal.length - 1, Math.floor(random() * legal.length))];
        doMove(s, seat, step.from, step.die);
      }
      return { state: s };
    },
  },
};
