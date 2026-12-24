// server/src/socket.ts end to end: a real in-process http + Socket.IO server on an ephemeral port,
// driven by socket.io-client.
import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Server } from 'socket.io';
import { io as connect, type Socket as ClientSocket } from 'socket.io-client';

vi.hoisted(() => {
  const os = require('node:os') as typeof import('node:os');
  const fs = require('node:fs') as typeof import('node:fs');
  const path = require('node:path') as typeof import('node:path');
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'buddies-socket-'));
});

import { registerSockets } from './socket.ts';
import { Room, RoomManager, playerIdFromToken } from './rooms.ts';
import type { ChatMessage, RoomView } from '../../shared/protocol.ts';
import { LIMITS } from '../../shared/protocol.ts';

let http: HttpServer;
let io: Server;
let rooms: RoomManager;
let url: string;
const clients: ClientSocket[] = [];

beforeAll(async () => {
  http = createServer();
  io = new Server(http);
  rooms = new RoomManager(io as any);
  registerSockets(io as any, rooms);
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
});

afterAll(async () => {
  io.close();
  await new Promise((r) => http.close(r));
});

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  for (const c of clients.splice(0)) c.disconnect();
  for (const r of rooms.rooms.values()) r.dispose();
  rooms.rooms.clear();
  vi.restoreAllMocks();
});

interface Client {
  s: ClientSocket;
  token: string;
  id: string;
  states: RoomView[];
  chat: ChatMessage[];
  events: unknown[];
  pointers: unknown[];
  kicked: number;
  /** Latest room:state. */
  readonly view: RoomView;
  ack<T = any>(ev: string, ...args: unknown[]): Promise<T>;
}

let tokenSeq = 0;
async function client(): Promise<Client> {
  const s = connect(url, { transports: ['websocket'], forceNew: true, reconnection: false });
  clients.push(s);
  const token = `test-token-${++tokenSeq}-${'x'.repeat(16)}`;
  const c: Client = {
    s,
    token,
    id: playerIdFromToken(token),
    states: [],
    chat: [],
    events: [],
    pointers: [],
    kicked: 0,
    get view() {
      return this.states.at(-1)!;
    },
    ack: (ev, ...args) => s.timeout(2000).emitWithAck(ev, ...args),
  };
  s.on('room:state', (v: RoomView) => c.states.push(v));
  s.on('chat:history', (m: ChatMessage[]) => c.chat.push(...m));
  s.on('chat:message', (m: ChatMessage) => c.chat.push(m));
  s.on('game:event', (d: unknown) => c.events.push(d));
  s.on('pointer:move', (d: unknown) => c.pointers.push(d));
  s.on('room:kicked', () => c.kicked++);
  await new Promise<void>((r) => s.on('connect', () => r()));
  return c;
}

const until = (cond: () => unknown) => vi.waitFor(() => expect(cond()).toBeTruthy(), { timeout: 2000, interval: 5 });

async function hostAndGuest() {
  const a = await client();
  const b = await client();
  const created = await a.ack('room:create', { name: 'Alice', token: a.token });
  expect(await b.ack('room:join', { code: created.code, name: 'Bob', token: b.token })).toEqual({ ok: true });
  await until(() => a.view?.players.length === 2 && b.view?.players.length === 2);
  return { a, b, code: created.code as string, room: rooms.get(created.code)! };
}

describe('room:create / room:join', () => {
  it('creates a room and enters it as host', async () => {
    const a = await client();
    const r = await a.ack('room:create', { name: '  Alice  ', token: a.token });
    expect(r).toMatchObject({ ok: true });
    expect(r.code).toMatch(/^[A-Z0-9]{4}$/);
    await until(() => a.view);
    expect(a.view).toMatchObject({ code: r.code, hostId: a.id, you: a.id, status: 'lobby' });
    expect(a.view.players[0].name).toBe('Alice');
    expect(a.chat.map((m) => m.text)).toContain('Alice joined');
  });

  it('rejects bad tokens', async () => {
    const a = await client();
    expect(await a.ack('room:create', { name: 'A', token: 'short' })).toEqual({ ok: false, error: 'Bad token' });
    expect(await a.ack('room:create', null)).toEqual({ ok: false, error: 'Bad token' });
  });

  // Regression: a refused create used to leave a member-less room (with no expiry timer) in memory forever.
  it('a refused create does not leave an empty room behind', async () => {
    const a = await client();
    await a.ack('room:create', { name: 'A', token: 'short' });
    expect(rooms.rooms.size).toBe(0);
  });

  it('join: unknown code, case-insensitive code, chat history on entry', async () => {
    const { a, code } = await hostAndGuest();
    const c = await client();
    expect(await c.ack('room:join', { code: 'ZZZZ', name: 'C', token: c.token })).toEqual({ ok: false, error: 'Room not found', reason: 'not-found' });
    expect(await c.ack('room:join', null)).toEqual({ ok: false, error: 'Room not found', reason: 'not-found' });
    expect(await c.ack('room:join', { code: code.toLowerCase(), name: '', token: c.token })).toEqual({ ok: true });
    await until(() => c.view);
    expect(c.view.players.map((p) => p.name)).toEqual(['Alice', 'Bob', 'Player']);
    expect(c.chat.map((m) => m.text)).toEqual(expect.arrayContaining(['Alice joined', 'Bob joined', 'Player joined']));
    await until(() => a.view.players.length === 3);
  });

  it('the same token in two tabs is one player', async () => {
    const { a, code, room } = await hostAndGuest();
    const tab = await client();
    expect(await tab.ack('room:join', { code, name: 'Alice', token: a.token })).toEqual({ ok: true });
    expect(room.players.size).toBe(2);
    expect(room.players.get(a.id)!.sockets.size).toBe(2);
  });

  it('a full room refuses newcomers', async () => {
    const { code, room } = await hostAndGuest();
    for (let i = room.players.size; i < LIMITS.maxPlayersPerRoom; i++) room.addSocket(`fake${i}`, `F${i}`, `fs${i}`);
    const c = await client();
    expect(await c.ack('room:join', { code, name: 'C', token: c.token })).toEqual({ ok: false, error: 'Room is full', reason: 'full' });
  });

  it('joining another room leaves the current one', async () => {
    const { a, b, room } = await hostAndGuest();
    const other = await b.ack('room:create', { name: 'Bob', token: b.token });
    expect(other.ok).toBe(true);
    await until(() => a.view.players.find((p) => p.id === b.id)?.connected === false);
    expect(room.players.get(b.id)!.connected).toBe(false);
    expect(rooms.get(other.code)!.players.has(b.id)).toBe(true);
  });

  it('works without an ack callback', async () => {
    const a = await client();
    a.s.emit('room:create', { name: 'A', token: a.token });
    await until(() => a.view);
    a.s.emit('room:start');
    a.s.emit('room:rename', { name: 'Z' });
    a.s.emit('room:join', { code: 'NOPE' });
    await until(() => a.view.players[0].name === 'Z');
  });
});

describe('member-only and host-only handlers', () => {
  it('not in a room', async () => {
    const a = await client();
    for (const ev of ['room:start', 'room:lobby', 'room:rematch', 'room:resign']) {
      expect(await a.ack(ev)).toEqual({ ok: false, error: 'Not in a room' });
    }
    expect(await a.ack('room:select', { gameId: 'tictactoe' })).toEqual({ ok: false, error: 'Not in a room' });
    expect(await a.ack('game:action', {})).toEqual({ ok: false, error: 'Not in a room' });
    expect(await a.ack('room:rename', { name: 'x' })).toEqual({ ok: false, error: 'Not in a room' });
    expect(await a.ack('room:kick', { playerId: 'x' })).toEqual({ ok: false, error: 'Not in a room' });
  });

  it('members can’t run games, moderate or change the room', async () => {
    const { a, b, room } = await hostAndGuest();
    const err = { ok: false, error: 'Only the host or a co-host can do that' };
    expect(await b.ack('room:select', { gameId: 'tictactoe', options: {} })).toEqual(err);
    expect(await b.ack('room:start')).toEqual(err);
    expect(await b.ack('room:lobby')).toEqual(err);
    expect(await b.ack('room:kick', { playerId: 'x' })).toEqual(err);
    expect(await b.ack('room:kick', { playerId: a.id, block: true })).toEqual(err);
    expect(await b.ack('room:unblock', { playerId: 'x' })).toEqual(err);
    expect(await b.ack('room:mute', { playerId: a.id, on: true })).toEqual(err);
    expect(await b.ack('room:settings', { locked: true, chatMode: 'hosts' })).toEqual(err);
    expect(await b.ack('room:close')).toEqual(err);
    const hostOnly = { ok: false, error: 'Only the host can do that' };
    expect(await b.ack('room:cohost', { playerId: b.id, on: true })).toEqual(hostOnly);
    expect(await b.ack('room:transfer', { playerId: b.id })).toEqual(hostOnly);
    expect(room).toMatchObject({ hostId: a.id, coHostIds: [], locked: false, chatMode: 'everyone' });
    expect(room.players.size).toBe(2);
    expect(rooms.get(room.code)).toBe(room);
  });

  it('handler exceptions become "Server error"', async () => {
    const { a } = await hostAndGuest();
    vi.spyOn(Room.prototype, 'start').mockRejectedValueOnce(new Error('kaboom'));
    expect(await a.ack('room:start')).toEqual({ ok: false, error: 'Server error' });
  });
});

describe('a full game over sockets (tic-tac-toe)', () => {
  it('select, start, play, events/views, result, rematch, lobby', async () => {
    const { a, b, room } = await hostAndGuest();
    expect(await a.ack('room:select', { gameId: 'nope' })).toEqual({ ok: false, error: 'Unknown game' });
    expect(await a.ack('room:select', { gameId: 'tictactoe', options: {} })).toEqual({ ok: true });
    expect(await a.ack('room:rematch')).toEqual({ ok: false, error: 'Nothing to rematch' });
    expect(await a.ack('room:start')).toEqual({ ok: true });
    await until(() => b.view.status === 'playing');
    const [x, o] = room.game!.seats;
    const by = (id: string) => (id === a.id ? a : b);
    expect(await by(o).ack('game:action', { type: 'place', cell: 0 })).toEqual({ ok: false, error: 'Not your turn' });
    for (const [p, cell] of [[x, 0], [o, 3], [x, 1], [o, 4], [x, 2]] as const) {
      expect(await by(p).ack('game:action', { type: 'place', cell })).toEqual({ ok: true });
    }
    await until(() => a.view.status === 'ended' && b.view.status === 'ended');
    expect(b.view.game!.result!.winners).toEqual([x]);
    expect(b.view.scores.tictactoe).toEqual({ [x]: 1 });
    // A guest who played may start the rematch; seats rotate.
    expect(await b.ack('room:rematch')).toEqual({ ok: true });
    await until(() => a.view.status === 'playing');
    expect(room.game!.seats).toEqual([o, x]);
    expect(await a.ack('room:lobby')).toEqual({ ok: true });
    await until(() => b.view.status === 'lobby');
    expect(b.view.game).toBeNull();
  });

  it('spectators cannot start a rematch; players can resign', async () => {
    const { a, b, code, room } = await hostAndGuest();
    await a.ack('room:select', { gameId: 'tictactoe', options: {} });
    await a.ack('room:start');
    const c = await client();
    await c.ack('room:join', { code, name: 'Carol', token: c.token });
    await until(() => c.view?.status === 'playing');
    expect(c.view.game!.seats).not.toContain(c.id);
    expect(await c.ack('room:resign')).toEqual({ ok: false, error: 'Only players can resign' });
    expect(await b.ack('room:resign')).toEqual({ ok: true });
    await until(() => c.view.status === 'ended');
    expect(c.view.game!.result).toEqual({ winners: [a.id], summary: 'Bob resigned' });
    expect(await c.ack('room:rematch')).toEqual({ ok: false, error: 'Only players can start a rematch' });
    expect(room.status).toBe('ended');
  });

  it('relays pointers from seated players to the others only', async () => {
    const { a, b } = await hostAndGuest();
    await a.ack('room:select', { gameId: 'tictactoe', options: {} });
    await a.ack('room:start');
    a.s.emit('pointer:move', { s: 'board', pos: [0.5, 0.25] });
    await until(() => b.pointers.length === 1);
    expect(b.pointers[0]).toEqual({ s: 'board', pos: [0.5, 0.25], p: a.id });
    expect(a.pointers).toEqual([]);
  });

  it('pointer and chat from a socket outside any room are ignored', async () => {
    const c = await client();
    c.s.emit('pointer:move', { s: 'board', pos: [0, 0] });
    c.s.emit('chat:send', 'hello');
    c.s.emit('room:leave');
    expect(await c.ack('room:start')).toEqual({ ok: false, error: 'Not in a room' });
  });
});

describe('host controls', () => {
  it('a co-host runs games and settings but can’t touch the host or hand out roles', async () => {
    const { a, b, room, code } = await hostAndGuest();
    const c = await client();
    await c.ack('room:join', { code, name: 'Cara', token: c.token });
    expect(await a.ack('room:cohost', { playerId: b.id, on: true })).toEqual({ ok: true });
    await until(() => b.view.coHostIds.includes(b.id) && b.view.manage);
    expect(await b.ack('room:select', { gameId: 'tictactoe', options: {} })).toEqual({ ok: true });
    expect(await b.ack('room:start')).toEqual({ ok: true });
    expect(await b.ack('room:lobby')).toEqual({ ok: true });
    expect(await b.ack('room:kick', { playerId: a.id })).toMatchObject({ ok: false });
    expect(await b.ack('room:mute', { playerId: a.id, on: true })).toMatchObject({ ok: false });
    expect(await b.ack('room:cohost', { playerId: c.id, on: true })).toEqual({ ok: false, error: 'Only the host can do that' });
    expect(await b.ack('room:transfer', { playerId: b.id })).toEqual({ ok: false, error: 'Only the host can do that' });
    expect(await b.ack('room:mute', { playerId: c.id, on: true })).toEqual({ ok: true });
    await until(() => c.view.chatMuted);
    c.s.emit('chat:send', 'psst');
    expect(await b.ack('room:kick', { playerId: c.id })).toEqual({ ok: true });
    expect(room.chat.some((m) => m.text === 'psst')).toBe(false);
  });

  it('a co-host may start a rematch without having played', async () => {
    const { a, b, code } = await hostAndGuest();
    await a.ack('room:select', { gameId: 'tictactoe', options: {} });
    await a.ack('room:start');
    const c = await client();
    await c.ack('room:join', { code, name: 'Cara', token: c.token });
    await b.ack('room:resign');
    await a.ack('room:cohost', { playerId: c.id, on: true });
    expect(await c.ack('room:rematch')).toEqual({ ok: true });
  });

  it('transfer over the socket', async () => {
    const { a, b } = await hostAndGuest();
    expect(await a.ack('room:transfer', { playerId: b.id })).toEqual({ ok: true });
    await until(() => a.view.hostId === b.id);
    expect(a.view.coHostIds).toEqual([a.id]);
  });

  it('block: told so, refused on every way back in, until unblocked', async () => {
    const { a, b, code } = await hostAndGuest();
    expect(await a.ack('room:kick', { playerId: b.id, block: true })).toEqual({ ok: true });
    await until(() => b.kicked === 1);
    const refused = { ok: false, error: 'You’ve been blocked from this room', reason: 'blocked' };
    expect(await b.ack('room:join', { code, name: 'Bob', token: b.token })).toEqual(refused);
    const tab = await client();
    expect(await tab.ack('room:join', { code, name: 'Bobby', token: b.token })).toEqual(refused);
    expect(await a.ack('room:unblock', { playerId: b.id })).toEqual({ ok: true });
    expect(await b.ack('room:join', { code, name: 'Bob', token: b.token })).toEqual({ ok: true });
  });

  it('being refused by a locked room keeps you in the one you’re in', async () => {
    const { a, b, room } = await hostAndGuest();
    const c = await client();
    const other = await c.ack('room:create', { name: 'Cara', token: c.token });
    expect(await c.ack('room:settings', { locked: true })).toEqual({ ok: true });
    expect(await b.ack('room:join', { code: other.code, name: 'Bob', token: b.token })).toEqual({ ok: false, error: 'This room is locked', reason: 'locked' });
    expect(room.players.get(b.id)!.connected).toBe(true);
    b.s.emit('chat:send', 'still here');
    await until(() => a.chat.some((m) => m.text === 'still here'));
  });

  it('never sends anyone’s token, and the blocked list only to people who manage the room', async () => {
    const { a, b, code } = await hostAndGuest();
    const c = await client();
    await c.ack('room:join', { code, name: 'Cara', token: c.token });
    await a.ack('room:kick', { playerId: c.id, block: true });
    await until(() => a.view.manage?.blocked.length === 1);
    expect(a.view.manage!.blocked).toEqual([{ id: c.id, name: 'Cara' }]);
    await until(() => b.view.players.length === 2);
    expect(b.states.every((s) => !('manage' in s))).toBe(true);
    for (const sent of [a, b]) for (const t of [a, b, c]) expect(JSON.stringify([sent.states, sent.chat])).not.toContain(t.token);
  });

  it('close ends the room for everyone', async () => {
    const { a, b, code } = await hostAndGuest();
    let closed = 0;
    for (const c of [a, b]) c.s.on('room:closed', () => closed++);
    expect(await a.ack('room:close')).toEqual({ ok: true });
    await until(() => closed === 2);
    expect(rooms.get(code)).toBeUndefined();
    expect(await b.ack('room:start')).toEqual({ ok: false, error: 'Not in a room' });
    expect(await b.ack('room:join', { code, name: 'Bob', token: b.token })).toMatchObject({ ok: false, reason: 'not-found' });
  });

  it('junk payloads are refused, and a missing ack is fine', async () => {
    const { a, room } = await hostAndGuest();
    for (const ev of ['room:kick', 'room:unblock', 'room:mute', 'room:cohost', 'room:transfer']) {
      expect(await a.ack(ev, null)).toMatchObject({ ok: false });
    }
    expect(await a.ack('room:settings', null)).toEqual({ ok: true });
    a.s.emit('room:settings', { locked: true });
    await until(() => room.locked);
  });
});

// An exception escaping a handler ends the process. (Here vitest would report it as an unhandled error and fail the run.)
describe('hostile payloads', () => {
  const EVENTS = [
    'room:create', 'room:join', 'room:select', 'room:start', 'room:rematch', 'room:lobby', 'room:resign', 'room:kick', 'room:unblock',
    'room:mute', 'room:cohost', 'room:transfer', 'room:settings', 'room:rename', 'game:action', 'chat:send', 'pointer:move', 'room:leave', 'room:close',
    'error', 'no-such-event',
  ];
  const evil = { toString: 1, valueOf: 1 };
  const PAYLOADS = [
    undefined, null, 0, '', 'x', true, [], [evil], evil,
    { code: evil, name: evil, token: evil }, { code: ['ABCD'] }, { playerId: evil, on: evil, block: evil }, { playerId: '__proto__' },
    { gameId: evil, options: evil }, { gameId: '__proto__', options: null }, { gameId: 'constructor' }, { locked: evil, chatMode: evil },
    { s: evil, c: evil, k: evil, pos: evil }, { type: evil }, { t: evil },
  ];

  it.each(['outside a room', 'as host mid-game', 'as a member'])('nothing gets out of a handler: %s', async (where) => {
    const { a, b, code } = await hostAndGuest();
    await a.ack('room:select', { gameId: 'tictactoe', options: {} });
    await a.ack('room:start');
    const c = where === 'outside a room' ? await client() : where === 'as a member' ? b : a;
    for (const ev of EVENTS) {
      for (const p of PAYLOADS) {
        c.s.emit(ev, p);
        c.s.emit(ev, p, 'not a function');
        c.s.emit(ev, p, evil);
      }
      c.s.emit(ev);
      if (c !== a && ev !== 'room:close') continue;
      // Back in for the next round of events.
      if (c === a) c.s.emit('room:join', { code, name: 'Alice', token: a.token });
    }
    const fresh = await client();
    expect(await fresh.ack('room:create', { name: 'Zoe', token: fresh.token })).toMatchObject({ ok: true });
    expect(await c.ack('room:join', { code: evil })).toEqual({ ok: false, error: 'Room not found', reason: 'not-found' });
  });

  it('bad names and messages are cleaned, not fatal', async () => {
    const { a, code } = await hostAndGuest();
    expect(await a.ack('room:rename', { name: evil })).toEqual({ ok: true, name: 'Player' });
    const c = await client();
    expect(await c.ack('room:join', { code, name: evil, token: c.token })).toEqual({ ok: true });
    expect(await c.ack('room:select', { gameId: evil })).toMatchObject({ ok: false });
  });

  it('a handler that throws answers "Server error", also when disconnecting', async () => {
    const { a, b, room } = await hostAndGuest();
    vi.spyOn(room, 'rename').mockImplementationOnce(() => {
      throw new Error('boom');
    });
    expect(await a.ack('room:rename', { name: 'x' })).toEqual({ ok: false, error: 'Server error' });
    vi.spyOn(room, 'removeSocket').mockImplementationOnce(() => {
      throw new Error('boom');
    });
    b.s.disconnect();
    await until(() => vi.mocked(console.error).mock.calls.some((c) => c[0] === '[socket] disconnect error'));
  });
});

describe('chat, rename, kick, leave, disconnect', () => {
  it('chat reaches everyone in the room', async () => {
    const { a, b } = await hostAndGuest();
    a.s.emit('chat:send', '  hi there  ');
    await until(() => b.chat.some((m) => m.text === 'hi there' && m.from === a.id && m.name === 'Alice'));
  });

  it('rename acks with the cleaned name and is rate limited', async () => {
    const { a, b } = await hostAndGuest();
    expect(await b.ack('room:rename', { name: '  Bobby   B ' })).toEqual({ ok: true, name: 'Bobby B' });
    expect(await b.ack('room:rename', { name: 'Robert' })).toEqual({ ok: false, error: 'Slow down a little' });
    await until(() => a.view.players.some((p) => p.name === 'Bobby B'));
    expect(a.chat.map((m) => m.text)).toContain('Bob is now Bobby B');
  });

  it('kick: the target is told and removed; can not kick yourself or strangers', async () => {
    const { a, b, room } = await hostAndGuest();
    expect(await a.ack('room:kick', { playerId: a.id })).toEqual({ ok: false, error: 'Cannot kick that player' });
    expect(await a.ack('room:kick', { playerId: 'nobody' })).toEqual({ ok: false, error: 'Cannot kick that player' });
    expect(await a.ack('room:kick', { playerId: b.id })).toEqual({ ok: true });
    await until(() => b.kicked === 1);
    expect(room.players.has(b.id)).toBe(false);
    expect(a.chat.map((m) => m.text)).toContain('Bob was removed');
    // The kicked socket no longer acts in the room.
    expect(await b.ack('room:resign')).toEqual({ ok: false, error: 'Not in a room' });
  });

  it('leave removes the player and passes the host on', async () => {
    const { a, b, room } = await hostAndGuest();
    a.s.emit('room:leave');
    await until(() => b.view.players.length === 1);
    expect(b.view.hostId).toBe(b.id);
    expect(b.chat.map((m) => m.text)).toContain('Alice left');
    expect(room.players.has(a.id)).toBe(false);
    expect(await a.ack('room:start')).toEqual({ ok: false, error: 'Not in a room' });
  });

  it('a disconnect keeps the seat but marks the player offline', async () => {
    const { a, b, room } = await hostAndGuest();
    b.s.disconnect();
    await until(() => a.view.players.find((p) => p.id === b.id)?.connected === false);
    expect(room.players.has(b.id)).toBe(true);
  });

  it('the last member leaving deletes the room', async () => {
    const a = await client();
    const r = await a.ack('room:create', { name: 'A', token: a.token });
    a.s.emit('room:leave');
    await until(() => !rooms.get(r.code));
  });
});
