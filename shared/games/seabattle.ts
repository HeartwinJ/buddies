import type { GameModule, PlayerId } from './types.ts';

/**
 * Sea Battle: each player hides a fleet on a 10×10 grid, then players take turns firing.
 * Hidden information: view() only reveals your own fleet, shots, and the enemy ships you've sunk,
 * until the game is over.
 */

export const SIZE = 10;
/** Ship lengths, one slot each. */
export const FLEET = [5, 4, 3, 3, 2] as const;
export const SHIP_NAMES = ['Carrier', 'Battleship', 'Cruiser', 'Submarine', 'Destroyer'] as const;

/** Bow position of a ship; it extends right (horizontal) or down (vertical). */
export interface Placement {
  r: number;
  c: number;
  v: boolean;
}
/** A fleet draft: one slot per FLEET entry, null while unplaced. */
export type Fleet = (Placement | null)[];

export interface Ship extends Placement {
  /** Slot index into FLEET / SHIP_NAMES. */
  slot: number;
  len: number;
}

/** Shot marks on a grid: 0 = untouched, 1 = miss, 2 = hit. */
export type Mark = 0 | 1 | 2;

export interface LastShot {
  by: 0 | 1;
  cell: number;
  result: 'miss' | 'hit' | 'sunk';
  /** Slot of the sunk ship, when result is 'sunk'. */
  slot?: number;
}

export interface SeaBattleState {
  seats: PlayerId[];
  phase: 'placing' | 'firing' | 'over';
  fleets: [Fleet, Fleet];
  ready: [boolean, boolean];
  /** shotsOn[i] = marks on seat i's waters (shots fired at seat i). */
  shotsOn: [Mark[], Mark[]];
  turn: 0 | 1;
  extraShot: boolean;
  winner: 0 | 1 | null;
  lastShot: LastShot | null;
}

export type SeaBattleAction =
  | { type: 'fleet'; fleet: Fleet }
  | { type: 'randomize' }
  | { type: 'ready'; ready: boolean }
  | { type: 'fire'; cell: number };

/** One side of the sea as a given viewer may see it. */
export interface SeaBoardView {
  shotsOn: Mark[];
  /** Full fleet: only for the owner, or for everyone once the game is over. */
  fleet: Ship[] | null;
  /** Sunk ships: visible to the opponent (the shooter) and everyone at the end. */
  sunk: Ship[];
  shipsLeft: number;
  ready: boolean;
}

export interface SeaBattleView {
  seats: PlayerId[];
  phase: SeaBattleState['phase'];
  turn: 0 | 1;
  extraShot: boolean;
  winner: 0 | 1 | null;
  lastShot: LastShot | null;
  /** boards[i] = seat i's waters. */
  boards: [SeaBoardView, SeaBoardView];
  /** Your own draft fleet during placement (slots may be null). Null for spectators. */
  draft: Fleet | null;
}

export function shipCells(p: Placement, len: number): number[] {
  const out: number[] = [];
  for (let k = 0; k < len; k++) out.push((p.r + (p.v ? k : 0)) * SIZE + p.c + (p.v ? 0 : k));
  return out;
}

export function fits(p: Placement, len: number): boolean {
  return p.r >= 0 && p.c >= 0 && (p.v ? p.r + len <= SIZE : p.r < SIZE) && (p.v ? p.c < SIZE : p.c + len <= SIZE);
}

function validPlacement(p: unknown): p is Placement {
  if (!p || typeof p !== 'object') return false;
  const { r, c, v } = p as Placement;
  return Number.isInteger(r) && Number.isInteger(c) && typeof v === 'boolean';
}

/** Validates a (possibly partial) fleet draft. Returns an error message or null. */
export function fleetError(fleet: unknown, requireComplete: boolean): string | null {
  if (!Array.isArray(fleet) || fleet.length !== FLEET.length) return 'Wrong fleet';
  const used = new Set<number>();
  for (let i = 0; i < FLEET.length; i++) {
    const p = fleet[i];
    if (p === null) {
      if (requireComplete) return 'Place all your ships first';
      continue;
    }
    if (!validPlacement(p)) return 'Wrong fleet';
    if (!fits(p, FLEET[i])) return 'Ship out of bounds';
    for (const cell of shipCells(p, FLEET[i])) {
      if (used.has(cell)) return 'Ships overlap';
      used.add(cell);
    }
  }
  return null;
}

export function randomFleet(random: () => number): Fleet {
  for (;;) {
    const used = new Set<number>();
    const fleet: Fleet = [];
    let ok = true;
    for (const len of FLEET) {
      let placed: Placement | null = null;
      for (let tries = 0; tries < 200 && !placed; tries++) {
        const v = random() < 0.5;
        const p = {
          v,
          r: Math.floor(random() * (v ? SIZE - len + 1 : SIZE)),
          c: Math.floor(random() * (v ? SIZE : SIZE - len + 1)),
        };
        if (shipCells(p, len).every((x) => !used.has(x))) placed = p;
      }
      if (!placed) {
        ok = false;
        break;
      }
      shipCells(placed, len).forEach((x) => used.add(x));
      fleet.push(placed);
    }
    if (ok) return fleet;
  }
}

function ships(fleet: Fleet): Ship[] {
  return fleet.flatMap((p, slot) => (p ? [{ ...p, slot, len: FLEET[slot] }] : []));
}

function isSunk(ship: Ship, marks: Mark[]): boolean {
  return shipCells(ship, ship.len).every((x) => marks[x] === 2);
}

function sunkShips(fleet: Fleet, marks: Mark[]): Ship[] {
  return ships(fleet).filter((s) => isSunk(s, marks));
}

export const seabattle: GameModule<SeaBattleState, SeaBattleAction, SeaBattleView> = {
  meta: {
    id: 'seabattle',
    name: 'Sea Battle',
    description: 'Hide your fleet, hunt theirs. Sink all five ships to win.',
    icon: '🚢',
    minPlayers: 2,
    maxPlayers: 2,
    options: [
      {
        key: 'extraShot',
        label: 'Extra shot on hit',
        type: 'select',
        choices: [
          { value: 'off', label: 'Off' },
          { value: 'on', label: 'On' },
        ],
        default: 'off',
      },
    ],
  },

  setup({ players, options }) {
    return {
      seats: players.slice(0, 2),
      phase: 'placing',
      fleets: [FLEET.map(() => null), FLEET.map(() => null)],
      ready: [false, false],
      shotsOn: [Array(SIZE * SIZE).fill(0), Array(SIZE * SIZE).fill(0)],
      turn: 0,
      extraShot: options.extraShot === 'on',
      winner: null,
      lastShot: null,
    };
  },

  action(state, playerId, action, random) {
    if (state.phase === 'over') return { error: 'Game is over' };
    const seat = state.seats.indexOf(playerId) as 0 | 1 | -1;
    if (seat === -1) return { error: 'You are not playing' };
    switch (action?.type) {
      case 'fleet':
      case 'randomize': {
        if (state.phase !== 'placing') return { error: 'Ships are already deployed' };
        if (state.ready[seat]) return { error: 'You are ready — unready to change your fleet' };
        if (action.type === 'randomize') {
          state.fleets[seat] = randomFleet(random);
        } else {
          const err = fleetError(action.fleet, false);
          if (err) return { error: err };
          state.fleets[seat] = action.fleet.map((p) => (p ? { r: p.r, c: p.c, v: p.v } : null));
        }
        return { state };
      }
      case 'ready': {
        if (state.phase !== 'placing') return { error: 'Battle already started' };
        if (typeof action.ready !== 'boolean') return { error: 'Invalid action' };
        if (action.ready) {
          const err = fleetError(state.fleets[seat], true);
          if (err) return { error: err };
        }
        state.ready[seat] = action.ready;
        if (state.ready[0] && state.ready[1]) state.phase = 'firing';
        return { state };
      }
      case 'fire': {
        if (state.phase !== 'firing') return { error: 'Not in battle yet' };
        if (seat !== state.turn) return { error: 'Not your turn' };
        const { cell } = action;
        if (!Number.isInteger(cell) || cell < 0 || cell >= SIZE * SIZE) return { error: 'Invalid cell' };
        const target = (1 - seat) as 0 | 1;
        const marks = state.shotsOn[target];
        if (marks[cell] !== 0) return { error: 'Already fired there' };
        const fleet = ships(state.fleets[target]);
        const hitShip = fleet.find((s) => shipCells(s, s.len).includes(cell));
        marks[cell] = hitShip ? 2 : 1;
        if (!hitShip) {
          state.lastShot = { by: seat, cell, result: 'miss' };
        } else if (isSunk(hitShip, marks)) {
          state.lastShot = { by: seat, cell, result: 'sunk', slot: hitShip.slot };
        } else {
          state.lastShot = { by: seat, cell, result: 'hit' };
        }
        if (fleet.every((s) => isSunk(s, marks))) {
          state.winner = seat;
          state.phase = 'over';
        } else if (!(hitShip && state.extraShot)) {
          state.turn = target;
        }
        return { state };
      }
      default:
        return { error: 'Unknown action' };
    }
  },

  view(state, playerId) {
    const me = playerId === null ? -1 : state.seats.indexOf(playerId);
    const over = state.phase === 'over';
    const board = (i: 0 | 1): SeaBoardView => {
      const all = ships(state.fleets[i]);
      const sunk = sunkShips(state.fleets[i], state.shotsOn[i]);
      const mine = me === i;
      return {
        shotsOn: state.shotsOn[i].slice(),
        fleet: over || mine ? all : null,
        // The shooter (opponent) learns which ships they sank; spectators only at the end.
        sunk: over || mine || me === 1 - i ? sunk : [],
        shipsLeft: all.length - sunk.length,
        ready: state.ready[i],
      };
    };
    return {
      seats: state.seats,
      phase: state.phase,
      turn: state.turn,
      extraShot: state.extraShot,
      winner: state.winner,
      lastShot: state.lastShot,
      boards: [board(0), board(1)],
      draft: me === -1 ? null : state.fleets[me].map((p) => (p ? { ...p } : null)),
    };
  },

  result(state) {
    if (state.winner === null) return null;
    return { winners: [state.seats[state.winner]], summary: 'Enemy fleet sunk!' };
  },
};
