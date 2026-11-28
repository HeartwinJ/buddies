import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

// Minimal WebAudio fake: records oscillators/sources started so we can tell whether a sound played.
const audio = vi.hoisted(() => ({ started: 0, contexts: [] as any[], initialState: 'running' as AudioContextState }));

class FakeParam {
  value = 0;
  setValueAtTime() {}
  exponentialRampToValueAtTime() {}
}
class FakeNode {
  gain = new FakeParam();
  frequency = new FakeParam();
  Q = new FakeParam();
  threshold = new FakeParam();
  ratio = new FakeParam();
  type = '';
  buffer: unknown = null;
  connect(n: unknown) {
    return n;
  }
  start() {
    audio.started++;
  }
  stop() {}
}
class FakeAudioContext {
  state: AudioContextState = audio.initialState;
  currentTime = 0;
  sampleRate = 8000;
  destination = new FakeNode();
  resume = vi.fn(() => {
    this.state = 'running';
    return Promise.resolve();
  });
  constructor() {
    audio.contexts.push(this);
  }
  createDynamicsCompressor = () => new FakeNode();
  createGain = () => new FakeNode();
  createOscillator = () => new FakeNode();
  createBiquadFilter = () => new FakeNode();
  createBufferSource = () => new FakeNode();
  createBuffer = (_c: number, len: number) => ({ getChannelData: () => new Float32Array(len) });
}

type Sound = typeof import('./sound.ts');
let sound: Sound;
async function load(): Promise<Sound> {
  vi.resetModules();
  return import('./sound.ts');
}
const gesture = () => window.dispatchEvent(new Event('pointerdown'));
const latestCtx = () => audio.contexts[audio.contexts.length - 1];

beforeEach(async () => {
  localStorage.clear();
  audio.started = 0;
  audio.contexts.length = 0;
  audio.initialState = 'running';
  vi.stubGlobal('AudioContext', FakeAudioContext);
  sound = await load();
});
afterEach(() => vi.unstubAllGlobals());

describe('mute', () => {
  it('defaults to unmuted', () => {
    expect(sound.isMuted()).toBe(false);
  });

  it('setMuted persists to localStorage and is restored on reload', async () => {
    sound.setMuted(true);
    expect(sound.isMuted()).toBe(true);
    expect(localStorage.getItem('buddies.muted')).toBe('1');
    const reloaded = await load();
    expect(reloaded.isMuted()).toBe(true);
    reloaded.setMuted(false);
    expect(localStorage.getItem('buddies.muted')).toBe('0');
  });

  it('useMuted re-renders on change and its setter works', () => {
    const { result } = renderHook(() => sound.useMuted());
    expect(result.current[0]).toBe(false);
    act(() => result.current[1](true));
    expect(result.current[0]).toBe(true);
    act(() => sound.setMuted(false));
    expect(result.current[0]).toBe(false);
  });

  it('survives storage being unavailable', async () => {
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied');
    });
    const s = await load();
    expect(s.isMuted()).toBe(false);
    expect(() => s.setMuted(true)).not.toThrow();
    expect(s.isMuted()).toBe(true);
    spy.mockRestore();
    set.mockRestore();
  });
});

describe('play', () => {
  it('is silent before the first user gesture (no AudioContext yet)', () => {
    sound.play('move');
    expect(audio.started).toBe(0);
  });

  it('plays every sound after a gesture unlocks audio', () => {
    gesture();
    expect(audio.contexts.length).toBeGreaterThan(0);
    for (const n of ['click', 'move', 'capture', 'snap', 'turn', 'win', 'lose', 'draw', 'chat'] as const) {
      const before = audio.started;
      sound.play(n);
      expect(audio.started, n).toBeGreaterThan(before);
    }
  });

  it('does nothing while muted', () => {
    gesture();
    sound.setMuted(true);
    sound.play('win');
    expect(audio.started).toBe(0);
  });

  it('a suspended context is resumed instead of playing', () => {
    audio.initialState = 'suspended';
    gesture();
    const ctx = latestCtx();
    ctx.resume.mockClear();
    ctx.state = 'suspended';
    sound.play('click');
    expect(audio.started).toBe(0);
    expect(ctx.resume).toHaveBeenCalled();
  });

  it('does not throw when WebAudio is missing', async () => {
    vi.stubGlobal('AudioContext', undefined);
    const s = await load();
    expect(() => {
      gesture();
      s.play('click');
    }).not.toThrow();
  });
});
