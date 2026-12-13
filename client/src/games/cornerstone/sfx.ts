/**
 * Cornerstone's synthesized sound: picking up, turning and dropping a piece, and a low knock when a colour runs
 * out of moves. WebAudio on the shared bus (the global mute applies); no audio files.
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

export const csfx = {
  /** A piece lifted from the tray. */
  pick: () => run((b) => tone(b, 660, 0, 0.06, { type: 'triangle', gain: 0.08, attack: 0.003, wet: 0.05 })),
  /** A quarter turn or a flip. */
  turn: () => run((b) => noise(b, 0, 0.035, { freq: 3200, q: 5, gain: 0.12, attack: 0.002, wet: 0.04 })),
  /** A piece clicking onto the board: a wooden tap with a short body (bigger pieces sit a little lower). */
  place: (size = 5) =>
    run((b) => {
      noise(b, 0, 0.05, { type: 'lowpass', freq: 1400, q: 1, gain: 0.32, attack: 0.002, wet: 0.08 });
      tone(b, 300 - size * 20, 0, 0.12, { type: 'triangle', gain: 0.16, to: 160, attack: 0.003, wet: 0.1 });
    }),
  /** A colour has run out of moves. */
  out: () =>
    run((b) => {
      tone(b, 220, 0, 0.28, { type: 'triangle', gain: 0.1, to: 150, attack: 0.01, wet: 0.25 });
      tone(b, 165, 0.16, 0.4, { type: 'triangle', gain: 0.08, to: 110, attack: 0.01, wet: 0.25 });
    }),
  /** A try at an illegal spot. */
  nope: () => run((b) => tone(b, 150, 0, 0.1, { type: 'square', gain: 0.04, lp: 700, attack: 0.004, wet: 0.05 })),
};
