/**
 * Short Fuse's synthesized sound: the fuse's tick (it quickens as the fuse burns), a pass, a miss, the pop,
 * a sparkle for the gem and a short sting for a new category. WebAudio on the shared bus (the global mute
 * applies); no audio files.
 */
import { audioBus } from '../../sound.ts';
import { noise, tone, type Bus } from '../../synth.ts';

function run(fn: (b: Bus) => void) {
  const b = audioBus();
  if (!b) return;
  try {
    fn(b);
  } catch {
    /* never let a sound break the game */
  }
}

export const sfx = {
  /** One tick of the burning fuse. */
  tick: () => run((b) => noise(b, 0, 0.02, { freq: 5200, q: 6, gain: 0.06, attack: 0.001, wet: 0.02 })),
  /** A good answer: the fuse goes on to the next player (higher for rarer answers). */
  pass: (tier = 1) =>
    run((b) => {
      const f = [0, 523, 659, 784][tier] ?? 523;
      tone(b, f, 0, 0.1, { type: 'triangle', gain: 0.08, attack: 0.003, wet: 0.1 });
      tone(b, f * 1.5, 0.06, 0.12, { type: 'triangle', gain: 0.06, attack: 0.003, wet: 0.12 });
    }),
  /** Not on the list, or already said. */
  miss: () => run((b) => tone(b, 160, 0, 0.12, { type: 'square', gain: 0.04, lp: 700, attack: 0.004, wet: 0.05 })),
  /** The fuse pops. */
  pop: () =>
    run((b) => {
      noise(b, 0, 0.5, { type: 'lowpass', freq: 900, to: 120, q: 0.8, gain: 0.5, attack: 0.002, wet: 0.3 });
      tone(b, 110, 0, 0.45, { type: 'sine', gain: 0.3, to: 40, attack: 0.002, wet: 0.2 });
      noise(b, 0.02, 0.12, { freq: 2600, q: 1, gain: 0.18, attack: 0.001, wet: 0.2 });
    }),
  /** The hidden gem was found. */
  gem: () =>
    run((b) => {
      [1319, 1568, 1976, 2637].forEach((f, k) => tone(b, f, k * 0.06, 0.25, { type: 'sine', gain: 0.05, attack: 0.003, wet: 0.45 }));
    }),
  /** A new category comes up. */
  category: () =>
    run((b) => {
      tone(b, 392, 0, 0.12, { type: 'triangle', gain: 0.07, attack: 0.004, wet: 0.2 });
      tone(b, 587, 0.1, 0.22, { type: 'triangle', gain: 0.07, attack: 0.004, wet: 0.25 });
    }),
};
