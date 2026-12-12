/**
 * Nightfall's synthesized sound: cutscene scores, small cues and looping day/night ambience.
 * Everything is generated with WebAudio on the shared bus from sound.ts (so the global mute applies); no files.
 */
import { audioBus, isMuted } from '../../sound.ts';
import type { SceneId } from './scenes.ts';

type Bus = NonNullable<ReturnType<typeof audioBus>>;

let noiseBuf: AudioBuffer | null = null;
function noiseBuffer(ctx: AudioContext) {
  if (!noiseBuf || noiseBuf.sampleRate !== ctx.sampleRate) {
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return noiseBuf;
}

function send(b: Bus, g: AudioNode, wet: number, dest: AudioNode = b.out) {
  g.connect(dest);
  if (wet > 0) {
    const s = b.ctx.createGain();
    s.gain.value = wet;
    g.connect(s).connect(b.verb);
  }
}

function envelope(p: AudioParam, t: number, attack: number, peak: number, decay: number) {
  p.setValueAtTime(0.0001, t);
  p.exponentialRampToValueAtTime(peak, t + attack);
  p.exponentialRampToValueAtTime(0.0001, t + attack + decay);
}

interface ToneOpts {
  type?: OscillatorType;
  gain?: number;
  to?: number;
  attack?: number;
  wet?: number;
  lp?: number;
}

function tone(b: Bus, f: number, at: number, dur: number, { type = 'sine', gain = 0.2, to, attack = 0.01, wet = 0.3, lp }: ToneOpts = {}) {
  const t = b.ctx.currentTime + at;
  const o = b.ctx.createOscillator();
  const g = b.ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + attack + dur);
  envelope(g.gain, t, attack, gain, dur);
  let n: AudioNode = o;
  if (lp) {
    const fl = b.ctx.createBiquadFilter();
    fl.type = 'lowpass';
    fl.frequency.value = lp;
    o.connect(fl);
    n = fl;
  }
  n.connect(g);
  send(b, g, wet);
  o.start(t);
  o.stop(t + attack + dur + 0.05);
}

interface NoiseOpts {
  type?: BiquadFilterType;
  freq?: number;
  to?: number;
  q?: number;
  gain?: number;
  attack?: number;
  wet?: number;
}

function noise(b: Bus, at: number, dur: number, { type = 'bandpass', freq = 1000, to, q = 1, gain = 0.2, attack = 0.005, wet = 0.3 }: NoiseOpts = {}) {
  const t = b.ctx.currentTime + at;
  const s = b.ctx.createBufferSource();
  const f = b.ctx.createBiquadFilter();
  const g = b.ctx.createGain();
  s.buffer = noiseBuffer(b.ctx);
  s.loop = true;
  f.type = type;
  f.frequency.setValueAtTime(freq, t);
  if (to) f.frequency.exponentialRampToValueAtTime(to, t + attack + dur);
  f.Q.value = q;
  envelope(g.gain, t, attack, gain, dur);
  s.connect(f).connect(g);
  send(b, g, wet);
  s.start(t);
  s.stop(t + attack + dur + 0.05);
}

// ---------- small motifs ----------

const chirp = (b: Bus, at: number, base = 2300) => {
  tone(b, base, at, 0.06, { to: base * 1.5, gain: 0.04, attack: 0.004, wet: 0.4 });
  tone(b, base * 1.3, at + 0.09, 0.05, { to: base * 1.05, gain: 0.035, attack: 0.004, wet: 0.4 });
};
const cricket = (b: Bus, at: number, gain = 0.025) => {
  for (let j = 0; j < 3; j++) tone(b, 4500, at + j * 0.04, 0.018, { gain, attack: 0.003, wet: 0.25 });
};
const hoot = (b: Bus, at: number) => {
  tone(b, 410, at, 0.32, { to: 370, gain: 0.1, attack: 0.06, wet: 0.6 });
  tone(b, 410, at + 0.5, 0.22, { to: 380, gain: 0.07, attack: 0.05, wet: 0.6 });
  tone(b, 400, at + 0.75, 0.36, { to: 360, gain: 0.09, attack: 0.05, wet: 0.6 });
};
const lub = (b: Bus, at: number, gain = 0.5) => {
  tone(b, 62, at, 0.14, { to: 42, gain, attack: 0.005, wet: 0.08 });
  tone(b, 54, at + 0.2, 0.16, { to: 40, gain: gain * 0.7, attack: 0.005, wet: 0.08 });
};
const drum = (b: Bus, at: number, gain = 0.5) => {
  tone(b, 95, at, 0.5, { to: 45, gain, attack: 0.003, wet: 0.3 });
  noise(b, at, 0.14, { type: 'lowpass', freq: 900, gain: gain / 2, wet: 0.2 });
};
const knock = (b: Bus, at: number) => {
  noise(b, at, 0.05, { freq: 700, q: 3, gain: 0.5, attack: 0.002, wet: 0.1 });
  tone(b, 180, at, 0.1, { to: 120, gain: 0.22, attack: 0.003, wet: 0.1 });
};
const dawnPad = (b: Bus) => {
  [261.6, 329.6, 392, 523.3].forEach((f, i) => tone(b, f, 0.2 + i * 0.12, 3, { type: 'triangle', gain: 0.05, attack: 1.2, lp: 1800, wet: 0.6 }));
  [1.1, 1.4, 1.55, 2.6, 2.9].forEach((t) => chirp(b, t));
};

// ---------- cutscene scores ----------

const SCORES: Record<SceneId, (b: Bus) => void> = {
  intro(b) {
    noise(b, 0, 4.5, { freq: 400, to: 700, q: 0.7, gain: 0.04, attack: 1.5, wet: 0.3 });
    [220, 261.6, 329.6, 440, 523.3, 659.3].forEach((f, i) => tone(b, f, 0.3 + i * 0.26, 1.6, { type: 'triangle', gain: 0.07, attack: 0.01, lp: 2600, wet: 0.7 }));
    tone(b, 55, 0.2, 4.2, { type: 'sawtooth', gain: 0.05, attack: 1.6, lp: 260, wet: 0.5 });
    tone(b, 880, 2.4, 2.4, { gain: 0.035, attack: 0.01, wet: 0.9 });
    tone(b, 1318.5, 2.55, 2.2, { gain: 0.025, attack: 0.01, wet: 0.9 });
  },
  nightfall(b) {
    tone(b, 55, 0, 3.6, { type: 'sawtooth', gain: 0.07, attack: 1.3, lp: 280, wet: 0.5 });
    tone(b, 82.4, 0.2, 3.4, { type: 'sawtooth', gain: 0.05, attack: 1.3, lp: 250, wet: 0.5 });
    noise(b, 0, 3.4, { freq: 450, to: 900, q: 0.7, gain: 0.05, attack: 1.4, wet: 0.2 });
    tone(b, 659, 1.3, 2.4, { gain: 0.035, attack: 0.9, wet: 0.8 });
    tone(b, 784, 1.6, 2.4, { gain: 0.03, attack: 0.9, wet: 0.8 });
    hoot(b, 1.8);
    for (let k = 0; k < 5; k++) cricket(b, 2.9 + k * 0.33);
  },
  taken(b) {
    dawnPad(b);
    tone(b, 90, 1.95, 1.3, { to: 36, gain: 0.45, attack: 0.005, wet: 0.4 });
    noise(b, 1.95, 0.5, { type: 'lowpass', freq: 500, gain: 0.3, wet: 0.3 });
    tone(b, 311, 2, 2.4, { gain: 0.06, attack: 0.005, wet: 0.8 });
    tone(b, 330, 2, 2.4, { gain: 0.05, attack: 0.005, wet: 0.8 });
    tone(b, 98, 2, 2.2, { type: 'sawtooth', gain: 0.05, attack: 0.3, lp: 400, wet: 0.6 });
  },
  safe(b) {
    dawnPad(b);
    [784, 988, 1175].forEach((f, i) => tone(b, f, 2.1 + i * 0.15, 1.8, { gain: 0.07, attack: 0.005, wet: 0.7 }));
  },
  gather(b) {
    drum(b, 0.15, 0.45);
    [196, 233.1, 293.7].forEach((f) => tone(b, f, 0.3, 3.2, { type: 'triangle', gain: 0.045, attack: 1.4, lp: 1400, wet: 0.6 }));
    [1.4, 1.75, 2.1, 2.45].forEach((t) => noise(b, t, 0.35, { freq: 1800, to: 600, q: 0.8, gain: 0.05, attack: 0.03, wet: 0.3 }));
    drum(b, 2.2, 0.35);
  },
  banished(b) {
    [0, 0.5, 1].forEach((k) => drum(b, k));
    noise(b, 1.3, 0.9, { freq: 600, to: 4000, q: 0.8, gain: 0.08, attack: 0.85, wet: 0.4 });
    [110, 130.8, 164.8].forEach((f) => tone(b, f, 2.25, 2.4, { type: 'sawtooth', gain: 0.06, attack: 0.02, lp: 900, wet: 0.6 }));
    tone(b, 440, 2.25, 1.4, { to: 220, gain: 0.06, attack: 0.01, wet: 0.7 });
    tone(b, 80, 2.25, 1, { to: 40, gain: 0.4, attack: 0.005, wet: 0.3 });
  },
  spared(b) {
    [0, 0.5, 1].forEach((k) => drum(b, k, 0.4));
    noise(b, 1.4, 2.2, { type: 'lowpass', freq: 1200, to: 300, gain: 0.06, attack: 0.3, wet: 0.4 });
    [196, 246.9, 293.7, 392].forEach((f, i) => tone(b, f, 2 + i * 0.05, 2.4, { type: 'triangle', gain: 0.05, attack: 0.4, lp: 1600, wet: 0.7 }));
  },
  village(b) {
    [392, 523.3, 659.3, 784].forEach((f, i) => tone(b, f, 0.15 + i * 0.15, 0.35, { type: 'triangle', gain: 0.12, attack: 0.01, wet: 0.4 }));
    [523.3, 659.3, 784, 1046.5].forEach((f) => tone(b, f, 0.8, 2.4, { type: 'triangle', gain: 0.06, attack: 0.03, lp: 3000, wet: 0.6 }));
    tone(b, 130.8, 0.8, 2.4, { type: 'triangle', gain: 0.12, attack: 0.03, wet: 0.4 });
    [1568, 2093, 1760, 2349, 2637].forEach((f, i) => tone(b, f, 1.1 + i * 0.17, 0.6, { gain: 0.03, attack: 0.004, wet: 0.8 }));
  },
  shades(b) {
    tone(b, 48, 0, 1.6, { to: 30, gain: 0.4, attack: 0.005, wet: 0.5 });
    [65.4, 69.3, 98].forEach((f) => tone(b, f, 0.1, 3.8, { type: 'sawtooth', gain: 0.07, attack: 1, lp: 380, wet: 0.6 }));
    noise(b, 0.8, 2.4, { freq: 3200, q: 2, gain: 0.035, attack: 0.9, wet: 0.6 });
    noise(b, 1.6, 1.6, { freq: 2400, q: 3, gain: 0.025, attack: 0.7, wet: 0.6 });
    lub(b, 1.4);
    lub(b, 2.3);
    tone(b, 1244, 2.4, 2, { gain: 0.025, attack: 0.4, wet: 0.9 });
    tone(b, 1318, 2.4, 2, { gain: 0.02, attack: 0.4, wet: 0.9 });
  },
  trickster(b) {
    [523.3, 622.3, 587.3, 698.5, 659.3, 784, 740, 880].forEach((f, i) => tone(b, f, 0.1 + i * 0.11, 0.16, { type: 'triangle', gain: 0.1, attack: 0.004, wet: 0.25 }));
    tone(b, 180, 1.05, 0.5, { to: 950, type: 'triangle', gain: 0.12, attack: 0.01, wet: 0.3 });
    tone(b, 950, 1.6, 0.3, { to: 500, gain: 0.05, attack: 0.01, wet: 0.4 });
    [293.7, 370, 440, 523.3].forEach((f, i) => tone(b, f, 1.9 + i * 0.03, 1.8, { type: 'triangle', gain: 0.06, attack: 0.01, lp: 2400, wet: 0.6 }));
  },
};

function withBus(fn: (b: Bus) => void) {
  const b = audioBus();
  if (!b) return;
  try {
    fn(b);
  } catch {
    /* never let a sound break the game */
  }
}

export const sfx = {
  scene: (id: SceneId) => withBus(SCORES[id]),
  /** One heartbeat (call once a second in the last seconds of a timer). */
  heartbeat: () => withBus((b) => lub(b, 0)),
  ready: () => withBus((b) => {
    tone(b, 988, 0, 0.5, { gain: 0.08, wet: 0.4 });
    tone(b, 1318, 0.09, 0.7, { gain: 0.06, wet: 0.4 });
  }),
  vote: () => withBus((b) => {
    knock(b, 0);
    knock(b, 0.11);
  }),
  /** Tally rows landing one by one, starting `delay` seconds from now. */
  tally: (rows: number, delay: number, gap: number) => withBus((b) => {
    for (let i = 0; i < rows; i++) knock(b, delay + i * gap);
  }),
};

// ---------- ambience ----------

export type AmbienceKind = 'night' | 'day' | 'vote';

interface Running {
  kind: AmbienceKind;
  gain: GainNode;
  stop: () => void;
}

let current: Running | null = null;
const FADE = 1.6;

function startAmbience(b: Bus, kind: AmbienceKind): Running {
  const { ctx } = b;
  const master = ctx.createGain();
  master.gain.setValueAtTime(0.0001, ctx.currentTime);
  master.gain.exponentialRampToValueAtTime(1, ctx.currentTime + FADE);
  master.connect(b.out);
  const sources: AudioScheduledSourceNode[] = [];
  const timers: ReturnType<typeof setTimeout>[] = [];
  // Scheduled sounds go through their own bus so they fade with the bed.
  const sub: Bus = { ctx, out: master, verb: b.verb };

  const bed = (type: BiquadFilterType, freq: number, q: number, level: number, lfoHz: number, lfoDepth: number) => {
    const s = ctx.createBufferSource();
    s.buffer = noiseBuffer(ctx);
    s.loop = true;
    s.loopStart = Math.random();
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.value = level;
    const lfo = ctx.createOscillator();
    const lg = ctx.createGain();
    lfo.frequency.value = lfoHz;
    lg.gain.value = lfoDepth;
    lfo.connect(lg).connect(f.frequency);
    s.connect(f).connect(g).connect(master);
    s.start();
    lfo.start();
    sources.push(s, lfo);
    return g;
  };
  const every = (min: number, max: number, fn: () => void) => {
    const loop = () => {
      timers.push(
        setTimeout(
          () => {
            if (!isMuted()) fn();
            loop();
          },
          (min + Math.random() * (max - min)) * 1000,
        ),
      );
    };
    loop();
  };

  if (kind === 'night') {
    bed('bandpass', 520, 0.6, 0.05, 0.09, 280);
    every(1.2, 3.4, () => {
      cricket(sub, 0);
      if (Math.random() < 0.5) cricket(sub, 0.18);
    });
    every(16, 34, () => hoot(sub, 0));
  } else {
    bed('lowpass', 900, 0.5, 0.03, 0.07, 300);
    // Distant village murmur: a low band of noise that swells slowly.
    const murmur = bed('bandpass', 340, 1.2, 0.014, 0.05, 60);
    const trem = ctx.createOscillator();
    const tg = ctx.createGain();
    trem.frequency.value = 0.3;
    tg.gain.value = 0.006;
    trem.connect(tg).connect(murmur.gain);
    trem.start();
    sources.push(trem);
    every(kind === 'vote' ? 4 : 1.8, kind === 'vote' ? 9 : 5, () => {
      const base = 2000 + Math.random() * 900;
      chirp(sub, 0, base);
      if (Math.random() < 0.4) chirp(sub, 0.25, base * 1.1);
    });
    if (kind === 'vote') {
      for (const f of [55, 82.4]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = f;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 220;
        const g = ctx.createGain();
        g.gain.value = 0.018;
        o.connect(lp).connect(g).connect(master);
        o.start();
        sources.push(o);
      }
    }
  }

  return {
    kind,
    gain: master,
    stop() {
      timers.forEach(clearTimeout);
      const t = ctx.currentTime;
      master.gain.cancelScheduledValues(t);
      master.gain.setValueAtTime(Math.max(master.gain.value, 0.0001), t);
      master.gain.exponentialRampToValueAtTime(0.0001, t + FADE);
      for (const s of sources) {
        try {
          s.stop(t + FADE + 0.1);
        } catch {
          /* already stopped */
        }
      }
      setTimeout(() => master.disconnect(), (FADE + 0.3) * 1000);
    },
  };
}

/** Cross-fade to `kind` (or silence with null). Safe to call often: it only changes when the kind changes. */
export function setAmbience(kind: AmbienceKind | null) {
  const b = kind ? audioBus() : null;
  if (current && (current.kind !== kind || !b)) {
    current.stop();
    current = null;
  }
  if (!current && b && kind) {
    try {
      current = startAmbience(b, kind);
    } catch {
      current = null;
    }
  }
}
