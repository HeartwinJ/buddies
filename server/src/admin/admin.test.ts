// The admin page's Rooms, Usage and Server routes, over real HTTP and sockets.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import { Server } from 'socket.io';
import { io as connect, type Socket as ClientSocket } from 'socket.io-client';
import { FakeSfu } from '../../../e2e/sfu/fake.ts';
import type { ActivityEvent } from '../../../shared/accounts.ts';
import type { AdminRoom, CloudflareResult, ServerInfo, UsageDetail, UsageOverview } from '../../../shared/admin.ts';
import { GAMES } from '../../../shared/games/registry.ts';
import type { ChatMessage } from '../../../shared/protocol.ts';
import { Accounts } from '../accounts/accounts.ts';
import { openDatabase } from '../accounts/db.ts';
import { accountRoutes } from '../accounts/routes.ts';
import { insertUser, setDisabled } from '../accounts/users.ts';
import { Calls } from '../calls/calls.ts';
import { IceServers } from '../calls/ice.ts';
import { Sfu, SfuError } from '../calls/sfu.ts';
import { RoomManager, playerIdFromToken } from '../rooms.ts';
import { registerSockets } from '../socket.ts';
import { UsageTracker } from '../usage/tracker.ts';
import { adminSections } from './routes.ts';
import { Cloudflare, Disk, memoryLimit, readVersion } from './server.ts';

const KEYS = { CF_SFU_APP_ID: 'app-id-1', CF_SFU_APP_SECRET: 'app-secret-1', CF_TURN_KEY_ID: 'turn-id-1', CF_TURN_API_TOKEN: 'turn-token-1' };
const HOUR = 60 * 60_000;

let http: HttpServer;
let io: Server;
let rooms: RoomManager;
let accounts: Accounts;
let calls: Calls;
let usage: UsageTracker;
let url: string;
let dir: string;
let clock: number;
let newSession: () => Promise<string>;
const clients: ClientSocket[] = [];

beforeEach(async () => {
  clock = Date.UTC(2026, 11, 16, 12); // a Wednesday
  newSession = async () => 'session-from-cloudflare';
  for (const m of ['log', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation(() => {});
  dir = mkdtempSync(path.join(os.tmpdir(), 'buddies-admin-'));
  const app = express();
  http = createServer(app);
  io = new Server(http);
  rooms = new RoomManager(io as any);
  accounts = new Accounts(openDatabase(':memory:'), io, { ownerName: 'harper', ownerPassword: 'owner-password', secret: 'test-secret', activityDays: 365 }, () => clock);
  const sfu = new FakeSfu();
  calls = new Calls({ io: io as any, sfu: new Sfu({ appId: sfu.app.id, appSecret: sfu.app.secret }, sfu.fetch), ice: new IceServers(null), hasAccount: (s) => !!accounts.accountOf(s), accountId: (s) => accounts.accountOf(s)?.id ?? null });
  registerSockets(io as any, rooms, accounts, calls);
  usage = new UsageTracker(accounts.db, rooms, calls, 365, () => clock);
  const cloudflare = new Cloudflare(KEYS, true, { newSession: () => newSession() });
  app.use('/api', accountRoutes(accounts, adminSections({ accounts, rooms, calls, usage, disk: new Disk(dir), cloudflare, connections: () => io.engine.clientsCount })));
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
});
afterEach(async () => {
  usage.stop();
  for (const c of clients.splice(0)) c.disconnect();
  for (const r of rooms.rooms.values()) r.dispose();
  await calls.close();
  await io.close();
  rmSync(dir, { recursive: true });
  vi.restoreAllMocks();
});

const cookieOf = (userId: string) => {
  const user = { id: userId, sessionEpoch: (accounts.db.prepare('SELECT sessionEpoch AS e FROM users WHERE id = ?').get(userId)?.e as number) ?? 0 };
  return `buddies_session=${accounts.startSession(user as any).cookie}`;
};
const member = (name: string) => {
  insertUser(accounts.db, { id: `id-${name}`, username: name, passwordHash: 'x' }, clock);
  return `id-${name}`;
};
async function call<T = any>(method: string, path: string, body?: object, headers: Record<string, string> = { Cookie: cookieOf('owner') }) {
  const res = await fetch(`${url}/api/admin${path}`, { method, headers: { Origin: url, 'Content-Type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, text, body: JSON.parse(text) as T, headers: res.headers };
}

let seq = 0;
/** Someone in a room, signed in as `userId` if given. */
async function person(code: string | null, name: string, userId?: string, token = `token-${++seq}-${'x'.repeat(16)}`) {
  const s = connect(url, { transports: ['websocket'], forceNew: true, reconnection: false, extraHeaders: { Origin: url, ...(userId && { Cookie: cookieOf(userId) }) } });
  clients.push(s);
  const got: [string, any][] = [];
  const said: string[] = [];
  s.onAny((ev, p) => /kicked|closed|ended/.test(ev) && got.push([ev, p]));
  s.on('chat:message', (m: ChatMessage) => said.push(m.text));
  await new Promise<void>((r) => s.on('connect', () => r()));
  const r = await s.timeout(2000).emitWithAck(code ? 'room:join' : 'room:create', { code, name, token });
  expect(r.ok).toBe(true);
  return { s, id: playerIdFromToken(token), token, got, said, code: (code ?? r.code) as string, ack: (ev: string, ...a: unknown[]) => s.timeout(2000).emitWithAck(ev, ...a) };
}
const until = (cond: () => unknown) => vi.waitFor(() => expect(cond()).toBeTruthy(), { timeout: 2000, interval: 5 });
const inCall = (p: { ack: (ev: string, ...a: unknown[]) => Promise<any> }, talk: boolean) => p.ack('call:join', { session: `s${++seq}`.padEnd(20, '0'), muted: false, talk });
const log = async () => (await call<{ events: ActivityEvent[] }>('GET', '/activity')).body.events;
const list = async () => (await call<AdminRoom[]>('GET', '/rooms')).body;

describe('who may', () => {
  const ROUTES = [
    ['GET', '/rooms'],
    ['POST', '/rooms/ABCD/remove'],
    ['DELETE', '/rooms/ABCD'],
    ['DELETE', '/rooms/ABCD/call'],
    ['GET', '/usage'],
    ['GET', '/usage/owner'],
    ['GET', '/server'],
    ['POST', '/server/test'],
  ];
  it('only the owner, on every route, and only from our own pages', async () => {
    const sam = member('sam');
    const asked = vi.fn(async () => 'x');
    newSession = asked;
    for (const [method, path] of ROUTES) {
      expect([(await call(method, path, undefined, {})).status, path]).toEqual([401, path]);
      const refused = await call(method, path, undefined, { Cookie: cookieOf(sam) });
      expect([refused.status, refused.body]).toEqual([403, { error: 'owner_only' }]);
      if (method !== 'GET') expect((await call(method, path, undefined, { Cookie: cookieOf('owner'), Origin: 'https://evil.example' })).body).toEqual({ error: 'cross_site' });
    }
    expect(asked).not.toHaveBeenCalled();
    expect((await call('GET', '/rooms')).headers.get('cache-control')).toBe('no-store');
  });
});

describe('rooms', () => {
  it('says who is there, as what, and how they are in the call', async () => {
    const sam = member('sam');
    const host = await person(null, 'Sammy', sam);
    const room = rooms.get(host.code)!;
    const guest = await person(host.code, 'Gus');
    const away = await person(host.code, 'Ada');
    room.setCoHost(host.id, guest.id, true);
    room.locked = true;
    await inCall(host, true);
    await inCall(guest, false);
    away.s.disconnect();
    await until(() => !room.players.get(away.id)!.connected);
    const [r] = await list();
    const colors = [...room.players.values()].map((p) => p.color);
    expect(r).toEqual({
      code: host.code,
      openedAt: room.openedAt,
      status: 'lobby',
      game: null,
      locked: true,
      saved: false,
      people: [
        { id: host.id, name: 'Sammy', color: colors[0], online: true, role: 'host', account: 'sam', playing: false, call: 'muted', camera: false },
        { id: guest.id, name: 'Gus', color: colors[1], online: true, role: 'cohost', account: null, playing: false, call: 'listening', camera: false },
        { id: away.id, name: 'Ada', color: colors[2], online: false, role: null, account: null, playing: false, call: null, camera: false },
      ],
    });
    // Once the microphone arrives.
    vi.spyOn(calls, 'view').mockReturnValue({ on: true, guests: true, members: [{ id: host.id, listening: false, muted: false, speaking: true, mic: 1, cam: 2 }], cameras: 1 });
    expect((await list())[0].people.map((p) => [p.call, p.camera])).toEqual([['on', true], [null, false], [null, false]]);
    // Someone who has been disabled counts as a guest.
    setDisabled(accounts.db, sam, true);
    expect((await list())[0].people[0].account).toBeNull();
  });

  it('lists rooms with people first, the oldest on top; and saved ones without anyone', async () => {
    const make = (openedAt: number) => Object.assign(rooms.create(), { openedAt });
    const [empty, late, early] = [make(1), make(9), make(5)];
    for (const r of [late, early]) r.addSocket(`p-${r.code}`, 'P', 's', undefined);
    const snap = { v: 1, code: 'SAVE', status: 'playing', selectedGame: 'jigsaw', options: {}, scores: {}, game: { id: 'jigsaw', state: { image: { file: 'secret.jpg' } }, seats: [], result: null }, openedAt: 3, savedAt: 4 };
    const saved = rooms.restore(snap as any)!;
    const found = await list();
    expect(found.map((r) => r.code)).toEqual([early.code, late.code, empty.code, saved.code]);
    expect(found[3]).toEqual({ code: 'SAVE', openedAt: 3, status: 'playing', game: 'jigsaw', locked: false, saved: true, people: [] });
    expect(rooms.restore({ ...snap, code: 'SAV2', openedAt: undefined } as any)!.openedAt).toBe(4);
  });

  it('never tells anything from inside a game or the chat', async () => {
    const seats = ['a', 'b', 'c', 'd', 'e', 'f'];
    const inside = new Map<string, unknown>();
    for (const g of GAMES) {
      const room = rooms.create();
      seats.forEach((id, i) => room.addSocket(id, `Nick${i}`, `s${i}`));
      room.say('a', 'the-secret-message');
      room.scores = { [g.meta.id]: { a: 98765 } };
      room.options = { word: 'the-secret-option' };
      room.game = { module: g, state: { hand: 'the-secret-state' }, seats: seats.slice(0, g.meta.minPlayers), result: { winners: ['a'], summary: 'the-secret-result' } };
      room.selectedGame = g.meta.id;
      room.status = 'playing';
      inside.set(room.code, g.meta.id);
    }
    const { text, body } = await call<AdminRoom[]>('GET', '/rooms');
    expect(body).toHaveLength(GAMES.length);
    expect(text).not.toMatch(/secret|98765/);
    for (const r of body) {
      expect(Object.keys(r)).toEqual(['code', 'openedAt', 'status', 'game', 'locked', 'saved', 'people']);
      expect(r.game).toBe(inside.get(r.code));
      for (const p of r.people) expect(Object.keys(p)).toEqual(['id', 'name', 'color', 'online', 'role', 'account', 'playing', 'call', 'camera']);
    }
  });

  it.each(['nightfall', 'poker'])('a real game of %s: the reply is the same whatever has been dealt', async (gameId) => {
    const host = await person(null, 'Host');
    for (const name of ['Ann', 'Bo', 'Cy', 'Di', 'Ed']) await person(host.code, name);
    const deal = async () => {
      expect(await host.ack('room:select', { gameId, options: {} })).toEqual({ ok: true });
      expect(await host.ack('room:start')).toEqual({ ok: true });
      const state = JSON.stringify(rooms.get(host.code)!.game!.state);
      const reply = (await call('GET', '/rooms')).text;
      await host.ack('room:lobby');
      return { state, reply };
    };
    const [first, second] = [await deal(), await deal()];
    expect(first.state).not.toBe(second.state);
    expect(first.reply).toBe(second.reply);
    expect(first.reply).toContain(`"game":"${gameId}"`);
  });

  it('removes someone without the owner being there; they can come back', async () => {
    const host = await person(null, 'Host');
    const other = await person(host.code, 'Other');
    expect((await call('POST', `/rooms/${host.code}/remove`, { playerId: host.id })).body).toEqual({ ok: true });
    await until(() => host.got.length);
    expect(host.got).toEqual([['room:kicked', { blocked: false, admin: true }]]);
    const room = rooms.get(host.code)!;
    // The room goes on, with a new host.
    expect([...room.players.keys()]).toEqual([other.id]);
    expect(room.hostId).toBe(other.id);
    await until(() => other.said.includes('Host was removed by an admin'));
    expect(other.said.join()).not.toContain('harper');
    expect((await host.ack('room:join', { code: host.code, name: 'Host', token: host.token })).ok).toBe(true);
    expect((await log())[0]).toMatchObject({ kind: 'room.removed', actor: 'harper', target: null, detail: host.code });
    expect(JSON.stringify(await log())).not.toContain('Other');
  });

  it('removes and blocks: the account too, on all its devices, host or not', async () => {
    const sam = member('sam');
    const host = await person(null, 'Sam', sam);
    const phone = await person(host.code, 'SamPhone', sam);
    const other = await person(host.code, 'Other');
    expect((await call('POST', `/rooms/${host.code}/remove`, { playerId: host.id, block: true })).status).toBe(200);
    await until(() => host.got.length && phone.got.length);
    expect(phone.got).toEqual([['room:kicked', { blocked: true, admin: true }]]);
    expect([...rooms.get(host.code)!.players.keys()]).toEqual([other.id]);
    await until(() => other.said.includes('Sam was removed and blocked by an admin'));
    const again = await person(null, 'Sam', sam);
    expect(await again.ack('room:join', { code: host.code, name: 'Sam', token: 'another-device-of-sams' })).toMatchObject({ ok: false, reason: 'blocked' });
    expect((await log())[0]).toMatchObject({ kind: 'room.blocked', target: 'sam', detail: host.code });
  });

  it('ends the call: everyone is out of it, and may start another', async () => {
    const sam = member('sam');
    const host = await person(null, 'Sam', sam);
    const guest = await person(host.code, 'Guest');
    expect((await call('DELETE', `/rooms/${host.code}/call`)).status).toBe(404);
    await inCall(host, true);
    await inCall(guest, false);
    expect((await call('DELETE', `/rooms/${host.code}/call`)).body).toEqual({ ok: true });
    await until(() => host.got.length && guest.got.length && guest.said.includes('An admin ended the call'));
    expect(guest.got).toEqual([['call:ended', { reason: 'admin' }]]);
    expect(calls.view(rooms.get(host.code)!).members).toEqual([]);
    expect((await inCall(host, true)).ok).toBe(true);
    expect((await log())[0]).toMatchObject({ kind: 'room.callEnded', detail: host.code });
  });

  it('closes a room: its call, its people and its snapshot go', async () => {
    const host = await person(null, 'Host');
    await inCall(host, false);
    const deleted = vi.fn();
    rooms.onDelete = deleted;
    expect((await call('DELETE', `/rooms/${host.code.toLowerCase()}`)).body).toEqual({ ok: true });
    await until(() => host.got.some(([ev]) => ev === 'room:closed'));
    expect(host.got).toContainEqual(['room:closed', { admin: true }]);
    expect(rooms.get(host.code)).toBeUndefined();
    expect(deleted).toHaveBeenCalledOnce();
    expect((await log())[0]).toMatchObject({ kind: 'room.closed', detail: host.code });
  });

  it('refuses what isn’t there, and nonsense', async () => {
    const host = await person(null, 'Host');
    const at = `/rooms/${host.code}/remove`;
    expect((await call('POST', at, { playerId: 'nobody' })).status).toBe(404);
    expect((await call('POST', at, {})).status).toBe(400);
    expect((await call('POST', at)).status).toBe(400);
    expect((await call('POST', at, { playerId: host.id, block: 'yes' })).status).toBe(400);
    for (const [method, path, body] of [['POST', '/rooms/ZZZZ/remove', { playerId: 'x' }], ['DELETE', '/rooms/ZZZZ'], ['DELETE', '/rooms/ZZZZ/call']] as const) expect((await call(method, path, body)).status).toBe(404);
    expect(rooms.get(host.code)!.players.size).toBe(1);
  });
  it('a server without calls has none to end', () => {
    const room = new RoomManager(io as any).create();
    expect(room.endCallByAdmin()).toBe(false);
    room.dispose();
  });
});

describe('usage', () => {
  it('is up to the minute, for everyone or one person', async () => {
    const sam = member('sam');
    accounts.db.prepare('INSERT INTO usage_time VALUES (?, ?, ?, ?)').run(Math.floor(clock / 900_000), sam, HOUR, 0);
    vi.spyOn(usage, 'save');
    const all = await call<UsageOverview>('GET', '/usage?range=30d&zone=Asia/Kolkata');
    expect(usage.save).toHaveBeenCalled();
    expect(all.body).toMatchObject({ zone: 'Asia/Kolkata', keepDays: 365, people: [{ username: 'sam', roomMs: HOUR }] });
    expect(all.body.days).toHaveLength(30);
    const one = await call<UsageDetail>('GET', `/usage/${sam}`);
    expect(one.body).toMatchObject({ zone: 'UTC', username: 'sam', totals: { roomMs: HOUR } });
    expect(one.body.days).toHaveLength(7);
  });
  it('counts calls by who is in them, whatever happens to their connections and session', async () => {
    let steady = 0;
    usage = new UsageTracker(accounts.db, rooms, calls, 365, () => clock, () => steady);
    /** As the server does every 5 s. */
    const pass = (s: number) => {
      for (let i = 0; i < s; i += 5) {
        clock += 5000;
        steady += 5000;
        accounts.expire();
        usage.look();
      }
    };
    const counted = async () => {
      usage.save();
      const { body } = await call<UsageOverview>('GET', '/usage');
      return { sam: (body.people.find((p) => p.username === 'sam')?.callMs ?? 0) / 1000, guests: body.guests.callMs / 1000 };
    };
    const sam = member('sam');
    const a = await person(null, 'Sam', sam);
    const session = 's'.repeat(20);
    const join = (p: { ack: typeof a.ack }) => p.ack('call:join', { session, muted: false, talk: true });
    const video = `v=0\r\nm=video 9 X 96\r\n`;
    const send = async (p: { ack: typeof a.ack }) => {
      expect((await p.ack('call:publish', { session, sdp: 'v=0\r\nm=audio 9 X 111\r\n', mid: '0', muted: false })).ok).toBe(true);
      expect((await p.ack('call:cam-publish', { session, sdp: video, mid: '0', offs: 0 })).ok).toBe(true);
    };
    expect((await join(a)).ok).toBe(true);
    await send(a);
    pass(60);
    // As after `call:renew`: new connections for the same microphone and camera.
    await send(a);
    pass(60);
    expect(await counted()).toEqual({ sam: 120, guests: 0 });
    // A drop: nobody knows whether they're there. Then the same page is back.
    a.s.disconnect();
    await until(() => !rooms.get(a.code)!.players.get(a.id)!.connected);
    pass(10);
    const back = await person(a.code, 'Sam', sam, a.token);
    expect((await join(back)).resumed).toBe(true);
    pass(60);
    expect(await counted()).toEqual({ sam: 180, guests: 0 });
    // Their session runs out in the middle of the call: from then on they're a guest who listens.
    const live = [...io.sockets.sockets.values()].find((s) => s.data.playerId === a.id)!;
    live.data.session.expiresAt = clock + 30_000;
    pass(60);
    expect(calls.view(rooms.get(a.code)!).members).toMatchObject([{ listening: true, mic: null, cam: null }]);
    expect(await counted()).toEqual({ sam: 205, guests: 35 });
  });
  it('and none for a guest where only accounts may be in the call', async () => {
    let steady = 0;
    usage = new UsageTracker(accounts.db, rooms, calls, 365, () => clock, () => steady);
    const a = await person(null, 'Sam', member('sam'));
    rooms.get(a.code)!.callGuests = false;
    await inCall(a, true);
    [...io.sockets.sockets.values()][0].data.session.expiresAt = clock + 1;
    for (let i = 0; i < 3; i++) {
      clock += 5000;
      steady += 5000;
      accounts.expire();
      usage.look();
    }
    usage.save();
    const { body } = await call<UsageOverview>('GET', '/usage');
    expect(body.totals).toMatchObject({ roomMs: 15_000, callMs: 0 });
  });
  it('refuses unknown people and ranges', async () => {
    expect((await call('GET', '/usage/nobody')).status).toBe(404);
    for (const q of ['/usage?range=8d', '/usage/owner?range=8d', '/usage?zone=a&zone=b']) expect((await call('GET', q)).status).toBe(400);
  });
});

describe('server', () => {
  it('gives numbers, and no keys, ids or paths', async () => {
    writeFileSync(path.join(dir, 'accounts.db'), 'x'.repeat(1000));
    writeFileSync(path.join(dir, 'accounts.db-wal'), 'x'.repeat(500));
    mkdirSync(path.join(dir, 'images'));
    writeFileSync(path.join(dir, 'images', 'a.jpg'), 'x'.repeat(200));
    const host = await person(null, 'Host');
    await inCall(host, false);
    rooms.create();
    const { text, body } = await call<ServerInfo>('GET', '/server');
    expect(body).toMatchObject({
      version: readVersion(),
      node: process.version,
      connections: 1,
      rooms: { open: 2, live: 1, saved: 0 },
      calls: { count: 1, people: 1 },
      disk: { data: 1700, database: 1500, free: expect.any(Number) },
      cloudflare: { calls: true, turn: true },
    });
    expect(body.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(body.memory.used).toBeGreaterThan(1e6);
    for (const secret of [...Object.values(KEYS), dir, os.tmpdir(), host.code, 'test-secret']) expect(text).not.toContain(secret);
  });

  it('tests the connection: a plain result, never the error itself', async () => {
    const results: [CloudflareResult, () => Promise<string>][] = [
      ['ok', async () => 'session-from-cloudflare'],
      ['refused', async () => Promise.reject(new SfuError('unauthorized', 401))],
      ['refused', async () => Promise.reject(new SfuError('forbidden', 403))],
      ['refused', async () => Promise.reject(new SfuError('not_found', 404))],
      ['timeout', async () => Promise.reject(new SfuError('timeout'))],
      ['unreachable', async () => Promise.reject(new SfuError('unreachable'))],
      ['failed', async () => Promise.reject(new SfuError('internal_error', 500))],
      ['failed', async () => Promise.reject(new Error('app-secret-1 leaked'))],
    ];
    for (const [result, answer] of results) {
      newSession = answer;
      const r = await call('POST', '/server/test');
      expect(r.body).toEqual({ result, ms: expect.any(Number) });
    }
  });

  it('asks Cloudflare once at a time, and not too often', async () => {
    let answer = (_: string) => {};
    const asked = vi.fn(() => new Promise<string>((r) => (answer = r)));
    newSession = asked;
    const both = [call('POST', '/server/test'), call('POST', '/server/test')];
    await until(() => asked.mock.calls.length);
    await new Promise((r) => setTimeout(r, 50));
    answer('x');
    expect((await Promise.all(both)).map((r) => r.body.result)).toEqual(['ok', 'ok']);
    expect(asked).toHaveBeenCalledOnce();
    newSession = async () => 'x';
    for (let i = 0; i < 8; i++) expect((await call('POST', '/server/test')).status).toBe(200);
    const last = await call('POST', '/server/test');
    expect(last.status).toBe(429);
    expect(last.body).toEqual({ error: 'rate_limited', retryAfter: 600 });
    expect(last.headers.get('retry-after')).toBe('600');
  });

  it('the parts', async () => {
    const off = new Cloudflare(KEYS, false);
    expect(off.configured).toEqual({ calls: false, turn: false });
    expect(off.test()).toBeNull();
    const fetching = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ sessionId: 's' })));
    const on = new Cloudflare({ ...KEYS, CF_TURN_API_TOKEN: ' ' }, true);
    expect(on.configured).toEqual({ calls: true, turn: false });
    expect(await on.test()).toMatchObject({ result: 'ok' });
    expect(fetching).toHaveBeenCalledOnce();
    expect(String(fetching.mock.calls[0][0])).toMatch(/\/apps\/app-id-1\/sessions\/new$/);
    fetching.mockRestore();

    expect([memoryLimit(0, 100), memoryLimit(1e19, 100), memoryLimit(50, 100)]).toEqual([null, null, 50]);
    writeFileSync(path.join(dir, 'a.json'), '{"version": 3}');
    expect([readVersion(path.join(dir, 'a.json')), readVersion(path.join(dir, 'none.json'))]).toEqual([null, null]);

    expect(await new Disk(path.join(dir, 'none')).sizes()).toEqual({ data: null, database: null, free: null });
    let t = 0;
    const disk = new Disk(dir, () => t);
    const before = (await disk.sizes()).data!;
    writeFileSync(path.join(dir, 'b'), 'x'.repeat(10));
    expect((await disk.sizes()).data).toBe(before);
    t = 60_000;
    expect((await disk.sizes()).data).toBe(before + 10);
  });

  it('without calls there is nothing to test', async () => {
    const app = express();
    app.use('/api', accountRoutes(accounts, adminSections({ accounts, rooms, calls: null, usage, disk: new Disk(dir), cloudflare: new Cloudflare({}, false), connections: () => 0 })));
    const other = createServer(app);
    await new Promise<void>((r) => other.listen(0, '127.0.0.1', r));
    const mine = url;
    url = `http://127.0.0.1:${(other.address() as AddressInfo).port}`;
    rooms.create();
    expect((await call('GET', '/server')).body.calls).toEqual({ count: 0, people: 0 });
    expect((await call('GET', '/rooms')).body[0].people).toEqual([]);
    expect((await call('POST', '/server/test')).body).toEqual({ error: 'calls_off' });
    url = mine;
    await new Promise((r) => other.close(r));
  });
});
