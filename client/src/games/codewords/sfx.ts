/**
 * Codewords' synthesized sound: a clue being typed up, cards turning, a right / wrong card, and the assassin.
 * WebAudio on the shared bus (the global mute applies); no audio files.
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

export const cwsfx = {
  /** A clue arrives: a few typewriter keys and the carriage bell. */
  clue: () =>
    run((b) => {
      for (let k = 0; k < 4; k++) noise(b, k * 0.07, 0.03, { freq: 2600 + k * 150, q: 4, gain: 0.16, attack: 0.002, wet: 0.05 });
      tone(b, 1760, 0.32, 0.4, { gain: 0.05, attack: 0.002, wet: 0.3 });
    }),
  /** A card being marked. */
  mark: () => run((b) => tone(b, 880, 0, 0.05, { type: 'triangle', gain: 0.06, attack: 0.003, wet: 0.05 })),
  /** A card turning over. */
  flip: () => run((b) => noise(b, 0, 0.12, { type: 'highpass', freq: 2500, to: 5000, q: 0.8, gain: 0.12, attack: 0.01, wet: 0.08 })),
  /** One of yours. */
  good: () =>
    run((b) => {
      tone(b, 660, 0.12, 0.14, { type: 'triangle', gain: 0.1, attack: 0.004, wet: 0.2 });
      tone(b, 990, 0.22, 0.25, { type: 'triangle', gain: 0.09, attack: 0.004, wet: 0.25 });
    }),
  /** A bystander or the other team's card. */
  bad: () =>
    run((b) => {
      tone(b, 220, 0.12, 0.3, { type: 'triangle', gain: 0.1, to: 160, attack: 0.006, wet: 0.15 });
      noise(b, 0.12, 0.08, { type: 'lowpass', freq: 400, gain: 0.25, attack: 0.002, wet: 0.1 });
    }),
  /** The assassin. */
  assassin: () =>
    run((b) => {
      noise(b, 0.1, 0.4, { type: 'lowpass', freq: 300, to: 80, gain: 0.5, attack: 0.002, wet: 0.4 });
      tone(b, 110, 0.1, 1.2, { type: 'sawtooth', gain: 0.08, to: 55, lp: 600, attack: 0.01, wet: 0.5 });
      tone(b, 116, 0.1, 1.2, { type: 'sawtooth', gain: 0.06, to: 58, lp: 600, attack: 0.01, wet: 0.5 });
    }),
};
