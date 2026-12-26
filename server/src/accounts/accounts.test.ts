// Accounts end to end, without a browser: a real HTTP + Socket.IO server, driven by fetch and socket.io-client.
import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import { Server } from 'socket.io';
import { io as connect, type Socket as ClientSocket } from 'socket.io-client';

vi.hoisted(() => {
  const os = require('node:os') as typeof import('node:os');
  const fs = require('node:fs') as typeof import('node:fs');
  const path = require('node:path') as typeof import('node:path');
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'buddies-accounts-'));
});

import type { ActivityEvent, AdminInvite, AdminUser } from '../../../shared/accounts.ts';
import type { RoomView } from '../../../shared/protocol.ts';
import { RoomManager, playerIdFromToken } from '../rooms.ts';
import { registerSockets } from '../socket.ts';
import { Accounts } from './accounts.ts';
import { openDatabase } from './db.ts';
import * as passwords from './passwords.ts';
import { accountRoutes } from './routes.ts';
import { SESSION_MS } from './session.ts';
import { MAX_EVENTS } from './activity.ts';
import { securityHeaders } from '../headers.ts';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

let http: HttpServer;
let io: Server;
let rooms: RoomManager;
let accounts: Accounts;
let url: string;
let clock: number;
const clients: ClientSocket[] = [];
const logged: unknown[][] = [];

async function start(on = true, proxy: number | false = false) {
  const app = express();
  app.set('trust proxy', proxy);
  http = createServer(app);
  io = new Server(http);
  rooms = new RoomManager(io as any);
  accounts = on
    ? new Accounts(openDatabase(':memory:'), io, { ownerName: 'harper', ownerPassword: 'owner-password', secret: 'test-secret', activityDays: 365 }, () => clock)
    : (null as unknown as Accounts);
  registerSockets(io as any, rooms, accounts);
  app.use(securityHeaders);
  app.use('/api', accountRoutes(accounts));
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
}
async function stop() {
  for (const c of clients.splice(0)) c.disconnect();
  for (const r of rooms.rooms.values()) r.dispose();
  await io.close();
}

beforeEach(async () => {
  clock = 1_800_000_000_000;
  logged.length = 0;
  for (const m of ['log', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation((...a) => void logged.push(a));
  await start();
});
afterEach(async () => {
  await stop();
  vi.restoreAllMocks();
});

/** A browser: keeps its cookie, and sends what a browser would. */
class Browser {
  cookie = '';
  constructor(readonly headers: Record<string, string> = {}) {}

  async call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(`${url}/api${path}`, {
      method,
      headers: { Origin: url, ...(this.cookie && { Cookie: this.cookie }), ...(body !== undefined && { 'Content-Type': 'application/json' }), ...this.headers, ...headers },
      body: typeof body === 'string' ? body : body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = /Expires=Thu, 01 Jan 1970/.test(set) ? '' : set.split(';')[0];
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, set, headers: res.headers };
  }
  get = (path: string) => this.call('GET', path);
  post = (path: string, body?: unknown) => this.call('POST', path, body);

  signIn = (username: string, password: string) => this.post('/login', { username, password });
  async me() {
    return (await this.get('/session')).body.user;
  }

  /** A page of this browser: a live socket, with the cookie it has now. */
  async open(headers: Record<string, string> = {}, token = `${Math.random()}`.padEnd(24, 'x')) {
    const s = connect(url, { transports: ['websocket'], forceNew: true, reconnection: false, extraHeaders: { Origin: url, Cookie: this.cookie, ...headers } });
    clients.push(s);
    const page = {
      s,
      token,
      id: playerIdFromToken(token),
      view: null as RoomView | null,
      changed: 0,
      kicked: [] as { blocked: boolean }[],
      /** Everything the server ever sent. */
      seen: [] as unknown[],
      ack: (ev: string, ...args: unknown[]) => s.timeout(2000).emitWithAck(ev, ...args),
      join: (code: string, name: string) => s.timeout(2000).emitWithAck('room:join', { code, name, token }),
      /** What the server thinks this socket is signed in to. */
      account: () => accounts.accountOf(io.sockets.sockets.get(s.id!)!)?.username ?? null,
      follow: async () => {
        const { body } = await this.post('/account/ticket');
        return s.timeout(2000).emitWithAck('account:attach', { ticket: body.ticket });
      },
    };
    s.onAny((...a) => page.seen.push(a));
    s.on('room:state', (v) => (page.view = v));
    s.on('account:changed', () => page.changed++);
    s.on('room:kicked', (p) => page.kicked.push(p));
    await new Promise<void>((r) => s.on('connect', () => r()));
    return page;
  }
}

const until = (cond: () => unknown) => vi.waitFor(() => expect(cond()).toBeTruthy(), { timeout: 2000, interval: 5 });

async function owner() {
  const b = new Browser();
  expect((await b.signIn('harper', 'owner-password')).status).toBe(200);
  return b;
}
/** A member's browser, made through an invite. */
async function member(username = 'sam', password = 'sams-password') {
  const { body } = await (await owner()).post('/admin/invites', {});
  const b = new Browser();
  expect((await b.post('/invites/accept', { token: body.token, username, password })).status).toBe(200);
  return b;
}
const idOf = async (o: Browser, username: string) => ((await o.get('/admin/users')).body as AdminUser[]).find((u) => u.username === username)!.id;
const activity = async (o: Browser, query = '') => (await o.get(`/admin/activity${query}`)).body as { events: ActivityEvent[]; more: boolean };

async function roomWith(...pages: Awaited<ReturnType<Browser['open']>>[]) {
  const { code } = await pages[0].ack('room:create', { name: 'P0', token: pages[0].token });
  for (const [i, p] of pages.entries()) if (i) expect(await p.join(code, `P${i}`)).toEqual({ ok: true });
  await until(() => pages.every((p) => p.view?.players.length === pages.length));
  return { code: code as string, room: rooms.get(code)! };
}

describe('without accounts', () => {
  beforeEach(async () => {
    await stop();
    await start(false);
  });

  it('says so, and every other route refuses', async () => {
    const b = new Browser();
    expect((await b.get('/session')).body).toEqual({ accounts: false, signUps: false, user: null });
    for (const [method, path] of [
      ['POST', '/login'],
      ['POST', '/logout'],
      ['POST', '/signup'],
      ['GET', '/account'],
      ['POST', '/account/ticket'],
      ['POST', '/invites/check'],
      ['POST', '/invites/accept'],
      ['POST', '/resets/check'],
      ['POST', '/resets/use'],
      ['GET', '/admin/users'],
      ['POST', '/admin/invites'],
    ]) {
      expect(await b.call(method, path), path).toMatchObject({ status: 404, body: { error: 'accounts_off' } });
    }
  });

  it('rooms work, and a socket can’t sign in', async () => {
    const page = await new Browser({}).open({ Cookie: 'buddies_session=junk' });
    await roomWith(page);
    expect(await page.ack('account:attach', { ticket: 'x' })).toMatchObject({ ok: false });
  });
});

describe('signing in', () => {
  it('sets a cookie that scripts and other sites don’t get, and that’s Secure over HTTPS', async () => {
    const b = new Browser();
    expect((await b.get('/session')).body).toEqual({ accounts: true, signUps: false, user: null });
    const r = await b.signIn(' HARPER ', 'owner-password');
    expect(r.body).toEqual({ user: { username: 'harper', owner: true } });
    expect(r.set).toMatch(/^buddies_session=b1\.owner\./);
    expect(r.set).toMatch(/; Path=\/;.*HttpOnly.*SameSite=Lax/);
    expect(r.set).not.toContain('Secure');
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(await b.me()).toEqual({ username: 'harper', owner: true });
    const host = new URL(url).host;
    expect((await new Browser({ Origin: `https://${host}` }).signIn('harper', 'owner-password')).set).toContain('; Secure');
  });

  it('a wrong password and an unknown username look the same, and take the same work', async () => {
    const verify = vi.spyOn(passwords, 'verifyPassword');
    const b = new Browser();
    const wrong = await b.signIn('harper', 'nope');
    const unknown = await b.signIn('nobody', 'nope');
    expect(wrong.body).toEqual({ error: 'wrong_login' });
    expect([unknown.status, unknown.body]).toEqual([wrong.status, wrong.body]);
    expect(verify).toHaveBeenCalledTimes(2);
    expect(b.cookie).toBe('');
    expect((await b.post('/login', { username: { $ne: 1 }, password: ['x'] })).status).toBe(401);
    expect((await b.post('/login')).status).toBe(401);
  });

  it('is limited per address; good sign-ins don’t count, and don’t reset the count', async () => {
    const b = new Browser();
    for (let i = 0; i < 12; i++) expect((await b.signIn('harper', 'owner-password')).status).toBe(200);
    for (let i = 0; i < 5; i++) await b.signIn('harper', 'nope');
    await b.signIn('harper', 'owner-password');
    for (let i = 0; i < 5; i++) expect((await b.signIn('harper', 'nope')).status).toBe(401);
    const blocked = await b.signIn('harper', 'owner-password');
    expect(blocked).toMatchObject({ status: 429, body: { error: 'rate_limited', retryAfter: 600 } });
    expect(blocked.headers.get('retry-after')).toBe('600');
    await b.signIn('harper', 'nope');
    clock += 10 * MIN;
    expect((await b.signIn('harper', 'owner-password')).status).toBe(200);
    // The lockout is logged once.
    expect((await activity(b, '?kinds=login.locked')).events).toHaveLength(1);
  });

  it('parallel guesses can’t slip past the limit', async () => {
    const b = new Browser();
    const all = await Promise.all(Array.from({ length: 25 }, () => b.signIn('harper', 'nope')));
    expect(all.filter((r) => r.status === 401)).toHaveLength(10);
  });

  it('believes X-Forwarded-For only from a trusted proxy, and only what the proxy added', async () => {
    const from = (xff: string) => new Browser({ 'X-Forwarded-For': xff }).signIn('harper', 'nope');
    for (let i = 0; i < 10; i++) await from(`203.0.113.${i}`);
    expect((await from('203.0.113.99')).status).toBe(429);
    await stop();
    await start(true, 1);
    // The visitor makes up the first address; the proxy adds the real one.
    for (let i = 0; i < 10; i++) expect((await from(`198.51.100.${i}, 203.0.113.7`)).status).toBe(401);
    expect((await from('198.51.100.99, 203.0.113.7')).status).toBe(429);
    expect((await from('203.0.113.8')).status).toBe(401);
    const o = new Browser({ 'X-Forwarded-Proto': 'https' });
    expect((await o.signIn('harper', 'owner-password')).set).toContain('; Secure');
    expect((await activity(o, '?kinds=login.failed')).events[0].ip).toBe('203.0.113.8');
  });

  it('refuses if the account changed while the password was being checked', async () => {
    const o = await owner();
    await member('sam');
    const id = await idOf(o, 'sam');
    /** Sign in, with something happening after the account was read and before the answer. */
    const during = async (act: () => Promise<unknown>) => {
      const real = passwords.verifyPassword;
      vi.spyOn(passwords, 'verifyPassword').mockImplementationOnce(async (p, h) => {
        await act();
        return real(p, h);
      });
      const b = new Browser();
      const r = await b.signIn('sam', 'sams-password');
      expect(b.cookie).toBe('');
      return r;
    };
    expect(await during(() => o.call('PATCH', `/admin/users/${id}`, { disabled: true }))).toMatchObject({ status: 403, body: { error: 'disabled' } });
    await o.call('PATCH', `/admin/users/${id}`, { disabled: false });
    const { body } = await o.post(`/admin/users/${id}/reset`);
    expect(await during(() => new Browser().post('/resets/use', { token: body.token, password: 'new-password' }))).toMatchObject({ status: 401, body: { error: 'wrong_login' } });
    accounts.db.prepare('UPDATE users SET passwordHash = ? WHERE id = ?').run(await passwords.hashPassword('sams-password'), id);
    expect(await during(() => o.call('DELETE', `/admin/users/${id}`))).toMatchObject({ status: 401, body: { error: 'wrong_login' } });
    expect((await activity(o, '?kinds=login.ok')).events.map((e) => e.actor)).toEqual(['harper', 'harper']);
  });

  it('is limited per account when it works, too', async () => {
    const b = new Browser();
    for (let i = 0; i < 30; i++) expect((await b.signIn('harper', 'owner-password')).status).toBe(200);
    expect(await new Browser().signIn('harper', 'owner-password')).toMatchObject({ status: 429, body: { error: 'rate_limited' } });
    clock += 10 * MIN;
    expect((await b.signIn('harper', 'owner-password')).status).toBe(200);
  });

  it('says it is busy when too many passwords wait to be checked, and doesn’t count that as wrong', async () => {
    const b = new Browser();
    const verify = vi.spyOn(passwords, 'verifyPassword').mockRejectedValue(new passwords.Busy());
    for (let i = 0; i < 12; i++) {
      const r = await b.signIn('harper', 'owner-password');
      expect(r).toMatchObject({ status: 503, body: { error: 'busy' } });
      expect(r.headers.get('retry-after')).toBe('5');
    }
    verify.mockRestore();
    expect((await b.signIn('harper', 'owner-password')).status).toBe(200);
  });

  it('signing out ends that session for good, even for a copy of its cookie', async () => {
    const b = await owner();
    const copy = new Browser();
    copy.cookie = b.cookie;
    const other = await owner();
    expect((await b.post('/logout')).status).toBe(200);
    expect(b.cookie).toBe('');
    expect(await copy.me()).toBeNull();
    expect(await other.me()).not.toBeNull();
    // Fine as a guest too.
    expect((await b.post('/logout')).status).toBe(200);
    clock += SESSION_MS;
    accounts.prune();
    expect(accounts.db.prepare('SELECT COUNT(*) AS n FROM ended_sessions').get()!.n).toBe(0);
    expect(await other.me()).toBeNull();
  });

  it('signing in to another account ends the browser’s earlier session', async () => {
    const b = await owner();
    const copy = new Browser();
    copy.cookie = b.cookie;
    await member('sam');
    await b.signIn('sam', 'sams-password');
    expect(await b.me()).toEqual({ username: 'sam', owner: false });
    expect(await copy.me()).toBeNull();
  });
});

describe('open sign-up', () => {
  const join = (username: string, password = 'sams-password', b = new Browser()) => b.post('/signup', { username, password });
  const open = (o: Browser, signUps: unknown = true) => o.call('PATCH', '/admin/settings', { signUps });

  it('is closed until the owner opens it, and can be closed again', async () => {
    expect(await join('sam')).toMatchObject({ status: 403, body: { error: 'signups_closed' } });
    const o = await owner();
    expect((await o.get('/admin/settings')).body).toEqual({ signUps: false });
    expect((await open(o, 'yes')).status).toBe(400);
    expect((await open(o)).body).toEqual({ signUps: true });
    await open(o);
    const b = new Browser();
    expect((await b.get('/session')).body.signUps).toBe(true);
    expect((await join('sam', undefined, b)).body).toEqual({ user: { username: 'sam', owner: false } });
    expect(await b.me()).toEqual({ username: 'sam', owner: false });
    expect(await open(b, false)).toMatchObject({ status: 403, body: { error: 'owner_only' } });
    await open(o, false);
    expect((await join('zoe')).status).toBe(403);
    // Those who joined stay.
    expect(await b.me()).not.toBeNull();
    const { events } = await activity(o, '?kinds=user.joined,signups.opened,signups.closed');
    expect(events.map((e) => [e.kind, e.actor])).toEqual([
      ['signups.closed', 'harper'],
      ['user.joined', 'sam'],
      ['signups.opened', 'harper'],
    ]);
  });

  it('checks the name and password, and limits looking up names', async () => {
    await open(await owner());
    expect((await join('x')).body).toEqual({ error: 'bad_username' });
    expect((await join('sam', 'short')).body).toEqual({ error: 'bad_password' });
    for (let i = 0; i < 20; i++) expect(await join('HARPER')).toMatchObject({ status: 409, body: { error: 'taken' } });
    expect((await join('harper')).status).toBe(429);
  });

  it('makes only so many accounts per address, not counting when it was too busy', async () => {
    await open(await owner());
    const hash = vi.spyOn(passwords, 'hashPassword').mockRejectedValueOnce(new passwords.Busy());
    expect((await join('sam')).status).toBe(503);
    hash.mockResolvedValue('not-a-real-hash');
    for (let i = 0; i < 10; i++) expect((await join(`sam${i}`)).status).toBe(200);
    expect(await join('sam')).toMatchObject({ status: 429, body: { retryAfter: 3600 } });
    clock += 60 * MIN;
    expect((await join('sam')).status).toBe(200);
  });

  it('looks again after hashing: closed or taken meanwhile', async () => {
    const o = await owner();
    await open(o);
    const during = (act: () => Promise<unknown>) =>
      vi.spyOn(passwords, 'hashPassword').mockImplementationOnce(async () => {
        await act();
        return 'not-a-real-hash';
      });
    during(() => join('sam'));
    expect((await join('sam')).body).toEqual({ error: 'taken' });
    during(() => open(o, false));
    expect((await join('zoe')).body).toEqual({ error: 'signups_closed' });
  });
});

describe('inviting someone in a room', () => {
  it('only the owner sees who is a guest, and the guest they ask joins without leaving', async () => {
    const o = await owner();
    const guest = new Browser();
    const [host, own, pat] = [await new Browser().open(), await o.open(), await guest.open()];
    // The owner of the server isn't the room's host.
    await roomWith(host, own, pat);
    await until(() => own.view?.guests?.length === 2);
    expect(own.view!.guests).toEqual([host.id, pat.id]);
    expect(host.view).not.toHaveProperty('guests');

    const offers: { by: string; token: string }[] = [];
    pat.s.on('account:offered', (p) => offers.push(p));
    expect(await host.ack('account:offer', { playerId: pat.id })).toMatchObject({ ok: false });
    expect(await own.ack('account:offer', { playerId: 'nobody' })).toMatchObject({ ok: false });
    expect(await own.ack('account:offer')).toMatchObject({ ok: false });
    // Asking twice doesn't make two invites.
    for (let i = 0; i < 2; i++) expect(await own.ack('account:offer', { playerId: pat.id })).toEqual({ ok: true });
    await until(() => offers.length === 2);
    expect(offers[0]).toEqual({ by: 'P1', token: offers[1].token });
    expect((await o.get('/admin/invites')).body).toMatchObject([{ note: 'P2', expiresAt: clock + DAY, usedAt: null }]);
    expect(JSON.stringify([host.seen, logged])).not.toContain(offers[0].token);

    expect((await guest.post('/invites/accept', { token: offers[0].token, username: 'pat', password: 'pats-password' })).status).toBe(200);
    expect(await pat.follow()).toEqual({ ok: true });
    await until(() => own.view?.guests?.length === 1);
    expect(pat.view!.players).toHaveLength(3);
    expect(pat.view).not.toHaveProperty('guests');
    expect(await own.ack('account:offer', { playerId: pat.id })).toMatchObject({ ok: false, error: 'They already have an account' });
  });

  it('a revoked invite is replaced, and signing out takes the list away', async () => {
    const o = await owner();
    const [own, pat] = [await o.open(), await new Browser().open()];
    await roomWith(own, pat);
    const offers: { token: string }[] = [];
    pat.s.on('account:offered', (p) => offers.push(p));
    await own.ack('account:offer', { playerId: pat.id });
    const [{ id }] = (await o.get('/admin/invites')).body as AdminInvite[];
    await o.call('DELETE', `/admin/invites/${id}`);
    await own.ack('account:offer', { playerId: pat.id });
    await until(() => offers.length === 2);
    expect(offers[1].token).not.toBe(offers[0].token);
    await o.post('/logout');
    await until(() => own.view && !own.view.guests);
    expect(await own.ack('account:offer', { playerId: pat.id })).toMatchObject({ ok: false });
  });
});

describe('requests from other sites', () => {
  it('can’t change anything', async () => {
    const o = await owner();
    const evil = { Origin: 'https://evil.example' };
    for (const [method, path, body] of [
      ['POST', '/login', { username: 'harper', password: 'owner-password' }],
      ['POST', '/logout'],
      ['POST', '/signup', { username: 'sam', password: 'sams-password' }],
      ['POST', '/account/ticket'],
      ['POST', '/account/sign-out-others'],
      ['POST', '/admin/invites', {}],
      ['DELETE', '/admin/invites/1'],
    ] as const) {
      expect(await o.call(method, path, body, evil), path).toMatchObject({ status: 403, body: { error: 'cross_site' } });
    }
    expect(await o.me()).not.toBeNull();
  });

  it('open sockets as a guest: the cookie doesn’t count', async () => {
    const o = await owner();
    expect((await o.open()).account()).toBe('harper');
    expect((await o.open({ Origin: 'https://evil.example' })).account()).toBeNull();
  });

  it('broken and oversized bodies are refused quietly', async () => {
    const b = new Browser();
    expect(await b.call('POST', '/login', '{"username":')).toMatchObject({ status: 400, body: { error: 'bad_request' } });
    expect(await b.post('/login', { username: 'x'.repeat(20_000) })).toMatchObject({ status: 413 });
    expect(logged).toEqual([]);
  });

  it('an unexpected error is a 500 without details', async () => {
    vi.spyOn(accounts, 'checkPassword').mockRejectedValue(new Error('secret detail'));
    expect(await new Browser().signIn('a', 'b')).toMatchObject({ status: 500, body: { error: 'server_error' } });
  });
});

describe('live sockets', () => {
  it('sign in and out in the middle of a game, keeping room and seat', async () => {
    await member('sam');
    const b = new Browser();
    const a = await b.open();
    const c = await new Browser().open();
    const { room } = await roomWith(a, c);
    room.select('tictactoe', {});
    await room.start();
    const seats = [...room.game!.seats];

    await b.signIn('sam', 'sams-password');
    expect(a.account()).toBeNull();
    expect(await a.follow()).toEqual({ ok: true });
    expect(a.account()).toBe('sam');

    await b.post('/logout');
    expect(a.account()).toBeNull();
    await until(() => a.changed);
    expect(room.status).toBe('playing');
    expect(room.game!.seats).toEqual(seats);
    expect(room.players.get(a.id)).toMatchObject({ connected: true });
    expect(room.hostId).toBe(a.id);
  });

  it('tickets work once, for a short while, and only for a session that still counts', async () => {
    const b = await member();
    const page = await new Browser().open();
    const ticket = async () => (await b.post('/account/ticket')).body.ticket as string;
    const attach = (t: unknown) => page.ack('account:attach', { ticket: t });
    const used = await ticket();
    expect(await attach(used)).toEqual({ ok: true });
    expect(await attach(used)).toMatchObject({ ok: false });
    const late = await ticket();
    clock += 31_000;
    expect(await attach(late)).toMatchObject({ ok: false });
    const dead = await ticket();
    await b.post('/logout');
    expect(await attach(dead)).toMatchObject({ ok: false });
    for (const junk of [undefined, 5, 'nope', {}]) expect(await attach(junk)).toMatchObject({ ok: false });
    expect(await page.ack('account:attach')).toMatchObject({ ok: false });
    expect(page.account()).toBeNull();
    expect((await new Browser().post('/account/ticket')).status).toBe(401);
  });

  it('a session that expires while connected stops counting', async () => {
    const page = await (await member()).open();
    expect(page.account()).toBe('sam');
    clock += SESSION_MS;
    expect(page.account()).toBeNull();
    accounts.prune();
    await until(() => page.changed === 1);
  });

  it('online and last seen follow the sockets', async () => {
    const o = await owner();
    const sam = async () => ((await o.get('/admin/users')).body as AdminUser[]).find((u) => u.username === 'sam')!;
    const page = await (await member()).open();
    clock += MIN;
    expect(await sam()).toMatchObject({ online: true, lastSeenAt: clock });
    page.s.disconnect();
    await vi.waitFor(async () => expect(await sam()).toMatchObject({ online: false }));
    const left = clock;
    clock += 5 * MIN;
    expect(await sam()).toMatchObject({ lastSeenAt: left });
  });
});

describe('invites', () => {
  it('make one account each, and sign it in', async () => {
    const o = await owner();
    const { body: link } = await o.post('/admin/invites', { note: ' Sam ' });
    expect(link).toEqual({ token: expect.stringMatching(/^[\w-]{32}$/), expiresAt: clock + 7 * DAY });
    const b = new Browser();
    expect(await b.post('/invites/check', { token: link.token })).toMatchObject({ status: 200, body: { ok: true } });
    const accept = (username: unknown, password: unknown) => b.post('/invites/accept', { token: link.token, username, password });
    expect((await accept('a b', 'sams-password')).body).toEqual({ error: 'bad_username' });
    expect((await accept('sam', 'short')).body).toEqual({ error: 'bad_password' });
    expect((await accept('Harper', 'sams-password')).body).toEqual({ error: 'taken' });
    expect((await accept('sam', 'sams-password')).body).toEqual({ user: { username: 'sam', owner: false } });
    expect(await b.me()).toEqual({ username: 'sam', owner: false });
    expect(await accept('sam2', 'sams-password')).toMatchObject({ status: 410, body: { error: 'used' } });
    const [invite] = (await o.get('/admin/invites')).body as AdminInvite[];
    expect(invite).toMatchObject({ note: 'Sam', usedBy: 'sam', usedAt: clock });
  });

  it('two people with the same link, or the same name, at the same moment: one wins', async () => {
    const o = await owner();
    const link = async () => (await o.post('/admin/invites', {})).body.token;
    const accept = (t: string, username: string) => new Browser().post('/invites/accept', { token: t, username, password: 'a-password' });
    const one = await link();
    const same = await Promise.all([accept(one, 'ann'), accept(one, 'bob')]);
    expect(same.map((r) => r.status).sort()).toEqual([200, 410]);
    const names = await Promise.all([accept(await link(), 'cat'), accept(await link(), 'CAT')]);
    expect(names.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it('expire, can be revoked while unused, and refuse a bad length', async () => {
    const o = await owner();
    for (const days of [0, 31, 1.5, '7', null]) {
      const r = await o.post('/admin/invites', { days });
      expect(r.status, String(days)).toBe(days === null ? 200 : 400);
    }
    const { body: short } = await o.post('/admin/invites', { days: 1 });
    const { body: gone } = await o.post('/admin/invites', { days: 30, note: 'Mo' });
    const list = async () => (await o.get('/admin/invites')).body as AdminInvite[];
    const id = (await list()).find((i) => i.note === 'Mo')!.id;
    expect((await o.call('DELETE', `/admin/invites/${id}`)).status).toBe(200);
    expect((await o.call('DELETE', `/admin/invites/${id}`)).status).toBe(404);
    expect((await o.call('DELETE', '/admin/invites/x')).status).toBe(404);
    const b = new Browser();
    expect(await b.post('/invites/check', { token: gone.token })).toMatchObject({ status: 404, body: { error: 'not_found' } });
    clock += DAY;
    expect(await b.post('/invites/check', { token: short.token })).toMatchObject({ status: 410, body: { error: 'expired' } });
    expect((await b.post('/invites/accept', { token: short.token, username: 'sam', password: 'sams-password' })).status).toBe(410);
  });

  it('guessing links, or probing names with one, is limited', async () => {
    const o = await owner();
    const { body } = await o.post('/admin/invites', {});
    const { body: reset } = await (await member()).post('/account/ticket');
    expect(reset).toBeTruthy();
    const b = new Browser();
    for (let i = 0; i < 10; i++) expect((await b.post('/invites/check', { token: `guess${i}` })).status).toBe(404);
    for (let i = 0; i < 5; i++) expect((await b.post('/resets/check', { token: `guess${i}` })).status).toBe(404);
    for (let i = 0; i < 5; i++) expect((await b.post('/invites/accept', { token: body.token, username: 'harper', password: 'a-password' })).status).toBe(409);
    for (const p of ['/invites/check', '/invites/accept', '/resets/check', '/resets/use']) expect((await b.post(p, { token: body.token })).status).toBe(429);
    clock += 10 * MIN;
    expect((await b.post('/invites/check', { token: body.token })).status).toBe(200);
  });
});

describe('passwords sent with a good link', () => {
  it('are limited per address', async () => {
    const o = await owner();
    const b = new Browser();
    for (let i = 0; i < 20; i++) {
      const { body } = await o.post('/admin/invites', {});
      expect((await b.post('/invites/accept', { token: body.token, username: `user${i}`, password: 'a-password' })).status).toBe(200);
    }
    const { body } = await o.post('/admin/invites', {});
    const accept = () => b.post('/invites/accept', { token: body.token, username: 'user-last', password: 'a-password' });
    expect((await accept()).status).toBe(429);
    const { body: reset } = await o.post(`/admin/users/${await idOf(o, 'user0')}/reset`);
    expect((await b.post('/resets/use', { token: reset.token, password: 'new-password' })).status).toBe(429);
    clock += 10 * MIN;
    expect((await accept()).status).toBe(200);
  });

  it('a missing or odd token is just an unknown link', async () => {
    for (const p of ['/invites/check', '/invites/accept', '/resets/check', '/resets/use'])
      for (const body of [undefined, {}, { token: { $ne: 1 } }]) expect((await new Browser().post(p, body)).status).toBe(404);
  });
});

describe('your own account', () => {
  it('shows who you are, to you only', async () => {
    const b = await member();
    expect((await b.get('/account')).body).toEqual({ username: 'sam', owner: false, createdAt: clock });
    expect((await new Browser().get('/account')).status).toBe(401);
  });

  it('changing the password signs out other devices, not this one, nor its open pages', async () => {
    const b = await member();
    const page = await b.open();
    const other = new Browser();
    await other.signIn('sam', 'sams-password');
    const otherPage = await other.open();
    const change = (current: unknown, next: unknown) => b.post('/account/password', { current, next });
    expect(await change('sams-password', 'short')).toMatchObject({ status: 400, body: { error: 'bad_password' } });
    expect(await change('nope', 'new-password')).toMatchObject({ status: 401, body: { error: 'wrong_password' } });
    const { body: link } = await (await owner()).post(`/admin/users/${await idOf(await owner(), 'sam')}/reset`);
    expect((await change('sams-password', 'new-password')).status).toBe(200);

    expect(await b.me()).toMatchObject({ username: 'sam' });
    expect(page.account()).toBe('sam');
    expect(page.changed).toBe(0);
    expect(await other.me()).toBeNull();
    expect(otherPage.account()).toBeNull();
    await until(() => otherPage.changed);
    expect((await other.signIn('sam', 'sams-password')).status).toBe(401);
    expect((await other.signIn('sam', 'new-password')).status).toBe(200);
    // An earlier reset link can't undo it.
    expect((await other.post('/resets/check', { token: link.token })).status).toBe(404);
  });

  it('password guesses are limited per account, wherever they come from', async () => {
    await stop();
    await start(true, 1);
    const b = await member();
    let i = 0;
    const guess = (current: string) => b.call('POST', '/account/password', { current, next: 'new-password' }, { 'X-Forwarded-For': `203.0.113.${i++}` });
    for (let n = 0; n < 10; n++) expect((await guess('nope')).status).toBe(401);
    expect((await guess('sams-password')).status).toBe(429);
  });

  it('a password change that finishes after you were signed out doesn’t happen', async () => {
    const b = await member();
    const o = await owner();
    const id = await idOf(o, 'sam');
    const real = passwords.hashPassword;
    vi.spyOn(passwords, 'hashPassword').mockImplementationOnce(async (p) => {
      await o.post(`/admin/users/${id}/sign-out`);
      return real(p);
    });
    expect(await b.post('/account/password', { current: 'sams-password', next: 'new-password' })).toMatchObject({ status: 401, body: { error: 'signed_out' } });
    expect((await b.signIn('sam', 'sams-password')).status).toBe(200);
  });

  it('the owner’s password is only changed in the settings', async () => {
    expect(await (await owner()).post('/account/password', { current: 'owner-password', next: 'new-password' })).toMatchObject({ status: 409, body: { error: 'owner' } });
    expect((await new Browser().post('/account/password')).status).toBe(401);
  });

  it('sign out other devices', async () => {
    const b = await owner();
    const page = await b.open();
    const other = await owner();
    expect((await b.post('/account/sign-out-others')).status).toBe(200);
    expect(await other.me()).toBeNull();
    expect(await b.me()).toMatchObject({ owner: true });
    expect(page.account()).toBe('harper');
    expect((await new Browser().post('/account/sign-out-others')).status).toBe(401);
  });

  it('things a member can repeat are limited, and can’t push admin actions out of the log', async () => {
    const o = await owner();
    const b = await member();
    for (let i = 0; i < 10; i++) expect((await b.post('/account/sign-out-others')).status).toBe(200);
    expect((await b.post('/account/sign-out-others')).status).toBe(429);
    expect(await b.me()).not.toBeNull();
    let current = 'sams-password';
    for (let i = 0; i < 10; i++) {
      expect((await b.post('/account/password', { current, next: `password-${i}` })).status).toBe(200);
      current = `password-${i}`;
    }
    expect((await b.post('/account/password', { current, next: 'password-x' })).status).toBe(429);

    for (let i = 0; i < MAX_EVENTS + 50; i++) for (const kind of ['user.signedOutOthers', 'login.ok', 'login.failed'] as const) accounts.log({ kind });
    accounts.prune();
    expect(accounts.db.prepare("SELECT COUNT(*) AS n FROM activity WHERE kind = 'login.ok'").get()!.n).toBe(MAX_EVENTS);
    expect((await activity(o, '?kinds=invite.created,invite.used,user.passwordChanged')).events).toHaveLength(12);
  });
});

describe('reset links', () => {
  it('set a new password once, and end every session', async () => {
    const b = await member();
    const page = await b.open();
    const o = await owner();
    const id = await idOf(o, 'sam');
    const { body: first } = await o.post(`/admin/users/${id}/reset`);
    const { body: link } = await o.post(`/admin/users/${id}/reset`);
    expect(link.expiresAt).toBe(clock + DAY);
    const v = new Browser();
    expect((await v.post('/resets/check', { token: first.token })).status).toBe(404);
    expect((await v.post('/resets/check', { token: link.token })).body).toEqual({ username: 'sam' });
    expect((await v.post('/resets/use', { token: link.token, password: 'short' })).status).toBe(400);
    const both = await Promise.all([v.post('/resets/use', { token: link.token, password: 'new-password' }), v.post('/resets/use', { token: link.token, password: 'new-password' })]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 410]);
    expect(await v.post('/resets/check', { token: link.token })).toMatchObject({ status: 410, body: { error: 'used' } });
    expect((await v.post('/resets/use', { token: link.token, password: 'new-password' })).status).toBe(410);
    expect(await b.me()).toBeNull();
    expect(page.account()).toBeNull();
    expect((await v.signIn('sam', 'new-password')).status).toBe(200);
  });

  it('expire', async () => {
    await member();
    const o = await owner();
    const { body } = await o.post(`/admin/users/${await idOf(o, 'sam')}/reset`);
    clock += DAY;
    expect((await new Browser().post('/resets/check', { token: body.token })).body).toEqual({ error: 'expired' });
  });
});

describe('when the database fails', () => {
  /** Everything throws from now on, as with a disk error; `heal` undoes it. */
  const breakDb = (only?: RegExp) => {
    const real = accounts.db.prepare.bind(accounts.db);
    const spy = vi.spyOn(accounts.db, 'prepare').mockImplementation((sql) => {
      if (!only || only.test(sql)) throw new Error('database or disk is full');
      return real(sql);
    });
    return { heal: () => spy.mockRestore() };
  };

  it('games go on: people connect as guests, and leaving leaves nobody behind', async () => {
    const b = await member();
    const page = await b.open();
    const host = await new Browser().open();
    const { code, room } = await roomWith(host, page);
    const db = breakDb();
    // Fails closed.
    expect(page.account()).toBeNull();
    const late = await b.open();
    expect(late.account()).toBeNull();
    expect(await late.join(code, 'Late')).toEqual({ ok: true });
    page.s.disconnect();
    await until(() => room.players.get(page.id)!.connected === false);
    await until(() => host.view!.players.find((p) => p.id === page.id)!.connected === false);
    expect(await host.ack('account:attach', { ticket: 'x' })).toMatchObject({ ok: false });
    accounts.prune();
    expect((await b.get('/account')).body).toEqual({ error: 'server_error' });
    expect((await new Browser().signIn('sam', 'sams-password')).status).toBe(500);
    db.heal();
    expect((await b.open()).account()).toBe('sam');
  });

  it('a session survives it: nobody is signed out by an hourly check that failed', async () => {
    const page = await (await member()).open();
    const db = breakDb();
    accounts.prune();
    accounts.recheck();
    expect(page.account()).toBeNull();
    db.heal();
    expect(page.account()).toBe('sam');
    expect(page.changed).toBe(0);
  });

  it('also ends what someone’s account was good for on a connection that’s gone', async () => {
    const page = await (await member()).open();
    const socket = io.sockets.sockets.get(page.s.id!)!;
    page.s.disconnect();
    await until(() => !io.sockets.sockets.has(socket.id));
    accounts.awaySockets = () => [socket];
    const changed = vi.spyOn(accounts, 'onSocketAccount');
    accounts.recheck();
    expect(changed).not.toHaveBeenCalled();
    accounts.db.exec('UPDATE users SET disabled = 1');
    accounts.recheck();
    expect(changed).toHaveBeenCalledExactlyOnceWith(socket, null);
  });

  it('a session that runs out ends within seconds, also for a page that’s away', async () => {
    const [b, o] = [await member(), await owner()];
    const [page, away] = [await b.open(), await b.open()];
    const gone = io.sockets.sockets.get(away.s.id!)!;
    away.s.disconnect();
    await until(() => !io.sockets.sockets.has(gone.id));
    accounts.awaySockets = () => [gone];
    const changed = vi.spyOn(accounts, 'onSocketAccount');
    const recheck = vi.spyOn(accounts, 'recheck');
    clock += 29 * DAY;
    accounts.expire();
    expect(recheck).not.toHaveBeenCalled();
    clock += DAY;
    accounts.expire();
    expect(changed.mock.calls.map(([, account]) => account)).toEqual([null, null]);
    await until(() => page.changed);
    accounts.expire();
    expect(recheck).toHaveBeenCalledOnce();
    void o;
  });

  it('when only writing fails (a full disk, a lock), signing in still works', async () => {
    const b = await member();
    const db = breakDb(/^(INSERT|UPDATE|DELETE)/);
    const page = await b.open();
    expect(page.account()).toBe('sam');
    const attempts = () => vi.mocked(accounts.db.prepare).mock.calls.filter(([sql]) => sql.includes('lastSeenAt =')).length;
    // Doesn't keep trying: each attempt may have to wait for the lock.
    const tried = attempts();
    await b.open();
    expect(attempts()).toBe(tried);
    clock += 10_000;
    await b.open();
    expect(attempts()).toBe(tried + 1);
    expect((await new Browser().signIn('sam', 'sams-password')).status).toBe(200);
    // Signing out can't be recorded, so it doesn't pretend to have worked.
    expect(await b.post('/logout')).toMatchObject({ status: 500, set: null });
    expect(await b.me()).not.toBeNull();
    db.heal();
  });

  it('a room that can’t take the news doesn’t stop the others', async () => {
    const o = await owner();
    const b = await member();
    const [one, two] = [await b.open(), await b.open()];
    const told = vi.fn(() => {
      throw new Error('no');
    });
    accounts.onSocketAccount = told;
    expect((await o.post(`/admin/users/${await idOf(o, 'sam')}/sign-out`)).status).toBe(200);
    expect(told).toHaveBeenCalledTimes(2);
    await until(() => one.changed && two.changed);
  });
});

it('every answer says not to frame us, and to keep addresses to ourselves', async () => {
  const { headers } = await new Browser().get('/session');
  expect(headers.get('content-security-policy')).toBe("frame-ancestors 'none'");
  expect(headers.get('referrer-policy')).toBe('no-referrer');
});

describe('the admin API', () => {
  const ROUTES = [
    ['GET', '/admin/users'],
    ['PATCH', '/admin/users/owner'],
    ['DELETE', '/admin/users/owner'],
    ['POST', '/admin/users/owner/sign-out'],
    ['POST', '/admin/users/owner/reset'],
    ['GET', '/admin/invites'],
    ['POST', '/admin/invites'],
    ['DELETE', '/admin/invites/1'],
    ['GET', '/admin/activity'],
    ['GET', '/admin/anything'],
  ];
  it('refuses guests, members and forged cookies on every route', async () => {
    const sam = await member();
    const forged = new Browser();
    forged.cookie = sam.cookie.replace(/b1\.[^.]+/, 'b1.owner');
    for (const [method, path] of ROUTES) {
      expect(await new Browser().call(method, path), path).toMatchObject({ status: 401, body: { error: 'signed_out' } });
      expect(await forged.call(method, path), path).toMatchObject({ status: 401 });
      expect(await sam.call(method, path), path).toMatchObject({ status: 403, body: { error: 'owner_only' } });
    }
  });

  it('never touches the owner', async () => {
    const o = await owner();
    for (const [method, path, body] of [
      ['PATCH', '/admin/users/owner', { disabled: true }],
      ['PATCH', '/admin/users/owner', { username: 'other' }],
      ['DELETE', '/admin/users/owner'],
      ['POST', '/admin/users/owner/sign-out'],
      ['POST', '/admin/users/owner/reset'],
    ] as const)
      expect(await o.call(method, path, body)).toMatchObject({ status: 409, body: { error: 'owner' } });
    for (const [method, path] of [
      ['PATCH', '/admin/users/nobody'],
      ['DELETE', '/admin/users/nobody'],
      ['POST', '/admin/users/nobody/sign-out'],
      ['POST', '/admin/users/nobody/reset'],
    ])
      expect(await o.call(method, path)).toMatchObject({ status: 404 });
    expect(await o.me()).toMatchObject({ owner: true });
  });

  it('lists people without anything secret', async () => {
    await member();
    const { body } = await (await owner()).get('/admin/users');
    expect(body.map((u: AdminUser) => u.username).sort()).toEqual(['harper', 'sam']);
    expect(Object.keys(body[0]).sort()).toEqual(['createdAt', 'disabled', 'id', 'lastSeenAt', 'online', 'owner', 'username']);
  });

  it('renames, telling the person’s open pages', async () => {
    const b = await member();
    const page = await b.open();
    const o = await owner();
    const id = await idOf(o, 'sam');
    const patch = (body: object) => o.call('PATCH', `/admin/users/${id}`, body);
    expect((await patch({ username: 'x' })).body).toEqual({ error: 'bad_username' });
    expect((await patch({ username: 'HARPER' })).body).toEqual({ error: 'taken' });
    expect((await patch({ disabled: 'yes' })).body).toEqual({ error: 'bad_request' });
    expect((await patch({ username: 'Sam' })).status).toBe(200);
    await until(() => page.changed);
    expect(await b.me()).toEqual({ username: 'Sam', owner: false });
    // Nothing to change: nothing logged.
    await patch({ username: 'Sam', disabled: false });
    expect((await activity(o, '?kinds=user.renamed,user.enabled')).events).toMatchObject([{ kind: 'user.renamed', actor: 'harper', target: 'Sam', detail: 'sam' }]);
  });

  it.each([
    ['disable', (o: Browser, id: string) => o.call('PATCH', `/admin/users/${id}`, { disabled: true })],
    ['delete', (o: Browser, id: string) => o.call('DELETE', `/admin/users/${id}`)],
    ['sign out everywhere', (o: Browser, id: string) => o.post(`/admin/users/${id}/sign-out`)],
  ])('%s ends sessions and sockets at once; the person stays in the room as a guest', async (_name, act) => {
    const b = await member();
    const page = await b.open();
    const host = await new Browser().open();
    const { room } = await roomWith(host, page);
    const o = await owner();
    expect((await act(o, await idOf(o, 'sam'))).status).toBe(200);
    expect(page.account()).toBeNull();
    expect(await b.me()).toBeNull();
    await until(() => page.changed);
    expect(room.players.get(page.id)).toMatchObject({ connected: true });
    expect(page.kicked).toEqual([]);
    expect(page.s.connected).toBe(true);
  });

  it('a disabled account can’t sign in, and old sessions stay dead when it’s enabled again', async () => {
    const b = await member();
    const o = await owner();
    const id = await idOf(o, 'sam');
    await o.call('PATCH', `/admin/users/${id}`, { disabled: true });
    const v = new Browser();
    expect((await v.signIn('sam', 'nope')).body).toEqual({ error: 'wrong_login' });
    expect(await v.signIn('sam', 'sams-password')).toMatchObject({ status: 403, body: { error: 'disabled' } });
    await o.call('PATCH', `/admin/users/${id}`, { disabled: false });
    expect(await b.me()).toBeNull();
    expect((await v.signIn('sam', 'sams-password')).status).toBe(200);
  });
});

describe('the activity log', () => {
  it('has who did what, filtered and paged', async () => {
    const o = await owner();
    await new Browser().signIn('harper', 'hunter2');
    await new Browser().signIn('my-password-by-mistake', 'x');
    await member();
    const id = await idOf(o, 'sam');
    await o.call('DELETE', `/admin/users/${id}`);
    const all = (await activity(o)).events;
    expect(all.map((e) => [e.kind, e.actor, e.target, e.detail])).toEqual([
      ['user.deleted', 'harper', null, 'sam'],
      ['invite.used', null, null, null],
      ['invite.created', 'harper', null, null],
      ['login.ok', 'harper', null, null],
      ['login.failed', null, null, null],
      ['login.failed', null, 'harper', null],
      ['login.ok', 'harper', null, null],
    ]);
    expect(all[0].ip).toContain('127.0.0.1');
    expect((await activity(o, '?kinds=login.failed')).events).toHaveLength(2);
    for (const q of ['?kinds=nope', '?before=x']) expect((await o.get(`/admin/activity${q}`)).status).toBe(400);

    for (let i = 0; i < 60; i++) await o.post('/admin/invites', {});
    const first = await activity(o, '?kinds=invite.created');
    expect([first.events.length, first.more]).toEqual([50, true]);
    const second = await activity(o, `?kinds=invite.created&before=${first.events[49].id}`);
    expect([second.events.length, second.more]).toEqual([11, false]);
  });

  it('secrets are nowhere: not in the database, the log or the console', async () => {
    const b = await member('sam', 'sams-password');
    const o = await owner();
    const { body: invite } = await o.post('/admin/invites', {});
    const { body: reset } = await o.post(`/admin/users/${await idOf(o, 'sam')}/reset`);
    await b.post('/account/password', { current: 'sams-password', next: 'changed-password' });
    const tables = ['users', 'invites', 'password_resets', 'activity', 'ended_sessions'];
    const stored = JSON.stringify([tables.map((t) => accounts.db.prepare(`SELECT * FROM ${t}`).all()), logged]);
    for (const secret of ['owner-password', 'sams-password', 'changed-password', invite.token, reset.token, o.cookie.split('=')[1], b.cookie.split('=')[1]]) expect(stored).not.toContain(secret);
  });
});

describe('blocking someone who is signed in', () => {
  it('covers their account on any browser, until they’re unblocked', async () => {
    const sam = await member();
    const page = await sam.open();
    const host = await new Browser().open();
    const { code } = await roomWith(host, page);
    await host.ack('room:kick', { playerId: page.id, block: true });
    await until(() => page.kicked.length);

    const second = new Browser();
    await second.signIn('sam', 'sams-password');
    const elsewhere = await second.open();
    expect(await elsewhere.join(code, 'Totally new')).toMatchObject({ ok: false, reason: 'blocked' });
    await host.ack('room:unblock', { playerId: page.id });
    expect(await elsewhere.join(code, 'Sam')).toEqual({ ok: true });
  });

  it('also when they come in as a guest and sign in afterwards', async () => {
    const page = await (await member()).open();
    const host = await new Browser().open();
    const { code } = await roomWith(host, page);
    await host.ack('room:kick', { playerId: page.id, block: true });
    const b = new Browser();
    const again = await b.open();
    expect(await again.join(code, 'New')).toEqual({ ok: true });
    await b.signIn('sam', 'sams-password');
    await again.follow();
    await until(() => again.kicked[0]?.blocked);
    expect(rooms.get(code)!.players.has(again.id)).toBe(false);
  });

  it('works on someone who signed in while in the room, and not after they signed out', async () => {
    await member();
    const b = new Browser();
    const page = await b.open();
    const twin = await b.open({}, page.token);
    const host = await new Browser().open();
    const { code, room } = await roomWith(host, page);
    await twin.join(code, 'P1');
    await b.signIn('sam', 'sams-password');
    await page.follow();
    const account = () => (room as any).accounts.get(page.id);
    expect(account()).toBeTruthy();
    // Their other tab leaving doesn't change that.
    twin.s.disconnect();
    await until(() => room.players.get(page.id)!.sockets.size === 1);
    expect(account()).toBeTruthy();
    await b.post('/logout');
    expect(account()).toBeUndefined();
  });

  it('one signed-in tab is enough', async () => {
    const b = await member();
    const guestTab = await b.open({ Cookie: '' });
    const { code, room } = await roomWith(guestTab);
    const signedIn = await b.open({}, guestTab.token);
    await signedIn.join(code, 'P0');
    const other = new Browser();
    await other.signIn('sam', 'sams-password');
    const third = await other.open({}, guestTab.token);
    await third.join(code, 'P0');
    // One session ends, the other tab's is still there.
    await other.post('/logout');
    expect((room as any).accounts.get(guestTab.id)).toBeTruthy();
    await b.post('/logout');
    expect((room as any).accounts.size).toBe(0);
  });

  it('other players never see account ids or usernames', async () => {
    const o = await owner();
    const samId = await member('secretname').then(() => idOf(o, 'secretname'));
    const b = new Browser();
    await b.signIn('secretname', 'sams-password');
    const page = await b.open();
    const host = await new Browser().open();
    const guest = await new Browser().open();
    const { code } = await roomWith(host, guest, page);
    await host.ack('room:kick', { playerId: page.id, block: true });
    await page.join(code, 'P2');
    await until(() => host.view?.manage?.blocked.length);
    expect(host.view!.manage!.blocked).toEqual([{ id: page.id, name: 'P2' }]);
    const seen = JSON.stringify([host.seen, guest.seen, page.seen, logged]);
    expect(seen).not.toContain(samId);
    expect(seen).not.toContain('secretname');
  });
});

it('warns when ADMIN_USERNAME belongs to a member', async () => {
  await member('sam');
  new Accounts(accounts.db, io, { ownerName: 'sam', ownerPassword: 'owner-password', secret: 's', activityDays: 0 });
  expect(String(logged)).toMatch(/ADMIN_USERNAME belongs to someone/);
  expect((await owner()).cookie).not.toBe('');
});
