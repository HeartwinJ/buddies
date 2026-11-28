import { describe, it, expect, beforeEach } from 'vitest';
import { seabattle, FLEET, SHIP_NAMES, SIZE, fits, fleetError, randomFleet, shipCells, type Fleet, type SeaBattleState } from './seabattle.ts';
import { isError, type ActionReturn } from './types.ts';

let seed = 42;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
beforeEach(() => {
  seed = 42;
});

const A = 'alice', B = 'bob';
const mk = (extraShot = 'off') => seabattle.setup({ players: [A, B], options: { extraShot }, random: rnd });
const act = (s: SeaBattleState, p: string, a: unknown) => seabattle.action(s, p, a as any, rnd);
const errOf = (r: ActionReturn<SeaBattleState>) => (isError(r) ? r.error : null);

// Rows 0,2,4,6,8 horizontal at column 0.
const rowsFleet: Fleet = FLEET.map((_, i) => ({ r: i * 2, c: 0, v: false }));
// Columns 9,7,5,3,1 vertical at row 0.
const colsFleet: Fleet = FLEET.map((_, i) => ({ r: 0, c: 9 - i * 2, v: true }));

function battle(extra = 'off') {
  const s = mk(extra);
  act(s, A, { type: 'fleet', fleet: rowsFleet });
  act(s, B, { type: 'fleet', fleet: colsFleet });
  act(s, A, { type: 'ready', ready: true });
  act(s, B, { type: 'ready', ready: true });
  return s;
}
const cellsOf = (f: Fleet) => f.flatMap((p, i) => shipCells(p!, FLEET[i]));

describe('placement validation', () => {
  it('placement rules, ready-up and phase change', () => {
    const s = mk();
    // starts in placement
    expect(seabattle.result(s)).toBeNull();
    expect(s.phase).toBe('placing');
    // valid fleet accepted
    expect(isError(act(s, A, { type: 'fleet', fleet: rowsFleet }))).toBe(false);
    // overlapping ships rejected
    const overlap = rowsFleet.map((p, i) => (i === 1 ? { r: 0, c: 0, v: true } : p));
    expect(errOf(act(s, A, { type: 'fleet', fleet: overlap }))).toBe('Ships overlap');
    // out of bounds (horizontal) rejected
    const oob = rowsFleet.map((p, i) => (i === 0 ? { r: 0, c: 6, v: false } : p));
    expect(errOf(act(s, A, { type: 'fleet', fleet: oob }))).toBe('Ship out of bounds');
    // out of bounds (vertical) rejected
    const oobV = rowsFleet.map((p, i) => (i === 0 ? { r: 7, c: 9, v: true } : p));
    expect(errOf(act(s, A, { type: 'fleet', fleet: oobV }))).toBe('Ship out of bounds');
    // negative coordinate rejected
    const neg = rowsFleet.map((p, i) => (i === 4 ? { r: -1, c: 0, v: false } : p));
    expect(errOf(act(s, A, { type: 'fleet', fleet: neg }))).toBe('Ship out of bounds');
    // too few ships rejected
    expect(errOf(act(s, A, { type: 'fleet', fleet: rowsFleet.slice(0, 4) }))).toBe('Wrong fleet');
    // too many ships rejected
    expect(errOf(act(s, A, { type: 'fleet', fleet: [...rowsFleet, { r: 9, c: 0, v: false }] }))).toBe('Wrong fleet');
    // non-integer coords rejected
    expect(errOf(act(s, A, { type: 'fleet', fleet: rowsFleet.map((p) => ({ ...p, r: String(p!.r) })) }))).toBe('Wrong fleet');
    // garbage fleet rejected
    expect(errOf(act(s, A, { type: 'fleet', fleet: 'nope' }))).toBe('Wrong fleet');
    expect(errOf(act(s, A, { type: 'fleet', fleet: rowsFleet.map((p, i) => (i === 0 ? 5 : p)) }))).toBe('Wrong fleet');
    // a rejected draft leaves the previous one in place
    expect(s.fleets[0]).toEqual(rowsFleet);
    // partial draft accepted
    const partial = rowsFleet.map((p, i) => (i === 2 ? null : p));
    expect(isError(act(s, A, { type: 'fleet', fleet: partial }))).toBe(false);
    // cannot ready with partial fleet
    expect(errOf(act(s, A, { type: 'ready', ready: true }))).toBe('Place all your ships first');
    expect(errOf(act(s, A, { type: 'ready', ready: 'yes' }))).toBe('Invalid action');
    // complete draft accepted
    expect(isError(act(s, A, { type: 'fleet', fleet: rowsFleet }))).toBe(false);
    // ready with complete fleet
    expect(isError(act(s, A, { type: 'ready', ready: true }))).toBe(false);
    expect(s.ready).toEqual([true, false]);
    // cannot change fleet while ready
    expect(errOf(act(s, A, { type: 'fleet', fleet: colsFleet }))).toBe('You are ready — unready to change your fleet');
    // cannot fire during placement
    expect(errOf(act(s, A, { type: 'fire', cell: 0 }))).toBe('Not in battle yet');
    // non-player rejected
    expect(errOf(act(s, 'carol', { type: 'ready', ready: true }))).toBe('You are not playing');
    // randomize rejected while ready
    expect(errOf(act(s, A, { type: 'randomize' }))).toBe('You are ready — unready to change your fleet');
    // randomize ok while not ready
    expect(isError(act(s, B, { type: 'randomize' }))).toBe(false);
    expect(fleetError(s.fleets[1], true)).toBeNull();
    // B places fleet
    expect(isError(act(s, B, { type: 'fleet', fleet: colsFleet }))).toBe(false);
    // both ready → firing
    expect(isError(act(s, B, { type: 'ready', ready: true }))).toBe(false);
    expect(s.phase).toBe('firing');
    // cannot unready after battle starts
    expect(errOf(act(s, A, { type: 'ready', ready: false }))).toBe('Battle already started');
    expect(errOf(act(s, A, { type: 'fleet', fleet: rowsFleet }))).toBe('Ships are already deployed');
    expect(errOf(act(s, A, { type: 'randomize' }))).toBe('Ships are already deployed');
    expect(errOf(act(s, A, { type: 'boom' }))).toBe('Unknown action');
    expect(errOf(act(s, A, null))).toBe('Unknown action');
  });

  it('unready lets you change your fleet again', () => {
    const s = mk();
    act(s, A, { type: 'fleet', fleet: rowsFleet });
    act(s, A, { type: 'ready', ready: true });
    expect(isError(act(s, A, { type: 'ready', ready: false }))).toBe(false);
    expect(s.ready[0]).toBe(false);
    expect(isError(act(s, A, { type: 'fleet', fleet: colsFleet }))).toBe(false);
    expect(s.fleets[0]).toEqual(colsFleet);
  });

  it('stored fleets are copies stripped of extra keys', () => {
    const s = mk();
    const extra = rowsFleet.map((p) => ({ ...p!, junk: 1 }));
    act(s, A, { type: 'fleet', fleet: extra });
    expect(s.fleets[0]).toEqual(rowsFleet);
    expect(s.fleets[0][0]).not.toBe(extra[0]);
  });

  it('setup and helpers', () => {
    const s = seabattle.setup({ players: [A, B, 'c'], options: {}, random: rnd });
    expect(s.seats).toEqual([A, B]);
    expect(s.extraShot).toBe(false);
    expect(s.shotsOn[0].length).toBe(SIZE * SIZE);
    expect(SHIP_NAMES.length).toBe(FLEET.length);
    expect(seabattle.meta.minPlayers).toBe(2);
    expect(seabattle.meta.maxPlayers).toBe(2);
    expect(shipCells({ r: 1, c: 2, v: true }, 3)).toEqual([12, 22, 32]);
    expect(shipCells({ r: 1, c: 2, v: false }, 3)).toEqual([12, 13, 14]);
    expect(fits({ r: 9, c: 5, v: false }, 5)).toBe(true);
    expect(fits({ r: 10, c: 0, v: false }, 2)).toBe(false);
    expect(fits({ r: 5, c: 9, v: true }, 5)).toBe(true);
    expect(fits({ r: 0, c: 10, v: true }, 2)).toBe(false);
    expect(fits({ r: 0, c: -1, v: true }, 2)).toBe(false);
    expect(fleetError(FLEET.map(() => null), false)).toBeNull();
    expect(fleetError(FLEET.map(() => null), true)).toBe('Place all your ships first');
  });
});

describe('randomized fleets are valid', () => {
  it('200 random fleets valid', () => {
    const s = mk();
    let bad = 0;
    for (let k = 0; k < 200; k++) {
      act(s, A, { type: 'randomize' });
      if (isError(act(s, A, { type: 'ready', ready: true }))) bad++;
      act(s, A, { type: 'ready', ready: false });
    }
    expect(bad).toBe(0);
  });

  it('randomFleet retries when a ship cannot be placed', () => {
    // A PRNG that keeps returning the same values stalls on the second ship (always overlaps), then recovers.
    let calls = 0;
    let stuck = true;
    const r = () => {
      calls++;
      if (stuck && calls > 3 * 210) stuck = false;
      return stuck ? 0 : rnd();
    };
    const f = randomFleet(r);
    expect(fleetError(f, true)).toBeNull();
    expect(calls).toBeGreaterThan(3 * 200);
  });
});

describe('hidden information', () => {
  it('placement: opponents and spectators see no ships; own draft visible', () => {
    const s = mk();
    act(s, A, { type: 'fleet', fleet: rowsFleet });
    const vb = seabattle.view(s, B);
    const json = JSON.stringify(vb);
    // placement: B sees no A ships
    expect(vb.boards[0].fleet).toBeNull();
    expect(vb.boards[0].sunk).toEqual([]);
    // placement: no A placement in B view JSON
    expect(json.includes('"r":0,"c":0')).toBe(false);
    // placement: B sees own draft
    expect(vb.draft).toEqual(s.fleets[1]);
    // placement: spectator sees no ships
    const vs = seabattle.view(s, null);
    expect(vs.draft).toBeNull();
    expect(vs.boards.every((b) => b.fleet === null && b.sunk.length === 0)).toBe(true);
    // an unseated viewer id is treated as a spectator
    expect(seabattle.view(s, 'carol')).toEqual(vs);
    // own draft is a copy
    const va = seabattle.view(s, A);
    expect(va.draft).toEqual(rowsFleet);
    expect(va.draft![0]).not.toBe(s.fleets[0][0]);
    expect(va.boards[0].ready).toBe(false);
    expect(va.boards[0].shipsLeft).toBe(5);
    expect(vb.boards[0].shipsLeft).toBe(5);
  });

  it('battle: turns, shot validation and filtered views', () => {
    const b = battle();
    // A fires (hit)
    expect(isError(act(b, A, { type: 'fire', cell: 9 }))).toBe(false);
    expect(b.lastShot).toEqual({ by: 0, cell: 9, result: 'hit' });
    // turn passes after hit when extra shot is off
    expect(b.turn).toBe(1);
    // out-of-turn shot rejected
    expect(errOf(act(b, A, { type: 'fire', cell: 19 }))).toBe('Not your turn');
    // B fires
    expect(isError(act(b, B, { type: 'fire', cell: 55 }))).toBe(false);
    // repeat shot rejected
    expect(errOf(act(b, A, { type: 'fire', cell: 9 }))).toBe('Already fired there');
    // off-board shot rejected
    expect(errOf(act(b, A, { type: 'fire', cell: 100 }))).toBe('Invalid cell');
    expect(errOf(act(b, A, { type: 'fire', cell: -1 }))).toBe('Invalid cell');
    expect(errOf(act(b, A, { type: 'fire', cell: 2.5 }))).toBe('Invalid cell');
    const va = seabattle.view(b, A);
    // battle: A does not see B fleet
    expect(va.boards[1].fleet).toBeNull();
    // battle: no sunk ships yet
    expect(va.boards[1].sunk).toEqual([]);
    // battle: A sees own hit on B
    expect(va.boards[1].shotsOn[9]).toBe(2);
    // battle: A sees own fleet
    expect(va.boards[0].fleet!.length).toBe(5);
    // battle: only shot cells are marked on enemy board
    expect(va.boards[1].shotsOn.every((m, i) => m === 0 || i === 9)).toBe(true);
    const vsp = seabattle.view(b, null);
    // battle: spectator sees no ships
    expect(vsp.boards.every((x) => x.fleet === null && x.sunk.length === 0)).toBe(true);
    // battle: spectator has no draft
    expect(vsp.draft).toBeNull();
    // battle: spectator view has no placements
    const specJson = JSON.stringify(vsp);
    expect(specJson.includes('"v":true')).toBe(false);
    expect(specJson.includes('"v":false')).toBe(false);
    // battle: A view of B side has no placements
    const aJson = JSON.stringify({ ...va, boards: [null, va.boards[1]], draft: null });
    expect(aJson.includes('"v":')).toBe(false);
    // B's own view does not include A's placements either
    const bJson = JSON.stringify({ ...seabattle.view(b, B), boards: [seabattle.view(b, B).boards[0], null], draft: null });
    expect(bJson.includes('"v":')).toBe(false);
    // fleet has 17 cells
    expect(cellsOf(colsFleet).length).toBe(17);
    // a view's shot marks are copies
    va.boards[1].shotsOn[0] = 2;
    expect(b.shotsOn[1][0]).toBe(0);
  });
});

describe('sunk detection + win', () => {
  it('hits, misses, sinks and the final win', () => {
    const b = battle();
    const bCells = cellsOf(colsFleet);
    const aWater = Array.from({ length: SIZE * SIZE }, (_, i) => i).filter((i) => !cellsOf(rowsFleet).includes(i));
    let wi = 0;
    // A sinks destroyer (slot 4: col 1, rows 0-1) first.
    const destroyer = shipCells(colsFleet[4]!, 2);
    act(b, A, { type: 'fire', cell: destroyer[0] });
    // hit reported
    expect(b.lastShot?.result).toBe('hit');
    act(b, B, { type: 'fire', cell: aWater[wi++] });
    // miss reported
    expect(b.lastShot?.result).toBe('miss');
    expect(b.shotsOn[0][aWater[0]]).toBe(1);
    act(b, A, { type: 'fire', cell: destroyer[1] });
    // sunk detected (destroyer)
    expect(b.lastShot?.result).toBe('sunk');
    expect(b.lastShot?.slot).toBe(4);
    const va = seabattle.view(b, A);
    // shooter sees sunk ship
    expect(va.boards[1].sunk.length).toBe(1);
    expect(va.boards[1].sunk[0]).toEqual({ ...colsFleet[4]!, slot: 4, len: 2 });
    expect(va.boards[1].shipsLeft).toBe(4);
    // shooter still does not see other ships
    expect(va.boards[1].fleet).toBeNull();
    // spectator sees count but not sunk ship shape
    const vs = seabattle.view(b, null);
    expect(vs.boards[1].sunk).toEqual([]);
    expect(vs.boards[1].shipsLeft).toBe(4);
    // owner sees own sunk ship
    expect(seabattle.view(b, B).boards[1].sunk.length).toBe(1);
    for (const cell of bCells) {
      if (b.shotsOn[1][cell]) continue;
      act(b, B, { type: 'fire', cell: aWater[wi++] });
      // A fires at cell
      expect(isError(act(b, A, { type: 'fire', cell }))).toBe(false);
    }
    // A wins when all ships sunk
    expect(seabattle.result(b)).toEqual({ winners: [A], summary: 'Enemy fleet sunk!' });
    expect(b.phase).toBe('over');
    expect(b.winner).toBe(0);
    // no shots after game over
    expect(errOf(act(b, B, { type: 'fire', cell: 0 }))).toBe('Game is over');
    // end: both fleets revealed to spectator
    const end = seabattle.view(b, null);
    expect(end.boards[0].fleet?.length).toBe(5);
    expect(end.boards[1].fleet?.length).toBe(5);
    expect(end.boards[1].sunk.length).toBe(5);
    expect(end.boards[1].shipsLeft).toBe(0);
    // end: loser sees winner fleet
    expect(seabattle.view(b, B).boards[0].fleet?.length).toBe(5);
  });

  it('seat 1 can win', () => {
    const b = battle();
    const aCells = cellsOf(rowsFleet);
    const bWater = Array.from({ length: SIZE * SIZE }, (_, i) => i).filter((i) => !cellsOf(colsFleet).includes(i));
    let wi = 0;
    for (const cell of aCells) {
      act(b, A, { type: 'fire', cell: bWater[wi++] });
      expect(isError(act(b, B, { type: 'fire', cell }))).toBe(false);
    }
    expect(seabattle.result(b)?.winners).toEqual([B]);
  });
});

describe('extra shot on hit', () => {
  it('hit keeps the turn; miss passes the turn', () => {
    const b = battle('on');
    // extra shot option on
    expect(b.extraShot).toBe(true);
    act(b, A, { type: 'fire', cell: 9 });
    expect(b.turn).toBe(0);
    act(b, A, { type: 'fire', cell: 0 });
    expect(b.turn).toBe(1);
  });
});
