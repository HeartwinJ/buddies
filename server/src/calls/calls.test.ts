// Voice calls over real sockets, against the fake SFU: who may do what, and that audio really stops.
import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Server } from 'socket.io';
import { io as connect, type Socket as ClientSocket } from 'socket.io-client';
import { FakeSfu } from '../../../e2e/sfu/fake.ts';
import type { CallHello, CallView } from '../../../shared/calls.ts';
import { RoomManager, playerIdFromToken } from '../rooms.ts';
import { registerSockets } from '../socket.ts';
import { Calls } from './calls.ts';
import { IceServers } from './ice.ts';
import { Sfu } from './sfu.ts';

const SDP = 'v=0\r\nm=audio 9 X 111\r\n';
const NOT_ALLOWED = 'Only the host or a co-host can do that';

let http: HttpServer;
let io: Server;
let rooms: RoomManager;
let calls: Calls;
let sfu: FakeSfu;
let url: string;
let timeoutMs = 8000;
/** The accounts module's part in this: which sockets are signed in. */
const accounts = {
  signedIn: new Set<string>(),
  onSocketAccount: (_s: unknown, _u: unknown) => {},
  accountOf: (s: { id: string }) => (accounts.signedIn.has(s.id) ? { id: `user-${s.id}` } : null),
  connect: () => {},
  disconnected: () => {},
  awaySockets: () => [] as { id: string }[],
  /** An account is disabled, wherever it's signed in. */
  disable(c: Client) {
    const socket = [...io.sockets.sockets.values(), ...accounts.awaySockets()].find((s) => s.id === c.socketId);
    accounts.signedIn.delete(c.socketId);
    if (socket) accounts.onSocketAccount(socket, null);
  },
  /** Sign a live socket in or out. */
  set(c: Client, on: boolean) {
    const socket = io.sockets.sockets.get(c.s.id!)!;
    if (on) accounts.signedIn.add(socket.id);
    else accounts.signedIn.delete(socket.id);
    accounts.onSocketAccount(socket, accounts.accountOf(socket));
  },
};
const clients: ClientSocket[] = [];

beforeEach(async () => {
  http = createServer();
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  for (const m of ['log', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation(() => {});
  io = new Server(http);
  rooms = new RoomManager(io as any);
  sfu = new FakeSfu();
  sfu.connectWaitMs = 20;
  sfu.emptyWaitMs = 300;
  timeoutMs = 8000;
  const lazy = { newSession: 0, publish: 0, pull: 0, answer: 0, close: 0, openTracks: 0 };
  // Built per request, so a test can change the time limit.
  const api = Object.fromEntries(Object.keys(lazy).map((k) => [k, (...a: unknown[]) => (new Sfu({ appId: sfu.app.id, appSecret: sfu.app.secret }, sfu.fetch, timeoutMs) as any)[k](...a)]));
  calls = new Calls({ io: io as any, sfu: api as any, ice: new IceServers(null), hasAccount: (s) => !!accounts.accountOf(s as any) });
  registerSockets(io as any, rooms, accounts as any, calls);
});
afterEach(async () => {
  vi.useRealTimers();
  for (const c of clients.splice(0)) c.disconnect();
  for (const r of rooms.rooms.values()) r.dispose();
  sfu.trouble = () => null;
  // What never got to connect may do so now, or closing it would wait for that.
  for (const s of sfu.sessions.values()) s.answered = true;
  await calls.close();
  await io.close();
  accounts.signedIn.clear();
  vi.restoreAllMocks();
});

interface Client {
  s: ClientSocket;
  id: string;
  socketId: string;
  token: string;
  session: string;
  hello: CallHello | null;
  view: CallView | null;
  got: [string, any][];
  ack(event: string, ...args: unknown[]): Promise<any>;
}
let seq = 0;
async function open(token = `token-${++seq}-${'x'.repeat(16)}`): Promise<Client> {
  const s = connect(url, { transports: ['websocket'], forceNew: true, reconnection: false });
  clients.push(s);
  const c: Client = { s, socketId: '', token, id: playerIdFromToken(token), session: `session${++seq}${'0'.repeat(12)}`, hello: null, view: null, got: [], ack: (ev, ...a) => s.timeout(3000).emitWithAck(ev, ...a) };
  s.on('call:hello', (h: CallHello) => ((c.hello = h), (c.view = h.view)));
  s.on('call:state', (v: CallView) => (c.view = v));
  s.on('call:speaking', (p: any) => c.got.push(['speaking', p]));
  s.onAny((ev, p) => /^call:(can-talk|muted|ended|lost)$|^room:kicked$/.test(ev) && c.got.push([ev, p]));
  await new Promise<void>((r) => s.on('connect', () => r()));
  c.socketId = s.id!;
  return c;
}
/** Someone in the room: with an account unless `guest`. */
async function person(code: string | null, { guest = false, token = undefined as string | undefined } = {}): Promise<Client & { code: string }> {
  const c = await open(token);
  if (!guest) accounts.signedIn.add(c.s.id!);
  const r = code ? await c.ack('room:join', { code, name: `P${seq}`, token: c.token }) : await c.ack('room:create', { name: 'Host', token: c.token });
  expect(r.ok).toBe(true);
  return Object.assign(c, { code: code ?? r.code });
}
const until = (cond: () => unknown) => vi.waitFor(() => expect(cond()).toBeTruthy(), { timeout: 3000, interval: 5 });
const join = (c: Client, p: object = {}) => c.ack('call:join', { session: c.session, muted: false, talk: true, ...p });
const publish = (c: Client, p: object = {}) => c.ack('call:publish', { session: c.session, sdp: SDP, mid: '0', muted: false, ...p });
/** Join and get a working microphone. */
async function talk(c: Client) {
  expect(await join(c)).toMatchObject({ ok: true });
  const r = await publish(c);
  expect(r).toMatchObject({ ok: true });
  expect(await c.ack('call:live', { session: c.session, mic: r.mic })).toEqual({ ok: true });
  await until(() => me(c)?.mic === r.mic);
  return r.mic as number;
}
/** Publish anew, and wait until the others can have it. */
async function republish(c: Client) {
  const r = await publish(c);
  await c.ack('call:live', { session: c.session, mic: r.mic });
  await until(() => me(c)?.mic === r.mic);
  return r.mic as number;
}
const memberOf = (code: string, c: Client) => (calls as any).calls.get(code)?.members.get(c.id);
const isAway = (code: string, c: Client) => memberOf(code, c).away;
/** Any more of a microphone's sound counts as gone at once. */
const silence = (...tracks: { trackName: string }[]) => {
  const names = new Set(tracks.map((t) => t.trackName));
  const real = (sfu as any).look.bind(sfu);
  (sfu as any).look = async (id: string, t: any) => {
    if (!names.has(t.trackName)) return real(id, t);
    if (t.heardAt !== null) t.heardAt = 0;
  };
};
const pull = (c: Client, fresh = false) => c.ack('call:pull', { session: c.session, fresh });
const answer = (c: Client, sdp = SDP) => c.ack('call:answer', { session: c.session, sdp });
/** Receive everyone there is to hear. */
async function listen(c: Client, fresh = true) {
  const r = await pull(c, fresh);
  expect(r).toMatchObject({ ok: true });
  if (r.sdp) expect(await answer(c)).toEqual({ ok: true });
  return r.tracks as { id: string; mic: number; mid: string }[];
}
const me = (c: Client) => c.view?.members.find((m) => m.id === c.id);
const ended = (c: Client) => c.got.filter(([ev]) => ev === 'call:ended').map(([, p]) => p.reason);
/** Host, member and guest: the first two talking, everyone hearing everyone. */
async function trio() {
  const host = await person(null);
  const bob = await person(host.code);
  const guest = await person(host.code, { guest: true });
  await talk(host);
  await talk(bob);
  await join(guest);
  for (const c of [host, bob, guest]) await listen(c);
  return { host, bob, guest, code: host.code, room: rooms.get(host.code)! };
}

describe('being in a call', () => {
  it('people talk and hear each other; a guest only hears', async () => {
    const { host, bob, guest } = await trio();
    expect(host.hello).toMatchObject({ code: host.code, canTalk: true, view: { on: true, guests: true, members: [] } });
    expect(guest.hello).toMatchObject({ canTalk: false });
    expect(sfu.publishing()).toHaveLength(2);
    expect(sfu.sending()).toHaveLength(4);
    expect(guest.view!.members).toEqual([
      { id: host.id, listening: false, muted: false, speaking: false, mic: expect.any(Number) },
      { id: bob.id, listening: false, muted: false, speaking: false, mic: expect.any(Number) },
      { id: guest.id, listening: true, muted: false, speaking: false, mic: null },
    ]);
    // Everyone has what there is, so there's nothing to negotiate.
    expect(await pull(guest)).toEqual({ ok: true, tracks: [], retry: false });
    expect(sfu.overlaps).toBe(0);
    // Track names say nothing about anyone.
    for (const t of sfu.publishing()) expect(t.trackName).toMatch(/^[0-9a-f]{24}$/);
  });

  it('nobody hears a microphone before it’s connected, and one that never connects is closed', async () => {
    const a = await person(null);
    const b = await person(a.code);
    await join(a);
    await join(b);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const r = await publish(a);
    expect(await pull(b, true)).toEqual({ ok: true, tracks: [], retry: false });
    expect(me(a)).toMatchObject({ muted: true, mic: null });
    vi.advanceTimersByTime(21_000);
    vi.useRealTimers();
    await until(() => sfu.publishing().length === 0);
    expect(await a.ack('call:live', { session: a.session, mic: r.mic })).toMatchObject({ ok: false, reason: 'replaced' });
  });

  it('leaving closes everything at Cloudflare, both ways', async () => {
    const { bob, guest, host } = await trio();
    bob.s.emit('call:leave', { session: bob.session });
    await until(() => host.view!.members.length === 2 && sfu.publishing().length === 1 && sfu.sending().length === 1);
    guest.s.emit('call:leave', { session: 'someone-else’s' });
    host.s.emit('call:leave', { session: host.session });
    await until(() => sfu.publishing().length === 0 && host.view!.members.length === 1);
    guest.s.emit('call:leave', { session: guest.session });
    await until(() => host.view!.members.length === 0);
  });

  it('mute and speaking reach the room; speaking needs an open microphone', async () => {
    const { host, bob, guest } = await trio();
    bob.s.emit('call:speaking', { session: bob.session, on: true });
    await until(() => guest.got.some(([ev, p]) => ev === 'speaking' && p.id === bob.id && p.on));
    expect(await bob.ack('call:mute', { session: bob.session, muted: true })).toEqual({ ok: true });
    await until(() => me(bob)!.muted && !me(bob)!.speaking);
    // Muting yourself keeps the track: it goes on as silence.
    expect(sfu.publishing()).toHaveLength(2);
    bob.s.emit('call:speaking', { session: bob.session, on: true });
    guest.s.emit('call:speaking', { session: guest.session, on: true });
    expect(await bob.ack('call:mute', { session: bob.session, muted: true })).toEqual({ ok: true });
    expect(await bob.ack('call:mute', { session: bob.session, muted: 'yes' })).toMatchObject({ reason: 'bad' });
    expect(await bob.ack('call:mute', { session: bob.session, muted: false })).toEqual({ ok: true });
    await until(() => !me(bob)!.muted);
    expect(host.view!.members.some((m) => m.speaking)).toBe(false);
  });

  it('someone without a microphone any more stays as a listener', async () => {
    const { host, bob } = await trio();
    bob.s.emit('call:unpublish', { session: bob.session });
    await until(() => sfu.publishing().length === 1 && host.view!.members[1].listening);
    bob.s.emit('call:unpublish', { session: bob.session });
    expect(await publish(bob)).toMatchObject({ ok: true });
  });

  it('holds 15 people', async () => {
    const host = await person(null);
    const all = [host, ...(await Promise.all(Array.from({ length: 14 }, () => person(host.code))))];
    for (const c of all) await talk(c);
    await until(() => host.view!.members.length === 15);
    expect(await listen(host)).toHaveLength(14);
    // Nobody else fits in the room. Were it possible, the call would still refuse them.
    const room = rooms.get(host.code)!;
    const extra = { data: { code: room.code, playerId: 'extra' }, connected: true };
    expect(await calls.join(room, extra as any, 'extra', { session: 'f'.repeat(20) })).toMatchObject({ reason: 'full' });
    expect(sfu.overlaps).toBe(0);
  });
});

describe('refusals', () => {
  it('a guest can’t publish, whatever their client sends', async () => {
    const { guest } = await trio();
    expect(await publish(guest)).toEqual({ ok: false, error: 'Sign in to talk', reason: 'account' });
    expect(await guest.ack('call:live', { session: guest.session, mic: 1 })).toMatchObject({ reason: 'replaced' });
    expect(sfu.count('publish')).toBe(2);
  });

  it('nothing without being in the call, in a room, or on a server with calls', async () => {
    const a = await person(null);
    for (const ev of ['call:publish', 'call:live', 'call:pull', 'call:answer', 'call:mute']) {
      expect(await a.ack(ev, { session: a.session, sdp: SDP, mid: '0', muted: true })).toMatchObject({ ok: false, reason: 'gone' });
    }
    const lost = await open();
    expect(await join(lost)).toEqual({ ok: false, error: 'Not in a room' });
    registerSockets(io as any, rooms, accounts as any, null);
    const b = await open();
    // (Both sets of handlers answer here; the one without calls is the later.)
    expect(b.hello).toBeNull();
    rooms.calls = calls;
  });

  it('video, oversized or senseless descriptions', async () => {
    const { host } = await trio();
    const bad = { ok: false, error: 'Bad request', reason: 'bad' };
    for (const sdp of [`${SDP}m=video 9 X 96\r\n`, '', 5, null, SDP + 'x'.repeat(200_001)]) {
      expect(await publish(host, { sdp })).toEqual(bad);
      expect(await answer(host, sdp as string)).toEqual(bad);
    }
    for (const mid of [undefined, '', 'a b', 'x'.repeat(33), {}]) expect(await publish(host, { mid })).toEqual(bad);
    for (const session of [undefined, 'short', 'x'.repeat(65), 'not/allowed/in/a/session', {}]) expect(await join(host, { session })).toEqual(bad);
    expect(sfu.publishing()).toHaveLength(2);
  });

  it('survives any payload on any event', async () => {
    const { host, bob } = await trio();
    const events = ['join', 'leave', 'publish', 'live', 'unpublish', 'pull', 'answer', 'mute', 'speaking', 'moderate', 'mute-all'].map((e) => `call:${e}`);
    const poison = { toString: 1, valueOf: null };
    for (const ev of events) for (const p of [undefined, null, 0, 'x', [], { session: poison, playerId: poison, action: poison }, { session: null }]) bob.s.emit(ev, p);
    await bob.ack('call:mute', {});
    expect((console.error as any).mock.calls).toEqual([]);
    expect(host.view!.members).toHaveLength(3);
  });

  it('too many requests, except to stop', async () => {
    const { bob, host } = await trio();
    const mute = (muted: boolean) => bob.ack('call:mute', { session: bob.session, muted });
    await Promise.all(Array.from({ length: 300 }, () => mute(false)));
    expect(await mute(false)).toEqual({ ok: false, error: 'Slow down a little', reason: 'busy' });
    expect(await mute(true)).toEqual({ ok: true });
    await until(() => me(bob)!.muted);
    bob.s.emit('call:leave', { session: bob.session });
    await until(() => host.view!.members.length === 2);
  });
});

describe('accounts', () => {
  it('signing in lets a listener talk without leaving; signing out cuts them off at once', async () => {
    const { guest, host } = await trio();
    accounts.set(guest, true);
    await until(() => guest.got.some(([ev, on]) => ev === 'call:can-talk' && on === true));
    const r = await publish(guest);
    await guest.ack('call:live', { session: guest.session, mic: r.mic });
    await until(() => sfu.publishing().length === 3 && !me(guest)!.listening);
    // The connection they were hearing the others on is still the same.
    expect(await pull(guest)).toMatchObject({ ok: true, tracks: [] });
    accounts.set(guest, false);
    await until(() => sfu.publishing().length === 2 && host.view!.members[2].listening);
    expect(ended(guest)).toEqual([]);
    expect(sfu.sending().length).toBe(4);
  });

  it('signing out ends the call for someone when guests may not listen', async () => {
    const { bob, guest, host } = await trio();
    await host.ack('room:settings', { callGuests: false });
    await until(() => ended(guest).length && host.view!.members.length === 2);
    expect(ended(guest)).toEqual(['guests']);
    expect(await join(guest)).toMatchObject({ ok: false, reason: 'guests' });
    accounts.set(bob, false);
    await until(() => ended(bob).length);
    expect(ended(bob)).toEqual(['guests']);
    await until(() => sfu.publishing().length === 1);
    // Someone who isn't in the call is only told that they can't talk.
    accounts.set(bob, false);
  });

  it('an account lost while Cloudflare was busy doesn’t get through', async () => {
    const a = await person(null);
    await join(a);
    let release = () => {};
    sfu.trouble = (op) => (op === 'publish' ? new Promise<void>((r) => (release = r)) : null);
    const publishing = publish(a);
    await until(() => sfu.count('publish'));
    // Without anyone being told: say, a database that just went away.
    accounts.signedIn.clear();
    release();
    expect(await publishing).toMatchObject({ ok: false, reason: 'account' });
    await until(() => sfu.publishing().length === 0 && me(a)!.listening);
  });

  it('being put out of the room by signing in to a blocked account ends the call', async () => {
    const { host, bob, guest } = await trio();
    await until(() => host.view!.members.length === 3);
    accountOfAs(bob, 'blocked-user');
    await host.ack('room:kick', { playerId: bob.id, block: true });
    accountOfAs(guest, 'blocked-user');
    await until(() => guest.got.some(([ev]) => ev === 'room:kicked') && host.view!.members.length === 1);
  });
  /** Sign a socket in to a particular account. */
  function accountOfAs(c: Client, id: string) {
    const socket = io.sockets.sockets.get(c.s.id!)!;
    accounts.signedIn.add(socket.id);
    accounts.onSocketAccount(socket, { id });
  }
});

describe('hosts', () => {
  it('mute someone at Cloudflare; only they can undo it', async () => {
    const { host, bob, guest } = await trio();
    const before = me(bob)!.mic;
    expect(await host.ack('call:moderate', { playerId: bob.id, action: 'mute' })).toEqual({ ok: true });
    // Bob's client does nothing about it.
    await until(() => sfu.publishing().length === 1 && bob.got.some(([ev]) => ev === 'call:muted'));
    await until(() => guest.view!.members[1].muted);
    expect(guest.view!.members[1]).toMatchObject({ listening: false, mic: null });
    // Claiming to be unmuted changes nothing for the others.
    await bob.ack('call:mute', { session: bob.session, muted: false });
    await until(() => me(bob));
    expect(me(bob)).toMatchObject({ muted: true, mic: null });
    const r = await publish(bob);
    await bob.ack('call:live', { session: bob.session, mic: r.mic });
    await until(() => me(guest) && guest.view!.members[1].mic === r.mic);
    expect(r.mic).not.toBe(before);
    expect(await listen(guest, false)).toEqual([{ id: bob.id, mic: r.mic, mid: '2' }]);
  });

  it('muting someone while they’re publishing stops that too', async () => {
    const { host, bob } = await trio();
    let release = () => {};
    sfu.trouble = (op) => (op === 'publish' ? new Promise<void>((r) => (release = r)) : null);
    const publishing = publish(bob);
    await until(() => sfu.count('publish') === 3);
    await host.ack('call:moderate', { playerId: bob.id, action: 'mute' });
    release();
    expect(await publishing).toMatchObject({ ok: false, reason: 'replaced' });
    await until(() => sfu.publishing().length === 1);
  });

  it('remove someone from the call, also from hearing it; they may come back', async () => {
    const { host, bob, guest } = await trio();
    expect(await host.ack('call:moderate', { playerId: guest.id, action: 'mute' })).toEqual({ ok: false, error: 'They’re only listening' });
    expect(await host.ack('call:moderate', { playerId: guest.id, action: 'dance' })).toMatchObject({ ok: false });
    await host.ack('call:moderate', { playerId: guest.id, action: 'remove' });
    await host.ack('call:moderate', { playerId: bob.id, action: 'remove' });
    await until(() => sfu.publishing().length === 1 && sfu.sending().length === 0);
    await until(() => ended(guest).length && ended(bob).length);
    expect([ended(guest), ended(bob)]).toEqual([['removed'], ['removed']]);
    expect(await pull(guest, true)).toMatchObject({ reason: 'gone' });
    expect(await host.ack('call:moderate', { playerId: bob.id, action: 'remove' })).toEqual({ ok: false, error: 'They’re not in the call' });
    expect(await host.ack('call:moderate', {})).toMatchObject({ ok: false });
    await talk(bob);
  });

  it('members can’t, and a co-host can’t act on the host or other co-hosts', async () => {
    const host = await person(null);
    const [co, other, member] = [await person(host.code), await person(host.code), await person(host.code)];
    for (const c of [co, other]) await host.ack('room:cohost', { playerId: c.id, on: true });
    for (const c of [host, co, other, member]) await talk(c);
    const refused = { ok: false, error: NOT_ALLOWED };
    for (const [actor, target] of [[member, co], [member, host], [co, host], [co, other], [host, host]]) {
      for (const action of ['mute', 'remove']) expect(await actor.ack('call:moderate', { playerId: target.id, action })).toEqual(refused);
    }
    expect(await member.ack('call:mute-all')).toEqual(refused);
    expect(await co.ack('call:mute-all')).toEqual({ ok: true });
    await until(() => sfu.publishing().length === 3);
    expect(host.view!.members.map((m) => m.muted)).toEqual([false, false, false, true]);
    expect(await host.ack('call:mute-all')).toEqual({ ok: true });
    await until(() => sfu.publishing().length === 1);
    expect(me(host)!.muted).toBe(false);
  });

  it('turn calls off and on', async () => {
    const { host, bob, guest, room } = await trio();
    expect(await bob.ack('room:settings', { calls: false })).toEqual({ ok: false, error: NOT_ALLOWED });
    await host.ack('room:settings', { calls: false });
    await until(() => sfu.publishing().length === 0 && sfu.sending().length === 0 && host.view!.on === false);
    await until(() => [host, bob, guest].every((c) => ended(c).length));
    expect([host, bob, guest].map(ended)).toEqual([['off'], ['off'], ['off']]);
    expect(await join(bob)).toMatchObject({ ok: false, reason: 'off' });
    await host.ack('room:settings', { calls: true, callGuests: false });
    await host.ack('room:settings', { callGuests: true });
    expect(await join(bob)).toMatchObject({ ok: true });
    expect(room.chat.map((m) => m.text).filter((t) => /call/.test(t))).toEqual(['Host turned calls off', 'Host turned calls on', 'Host limited calls to people with an account', 'Host let guests listen to calls']);
  });
});

describe('the room', () => {
  it('leaving, being removed or blocked, and closing the room end the call', async () => {
    const { host, bob, guest } = await trio();
    await host.ack('room:kick', { playerId: bob.id });
    await until(() => sfu.publishing().length === 1 && host.view!.members.length === 2);
    await host.ack('room:kick', { playerId: guest.id, block: true });
    await until(() => sfu.sending().length === 0 && host.view!.members.length === 1);
    await host.ack('room:close');
    await until(() => sfu.publishing().length === 0);

    const again = await trio();
    again.bob.s.emit('room:leave');
    await until(() => sfu.publishing().length === 1);
    // Going to another room.
    await again.host.ack('room:create', { name: 'Host', token: again.host.token });
    await until(() => sfu.publishing().length === 0);
    expect(await pull(again.host)).toMatchObject({ reason: 'gone' });
  });

  it('settings last as long as the room’s snapshot', async () => {
    const a = await person(null);
    const room = rooms.get(a.code)!;
    await a.ack('room:settings', { calls: false, callGuests: false });
    await a.ack('room:select', { gameId: 'jigsaw', options: {} });
    room.game = { module: (await import('../../../shared/games/registry.ts')).GAME_BY_ID.jigsaw, state: { players: [] }, seats: [], result: null } as any;
    room.status = 'ended';
    const snap = room.snapshot()!;
    rooms.rooms.delete(a.code);
    room.dispose();
    const back = rooms.restore(JSON.parse(JSON.stringify(snap)))!;
    expect([back.calls, back.callGuests]).toEqual([false, false]);
    // Snapshots from before there were calls.
    delete snap.access!.calls;
    delete snap.access!.callGuests;
    rooms.rooms.delete(a.code);
    back.dispose();
    const old = rooms.restore(snap)!;
    expect([old.calls, old.callGuests]).toEqual([true, true]);
  });

  it('without calls on the server, the settings do nothing', async () => {
    const a = await person(null);
    rooms.calls = null;
    expect(await a.ack('room:settings', { calls: false })).toEqual({ ok: true });
    expect(rooms.get(a.code)!.calls).toBe(true);
    rooms.calls = calls;
  });
});

describe('coming back', () => {
  it('a short drop keeps the call as it was', async () => {
    const { bob, host, code } = await trio();
    bob.s.emit('call:speaking', { session: bob.session, on: true });
    await until(() => host.got.length);
    bob.s.disconnect();
    await until(() => host.view!.members[1].speaking === false);
    const back = await person(code, { token: bob.token });
    back.session = bob.session;
    expect(await join(back)).toMatchObject({ ok: true, resumed: true, publishing: true, muted: false });
    expect(await pull(back)).toMatchObject({ ok: true, tracks: [] });
    expect(sfu.publishing()).toHaveLength(2);
    // (One each to publish and hear with, and one to check each microphone with.)
    expect(sfu.count('new')).toBe(7);
    expect(host.view!.members.map((m) => m.id)[1]).toBe(bob.id);
  });

  it('muted by a host meanwhile: still muted', async () => {
    const { bob, host, code } = await trio();
    bob.s.disconnect();
    await until(() => isAway(code, bob));
    await host.ack('call:moderate', { playerId: bob.id, action: 'mute' });
    const back = await person(code, { token: bob.token });
    back.session = bob.session;
    expect(await join(back, { muted: false })).toMatchObject({ resumed: true, publishing: false, muted: true });
  });

  it('someone who came back signed out only listens', async () => {
    const { bob, code } = await trio();
    bob.s.disconnect();
    const back = await person(code, { token: bob.token, guest: true });
    back.session = bob.session;
    expect(await join(back)).toMatchObject({ resumed: true, publishing: false });
    await until(() => sfu.publishing().length === 1);
  });

  it('a reload or another tab takes over, and the old media stops', async () => {
    const { bob, host, code } = await trio();
    const tab = await person(code, { token: bob.token });
    expect(await join(tab, { muted: true })).toMatchObject({ resumed: false, publishing: false, muted: true });
    await until(() => ended(bob).length && sfu.publishing().length === 1);
    expect(ended(bob)).toEqual(['elsewhere']);
    expect(host.view!.members.map((m) => m.id)[1]).toBe(bob.id);
    // The old tab has no say any more.
    bob.s.emit('call:leave', { session: bob.session });
    expect(await publish(bob)).toMatchObject({ reason: 'gone' });
    bob.s.disconnect();
    expect(await publish(tab)).toMatchObject({ ok: true });
  });

  it('after 20 seconds away, they’re out and nothing is left running', async () => {
    const { bob, host } = await trio();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    bob.s.disconnect();
    await until(() => isAway(host.code, bob));
    vi.advanceTimersByTime(21_000);
    vi.useRealTimers();
    await until(() => host.view!.members.length === 2 && sfu.publishing().length === 1);
  });

  it('someone who left while joining isn’t added', async () => {
    const a = await person(null);
    let release = (_: unknown) => {};
    (calls as any).deps.ice = { get: () => new Promise((r) => (release = r)) };
    const joining = join(a);
    await until(() => release.length === 1);
    a.s.emit('room:leave');
    await until(() => !rooms.get(a.code)?.players.size);
    release({ iceServers: [], renewMs: null });
    expect(await joining).toMatchObject({ ok: false, reason: 'gone' });
    expect((calls as any).calls.size).toBe(0);
  });
});

describe('when Cloudflare has trouble', () => {
  const down = { status: 503, code: 'temporarily_unavailable_error' };

  it('says so, and the room carries on', async () => {
    const a = await person(null);
    await join(a);
    sfu.trouble = () => down;
    expect(await publish(a)).toEqual({ ok: false, error: 'Calls aren’t working right now. Try again in a moment.', reason: 'sfu' });
    expect(me(a)).toMatchObject({ mic: null });
    expect(await a.ack('room:select', { gameId: 'chess', options: {} })).toEqual({ ok: true });
    const log = JSON.stringify([(console.warn as any).mock.calls, (console.error as any).mock.calls]);
    expect(log).toContain('temporarily_unavailable_error, HTTP 503');
    expect(log).not.toContain(sfu.app.secret);
    expect(log).not.toContain('m=audio');
  });

  it('a slow reply for someone who has left gets cleaned up', async () => {
    const { host, bob, code } = await trio();
    const late = await person(code);
    await join(late);
    const release: (() => void)[] = [];
    sfu.trouble = (op) => (op === 'publish' || op === 'pull' ? new Promise<void>((r) => release.push(r)) : null);
    const replies = [publish(late), pull(late, true)];
    await until(() => release.length === 2);
    late.s.emit('call:leave', { session: late.session });
    await until(() => host.view!.members.length === 3);
    release.reverse().forEach((r) => r());
    expect(await Promise.all(replies)).toEqual([expect.objectContaining({ reason: 'replaced' }), expect.objectContaining({ reason: 'replaced' })]);
    await until(() => sfu.publishing().length === 2 && sfu.sending().length === 4);
    expect(bob.view!.members).toHaveLength(3);
  });

  it('a failure for someone who has left meanwhile changes nothing', async () => {
    const { host, code } = await trio();
    const late = await person(code);
    await join(late);
    let release = () => {};
    const held = new Promise<void>((r) => (release = r));
    sfu.trouble = (op) => (op === 'publish' || op === 'pull' ? (held.then(() => Promise.reject(new Error('cut off'))) as any) : null);
    const replies = [publish(late), pull(late, true)];
    await until(() => sfu.count('publish') === 3);
    late.s.emit('call:leave', { session: late.session });
    await until(() => host.view!.members.length === 3);
    release();
    for (const r of await Promise.all(replies)) expect(r).toMatchObject({ reason: 'replaced' });
  });

  it('a microphone that isn’t there yet is asked for again; the others come through', async () => {
    const { host, bob, code } = await trio();
    const late = await person(code);
    await join(late);
    // Cloudflare has lost sight of Bob's track.
    sfu.publishing()[1].open = false;
    const r = await pull(late, true);
    expect(r).toMatchObject({ ok: true, retry: true, tracks: [{ id: host.id }] });
    await answer(late);
    expect(await pull(late)).toEqual({ ok: true, tracks: [], retry: true });
    await republish(bob);
    expect(await listen(late, false)).toMatchObject([{ id: bob.id }]);
  });

  it('an offer that wasn’t answered, or whose answer failed, means starting over', async () => {
    const { guest, host, bob } = await trio();
    expect(await answer(guest)).toMatchObject({ reason: 'replaced' });
    await host.ack('call:moderate', { playerId: bob.id, action: 'mute' });
    await republish(bob);
    expect((await pull(guest)).sdp).toBeTruthy();
    // No answer: asked again.
    expect(await pull(guest)).toMatchObject({ reason: 'replaced' });
    await until(() => sfu.sending().length === 1);
    expect(await pull(guest, true)).toMatchObject({ ok: true });
    sfu.trouble = (op) => (op === 'answer' ? down : null);
    expect(await answer(guest)).toMatchObject({ reason: 'replaced' });
    sfu.trouble = (op) => (op === 'pull' ? down : null);
    expect(await pull(guest, true)).toMatchObject({ reason: 'sfu' });
    sfu.trouble = () => null;
    expect(await listen(guest)).toHaveLength(2);
    // Too slow to answer.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    expect((await pull(host, true)).sdp).toBeTruthy();
    vi.advanceTimersByTime(21_000);
    vi.useRealTimers();
    expect(await answer(host)).toMatchObject({ reason: 'replaced' });
  });

  describe('when nothing of the first request works', () => {
    /** A new listener who got an offer without anyone in it: the microphones' first packets were still on their way. */
    async function emptyHanded(before = () => {}) {
      const { host, bob, code } = await trio();
      const late = await person(code, { guest: true });
      await join(late);
      for (const t of sfu.publishing()) sfu.failNext.set(t, 'lines');
      before();
      expect(await pull(late, true)).toEqual({ ok: true, sdp: expect.any(String), tracks: [], retry: true });
      return { host, bob, late, code, ear: memberOf(code, late).ear };
    }

    it('answering that gets everyone on the same connection', async () => {
      const { host, bob, late, code, ear } = await emptyHanded();
      // Slowly, while others go on.
      expect(await pull(bob)).toMatchObject({ ok: true });
      await new Promise((r) => setTimeout(r, 300));
      // The offer may have been without media, and so is the answer then.
      expect(await answer(late, 'v=0\r\ns=-\r\n')).toEqual({ ok: true });
      expect((await listen(late, false)).map((t) => t.id)).toEqual([host.id, bob.id]);
      expect(memberOf(code, late).ear).toBe(ear);
      expect(sfu.overlaps).toBe(0);
    });

    it('asking again without answering means a new connection', async () => {
      const { host, bob, late } = await emptyHanded();
      expect(await pull(late)).toMatchObject({ reason: 'replaced' });
      expect((await listen(late)).map((t) => t.id)).toEqual([host.id, bob.id]);
      expect(sfu.overlaps).toBe(0);
    });

    it('so does Cloudflare still waiting for the connection', async () => {
      const { host, bob, late } = await emptyHanded();
      expect(await answer(late)).toEqual({ ok: true });
      sfu.trouble = (op, body) => (op === 'pull' && body.tracks.length === 2 ? { status: 425, code: 'session_error' } : null);
      await vi.waitFor(async () => expect(await pull(late)).toMatchObject({ reason: 'replaced' }), { timeout: 3000 });
      sfu.trouble = () => null;
      expect((await listen(late)).map((t) => t.id)).toEqual([host.id, bob.id]);
    });

    it('so does never answering', async () => {
      const { host, bob, late, code } = await emptyHanded(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
      vi.advanceTimersByTime(21_000);
      vi.useRealTimers();
      expect(memberOf(code, late).ear).toBeNull();
      expect(await answer(late)).toMatchObject({ reason: 'replaced' });
      expect((await listen(late)).map((t) => t.id)).toEqual([host.id, bob.id]);
      expect(sfu.overlaps).toBe(0);
    });
  });

  it('leaving while an answer is on its way', async () => {
    const { host, bob, guest } = await trio();
    await pull(guest, true);
    let release = () => {};
    sfu.trouble = (op) => (op === 'answer' ? new Promise<void>((r) => (release = r)) : null);
    const answering = answer(guest);
    await until(() => sfu.count('answer') === 4);
    guest.s.emit('call:leave', { session: guest.session });
    await until(() => host.view!.members.length === 2);
    release();
    expect(await answering).toMatchObject({ reason: 'replaced' });
    expect(bob.view!.members).toHaveLength(2);
    await until(() => sfu.sending().length === 2);
  });

  it('a receiving connection is replaced before it gets unwieldy', async () => {
    const { host, bob, code } = await trio();
    const ear = (calls as any).calls.get(code).members.get(host.id).ear;
    for (let i = 0; i < 60; i++) ear.has.add(-i);
    expect(await pull(host)).toMatchObject({ reason: 'replaced' });
    expect(await listen(host)).toMatchObject([{ id: bob.id }]);
  });

  it('a bug doesn’t take the server down', async () => {
    const a = await person(null);
    await join(a);
    (calls as any).deps.sfu.publish = () => {
      throw new TypeError('a bug');
    };
    expect(await publish(a)).toEqual({ ok: false, error: 'Server error' });
  });

  it('stopping the server ends the calls', async () => {
    await trio();
    await calls.close();
    expect(sfu.publishing()).toHaveLength(0);
    expect(sfu.sending()).toHaveLength(0);
  });
});

describe('one connection, someone else', () => {
  it('joining again as another person leaves the first one behind, call and all', async () => {
    const { host, bob, code, room } = await trio();
    expect(await bob.ack('room:join', { code, name: 'Swap', token: `other-token-${'y'.repeat(20)}` })).toEqual({ ok: true });
    await until(() => sfu.publishing().length === 1 && host.view!.members.length === 2);
    expect(ended(bob)).toEqual(['left']);
    // Their seat is kept for a while, as for anyone who lost their connection.
    expect(room.players.get(bob.id)!.connected).toBe(false);
    bob.s.disconnect();
    await until(() => [...room.players.values()].filter((p) => p.connected).length === 2);
  });

  it('whatever a socket says about itself, its microphone goes with it', async () => {
    const { bob, guest, host } = await trio();
    io.sockets.sockets.get(bob.socketId)!.data.playerId = guest.id;
    accounts.disable(bob);
    await until(() => sfu.publishing().length === 1);
    bob.s.disconnect();
    await until(() => isAway(host.code, bob));
    expect(isAway(host.code, guest)).toBe(false);
  });
});

describe('while someone is away', () => {
  it('losing their account stops their microphone at once', async () => {
    const { bob, host, code } = await trio();
    bob.s.disconnect();
    await until(() => isAway(code, bob));
    expect(sfu.publishing()).toHaveLength(2);
    accounts.disable(bob);
    await until(() => sfu.publishing().length === 1 && host.view!.members[1].listening);
    // With guests kept out, that's the end of the call for them.
    await host.ack('room:settings', { callGuests: false });
    await until(() => host.view!.members.length === 1);
  });

  it('a host’s mute outlasts a reload, and even the wait for it', async () => {
    const { bob, host, code } = await trio();
    bob.s.disconnect();
    await until(() => isAway(code, bob));
    expect(await host.ack('call:moderate', { playerId: bob.id, action: 'mute' })).toEqual({ ok: true });
    const back = await person(code, { token: bob.token });
    expect(await join(back, { muted: false })).toMatchObject({ resumed: false, muted: true });
    (calls as any).end(rooms.get(code), memberOf(code, bob));
    expect(await join(back, { muted: false })).toMatchObject({ muted: true });
    // Until they turn it on themselves,
    await republish(back);
    expect(me(back)).toMatchObject({ muted: false });
    // or start afresh.
    await host.ack('call:moderate', { playerId: bob.id, action: 'mute' });
    back.s.emit('call:leave', { session: back.session });
    await until(() => !memberOf(code, bob));
    expect(await join(back, { muted: false })).toMatchObject({ muted: false });
  });

  it('they can leave over a new connection, without going back in first', async () => {
    const { bob, host, code } = await trio();
    const back = await person(code, { token: bob.token });
    back.s.emit('call:leave', { session: 'not-that-session' });
    back.s.emit('call:leave', { session: bob.session });
    await until(() => host.view!.members.length === 2 && sfu.publishing().length === 1);
  });
});

describe('budgets', () => {
  it('nobody can use up what a host needs to act', async () => {
    const { bob, host } = await trio();
    const replies = [];
    for (let i = 0; i < 12; i++) replies.push(await publish(bob));
    expect(replies.filter((r) => r.ok)).toHaveLength(11);
    expect(replies.at(-1)).toMatchObject({ reason: 'busy' });
    // Even a host who has been asking for too much themselves.
    await Promise.all(Array.from({ length: 310 }, () => pull(host)));
    expect(await pull(host)).toMatchObject({ reason: 'busy' });
    expect(await host.ack('call:mute', { session: host.session, muted: true })).toEqual({ ok: true });
    expect(await host.ack('call:moderate', { playerId: bob.id, action: 'mute' })).toEqual({ ok: true });
    expect(await host.ack('call:mute-all')).toEqual({ ok: true });
    await until(() => sfu.publishing().length === 1);
  });
});

it('while the server stops, nobody gets in or on the air', async () => {
  const { bob, host } = await trio();
  const release: (() => void)[] = [];
  sfu.trouble = (op) => (op === 'close' ? new Promise<void>((r) => release.push(r)) : null);
  (calls as any).closing = true;
  expect(await publish(bob)).toMatchObject({ ok: false, reason: 'sfu' });
  expect(await pull(host)).toMatchObject({ ok: false, reason: 'sfu' });
  const closing = calls.close();
  expect(await join(bob)).toMatchObject({ ok: false, reason: 'sfu' });
  await until(() => release.length);
  sfu.trouble = () => null;
  release.forEach((r) => r());
  await closing;
  expect(sfu.publishing()).toHaveLength(0);
});

it('new ICE servers for a long call, only for those in it', async () => {
  const { bob, code } = await trio();
  expect(await bob.ack('call:ice', { session: bob.session })).toEqual({ ok: true, iceServers: expect.any(Array), renewMs: null });
  const other = await person(code);
  expect(await other.ack('call:ice', { session: other.session })).toMatchObject({ reason: 'gone' });
});

describe('microphones without sound', () => {
  /** In the room, with a microphone that Cloudflare gets nothing from. */
  async function mute(code: string) {
    const c = await person(code);
    await join(c);
    const { mic } = await publish(c);
    silence(sfu.publishing().at(-1)!);
    expect(await c.ack('call:live', { session: c.session, mic })).toEqual({ ok: true });
    return c;
  }

  it('are never passed on, and given up after a few tries', async () => {
    const { host, bob, guest, code } = await trio();
    const ear = memberOf(code, host).ear;
    const dud = await mute(code);
    expect(await pull(host)).toEqual({ ok: true, tracks: [], retry: false });
    await until(() => guest.view!.members.length === 4);
    expect(guest.view!.members[3]).toMatchObject({ mic: null, muted: true });
    // Someone new isn't held up by it either.
    const late = await person(code, { guest: true });
    await join(late);
    expect((await listen(late)).map((t) => t.id)).toEqual([host.id, bob.id]);
    await vi.waitFor(() => expect(dud.got.map(([ev]) => ev)).toContain('call:lost'), { timeout: 6000 });
    await until(() => sfu.publishing().length === 2);
    const asked = sfu.count('pull');
    // The others kept their connections all the while, and nobody goes on asking.
    expect(memberOf(code, host).ear).toBe(ear);
    await new Promise((r) => setTimeout(r, 300));
    expect(sfu.count('pull')).toBe(asked);
    expect(await publish(dud)).toMatchObject({ ok: true });
  }, 15_000);

  it('that went quiet later don’t hold up newcomers, however long Cloudflare thinks about them', async () => {
    const { host, bob, code } = await trio();
    const ear = memberOf(code, host).ear;
    sfu.emptyWaitMs = 60_000;
    sfu.quietMs = 1500;
    silence(sfu.publishing()[1]);
    memberOf(code, bob).mic.fineAt = memberOf(code, host).mic.fineAt = 0;
    const late = await person(code);
    await join(late);
    const began = Date.now();
    const tracks = await listen(late);
    expect(tracks.map((t) => t.id)).toEqual([host.id]);
    expect(Date.now() - began).toBeLessThan(2500);
    // The next request says that there's still one to come, without touching what there is.
    expect(await pull(late)).toEqual({ ok: true, tracks: [], retry: true });
    expect(await pull(late)).toEqual({ ok: true, tracks: [], retry: true });
    expect(memberOf(code, late).ear.has.size).toBe(1);
    expect(memberOf(code, host).ear).toBe(ear);
    // Bob's sound may well be fine for those who have it, so an unclear answer doesn't cost him his microphone.
    expect(sfu.publishing()).toHaveLength(2);
  }, 10_000);

  it('Cloudflare not being sure for a while leaves a new one waiting, not lost', async () => {
    const a = await person(null);
    const b = await person(a.code);
    await join(b);
    let failures = 2;
    sfu.trouble = (op) => (op === 'pull' && failures-- > 0 ? { status: 503, code: 'temporarily_unavailable_error' } : null);
    await join(a);
    const { mic } = await publish(a);
    await a.ack('call:live', { session: a.session, mic });
    // Said twice: no harm.
    expect(await a.ack('call:live', { session: a.session, mic })).toEqual({ ok: true });
    expect(me(a)).toMatchObject({ mic: null });
    await vi.waitFor(() => expect(me(a)!.mic).toBe(mic), { timeout: 5000 });
    expect(a.got.map(([ev]) => ev)).not.toContain('call:lost');
  }, 10_000);

  it('closed while being checked: nothing more happens', async () => {
    const a = await person(null);
    await join(a);
    const release: (() => void)[] = [];
    sfu.trouble = (op) => (op === 'pull' ? new Promise<void>((r) => release.push(r)) : null);
    for (const end of [() => a.s.emit('call:unpublish', { session: a.session }), () => a.s.emit('call:unpublish', { session: a.session })]) {
      const { mic } = await publish(a);
      await a.ack('call:live', { session: a.session, mic });
      await until(() => release.length);
      end();
      await until(() => me(a)!.listening);
      release.pop()!();
    }
    await new Promise((r) => setTimeout(r, 50));
    expect(me(a)).toMatchObject({ mic: null });
    expect(a.got.map(([ev]) => ev)).not.toContain('call:lost');
  });

  it('a listener who leaves during the check', async () => {
    const { code } = await trio();
    const late = await person(code);
    await join(late);
    for (const { mic } of (calls as any).calls.get(code).members.values()) if (mic) mic.fineAt = 0;
    sfu.trouble = (op) => (op === 'pull' ? new Promise((r) => setTimeout(r, 200)) : null);
    const pulling = pull(late, true);
    await until(() => memberOf(code, late).ear);
    late.s.emit('call:leave', { session: late.session });
    expect(await pulling).toMatchObject({ reason: 'replaced' });
  });
});

describe('a browser that isn’t connected yet', () => {
  it('keeps the connection when Cloudflare says "too early"', async () => {
    const { host, bob, guest, code } = await trio();
    const ear = memberOf(code, guest).ear;
    await host.ack('call:moderate', { playerId: bob.id, action: 'mute' });
    await republish(bob);
    sfu.trouble = (op, body) => (op === 'pull' ? { status: 425, code: 'session_error' } : null);
    expect(await pull(guest)).toEqual({ ok: true, tracks: [], retry: true });
    sfu.trouble = () => null;
    expect(await listen(guest, false)).toMatchObject([{ id: bob.id }]);
    expect(memberOf(code, guest).ear).toBe(ear);
  });
});

it('someone whose connections never get through can’t pile them up', async () => {
  const { host, bob, guest } = await trio();
  const media = (sfu as any).media;
  sfu.connectWaitMs = 100;
  media.state = async () => 'connecting';
  const replies = [];
  for (let i = 0; i < 10; i++) replies.push(await publish(bob));
  // With the one before, that makes eight that linger, and one more every two minutes.
  expect(replies.filter((r) => r.ok)).toHaveLength(8);
  expect(replies.at(-1)).toMatchObject({ ok: false, reason: 'wait' });
  expect(await pull(bob, true)).toMatchObject({ reason: 'wait' });
  await until(() => host.view!.members[1].mic === null);
  // Others aren't affected.
  expect(await pull(guest, true)).toMatchObject({ ok: true });
  // Nor is Bob, once those are settled.
  media.state = async () => 'connected';
  await until(() => sfu.publishing().length === 1);
  expect(await publish(bob)).toMatchObject({ ok: true });
}, 10_000);
