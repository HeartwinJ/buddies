// Cameras: opening them, the tiles that show them, and the transport, against stand-ins for WebRTC and our server.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { FakePc, domError, media, stubRtc, track } from '../test/fakeRtc.ts';
import { facesAway, listCameras, openCamera } from './camera.ts';
import { addTile, inView, linesFor, setPicture, usePicture } from './tiles.ts';
import { VideoTransport, encodings, type VideoEvents, type Wish } from './videoTransport.ts';

const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  stubRtc();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('cameras', () => {
  it('a modest picture, from the one asked for or the one that faces you', async () => {
    const r = (await openCamera('back')) as { track: MediaStreamTrack };
    expect(r.track.contentHint).toBe('motion');
    expect(media.getUserMedia).toHaveBeenLastCalledWith({ video: expect.objectContaining({ width: { ideal: 640 }, height: { ideal: 360 }, deviceId: { exact: 'back' } }) });
    media.getUserMedia.mockRejectedValueOnce(domError('OverconstrainedError'));
    expect(await openCamera('gone')).toMatchObject({ track: expect.anything(), other: true });
    expect(r).not.toHaveProperty('other');
    expect(media.getUserMedia.mock.lastCall![0].video).toMatchObject({ facingMode: 'user' });
    expect(facesAway(r.track)).toBe(false);
    (r.track as any).settings = { facingMode: 'environment' };
    expect(facesAway(r.track)).toBe(true);
  });

  it('says what’s wrong', async () => {
    for (const [name, trouble] of [['NotAllowedError', 'blocked'], ['NotReadableError', 'busy'], ['NotFoundError', 'missing'], ['TypeError', 'failed']]) {
      media.getUserMedia.mockRejectedValueOnce(domError(name));
      expect(await openCamera(null)).toEqual({ trouble });
    }
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined });
    vi.stubGlobal('isSecureContext', false);
    expect(await openCamera(null)).toEqual({ trouble: 'insecure' });
    vi.stubGlobal('isSecureContext', true);
    expect(await openCamera(null)).toEqual({ trouble: 'failed' });
    expect(await listCameras()).toEqual([]);
  });

  it('are listed by name where there’s one', async () => {
    expect(await listCameras()).toEqual([
      { value: 'cam', label: 'Front camera' },
      { value: 'back', label: 'Camera 2' },
    ]);
  });
});

describe('tiles', () => {
  it('show a camera while something comes from it', () => {
    const { result } = renderHook(() => usePicture('p2'));
    const cam = track('cam');
    act(() => setPicture('p2', cam));
    expect(result.current).toBe(cam);
    act(() => cam.mute(true));
    expect(result.current).toBeNull();
    act(() => cam.mute(false));
    expect(result.current).toBe(cam);
    const other = track('other');
    act(() => setPicture('p2', other));
    act(() => setPicture('p2', other));
    expect(result.current).toBe(other);
    act(() => setPicture('p2', null));
    act(() => setPicture('p2', null));
    expect(result.current).toBeNull();
  });

  it('ask for the better quality when they’re big, on screens that show it', () => {
    const coarse = (matches: boolean) => vi.spyOn(window, 'matchMedia').mockReturnValue({ matches } as MediaQueryList);
    coarse(false);
    vi.stubGlobal('devicePixelRatio', 1);
    expect(linesFor(154, 182)).toBe(182);
    expect(linesFor(640, 182)).toBe(360);
    vi.stubGlobal('devicePixelRatio', 3);
    expect(linesFor(100, 87)).toBe(174);
    vi.stubGlobal('devicePixelRatio', 0);
    expect(linesFor(100, 87)).toBe(87);
    // A phone's tray, with one camera across.
    vi.stubGlobal('devicePixelRatio', 3);
    coarse(true);
    expect(linesFor(366, 140)).toBeLessThan(240);

    let measure = () => {};
    vi.stubGlobal('ResizeObserver', class {
      constructor(l: () => void) {
        measure = l;
      }
      observe() {}
      disconnect() {}
    });
    coarse(false);
    const el = document.createElement('div');
    const [first, second] = [addTile(el, 'p2'), addTile(document.createElement('div'), 'p2')];
    const third = addTile(el, 'p2');
    expect(inView()).toEqual(new Map([['p2', false]]));
    Object.defineProperty(el, 'clientHeight', { value: 400 });
    measure();
    measure();
    expect(inView()).toEqual(new Map([['p2', true]]));
    for (const gone of [first, second, third]) gone();
    expect(inView().size).toBe(0);
  });
});

describe('moving video', () => {
  let server: Record<string, any>;
  let asked: [string, any][];
  let events: { [K in keyof VideoEvents]-?: ReturnType<typeof vi.fn> };
  let t: VideoTransport;
  const count = (event: string) => asked.filter(([e]) => e === event).length;
  const last = (event: string) => asked.filter(([e]) => e === event).at(-1)?.[1];
  const refuse = (reason: string) => ({ ok: false, error: `Refused: ${reason}.`, reason });
  const wishes = (...w: [number, string, boolean?][]) => new Map<number, Wish>(w.map(([n, id, high = false]) => [n, { id, high }]));
  const ann = wishes([1, 'ann']);
  const both = wishes([1, 'ann'], [2, 'ben', true]);
  const sender = () => FakePc.all.at(-1)!.transceivers[0].sender;

  beforeEach(() => {
    asked = [];
    let cam = 0;
    server = {
      'call:cam-publish': () => ({ ok: true, sdp: 'v=0', cam: ++cam }),
      'call:cam-watch': (p: any) => (p.fresh ? { ok: true, sdp: 'mids:0,1', tracks: [{ mid: '0', id: 'ann', cam: 1 }, { mid: '1', id: 'ben', cam: 2 }].slice(0, p.want.length), retry: false } : { ok: true, tracks: [], retry: false }),
    };
    events = { onTrack: vi.fn(), onSending: vi.fn(), onTrouble: vi.fn(), onRefused: vi.fn(), onStrain: vi.fn(), onGaveUp: vi.fn() };
    const ask = async (event: string, payload: object) => {
      asked.push([event, payload]);
      const r = server[event] ?? { ok: true };
      return typeof r === 'function' ? r(payload) : r;
    };
    t = new VideoTransport([{ urls: 'stun:x' }], ask as any, events as any);
  });
  afterEach(() => t.close());

  it('sends a camera in two qualities, in a codec that everyone has', async () => {
    const cam = track('cam');
    t.send(cam, 2);
    await tick();
    expect(last('call:cam-publish')).toMatchObject({ mid: '0', offs: 2 });
    expect(last('call:cam-live')).toEqual({ cam: 1 });
    expect(events.onSending).toHaveBeenLastCalledWith(true);
    expect(sender().encodings).toMatchObject([
      { rid: 'h', scaleResolutionDownBy: 1, maxBitrate: 600_000 },
      { rid: 'l', scaleResolutionDownBy: 2, maxBitrate: 150_000 },
    ]);
    expect(FakePc.all[0].transceivers[0].codecs).toEqual([{ mimeType: 'video/VP8' }, { mimeType: 'video/rtx' }]);
    // A phone held upright, with a camera that can't do less.
    const phone = track('phone');
    phone.settings = { width: 720, height: 1280 };
    expect(encodings(phone).map((e) => e.scaleResolutionDownBy)).toEqual([2, 4]);
    t.send(phone, 2);
    await tick();
    expect(count('call:cam-publish')).toBe(1);
    expect(sender().track).toBe(phone);
    expect(sender().encodings.map((e) => e.scaleResolutionDownBy)).toEqual([2, 4]);
    // The same again changes nothing.
    t.send(phone, 2);
    await tick();
    expect(sender().setParameters).toHaveBeenCalledTimes(1);
    t.send(null, 2);
    expect(FakePc.all[0].connectionState).toBe('closed');
    expect(events.onSending).toHaveBeenLastCalledWith(false);
  });

  it('a browser that makes just one sends it at a size for everyone', async () => {
    FakePc.simulcast = false;
    const cam = track('cam');
    t.send(cam, 0);
    await tick();
    expect(sender().encodings[0]).toMatchObject({ active: true, maxBitrate: 300_000, scaleResolutionDownBy: 360 / 270 });
    t.save(true);
    await tick();
    expect(sender().encodings[0]).toMatchObject({ active: true, maxBitrate: 150_000, scaleResolutionDownBy: 2 });
    // One that can't be told doesn't lose the camera over it.
    t.send(null, 0);
    t.save(false);
    const add = FakePc.prototype.addTransceiver;
    vi.spyOn(FakePc.prototype, 'addTransceiver').mockImplementation(function (this: FakePc, ...a: any) {
      const tx = add.apply(this, a);
      tx.sender.setParameters.mockRejectedValue(new Error('no'));
      return tx;
    });
    t.send(cam, 0);
    await tick();
    expect(events.onSending).toHaveBeenLastCalledWith(true);
  });

  it('sends anew over a new connection when asked, if there is one', async () => {
    t.replace();
    await tick();
    expect(FakePc.all).toHaveLength(0);
    t.send(track('cam'), 0);
    await tick();
    t.replace();
    await tick();
    expect(FakePc.all.map((pc) => pc.connectionState)).toEqual(['closed', 'connected']);
    expect(count('call:cam-publish')).toBe(2);
    expect(events.onGaveUp).not.toHaveBeenCalled();
  });

  it('leaves the choice of codec to a browser that can’t tell', async () => {
    vi.stubGlobal('RTCRtpReceiver', {});
    t.send(track(), 0);
    await tick();
    expect(FakePc.all[0].transceivers[0].codecs).toEqual([]);
  });

  it('only the low quality while the voices need the network', async () => {
    t.save(true);
    t.send(track(), 0);
    t.receive(both);
    await tick();
    const [out] = FakePc.all;
    expect(out.transceivers[0].sender.encodings.map((e) => e.active)).toEqual([false, true]);
    expect(last('call:cam-watch').want).toEqual([{ cam: 1, high: false }, { cam: 2, high: false }]);
    t.save(false);
    await tick();
    expect(out.transceivers[0].sender.encodings.map((e) => e.active)).toEqual([true, true]);
    expect(last('call:cam-watch')).toEqual({ fresh: false, want: [{ cam: 1, high: false }, { cam: 2, high: true }] });
  });

  it('a camera that couldn’t get through, or stands still, is given up', async () => {
    server['call:cam-publish'] = refuse('sfu');
    t.send(track(), 0);
    await tick(25_000);
    expect(events.onTrouble).toHaveBeenCalled();
    expect(events.onGaveUp).not.toHaveBeenCalled();
    await tick(10_000);
    expect(events.onGaveUp).toHaveBeenLastCalledWith('lost');
    t.send(null, 0);
    events.onGaveUp.mockClear();
    delete server['call:cam-publish'];
    server['call:cam-publish'] = { ok: true, sdp: 'v=0', cam: 9 };
    t.send(track(), 0);
    await tick();
    for (let i = 0; i < 8; i++) {
      sender().packets++;
      await tick(5000);
    }
    expect(events.onGaveUp).not.toHaveBeenCalled();
    await tick(25_000);
    expect(events.onGaveUp).toHaveBeenLastCalledWith('still');
    // The page was frozen.
    t.send(null, 0);
    t.send(track(), 0);
    await tick();
    events.onGaveUp.mockClear();
    vi.setSystemTime(Date.now() + 60_000);
    await tick(5000);
    expect(events.onGaveUp).toHaveBeenCalledWith('still');
  });

  it('says when there’s no place for a camera', async () => {
    server['call:cam-publish'] = refuse('cameras');
    t.send(track(), 0);
    await tick();
    expect(events.onRefused).toHaveBeenCalledWith('cameras');
    server['call:cam-publish'] = refuse('busy');
    await tick(1000);
    expect(events.onTrouble).toHaveBeenLastCalledWith(expect.stringMatching(/^You’ve turned your camera on and off/));
  });

  it('receives what’s asked for, and keeps the server up to date', async () => {
    t.receive(new Map());
    await tick();
    expect(asked).toEqual([]);
    t.receive(both);
    await tick();
    expect(last('call:cam-watch')).toEqual({ fresh: true, want: [{ cam: 1, high: false }, { cam: 2, high: true }] });
    expect(events.onTrack.mock.calls.map(([id, tr]) => [id, tr.id])).toEqual([['ann', 'remote-0'], ['ben', 'remote-1']]);
    t.receive(both);
    await tick();
    expect(count('call:cam-watch')).toBe(1);
    t.receive(ann);
    await tick();
    expect(events.onTrack).toHaveBeenLastCalledWith('ben', null);
    expect(last('call:cam-watch')).toEqual({ fresh: false, want: [{ cam: 1, high: false }] });
    expect(FakePc.all).toHaveLength(1);
    // Nothing on show: the connection goes at once, and the server hears of it.
    t.receive(new Map());
    expect(FakePc.all[0].connectionState).toBe('closed');
    expect(events.onTrack).toHaveBeenLastCalledWith('ann', null);
    await tick();
    expect(last('call:cam-watch')).toEqual({ fresh: false, want: [] });
    t.receive(new Map());
    await tick();
    expect(count('call:cam-watch')).toBe(3);
  });

  describe('large pictures', () => {
    const large = wishes([1, 'ann', true], [2, 'ben', true]);
    /** What each sender's picture does until the next look. */
    type Look = { packets?: number; lost?: number; frames?: number; dropped?: number; frozen?: number; jitter?: number };
    const GOOD: Look = { packets: 150, frames: 60 };
    const LOSSY: Look = { packets: 120, lost: 30, frames: 40 };
    const receivers = () => FakePc.all.at(-1)!.transceivers.map((tx) => tx.receiver);
    const looks = async (n: number, ...each: Look[]) => {
      for (let i = 0; i < n; i++) {
        for (const [k, r] of receivers().entries()) {
          const l = each[k] ?? GOOD;
          const g = r.got ?? {};
          const more = (key: string, by = 0) => (g[key] ?? 0) + by;
          r.got = { packetsReceived: more('packetsReceived', l.packets), packetsLost: more('packetsLost', l.lost), framesReceived: more('framesReceived', l.frames), framesDropped: more('framesDropped', l.dropped), totalFreezesDuration: more('totalFreezesDuration', l.frozen), jitter: l.jitter ?? 0.01 };
        }
        await tick(2500);
      }
    };
    const isLarge = () => last('call:cam-watch').want.map((w: any) => w.high);
    beforeEach(async () => {
      t.receive(large);
      await tick();
      await looks(1);
    });

    it('that arrive badly become small, only those, and come back when the network is better', async () => {
      await looks(1, LOSSY);
      expect(isLarge()).toEqual([true, true]);
      await looks(1, LOSSY);
      expect(isLarge()).toEqual([false, true]);
      // Small ones aren't judged: there's nothing smaller.
      await looks(5, LOSSY);
      expect(isLarge()).toEqual([false, true]);
      await looks(1);
      expect(isLarge()).toEqual([true, true]);
      await looks(60);
      expect(count('call:cam-watch')).toBe(3);
      // Nobody hears of it, on the same connection.
      expect(events.onTrouble).not.toHaveBeenCalled();
      expect(events.onTrack).toHaveBeenCalledTimes(2);
      expect(FakePc.all).toHaveLength(1);
    });

    it('don’t go back and forth on a network that stays poor', async () => {
      const changes: number[] = [];
      let was = true;
      for (let i = 0; i < 1440; i++) {
        // Only large ones are too much for it.
        await looks(1, isLarge()[0] ? LOSSY : GOOD);
        if (isLarge()[0] !== was) changes.push(i);
        was = isLarge()[0];
      }
      // An hour: down, and then each try is 15 s, 30 s, 1, 2, 4, 5, 5… minutes after the last.
      const waits = changes.flatMap((at, i) => (i % 2 ? [((at - changes[i - 1]) * 2500) / 1000] : []));
      expect(waits.slice(0, 7)).toEqual([15, 30, 60, 120, 240, 300, 300]);
      expect(changes.length).toBeLessThanOrEqual(34);
    });

    it('after a good while, trouble counts as new', async () => {
      const down = async () => {
        await looks(3, LOSSY);
        expect(isLarge()[0]).toBe(false);
      };
      await down();
      await looks(6);
      expect(isLarge()[0]).toBe(true);
      await down();
      await looks(12);
      expect(isLarge()[0]).toBe(true);
      await looks(50);
      await looks(2, LOSSY);
      expect(isLarge()[0]).toBe(false);
      await looks(6);
      expect(isLarge()[0]).toBe(true);
    });

    it.each<[string, Look, boolean]>([
      ['few frames, as in a dark room', { packets: 40, frames: 12 }, true],
      ['a busy phone that sends nothing for a moment', { packets: 60, frames: 20, frozen: 1.5 }, true],
      ['nothing at all', {}, true],
      ['a little loss', { ...GOOD, lost: 5 }, true],
      ['standing still and some loss', { ...GOOD, lost: 6, frozen: 0.6 }, false],
      ['standing still and packets that come irregularly', { ...GOOD, frozen: 0.6, jitter: 0.2 }, false],
      ['a device that can’t keep up', { ...GOOD, dropped: 30 }, false],
    ])('%s', async (_, look, stays) => {
      await looks(4, look);
      expect(isLarge()).toEqual([stays, true]);
    });

    it('one bad moment is nothing, nor is the change itself', async () => {
      for (let i = 0; i < 5; i++) await looks(1, LOSSY).then(() => looks(1));
      expect(count('call:cam-watch')).toBe(1);
      t.receive(wishes([1, 'ann'], [2, 'ben', true]));
      await tick();
      t.receive(large);
      await tick();
      await looks(2, LOSSY);
      expect(isLarge()).toEqual([true, true]);
    });

    it('a camera that’s sent anew stays small as well; without the server nothing is judged', async () => {
      await looks(2, LOSSY);
      t.receive(wishes([3, 'ann', true], [2, 'ben', true]));
      await tick();
      expect(last('call:cam-watch').want).toEqual([{ cam: 2, high: true }, { cam: 3, high: false }]);
      t.pause();
      const before = count('call:cam-watch');
      await looks(10, LOSSY, LOSSY);
      expect(count('call:cam-watch')).toBe(before);
    });

    it('a refusal doesn’t make us ask more often', async () => {
      server['call:cam-watch'] = () => ({ ok: true, tracks: [], retry: true });
      await looks(2, LOSSY);
      const from = count('call:cam-watch');
      await looks(24);
      // Every 1, 2, 4, 8 and then 15 s, and once when it may be large again.
      expect(count('call:cam-watch') - from).toBeLessThanOrEqual(9);
    });
  });

  it('hiding everything works in the middle of connecting', async () => {
    let reply = (_: unknown) => {};
    server['call:cam-watch'] = (p: any) => (p.want.length ? new Promise((r) => (reply = r)) : { ok: true, tracks: [], retry: false });
    t.receive(both);
    await tick();
    t.receive(new Map());
    reply({ ok: true, sdp: 'mids:0', tracks: [{ mid: '0', id: 'ann', cam: 1 }], retry: false });
    await tick(1000);
    expect(last('call:cam-watch').want).toEqual([]);
    expect(events.onTrack).not.toHaveBeenCalled();
    // And while finding addresses.
    server['call:cam-watch'] = (p: any) => (p.want.length ? { ok: true, sdp: 'mids:0', tracks: [{ mid: '0', id: 'ann', cam: 1 }], retry: false } : { ok: true, tracks: [], retry: false });
    FakePc.gathers = false;
    t.receive(ann);
    t.send(track(), 0);
    await tick(100);
    t.receive(new Map());
    t.send(null, 0);
    await tick(5000);
    expect(count('call:cam-answer')).toBe(0);
    expect(count('call:cam-publish')).toBe(0);
  });

  it('asks again when some weren’t there yet', async () => {
    let n = 0;
    server['call:cam-watch'] = () => (++n < 3 ? { ok: true, tracks: [], retry: true, ...(n === 2 && { sdp: 'v=0' }) } : { ok: true, sdp: 'mids:0', tracks: [{ mid: '0', id: 'ann', cam: 1 }], retry: false });
    t.receive(ann);
    await tick(5000);
    expect(n).toBe(3);
    expect(events.onTrack).toHaveBeenCalledWith('ann', expect.anything());
  });

  it('pauses without the server, and starts over if that has forgotten it', async () => {
    t.send(track(), 0);
    t.receive(ann);
    await tick();
    t.pause();
    t.receive(both);
    await tick(60_000);
    expect(events.onGaveUp).not.toHaveBeenCalled();
    expect(count('call:cam-watch')).toBe(1);
    t.resume({ publishing: true, fresh: false });
    await tick();
    expect(count('call:cam-publish')).toBe(1);
    expect(count('call:cam-watch')).toBe(2);
    t.pause();
    t.resume({ publishing: false, fresh: true });
    await tick();
    expect(count('call:cam-publish')).toBe(2);
    expect(last('call:cam-watch').fresh).toBe(true);
    t.renew([{ urls: 'stun:y' }]);
    await tick();
    expect(events.onTrouble).not.toHaveBeenCalled();
  });

  it('a wish from before a change is brought in line right away', async () => {
    let reply = (_: unknown) => {};
    server['call:cam-live'] = () => new Promise((r) => (reply = r));
    t.send(track('a'), 0);
    await tick();
    const b = track('b');
    t.send(b, 0);
    reply({ ok: true });
    await tick();
    expect(sender().track).toBe(b);
  });
});
