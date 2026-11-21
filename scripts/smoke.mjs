// End-to-end smoke test: two clients create/join a room and play a game of tic-tac-toe.
import { io } from 'socket.io-client';
const URL = process.env.URL ?? 'http://localhost:3000';
const mk = () => io(URL, { transports: ['websocket'], forceNew: true });
const ack = (s, ev, ...args) => new Promise((r) => s.emit(ev, ...args, r));
const tok = (n) => n.repeat(32);
const a = mk(), b = mk();
let stateA, stateB; const chatB = [];
a.on('room:state', (s) => (stateA = s));
b.on('room:state', (s) => (stateB = s));
b.on('chat:message', (m) => chatB.push(m));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); process.exit(1); } console.log('ok -', m); };

const c = await ack(a, 'room:create', { name: 'Alice', token: tok('a') });
assert(c.ok && c.code.length === 4, `room created ${c.code}`);
assert((await ack(b, 'room:join', { code: c.code.toLowerCase(), name: 'Bob', token: tok('b') })).ok, 'bob joined (lowercase code)');
assert(!(await ack(b, 'room:join', { code: 'ZZZZ', name: 'Bob', token: tok('b') })).ok, 'bad code rejected');
await ack(b, 'room:join', { code: c.code, name: 'Bob', token: tok('b') });
await wait(100);
assert(stateA.players.length === 2 && stateA.hostId === stateA.you, 'alice is host, 2 players');
assert(!(await ack(b, 'room:select', { gameId: 'tictactoe', options: {} })).ok, 'non-host cannot select');
assert((await ack(a, 'room:select', { gameId: 'tictactoe', options: {} })).ok, 'host selects');
assert((await ack(a, 'room:start')).ok, 'host starts');
await wait(100);
const seats = stateA.game.seats;
const [first, second] = seats[0] === stateA.you ? [a, b] : [b, a];
assert(!(await ack(second, 'game:action', { type: 'place', cell: 0 })).ok, 'out-of-turn rejected');
for (const [s, cell] of [[first, 0], [second, 3], [first, 1], [second, 4], [first, 2]]) {
  const r = await ack(s, 'game:action', { type: 'place', cell });
  assert(r.ok, `place ${cell}`);
}
await wait(100);
assert(stateB.status === 'ended' && stateB.game.result.winners[0] === seats[0], 'first player wins');
assert(Object.values(stateB.scores.tictactoe)[0] === 1, 'score tallied');
assert((await ack(b, 'room:rematch')).ok, 'rematch');
await wait(100);
assert(stateA.game.seats[0] === seats[1], 'starter alternates');
// resign: the other seat wins and the score increments
{
  const seatsR = stateA.game.seats;
  const resigner = seatsR[0] === stateA.you ? a : b;
  const winnerId = seatsR[0] === stateA.you ? stateB.you : stateA.you;
  const before = stateA.scores.tictactoe?.[winnerId] ?? 0;
  const r = await ack(resigner, 'room:resign');
  assert(r.ok, 'resign accepted');
  await wait(100);
  assert(stateA.status === 'ended' && stateA.game.result.winners.length === 1 && stateA.game.result.winners[0] === winnerId, 'other player wins after resign');
  assert(/resigned/.test(stateB.game.result.summary ?? ''), 'resign summary');
  assert((stateB.scores.tictactoe?.[winnerId] ?? 0) === before + 1, 'resign counts in the score');
  assert(!(await ack(resigner, 'room:resign')).ok, 'cannot resign an ended game');
  assert((await ack(a, 'room:rematch')).ok, 'rematch after resign');
  await wait(100);
  assert(stateA.status === 'playing', 'playing again');
}
a.emit('chat:send', 'hi bob');
await wait(100);
assert(chatB.some((m) => m.text === 'hi bob'), 'chat delivered');
// rename inside the room
const rn = await ack(a, 'room:rename', { name: '  Alicia   the   Great  ' });
assert(rn.ok && rn.name === 'Alicia the Great', 'rename cleans the name');
await wait(100);
assert(stateB.players.find((p) => p.id === stateA.you)?.name === 'Alicia the Great', 'rename broadcast to others');
assert(chatB.some((m) => m.from === null && m.text === 'Alice is now Alicia the Great'), 'rename system chat line');
assert(!(await ack(a, 'room:rename', { name: 'Again' })).ok, 'rapid rename throttled');
// reconnect keeps seat
b.disconnect();
await wait(150);
assert(stateA.players.find((p) => p.name === 'Bob').connected === false, 'bob shown away');
const b2 = mk(); b2.on('room:state', (s) => (stateB = s));
assert((await ack(b2, 'room:join', { code: c.code, name: 'Bob', token: tok('b') })).ok, 'bob rejoins');
await wait(100);
assert(stateB.status === 'playing' && stateB.game.seats.includes(stateB.you), 'bob keeps seat after reconnect');
// host leaves -> host transfers
a.emit('room:leave');
await wait(150);
assert(stateB.hostId === stateB.you && stateB.status === 'lobby', 'host transferred, game stopped');
// join-mid-game with lateJoiners 'watch' (Boomtown): a newcomer spectates (unseated), a 'play' game (Find Match) seats them
{
  const late = async (gameId, extra) => {
    const [h, g, n] = [mk(), mk(), mk()];
    let st;
    n.on('room:state', (s) => (st = s));
    const rc = await ack(h, 'room:create', { name: 'Hana', token: tok(extra[0]) });
    await ack(g, 'room:join', { code: rc.code, name: 'Gus', token: tok(extra[1]) });
    await ack(h, 'room:select', { gameId, options: {} });
    assert((await ack(h, 'room:start')).ok, `${gameId} started`);
    await ack(n, 'room:join', { code: rc.code, name: 'Nia', token: tok(extra[2]) });
    await wait(100);
    const seated = st.game.seats.includes(st.you);
    [h, g, n].forEach((s) => s.close());
    return seated;
  };
  assert(!(await late('boomtown', 'hgn')), 'boomtown: mid-game joiner spectates (not seated)');
  assert(await late('findmatch', 'ijk'), 'findmatch: mid-game joiner is seated');
}
console.log('\nALL PASSED');
process.exit(0);
