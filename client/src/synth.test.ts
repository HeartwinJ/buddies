import { describe, expect, it, vi } from 'vitest';
import { envelope, noise, noiseBuffer, send, tone, type Bus } from './synth.ts';

// A recording WebAudio fake: every node keeps what it was connected to and its params record their automation.
class FakeParam {
  value = 0;
  setValueAtTime = vi.fn();
  exponentialRampToValueAtTime = vi.fn();
}
class FakeNode {
  kind: string;
  connections: unknown[] = [];
  constructor(kind: string) {
    this.kind = kind;
  }
  connect(n: unknown) {
    this.connections.push(n);
    return n;
  }
}
class FakeOsc extends FakeNode {
  type = 'sine';
  frequency = new FakeParam();
  start = vi.fn();
  stop = vi.fn();
}
class FakeGain extends FakeNode {
  gain = new FakeParam();
}
class FakeFilter extends FakeNode {
  type = 'lowpass';
  frequency = new FakeParam();
  Q = new FakeParam();
}
class FakeSource extends FakeNode {
  buffer: unknown = null;
  loop = false;
  start = vi.fn();
  stop = vi.fn();
}
function fakeCtx(sampleRate = 100, currentTime = 10) {
  const nodes: FakeNode[] = [];
  const add = <T extends FakeNode>(n: T) => (nodes.push(n), n);
  const ctx = {
    currentTime,
    sampleRate,
    nodes,
    createOscillator: () => add(new FakeOsc('osc')),
    createGain: () => add(new FakeGain('gain')),
    createBiquadFilter: () => add(new FakeFilter('filter')),
    createBufferSource: () => add(new FakeSource('source')),
    createBuffer: vi.fn((channels: number, length: number, rate: number) => {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { length, sampleRate: rate, getChannelData: (c: number) => data[c] };
    }),
  };
  return ctx;
}
function fakeBus(sampleRate?: number) {
  const ctx = fakeCtx(sampleRate);
  const bus = { ctx, out: new FakeNode('out'), verb: new FakeNode('verb') };
  return { bus: bus as unknown as Bus, ctx, out: bus.out, verb: bus.verb };
}
const of = <T,>(ctx: ReturnType<typeof fakeCtx>, kind: string) => ctx.nodes.filter((n) => n.kind === kind) as T[];

describe('noiseBuffer', () => {
  it('fills two seconds of white noise in [-1, 1] and reuses it for the same sample rate', () => {
    const ctx = fakeCtx(50);
    const buf = noiseBuffer(ctx as unknown as AudioContext);
    expect(ctx.createBuffer).toHaveBeenCalledWith(1, 100, 50);
    const d = buf.getChannelData(0);
    expect(d.length).toBe(100);
    expect([...d].every((x) => x >= -1 && x <= 1)).toBe(true);
    expect(new Set(d).size, 'it is noise, not silence').toBeGreaterThan(10);
    expect(noiseBuffer(ctx as unknown as AudioContext)).toBe(buf);
    expect(ctx.createBuffer).toHaveBeenCalledTimes(1);
  });

  it('is rebuilt when the context runs at a different sample rate', () => {
    const a = noiseBuffer(fakeCtx(60) as unknown as AudioContext);
    const other = fakeCtx(70);
    const b = noiseBuffer(other as unknown as AudioContext);
    expect(b).not.toBe(a);
    expect(b.sampleRate).toBe(70);
    expect(other.createBuffer).toHaveBeenCalledWith(1, 140, 70);
  });
});

describe('send', () => {
  it('connects dry to the bus output and a wet send to the reverb', () => {
    const { bus, ctx, out, verb } = fakeBus();
    const g = new FakeNode('src');
    send(bus, g as unknown as AudioNode, 0.4);
    expect(g.connections[0]).toBe(out);
    const [wet] = of<FakeGain>(ctx, 'gain');
    expect(wet.gain.value).toBe(0.4);
    expect(g.connections[1]).toBe(wet);
    expect(wet.connections).toEqual([verb]);
  });

  it('skips the reverb send when dry and honours a custom destination', () => {
    const { bus, ctx } = fakeBus();
    const g = new FakeNode('src');
    const dest = new FakeNode('dest');
    send(bus, g as unknown as AudioNode, 0, dest as unknown as AudioNode);
    expect(g.connections).toEqual([dest]);
    expect(ctx.nodes).toHaveLength(0);
  });
});

describe('envelope', () => {
  it('starts near silence, ramps to the peak after the attack and decays back', () => {
    const p = new FakeParam();
    envelope(p as unknown as AudioParam, 2, 0.1, 0.5, 1);
    expect(p.setValueAtTime).toHaveBeenCalledWith(0.0001, 2);
    expect(p.exponentialRampToValueAtTime.mock.calls).toEqual([
      [0.5, 2.1],
      [0.0001, 3.1],
    ]);
  });
});

describe('tone', () => {
  it('schedules a sine oscillator with defaults, relative to the context clock', () => {
    const { bus, ctx, out, verb } = fakeBus();
    tone(bus, 440, 0.5, 1);
    const [o] = of<FakeOsc>(ctx, 'osc');
    const [g, wet] = of<FakeGain>(ctx, 'gain');
    expect(o.type).toBe('sine');
    expect(o.frequency.setValueAtTime).toHaveBeenCalledWith(440, 10.5);
    expect(o.frequency.exponentialRampToValueAtTime).not.toHaveBeenCalled();
    expect(g.gain.exponentialRampToValueAtTime.mock.calls[0]).toEqual([0.2, 10.51]);
    expect(o.connections).toEqual([g]);
    expect(g.connections).toEqual([out, wet]);
    expect(wet.gain.value).toBe(0.3);
    expect(wet.connections).toEqual([verb]);
    expect(o.start).toHaveBeenCalledWith(10.5);
    expect(o.stop.mock.calls[0][0]).toBeCloseTo(11.56);
    expect(of(ctx, 'filter')).toHaveLength(0);
  });

  it('glides to `to`, routes through a lowpass when asked and stays dry with wet 0', () => {
    const { bus, ctx, out } = fakeBus();
    tone(bus, 200, 0, 0.5, { type: 'sawtooth', gain: 0.1, to: 100, attack: 0.1, wet: 0, lp: 800 });
    const [o] = of<FakeOsc>(ctx, 'osc');
    const [f] = of<FakeFilter>(ctx, 'filter');
    const gains = of<FakeGain>(ctx, 'gain');
    expect(o.type).toBe('sawtooth');
    expect(o.frequency.exponentialRampToValueAtTime).toHaveBeenCalledWith(100, 10.6);
    expect(f.type).toBe('lowpass');
    expect(f.frequency.value).toBe(800);
    expect(o.connections).toEqual([f]);
    expect(f.connections).toEqual([gains[0]]);
    expect(gains, 'no reverb send').toHaveLength(1);
    expect(gains[0].connections).toEqual([out]);
    expect(gains[0].gain.exponentialRampToValueAtTime.mock.calls[0]).toEqual([0.1, 10.1]);
  });
});

describe('noise', () => {
  it('plays a looping band-passed noise burst with defaults', () => {
    const { bus, ctx, out } = fakeBus(40);
    noise(bus, 1, 0.2);
    const [s] = of<FakeSource>(ctx, 'source');
    const [f] = of<FakeFilter>(ctx, 'filter');
    const [g] = of<FakeGain>(ctx, 'gain');
    expect(s.buffer).toBe(noiseBuffer(ctx as unknown as AudioContext));
    expect(s.loop).toBe(true);
    expect(f.type).toBe('bandpass');
    expect(f.frequency.setValueAtTime).toHaveBeenCalledWith(1000, 11);
    expect(f.frequency.exponentialRampToValueAtTime).not.toHaveBeenCalled();
    expect(f.Q.value).toBe(1);
    expect(s.connections).toEqual([f]);
    expect(f.connections).toEqual([g]);
    expect(g.connections[0]).toBe(out);
    expect(g.gain.exponentialRampToValueAtTime.mock.calls[0]).toEqual([0.2, 11.005]);
    expect(s.start).toHaveBeenCalledWith(11);
    expect(s.stop.mock.calls[0][0]).toBeCloseTo(11.255);
  });

  it('sweeps the filter when `to` is given and uses the requested shape', () => {
    const { bus, ctx } = fakeBus();
    noise(bus, 0, 0.3, { type: 'highpass', freq: 500, to: 2000, q: 4, gain: 0.5, attack: 0.1, wet: 0 });
    const [f] = of<FakeFilter>(ctx, 'filter');
    expect(f.type).toBe('highpass');
    expect(f.frequency.exponentialRampToValueAtTime).toHaveBeenCalledWith(2000, 10.4);
    expect(f.Q.value).toBe(4);
    expect(of(ctx, 'gain'), 'dry: no reverb send').toHaveLength(1);
  });
});
