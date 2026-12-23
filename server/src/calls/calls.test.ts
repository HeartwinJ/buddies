// Calls over real sockets, against the fake SFU: who may do what, and that audio and video really stop.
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
  const lazy = { newSession: 0, publish: 0, pull: 0, answer: 0, close: 0, openTracks: 0, setLayers: 0 };
  // Built per request, so a test can change the time limit.
  const api = Object.fromEntries(Object.keys(lazy).map((k) => [k, (...a: unknown[]) => (new Sfu({ appId: sfu.app.id, appSecret: sfu.app.secret }, sfu.fetch, timeoutMs) as any)[k](...a)]));
  calls = new Calls({ io: io as any, sfu: api as any, ice: new IceServers(null), hasAccount: (s) => !!accounts.accountOf(s as any), accountId: (s) => accounts.accountOf(s as any)?.id ?? null });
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
  s.onAny((ev, p) => /^call:(can-talk|muted|ended|lost|cam-off)$|^room:kicked$/.test(ev) && c.got.push([ev, p]));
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
      { id: host.id, listening: false, muted: false, speaking: false, mic: expect.any(Number), cam: null },
      { id: bob.id, listening: false, muted: false, speaking: false, mic: expect.any(Number), cam: null },
      { id: guest.id, listening: true, muted: false, speaking: false, mic: null, cam: null },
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
    const events = ['join', 'leave', 'publish', 'live', 'unpublish', 'pull', 'answer', 'mute', 'speaking', 'moderate', 'mute-all', 'cam-publish', 'cam-live', 'cam-unpublish', 'cam-watch', 'cam-answer'].map((e) => `call:${e}`);
    const poison = { toString: 1, valueOf: null };
    for (const ev of events) for (const p of [undefined, null, 0, 'x', [], { session: poison, playerId: poison, action: poison }, { session: null }]) bob.s.emit(ev, p);
    for (const want of [null, {}, [null, 5, poison, { cam: poison, high: poison }]]) bob.s.emit('call:cam-watch', { session: bob.session, want, fresh: true });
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
    ear.used = 60;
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
  // With the one before, that makes eight that linger once the last is given up, and one more every two minutes.
  expect(replies.filter((r) => r.ok)).toHaveLength(9);
  expect(replies.at(-1)).toMatchObject({ ok: false, reason: 'wait' });
  expect(await pull(bob, true)).toMatchObject({ reason: 'wait' });
  await until(() => host.view!.members[1].mic === null);
  // Others aren't affected.
  expect(await pull(guest, true)).toMatchObject({ ok: true });
  // Nor is Bob, once those are settled.
  media.state = async () => 'connected';
  await until(() => sfu.publishing().length === 2);
  expect(await publish(bob)).toMatchObject({ ok: true });
}, 10_000);

it('someone removed is cut off however late they connect, and forgotten when there’s nothing left to hear or see', async () => {
  const { host, bob, guest, code } = await trio();
  const media = (sfu as any).media;
  // Neither of these ever connects, as far as Cloudflare can tell.
  const hidden = new Set<string>();
  media.state = async (s: string) => (hidden.has(s) ? 'connecting' : 'connected');
  const links = () => [...(calls as any).links].filter(([l, of]: any) => of.id === guest.id && l.watched).length;
  hidden.add(memberOf(code, guest).ear.link.sessionId);
  const given = sfu.sending().length;
  await host.ack('call:moderate', { playerId: guest.id, action: 'remove' });
  await until(() => links() === 1);
  expect(sfu.sending()).toHaveLength(given);
  // Everyone's microphone is closed: there's nothing to watch over.
  for (const c of [host, bob]) c.s.emit('call:leave', { session: c.session });
  await until(() => links() === 0);
  expect((calls as any).links.size).toBe(0);
}, 10_000);

describe('connections that never got through, in numbers', () => {
  /** What takes these many ms takes a moment. */
  const hurry = (...long: number[]) => {
    const real = globalThis.setTimeout;
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((f: () => void, ms: number, ...a: []) => real(f, long.some((l) => Math.abs(l - ms) < 1000) ? 60 : ms, ...a)) as typeof setTimeout);
  };
  const refresh = { settle: 8000, page: 20_000 };
  const idle = new Set<string>();
  const waiting = (what: 'lingering' | 'watched' = 'lingering') => [...(calls as any).links.keys()].filter((l: any) => l[what]).length;
  const renewals = (c: Client) => {
    const got: any[] = [];
    c.s.on('call:renew', (p) => got.push(p));
    return got;
  };
  beforeEach(() => {
    idle.clear();
    sfu.connectWaitMs = 50;
    (sfu as any).media.state = async (s: string) => (idle.has(s) ? 'connecting' : 'connected');
  });
  afterEach(() => idle.clear());
  /** Someone's receiving connection that's answered and never connects, `n` times. The last one stays in use. */
  const hoard = async (c: Client, code: string, n: number) => {
    let ok = 0;
    for (; ok < n; ok++) {
      if (!(await pull(c, true)).ok) break;
      idle.add(memberOf(code, c).ear.link.sessionId);
      await answer(c);
    }
    return ok;
  };
  /** Throwaway guests who do nothing else, until they're refused. */
  const troll = async (code: string) => {
    let all = 0;
    for (let i = 0; i < 12; i++) {
      const g = await person(code, { guest: true });
      await join(g, { talk: false });
      const got = await hoard(g, code, 9);
      all += got;
      g.s.emit('room:leave');
      g.s.disconnect();
      if (!got) break;
    }
    return all;
  };

  it('guests, however many they are, only use up what guests have; then everyone sends anew, and it’s over', async () => {
    hurry(refresh.settle);
    const { host, bob, code } = await trio();
    const [toHost, toBob] = [renewals(host), renewals(bob)];
    const cam = await camera(bob);
    const mics = sfu.publishing().filter((t) => t.kind === 'audio').map((t) => t.trackName);
    (calls as any).refreshes.set(rooms.get(code), { at: Date.now(), least: 20, timer: null });
    expect(await troll(code)).toBeGreaterThanOrEqual(40);
    expect(waiting()).toBeLessThanOrEqual(42);
    const guest = await person(code, { guest: true });
    await join(guest);
    expect(await pull(guest, true)).toMatchObject({ reason: 'wait' });
    // Everyone with an account goes on as if nothing had happened, newcomers too.
    await listen(host);
    await republish(host);
    expect(await publish(await joined(code))).toMatchObject({ ok: true });
    expect(toHost).toEqual([]);

    // Its time has come. Only what the old connections were given has to be sent anew.
    (calls as any).refreshes.get(rooms.get(code)).at = 0;
    clearTimeout((calls as any).refreshes.get(rooms.get(code)).timer);
    (calls as any).refreshes.get(rooms.get(code)).timer = null;
    expect(await pull(guest, true)).toMatchObject({ reason: 'wait' });
    await until(() => toBob.length === 1);
    expect(toBob).toEqual([{ mic: true, cam: false }]);
    await republish(bob);
    await until(() => waiting('watched') === 0);
    expect(me(bob)!.cam).toBe(cam);
    expect(sfu.publishing().filter((t) => mics.includes(t.trackName))).toEqual([]);
    expect(await listen(guest)).toHaveLength(2);
  }, 30_000);

  it.each(['locks the room', 'keeps guests out', 'blocks someone', 'is an admin who blocks someone'])('a host who %s also gets rid of them', async (what) => {
    hurry(refresh.settle);
    const { host, bob, guest, code } = await trio();
    const toBob = renewals(bob);
    const eve = await person(code, { guest: true });
    await join(eve);
    await hoard(eve, code, 3);
    eve.s.emit('call:leave', { session: eve.session });
    await until(() => waiting() === 3);
    if (what === 'blocks someone') await host.ack('room:kick', { playerId: eve.id, block: true });
    else if (what === 'is an admin who blocks someone') rooms.get(code)!.removeByAdmin(eve.id, true);
    else await host.ack('room:settings', what === 'locks the room' ? { locked: true } : { callGuests: false });
    await until(() => toBob.length === 1);
    for (const c of [host, bob]) await republish(c);
    await until(() => waiting('watched') === 0);
    if (what !== 'keeps guests out') expect(await listen(guest)).toHaveLength(2);
    // Again, with nobody waiting: no reason to.
    await host.ack('room:settings', { locked: what !== 'locks the room' });
    await new Promise((r) => setTimeout(r, 200));
    expect(toBob).toHaveLength(1);
  }, 15_000);

  it('a page that doesn’t send anew is cut off', async () => {
    hurry(refresh.settle, refresh.page);
    const { host, bob, guest, code } = await trio();
    const cam = await camera(bob);
    await see(host, [cam], { fresh: true });
    for (const side of ['ear', 'eye']) idle.add(memberOf(code, host)[side].link.sessionId);
    const lost = vi.fn();
    bob.s.on('call:lost', lost);
    host.s.emit('call:leave', { session: host.session });
    await until(() => waiting() === 2);
    await host.ack('room:settings', { locked: true });
    await until(() => sfu.publishing().length === 0 && camOff(bob).length === 1 && lost.mock.calls.length === 1);
    await until(() => waiting('watched') === 0);
    expect(me(bob)).toMatchObject({ mic: null, cam: null });
    void guest;
  }, 15_000);

  it('nobody loses what works for something they can’t have', async () => {
    const { host, bob, guest, code } = await trio();
    const cam = await camera(bob);
    await see(host, [cam], { fresh: true });
    vi.spyOn(calls as any, 'mustWait').mockReturnValue(true);
    const before = { ...memberOf(code, bob) };
    expect(await publish(bob)).toMatchObject({ reason: 'wait' });
    expect(await film(bob)).toMatchObject({ reason: 'wait' });
    expect(await pull(guest, true)).toMatchObject({ reason: 'wait' });
    expect(await watch(host, [cam], { fresh: true })).toMatchObject({ reason: 'wait' });
    expect(memberOf(code, bob)).toMatchObject({ mic: before.mic, cam: before.cam });
    expect(sfu.publishing()).toHaveLength(3);
    // The one connection still works.
    expect(await pull(guest)).toMatchObject({ ok: true });
    expect(await watch(host, [cam])).toMatchObject({ ok: true });
  });

  it('an account has its own limit, wherever it’s used', async () => {
    const { host, bob, guest, code } = await trio();
    const all = (calls as any).links as Map<any, any>;
    const add = (n: number, of: object) => {
      const added = Array.from({ length: n }, () => ({ watched: true, lingering: false, gone: true, end: async () => {} }));
      for (const l of added) all.set(l, { video: false, room: rooms.get(code), id: 'x', ...of });
      return () => added.forEach((l) => all.delete(l));
    };
    const clear = [add(40, { who: `user-${bob.socketId}`, room: {} }), add(40, { who: `guests of ${code}` })];
    expect(await publish(bob)).toMatchObject({ reason: 'wait' });
    expect(await pull(guest, true)).toMatchObject({ reason: 'wait' });
    expect(await publish(host)).toMatchObject({ ok: true });
    expect(await film(bob)).toMatchObject({ ok: true });
    for (const c of clear) c();
    expect(await publish(bob)).toMatchObject({ ok: true });
    expect(await pull(guest, true)).toMatchObject({ ok: true });
  });
});

// ---------- cameras ----------

const VIDEO = 'v=0\r\nm=video 9 X 96\r\na=mid:0\r\na=rid:h send\r\na=rid:l send\r\na=simulcast:send h;l\r\n';
const VIDEO_ANSWER = 'v=0\r\nm=audio 0 X 0\r\nm=video 9 X 96\r\n';
const film = (c: Client, p: object = {}) => c.ack('call:cam-publish', { session: c.session, sdp: VIDEO, mid: '0', offs: 0, ...p });
const filming = (c: Client, cam: number) => c.ack('call:cam-live', { session: c.session, cam });
/** A camera that the others can get. */
async function camera(c: Client, p: object = {}) {
  const r = await film(c, p);
  expect(r).toMatchObject({ ok: true });
  expect(await filming(c, r.cam)).toEqual({ ok: true });
  await until(() => me(c)?.cam === r.cam);
  return r.cam as number;
}
const watch = (c: Client, cams: number[], { fresh = false, high = [] as number[] } = {}) =>
  c.ack('call:cam-watch', { session: c.session, fresh, want: cams.map((cam) => ({ cam, high: high.includes(cam) })) });
/** Show these cameras, and no others. */
async function see(c: Client, cams: number[], p: { fresh?: boolean; high?: number[] } = {}) {
  const r = await watch(c, cams, p);
  expect(r).toMatchObject({ ok: true, retry: false });
  if (r.sdp) expect(await c.ack('call:cam-answer', { session: c.session, sdp: VIDEO_ANSWER })).toEqual({ ok: true });
  return r.tracks as { id: string; cam: number; mid: string }[];
}
const cameras = () => sfu.publishing().filter((t) => t.kind === 'video');
const videos = () => sfu.watching().length;
const camOff = (c: Client) => c.got.filter(([ev]) => ev === 'call:cam-off').map(([, p]) => p);
/** Six people with their cameras on, and a seventh without. */
async function seven() {
  const host = await person(null);
  const all = [host, ...(await Promise.all(Array.from({ length: 6 }, () => person(host.code))))];
  for (const c of all) await join(c, { talk: false });
  return all;
}

describe('cameras', () => {
  it('are seen by people with an account, each only as asked for, and stop when they’re no longer shown', async () => {
    const { host, bob } = await trio();
    const [a, b] = [await camera(host), await camera(bob)];
    expect(host.view!.cameras).toBe(2);
    const zoe = await person(host.code);
    await join(zoe);
    expect(await see(zoe, [a, b], { fresh: true, high: [a] })).toEqual([
      { id: host.id, cam: a, mid: expect.any(String) },
      { id: bob.id, cam: b, mid: expect.any(String) },
    ]);
    expect(sfu.watching().map((w) => w.rid)).toEqual(['h', 'l']);
    // Another size: no new offer, just the other quality.
    expect(await see(zoe, [a, b], { high: [b] })).toEqual([]);
    expect(sfu.watching().map((w) => w.rid)).toEqual(['l', 'h']);
    expect(sfu.count('update')).toBe(1);
    // One of them is hidden, …
    expect(await see(zoe, [b], { high: [b] })).toEqual([]);
    expect(videos()).toBe(1);
    // … shown again, …
    expect(await see(zoe, [a, b])).toMatchObject([{ cam: a }]);
    expect(videos()).toBe(2);
    // … and then all of them.
    expect(await see(zoe, [])).toEqual([]);
    await until(() => videos() === 0);
    expect(await watch(zoe, [a])).toMatchObject({ reason: 'replaced' });
    // Nobody's voice was touched.
    expect(sfu.sending().filter((t) => t.kind === 'audio')).toHaveLength(4);
    expect(sfu.overlaps).toBe(0);
  });

  it('nobody gets their own, one that isn’t there, or one from another room', async () => {
    const { host } = await trio();
    const other = await person(null);
    await join(other);
    const [mine, theirs] = [await camera(host), await camera(other)];
    expect(await watch(host, [mine, theirs, 999], { fresh: true })).toEqual({ ok: true, tracks: [], retry: false });
    expect(videos()).toBe(0);
  });

  it('a guest gets no video, whatever their client asks for', async () => {
    const { host, guest } = await trio();
    const cam = await camera(host);
    expect(await film(guest)).toMatchObject({ reason: 'account' });
    expect(await watch(guest, [cam], { fresh: true })).toMatchObject({ reason: 'account' });
    expect(await guest.ack('call:cam-answer', { session: guest.session, sdp: VIDEO_ANSWER })).toMatchObject({ reason: 'replaced' });
    // Hearing gives microphones only, also when asked for a camera.
    const r = await guest.ack('call:pull', { session: guest.session, fresh: true, want: [{ cam, high: true }] });
    expect(r.tracks).toHaveLength(2);
    expect(r.tracks.map((t: any) => t.mic)).not.toContain(cam);
    expect(videos()).toBe(0);
    expect(cameras()).toHaveLength(1);
  });

  it('signing in brings video; losing the account ends it both ways at once', async () => {
    const { host, bob, guest } = await trio();
    const a = await camera(host);
    accounts.set(guest, true);
    await until(() => guest.got.some(([ev]) => ev === 'call:can-talk'));
    await see(guest, [a], { fresh: true });
    const g = await camera(guest);
    await see(bob, [a, g], { fresh: true });
    expect(videos()).toBe(3);
    accounts.disable(guest);
    await until(() => cameras().length === 1 && videos() === 1);
    expect(host.view!.cameras).toBe(1);
    expect(await watch(guest, [a], { fresh: true })).toMatchObject({ reason: 'account' });
    expect(await film(guest)).toMatchObject({ reason: 'account' });
    // Still listening.
    expect(ended(guest)).toEqual([]);
    expect(sfu.sending().filter((t) => t.kind === 'audio' && t.open)).toHaveLength(4);
  });

  it('an account that’s lost while Cloudflare is at it gets nothing', async () => {
    const { host, bob } = await trio();
    const a = await camera(host);
    let go = () => {};
    const held = new Promise<void>((r) => (go = r));
    sfu.trouble = (op, body) => (op === 'publish' || (op === 'pull' && body.tracks.length && sfu.count('pull') > 0 && body.tracks[0].simulcast) ? held : null);
    const [published, watched] = [film(bob), watch(bob, [a], { fresh: true })];
    await until(() => sfu.log.filter((l) => l.op === 'publish').length === 4);
    // Without word of it from the accounts module.
    accounts.signedIn.delete(bob.socketId);
    go();
    expect(await published).toMatchObject({ ok: false });
    expect(await watched).toMatchObject({ ok: false });
    await until(() => cameras().length === 1 && videos() === 0);
  });

  it('there are six at most, and a place that’s free can be had', async () => {
    const all = await seven();
    for (const c of all.slice(0, 6)) await camera(c);
    const last = all[6];
    expect(last.view!.cameras).toBe(6);
    expect(await film(last)).toEqual({ ok: false, error: '6 cameras are already on', reason: 'cameras' });
    // One of the six can still start over.
    await camera(all[0]);
    expect(cameras()).toHaveLength(6);
    all[1].s.emit('call:cam-unpublish', { session: all[1].session });
    all[1].s.emit('call:cam-unpublish', { session: all[1].session });
    await until(() => last.view!.cameras === 5);
    await camera(last);
    expect(await film(all[1])).toMatchObject({ reason: 'cameras' });
    // Leaving frees one as well.
    all[2].s.emit('call:leave', { session: all[2].session });
    await until(() => last.view!.cameras === 5);
    await camera(all[1]);
    // Someone can see at most the others' five; asking for more than there can be is refused.
    expect(await see(last, all.flatMap((c) => (c === last ? [] : (me(c)?.cam ?? []))), { fresh: true })).toHaveLength(5);
    expect(await watch(last, [1, 2, 3, 4, 5, 6, 7])).toMatchObject({ reason: 'bad' });
  });

  it('there are six at most when everyone turns theirs on in the same moment', async () => {
    const all = await seven();
    const slow = new Promise((r) => setTimeout(r, 100));
    sfu.trouble = (op) => (op === 'publish' ? slow : null);
    const r = await Promise.all(all.flatMap((c) => [film(c)]));
    expect(r.filter((x) => x.ok)).toHaveLength(6);
    expect(r.filter((x) => x.reason === 'cameras')).toHaveLength(1);
    expect(cameras()).toHaveLength(6);
  });

  it('only as one video track; the qualities are optional', async () => {
    const { host, bob } = await trio();
    const bad = { ok: false, error: 'Bad request', reason: 'bad' };
    for (const sdp of [`${VIDEO}m=video 9 X 96\r\na=mid:1\r\n`, `${VIDEO}m=audio 9 X 111\r\n`, `${VIDEO}m=application 9 X y\r\n`, SDP, '', null, VIDEO + 'x'.repeat(200_001)]) expect(await film(host, { sdp })).toEqual(bad);
    expect(await film(host, { mid: 'a b' })).toEqual(bad);
    // Nor in place of a microphone.
    expect(await publish(host, { sdp: VIDEO })).toEqual(bad);
    expect(await bob.ack('call:cam-watch', { session: bob.session, want: 'all' })).toEqual(bad);
    expect(cameras()).toHaveLength(0);
    const plain = await camera(host, { sdp: 'v=0\r\nm=video 9 X 96\r\n' });
    await see(bob, [plain], { fresh: true });
    await see(bob, [plain], { high: [plain] });
    expect(sfu.watching().map((w) => w.rid)).toEqual([undefined]);
    expect(await bob.ack('call:cam-answer', { session: bob.session, sdp: `${VIDEO_ANSWER}m=application 9 X y\r\n` })).toEqual(bad);
  });

  it('nothing for someone who isn’t in the call', async () => {
    const a = await person(null);
    for (const ev of ['cam-publish', 'cam-live', 'cam-watch', 'cam-answer']) expect(await a.ack(`call:${ev}`, { session: a.session, sdp: VIDEO, mid: '0', want: [] })).toMatchObject({ reason: 'gone' });
  });

  it('showing no cameras is possible however often it’s been changed', async () => {
    const { host, bob } = await trio();
    const cam = await camera(host);
    await see(bob, [cam], { fresh: true });
    await Promise.all(Array.from({ length: 300 }, () => bob.ack('call:cam-watch', { session: 'x' })));
    expect(await watch(bob, [cam])).toMatchObject({ reason: 'busy' });
    expect(await watch(bob, [])).toMatchObject({ ok: true });
    await until(() => videos() === 0);
  });
});

describe('hosts and cameras', () => {
  const off = (by: Client, who: Client) => by.ack('call:moderate', { playerId: who.id, action: 'camera' });

  it('a host turns someone’s camera off, and it stops for everyone; only its owner can turn it on', async () => {
    const { host, bob, guest } = await trio();
    const cam = await camera(bob);
    await see(host, [cam], { fresh: true });
    expect(await off(guest, bob)).toMatchObject({ ok: false, error: NOT_ALLOWED });
    expect(await off(bob, host)).toMatchObject({ ok: false, error: NOT_ALLOWED });
    expect(await off(host, bob)).toEqual({ ok: true });
    await until(() => cameras().length === 0 && videos() === 0);
    expect(camOff(bob)).toEqual([{ by: 'host', offs: 1 }]);
    expect(host.view!.cameras).toBe(0);
    // Their voice goes on.
    expect(me(bob)).toMatchObject({ muted: false, mic: expect.any(Number), cam: null });
    expect(await filming(bob, cam)).toMatchObject({ reason: 'replaced' });
    await camera(bob, { offs: 1 });
  });

  it('also between two tries at sending it', async () => {
    const { host, bob } = await trio();
    sfu.trouble = (op) => (op === 'publish' ? { status: 500, code: 'internal_error' } : null);
    expect(await film(bob)).toMatchObject({ reason: 'sfu' });
    expect(bob.view!.cameras).toBe(0);
    expect(await off(host, bob)).toEqual({ ok: true });
    await until(() => camOff(bob).length === 1);
    sfu.trouble = () => null;
    // The next try was on its way before they heard.
    expect(await film(bob)).toMatchObject({ reason: 'replaced' });
    await camera(bob, { offs: 1 });
  });

  it('co-hosts can’t do that to each other or the host', async () => {
    const { host, bob } = await trio();
    const zoe = await person(host.code);
    await join(zoe);
    for (const c of [bob, zoe]) await host.ack('room:cohost', { playerId: c.id, on: true });
    await camera(host);
    await camera(zoe);
    expect(await off(bob, zoe)).toMatchObject({ error: NOT_ALLOWED });
    expect(await off(bob, host)).toMatchObject({ error: NOT_ALLOWED });
    expect(cameras()).toHaveLength(2);
  });

  it('one that’s being connected, or sent again before they heard of it, doesn’t get through', async () => {
    const { host, bob } = await trio();
    let go = () => {};
    const held = new Promise<void>((r) => (go = r));
    sfu.trouble = (op) => (op === 'publish' ? held : null);
    const first = film(bob);
    await until(() => host.view!.cameras === 1);
    // In the same instant as the host's click, their page tries once more.
    const [clicked, again] = [off(host, bob), film(bob)];
    expect(await clicked).toEqual({ ok: true });
    go();
    sfu.trouble = () => null;
    expect(await first).toMatchObject({ reason: 'replaced' });
    const r = await again;
    if (r.ok) {
      // It got there before the click, which then took it down.
      expect(await filming(bob, r.cam)).toMatchObject({ reason: 'replaced' });
    } else expect(r).toMatchObject({ reason: 'replaced' });
    await until(() => cameras().length === 0);
    expect(await film(bob)).toMatchObject({ reason: 'replaced' });
    expect(cameras()).toHaveLength(0);
    expect(host.view!.cameras).toBe(0);
  });

  it('works while their page is away, and lasts', async () => {
    const { host, bob, code } = await trio();
    await camera(bob);
    bob.s.disconnect();
    await until(() => isAway(code, bob));
    expect(cameras()).toHaveLength(1);
    expect(await off(host, bob)).toEqual({ ok: true });
    await until(() => cameras().length === 0);
    // A short drop, and the same page comes back.
    const back = Object.assign(await person(code, { token: bob.token }), { session: bob.session });
    expect(await join(back)).toMatchObject({ ok: true, resumed: true, publishing: true, camera: false, filming: false, offs: 1 });
    expect(await film(back, { offs: 0 })).toMatchObject({ reason: 'replaced' });
  });

  it('removing someone, or closing the room, ends their video both ways', async () => {
    const { host, bob } = await trio();
    const [a, b] = [await camera(host), await camera(bob)];
    await see(host, [b], { fresh: true });
    await see(bob, [a], { fresh: true });
    await host.ack('call:moderate', { playerId: bob.id, action: 'remove' });
    await until(() => cameras().length === 1 && videos() === 0);
    await host.ack('room:close');
    await until(() => sfu.publishing().length === 0 && sfu.sending().length === 0);
  });
});

describe('an admin', () => {
  /** Host and member film and see each other. */
  const filmed = async () => {
    const t = await trio();
    const [a, b] = [await camera(t.host), await camera(t.bob)];
    await see(t.host, [b], { fresh: true });
    await see(t.bob, [a], { fresh: true });
    expect([cameras().length, videos()]).toEqual([2, 2]);
    return t;
  };
  const nothing = () => sfu.publishing().length === 0 && sfu.sending().length === 0 && videos() === 0;

  it('ends the call: all sound and video stop, for everyone', async () => {
    const { host, bob, guest, room } = await filmed();
    expect(room.endCallByAdmin()).toBe(true);
    await until(nothing);
    await until(() => [host, bob, guest].every((c) => ended(c)[0] === 'admin'));
    expect(await film(bob)).toMatchObject({ reason: 'gone' });
  });
  it('closes the room: the same', async () => {
    const { bob, room } = await filmed();
    room.closeByAdmin();
    await until(nothing);
    await until(() => ended(bob).length);
  });
  it.each([false, true])('removes someone (block: %s): their camera and all they receive stop, the others go on', async (block) => {
    const { host, bob, room } = await filmed();
    expect(room.removeByAdmin(host.id, block)).toBe(true);
    await until(() => cameras().length === 1 && videos() === 0);
    await until(() => ended(host).length);
    expect(ended(host)).toEqual(['left']);
    expect(me(bob)!.cam).not.toBeNull();
    expect(await film(host)).toMatchObject({ ok: false });
  });
  it('blocks an account: a device that signs in to it later loses its call too', async () => {
    const { host, bob, guest, code, room } = await filmed();
    (room as any).accounts.set(bob.id, 'acc-b');
    room.removeByAdmin(bob.id, true);
    accounts.signedIn.add(guest.s.id!);
    const socket = io.sockets.sockets.get(guest.s.id!)!;
    accounts.onSocketAccount(socket, { id: 'acc-b' });
    await until(() => host.view!.members.length === 1);
    expect(memberOf(code, guest)).toBeUndefined();
    await until(() => ended(guest).length);
  });
  it('someone who was away doesn’t start it again by coming back, only by joining', async () => {
    const { bob, code, room } = await filmed();
    bob.s.disconnect();
    await until(() => isAway(code, bob));
    room.endCallByAdmin();
    await until(nothing);
    const back = Object.assign(await person(code, { token: bob.token }), { session: bob.session });
    expect(await join(back)).toEqual({ ok: false, error: 'An admin ended the call', reason: 'gone' });
    expect(await join(back)).toMatchObject({ ok: true, resumed: false, camera: false });
  });
});

describe('cameras and trouble', () => {
  it('a short drop keeps the camera; a reload or another tab ends it', async () => {
    const { host, bob, code } = await trio();
    const cam = await camera(bob);
    await see(host, [cam], { fresh: true });
    bob.s.disconnect();
    await until(() => isAway(code, bob));
    const back = Object.assign(await person(code, { token: bob.token }), { session: bob.session });
    expect(await join(back)).toMatchObject({ resumed: true, camera: true, filming: true, offs: 0 });
    expect(videos()).toBe(1);
    // Signed out meanwhile.
    accounts.signedIn.delete(back.socketId);
    expect(await join(back)).toMatchObject({ resumed: true, camera: false });
    accounts.signedIn.add(back.socketId);
    await camera(back);
    const tab = await person(code, { token: bob.token });
    expect(await join(tab)).toMatchObject({ resumed: false, camera: false });
    await until(() => cameras().length === 0);
    expect(host.view!.cameras).toBe(0);
  });

  it('one that never connects gives its place back', async () => {
    const { host, bob } = await trio();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const r = await film(bob);
    expect(host.view!.cameras).toBe(1);
    expect(me(bob)!.cam).toBeNull();
    vi.advanceTimersByTime(21_000);
    vi.useRealTimers();
    await until(() => host.view!.cameras === 0 && cameras().length === 0);
    expect(await filming(bob, r.cam)).toMatchObject({ reason: 'replaced' });
    expect(me(bob)!.mic).not.toBeNull();
  });

  it('one whose picture never arrives is turned off, and nobody waits for it', async () => {
    const { bob } = await trio();
    vi.spyOn(sfu as any, 'unavailable').mockImplementation(async (_s: any, t: any) => (t?.kind === 'video' ? 'not_found_track_error' : null));
    const r = await film(bob);
    await filming(bob, r.cam);
    await vi.waitFor(() => expect(camOff(bob)).toEqual([{ by: 'trouble', offs: 1 }]), { timeout: 6000 });
    expect(cameras()).toHaveLength(0);
    expect(me(bob)!.mic).not.toBeNull();
  }, 10_000);

  it('video that Cloudflare refuses, or won’t stop, leaves the voices alone', async () => {
    const { host, bob } = await trio();
    const a = await camera(host);
    sfu.trouble = (op, body) => (op === 'publish' || (op === 'pull' && body.tracks[0].simulcast && body.tracks[0].simulcast.preferredRid === 'h') ? { status: 500, code: 'internal_error' } : null);
    expect(await film(bob)).toMatchObject({ reason: 'sfu' });
    expect(host.view!.cameras).toBe(1);
    expect(await watch(bob, [a], { fresh: true, high: [a] })).toMatchObject({ reason: 'sfu' });
    sfu.trouble = () => null;
    const zoe = await person(host.code);
    await join(zoe);
    const z = await camera(zoe);
    await see(bob, [a, z], { fresh: true });
    // Hiding one fails: then the whole connection ends, which is tried until it works.
    let closing = 0;
    sfu.trouble = (op) => (op === 'close' && ++closing < 3 ? { status: 500, code: 'internal_error' } : null);
    expect(await watch(bob, [z])).toMatchObject({ reason: 'replaced' });
    await until(() => videos() === 0);
    // The same for one that stays open.
    sfu.trouble = () => null;
    await see(bob, [a, z], { fresh: true });
    vi.spyOn(sfu as any, 'close').mockResolvedValueOnce({ status: 200, body: { tracks: [] } });
    expect(await watch(bob, [z])).toMatchObject({ reason: 'replaced' });
    await until(() => videos() === 0);
    // Or a quality that can't be changed.
    await see(bob, [a], { fresh: true });
    vi.spyOn(sfu as any, 'update').mockReturnValueOnce({ status: 200, body: { tracks: [{ mid: '0', errorCode: 'update_track_error' }] } });
    expect(await watch(bob, [a], { high: [a] })).toMatchObject({ reason: 'replaced' });
    await until(() => videos() === 0);
    expect(sfu.sending().filter((t) => t.kind === 'audio')).toHaveLength(4);
    expect(sfu.publishing().filter((t) => t.kind === 'audio')).toHaveLength(2);
  });

  it('hiding everything doesn’t wait for a request that’s under way', async () => {
    const { host, bob } = await trio();
    const [a, b] = [await camera(host), await camera(await joined(host.code))];
    await see(bob, [a, b], { fresh: true });
    let go = () => {};
    const held = new Promise<void>((r) => (go = r));
    sfu.trouble = (op) => (op === 'close' ? held : null);
    const hiding = watch(bob, [a]);
    await until(() => sfu.count('close') > 0);
    // Everything is hidden before the first is done.
    expect(await watch(bob, [])).toMatchObject({ ok: true });
    go();
    expect(await hiding).toMatchObject({ reason: 'replaced' });
    await until(() => videos() === 0);
  });

  it('connections that never got through count apart from the voice’s', async () => {
    const { bob } = await trio();
    // Not one of these gets connected.
    const state = vi.spyOn((sfu as any).media, 'state').mockResolvedValue('connecting');
    for (let i = 0; i < 10; i++) expect(await film(bob)).toMatchObject({ ok: true });
    // The tenth has used up the extra one. It isn't given up for one that can't be.
    expect(await film(bob)).toMatchObject({ reason: 'wait' });
    expect(bob.view!.cameras).toBe(1);
    expect(await publish(bob)).toMatchObject({ ok: true });
    state.mockRestore();
  });
});

async function joined(code: string) {
  const c = await person(code);
  await join(c);
  return c;
}
