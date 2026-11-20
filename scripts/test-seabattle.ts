// Unit tests for the Sea Battle module. Run: npx tsx scripts/test-seabattle.ts
import { seabattle, FLEET, SIZE, shipCells, type Fleet, type SeaBattleState } from '../shared/games/seabattle.ts';
import { isError } from '../shared/games/types.ts';

let failed = 0;
const ok = (c: unknown, m: string) => {
  if (c) console.log('ok -', m);
  else {
    failed++;
    console.error('FAIL -', m);
  }
};

let seed = 42;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);

const A = 'alice', B = 'bob';
const mk = (extraShot = 'off') => seabattle.setup({ players: [A, B], options: { extraShot }, random: rnd });
const act = (s: SeaBattleState, p: string, a: unknown) => seabattle.action(s, p, a as any, rnd);

// Rows 0,2,4,6,8 horizontal at column 0.
const rowsFleet: Fleet = FLEET.map((_, i) => ({ r: i * 2, c: 0, v: false }));
// Columns 9,7,5,3,1 vertical at row 0 (no overlap with nothing in particular).
const colsFleet: Fleet = FLEET.map((_, i) => ({ r: 0, c: 9 - i * 2, v: true }));

// ---- placement validation ----
{
  const s = mk();
  ok(seabattle.result(s) === null && s.phase === 'placing', 'starts in placement');
  ok(!isError(act(s, A, { type: 'fleet', fleet: rowsFleet })), 'valid fleet accepted');
  const overlap = rowsFleet.map((p, i) => (i === 1 ? { r: 0, c: 0, v: true } : p));
  ok(isError(act(s, A, { type: 'fleet', fleet: overlap })), 'overlapping ships rejected');
  const oob = rowsFleet.map((p, i) => (i === 0 ? { r: 0, c: 6, v: false } : p));
  ok(isError(act(s, A, { type: 'fleet', fleet: oob })), 'out of bounds (horizontal) rejected');
  const oobV = rowsFleet.map((p, i) => (i === 0 ? { r: 7, c: 9, v: true } : p));
  ok(isError(act(s, A, { type: 'fleet', fleet: oobV })), 'out of bounds (vertical) rejected');
  const neg = rowsFleet.map((p, i) => (i === 4 ? { r: -1, c: 0, v: false } : p));
  ok(isError(act(s, A, { type: 'fleet', fleet: neg })), 'negative coordinate rejected');
  ok(isError(act(s, A, { type: 'fleet', fleet: rowsFleet.slice(0, 4) })), 'too few ships rejected');
  ok(isError(act(s, A, { type: 'fleet', fleet: [...rowsFleet, { r: 9, c: 0, v: false }] })), 'too many ships rejected');
  ok(isError(act(s, A, { type: 'fleet', fleet: rowsFleet.map((p) => ({ ...p, r: String(p!.r) })) })), 'non-integer coords rejected');
  ok(isError(act(s, A, { type: 'fleet', fleet: 'nope' })), 'garbage fleet rejected');
  const partial = rowsFleet.map((p, i) => (i === 2 ? null : p));
  ok(!isError(act(s, A, { type: 'fleet', fleet: partial })), 'partial draft accepted');
  ok(isError(act(s, A, { type: 'ready', ready: true })), 'cannot ready with partial fleet');
  ok(!isError(act(s, A, { type: 'fleet', fleet: rowsFleet })), 'complete draft accepted');
  ok(!isError(act(s, A, { type: 'ready', ready: true })), 'ready with complete fleet');
  ok(isError(act(s, A, { type: 'fleet', fleet: colsFleet })), 'cannot change fleet while ready');
  ok(isError(act(s, A, { type: 'fire', cell: 0 })), 'cannot fire during placement');
  ok(isError(act(s, 'carol', { type: 'ready', ready: true })), 'non-player rejected');
  ok(isError(act(s, A, { type: 'randomize' })), 'randomize rejected while ready');
  ok(!isError(act(s, B, { type: 'randomize' })), 'randomize ok while not ready');
  ok(!isError(act(s, B, { type: 'fleet', fleet: colsFleet })), 'B places fleet');
  ok(!isError(act(s, B, { type: 'ready', ready: true })) && s.phase === 'firing', 'both ready → firing');
  ok(isError(act(s, A, { type: 'ready', ready: false })), 'cannot unready after battle starts');
}

// ---- randomized fleets are valid ----
{
  const s = mk();
  for (let k = 0; k < 200; k++) {
    act(s, A, { type: 'randomize' });
    if (isError(act(s, A, { type: 'ready', ready: true }))) {
      ok(false, 'random fleet valid');
      break;
    }
    act(s, A, { type: 'ready', ready: false });
  }
  ok(true, '200 random fleets valid');
}

// ---- hidden information ----
function battle(extra = 'off') {
  const s = mk(extra);
  act(s, A, { type: 'fleet', fleet: rowsFleet });
  act(s, B, { type: 'fleet', fleet: colsFleet });
  act(s, A, { type: 'ready', ready: true });
  act(s, B, { type: 'ready', ready: true });
  return s;
}
const cellsOf = (f: Fleet) => f.flatMap((p, i) => shipCells(p!, FLEET[i]));
{
  const s = mk();
  act(s, A, { type: 'fleet', fleet: rowsFleet });
  const vb = seabattle.view(s, B);
  const json = JSON.stringify(vb);
  ok(vb.boards[0].fleet === null && vb.boards[0].sunk.length === 0, 'placement: B sees no A ships');
  ok(!json.includes('"r":0,"c":0'), 'placement: no A placement in B view JSON');
  ok(vb.draft !== null && JSON.stringify(vb.draft) === JSON.stringify(s.fleets[1]), 'placement: B sees own draft');
  const vs = seabattle.view(s, null);
  ok(vs.draft === null && vs.boards.every((b) => b.fleet === null && b.sunk.length === 0), 'placement: spectator sees no ships');

  const b = battle();
  // A fires: hit B's carrier (col 9 rows 0..4) at cell 9, miss at 0? (cell 0 is not B's ship).
  ok(!isError(act(b, A, { type: 'fire', cell: 9 })), 'A fires (hit)');
  ok(b.turn === 1, 'turn passes after hit when extra shot is off');
  ok(isError(act(b, A, { type: 'fire', cell: 19 })), 'out-of-turn shot rejected');
  ok(!isError(act(b, B, { type: 'fire', cell: 55 })), 'B fires');
  ok(isError(act(b, A, { type: 'fire', cell: 9 })), 'repeat shot rejected');
  ok(isError(act(b, A, { type: 'fire', cell: 100 })), 'off-board shot rejected');
  const va = seabattle.view(b, A);
  ok(va.boards[1].fleet === null, 'battle: A does not see B fleet');
  ok(va.boards[1].sunk.length === 0, 'battle: no sunk ships yet');
  ok(va.boards[1].shotsOn[9] === 2, 'battle: A sees own hit on B');
  ok(va.boards[0].fleet!.length === 5, 'battle: A sees own fleet');
  const bShipCells = cellsOf(colsFleet);
  ok(
    va.boards[1].shotsOn.every((m, i) => m === 0 || i === 9),
    'battle: only shot cells are marked on enemy board',
  );
  const vsp = seabattle.view(b, null);
  ok(vsp.boards.every((x) => x.fleet === null && x.sunk.length === 0), 'battle: spectator sees no ships');
  ok(vsp.draft === null, 'battle: spectator has no draft');
  const specJson = JSON.stringify(vsp);
  ok(!specJson.includes('"v":true') && !specJson.includes('"v":false'), 'battle: spectator view has no placements');
  const aJson = JSON.stringify({ ...va, boards: [null, va.boards[1]], draft: null });
  ok(!aJson.includes('"v":'), 'battle: A view of B side has no placements');
  ok(bShipCells.length === 17, 'fleet has 17 cells');
}

// ---- sunk detection + win ----
{
  const b = battle();
  const bCells = cellsOf(colsFleet);
  const aWater = Array.from({ length: SIZE * SIZE }, (_, i) => i).filter((i) => !cellsOf(rowsFleet).includes(i));
  let wi = 0;
  // A sinks destroyer (slot 4: col 1, rows 0-1) first.
  const destroyer = shipCells(colsFleet[4]!, 2);
  act(b, A, { type: 'fire', cell: destroyer[0] });
  ok(b.lastShot?.result === 'hit', 'hit reported');
  act(b, B, { type: 'fire', cell: aWater[wi++] });
  ok(b.lastShot?.result === 'miss', 'miss reported');
  act(b, A, { type: 'fire', cell: destroyer[1] });
  ok(b.lastShot?.result === 'sunk' && b.lastShot.slot === 4, 'sunk detected (destroyer)');
  const va = seabattle.view(b, A);
  ok(va.boards[1].sunk.length === 1 && va.boards[1].sunk[0].slot === 4 && va.boards[1].shipsLeft === 4, 'shooter sees sunk ship');
  ok(va.boards[1].fleet === null, 'shooter still does not see other ships');
  const vs = seabattle.view(b, null);
  ok(vs.boards[1].sunk.length === 0 && vs.boards[1].shipsLeft === 4, 'spectator sees count but not sunk ship shape');
  ok(seabattle.view(b, B).boards[1].sunk.length === 1, 'owner sees own sunk ship');
  for (const cell of bCells) {
    if (b.shotsOn[1][cell]) continue;
    act(b, B, { type: 'fire', cell: aWater[wi++] });
    ok(!isError(act(b, A, { type: 'fire', cell })), `A fires ${cell}`);
  }
  const r = seabattle.result(b);
  ok(r && r.winners[0] === A && b.phase === 'over', 'A wins when all ships sunk');
  ok(isError(act(b, B, { type: 'fire', cell: 0 })), 'no shots after game over');
  const end = seabattle.view(b, null);
  ok(end.boards[0].fleet?.length === 5 && end.boards[1].fleet?.length === 5, 'end: both fleets revealed to spectator');
  ok(seabattle.view(b, B).boards[0].fleet?.length === 5, 'end: loser sees winner fleet');
}

// ---- extra shot on hit ----
{
  const b = battle('on');
  ok(b.extraShot, 'extra shot option on');
  act(b, A, { type: 'fire', cell: 9 });
  ok(b.turn === 0, 'hit keeps the turn');
  act(b, A, { type: 'fire', cell: 0 });
  ok(b.turn === 1, 'miss passes the turn');
}

if (failed) {
  console.error(`\n${failed} test(s) failed`);
  process.exit(1);
}
console.log('\nall sea battle tests passed');
