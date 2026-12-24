// The small pieces under accounts: database, passwords, session tokens, limits, settings and the origin check.
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startAccounts } from './start.ts';
import { trouble } from './trouble.ts';
import { listActivity, pruneActivity, record } from './activity.ts';
import { accountsConfig, daysSetting, trustProxy } from './config.ts';
import { SCHEMA_VERSION, migrate, openDatabase, transaction } from './db.ts';
import { RateLimiter, limitKey } from './limits.ts';
import { fromOurPages } from './origin.ts';
import { Busy, HASHES, dummyHash, hashPassword, hashPasswordSync, verifyPassword, verifyPasswordSync } from './passwords.ts';
import { SESSION_MS, newSession, openSession, readCookie, sealSession } from './session.ts';
import { OWNER_ID, cleanNote, cleanUsername, insertUser, seedOwner, userById } from './users.ts';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'buddies-accounts-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('database', () => {
  const version = (db: ReturnType<typeof openDatabase>) => db.prepare('PRAGMA user_version').get()!.user_version;

  it('is created with the full schema, readable only by us, and opens again with its data', () => {
    const file = path.join(dir, 'sub', 'accounts.db');
    const db = openDatabase(file);
    expect(version(db)).toBe(SCHEMA_VERSION);
    insertUser(db, { id: 'a', username: 'sam', passwordHash: 'x' }, 1);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    if (existsSync(`${file}-wal`)) expect(statSync(`${file}-wal`).mode & 0o777).toBe(0o600);
    db.close();
    const again = openDatabase(file);
    expect(userById(again, 'a')?.username).toBe('sam');
    again.close();
  });

  it('runs only the migrations that are new, and rolls a failing one back', () => {
    const db = openDatabase(':memory:');
    const done = Array<string>(SCHEMA_VERSION).fill('would fail if it ran again');
    migrate(db, [...done, 'CREATE TABLE extra (x)']);
    expect(version(db)).toBe(SCHEMA_VERSION + 1);
    expect(() => migrate(db, [...done, '', 'CREATE TABLE half (x); nonsense'])).toThrow();
    expect(version(db)).toBe(SCHEMA_VERSION + 1);
    expect(() => db.exec('SELECT * FROM half')).toThrow(/no such table/);
  });

  it('refuses a file from a newer version, or one that isn’t a database', () => {
    const file = path.join(dir, 'accounts.db');
    const db = openDatabase(file);
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
    db.close();
    expect(() => openDatabase(file)).toThrow(/newer version/);
    const junk = path.join(dir, 'junk.db');
    writeFileSync(junk, 'definitely not a database '.repeat(50));
    expect(() => openDatabase(junk)).toThrow(/not a database/);
  });

  it('doesn’t wait long for a lock once it’s running', () => {
    const file = path.join(dir, 'accounts.db');
    const [db, other] = [openDatabase(file), openDatabase(file)];
    other.exec('BEGIN IMMEDIATE');
    const start = performance.now();
    expect(() => insertUser(db, { id: 'a', username: 'sam', passwordHash: 'x' }, 1)).toThrow(/locked/);
    expect(performance.now() - start).toBeLessThan(1000);
    other.exec('ROLLBACK');
    db.close();
    other.close();
  });

  it('a transaction SQLite has already rolled back still gives the real error', () => {
    const db = openDatabase(':memory:');
    expect(() =>
      transaction(db, () => {
        db.exec('ROLLBACK');
        throw new Error('disk is full');
      }),
    ).toThrow('disk is full');
  });

  it('a transaction is all or nothing', () => {
    const db = openDatabase(':memory:');
    expect(() =>
      transaction(db, () => {
        insertUser(db, { id: 'a', username: 'sam', passwordHash: 'x' }, 1);
        throw new Error('no');
      }),
    ).toThrow('no');
    expect(userById(db, 'a')).toBeNull();
  });
});

describe('passwords', () => {
  it('are salted hashes that verify, sync or not', async () => {
    const a = await hashPassword('correct horse');
    const b = hashPasswordSync('correct horse');
    expect(a).not.toBe(b);
    expect(a + b).not.toContain('correct');
    expect(await verifyPassword('correct horse', b)).toBe(true);
    expect(await verifyPassword('wrong horse', a)).toBe(false);
    expect(verifyPasswordSync('correct horse', a)).toBe(true);
    expect(verifyPasswordSync('wrong horse', a)).toBe(false);
  });
  it('junk never verifies', async () => {
    const h = await hashPassword('x'.repeat(1000));
    expect(await verifyPassword('x'.repeat(1001), h)).toBe(false);
    for (const p of [undefined, null, 5, {}, ['x']]) expect(await verifyPassword(p, h)).toBe(false);
    expect(await verifyPassword('x', 'not a hash')).toBe(false);
    expect(verifyPasswordSync('x', 'not a hash')).toBe(false);
  });
  it('only so many are hashed at once: a few wait, the rest are turned away', async () => {
    const room = HASHES.running + HASHES.waiting;
    const results = await Promise.allSettled(Array.from({ length: room + 3 }, () => hashPassword('x')));
    const refused = results.filter((r) => r.status === 'rejected');
    expect(refused).toHaveLength(3);
    for (const r of refused) expect(r.reason).toBeInstanceOf(Busy);
    // And there's room again afterwards.
    await expect(Promise.all(Array.from({ length: room }, () => hashPassword('x')))).resolves.toHaveLength(room);
  });
  it('a hash whose parameters scrypt refuses is an error, not a match', async () => {
    await expect(verifyPassword('x', 'scrypt$3$8$1$c2FsdA$a2V5')).rejects.toThrow();
  });
  it('the stand-in for unknown usernames is a real hash, made once', () => {
    expect(dummyHash()).toMatch(/^scrypt\$/);
    expect(dummyHash()).toBe(dummyHash());
  });
});

describe('session tokens', () => {
  const s = newSession('user_-1', 3, 1000);
  const token = sealSession('secret', s);
  it('open with the same secret until they expire', () => {
    expect(openSession('secret', token, 1000)).toEqual(s);
    expect(openSession('secret', token, 1000 + SESSION_MS)).toBeNull();
    expect(openSession('other', token, 1000)).toBeNull();
  });
  it('can’t be edited', () => {
    expect(openSession('secret', token.replace('user_-1', 'owner'), 1000)).toBeNull();
    expect(openSession('secret', token.replace('.3.', '.4.'), 1000)).toBeNull();
    expect(openSession('secret', `${token}x`, 1000)).toBeNull();
    for (const junk of [undefined, '', 'a.b.c', 'x'.repeat(400)]) expect(openSession('secret', junk, 1000)).toBeNull();
  });
  it('readCookie finds the exact name', () => {
    expect(readCookie('a=1; buddies_session=x=y ; b', 'buddies_session')).toBe('x=y');
    expect(readCookie('xbuddies_session=1; =2; junk', 'buddies_session')).toBeUndefined();
    expect(readCookie(undefined, 'buddies_session')).toBeUndefined();
  });
});

describe('limits', () => {
  it('blocks after max attempts until the window ends', () => {
    const l = new RateLimiter(2, 10_000);
    expect(l.wait('a', 0)).toBe(0);
    expect([l.hit('a', 0), l.hit('a', 0)]).toEqual([0, 0]);
    expect(l.wait('a', 1000)).toBe(9);
    expect(l.justLocked('a')).toBe(false);
    expect(l.hit('a', 1000)).toBe(9);
    expect(l.justLocked('a')).toBe(true);
    l.hit('a', 1000);
    expect(l.justLocked('a')).toBe(false);
    expect(l.hit('b', 1000)).toBe(0);
    expect(l.wait('a', 10_000)).toBe(0);
    expect(l.hit('a', 10_000)).toBe(0);
  });
  it('a refund takes back one attempt and no more', () => {
    const l = new RateLimiter(2, 10_000);
    l.refund('nobody');
    l.hit('a', 0);
    l.hit('a', 0);
    l.refund('a');
    expect(l.hit('a', 0)).toBe(0);
    expect(l.hit('a', 0)).toBeGreaterThan(0);
  });
  it('forgets old addresses rather than growing forever', () => {
    const l = new RateLimiter(1, 10);
    for (let i = 0; i < 10_000; i++) l.hit(`k${i}`, 0);
    l.hit('new', 100);
    expect((l as any).hits.size).toBe(1);
  });
  it('counts IPv4 whole and IPv6 by /64', () => {
    expect(limitKey('203.0.113.9')).toBe('203.0.113.9');
    expect(limitKey('::ffff:203.0.113.9')).toBe('203.0.113.9');
    expect(limitKey('2001:db8:1:2:3:4:5:6')).toBe('2001:db8:1:2::/64');
    expect(limitKey('2001:db8:1:2::9')).toBe('2001:db8:1:2::/64');
    expect(limitKey('2001:db8::9')).toBe('2001:db8:0:0::/64');
    expect(limitKey('::1')).toBe('0:0:0:0::/64');
    expect(limitKey('fe80::')).toBe('fe80:0:0:0::/64');
    expect(limitKey('unknown')).toBe('unknown');
  });
});

describe('settings', () => {
  const on = { ADMIN_PASSWORD: 'long-enough' };
  it('no ADMIN_PASSWORD: accounts are off, and nothing is written', () => {
    expect(accountsConfig({}, dir)).toBeNull();
    expect(accountsConfig({ ADMIN_PASSWORD: '', ADMIN_USERNAME: 'x' }, dir)).toBeNull();
    expect(existsSync(path.join(dir, 'session-secret'))).toBe(false);
  });
  it('defaults, with a secret that is made once and kept privately', () => {
    const c = accountsConfig(on, dir)!;
    expect(c).toMatchObject({ ownerName: 'admin', ownerPassword: 'long-enough', activityDays: 365 });
    const file = path.join(dir, 'session-secret');
    expect(readFileSync(file, 'utf8')).toBe(c.secret);
    expect(c.secret.length).toBeGreaterThanOrEqual(32);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(accountsConfig(on, dir)!.secret).toBe(c.secret);
    writeFileSync(file, 'truncated');
    expect(accountsConfig(on, dir)!.secret).not.toBe('truncated');
  });
  it('a secret that can’t be read stops the start instead of replacing it', () => {
    writeFileSync(path.join(dir, 'file'), '');
    expect(() => accountsConfig(on, path.join(dir, 'file'))).toThrow(/ENOTDIR/);
  });
  it('takes what it’s given', () => {
    const c = accountsConfig({ ...on, ADMIN_USERNAME: ' harper ', SESSION_SECRET: 's'.repeat(16), ACTIVITY_DAYS: '0' }, dir);
    expect(c).toEqual({ ownerName: 'harper', ownerPassword: 'long-enough', secret: 's'.repeat(16), activityDays: 0 });
  });
  it('refuses settings that can’t work, without repeating secrets', () => {
    const bad = (env: Record<string, string>) => () => accountsConfig({ ...on, ...env }, dir);
    expect(bad({ ADMIN_USERNAME: 'a b' })).toThrow(/ADMIN_USERNAME/);
    expect(bad({ ADMIN_PASSWORD: 'x'.repeat(1001) })).toThrow(/ADMIN_PASSWORD can be at most/);
    expect(bad({ SESSION_SECRET: 'hunter2' })).toThrow(/^(?!.*hunter2).*SESSION_SECRET/);
    expect(bad({ ACTIVITY_DAYS: 'soon' })).toThrow(/ACTIVITY_DAYS/);
    expect(bad({ ACTIVITY_DAYS: '-1' })).toThrow(/ACTIVITY_DAYS/);
  });
  it('usage has a setting like the activity log’s', () => {
    expect([daysSetting({}, 'USAGE_DAYS'), daysSetting({ USAGE_DAYS: '0' }, 'USAGE_DAYS'), daysSetting({ USAGE_DAYS: '30' }, 'USAGE_DAYS')]).toEqual([365, 0, 30]);
    expect(() => daysSetting({ USAGE_DAYS: 'soon' }, 'USAGE_DAYS')).toThrow(/USAGE_DAYS/);
  });
  it('warns about a short owner password, without saying it', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(accountsConfig({ ADMIN_PASSWORD: 'tiny' }, dir)).not.toBeNull();
    expect(warn).toHaveBeenCalledOnce();
    expect(String(warn.mock.calls[0])).not.toContain('tiny');
  });
  it('TRUST_PROXY: nobody by default, hops or addresses, never everybody', () => {
    expect([trustProxy(), trustProxy(' '), trustProxy('false')]).toEqual([false, false, false]);
    expect(trustProxy('1')).toBe(1);
    expect(trustProxy('uniquelocal')).toBe('uniquelocal');
    expect(trustProxy('loopback, 10.0.0.0/8')).toBe('loopback, 10.0.0.0/8');
    expect(() => trustProxy('true')).toThrow(/TRUST_PROXY/);
    expect(() => trustProxy('nonsense')).toThrow(/^TRUST_PROXY must be .*nonsense/);
  });
});

describe('starting up', () => {
  const io = { sockets: { sockets: new Map() } } as any;
  const env = { ADMIN_PASSWORD: 'long-enough' };
  it('without accounts, or with them', () => {
    expect(startAccounts({}, dir, io)).toBeNull();
    const accounts = startAccounts(env, dir, io)!;
    expect(userById(accounts.db, OWNER_ID)?.username).toBe('admin');
    accounts.db.close();
  });
  it('a broken database says what to do, and is left as it was', () => {
    const file = path.join(dir, 'accounts.db');
    writeFileSync(file, 'broken '.repeat(100));
    expect(() => startAccounts(env, dir, io)).toThrow(/accounts\.db.*not a database.*clear ADMIN_PASSWORD.*guest/);
    expect(readFileSync(file, 'utf8')).toBe('broken '.repeat(100));
  });
});

it('trouble is reported once a minute, not on every connection', () => {
  vi.useFakeTimers();
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  trouble('test', new Error('full'));
  trouble('test', new Error('full'));
  trouble('other', new Error('full'));
  expect(error).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(60_000);
  trouble('test', new Error('full'));
  expect(error).toHaveBeenCalledTimes(3);
  vi.useRealTimers();
});

describe('fromOurPages', () => {
  const host = 'buddies.example.com';
  it('goes by Origin when there is one', () => {
    expect(fromOurPages({ host, origin: 'https://buddies.example.com' })).toBe(true);
    expect(fromOurPages({ host, origin: 'https://watchparty.example.com' })).toBe(false);
    expect(fromOurPages({ host, origin: 'https://buddies.example.com:8443' })).toBe(false);
    expect(fromOurPages({ host, origin: 'null' })).toBe(false);
  });
  it('else by Sec-Fetch-Site; other programs send neither', () => {
    expect(fromOurPages({ host, 'sec-fetch-site': 'same-origin' })).toBe(true);
    expect(fromOurPages({ host, 'sec-fetch-site': 'none' })).toBe(true);
    expect(fromOurPages({ host, 'sec-fetch-site': 'same-site' })).toBe(false);
    expect(fromOurPages({ host, 'sec-fetch-site': 'cross-site' })).toBe(false);
    expect(fromOurPages({ host })).toBe(true);
  });
});

describe('the owner’s account', () => {
  it('follows the settings on every start', () => {
    const db = openDatabase(':memory:');
    const owner = () => userById(db, OWNER_ID)!;
    expect(seedOwner(db, 'admin', 'first', 1)).toBe(true);
    expect(owner()).toMatchObject({ username: 'admin', owner: true, sessionEpoch: 0 });
    // Nothing changed: sessions live on.
    seedOwner(db, 'admin', 'first', 2);
    expect(owner()).toMatchObject({ sessionEpoch: 0, createdAt: 1 });
    // A new name doesn't end sessions, a new password does.
    seedOwner(db, 'Harper', 'first', 2);
    expect(owner()).toMatchObject({ username: 'Harper', sessionEpoch: 0 });
    seedOwner(db, 'harper', 'second', 2);
    expect(owner()).toMatchObject({ username: 'harper', sessionEpoch: 1 });
    expect(verifyPasswordSync('second', owner().passwordHash)).toBe(true);
    // A member's name can't be taken over, but the password still applies.
    insertUser(db, { id: 'm', username: 'sam', passwordHash: 'x' }, 3);
    expect(seedOwner(db, 'SAM', 'third', 4)).toBe(false);
    expect(owner().username).toBe('harper');
    expect(verifyPasswordSync('third', owner().passwordHash)).toBe(true);
  });
});

describe('input', () => {
  it('usernames', () => {
    expect(cleanUsername(' sam.d ')).toBe('sam.d');
    for (const bad of ['ab', 'a b c', 'x'.repeat(33), 'séan', '<b>', 7, null, undefined, {}]) expect(cleanUsername(bad)).toBeNull();
  });
  it('invite notes are one clean line', () => {
    expect(cleanNote('  Aunt\n Mo\u202e\u0007  ')).toBe('Aunt Mo');
    expect(cleanNote('x'.repeat(80))).toHaveLength(60);
    for (const empty of ['', '  ', undefined, 5]) expect(cleanNote(empty)).toBeNull();
  });
});

describe('activity', () => {
  it('is pruned by age, and by number for each kind', () => {
    const db = openDatabase(':memory:');
    const day = 24 * 60 * 60_000;
    for (let i = 0; i < 10; i++) record(db, { kind: 'login.ok', detail: String(i) }, i * day);
    const left = () => listActivity(db, { limit: 100 }).map((e) => Number(e.detail));
    pruneActivity(db, 0, 10 * day);
    expect(left()).toHaveLength(10);
    pruneActivity(db, 5, 10 * day);
    expect(left()).toEqual([9, 8, 7, 6, 5]);
    pruneActivity(db, 0, 10 * day, 2);
    expect(left()).toEqual([9, 8]);
    for (let i = 0; i < 5; i++) record(db, { kind: 'login.failed', detail: '0' }, 10 * day);
    pruneActivity(db, 0, 10 * day, 2);
    expect(left()).toEqual([0, 0, 9, 8]);
  });
  it('failing to write it never breaks what it’s about', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const db = openDatabase(':memory:');
    db.close();
    record(db, { kind: 'login.ok' }, 1);
    expect(error).toHaveBeenCalledOnce();
  });
});
