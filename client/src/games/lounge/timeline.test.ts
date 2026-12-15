import { describe, expect, it, vi } from 'vitest';
import { Timeline } from './timeline.ts';

function primed(now = 1000) {
  const tl = new Timeline();
  tl.primed = true;
  tl.now = now;
  return tl;
}

describe('Timeline', () => {
  it('registers what was already there before mount as past, without animation or sound', () => {
    const tl = new Timeline();
    tl.now = 500;
    const sound = vi.fn();
    const m = tl.at('card', 200, 300, sound);
    expect(m.fresh).toBe(false);
    expect(tl.past(m)).toBe(true);
    expect(tl.busy).toBe(false);
    expect(tl.takeSounds()).toEqual([]);
  });

  it('queues new moments one after another and remembers each one', () => {
    const tl = primed(1000);
    const a = tl.at('a', 170);
    const b = tl.at('b', 170);
    const c = tl.at('c', 100, 500);
    expect([a.at, b.at, c.at]).toEqual([1170, 1340, 1440]);
    expect(tl.at('b', 9999).at).toBe(1340);
    expect(tl.busy).toBe(true);
    expect(tl.cursor).toBe(1940);
    expect(tl.nextIn()).toBe(170);
  });

  it('shown() registers a moment and says whether it has come', () => {
    const tl = primed(1000);
    expect(tl.shown('a', 100)).toBe(false);
    expect(tl.shown('b')).toBe(false);
    tl.now = 1100;
    expect(tl.shown('a', 9999)).toBe(true);
    expect(tl.nextIn()).toBeNull();
  });

  it('starts from now when the queue has gone idle', () => {
    const tl = primed(1000);
    tl.at('a', 100, 100);
    tl.now = 5000;
    expect(tl.busy).toBe(false);
    expect(tl.at('b', 50).at).toBe(5050);
  });

  it('follow() times a moment off another without holding up the queue', () => {
    const tl = primed(1000);
    const a = tl.at('a', 0, 200);
    const end = tl.follow('a:end', a, 1300);
    expect(end.at).toBe(2300);
    expect(tl.cursor).toBe(1200);
    expect(tl.nextIn()).toBe(200);
  });

  it('hands out each sound once, with its time', () => {
    const tl = primed(1000);
    const s = vi.fn();
    tl.at('a', 300, 0, s);
    expect(tl.takeSounds()).toEqual([{ at: 1300, play: s }]);
    expect(tl.takeSounds()).toEqual([]);
  });

  it('skip() brings everything pending to now', () => {
    const tl = primed(1000);
    const a = tl.at('a', 500, 1000, vi.fn());
    tl.skip();
    expect(tl.past(a)).toBe(true);
    expect(tl.busy).toBe(false);
    expect(tl.takeSounds()).toEqual([]);
  });

  it('prune() forgets moments that no longer matter', () => {
    const tl = primed(1000);
    tl.at('h1:a', 10);
    tl.at('h2:a', 10);
    tl.prune((k) => k.startsWith('h2:'));
    // Forgotten: registering it again makes a new moment.
    expect(tl.at('h1:a', 10).at).toBeGreaterThan(1010);
  });
});
