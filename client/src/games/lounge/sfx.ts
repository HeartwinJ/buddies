/**
 * The lounge tables' synthesized sound (Blackjack, later Poker): chips, cards, table knocks, stings, and a
 * quiet lounge ambience. Generated with WebAudio on the shared bus (the global mute applies); no files.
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

const clack = (b: Bus, at: number, n: number) => {
  for (let i = 0; i < n; i++) {
    const t = at + i * 0.045;
    noise(b, t, 0.035, { freq: 3400 + Math.random() * 1500, q: 6, gain: 0.22, attack: 0.002, wet: 0.08 });
    tone(b, 2400 + Math.random() * 600, t, 0.04, { gain: 0.025, attack: 0.002, wet: 0.08 });
  }
};

export const lsfx = {
  /** Chips landing on a stack. */
  chips: (n = 3) => run((b) => clack(b, 0, n)),
  /** A stack sliding across the felt. */
  slide: () =>
    run((b) => {
      noise(b, 0, 0.22, { freq: 1800, q: 0.8, gain: 0.1, attack: 0.05, wet: 0.1 });
      clack(b, 0.2, 2);
    }),
  /** A card leaving the shoe. */
  deal: () => run((b) => noise(b, 0, 0.06, { type: 'highpass', freq: 5200, q: 0.7, gain: 0.2, attack: 0.002, wet: 0.08 })),
  /** A card turning over. */
  flip: () =>
    run((b) => {
      noise(b, 0, 0.045, { freq: 2600, q: 1.2, gain: 0.16, attack: 0.002, wet: 0.1 });
      tone(b, 900, 0, 0.035, { gain: 0.025, attack: 0.002, wet: 0.1 });
    }),
  /** Two taps on the felt ("hit me" / check). */
  knock: () =>
    run((b) => {
      for (const at of [0, 0.14]) {
        tone(b, 140, at, 0.08, { to: 90, gain: 0.3, attack: 0.003, wet: 0.05 });
        noise(b, at, 0.04, { freq: 900, q: 1, gain: 0.13, attack: 0.002, wet: 0.05 });
      }
    }),
  /** A flat-hand wave over the cards (stand). */
  wave: () => run((b) => noise(b, 0, 0.28, { freq: 700, to: 1600, q: 0.6, gain: 0.07, attack: 0.08, wet: 0.2 })),
  /** Neon banner / your turn. */
  neon: () =>
    run((b) => {
      tone(b, 880, 0, 0.55, { type: 'triangle', gain: 0.05, attack: 0.005, wet: 0.6 });
      tone(b, 1320, 0.08, 0.75, { type: 'triangle', gain: 0.035, attack: 0.005, wet: 0.6 });
    }),
  /** Big moment: dealer bust, dealer blackjack, all in. */
  sting: () =>
    run((b) => {
      [220, 277.2, 329.6, 415.3].forEach((f, i) => tone(b, f, i * 0.01, 1.1, { type: 'sawtooth', gain: 0.04, attack: 0.02, lp: 2400, wet: 0.5 }));
      tone(b, 55, 0, 0.9, { to: 40, gain: 0.3, attack: 0.005, wet: 0.2 });
      noise(b, 0, 0.4, { type: 'lowpass', freq: 400, q: 0.5, gain: 0.3, attack: 0.005, wet: 0.2 });
    }),
  /** A hand going bust. */
  bust: () =>
    run((b) => {
      tone(b, 120, 0, 0.5, { to: 45, gain: 0.4, attack: 0.005, wet: 0.2 });
      noise(b, 0, 0.25, { type: 'lowpass', freq: 300, q: 0.7, gain: 0.26, attack: 0.005, wet: 0.2 });
    }),
  /** A natural blackjack. */
  blackjack: () =>
    run((b) => {
      [392, 523.3, 659.3, 784].forEach((f, i) => tone(b, f, i * 0.05, 0.9, { type: 'triangle', gain: 0.08, attack: 0.005, wet: 0.5 }));
      tone(b, 1568, 0.25, 1.2, { gain: 0.04, attack: 0.005, wet: 0.7 });
    }),
  /** Winnings paid out. */
  win: () =>
    run((b) => {
      [523.3, 659.3, 784, 1046.5, 1318.5].forEach((f, i) => tone(b, f, i * 0.07, 0.45, { type: 'triangle', gain: 0.07, attack: 0.005, wet: 0.4 }));
      clack(b, 0.1, 4);
    }),
  /** A lost hand swept away. */
  lose: () => run((b) => tone(b, 196, 0, 0.45, { type: 'triangle', to: 150, gain: 0.08, attack: 0.01, wet: 0.3 })),
  /** A fresh shoe being shuffled. */
  riffle: () =>
    run((b) => {
      for (let i = 0; i < 22; i++) noise(b, i * 0.028, 0.02, { freq: 4000 + Math.random() * 2000, q: 1.5, gain: 0.07, attack: 0.002, wet: 0.1 });
    }),
  /** Tension: one heartbeat. */
  heart: () =>
    run((b) => {
      tone(b, 60, 0, 0.15, { to: 45, gain: 0.45, attack: 0.005, wet: 0.02 });
      tone(b, 55, 0.2, 0.17, { to: 42, gain: 0.3, attack: 0.005, wet: 0.02 });
    }),
};

export type LoungeSound = keyof typeof lsfx;

// ---------- ambience ----------

interface Ambience {
  stop(): void;
}

let current: Ambience | null = null;
const FADE = 1.6;

/** Low room tone, a distant murmur, a soft electric-piano pad with slow tremolo and the odd glass clink. */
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
    return f;
  };
  bed('lowpass', 380, 0.5, 0.04);
  const murmur = bed('bandpass', 600, 1.8, 0.02);
  const lfo = ctx.createOscillator();
  const lg = ctx.createGain();
  lfo.frequency.value = 0.17;
  lg.gain.value = 220;
  lfo.connect(lg).connect(murmur.frequency);
  lfo.start();
  sources.push(lfo);

  // Dm9 pad, very quiet, with a slow electric-piano tremolo.
  const pad = ctx.createGain();
  pad.gain.value = 0.014;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 1100;
  const trem = ctx.createOscillator();
  const tg = ctx.createGain();
  trem.frequency.value = 4.2;
  tg.gain.value = 0.005;
  trem.connect(tg).connect(pad.gain);
  trem.start();
  sources.push(trem);
  [146.8, 174.6, 220, 261.6, 329.6].forEach((f, i) => {
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = f;
    o.detune.value = i % 2 ? 6 : -6;
    o.connect(lp);
    o.start();
    sources.push(o);
  });
  lp.connect(pad);
  pad.connect(master);
  const wet = ctx.createGain();
  wet.gain.value = 0.5;
  pad.connect(wet).connect(b.verb);

  const sub: Bus = { ...b, out: master };
  const clink = () => {
    timers.push(
      setTimeout(
        () => {
          if (!isMuted()) {
            tone(sub, 2637, 0, 0.55, { gain: 0.01, attack: 0.002, wet: 0.8 });
            tone(sub, 3951, 0.01, 0.45, { gain: 0.007, attack: 0.002, wet: 0.8 });
          }
          clink();
        },
        6000 + Math.random() * 9000,
      ),
    );
  };
  clink();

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

/** Turn the lounge ambience on or off. Safe to call often; it starts only when the audio is usable. */
export function setLoungeAmbience(on: boolean) {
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
