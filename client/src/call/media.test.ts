// Microphone, level meter, speaking detection and playback.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAudioContext, domError, media, stubRtc, track } from '../test/fakeRtc.ts';
import { Meter, listMics, openMic } from './mic.ts';
import { Speaker } from './speaker.ts';
import { SpeakingDetector, meterLevel, rmsDb } from './speaking.ts';

beforeEach(() => {
  vi.useFakeTimers();
  stubRtc();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('loudness', () => {
  it('in dBFS, and as a share of the bars', () => {
    expect(rmsDb([])).toBe(-100);
    expect(rmsDb([0, 0])).toBe(-100);
    expect(rmsDb([0.1, -0.1])).toBeCloseTo(-20);
    expect([-100, -60, -35, -10, 0].map(meterLevel)).toEqual([0, 0, 0.5, 1, 1]);
  });

  it('speaking starts quickly and lasts through short pauses', () => {
    const d = new SpeakingDetector();
    expect(d.update(-30, 0)).toBe(false);
    expect(d.update(-70, 50)).toBe(false);
    expect(d.update(-30, 100)).toBe(false);
    expect(d.update(-30, 180)).toBe(true);
    expect(d.update(-70, 200)).toBe(true);
    // Between the two thresholds: still talking.
    expect(d.update(-52, 600)).toBe(true);
    expect(d.update(-70, 700)).toBe(true);
    expect(d.update(-70, 1200)).toBe(false);
  });
});

describe('the microphone', () => {
  it('opens the one chosen, or the default when that one is gone', async () => {
    const r = await openMic('usb');
    expect('track' in r && (r.track as any).id).toBe('usb');
    media.getUserMedia.mockRejectedValueOnce(domError('OverconstrainedError'));
    const d = await openMic('gone');
    expect('track' in d && (d.track as any).id).toBe('default');
  });

  it.each([
    ['NotAllowedError', 'blocked'],
    ['SecurityError', 'blocked'],
    ['NotReadableError', 'busy'],
    ['NotFoundError', 'missing'],
    ['TypeError', 'failed'],
  ])('%s means %s', async (name, trouble) => {
    media.getUserMedia.mockRejectedValue(domError(name));
    expect(await openMic(null)).toEqual({ trouble });
  });

  it('isn’t offered on an insecure page', async () => {
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined });
    vi.stubGlobal('isSecureContext', false);
    expect(await openMic(null)).toEqual({ trouble: 'insecure' });
    vi.stubGlobal('isSecureContext', true);
    expect(await openMic(null)).toEqual({ trouble: 'failed' });
    expect(await listMics()).toEqual([]);
  });

  it('lists microphones, naming those that have no name', async () => {
    expect(await listMics()).toEqual([
      { value: 'default', label: 'Built-in' },
      { value: 'usb', label: 'Microphone 2' },
    ]);
  });

  it('the meter follows the level, and ends speaking at once on mute', async () => {
    const t = track();
    const said: boolean[] = [];
    const m = new Meter(t, (on) => said.push(on));
    await vi.advanceTimersByTimeAsync(200);
    expect(said).toEqual([]);
    FakeAudioContext.level = 0.1;
    await vi.advanceTimersByTimeAsync(300);
    expect(m.db).toBeCloseTo(-20);
    expect(said).toEqual([true]);
    t.enabled = false;
    await vi.advanceTimersByTimeAsync(60);
    expect(said).toEqual([true, false]);
    m.stop();
    expect(FakeAudioContext.all[0].close).toHaveBeenCalled();
  });

  it('works without WebAudio, just without a level', () => {
    vi.stubGlobal('AudioContext', undefined);
    const m = new Meter(track(), () => {});
    expect(m.db).toBe(-100);
    m.stop();
  });
});

describe('playback', () => {
  it('plays each person, and silences those who are muted', () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    const s = new Speaker(() => {});
    s.set('a', track());
    s.set('b', track());
    expect(play).toHaveBeenCalledTimes(2);
    s.silence((id) => id === 'a');
    expect(play.mock.contexts.map((e: any) => e.muted)).toEqual([true, false]);
    s.set('a', null);
    s.set('nobody', null);
    expect(pause).toHaveBeenCalledTimes(1);
    s.stop();
    expect(pause).toHaveBeenCalledTimes(2);
  });

  it('waits for a click when the browser wants one', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(domError('NotAllowedError'));
    const blocked = vi.fn();
    const s = new Speaker(blocked);
    s.set('a', track());
    s.set('b', track());
    await vi.advanceTimersByTimeAsync(0);
    expect(blocked).toHaveBeenCalledTimes(1);
    play.mockResolvedValue();
    window.dispatchEvent(new Event('pointerup'));
    expect(play).toHaveBeenCalledTimes(4);
    window.dispatchEvent(new Event('pointerup'));
    expect(play).toHaveBeenCalledTimes(4);
  });

  it('starts again what the phone paused; other failures are left alone', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(domError('AbortError'));
    const blocked = vi.fn();
    const s = new Speaker(blocked);
    s.set('a', track());
    await vi.advanceTimersByTimeAsync(0);
    expect(blocked).not.toHaveBeenCalled();
    const el = play.mock.contexts[0] as HTMLAudioElement;
    Object.defineProperty(el, 'paused', { configurable: true, value: false });
    s.resume();
    expect(play).toHaveBeenCalledTimes(1);
    Object.defineProperty(el, 'paused', { configurable: true, value: true });
    s.resume();
    expect(play).toHaveBeenCalledTimes(2);
    s.stop();
  });
});
