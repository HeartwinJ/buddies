/**
 * The games' synthesized sound effects and ambiences (Boomtown, Nightfall, the lounge tables, Codewords,
 * Cornerstone), played through sound.ts's shared bus on a recording WebAudio fake.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// ---------- a recording WebAudio fake ----------

const rec = vi.hoisted(() => {
  class Param {
    value = 0;
    setValueAtTime = vi.fn();
    exponentialRampToValueAtTime = vi.fn();
    cancelScheduledValues = vi.fn();
  }
  class Node {
    connections: unknown[] = [];
    constructor(public kind: string) {}
    connect(n: unknown) {
      this.connections.push(n);
      return n;
    }
    disconnect = vi.fn();
  }
  class Osc extends Node {
    type = 'sine';
    frequency = new Param();
    detune = new Param();
    start = vi.fn();
    stop = vi.fn();
  }
  class Gain extends Node {
    gain = new Param();
  }
  class Filter extends Node {
    type = 'lowpass';
    frequency = new Param();
    Q = new Param();
  }
  class Source extends Node {
    buffer: unknown = null;
    loop = false;
    loopStart = 0;
    start = vi.fn();
    stop = vi.fn();
  }
  const state = { nodes: [] as Node[], fail: null as string | null };
  const add = <T extends Node>(n: T) => {
    if (state.fail === n.kind) throw new Error('boom');
    state.nodes.push(n);
    return n;
  };
  class Ctx {
    state = 'running';
    currentTime = 5;
    sampleRate = 100;
    destination = new Node('destination');
    onstatechange: unknown = null;
    resume = () => Promise.resolve();
    createDynamicsCompressor = () => Object.assign(new Node('comp'), { threshold: new Param(), ratio: new Param() });
    createConvolver = () => Object.assign(new Node('convolver'), { buffer: null });
    createGain = () => add(new Gain('gain'));
    createOscillator = () => add(new Osc('osc'));
    createBiquadFilter = () => add(new Filter('filter'));
    createBufferSource = () => add(new Source('source'));
    createBuffer = (channels: number, length: number, sampleRate: number) => {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { length, sampleRate, getChannelData: (c: number) => data[c] };
    };
  }
  (globalThis as { AudioContext?: unknown }).AudioContext = Ctx;
  return { state, Osc, Gain, Filter, Source };
});

type Osc = InstanceType<typeof rec.Osc>;
type Gain = InstanceType<typeof rec.Gain>;
type Filter = InstanceType<typeof rec.Filter>;
type Source = InstanceType<typeof rec.Source>;

import { audioBus, setMuted } from '../sound.ts';
import { bsfx, setTownAmbience } from './boomtown/sfx.ts';
import { sfx, setAmbience } from './nightfall/sfx.ts';
import { lsfx, setLoungeAmbience } from './lounge/sfx.ts';
import { cwsfx } from './codewords/sfx.ts';
import { csfx } from './cornerstone/sfx.ts';
import { sfx as sdsfx } from './sudoku/sfx.ts';
import { sfx as sfsfx } from './shortfuse/sfx.ts';
import type { SceneId } from './nightfall/scenes.ts';

const nodes = () => rec.state.nodes;
const oscs = () => nodes().filter((n): n is Osc => n instanceof rec.Osc);
const sources = () => nodes().filter((n): n is Source => n instanceof rec.Source);
const filters = () => nodes().filter((n): n is Filter => n instanceof rec.Filter);
const gains = () => nodes().filter((n): n is Gain => n instanceof rec.Gain);
/** Start pitch of every oscillator a sound scheduled (tone() sets it with setValueAtTime). */
const pitches = () => oscs().map((o) => o.frequency.setValueAtTime.mock.calls[0]?.[0] ?? o.frequency.value);
const started = () => [...oscs(), ...sources()].filter((n) => n.start.mock.calls.length > 0).length;

beforeAll(() => {
  // The first user gesture unlocks the shared audio graph.
  window.dispatchEvent(new Event('pointerdown'));
});
beforeEach(() => {
  rec.state.nodes.length = 0;
  rec.state.fail = null;
  setMuted(false);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('the shared bus is live once a gesture has unlocked audio', () => {
  expect(audioBus()).not.toBeNull();
});

// ---------- one-shot effects ----------

const ONE_SHOTS: [string, Record<string, () => void>][] = [
  ['boomtown', bsfx as Record<string, () => void>],
  ['nightfall', { heartbeat: sfx.heartbeat, ready: sfx.ready, vote: sfx.vote }],
  ['lounge', lsfx as Record<string, () => void>],
  ['codewords', cwsfx as Record<string, () => void>],
  ['cornerstone', csfx as Record<string, () => void>],
  ['sudoku', sdsfx as Record<string, () => void>],
  ['shortfuse', sfsfx as Record<string, () => void>],
];

describe.each(ONE_SHOTS)('%s effects', (_game, effects) => {
  it.each(Object.keys(effects))('%s schedules sound on the bus', (name) => {
    effects[name]();
    expect(started(), name).toBeGreaterThan(0);
    // Everything that starts also stops: nothing is left droning.
    for (const n of [...oscs(), ...sources()]) expect(n.stop).toHaveBeenCalled();
  });

  it('every effect is silent while muted', () => {
    setMuted(true);
    for (const f of Object.values(effects)) f();
    expect(nodes()).toHaveLength(0);
  });

  it('an effect that throws mid-graph never breaks the game', () => {
    rec.state.fail = 'gain';
    for (const [name, f] of Object.entries(effects)) expect(f, name).not.toThrow();
    rec.state.fail = 'source';
    for (const [name, f] of Object.entries(effects)) expect(f, name).not.toThrow();
  });
});

describe('effect details', () => {
  it('boomtown: a token hop rises with each step and tops out after 14', () => {
    bsfx.step();
    bsfx.step(3);
    bsfx.step(14);
    bsfx.step(40);
    expect(pitches()).toEqual([520, 520 + 3 * 24, 520 + 14 * 24, 520 + 14 * 24]);
    expect(oscs().every((o) => o.type === 'triangle')).toBe(true);
  });

  it('boomtown: the dice rattle is nine clicks plus two settling knocks; the siren wails three times', () => {
    bsfx.dice();
    expect(sources()).toHaveLength(11);
    rec.state.nodes.length = 0;
    bsfx.siren();
    expect(oscs()).toHaveLength(6);
    expect(pitches()).toEqual([620, 900, 620, 900, 620, 900]);
    expect(oscs().every((o) => o.type === 'sawtooth')).toBe(true);
    expect(filters().every((f) => f.frequency.value === 2400)).toBe(true);
  });

  it('boomtown: fanfare climbs and the sad trombone falls', () => {
    bsfx.fanfare();
    expect(pitches()).toEqual([523, 659, 784, 1047]);
    rec.state.nodes.length = 0;
    bsfx.sad();
    expect(pitches()).toEqual([392, 370, 349, 262]);
  });

  it('boomtown: the tick is dry (no reverb send)', () => {
    bsfx.tick();
    expect(pitches()).toEqual([1400]);
    expect(gains()).toHaveLength(1);
  });

  it('lounge: chips clack n times; the counted-die tick climbs by semitones and caps at 18', () => {
    lsfx.chips();
    expect(sources()).toHaveLength(3);
    rec.state.nodes.length = 0;
    lsfx.chips(5);
    expect(sources()).toHaveLength(5);
    rec.state.nodes.length = 0;
    lsfx.tick();
    lsfx.tick(12);
    lsfx.tick(30);
    const p = pitches();
    expect(p[0]).toBeCloseTo(520 * 2 ** (1 / 12));
    expect(p[1]).toBeCloseTo(520 * 2 ** (1 / 12) * 2);
    expect(p[2]).toBeCloseTo(1040);
    expect(p[3]).toBeCloseTo(2080);
    expect(p[4]).toBeCloseTo(520 * 2 ** 1.5);
  });

  it('lounge: the riffle is 22 quick noise bursts and a roll is six fading ones', () => {
    lsfx.riffle();
    expect(sources()).toHaveLength(22);
    rec.state.nodes.length = 0;
    lsfx.roll();
    expect(filters().map((f) => f.frequency.setValueAtTime.mock.calls[0][0])).toEqual([2200, 2020, 1840, 1660, 1480, 1300]);
  });

  it('cornerstone: bigger pieces land lower', () => {
    csfx.place();
    csfx.place(1);
    expect(pitches()).toEqual([200, 280]);
  });

  it('codewords: the assassin is a falling detuned pair through a lowpass', () => {
    cwsfx.assassin();
    expect(pitches()).toEqual([110, 116]);
    expect(oscs().map((o) => o.frequency.exponentialRampToValueAtTime.mock.calls[0][0])).toEqual([55, 58]);
    expect(filters().filter((f) => f.frequency.value === 600)).toHaveLength(2);
  });

  it('nightfall: tally knocks once per row at the given spacing', () => {
    const t0 = audioBus()!.ctx.currentTime;
    sfx.tally(4, 1, 0.5);
    expect(sources()).toHaveLength(4);
    expect(sources().map((s) => s.start.mock.calls[0][0] - t0)).toEqual([1, 1.5, 2, 2.5]);
    rec.state.nodes.length = 0;
    sfx.tally(0, 0, 1);
    expect(nodes()).toHaveLength(0);
  });

  const SCENES: SceneId[] = ['intro', 'nightfall', 'taken', 'safe', 'gather', 'banished', 'spared', 'village', 'shades', 'trickster'];
  it.each(SCENES)('nightfall: the %s cutscene has a score', (id) => {
    sfx.scene(id);
    expect(started()).toBeGreaterThan(3);
  });

  it('nightfall: scenes are silent while muted', () => {
    setMuted(true);
    for (const id of SCENES) sfx.scene(id);
    expect(nodes()).toHaveLength(0);
  });
});

// ---------- ambiences ----------

/** The master gain an ambience fades in: the first gain node, connected straight to the bus output. */
const masterOf = () => gains().find((g) => g.connections[0] === audioBus()!.out)!;

describe('boomtown town ambience', () => {
  afterEach(() => setTownAmbience(false));

  it('fades in a noise bed and a breeze, starts once, and fades out cleanly', () => {
    vi.useFakeTimers();
    setTownAmbience(true);
    const master = masterOf();
    expect(master.gain.setValueAtTime).toHaveBeenCalledWith(0.0001, 5);
    expect(master.gain.exponentialRampToValueAtTime).toHaveBeenCalledWith(1, 7.5);
    const beds = sources();
    expect(beds).toHaveLength(2);
    expect(beds.every((s) => s.loop && s.start.mock.calls.length === 1)).toBe(true);
    expect(filters().map((f) => [f.type, f.frequency.value])).toEqual([
      ['lowpass', 320],
      ['bandpass', 900],
    ]);
    const [lfo] = oscs();
    expect(lfo.frequency.value).toBe(0.08);

    const count = nodes().length;
    setTownAmbience(true);
    expect(nodes(), 'already running: nothing new').toHaveLength(count);

    setTownAmbience(false);
    expect(master.gain.cancelScheduledValues).toHaveBeenCalled();
    expect(master.gain.exponentialRampToValueAtTime).toHaveBeenLastCalledWith(0.0001, 5 + 1.6);
    for (const s of [...beds, lfo]) expect(s.stop).toHaveBeenCalledWith(5 + 1.6 + 0.1);
    expect(master.disconnect).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2000);
    expect(master.disconnect).toHaveBeenCalled();
  });

  it('chimes now and then, but not while muted, and stops chiming when turned off', () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    setTownAmbience(true);
    const before = oscs().length;
    vi.advanceTimersByTime(7000 + 0.5 * 9000);
    const chimes = oscs().slice(before);
    expect(chimes).toHaveLength(2);
    expect(chimes.map((o) => o.frequency.setValueAtTime.mock.calls[0][0])).toEqual([523, 523 * 1.5]);
    // Chimes go through the ambience's own master, so they fade with it.
    const master = masterOf();
    expect(gains().some((g) => g.connections[0] === master)).toBe(true);

    setMuted(true);
    vi.advanceTimersByTime(11500);
    expect(oscs()).toHaveLength(before + 2);
    setMuted(false);
    vi.advanceTimersByTime(11500);
    expect(oscs()).toHaveLength(before + 4);

    setTownAmbience(false);
    vi.advanceTimersByTime(60_000);
    expect(oscs()).toHaveLength(before + 4);
  });

  it('does not start while muted, and a source that refuses to stop is tolerated', () => {
    setMuted(true);
    setTownAmbience(true);
    expect(nodes()).toHaveLength(0);
    setMuted(false);
    setTownAmbience(true);
    sources()[0].stop.mockImplementation(() => {
      throw new Error('already stopped');
    });
    expect(() => setTownAmbience(false)).not.toThrow();
    expect(oscs()[0].stop).toHaveBeenCalled();
  });

  it('a failure while building the graph leaves it off (and it can start later)', () => {
    rec.state.fail = 'source';
    expect(() => setTownAmbience(true)).not.toThrow();
    rec.state.fail = null;
    rec.state.nodes.length = 0;
    setTownAmbience(true);
    expect(sources()).toHaveLength(2);
  });
});

describe('lounge ambience', () => {
  afterEach(() => setLoungeAmbience(false));

  it('builds the room tone, murmur and a detuned Dm9 pad, and fades out', () => {
    vi.useFakeTimers();
    setLoungeAmbience(true);
    const master = masterOf();
    expect(master.gain.exponentialRampToValueAtTime).toHaveBeenCalledWith(1, 7.5);
    expect(sources()).toHaveLength(2);
    const pad = oscs().filter((o) => o.type === 'triangle');
    expect(pad.map((o) => o.frequency.value)).toEqual([146.8, 174.6, 220, 261.6, 329.6]);
    expect(pad.map((o) => o.detune.value)).toEqual([-6, 6, -6, 6, -6]);
    expect(oscs().map((o) => o.frequency.value).slice(0, 2)).toEqual([0.17, 4.2]);
    // Murmur LFO sweeps the murmur filter's frequency.
    const murmur = filters().find((f) => f.frequency.value === 600)!;
    const lfoGain = gains().find((g) => g.gain.value === 220)!;
    expect(lfoGain.connections[0]).toBe(murmur.frequency);
    // The pad has a reverb send.
    expect(gains().find((g) => g.gain.value === 0.5)!.connections[0]).toBe(audioBus()!.verb);

    const count = nodes().length;
    setLoungeAmbience(true);
    expect(nodes()).toHaveLength(count);

    const all = [...oscs(), ...sources()];
    setLoungeAmbience(false);
    for (const s of all) expect(s.stop).toHaveBeenCalledWith(5 + 1.6 + 0.1);
    vi.advanceTimersByTime(1900);
    expect(master.disconnect).toHaveBeenCalled();
  });

  it('a glass clinks now and then, unless muted', () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    setLoungeAmbience(true);
    const before = oscs().length;
    vi.advanceTimersByTime(6000);
    expect(oscs().slice(before).map((o) => o.frequency.setValueAtTime.mock.calls[0][0])).toEqual([2637, 3951]);
    setMuted(true);
    vi.advanceTimersByTime(6000);
    expect(oscs()).toHaveLength(before + 2);
  });

  it('survives a failure while building and a source that refuses to stop', () => {
    rec.state.fail = 'osc';
    expect(() => setLoungeAmbience(true)).not.toThrow();
    rec.state.fail = null;
    rec.state.nodes.length = 0;
    setLoungeAmbience(true);
    oscs()[0].stop.mockImplementation(() => {
      throw new Error('already stopped');
    });
    expect(() => setLoungeAmbience(false)).not.toThrow();
    expect(sources()[0].stop).toHaveBeenCalled();
  });

  it('stays off while muted', () => {
    setMuted(true);
    setLoungeAmbience(true);
    expect(nodes()).toHaveLength(0);
  });
});

describe('nightfall ambience', () => {
  afterEach(() => setAmbience(null));

  it('night: one swept noise bed, crickets often and an owl now and then', () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0.25);
    setAmbience('night');
    expect(sources()).toHaveLength(1);
    expect(sources()[0].loopStart).toBe(0.25);
    expect(filters()[0].frequency.value).toBe(520);
    const lfo = oscs()[0];
    expect(lfo.frequency.value).toBe(0.09);
    // Crickets every 1.2 + 0.25 * 2.2 = 1.75 s; random < 0.5 → a second chirp group too (3 + 3 tones).
    const before = oscs().length;
    vi.advanceTimersByTime(1750);
    expect(oscs().slice(before).map((o) => o.frequency.setValueAtTime.mock.calls[0][0])).toEqual(Array(6).fill(4500));
    // The owl: every 16 + 0.25 * 18 = 20.5 s.
    vi.advanceTimersByTime(20_500 - 1750);
    expect(pitches()).toContain(410);
  });

  it('night: a lone cricket group when the dice say so', () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0.9);
    setAmbience('night');
    const before = oscs().length;
    vi.advanceTimersByTime((1.2 + 0.9 * 2.2) * 1000);
    expect(oscs().length - before).toBe(3);
  });

  it('day: two beds plus a murmur tremolo and birdsong; no drone', () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0.2);
    setAmbience('day');
    expect(sources()).toHaveLength(2);
    expect(filters().map((f) => f.frequency.value)).toEqual([900, 340]);
    expect(oscs().some((o) => o.type === 'sawtooth')).toBe(false);
    const trem = oscs().find((o) => o.frequency.value === 0.3)!;
    expect(trem.start).toHaveBeenCalled();
    const before = oscs().length;
    // every 1.8 + 0.2 * 3.2 = 2.44 s; base 2000 + 0.2 * 900 = 2180; random < 0.4 → a second chirp
    vi.advanceTimersByTime(2440);
    const chirps = oscs().slice(before).map((o) => o.frequency.setValueAtTime.mock.calls[0][0]);
    expect(chirps).toHaveLength(4);
    expect(chirps[0]).toBeCloseTo(2180);
    expect(chirps[2]).toBeCloseTo(2180 * 1.1);
  });

  it('vote: adds the low sawtooth drone and slows the birds', () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0.9);
    setAmbience('vote');
    const drone = oscs().filter((o) => o.type === 'sawtooth');
    expect(drone.map((o) => o.frequency.value)).toEqual([55, 82.4]);
    const before = oscs().length;
    vi.advanceTimersByTime(2000);
    expect(oscs()).toHaveLength(before);
    vi.advanceTimersByTime((4 + 0.9 * 5) * 1000 - 2000);
    expect(oscs().length - before, 'random ≥ 0.4: a single chirp (two tones)').toBe(2);
  });

  it('cross-fades only when the kind changes, and goes quiet with null or mute', () => {
    vi.useFakeTimers();
    setAmbience('night');
    const nightMaster = masterOf();
    const count = nodes().length;
    setAmbience('night');
    expect(nodes()).toHaveLength(count);

    setAmbience('day');
    expect(nightMaster.gain.cancelScheduledValues).toHaveBeenCalled();
    expect(nodes().length).toBeGreaterThan(count);
    const dayMaster = gains().filter((g) => g.connections[0] === audioBus()!.out)[1];
    expect(dayMaster).toBeDefined();

    setMuted(true);
    setAmbience('day');
    expect(dayMaster.gain.cancelScheduledValues).toHaveBeenCalled();
    setMuted(false);

    // Scheduled sounds are skipped while muted even if the bed is still fading.
    setAmbience('night');
    const before = oscs().length;
    setMuted(true);
    vi.advanceTimersByTime(40_000);
    expect(oscs()).toHaveLength(before);
    setMuted(false);

    setAmbience(null);
    vi.advanceTimersByTime(2000);
    expect(nightMaster.disconnect).toHaveBeenCalled();
  });

  it('survives a failure while building and a source that refuses to stop', () => {
    rec.state.fail = 'filter';
    expect(() => setAmbience('vote')).not.toThrow();
    rec.state.fail = null;
    setAmbience('vote');
    sources()[0].stop.mockImplementation(() => {
      throw new Error('already stopped');
    });
    expect(() => setAmbience(null)).not.toThrow();
    expect(oscs()[0].stop).toHaveBeenCalled();
  });
});
