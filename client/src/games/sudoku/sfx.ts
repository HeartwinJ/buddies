/**
 * Sudoku's synthesized sound: a soft tick for a digit, a lighter one for a note, a pop for a completed row,
 * column or box, a chime for a hint and a rising run when the puzzle is solved. WebAudio on the shared bus
 * (the global mute applies); no audio files.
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

/** Pentatonic steps for the digits, so typing a run of digits sounds musical rather than random. */
const STEP = [0, 0, 2, 4, 7, 9, 12, 14, 16, 19];
const pitch = (d: number) => 440 * 2 ** (STEP[Math.max(0, Math.min(9, d))] / 12);

export const sfx = {
  /** A digit placed (each digit has its own note). */
  place: (d = 5) => run((b) => tone(b, pitch(d), 0, 0.09, { type: 'triangle', gain: 0.07, attack: 0.003, wet: 0.08 })),
  /** A pencil note toggled. */
  note: () => run((b) => noise(b, 0, 0.03, { freq: 4200, q: 4, gain: 0.07, attack: 0.002, wet: 0.03 })),
  /** A digit cleared. */
  erase: () => run((b) => noise(b, 0, 0.06, { type: 'lowpass', freq: 1600, q: 1, gain: 0.12, attack: 0.004, wet: 0.04 })),
  /** A wrong digit (checking against the solution) or a key that does nothing. */
  nope: () => run((b) => tone(b, 150, 0, 0.12, { type: 'square', gain: 0.04, lp: 700, attack: 0.004, wet: 0.05 })),
  /** A row, column or box completed. */
  unit: () =>
    run((b) => {
      tone(b, 784, 0, 0.16, { type: 'sine', gain: 0.07, attack: 0.004, wet: 0.2 });
      tone(b, 1175, 0.05, 0.2, { type: 'sine', gain: 0.05, attack: 0.004, wet: 0.25 });
    }),
  /** A hint revealed a cell. */
  hint: () =>
    run((b) => {
      tone(b, 1319, 0, 0.18, { type: 'sine', gain: 0.05, attack: 0.004, wet: 0.35 });
      tone(b, 1760, 0.07, 0.22, { type: 'sine', gain: 0.04, attack: 0.004, wet: 0.35 });
    }),
  /** Someone else finished their race. */
  other: () => run((b) => tone(b, 523, 0, 0.3, { type: 'triangle', gain: 0.06, attack: 0.006, wet: 0.3 })),
  /** The puzzle is solved. */
  solved: () =>
    run((b) => {
      [523, 659, 784, 1047, 1319].forEach((f, k) => tone(b, f, k * 0.08, 0.35, { type: 'triangle', gain: 0.07, attack: 0.005, wet: 0.35 }));
    }),
};
