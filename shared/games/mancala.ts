import type { GameModule, PlayerId } from './types.ts';

/**
 * Kalah. Board layout (counter-clockwise sowing = increasing index, wrapping at 14):
 *   0..5  seat 0 pits (left → right from seat 0's side)   6  seat 0 store
 *   7..12 seat 1 pits (left → right from seat 1's side)  13  seat 1 store
 * Pit i is opposite pit 12 - i.
 */
export const PITS = 6;
export const STORE = [6, 13] as const;
export const SEED_CHOICES = [3, 4, 5, 6];

export interface MancalaLastMove {
  seat: 0 | 1;
  /** Board index of the pit that was emptied. */
  pit: number;
  /** Pit counts before the move, so clients can replay it step by step. */
  before: number[];
  /** Board index receiving each sown seed, in order. */
  path: number[];
  extraTurn: boolean;
  /** Capture: the landing pit, the opposite pit and how many seeds went to the store. */
  capture: { pit: number; opposite: number; seeds: number } | null;
  /** Seeds swept into each seat's store when the game ended on this move. */
  sweep: [number, number] | null;
}

export interface MancalaState {
  seats: PlayerId[];
  pits: number[];
  turn: 0 | 1;
  moveNo: number;
  lastMove: MancalaLastMove | null;
  over: boolean;
  seedsPerPit: number;
}

export type MancalaAction = { type: 'sow'; pit: number };

export interface MancalaView extends MancalaState {}

export const ownPits = (seat: 0 | 1) => Array.from({ length: PITS }, (_, k) => seat * 7 + k);
export const ownerOf = (i: number): 0 | 1 => (i < 7 ? 0 : 1);
export const isStore = (i: number) => i === 6 || i === 13;
export const opposite = (i: number) => 12 - i;

export function sideEmpty(pits: number[], seat: 0 | 1): boolean {
  return ownPits(seat).every((i) => pits[i] === 0);
}

export const mancala: GameModule<MancalaState, MancalaAction, MancalaView> = {
  meta: {
    id: 'mancala',
    name: 'Mancala',
    description: 'Sow seeds around the board, capture, and fill your store.',
    icon: '🫘',
    minPlayers: 2,
    maxPlayers: 2,
    options: [
      {
        key: 'seeds',
        label: 'Seeds per pit',
        type: 'select',
        choices: SEED_CHOICES.map((n) => ({ value: n, label: String(n) })),
        default: 4,
      },
    ],
  },

  setup({ players, options }) {
    const n = Number(options.seeds);
    const seeds = SEED_CHOICES.includes(n) ? n : 4;
    const pits = Array(14).fill(seeds);
    pits[6] = 0;
    pits[13] = 0;
    return { seats: players.slice(0, 2), pits, turn: 0, moveNo: 0, lastMove: null, over: false, seedsPerPit: seeds };
  },

  action(state, playerId, action) {
    if (state.over) return { error: 'Game is over' };
    const seat = state.seats.indexOf(playerId);
    if (seat === -1) return { error: 'You are not playing' };
    if (seat !== state.turn) return { error: 'Not your turn' };
    if (action?.type !== 'sow') return { error: 'Unknown action' };
    const me = seat as 0 | 1;
    const { pit } = action;
    if (!Number.isInteger(pit) || !ownPits(me).includes(pit)) return { error: 'Pick one of your own pits' };
    if (state.pits[pit] === 0) return { error: 'That pit is empty' };

    const pits = state.pits;
    const before = pits.slice();
    const skip = STORE[1 - me];
    let hand = pits[pit];
    pits[pit] = 0;
    const path: number[] = [];
    let i = pit;
    while (hand > 0) {
      i = (i + 1) % 14;
      if (i === skip) continue;
      pits[i]++;
      hand--;
      path.push(i);
    }

    const extraTurn = i === STORE[me];
    let capture: MancalaLastMove['capture'] = null;
    if (!extraTurn && ownerOf(i) === me && !isStore(i) && pits[i] === 1 && pits[opposite(i)] > 0) {
      const seeds = pits[opposite(i)] + 1;
      capture = { pit: i, opposite: opposite(i), seeds };
      pits[STORE[me]] += seeds;
      pits[i] = 0;
      pits[opposite(i)] = 0;
    }

    let sweep: [number, number] | null = null;
    if (sideEmpty(pits, 0) || sideEmpty(pits, 1)) {
      sweep = [0, 0];
      for (const s of [0, 1] as const) {
        for (const p of ownPits(s)) {
          sweep[s] += pits[p];
          pits[p] = 0;
        }
        pits[STORE[s]] += sweep[s];
      }
      state.over = true;
    }

    state.moveNo++;
    state.lastMove = { seat: me, pit, before, path, extraTurn: extraTurn && !state.over, capture, sweep };
    if (!state.over && !extraTurn) state.turn = (1 - me) as 0 | 1;
    return { state };
  },

  view(state) {
    return state;
  },

  result(state) {
    if (!state.over) return null;
    const a = state.pits[STORE[0]];
    const b = state.pits[STORE[1]];
    if (a === b) return { winners: [], draw: true, summary: `${a}–${b}` };
    return { winners: [state.seats[a > b ? 0 : 1]], summary: `${Math.max(a, b)}–${Math.min(a, b)} in the stores` };
  },
};
