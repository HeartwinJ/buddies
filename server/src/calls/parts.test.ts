// The pieces under calls.ts: settings, Cloudflare's API, TURN credentials, and closing sessions for good.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeSfu, type Trouble } from '../../../e2e/sfu/fake.ts';
import { only } from '../../../shared/calls.ts';
import { callsConfig } from './config.ts';
import { IceServers, STUN_ONLY } from './ice.ts';
import { Link, Slots } from './link.ts';
import { Sfu, SfuError } from './sfu.ts';
import { startCalls } from './start.ts';

const OFFER = 'v=0\r\nm=audio 9 X 111\r\n';
let warn: ReturnType<typeof vi.spyOn>;
let sfu: FakeSfu;
let api: Sfu;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  // Each problem is logged once a minute.
  vi.setSystemTime((clock += 10 * 60_000));
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  sfu = new FakeSfu();
  api = new Sfu({ appId: sfu.app.id, appSecret: sfu.app.secret }, sfu.fetch);
});
let clock = Date.parse('2030-01-01');
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const logged = () => JSON.stringify(warn.mock.calls);

describe('settings', () => {
  const full = { CF_SFU_APP_ID: ' app ', CF_SFU_APP_SECRET: 'secret', CF_TURN_KEY_ID: 'key', CF_TURN_API_TOKEN: 'token' };
  it('are off without the pair, or without accounts', () => {
    expect(callsConfig({}, true)).toBeNull();
    expect(warn).not.toHaveBeenCalled();
    expect(callsConfig({ CF_SFU_APP_ID: 'app' }, true)).toBeNull();
    expect(logged()).toContain('CF_SFU_APP_SECRET is missing');
    expect(callsConfig({ CF_SFU_APP_SECRET: 'hush' }, true)).toBeNull();
    expect(logged()).toContain('CF_SFU_APP_ID is missing');
    expect(callsConfig(full, false)).toBeNull();
    expect(logged()).toContain('ADMIN_PASSWORD');
    expect(logged()).not.toMatch(/hush|token/);
  });
  it('take TURN only as a pair', () => {
    expect(callsConfig(full, true)).toEqual({ appId: 'app', appSecret: 'secret', turn: { keyId: 'key', apiToken: 'token' } });
    expect(callsConfig({ ...full, CF_TURN_KEY_ID: '' }, true)?.turn).toBeNull();
    expect(callsConfig({ ...full, CF_TURN_API_TOKEN: ' ' }, true)?.turn).toBeNull();
    expect(warn).toHaveBeenCalledTimes(2);
  });
  it('start calls', () => {
    expect(startCalls({}, {} as any, null)).toBeNull();
    const accounts = { accountOf: vi.fn(() => ({ id: 'u' })) };
    const calls = startCalls(full, {} as any, accounts as any)!;
    expect((calls as any).deps.hasAccount('socket')).toBe(true);
  });
});

it('knows a session description with only audio in it', () => {
  expect(only('audio', OFFER)).toBe(true);
  expect(only('audio', `${OFFER}m=video 9 X 96\r\n`)).toBe(false);
  expect(only('audio', 'v=0\r\n')).toBe(false);
});

describe('Cloudflare’s API', () => {
  const answer = (status: number, body: unknown) => new Sfu({ appId: 'a', appSecret: 'top-secret' }, (async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })) as typeof fetch);
  const failure = (p: Promise<unknown>) => p.then(() => null, (e: SfuError) => ({ code: e.code, status: e.status, uncertain: e.uncertain }));

  it('publishes, passes on, answers, inspects and closes', async () => {
    const a = await api.newSession();
    expect(await api.publish(a, OFFER, '0', 'mic')).toContain('m=audio');
    const b = await api.newSession();
    const missing = { sessionId: a, trackName: 'nope' };
    expect(await api.pull(b, [missing])).toEqual({ offer: null, mids: [null] });
    const r = await api.pull(b, [missing, { sessionId: a, trackName: 'mic' }]);
    expect(r).toEqual({ offer: expect.stringContaining('m=audio'), mids: [null, '0'] });
    await api.answer(b, OFFER);
    expect(await api.openTracks(b)).toEqual(['0']);
    expect(await api.close(b, ['0', '7'])).toEqual([]);
    expect(await api.openTracks(b)).toEqual([]);
    expect(sfu.overlaps).toBe(0);
  });

  it('keeps nothing of an error but its code', async () => {
    expect(await failure(api.answer('no-such-session', OFFER))).toEqual({ code: 'session_error', status: 410, uncertain: false });
    expect(await failure(answer(200, { errorCode: 'Bearer top-secret!' }).newSession())).toEqual({ code: 'http_200', status: 200, uncertain: false });
    expect(await failure(answer(503, {}).newSession())).toEqual({ code: 'http_503', status: 503, uncertain: true });
    expect(await failure(answer(502, '<html>').newSession())).toEqual({ code: 'unreadable_reply', status: 502, uncertain: true });
    expect(await failure(answer(200, 'null').newSession())).toMatchObject({ code: 'unreadable_reply' });
    expect(await failure(answer(200, {}).newSession())).toMatchObject({ code: 'unreadable_reply' });
  });

  it('gives up on a request that takes too long, or can’t be made', async () => {
    vi.useRealTimers();
    const slow = new Sfu({ appId: sfu.app.id, appSecret: sfu.app.secret }, sfu.fetch, 20);
    sfu.trouble = () => new Promise(() => {});
    expect(await failure(slow.newSession())).toEqual({ code: 'timeout', status: 0, uncertain: true });
    const down = new Sfu({ appId: 'a', appSecret: 's' }, (() => Promise.reject(new TypeError('fetch failed'))) as typeof fetch);
    expect(await failure(down.newSession())).toEqual({ code: 'unreachable', status: 0, uncertain: true });
  });

  it('checks each track’s own result', async () => {
    expect(await failure(answer(200, { tracks: [{ errorCode: 'internal_error' }] }).publish('s', OFFER, '0', 'm'))).toMatchObject({ code: 'internal_error' });
    expect(await failure(answer(200, { tracks: [{ mid: '0' }] }).publish('s', OFFER, '0', 'm'))).toMatchObject({ code: 'unreadable_reply', uncertain: true });
    expect(await failure(answer(200, { tracks: 'none' }).publish('s', OFFER, '0', 'm'))).toMatchObject({ code: 'unreadable_reply' });
    expect(await failure(answer(200, { tracks: [{ mid: '0', sessionId: 'p', trackName: 'm' }] }).pull('s', [{ sessionId: 'p', trackName: 'm' }]))).toMatchObject({ code: 'unreadable_reply', uncertain: true });
    // Closing: an error of its own, or no word about it, leaves it to be closed again.
    expect(await answer(200, { tracks: [{ mid: '1', errorCode: 'internal_error' }, { mid: '2', errorCode: 'close_track_error' }] }).close('s', ['1', '2', '3'])).toEqual(['1', '3']);
  });
});

describe('ICE servers', () => {
  const turn = { keyId: 'test-turn', apiToken: 'test-turn-token' };
  it('are STUN alone without a TURN key', async () => {
    const f = vi.fn();
    expect(await new IceServers(null, f).get()).toEqual({ iceServers: STUN_ONLY, renewMs: null });
    expect(f).not.toHaveBeenCalled();
  });
  it('come from Cloudflare for each person, for two hours, without the port browsers block', async () => {
    const asked: any[] = [];
    const ice = new IceServers(turn, ((url: string, init: RequestInit) => (asked.push(JSON.parse(init.body as string)), sfu.fetch(url, init))) as typeof fetch);
    const { iceServers, renewMs } = await ice.get();
    expect(iceServers).toEqual([{ urls: ['stun:stun.example:3478'] }, { urls: ['turn:turn.example:3478?transport=udp'], username: 'u', credential: 'c' }]);
    expect(renewMs).toBeLessThan(2 * 60 * 60_000);
    await ice.get();
    expect(asked).toEqual([{ ttl: 7200 }, { ttl: 7200 }]);
  });
  it('fall back to STUN for a minute when Cloudflare refuses', async () => {
    sfu.trouble = () => ({ status: 500, code: 'internal_error' });
    const ice = new IceServers(turn, sfu.fetch);
    const fallback = { iceServers: STUN_ONLY, renewMs: 600_000 };
    expect(await ice.get()).toEqual(fallback);
    expect(logged()).toContain('answered 500');
    expect(logged()).not.toContain(turn.apiToken);
    sfu.trouble = () => null;
    expect(await ice.get()).toEqual(fallback);
    expect(sfu.count('turn')).toBe(1);
    vi.setSystemTime(Date.now() + 61_000);
    expect((await ice.get()).iceServers).toHaveLength(2);
  });
  it.each([[[]], ['nonsense'], [[{ urls: 'stun:x:53' }]]])('fall back to STUN for a useless reply', async (servers) => {
    sfu.turnServers = servers;
    expect((await new IceServers(turn, sfu.fetch).get()).iceServers).toEqual(STUN_ONLY);
  });
});

describe('a link', () => {
  const settle = async (ms = 0) => {
    await vi.advanceTimersByTimeAsync(ms);
    await vi.advanceTimersByTimeAsync(0);
  };
  const published = async () => {
    const link = new Link(api);
    const { track } = await link.publish(OFFER, '0', 'mic');
    return { link, track };
  };

  it('sends requests one at a time', async () => {
    const { track } = await published();
    const ear = new Link(api);
    await Promise.all([ear.pull([track]), ear.answer(OFFER), ear.pull([{ ...track, trackName: 'x' }])]);
    expect(sfu.overlaps).toBe(0);
    expect(sfu.count('new')).toBe(2);
  });

  it('closes what it opened, once', async () => {
    const { link } = await published();
    expect(sfu.publishing()).toHaveLength(1);
    await Promise.all([link.end(), link.end()]);
    expect(sfu.publishing()).toHaveLength(0);
    expect(sfu.count('close')).toBe(1);
    await expect(link.publish(OFFER, '1', 'more')).rejects.toThrow('ended');
    // One that never got as far as a session has nothing to close.
    await new Link(api).end();
    expect(sfu.count('close')).toBe(1);
  });

  it('closes a track whose reply arrives after the end', async () => {
    let release = () => {};
    sfu.trouble = (op) => (op === 'publish' ? new Promise<void>((r) => (release = r)) : null);
    const link = new Link(api);
    const publishing = link.publish(OFFER, '0', 'mic');
    await settle();
    const ended = link.end();
    release();
    await publishing;
    await ended;
    expect(sfu.log.map((l) => l.op)).toEqual(['new', 'publish', 'close']);
    expect(sfu.publishing()).toHaveLength(0);
  });

  it('opens nothing when it ends while its session is being made', async () => {
    let release = () => {};
    sfu.trouble = () => new Promise<void>((r) => (release = r));
    const link = new Link(api);
    const publishing = link.publish(OFFER, '0', 'mic').catch((e) => e.code);
    await settle();
    void link.end();
    release();
    expect(await publishing).toBe('ended');
    expect(sfu.count('publish')).toBe(0);
  });

  it('looks for tracks a lost reply would have told it about', async () => {
    const { track } = await published();
    const ear = new Link(api);
    sfu.trouble = (op) => (op === 'pull' ? 'lose-reply' : null);
    const pulling = ear.pull([track]).catch((e) => e.code);
    // The request times out for real.
    vi.useRealTimers();
    const { track: other } = await new Link(api).publish(OFFER, '0', 'other');
    const quick = new Link(new Sfu({ appId: sfu.app.id, appSecret: sfu.app.secret }, sfu.fetch, 30, 30));
    sfu.trouble = () => null;
    await quick.pull([track]);
    await quick.answer(OFFER);
    sfu.trouble = (op) => (op === 'pull' ? 'lose-reply' : null);
    expect(await quick.pull([other]).catch((e) => e.code)).toBe('timeout');
    expect(sfu.sending()).toHaveLength(2);
    await quick.end();
    expect(sfu.count('inspect')).toBe(1);
    expect(sfu.sending()).toHaveLength(0);
    void pulling;
  });

  it('keeps trying to close until it works', async () => {
    const { link } = await published();
    let failures = 3;
    sfu.trouble = (op): Trouble | null => (op === 'close' && failures-- > 0 ? { status: 503, code: 'temporarily_unavailable_error' } : null);
    void link.end();
    await settle();
    expect(sfu.publishing()).toHaveLength(1);
    await settle(5000);
    expect(sfu.publishing()).toHaveLength(0);
    expect(sfu.count('close')).toBe(4);
  });

  /** A published microphone whose browser's connection we control. */
  async function connection() {
    const c = { state: 'connected' as 'connecting' | 'connected' | 'closed', done: false };
    (sfu as any).media.state = async () => c.state;
    const { link } = await published();
    return Object.assign(c, { link, end: () => void link.end().then(() => (c.done = true)) });
  }

  it('a normal leave, where the browser is gone first, is settled within a minute and logs nothing', async () => {
    const c = await connection();
    c.state = 'closed';
    c.end();
    expect(c.link.lingering).toBe(true);
    await settle(6000);
    expect(c.link).toMatchObject({ lingering: false, gone: true });
    // Not after a single 410: the connection may come back within 30 s.
    await settle(30_000);
    expect(c.done).toBe(false);
    await settle(24_000);
    expect(c.done).toBe(true);
    expect(sfu.count('close')).toBeLessThan(10);
    expect(sfu.count('inspect')).toBe(0);
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([3, 12, 29])('someone removed who drops the connection and restores it after %i s is still cut off', async (seconds) => {
    const c = await connection();
    c.state = 'closed';
    c.end();
    await settle(seconds * 1000);
    c.state = 'connected';
    expect(c.done).toBe(false);
    await settle(8000);
    expect(sfu.publishing()).toHaveLength(0);
    expect(c.done).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });

  it('no number of 500s settles it, and other news starts the wait for a gone browser anew', async () => {
    const { link } = await published();
    let status = 500;
    sfu.trouble = () => ({ status, code: 'session_error' });
    let done = false;
    void link.end().then(() => (done = true));
    await settle(5 * 60_000);
    expect(done).toBe(false);
    // (The next try is within 30 s.)
    status = 410;
    await settle(30_000);
    status = 425;
    await settle(5000);
    status = 410;
    await settle(38_000);
    expect(done).toBe(false);
    await settle(10_000);
    expect(done).toBe(true);
  });

  it.each([500, 503])('during an outage (%i), keeps trying for an hour, sparingly', async (status) => {
    const { link } = await published();
    sfu.trouble = () => ({ status, code: 'x' });
    let done = false;
    void link.end().then(() => (done = true));
    await settle(59 * 60_000);
    expect(done).toBe(false);
    await settle(2 * 60_000);
    expect(done).toBe(true);
    expect(sfu.count('close') + sfu.count('inspect')).toBeLessThan(260);
    expect(warn.mock.calls.length).toBeLessThan(62);
  });

  it.each([5, 10, 60, 600])('someone removed during %i s of 500s is cut off soon after', async (seconds) => {
    const { link } = await published();
    sfu.trouble = () => ({ status: 500, code: 'internal_error' });
    void link.end();
    await settle(seconds * 1000);
    expect(sfu.publishing()).toHaveLength(1);
    sfu.trouble = () => null;
    await settle(Math.min(30_000, seconds * 1000 + 1000));
    expect(sfu.publishing()).toHaveLength(0);
  });

  it('asking what’s open may fail while closing works', async () => {
    const { link } = await published();
    let first = true;
    sfu.trouble = (op): Trouble | null => (op === 'inspect' || (first && !(first = false)) ? { status: 500, code: 'internal_error' } : null);
    void link.end();
    await settle(1000);
    expect(sfu.publishing()).toHaveLength(0);
  });

  it('nothing is closed that no browser could have connected to', async () => {
    const { track } = await published();
    const ear = new Link(api);
    await ear.pull([track]);
    await ear.end();
    expect(sfu.count('close')).toBe(0);
    const lost = new Link(new Sfu({ appId: sfu.app.id, appSecret: sfu.app.secret }, sfu.fetch, 30, 30));
    vi.useRealTimers();
    sfu.trouble = (op) => (op === 'publish' ? 'lose-reply' : null);
    expect(await lost.publish(OFFER, '0', 'x').catch((e) => e.code)).toBe('timeout');
    await lost.end();
    expect(sfu.count('close') + sfu.count('inspect')).toBe(0);
  });

  it.each([1, 10])('a browser that connects %i minutes after the end is cut off within seconds, without alarm in the log', async (minutes) => {
    let state: 'connecting' | 'connected' = 'connecting';
    (sfu as any).media.state = async () => state;
    const { link } = await published();
    void link.end();
    // Cloudflare holds each "not connected yet" back for 11 s. We wait for it.
    await settle(minutes * 60_000);
    expect(sfu.count('close') / minutes).toBeGreaterThan(3);
    expect(sfu.count('close') / minutes).toBeLessThan(7);
    expect(sfu.publishing()).toHaveLength(1);
    state = 'connected';
    await settle(14_000);
    expect(sfu.publishing()).toHaveLength(0);
    expect(warn).not.toHaveBeenCalled();
  });

  it('one that never connects isn’t asked about forever', async () => {
    (sfu as any).media.state = async () => 'connecting';
    const { link } = await published();
    const ended = link.end();
    await settle(62 * 60_000);
    await ended;
    expect(sfu.count('close')).toBeLessThan(300);
  });

  describe('someone removed who never connected, and could still', () => {
    let states: Record<string, string>;
    const HOURS = 60 * 60_000;
    beforeEach(() => {
      states = {};
      (sfu as any).media.state = async (session: string) => states[session] ?? 'connected';
    });
    /** Their ended link, given these. */
    async function removed(...tracks: any[]) {
      const ear = new Link(api, new Slots(), 'eve');
      await ear.pull(tracks);
      await ear.answer(OFFER);
      const id = (ear as any).sessionId;
      states[id] = 'connecting';
      const e = { id, ear, done: false, asked: () => sfu.log.filter((l) => l.op === 'close' && l.session === id).length };
      void ear.end().then(() => (e.done = true));
      return e;
    }

    it.each([16, 61, 5 * 60])('is cut off when they do after %i minutes, as long as there’s something to hear', async (minutes) => {
      const eve = await removed((await published()).track);
      await settle(minutes * 60_000);
      expect(eve.done).toBe(false);
      expect(eve.asked() / minutes).toBeLessThan(7);
      expect(sfu.sending()).toHaveLength(1);
      states[eve.id] = 'connected';
      await settle(14_000);
      expect(sfu.sending()).toHaveLength(0);
      expect(eve.done).toBe(true);
      expect(warn).not.toHaveBeenCalled();
    });

    it('is forgotten once all they were given has been closed, and not before', async () => {
      const [a, b] = [await published(), await published()];
      const eve = await removed(a.track, b.track);
      await a.link.end();
      await settle(3 * HOURS);
      expect(eve.done).toBe(false);
      // Closing the last one takes a while.
      sfu.trouble = () => ({ status: 500, code: 'internal_error' });
      void b.link.end();
      await settle(3 * HOURS);
      expect(sfu.publishing()).toHaveLength(1);
      expect(eve.done).toBe(false);
      sfu.trouble = () => null;
      await settle(45_000);
      expect(sfu.publishing()).toHaveLength(0);
      expect(eve.done).toBe(true);
      const asked = eve.asked();
      await settle(HOURS);
      expect(eve.asked()).toBe(asked);
    });

    it('also when the reply that gave it to them got lost', async () => {
      const { track, link } = await published();
      const { track: second, link: other } = await published();
      const ear = new Link(api);
      await ear.pull([track]);
      await ear.answer(OFFER);
      states[(ear as any).sessionId] = 'connecting';
      sfu.trouble = (op) => (op === 'pull' ? 'lose-reply' : null);
      const lost = ear.pull([second]).catch((e) => e.uncertain);
      // (A real request gives up by itself. This one is made to.)
      (ear as any).unsure = true;
      (ear as any).last = Promise.resolve();
      await settle();
      sfu.trouble = () => null;
      let done = false;
      void ear.end().then(() => (done = true));
      await link.end();
      await settle(2 * HOURS);
      expect(done).toBe(false);
      await other.end();
      await settle(15_000);
      expect(done).toBe(true);
      void lost;
    });

    it('a microphone that others were given is watched for as long as it takes, unlike one that nobody was', async () => {
      const [heard, unheard] = [await published(), await published()];
      await new Link(api).pull([heard.track]);
      sfu.trouble = () => ({ status: 503, code: 'x' });
      const done: string[] = [];
      void heard.link.end().then(() => done.push('heard'));
      void unheard.link.end().then(() => done.push('unheard'));
      await settle(5 * HOURS);
      expect(done).toEqual(['unheard']);
      sfu.trouble = () => null;
      await settle(30_000);
      expect(done).toEqual(['unheard', 'heard']);
    });
  });

  it('people take turns, however many requests each has waiting', async () => {
    const slots = new Slots(1);
    const order: string[] = [];
    const ask = (whose: string) => slots.run(whose, async () => void order.push(whose));
    await Promise.all([...Array.from({ length: 5 }, () => ask('eve')), ask('ann'), ask('ben'), ask('ann')]);
    expect(order).toEqual(['eve', 'eve', 'ann', 'ben', 'eve', 'ann', 'eve', 'eve']);
    await ask('ann');
    expect(order).toHaveLength(9);
  });

  it('many of those share what may go out at once, and all get their turn', async () => {
    let state = 'connecting';
    (sfu as any).media.state = async () => state;
    let now = 0;
    let most = 0;
    const real = sfu.fetch;
    const counting = new Sfu({ appId: sfu.app.id, appSecret: sfu.app.secret }, (async (url: string, init: RequestInit) => {
      if (!url.endsWith('/tracks/close')) return real(url, init);
      most = Math.max(most, ++now);
      return real(url, init).finally(() => now--);
    }) as typeof fetch);
    const slots = new Slots(3);
    for (let i = 0; i < 10; i++) {
      const link = new Link(counting, slots, `p${i % 3}`);
      await link.publish(OFFER, '0', `mic${i}`);
      void link.end();
    }
    // The first try goes out right away: it might be someone who is connected.
    await settle(1000);
    expect(most).toBe(10);
    await settle(12_000);
    most = now;
    await settle(5 * 60_000);
    expect(most).toBe(3);
    state = 'connected';
    await settle(60_000);
    expect(sfu.publishing()).toHaveLength(0);
  });
});

describe('the fake SFU answers like the real one', () => {
  beforeEach(() => vi.useRealTimers());

  it('about tracks without sound: at once if there never was any, after a while if it stopped', async () => {
    let packets = 0;
    (sfu as any).media.packets = async () => packets;
    sfu.emptyWaitMs = 200;
    sfu.quietMs = 50;
    const link = new Link(api);
    const { track } = await link.publish(OFFER, '0', 'mic');
    const s2 = await api.newSession();
    const raw = async (trackName: string) => (await sfu.handle('POST', `/apps/${sfu.app.id}/sessions/${s2}/tracks/new`, `Bearer ${sfu.app.secret}`, JSON.stringify({ tracks: [{ location: 'remote', sessionId: track.sessionId, trackName }] })))!.body;
    // With a description, though every track failed.
    expect(await raw('mic')).toMatchObject({ requiresImmediateRenegotiation: true, tracks: [{ errorCode: 'not_found_track_error' }], sessionDescription: { type: 'offer' } });
    expect((await raw('unknown')).sessionDescription).toBeUndefined();
    // Which has to be answered.
    packets++;
    expect(await api.pull(s2, [track]).catch((e) => [e.code, e.status])).toEqual(['invalid_session_description', 406]);
    await api.answer(s2, OFFER);
    expect(await api.pull(s2, [track])).toMatchObject({ mids: ['0'] });
    await new Promise((r) => setTimeout(r, 60));
    const s3 = await api.newSession();
    const began = Date.now();
    expect(await api.pull(s3, [track])).toEqual({ offer: expect.any(String), mids: [null] });
    expect(Date.now() - began).toBeGreaterThan(150);
  });

  it('about sessions it doesn’t know, or that were never used', async () => {
    sfu.unusedWaitMs = 20;
    const status = (id: string) => api.openTracks(id).catch((e) => [e.code, e.status]);
    expect(await status('made-up')).toEqual(['internal_error', 500]);
    expect(await status(await api.newSession())).toEqual(['session_error', 410]);
  });

  it('dropping tracks that stay silent', async () => {
    let packets = 1;
    (sfu as any).media.packets = async () => packets;
    sfu.idleMs = 60;
    await new Link(api).publish(OFFER, '0', 'mic');
    for (let i = 0; i < 4; i++) {
      packets++;
      await sfu.sweep();
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(sfu.publishing()).toHaveLength(1);
    await new Promise((r) => setTimeout(r, 60));
    await sfu.sweep();
    expect(sfu.publishing()).toHaveLength(0);
  });

  it('about an offer it does want answered, though every track failed', async () => {
    const odd = new Sfu({ appId: 'a', appSecret: 's' }, (async () => new Response(JSON.stringify({ requiresImmediateRenegotiation: true, tracks: [{ sessionId: 'p', trackName: 'm', errorCode: 'empty_track_error' }], sessionDescription: { type: 'offer', sdp: 'x' } }))) as typeof fetch);
    expect(await odd.pull('s', [{ sessionId: 'p', trackName: 'm' }])).toEqual({ offer: 'x', mids: [null] });
  });
});
