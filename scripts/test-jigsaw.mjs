// Socket-level jigsaw test. Spawns its own server (tsx) with a temporary DATA_DIR.
// Usage: node scripts/test-jigsaw.mjs   (env: PORT, default 3101)
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { io } from 'socket.io-client';

const PORT = Number(process.env.PORT ?? 3101);
const URL = `http://localhost:${PORT}`;
const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'jigsaw-test-'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let server = null;

const fail = (m) => {
  console.error('FAIL:', m);
  server?.kill('SIGKILL');
  process.exit(1);
};
const assert = (c, m) => (c ? console.log('ok -', m) : fail(m));

async function startServer() {
  server = spawn(process.execPath, ['--import', 'tsx', 'server/src/index.ts'], {
    env: { ...process.env, PORT: String(PORT), DATA_DIR, SNAPSHOT_MS: '500' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (d) => process.env.VERBOSE && process.stdout.write(`[srv] ${d}`));
  server.stderr.on('data', (d) => process.stderr.write(`[srv] ${d}`));
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${URL}/api/health`)).ok) return;
    } catch {}
    await wait(100);
  }
  fail('server did not start');
}
function stopServer(signal = 'SIGTERM') {
  return new Promise((r) => {
    server.once('exit', r);
    server.kill(signal);
  });
}

function client(name, tokenChar) {
  const s = io(URL, { transports: ['websocket'], forceNew: true });
  const c = { s, name, token: tokenChar.repeat(32), state: null, events: [] };
  s.on('room:state', (st) => (c.state = st));
  s.on('game:event', (e) => c.events.push(e));
  c.ack = (ev, ...args) => new Promise((r) => s.emit(ev, ...args, r));
  c.act = (a) => c.ack('game:action', a);
  c.view = () => c.state?.game?.view;
  return c;
}

/** Minimal RGB PNG for the upload test. */
function makePng(w, h) {
  const row = w * 3 + 1;
  const raw = Buffer.alloc(row * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set([x % 256, y % 256, 128], y * row + 1 + x * 3);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const groupOf = (v, gid) => v.groups.find((g) => g[0] === gid);

// ------------------------------------------------------------------
await startServer();

// uploads
{
  const bad = await fetch(`${URL}/api/images`, { method: 'POST', body: 'hello, not an image' });
  assert(bad.status === 400, 'non-image upload rejected');
  const r = await fetch(`${URL}/api/images`, { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: makePng(400, 300) });
  const j = await r.json();
  assert(r.ok && /^u-[a-f0-9]+\.png$/.test(j.file) && j.w === 400 && j.h === 300, `png upload stored as ${j.file}`);
  const g = await fetch(`${URL}/api/images/${j.file}`);
  assert(g.ok && (await g.arrayBuffer()).byteLength > 0, 'uploaded image served');
  assert((await fetch(`${URL}/api/images/..%2Fpackage.json`)).status === 404, 'path traversal rejected');
  globalThis.uploaded = j.file;
}

const A = client('Alice', 'a');
const B = client('Bob', 'b');
const created = await A.ack('room:create', { name: 'Alice', token: A.token });
assert(created.ok, `room ${created.code} created`);
const code = created.code;
assert((await B.ack('room:join', { code, name: 'Bob', token: B.token })).ok, 'bob joined');
assert((await A.ack('room:select', { gameId: 'jigsaw', options: { pieces: 24, image: '../etc/passwd' } })).ok, 'select with bad image value ok');
await wait(50);
assert(A.state.options.image === 'random', 'invalid image option falls back to default');
assert((await A.ack('room:select', { gameId: 'jigsaw', options: { pieces: 24, rotation: 'off', image: globalThis.uploaded } })).ok, 'select uploaded image');
await wait(50);
assert(A.state.options.image === globalThis.uploaded, 'image option stored');
const st = await A.ack('room:start');
assert(st.ok, 'start ' + JSON.stringify(st));
await wait(150);
let v = A.view();
assert(v && v.rows * v.cols >= 20 && v.rows * v.cols <= 28, `grid ${v.cols}x${v.rows}`);
assert(v.img.url === `/api/images/${globalThis.uploaded}` && v.img.w === 400, 'puzzle uses uploaded image');
assert(B.state.game.seats.length === 2, 'both seated');
assert(v.groups.every((g) => g[4] === 0), 'nothing placed at start');

// live pointers go over the shared relay (pointer:move), from every player at once (no turns)
{
  const got = { A: [], B: [] };
  A.s.on('pointer:move', (p) => got.A.push(p));
  B.s.on('pointer:move', (p) => got.B.push(p));
  A.s.emit('pointer:move', { s: 'jigsaw', pos: [0.25, 0.5] });
  B.s.emit('pointer:move', { s: 'jigsaw', pos: [0.75, 0.125] });
  await wait(100);
  assert(got.B.some((p) => p.p === B.state.players.find((x) => x.name === 'Alice').id && p.s === 'jigsaw' && p.pos[0] === 0.25), 'bob sees alice\'s pointer');
  assert(got.A.some((p) => p.s === 'jigsaw' && p.pos[1] === 0.125), 'alice sees bob\'s pointer at the same time');
  assert(!(await A.act({ t: 'cur', x: 1, y: 1 })).ok, 'old cursor action is gone');
  B.s.emit('pointer:move', { s: 'jigsaw', pos: null });
  await wait(80);
  assert(got.A.at(-1)?.pos === null, 'hide is relayed');
}

// locks
const g0 = 0;
assert((await A.act({ t: 'grab', g: g0 })).ok, 'alice grabs group 0');
await wait(80);
assert(B.events.some((e) => e.t === 'g' && e.g === g0), 'bob sees grab event');
const rej = await B.act({ t: 'grab', g: g0 });
assert(!rej.ok, `bob cannot grab held group (${rej.error})`);
B.events.length = 0;
A.s.volatile.emit('game:action', { t: 'move', g: g0, x: 1e9, y: -1e9 }, () => {});
await wait(80);
const mv = B.events.find((e) => e.t === 'm');
assert(mv && mv.x < 1e6 && mv.y > -1e6, `move clamped to table (${mv?.x}, ${mv?.y})`);
assert(!(await A.act({ t: 'move', g: g0, x: NaN, y: 0 })).ok, 'NaN rejected');
assert(!(await A.act({ t: 'grab', g: 99999 })).ok, 'unknown group rejected');

// snap two neighbours: piece 1 next to piece 0
v = A.view();
const p0 = groupOf(B.view(), B.view().pg[0]);
assert((await A.act({ t: 'drop', g: g0, x: p0[1], y: p0[2] })).ok, 'alice drops group 0');
await wait(80);
v = A.view();
const gA = groupOf(v, v.pg[0]);
const g1 = v.pg[1];
assert((await B.act({ t: 'grab', g: g1 })).ok, 'bob grabs piece 1');
assert((await B.act({ t: 'drop', g: g1, x: gA[1] + 4, y: gA[2] - 3 })).ok, 'bob drops piece 1 near piece 0');
await wait(80);
v = A.view();
assert(v.pg[0] === v.pg[1], 'pieces 0 and 1 joined into one group');
assert(v.groups.length === v.rows * v.cols - 1, 'group count decreased');
assert(v.stats[B.state.you] === 1, 'bob credited with a connection');
assert(A.events.some((e) => e.t === 'snap'), 'snap event broadcast');

// lock released on disconnect
const g2 = v.pg[2];
assert((await A.act({ t: 'grab', g: g2 })).ok, 'alice grabs piece 2');
assert(!(await B.act({ t: 'grab', g: g2 })).ok, 'bob blocked');
A.s.disconnect();
await wait(150);
assert((await B.act({ t: 'grab', g: g2 })).ok, 'lock released when alice disconnected');
assert((await B.act({ t: 'drop', g: g2, x: 0, y: 0 })).ok, 'bob drops piece 2 into frame');
await wait(80);
v = B.view();
assert(groupOf(v, v.pg[2])[4] === 1, 'piece 2 placed in frame');
assert(!(await B.act({ t: 'grab', g: v.pg[2] })).ok, 'placed piece cannot be grabbed');

// rejoin mid-drag: a second connection of the same player takes over, the first one drops
{
  v = B.view();
  const gid = v.groups.find((g) => !g[4] && !g[5])[0];
  assert((await B.act({ t: 'grab', g: gid })).ok, 'bob grabs a piece');
  const B2 = client('Bob', 'b');
  assert((await B2.ack('room:join', { code, name: 'Bob', token: B2.token })).ok, 'bob rejoins on a new connection');
  B.s.disconnect();
  await wait(150);
  const held = groupOf(B2.view(), gid);
  assert(held && held[5] === B2.state.you, 'lock kept while the player is still connected');
  assert((await B2.act({ t: 'move', g: gid, x: held[1] + 5, y: held[2] })).ok, 'move from the new connection');
  assert((await B2.act({ t: 'drop', g: gid, x: held[1] + 5, y: held[2] })).ok, 'drop from the new connection');
  await wait(80);
  assert(groupOf(B2.view(), B2.view().pg[v.pg.indexOf(gid)])[5] === '', 'lock released after drop');
  // regrab after a drop that the server never saw (lock lost on a full disconnect)
  assert((await B2.act({ t: 'grab', g: gid })).ok, 'grab again');
  B2.s.disconnect();
  await wait(150);
  const B3 = client('Bob', 'b');
  assert((await B3.ack('room:join', { code, name: 'Bob', token: B3.token })).ok, 'bob reconnects');
  await wait(80);
  assert(groupOf(B3.view(), gid)[5] === '', 'lock released when the only connection dropped');
  const late = await B3.act({ t: 'drop', g: gid, x: 0, y: 0 });
  assert(!late.ok, 'stale drop is refused (client then re-grabs and drops)');
  assert((await B3.act({ t: 'grab', g: gid })).ok && (await B3.act({ t: 'drop', g: gid, x: held[1], y: held[2] })).ok, 're-grab + drop works');
  B.s = B3.s;
  B.state = B3.state;
  B3.s.on('room:state', (st) => (B.state = st));
  B.ack = B3.ack;
  B.act = B3.act;
}

// helpers
assert((await B.act({ t: 'edges' })).ok, 'edges aside');
assert((await B.act({ t: 'scatter' })).ok, 'scatter');

// solve
for (let guard = 0; guard < 200; guard++) {
  v = B.view();
  const loose = v.groups.filter((g) => !g[4]);
  if (!loose.length || B.state.status === 'ended') break;
  const g = loose[0];
  const r1 = await B.act({ t: 'grab', g: g[0] });
  const r2 = await B.act({ t: 'drop', g: g[0], x: 0.5, y: -0.5 });
  if (!r1.ok || !r2.ok) fail(`solve step failed: ${r1.error ?? r2.error}`);
  await wait(10);
}
await wait(100);
v = B.view();
assert(B.state.status === 'ended' && B.state.game.result, 'result fired: ' + B.state.game.result?.summary);
assert(v.groups.length === 1 && v.groups[0][4] === 1, 'one placed group');
assert(B.state.game.result.winners.includes(B.state.you), 'co-op win includes bob');
const totalJoins = Object.values(v.stats).reduce((a, b) => a + b, 0);
assert(totalJoins === v.rows * v.cols - 1, `stats add up to n-1 connections (${totalJoins})`);
B.s.disconnect();

// payload size for a 1000-piece puzzle
{
  const C = client('Cara', 'c');
  const r = await C.ack('room:create', { name: 'Cara', token: C.token });
  await C.ack('room:select', { gameId: 'jigsaw', options: { pieces: 1000, rotation: 'on', image: globalThis.uploaded } });
  assert((await C.ack('room:start')).ok, '1000-piece puzzle started');
  await wait(200);
  const size = JSON.stringify(C.state).length;
  assert(C.view().rows * C.view().cols >= 950 && size < 120_000, `1000-piece room view is ${(size / 1024).toFixed(1)} KB`);
  const g = C.view().groups[5];
  const rot = (g[3] + 1) & 3;
  assert((await C.act({ t: 'rot', g: g[0], x: g[1], y: g[2], rot })).ok, 'rotate a free group');
  await wait(50);
  assert(groupOf(C.view(), g[0])[3] === rot, 'rotation applied');
  C.s.emit('room:leave');
  C.s.disconnect();
  void r;
}

// stock photos to choose from
{
  const ids = async (q) => (await (await fetch(`${URL}/api/jigsaw/photos?${q}`)).json()).photos;
  const six = await ids('pieces=1000');
  assert(new Set(six).size === 6 && six.every(Number.isInteger), 'six photos offered');
  const more = await ids(`pieces=1000&not=${six.join()}`);
  assert(more.length === 6 && !more.some((id) => six.includes(id)), 'shuffling offers six others');
  assert((await ids('pieces=junk&room=nope&not=x,,')).length === 6, 'junk parameters are harmless');
  assert((await fetch(`${URL}/api/jigsaw/thumbs/999999`)).status === 404, 'only rated photos have a thumbnail');
}

// random stock photo (falls back to a generated picture when offline)
{
  const R = client('Rae', 'r');
  await R.ack('room:create', { name: 'Rae', token: R.token });
  await R.ack('room:select', { gameId: 'jigsaw', options: { pieces: 24 } });
  const t0 = Date.now();
  assert((await R.ack('room:start')).ok, 'random-photo puzzle started');
  await wait(100);
  const url = R.view().img.url;
  assert(/^\/api\/images\/(picsum-\d+-\d+\.jpg|generated-\d\.png)$/.test(url), `random image ${url} (${Date.now() - t0} ms)`);
  assert((await fetch(URL + url)).ok, 'random image served from our origin');
  R.s.emit('room:leave');
  R.s.disconnect();
}

// ------------------------------------------------------------------ persistence across restart
const P = client('Pat', 'p');
const pc = await P.ack('room:create', { name: 'Pat', token: P.token });
const pcode = pc.code;
await P.ack('room:select', { gameId: 'jigsaw', options: { pieces: 48, image: globalThis.uploaded } });
assert((await P.ack('room:start')).ok, `persistent room ${pcode} started`);
await wait(100);
v = P.view();
const a0 = groupOf(v, v.pg[0]);
await P.act({ t: 'grab', g: v.pg[1] });
await P.act({ t: 'drop', g: v.pg[1], x: a0[1], y: a0[2] });
await P.act({ t: 'grab', g: v.pg[v.cols] });
await P.act({ t: 'drop', g: v.pg[v.cols], x: 0, y: 0 });
await wait(100);
const before = P.view();
assert(before.pg[0] === before.pg[1], 'progress made before restart');
await wait(1200); // > SNAPSHOT_MS
const snapFile = path.join(DATA_DIR, 'rooms', `${pcode}.json`);
assert(existsSync(snapFile), 'snapshot written to data/rooms');
P.s.disconnect();
await stopServer('SIGKILL'); // hard kill: relies on the periodic snapshot
// image cleanup on startup: old + unreferenced files go, recent or referenced ones stay
const imgDir = path.join(DATA_DIR, 'images');
const old = (Date.now() - 4 * 24 * 3600_000) / 1000;
const png = makePng(80, 80);
for (const f of ['u-0000000old.png', 'picsum-999999.jpg', 'u-0000000new.png', 'u-x.png.abcd.tmp']) writeFileSync(path.join(imgDir, f), png);
for (const f of ['u-0000000old.png', 'picsum-999999.jpg', 'u-x.png.abcd.tmp', globalThis.uploaded]) utimesSync(path.join(imgDir, f), old, old);
await startServer();
await wait(300);
{
  const left = new Set(readdirSync(imgDir));
  assert(!left.has('u-0000000old.png') && !left.has('picsum-999999.jpg'), 'old unreferenced images deleted on startup');
  assert(!left.has('u-x.png.abcd.tmp'), 'stale temp file deleted');
  assert(left.has('u-0000000new.png'), 'recent unreferenced image kept');
  assert(left.has(globalThis.uploaded), 'old image used by a snapshot/room kept');
}
const Q = client('Quinn', 'q');
const qj = await Q.ack('room:join', { code: pcode, name: 'Quinn', token: Q.token });
assert(qj.ok, 'room exists after restart');
await wait(100);
const after = Q.view();
assert(Q.state.status === 'playing', 'still playing');
assert(Q.state.hostId !== Q.state.you, 'the old host has time to come back after a restart');
assert(Q.state.game.seats.includes(Q.state.you), 'joiner seated mid-game');
assert(after.pg[0] === after.pg[1] && after.groups.length === before.groups.length, 'progress intact after restart');
assert(groupOf(after, after.pg[after.cols])[4] === 1, 'placed piece still placed');
assert(after.groups.every((g) => g[5] === ''), 'no stale locks after restart');
const P2 = client('Pat', 'p');
assert((await P2.ack('room:join', { code: pcode, name: 'Pat', token: P2.token })).ok, 'original player rejoins');
await wait(100);
assert(P2.state.game.seats.length === 2, 'two players seated');
assert(P2.state.hostId === P2.state.you, 'and is still the host');
assert(!(await Q.ack('room:lobby')).ok, 'the other player is not');
assert((await P2.ack('room:lobby')).ok, 'host returns to lobby');
await wait(100);
assert(!existsSync(snapFile), 'snapshot deleted when room returns to lobby');
Q.s.disconnect();
P2.s.disconnect();

await stopServer('SIGTERM');
console.log(`\nimages dir: ${readdirSync(path.join(DATA_DIR, 'images')).join(', ')}`);
rmSync(DATA_DIR, { recursive: true, force: true });
console.log('\nALL PASSED');
process.exit(0);
