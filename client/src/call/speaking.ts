/** Telling speech from silence by loudness. */

/** RMS level of samples (−1 to 1) in dBFS; −100 for silence. */
export function rmsDb(samples: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return sum ? Math.max(-100, 10 * Math.log10(sum / samples.length)) : -100;
}

/** 0 to 1 for the level bars: a quiet room (−60 dBFS) to loud (−10 dBFS). */
export const meterLevel = (db: number) => Math.min(1, Math.max(0, (db + 60) / 50));

const START = { db: -48, ms: 80 };
/** Lower and longer than START, so pauses between words don't make it flicker. */
const STOP = { db: -56, ms: 500 };

export class SpeakingDetector {
  speaking = false;
  /** Since when the level has been past the threshold for changing over. */
  private since: number | null = null;

  update(db: number, now: number): boolean {
    if (this.speaking ? db >= STOP.db : db < START.db) this.since = null;
    else {
      this.since ??= now;
      if (now - this.since >= (this.speaking ? STOP : START).ms) {
        this.speaking = !this.speaking;
        this.since = null;
      }
    }
    return this.speaking;
  }
}
