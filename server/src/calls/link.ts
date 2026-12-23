import { report } from './report.ts';
import { SfuError, type Sfu, type TrackRef } from './sfu.ts';

/**
 * How long we keep trying to close tracks. It has to be longer than a browser that hasn't connected yet still could:
 * one that did later would be heard, or hear others, after it was removed. (Measured: it can after 6 minutes.)
 */
const GIVE_UP_MS = 60 * 60_000;
/** Waits between tries while Cloudflare has trouble: quick at first, then twice a minute. */
const troubleDelay = (failures: number) => Math.min(30_000, 500 * 2 ** failures);
/**
 * And while the browser isn't connected: not yet (425), or not any more (410). Cloudflare holds those replies back for
 * 11 and 5 s, the first only until it connects, so this hardly leaves a gap.
 */
const IDLE_DELAY_MS = 2000;
/** A lost connection can come back within 30 s, so only one that has been gone for longer is gone for good. */
const GONE_MS = 40_000;
const isGone = (err: SfuError | null) => err?.status === 410 || err?.status === 404;

/** Lets a number of requests through at a time, in turn. Shared by all links that wait for a browser to connect. */
export class Slots {
  private queue: (() => void)[] = [];
  constructor(private free = 100) {}

  async run<T>(request: () => Promise<T>): Promise<T> {
    if (this.free) this.free--;
    else await new Promise<void>((r) => this.queue.push(r));
    try {
      return await request();
    } finally {
      const next = this.queue.shift();
      if (next) next();
      else this.free++;
    }
  }
}

/**
 * One SFU session: one WebRTC connection of one person. Requests on it go out one at a time, as Cloudflare requires.
 *
 * Once `end` is called, every track on it gets closed at the SFU, also ones from a reply that was still on its way,
 * and with retries: a client that ignores being muted or removed must not be able to go on.
 */
export class Link {
  private sessionId: string | null = null;
  private mids = new Set<string>();
  /** The last request, done or not. */
  private last: Promise<unknown> = Promise.resolve();
  /** A reply got lost, so there may be tracks we don't know about. */
  private unsure = false;
  /** Both sides' descriptions have been exchanged. Before that no browser can connect, so there's nothing to stop. */
  private connectable = false;
  private ending: Promise<void> | null = null;

  /** Being closed. */
  private pending = false;
  /** Tries at closing that went wrong for another reason than that the browser isn't connected. */
  private failures = 0;
  /** When we first heard that the browser has disconnected, if it still is. */
  private goneAt: number | null = null;

  constructor(
    private readonly sfu: Sfu,
    private readonly slots = new Slots(),
  ) {}

  /** Run a request after the ones before it. Not at all if the link has ended by then. */
  private async next<T>(request: (sessionId: string) => Promise<T>): Promise<T> {
    const run = this.last.then(async () => {
      if (this.ended) throw new SfuError('ended');
      this.sessionId ??= await this.sfu.newSession();
      if (this.ended) throw new SfuError('ended');
      return request(this.sessionId);
    });
    this.last = run.catch((err) => {
      if (err instanceof SfuError && err.uncertain) this.unsure = true;
    });
    return run;
  }

  /** Publish a microphone. Returns the answer, and where others can get it. */
  publish(offer: string, mid: string, trackName: string): Promise<{ answer: string; track: TrackRef }> {
    return this.next(async (sessionId) => {
      const answer = await this.sfu.publish(sessionId, offer, mid, trackName);
      this.mids.add(mid);
      this.connectable = true;
      return { answer, track: { sessionId, trackName } };
    });
  }

  pull(tracks: TrackRef[]) {
    return this.next(async (sessionId) => {
      const r = await this.sfu.pull(sessionId, tracks);
      for (const mid of r.mids) if (mid !== null) this.mids.add(mid);
      return r;
    });
  }

  answer(sdp: string) {
    return this.next((sessionId) => {
      // Also if no reply comes.
      this.connectable = true;
      return this.sfu.answer(sessionId, sdp);
    });
  }

  get ended() {
    return this.ending !== null;
  }

  /** Resolves when nothing is flowing any more (or can't be stopped). */
  end(): Promise<void> {
    // What we know of goes right away; a request still under way may add to it.
    this.ending ??= Promise.all([this.closeAll(), this.last]).then(() => this.closeAll());
    return this.ending;
  }

  /** Ended, and not yet clear whether its browser ever connected. */
  get lingering() {
    return this.pending && !this.failures && !this.gone;
  }
  /** Its browser has disconnected; we only make sure that it stays that way. */
  get gone() {
    return this.goneAt !== null;
  }

  private async closeAll(): Promise<void> {
    if (!this.sessionId || !this.connectable) return;
    const until = Date.now() + GIVE_UP_MS;
    this.pending = true;
    let idle = false;
    while (this.mids.size || this.unsure) {
      const err: SfuError | null = await (idle ? this.slots.run(() => this.tryClosing()) : this.tryClosing());
      if (!this.mids.size && !this.unsure) break;
      if (!isGone(err)) this.goneAt = null;
      else if (Date.now() - (this.goneAt ??= Date.now()) >= GONE_MS) break;
      // Nothing flows without a connection, but it must not start to.
      idle = isGone(err) || err?.status === 425;
      if (err && !idle) report('could not stop someone’s audio at Cloudflare yet; trying again', err.message);
      const wait = idle ? IDLE_DELAY_MS : troubleDelay(this.failures++);
      if (Date.now() + wait > until) break;
      await new Promise((r) => setTimeout(r, wait).unref());
    }
    this.mids.clear();
    this.unsure = this.pending = false;
  }

  private async tryClosing(): Promise<SfuError | null> {
    const err = this.unsure ? await this.findTracks(this.sessionId!) : null;
    if (!this.mids.size || isGone(err) || err?.status === 425) return err;
    return (await this.closeTracks(this.sessionId!)) ?? err;
  }

  /** Learn what's open on the session. */
  private async findTracks(sessionId: string): Promise<SfuError | null> {
    try {
      for (const mid of await this.sfu.openTracks(sessionId)) this.mids.add(mid);
      this.unsure = false;
      return null;
    } catch (err) {
      return err as SfuError;
    }
  }

  private async closeTracks(sessionId: string): Promise<SfuError | null> {
    try {
      this.mids = new Set(await this.sfu.close(sessionId, [...this.mids]));
      return null;
    } catch (e) {
      return e as SfuError;
    }
  }
}
