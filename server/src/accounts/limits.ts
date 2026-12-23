/** Attempts per key in a fixed window, in memory (a restart forgets them). */
export class RateLimiter {
  private hits = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly max: number,
    private readonly windowMs = 10 * 60_000,
  ) {}

  /**
   * Count an attempt before doing it, so parallel attempts can't slip through while a password is being checked.
   * Returns the seconds to wait if it's over the limit, else 0.
   */
  hit(key: string, now: number): number {
    let e = this.hits.get(key);
    if (!e || e.resetAt <= now) {
      if (this.hits.size >= 10_000) this.prune(now);
      e = { count: 0, resetAt: now + this.windowMs };
      this.hits.set(key, e);
    }
    e.count++;
    return e.count > this.max ? Math.ceil((e.resetAt - now) / 1000) : 0;
  }

  /** Whether the last hit was the first one over the limit (worth logging once). */
  justLocked(key: string): boolean {
    return this.hits.get(key)?.count === this.max + 1;
  }

  /**
   * Take one attempt back: it succeeded, and only failures should count. (Never clears the earlier failures: someone
   * with an account of their own could then sign in to it between guesses at another.)
   */
  refund(key: string) {
    const e = this.hits.get(key);
    if (e && e.count > 0) e.count--;
  }

  /** Seconds until `key` may try again, 0 if it may now. For limits that only count failures afterwards. */
  wait(key: string, now: number): number {
    const e = this.hits.get(key);
    return e && e.resetAt > now && e.count >= this.max ? Math.ceil((e.resetAt - now) / 1000) : 0;
  }

  prune(now: number) {
    for (const [k, e] of this.hits) if (e.resetAt <= now) this.hits.delete(k);
  }
}

/**
 * The part of an address to count attempts by: IPv4 whole, IPv6 by its /64, because one connection usually has all of
 * a /64 to pick addresses from.
 */
export function limitKey(ip: string): string {
  const v4 = ip.match(/\d+\.\d+\.\d+\.\d+$/);
  if (v4) return v4[0];
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const groups = tail === undefined ? h : [...h, ...Array<string>(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return `${groups.slice(0, 4).join(':')}::/64`;
}
