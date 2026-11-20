// Unit tests for the live pointer relay (Room.pointer / cleanPointer). Run: npx tsx scripts/test-pointer.ts
import { Room, cleanPointer } from '../server/src/rooms.ts';
import { LIMITS } from '../shared/protocol.ts';

let failed = 0;
const ok = (cond: unknown, msg: string) => {
  if (cond) console.log('ok -', msg);
  else {
    failed++;
    console.error('FAIL -', msg);
  }
};

// A fake Socket.IO server that records pointer relays with their routing.
const sent: { to: string; except?: string; data: any }[] = [];
const target = (to: string, except?: string) => ({
  except: (x: string) => target(to, x),
  emit: (ev: string, data: unknown) => {
    if (ev === 'pointer:move') sent.push({ to, except, data });
    return true;
  },
});
const io = { to: (to: string) => target(to), sockets: { sockets: new Map() } } as any;

const room = new Room('TEST', io, { onEmpty: () => {} });
room.addSocket('alice', 'Alice', 's1');
room.addSocket('bob', 'Bob', 's2');
room.addSocket('carol', 'Carol', 's3');

// Not in a game yet: nothing is relayed.
ok(room.pointer('alice', { s: 'board', pos: [0.5, 0.5] }, 0) === null, 'no relay outside a game');

room.select('tictactoe', {});
await room.start();
const seats = room.game!.seats;
ok(seats.length === 2, 'tic-tac-toe seats two players');
const [p1, p2] = seats;
const spectator = ['alice', 'bob', 'carol'].find((id) => !seats.includes(id))!;

// Relay + routing
{
  sent.length = 0;
  const r = room.pointer(p1, { s: 'board', c: '4', pos: [0.25, 0.75] }, 1000);
  ok(r !== null && r.p === p1 && r.c === '4' && r.pos![0] === 0.25, 'seated player pointer is relayed with sender id and cell');
  ok(sent.length === 1 && sent[0].to === room.channel && sent[0].except === room.personal(p1), 'sent to the room except the sender');
  ok(room.pointer(spectator, { s: 'board', pos: [0.5, 0.5] }, 5000) === null, 'spectators cannot share a pointer');
}

// Throttle: one move per LIMITS.pointerMinMs per player
{
  const t = 10_000;
  ok(room.pointer(p2, { s: 'board', pos: [0.1, 0.1] }, t) !== null, 'first move passes');
  ok(room.pointer(p2, { s: 'board', pos: [0.2, 0.2] }, t + 10) === null, 'move within the throttle window is dropped');
  ok(room.pointer(p2, { s: 'board', pos: [0.3, 0.3] }, t + LIMITS.pointerMinMs) !== null, 'move after the window passes');
  ok(room.pointer(p2, { s: 'board', pos: null }, t + LIMITS.pointerMinMs + 1) !== null, 'hide passes immediately');
  ok(room.pointer(p2, { s: 'board', pos: null }, t + LIMITS.pointerMinMs + 2) === null, 'repeated hide is dropped');
  ok(room.pointer(p2, { s: 'board', pos: [0.4, 0.4] }, t + LIMITS.pointerMinMs + 3) === null, 'hide does not reset the move throttle');
  // ~1 s of a client spamming at 1 kHz relays at most 1000 / pointerMinMs + 1 moves.
  let n = 0;
  for (let k = 0; k < 1000; k++) if (room.pointer(p1, { s: 'board', pos: [k / 1000, 0.5] }, 20_000 + k)) n++;
  ok(n <= 1000 / LIMITS.pointerMinMs + 1 && n >= 1000 / LIMITS.pointerMinMs - 1, `spam is throttled (${n} relayed of 1000)`);
}

// Validation
{
  ok(cleanPointer({ s: 'board', pos: [1.7, -3] })?.pos?.join() === '1,0', 'coordinates are clamped to 0..1');
  ok(cleanPointer({ s: 'board', pos: [0.123456, 0.5] })?.pos?.[0] === 0.1235, 'coordinates are rounded to 4 decimals');
  ok(cleanPointer({ s: 'board', pos: [NaN, 0] }) === null, 'non-finite coordinates are rejected');
  ok(cleanPointer({ s: 'board', pos: [0, 0, 0] }) === null, 'malformed position is rejected');
  ok(cleanPointer({ s: 'x'.repeat(41), pos: null }) === null, 'overlong surface is rejected');
  ok(cleanPointer({ s: 'board', c: '<img>', pos: [0, 0] }) === null, 'odd cell keys are rejected');
  ok(cleanPointer({ s: 'board', k: 'h12', pos: [0, 0] })?.k === 'h12', 'game hover keys are kept');
  ok(cleanPointer({ s: 'board', k: 'a b', pos: [0, 0] }) === null, 'odd game hover keys are rejected');
  ok(cleanPointer({ s: 'sea:Ab-_9', c: '42', pos: [0, 0], tap: true })?.tap === true, 'player-named surfaces and taps are accepted');
  const extra = cleanPointer({ s: 'board', pos: [0, 0], evil: 'x', p: 'someone' } as any) as any;
  ok(extra && !('evil' in extra) && !('p' in extra), 'unknown fields (incl. a spoofed sender) are stripped');
  ok(cleanPointer(null) === null && cleanPointer('x') === null, 'non-objects are rejected');
}

// Pointers never touch game state
{
  const before = JSON.stringify(room.game!.state);
  const rev = room.revision;
  room.pointer(p1, { s: 'board', pos: [0.9, 0.9] }, 50_000);
  ok(JSON.stringify(room.game!.state) === before && room.revision === rev, 'game state and revision are unchanged');
}

room.dispose();
if (failed) {
  console.error(`\n${failed} pointer test(s) failed`);
  process.exit(1);
}
console.log('\nall pointer tests passed');
