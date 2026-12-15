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
  connections: unknown[] = [];
  gain = new FakeParam();
  frequency = new FakeParam();
  Q = new FakeParam();
  threshold = new FakeParam();
  ratio = new FakeParam();
  type = '';
  buffer: unknown = null;
  connect(n: unknown) {
    this.connections.push(n);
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
  createConvolver = () => new FakeNode();
  createBuffer = vi.fn((channels: number, len: number) => {
    const data = Array.from({ length: channels }, () => new Float32Array(len));
    return { numberOfChannels: channels, length: len, getChannelData: (c: number) => data[c] };
  });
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

describe('audio context creation', () => {
  it('falls back to the prefixed webkitAudioContext', async () => {
    vi.stubGlobal('AudioContext', undefined);
    vi.stubGlobal('webkitAudioContext', FakeAudioContext);
    const s = await load();
    audio.contexts.length = 0;
    gesture();
    expect(audio.contexts.length).toBeGreaterThan(0);
    s.play('click');
    expect(audio.started).toBeGreaterThan(0);
  });

  it('stays silent when the AudioContext constructor throws', async () => {
    vi.stubGlobal(
      'AudioContext',
      class {
        constructor() {
          throw new Error('no audio device');
        }
      },
    );
    const s = await load();
    expect(() => gesture()).not.toThrow();
    s.play('win');
    expect(audio.started).toBe(0);
    expect(s.audioBus()).toBeNull();
  });

  it('swallows a rejected resume()', async () => {
    audio.initialState = 'suspended';
    const resume = vi.fn(() => Promise.reject(new Error('not allowed')));
    vi.stubGlobal(
      'AudioContext',
      class extends FakeAudioContext {
        resume = resume as any;
      },
    );
    const s = await load();
    gesture();
    s.play('click');
    expect(s.audioBus()).toBeNull();
    await Promise.resolve();
    expect(resume).toHaveBeenCalled();
    expect(audio.started).toBe(0);
  });

  it('the mute flag defaults to off when storage cannot even be read', async () => {
    vi.stubGlobal('localStorage', {
      getItem() {
        throw new Error('denied');
      },
      setItem() {
        throw new Error('denied');
      },
    });
    const s = await load();
    expect(s.isMuted()).toBe(false);
  });

  it('setMuted to the current value notifies no one', () => {
    const cb = vi.fn();
    sound.onAudioChange(cb);
    sound.setMuted(false);
    expect(cb).not.toHaveBeenCalled();
    expect(localStorage.getItem('buddies.muted')).toBeNull();
  });
});

describe('audioBus', () => {
  it('is null before the first gesture and while muted', () => {
    expect(sound.audioBus()).toBeNull();
    gesture();
    sound.setMuted(true);
    expect(sound.audioBus()).toBeNull();
  });

  it('returns the live graph with a decaying stereo reverb, built once', () => {
    gesture();
    const bus = sound.audioBus()!;
    expect(bus).not.toBeNull();
    const ctx = bus.ctx as unknown as FakeAudioContext;
    const verb = bus.verb as unknown as FakeNode;
    const ir = verb.buffer as { numberOfChannels: number; length: number; getChannelData(c: number): Float32Array };
    expect(ir.numberOfChannels).toBe(2);
    expect(ir.length).toBe(Math.floor(ctx.sampleRate * 2.6));
    for (const c of [0, 1]) {
      const d = ir.getChannelData(c);
      expect(Math.max(...d.map(Math.abs))).toBeLessThanOrEqual(1);
      // The tail is quieter than the head.
      const head = d.slice(0, 500).reduce((a, x) => a + Math.abs(x), 0);
      const tail = d.slice(-500).reduce((a, x) => a + Math.abs(x), 0);
      expect(tail).toBeLessThan(head);
    }
    // verb → wet gain (0.4) → out
    const wet = verb.connections[0] as FakeNode;
    expect(wet.gain.value).toBe(0.4);
    expect(wet.connections[0]).toBe(bus.out);
    expect((bus.out as unknown as FakeNode).gain.value).toBe(0.55);
    const again = sound.audioBus()!;
    expect(again.verb).toBe(bus.verb);
    expect(ctx.createBuffer).toHaveBeenCalledTimes(1);
  });

  it('a suspended context returns null and is nudged to resume', () => {
    gesture();
    const ctx = sound.audioBus()!.ctx as unknown as FakeAudioContext;
    ctx.state = 'suspended';
    ctx.resume.mockClear();
    expect(sound.audioBus()).toBeNull();
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    ctx.state = 'closed';
    ctx.resume.mockClear();
    expect(sound.audioBus()).toBeNull();
    expect(ctx.resume).not.toHaveBeenCalled();
  });
});

describe('onAudioChange', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('fires on mute changes, after gestures and on context state changes, until unsubscribed', () => {
    const cb = vi.fn();
    const off = sound.onAudioChange(cb);
    sound.setMuted(true);
    expect(cb).toHaveBeenCalledTimes(1);
    sound.setMuted(false);
    expect(cb).toHaveBeenCalledTimes(2);

    gesture();
    expect(cb).toHaveBeenCalledTimes(2);
    vi.runAllTimers();
    expect(cb).toHaveBeenCalledTimes(3);

    const ctx = sound.audioBus()!.ctx as unknown as AudioContext;
    expect(ctx.onstatechange).toBeTypeOf('function');
    const handler = ctx.onstatechange!;
    (handler as () => void)();
    expect(cb).toHaveBeenCalledTimes(4);
    // A second gesture keeps the same statechange handler.
    gesture();
    vi.runAllTimers();
    expect(ctx.onstatechange).toBe(handler);
    expect(cb).toHaveBeenCalledTimes(5);

    off();
    sound.setMuted(true);
    gesture();
    vi.runAllTimers();
    (handler as () => void)();
    expect(cb).toHaveBeenCalledTimes(5);
  });

  it('a gesture before any context exists still notifies listeners', async () => {
    vi.stubGlobal('AudioContext', undefined);
    const s = await load();
    const cb = vi.fn();
    s.onAudioChange(cb);
    gesture();
    vi.runAllTimers();
    expect(cb).toHaveBeenCalled();
    expect(s.audioBus()).toBeNull();
  });
});
