import type { GameModule, PlayerId } from './types.ts';

/**
 * Nine Men's Morris. 24 points on three nested squares joined at the midpoints:
 *
 *   0 ----------- 1 ----------- 2
 *   |   3 ------- 4 ------- 5   |
 *   |   |   6 --- 7 --- 8   |   |
 *   9 - 10 - 11       12 - 13 - 14
 *   |   |   15 -- 16 -- 17  |   |
 *   |   18 ------ 19 ------ 20  |
 *   21 ---------- 22 ---------- 23
 *
 * Placing phase: each player places 9 pieces in turn. Moving phase: slide a piece to an adjacent empty point;
 * a player down to 3 pieces may fly to any empty point (option). Lining up three (a mill) removes one opponent
 * piece, which may not come from a mill unless all of their pieces are in mills. You lose when reduced to two
 * pieces or left without a legal move. Optionally drawn after QUIET_LIMIT turns in a row without a mill.
 */

export type Seat = 0 | 1;

/** Point coordinates on a 7×7 grid (x, y), used by the client to draw the board. */
export const POINTS: [number, number][] = [
  [0, 0], [3, 0], [6, 0],
  [1, 1], [3, 1], [5, 1],
  [2, 2], [3, 2], [4, 2],
  [0, 3], [1, 3], [2, 3], [4, 3], [5, 3], [6, 3],
  [2, 4], [3, 4], [4, 4],
  [1, 5], [3, 5], [5, 5],
  [0, 6], [3, 6], [6, 6],
];

/** Board lines (each pair is joined). */
export const EDGES: [number, number][] = [
  [0, 1], [1, 2], [0, 9], [9, 21], [21, 22], [22, 23], [2, 14], [14, 23],
  [3, 4], [4, 5], [3, 10], [10, 18], [18, 19], [19, 20], [5, 13], [13, 20],
  [6, 7], [7, 8], [6, 11], [11, 15], [15, 16], [16, 17], [8, 12], [12, 17],
  [1, 4], [4, 7], [9, 10], [10, 11], [12, 13], [13, 14], [16, 19], [19, 22],
];

export const MILLS: number[][] = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8], [9, 10, 11], [12, 13, 14], [15, 16, 17], [18, 19, 20], [21, 22, 23],
  [0, 9, 21], [3, 10, 18], [6, 11, 15], [1, 4, 7], [16, 19, 22], [8, 12, 17], [5, 13, 20], [2, 14, 23],
];

export const ADJ: number[][] = POINTS.map((_, i) => EDGES.filter((e) => e.includes(i)).map(([a, b]) => (a === i ? b : a)));

export const PIECES = 9;
export const QUIET_LIMIT = 50;

export interface LastMove {
  by: Seat;
  /** null for a placement. */
  from: number | null;
  to: number | null;
  /** Point a piece was removed from (after a mill). */
  removed: number | null;
  /** The mill formed by this move, if any. */
  mill: number[] | null;
}

export interface MorrisState {
  seats: PlayerId[];
  board: (Seat | null)[];
  turn: Seat;
  /** Pieces still to place, per seat. */
  inHand: [number, number];
  /** The player to move formed a mill and must now remove an opponent piece. */
  removing: boolean;
  flying: boolean;
  drawRule: boolean;
  /** Turns in a row without a mill. */
  quiet: number;
  /** Completed turns. */
  moveNo: number;
  lastMove: LastMove | null;
  winner: Seat | null;
  draw: boolean;
  endReason: string | null;
}

export type MorrisAction =
  | { type: 'place'; to: number }
  | { type: 'move'; from: number; to: number }
  | { type: 'remove'; at: number };

export interface MorrisMoveOption {
  from: number;
  to: number;
}

export interface MorrisView extends MorrisState {
  /** What the player to move must do now. */
  phase: 'place' | 'move' | 'remove' | 'over';
  /** Legal placement points (phase 'place'). */
  places: number[];
  /** Legal moves (phase 'move'). */
  moves: MorrisMoveOption[];
  /** Opponent pieces that may be removed (phase 'remove'). */
  removable: number[];
  /** Whether the player to move may fly. */
  canFly: boolean;
  /** Pieces on the board per seat. */
  onBoard: [number, number];
}

const isPoint = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) < 24;
const count = (board: (Seat | null)[], s: Seat) => board.filter((x) => x === s).length;

/** The mill through `p` that seat `s` completes, or null. */
export function millAt(board: (Seat | null)[], p: number, s: Seat): number[] | null {
  return MILLS.find((m) => m.includes(p) && m.every((q) => board[q] === s)) ?? null;
}

export function removable(board: (Seat | null)[], victim: Seat): number[] {
  const pts = board.flatMap((x, i) => (x === victim ? [i] : []));
  const free = pts.filter((p) => !millAt(board, p, victim));
  return free.length ? free : pts;
}

export function canFly(state: MorrisState, s: Seat): boolean {
  return state.flying && state.inHand[s] === 0 && count(state.board, s) === 3;
}

export function legalMoves(state: MorrisState, s: Seat = state.turn): MorrisMoveOption[] {
  const empty = state.board.flatMap((x, i) => (x === null ? [i] : []));
  const fly = canFly(state, s);
  const out: MorrisMoveOption[] = [];
  state.board.forEach((x, from) => {
    if (x !== s) return;
    for (const to of fly ? empty : ADJ[from]) if (state.board[to] === null) out.push({ from, to });
  });
  return out;
}

function phaseOf(state: MorrisState): MorrisView['phase'] {
  if (state.winner !== null || state.draw) return 'over';
  if (state.removing) return 'remove';
  return state.inHand[state.turn] > 0 ? 'place' : 'move';
}

function endTurn(state: MorrisState, milled: boolean) {
  state.removing = false;
  state.moveNo++;
  state.quiet = milled ? 0 : state.quiet + 1;
  state.turn = (1 - state.turn) as Seat;
  const next = state.turn;
  const total = count(state.board, next) + state.inHand[next];
  if (total < 3) {
    state.winner = (1 - next) as Seat;
    state.endReason = 'Down to two pieces';
  } else if (state.inHand[next] === 0 && legalMoves(state, next).length === 0) {
    state.winner = (1 - next) as Seat;
    state.endReason = 'No legal moves left';
  } else if (state.drawRule && state.quiet >= QUIET_LIMIT) {
    state.draw = true;
    state.endReason = `${QUIET_LIMIT} turns without a mill`;
  }
}

/** Puts the piece down at `to` (placed or moved); starts removal if it closes a mill. */
function land(state: MorrisState, from: number | null, to: number) {
  const s = state.turn;
  state.board[to] = s;
  const mill = millAt(state.board, to, s);
  state.lastMove = { by: s, from, to, removed: null, mill };
  if (mill) state.removing = true;
  else endTurn(state, false);
}

function doRemove(state: MorrisState, at: number) {
  state.board[at] = null;
  state.lastMove!.removed = at;
  endTurn(state, true);
}

export const morris: GameModule<MorrisState, MorrisAction, MorrisView> = {
  meta: {
    id: 'morris',
    name: "Nine Men's Morris",
    description: 'Place, slide and fly. Line up three to take a piece.',
    icon: '⭕',
    minPlayers: 2,
    maxPlayers: 2,
    options: [
      {
        key: 'flying',
        label: 'Fly with three pieces',
        type: 'select',
        choices: [
          { value: 'on', label: 'On' },
          { value: 'off', label: 'Off' },
        ],
        default: 'on',
      },
      {
        key: 'drawRule',
        label: `Draw after ${QUIET_LIMIT} turns without a mill`,
        type: 'select',
        choices: [
          { value: 'on', label: 'On' },
          { value: 'off', label: 'Off' },
        ],
        default: 'on',
      },
    ],
  },

  setup({ players, options }) {
    return {
      seats: players.slice(0, 2),
      board: Array(24).fill(null),
      turn: 0,
      inHand: [PIECES, PIECES],
      removing: false,
      flying: options.flying !== 'off',
      drawRule: options.drawRule !== 'off',
      quiet: 0,
      moveNo: 0,
      lastMove: null,
      winner: null,
      draw: false,
      endReason: null,
    };
  },

  action(state, playerId, action) {
    if (morris.result(state)) return { error: 'Game is over' };
    const seat = state.seats.indexOf(playerId);
    if (seat === -1) return { error: 'You are not playing' };
    if (seat !== state.turn) return { error: 'Not your turn' };
    const phase = phaseOf(state);
    const type = action?.type;
    if (type !== 'place' && type !== 'move' && type !== 'remove') return { error: 'Unknown action' };
    if (type !== phase) {
      const need = { place: 'Place a piece first', move: 'Move a piece', remove: 'Remove one of their pieces first' };
      return { error: need[phase as keyof typeof need] };
    }

    if (action.type === 'place') {
      if (!isPoint(action.to)) return { error: 'Invalid point' };
      if (state.board[action.to] !== null) return { error: 'That point is taken' };
      state.inHand[seat]--;
      land(state, null, action.to);
      return { state };
    }
    if (action.type === 'move') {
      const { from, to } = action;
      if (!isPoint(from) || !isPoint(to)) return { error: 'Invalid point' };
      if (state.board[from] !== seat) return { error: 'Not your piece' };
      if (state.board[to] !== null) return { error: 'That point is taken' };
      if (!legalMoves(state).some((m) => m.from === from && m.to === to)) return { error: 'Pieces move along a line to the next point' };
      state.board[from] = null;
      land(state, from, to);
      return { state };
    }
    const { at } = action;
    if (!isPoint(at)) return { error: 'Invalid point' };
    const victim = (1 - seat) as Seat;
    if (state.board[at] !== victim) return { error: 'Pick one of their pieces' };
    if (!removable(state.board, victim).includes(at)) return { error: 'That piece is in a mill' };
    doRemove(state, at);
    return { state };
  },

  view(state) {
    const phase = phaseOf(state);
    return {
      ...state,
      phase,
      places: phase === 'place' ? state.board.flatMap((x, i) => (x === null ? [i] : [])) : [],
      moves: phase === 'move' ? legalMoves(state) : [],
      removable: phase === 'remove' ? removable(state.board, (1 - state.turn) as Seat) : [],
      canFly: canFly(state, state.turn),
      onBoard: [count(state.board, 0), count(state.board, 1)],
    };
  },

  result(state) {
    if (state.draw) return { winners: [], draw: true, summary: state.endReason ?? 'Draw' };
    if (state.winner !== null) return { winners: [state.seats[state.winner]], summary: state.endReason ?? undefined };
    return null;
  },

  turnTimer: {
    waiting(state) {
      return { player: state.seats[state.turn], key: `${state.moveNo}:${state.removing ? 'r' : 'm'}` };
    },
    timeout(state, player, random) {
      if (state.seats[state.turn] !== player) return { error: 'Not their turn' };
      const pick = <T>(xs: T[]) => xs[Math.floor(random() * xs.length)];
      const phase = phaseOf(state);
      if (phase === 'place') {
        state.inHand[state.turn]--;
        land(state, null, pick(state.board.flatMap((x, i) => (x === null ? [i] : []))));
      } else if (phase === 'move') {
        const moves = legalMoves(state);
        if (!moves.length) return { error: 'No legal moves' };
        const m = pick(moves);
        state.board[m.from] = null;
        land(state, m.from, m.to);
      }
      // A mill (now or from before the timeout) also removes a piece for them.
      if (state.removing) doRemove(state, pick(removable(state.board, (1 - state.turn) as Seat)));
      return { state };
    },
  },
};
