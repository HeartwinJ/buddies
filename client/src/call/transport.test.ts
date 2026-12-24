// The SFU transport against stand-ins for WebRTC and for our server.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakePc, stubRtc, track } from '../test/fakeRtc.ts';
import { SfuTransport, tuneVoice, type TransportEvents } from './transport.ts';

const ANSWER = 'v=0\r\nm=audio 9 X 111\r\na=rtpmap:111 opus/48000/2\r\n';
const ICE = [{ urls: 'stun:x' }];

/** What the server answers, by event; a function gets the payload. */
let server: Record<string, any>;
let asked: [string, any][];
let events: { [K in keyof TransportEvents]: ReturnType<typeof vi.fn> };
let t: SfuTransport;
const ask = async (event: string, payload: object) => {
  asked.push([event, payload]);
  const r = server[event];
  return typeof r === 'function' ? r(payload) : r;
};
const count = (event: string) => asked.filter(([e]) => e === event).length;
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const refuse = (reason: string) => ({ ok: false, error: `Refused: ${reason}.`, reason });

beforeEach(() => {
  vi.useFakeTimers();
  stubRtc();
  asked = [];
  let mic = 0;
  server = {
    'call:publish': () => ({ ok: true, sdp: ANSWER, mic: ++mic }),
    'call:live': { ok: true },
    'call:answer': { ok: true },
    'call:pull': { ok: true, sdp: 'mids:0,1', tracks: [{ mid: '0', id: 'ann', mic: 1 }, { mid: '1', id: 'ben', mic: 2 }], retry: false },
  };
  events = { onTrack: vi.fn(), onSending: vi.fn(), onTrouble: vi.fn(), onRefused: vi.fn(), onStrain: vi.fn() };
  t = new SfuTransport(ICE, ask as any, events as any);
});
afterEach(() => {
  t.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const both = new Map([[1, 'ann'], [2, 'ben']]);

describe('voice settings in the answer', () => {
  it('are added to what’s there, or on a line of their own', () => {
    expect(tuneVoice('a=rtpmap:96 opus/48000/2\r\na=fmtp:96 minptime=10;usedtx=0\r\n')).toBe('a=rtpmap:96 opus/48000/2\r\na=fmtp:96 minptime=10;usedtx=1;useinbandfec=1;maxaveragebitrate=32000\r\n');
    expect(tuneVoice(ANSWER)).toBe(`${ANSWER}a=fmtp:111 usedtx=1;useinbandfec=1;maxaveragebitrate=32000\r\n`);
    expect(tuneVoice('m=audio 9 X 0')).toBe('m=audio 9 X 0');
  });
});

describe('sending', () => {
  it('publishes, says it’s live once connected, and stops', async () => {
    FakePc.auto = false;
    const mic = track();
    mic.enabled = false;
    t.send(mic);
    await tick();
    expect(asked).toEqual([['call:publish', { sdp: expect.stringContaining('m=audio'), mid: '0', muted: true }]]);
    expect(FakePc.all[0].config).toMatchObject({ iceServers: ICE });
    expect(FakePc.all[0].remote[0].sdp).toContain('usedtx=1');
    FakePc.all[0].become('connecting');
    FakePc.all[0].become('connected');
    await tick();
    expect(asked[1]).toEqual(['call:live', { mic: 1 }]);
    expect(events.onSending).toHaveBeenLastCalledWith(true);
    t.send(null);
    expect(events.onSending).toHaveBeenLastCalledWith(false);
    expect(FakePc.all[0].connectionState).toBe('closed');
    await tick(60_000);
    expect(FakePc.all).toHaveLength(1);
  });

  it('changes microphones on the same connection', async () => {
    t.send(track('a'));
    await tick();
    const b = track('b');
    t.send(b);
    await tick();
    expect(FakePc.all).toHaveLength(1);
    expect(FakePc.all[0].transceivers[0].sender.track).toBe(b);
    expect(count('call:publish')).toBe(1);
  });

  it('waits a little for its addresses, not forever', async () => {
    FakePc.gathers = false;
    t.send(track());
    await tick(500);
    expect(count('call:publish')).toBe(0);
    FakePc.all[0].gathered();
    await tick();
    expect(count('call:publish')).toBe(1);
    t.send(null);
    t.send(track());
    await tick(1600);
    expect(count('call:publish')).toBe(2);
  });

  it('retries with growing waits while Cloudflare is down, and says when it’s over', async () => {
    server['call:publish'] = refuse('sfu');
    t.send(track());
    await tick();
    expect(events.onTrouble).toHaveBeenCalledWith('Refused: sfu. Still trying…');
    await tick(1000);
    expect(count('call:publish')).toBe(2);
    await tick(1000);
    expect(count('call:publish')).toBe(2);
    await tick(1000);
    expect(count('call:publish')).toBe(3);
    server['call:publish'] = { ok: true, sdp: ANSWER, mic: 9 };
    await tick(4000);
    expect(events.onTrouble).toHaveBeenLastCalledWith(null);
    expect(events.onSending).toHaveBeenLastCalledWith(true);
  });

  it('gives up on a connection that never comes up, or breaks, and makes another', async () => {
    FakePc.auto = false;
    t.send(track());
    await tick(15_000);
    expect(events.onTrouble).toHaveBeenLastCalledWith(expect.stringContaining('blocking it'));
    await tick(1000);
    expect(FakePc.all).toHaveLength(2);
    FakePc.all[1].become('failed');
    FakePc.auto = true;
    await tick(5000);
    expect(events.onSending).toHaveBeenLastCalledWith(true);

    const live = FakePc.all.at(-1)!;
    live.become('disconnected');
    await tick(3000);
    live.become('connected');
    await tick(10_000);
    expect(FakePc.all.at(-1)).toBe(live);
    live.become('disconnected');
    await tick(5000);
    expect(FakePc.all.at(-1)).not.toBe(live);
    expect(events.onSending.mock.calls.map(([on]) => on)).toEqual([true, false, true]);
  });

  it('being cut off in the middle of publishing, then talking again at once', async () => {
    let reply = (_: unknown) => {};
    server['call:publish'] = () => new Promise((r) => (reply = r));
    t.send(track());
    await tick();
    t.send(null);
    const again = track('again');
    t.send(again);
    server['call:publish'] = { ok: true, sdp: ANSWER, mic: 2 };
    reply({ ok: true, sdp: ANSWER, mic: 1 });
    await tick();
    expect(asked.filter(([e]) => e === 'call:live')).toEqual([['call:live', { mic: 2 }]]);
    expect(events.onTrouble).not.toHaveBeenCalled();
    expect(FakePc.all.at(-1)!.transceivers[0].sender.track).toBe(again);
  });

  it('cut off while still gathering', async () => {
    FakePc.gathers = false;
    t.send(track());
    await tick(100);
    t.send(null);
    await tick(3000);
    expect(count('call:publish')).toBe(0);
  });

  it('replaces a sender whose packets stopped', async () => {
    t.send(track());
    await tick();
    const sender = FakePc.all[0].transceivers[0].sender;
    for (let i = 0; i < 6; i++) {
      sender.packets += 10;
      await tick(5000);
    }
    expect(FakePc.all).toHaveLength(1);
    await tick(25_000);
    expect(FakePc.all).toHaveLength(2);
    // Trouble with the numbers themselves changes nothing.
    FakePc.all[1].transceivers[0].sender.getStats = () => Promise.reject(new Error('closed'));
    await tick(30_000);
    expect(FakePc.all).toHaveLength(2);
  });

  it('replaces it after the page was frozen', async () => {
    t.send(track());
    await tick();
    const now = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 60_000);
    await tick(5000);
    expect(FakePc.all).toHaveLength(2);
    now.mockRestore();
  });

  it('too many tries is said as such, not as a network problem', async () => {
    server['call:publish'] = refuse('busy');
    t.send(track());
    await tick();
    expect(events.onTrouble).toHaveBeenCalledWith(expect.stringContaining('on and off too often'));
    server['call:publish'] = refuse('timeout');
    await tick(1000);
    expect(events.onTrouble).toHaveBeenLastCalledWith(expect.stringContaining('server isn’t answering'));
  });

  it('sends it anew when it doesn’t arrive, with growing waits', async () => {
    t.resend();
    expect(FakePc.all).toHaveLength(0);
    t.send(track());
    await tick();
    for (const [i, wait] of [2000, 4000, 8000].entries()) {
      t.resend();
      expect(events.onSending).toHaveBeenLastCalledWith(false);
      await tick(wait - 100);
      expect(count('call:publish')).toBe(i + 1);
      await tick(200);
      expect(count('call:publish')).toBe(i + 2);
    }
    // After a good while, it starts from the beginning.
    vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 121_000);
    t.resend();
    await tick(2000);
    expect(count('call:publish')).toBe(5);
    vi.restoreAllMocks();
  });

  it('new servers are for new connections, except for one that goes through a relay', async () => {
    const pair = { type: 'candidate-pair', nominated: true, state: 'succeeded', localCandidateId: 'l' };
    const stats = (candidateType: string) => async () => new Map<string, any>([['c', { type: 'codec' }], ['p', pair], ['l', { candidateType }]]);
    t.renew([{ urls: 'turn:none-yet' }]);
    t.send(track());
    t.receive(both);
    await tick();
    const [out, back] = FakePc.all;
    (out as any).getStats = stats('host');
    (back as any).getStats = stats('relay');
    t.renew([{ urls: 'turn:new' }]);
    await tick();
    expect(out.connectionState).toBe('connected');
    expect(back.connectionState).toBe('closed');
    expect(FakePc.all).toHaveLength(3);
    expect(FakePc.all[2].config).toMatchObject({ iceServers: [{ urls: 'turn:new' }] });
    (FakePc.all[2] as any).getStats = () => Promise.reject(new Error('closed'));
    t.renew([]);
    await tick();
    expect(FakePc.all).toHaveLength(3);
  });

  it('passes on refusals that are about us', async () => {
    server['call:publish'] = refuse('account');
    t.send(track());
    await tick();
    expect(events.onRefused).toHaveBeenCalledWith('account');
    expect(events.onTrouble).not.toHaveBeenCalled();
  });
});

describe('receiving', () => {
  it('gets everyone in one go, and lets go of those who left', async () => {
    t.receive(both);
    await tick();
    expect(asked.map(([e]) => e)).toEqual(['call:pull', 'call:answer']);
    expect(asked[0][1]).toEqual({ fresh: true });
    expect(events.onTrack.mock.calls.map(([id, tr]) => [id, tr.id])).toEqual([['ann', 'remote-0'], ['ben', 'remote-1']]);
    t.receive(new Map([[1, 'ann']]));
    await tick();
    expect(events.onTrack).toHaveBeenLastCalledWith('ben', null);
    expect(count('call:pull')).toBe(1);
    t.receive(new Map());
    await tick();
    expect(events.onTrack).toHaveBeenLastCalledWith('ann', null);
    expect(FakePc.all[0].connectionState).toBe('closed');
  });

  it('adds someone on the same connection; a new microphone of theirs replaces the old', async () => {
    t.receive(both);
    await tick();
    server['call:pull'] = { ok: true, sdp: 'mids:2', tracks: [{ mid: '2', id: 'ben', mic: 3 }], retry: false };
    t.receive(new Map([[1, 'ann'], [3, 'ben']]));
    await tick();
    expect(asked.at(-2)).toEqual(['call:pull', { fresh: false }]);
    expect(FakePc.all).toHaveLength(1);
    expect(events.onTrack.mock.calls.slice(2).map(([id, tr]) => [id, tr?.id])).toEqual([['ben', undefined], ['ben', 'remote-2']]);
    // Cat's isn't there to be had: nobody else is disturbed.
    server['call:pull'] = { ok: true, tracks: [], retry: false };
    t.receive(new Map([[1, 'ann'], [3, 'ben'], [4, 'cat']]));
    await tick();
    expect(events.onTrack).toHaveBeenCalledTimes(4);
  });

  it('asks again for what wasn’t there yet', async () => {
    server['call:pull'] = { ok: true, tracks: [], retry: true };
    t.receive(both);
    await tick();
    expect(FakePc.all[0].connectionState).toBe('closed');
    server['call:pull'] = { ok: true, sdp: 'mids:0', tracks: [{ mid: '0', id: 'ann', mic: 1 }], retry: true };
    await tick(1000);
    expect(events.onTrack).toHaveBeenCalledTimes(1);
    server['call:pull'] = { ok: true, sdp: 'mids:1', tracks: [{ mid: '1', id: 'ben', mic: 2 }], retry: false };
    await tick(2000);
    expect(events.onTrack).toHaveBeenCalledTimes(2);
    expect(events.onTrouble).not.toHaveBeenCalled();
  });

  it('an offer without anyone in it is answered, and the next one comes over the same connection', async () => {
    const real = server['call:pull'];
    server['call:pull'] = { ok: true, sdp: 'v=0', tracks: [], retry: true };
    t.receive(both);
    await tick();
    expect(asked.at(-1)).toEqual(['call:answer', { sdp: 'v=0\r\n' }]);
    server['call:pull'] = real;
    await tick(1000);
    expect(asked.filter(([e]) => e === 'call:pull').map(([, p]) => p.fresh)).toEqual([true, false]);
    expect(FakePc.all).toHaveLength(1);
    expect(events.onTrack).toHaveBeenCalledTimes(2);
    expect(events.onTrouble).not.toHaveBeenCalled();
  });

  it('too many requests costs nobody their sound', async () => {
    t.receive(both);
    await tick();
    server['call:pull'] = refuse('busy');
    t.receive(new Map([...both, [3, 'cat']]));
    await tick();
    expect(FakePc.all[0].connectionState).toBe('connected');
    expect(events.onTrack).toHaveBeenCalledTimes(2);
    expect(events.onTrouble).not.toHaveBeenCalled();
    server['call:pull'] = { ok: true, sdp: 'mids:2', tracks: [{ mid: '2', id: 'cat', mic: 3 }], retry: false };
    await tick(1000);
    expect(events.onTrack).toHaveBeenCalledTimes(3);
  });

  it('starts over when the server says so, without alarming anyone', async () => {
    t.receive(both);
    await tick();
    server['call:pull'] = refuse('replaced');
    t.receive(new Map([...both, [3, 'cat']]));
    await tick();
    expect(events.onTrack.mock.calls.slice(2)).toEqual([['ann', null], ['ben', null]]);
    server['call:pull'] = { ok: true, sdp: 'mids:0', tracks: [{ mid: '0', id: 'cat', mic: 3 }], retry: false };
    await tick(1000);
    expect(asked.filter(([e]) => e === 'call:pull').at(-1)![1]).toEqual({ fresh: true });
    expect(events.onTrouble).not.toHaveBeenCalled();
  });

  it('someone who came with a request we made for others isn’t lost', async () => {
    let reply = (_: unknown) => {};
    server['call:pull'] = () => new Promise((r) => (reply = r));
    t.receive(new Map([[1, 'ann']]));
    await tick();
    t.receive(both);
    server['call:pull'] = { ok: true, tracks: [], retry: false };
    reply({ ok: true, sdp: 'mids:0,1', tracks: [{ mid: '0', id: 'ann', mic: 1 }, { mid: '1', id: 'ben', mic: 2 }], retry: false });
    await tick();
    expect(events.onTrack).toHaveBeenCalledTimes(2);
    expect(count('call:pull')).toBe(1);
  });

  it('a reply without what we asked for doesn’t make us ask over and over', async () => {
    server['call:pull'] = { ok: true, sdp: 'mids:0', tracks: [{ mid: '0', id: 'ann', mic: 1 }], retry: false };
    t.receive(both);
    await tick(60_000);
    expect(count('call:pull')).toBe(1);
  });

  it('gone in the middle of answering', async () => {
    FakePc.gathers = false;
    t.receive(both);
    await tick(100);
    t.resume({ publishing: false, fresh: true });
    await tick(3000);
    expect(events.onTrouble).not.toHaveBeenCalled();
    expect(FakePc.all).toHaveLength(2);
  });
});

describe('while the server is out of reach', () => {
  it('nothing is asked; afterwards it goes on, or starts over', async () => {
    t.send(track());
    t.receive(both);
    await tick();
    t.pause();
    const before = asked.length;
    t.receive(new Map([[1, 'ann']]));
    await tick(30_000);
    // (The stalled sender is replaced once we're back.)
    expect(asked.length).toBe(before);
    t.resume({ publishing: true, fresh: false });
    await tick();
    expect(events.onTrack).toHaveBeenLastCalledWith('ben', null);
    const pcs = FakePc.all.length;
    t.pause();
    t.resume({ publishing: false, fresh: true });
    await tick();
    expect(FakePc.all.length).toBe(pcs + 2);
  });

  it('a request that failed because of it isn’t reported', async () => {
    let reply = (_: unknown) => {};
    server['call:publish'] = () => new Promise((r) => (reply = r));
    t.send(track());
    await tick();
    t.pause();
    reply(refuse('timeout'));
    await tick(30_000);
    expect(events.onTrouble).not.toHaveBeenCalled();
    expect(count('call:publish')).toBe(1);
  });

  it('both ways in trouble count as one, until both are well', async () => {
    server['call:publish'] = server['call:pull'] = refuse('timeout');
    t.send(track());
    t.receive(both);
    await tick();
    server['call:publish'] = { ok: true, sdp: ANSWER, mic: 1 };
    await tick(1000);
    expect(events.onTrouble).toHaveBeenLastCalledWith(expect.stringContaining('Still trying'));
  });
});

describe('sound that gets lost', () => {
  /** Of `n` packets since the last look, how many didn't make it; what we send is judged by the other side. */
  const look = async (pc: FakePc, n: number, lost: number, sent?: number) => {
    const s = (pc.stats[0] ??= { type: 'inbound-rtp', packetsReceived: 0, packetsLost: 0 }) as any;
    s.packetsReceived += n - lost;
    s.packetsLost += lost;
    pc.stats[1] = sent === undefined ? { type: 'codec' } : { type: 'remote-inbound-rtp', fractionLost: sent };
    await tick(5000);
  };
  it('is a strain when it goes on, and over once it has been fine for a while', async () => {
    t.receive(both);
    await tick();
    const [pc] = FakePc.all;
    await look(pc, 100, 50);
    await look(pc, 100, 0);
    await look(pc, 100, 50);
    expect(events.onStrain).not.toHaveBeenCalled();
    await look(pc, 100, 20);
    expect(events.onStrain).toHaveBeenLastCalledWith(true);
    // Too little to tell by.
    await look(pc, 10, 9);
    for (let i = 0; i < 4; i++) await look(pc, 100, 0);
    expect(events.onStrain).toHaveBeenCalledTimes(1);
    await look(pc, 100, 5);
    expect(events.onStrain).toHaveBeenLastCalledWith(false);
  });
  it('also on the way out', async () => {
    t.send(track());
    await tick();
    const [pc] = FakePc.all;
    await look(pc, 0, 0, 0.3);
    await look(pc, 0, 0, 0.1);
    expect(events.onStrain).toHaveBeenLastCalledWith(true);
  });
});

it('sends a microphone over a new connection when asked, at once', async () => {
  t.replace();
  t.send(track());
  await tick();
  t.replace();
  await tick();
  expect(FakePc.all.map((pc) => pc.connectionState)).toEqual(['closed', 'connected']);
  expect(events.onTrouble).not.toHaveBeenCalled();
});
