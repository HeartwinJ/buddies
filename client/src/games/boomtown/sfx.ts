/**
 * Boomtown's synthesized sound: dice, footsteps, coins, the till, stamps, the siren, card flips, stings and an
 * optional town ambience. WebAudio on the shared bus (the global mute applies); no audio files.
 */
import { audioBus, isMuted } from '../../sound.ts';
import { noise, noiseBuffer, tone, type Bus } from '../../synth.ts';

function run(fn: (b: Bus) => void) {
  const b = audioBus();
  if (!b) return;
  try {
    fn(b);
  } catch {
    /* never let a sound break the game */
  }
}

export const bsfx = {
  /** Two dice rattling in the tray, then settling. */
  dice: () =>
    run((b) => {
      for (let k = 0; k < 9; k++) noise(b, k * 0.055 + Math.random() * 0.02, 0.04, { freq: 2500 + Math.random() * 1800, q: 6, gain: 0.22, attack: 0.002, wet: 0.08 });
      noise(b, 0.56, 0.06, { freq: 1800, q: 4, gain: 0.3, attack: 0.002, wet: 0.1 });
      noise(b, 0.62, 0.06, { freq: 2200, q: 4, gain: 0.26, attack: 0.002, wet: 0.1 });
    }),
  /** One hop of a token (pitch rises along the walk). */
  step: (k = 0) => run((b) => tone(b, 520 + Math.min(k, 14) * 24, 0, 0.07, { type: 'triangle', gain: 0.12, attack: 0.004, wet: 0.05 })),
  coin: () =>
    run((b) => {
      tone(b, 1900, 0, 0.12, { gain: 0.06, attack: 0.002, wet: 0.1 });
      tone(b, 2850, 0.04, 0.2, { gain: 0.045, attack: 0.002, wet: 0.1 });
    }),
  /** The till: money arrives. */
  ching: () =>
    run((b) => {
      noise(b, 0, 0.08, { freq: 3000, q: 1, gain: 0.1, attack: 0.002, wet: 0.2 });
      tone(b, 1568, 0.05, 0.5, { gain: 0.08, attack: 0.003, wet: 0.3 });
      tone(b, 2093, 0.09, 0.6, { gain: 0.06, attack: 0.003, wet: 0.3 });
    }),
  /** Something new on the board (an owner chip, a house). */
  pop: () => run((b) => tone(b, 320, 0, 0.12, { type: 'triangle', to: 640, gain: 0.14, attack: 0.004, wet: 0.1 })),
  gavel: () =>
    run((b) => {
      noise(b, 0, 0.12, { type: 'lowpass', freq: 260, q: 1, gain: 0.5, attack: 0.002, wet: 0.15 });
      tone(b, 140, 0, 0.18, { gain: 0.26, to: 70, attack: 0.003, wet: 0.15 });
    }),
  siren: () =>
    run((b) => {
      for (let k = 0; k < 3; k++) {
        tone(b, 620, k * 0.5, 0.25, { type: 'sawtooth', gain: 0.035, to: 900, lp: 2400, wet: 0.2 });
        tone(b, 900, k * 0.5 + 0.25, 0.25, { type: 'sawtooth', gain: 0.035, to: 620, lp: 2400, wet: 0.2 });
      }
    }),
  /** A card sliding off a deck / an offer arriving. */
  paper: () => run((b) => noise(b, 0, 0.18, { type: 'highpass', freq: 4000, q: 0.7, gain: 0.09, attack: 0.01, wet: 0.1 })),
  fanfare: () => run((b) => [523, 659, 784, 1047].forEach((f, k) => tone(b, f, k * 0.11, k === 3 ? 0.6 : 0.16, { type: 'triangle', gain: 0.09, attack: 0.005, wet: 0.35 }))),
  sad: () => run((b) => [392, 370, 349, 262].forEach((f, k) => tone(b, f, k * 0.28, k === 3 ? 0.8 : 0.26, { type: 'triangle', gain: 0.09, attack: 0.01, wet: 0.35 }))),
  /** The Lock-up door. */
  bars: () =>
    run((b) => {
      noise(b, 0, 0.15, { freq: 1500, q: 8, gain: 0.22, attack: 0.002, wet: 0.25 });
      tone(b, 220, 0, 0.3, { type: 'square', gain: 0.04, to: 110, lp: 1200, wet: 0.2 });
    }),
  unlock: () =>
    run((b) => {
      noise(b, 0, 0.05, { freq: 2600, q: 5, gain: 0.18, attack: 0.002, wet: 0.1 });
      tone(b, 660, 0.06, 0.18, { type: 'triangle', gain: 0.08, to: 990, wet: 0.2 });
    }),
  /** Money owed: a low thud. */
  thud: () => run((b) => tone(b, 110, 0, 0.35, { gain: 0.25, to: 60, attack: 0.004, wet: 0.2 })),
  tick: () => run((b) => tone(b, 1400, 0, 0.03, { gain: 0.04, attack: 0.002, wet: 0 })),
};

// ---------- ambience: a quiet town (a low street hum, a distant breeze, the odd far-off chime) ----------

interface Ambience {
  stop(): void;
}

let current: Ambience | null = null;
const FADE = 1.6;

function startAmbience(b: Bus): Ambience {
  const { ctx } = b;
  const master = ctx.createGain();
  master.gain.setValueAtTime(0.0001, ctx.currentTime);
  master.gain.exponentialRampToValueAtTime(1, ctx.currentTime + 2.5);
  master.connect(b.out);
  const sources: AudioScheduledSourceNode[] = [];
  const timers: ReturnType<typeof setTimeout>[] = [];

  const bed = (type: BiquadFilterType, freq: number, q: number, level: number) => {
    const s = ctx.createBufferSource();
    s.buffer = noiseBuffer(ctx);
    s.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.value = level;
    s.connect(f).connect(g).connect(master);
    s.start();
    sources.push(s);
    return { f, g };
  };
  bed('lowpass', 320, 0.5, 0.04);
  // A breeze that comes and goes.
  const breeze = bed('bandpass', 900, 0.9, 0.012);
  const lfo = ctx.createOscillator();
  const lg = ctx.createGain();
  lfo.frequency.value = 0.08;
  lg.gain.value = 0.01;
  lfo.connect(lg).connect(breeze.g.gain);
  lfo.start();
  sources.push(lfo);

  const sub: Bus = { ...b, out: master };
  const chime = () => {
    timers.push(
      setTimeout(
        () => {
          if (!isMuted()) {
            const base = [392, 440, 523, 587][Math.floor(Math.random() * 4)];
            tone(sub, base, 0, 1.4, { gain: 0.012, attack: 0.02, wet: 0.9 });
            tone(sub, base * 1.5, 0.35, 1.2, { gain: 0.008, attack: 0.02, wet: 0.9 });
          }
          chime();
        },
        7000 + Math.random() * 9000,
      ),
    );
  };
  chime();

  return {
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

/** Turn the town ambience on or off. Safe to call often; it starts only when the audio is usable. */
export function setTownAmbience(on: boolean) {
  const b = on ? audioBus() : null;
  if (current && !b) {
    current.stop();
    current = null;
  }
  if (!current && b) {
    try {
      current = startAmbience(b);
    } catch {
      current = null;
    }
  }
}
