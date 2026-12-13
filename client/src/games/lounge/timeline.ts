/**
 * The lounge tables' pacing. The server moves in jumps (a whole deal arrives in one update); the timeline
 * turns each newly seen thing (a card, a stamp, a banner…) into a moment on a queue, so they play one after
 * another instead of all at once. The component registers things in story order during render, shows each one
 * once its moment has come, and re-renders exactly when the next moment arrives.
 *
 * What's already on the table when the component mounts (joining or reconnecting) is registered as past: it
 * shows at once, without animating in.
 */
import { useEffect, useReducer, useRef } from 'react';

export interface Moment {
  /** performance.now() time it shows at. */
  at: number;
  /** Registered after mount: animate it in. */
  fresh: boolean;
}

export class Timeline {
  /** When the last queued moment is over. */
  cursor = 0;
  now = 0;
  primed = false;
  private moments = new Map<string, Moment>();
  private sounds: { at: number; play: () => void }[] = [];

  /**
   * The moment for `key`, created on first sight: `gap` ms after the queue's end (or now, if the queue is idle),
   * keeping the queue busy for `hold` ms more. `sound` plays when the moment arrives. `live`: play it even on
   * mount (e.g. the phase it opens has only just begun).
   */
  at(key: string, gap = 0, hold = 0, sound?: () => void, live = false): Moment {
    const seen = this.moments.get(key);
    if (seen) return seen;
    if (!this.primed && !live) {
      const m = { at: -Infinity, fresh: false };
      this.moments.set(key, m);
      return m;
    }
    const at = Math.max(this.now, this.cursor) + gap;
    this.cursor = at + hold;
    const m = { at, fresh: true };
    this.moments.set(key, m);
    if (sound) this.sounds.push({ at, play: sound });
    return m;
  }

  /** A moment `ms` after `base` (e.g. when a card has landed), outside the queue: the cursor doesn't move. */
  follow(key: string, base: Moment, ms: number): Moment {
    const seen = this.moments.get(key);
    if (seen) return seen;
    const m = { at: base.at + ms, fresh: base.fresh };
    this.moments.set(key, m);
    return m;
  }

  /** Has this moment come? */
  past(m: Moment): boolean {
    return m.at <= this.now;
  }

  /** Registers `key` (see at()) and says whether its moment has come. */
  shown(key: string, gap = 0, hold = 0, sound?: () => void): boolean {
    return this.at(key, gap, hold, sound).at <= this.now;
  }

  /** Something is still playing out. */
  get busy(): boolean {
    return this.cursor > this.now;
  }

  /** Ms until the next moment that hasn't shown yet, or null. */
  nextIn(): number | null {
    let next = Infinity;
    for (const m of this.moments.values()) if (m.at > this.now && m.at < next) next = m.at;
    if (this.cursor > this.now && this.cursor < next) next = this.cursor;
    return next === Infinity ? null : next - this.now;
  }

  takeSounds() {
    const s = this.sounds;
    this.sounds = [];
    return s;
  }

  /** Forget moments whose keys don't start with `keep` (e.g. the previous hand's). */
  prune(keep: (key: string) => boolean) {
    for (const k of this.moments.keys()) if (!keep(k)) this.moments.delete(k);
  }

  /** Jump to the end of the queue (skip the show). */
  skip() {
    for (const m of this.moments.values()) if (m.at > this.now) m.at = this.now;
    this.cursor = this.now;
    this.sounds = [];
  }
}

const clockNow = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * One timeline per mounted game. Call `tl.begin()` at the top of every render, then register moments; the hook
 * re-renders when the next one is due and plays their sounds on time.
 */
export function useTimeline() {
  const ref = useRef<Timeline | null>(null);
  if (!ref.current) ref.current = new Timeline();
  const tl = ref.current;
  const [, force] = useReducer((n: number) => n + 1, 0);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const wake = useRef<number | null>(null);

  useEffect(() => {
    tl.primed = true;
    const all = timers.current;
    return () => {
      all.forEach(clearTimeout);
      all.clear();
    };
  }, [tl]);

  // After every render: schedule the due sounds and the next re-render.
  useEffect(() => {
    const now = clockNow();
    const later = (ms: number, fn: () => void) => {
      const t = setTimeout(() => {
        timers.current.delete(t);
        fn();
      }, Math.max(0, ms));
      timers.current.add(t);
    };
    for (const s of tl.takeSounds()) later(s.at - now, s.play);
    const next = tl.nextIn();
    if (next == null) return;
    const due = tl.now + next;
    // One wake-up per moment, however many renders happen before it.
    if (wake.current != null && wake.current <= due && wake.current > now) return;
    wake.current = due;
    later(due - now + 5, () => {
      if (wake.current === due) wake.current = null;
      force();
    });
  });

  return {
    tl,
    begin() {
      tl.now = clockNow();
      return tl;
    },
    rerender: force,
  };
}
