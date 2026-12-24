import { report } from './report.ts';
import { SfuError, type Sfu, type TrackRef, type TrackWish } from './sfu.ts';

/**
 * How long we keep trying to close a microphone or camera that nobody was ever given. That's only to be tidy: with its
 * link ended nobody will be, so it can't be heard or seen even if its browser connects later. All else is watched for as
 * long as it matters, see `matters`: a browser can still connect after an hour (measured), and there's no known limit.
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

/**
 * Lets a number of requests through at a time. Shared by all links that wait for a browser to connect. People take
 * turns, however many requests each of them has waiting.
 */
export class Slots {
  private queues = new Map<string, (() => void)[]>();
  constructor(private free = 100) {}

  async run<T>(whose: string, request: () => Promise<T>): Promise<T> {
    if (this.free) this.free--;
    else await new Promise<void>((r) => this.queues.set(whose, [...(this.queues.get(whose) ?? []), r]));
    try {
      return await request();
    } finally {
      this.next();
    }
  }

  private next() {
    const [first] = this.queues;
    if (!first) return void this.free++;
    const [whose, [go, ...rest]] = first;
    // To the back of the line.
    this.queues.delete(whose);
    if (rest.length) this.queues.set(whose, rest);
    go();
  }
}

/** Where to get a track, and which link publishes it. */
type Source = { by?: Link };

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
  /** Ended, and nothing of it can be heard or seen any more. */
  private over = false;
  /** Someone could get what it publishes. */
  private given = false;
  /** The links whose tracks it was given, maybe closed since. */
  private sources = new Set<Link>();
  private receives = false;

  /** Being closed. */
  private pending = false;
  /** Tries at closing that went wrong for another reason than that the browser isn't connected. */
  private failures = 0;
  /** When we first heard that the browser has disconnected, if it still is. */
  private goneAt: number | null = null;

  constructor(
    private readonly sfu: Sfu,
    private readonly slots = new Slots(),
    private readonly whose = '',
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

  /** Publish a microphone or camera. Returns the answer, and where others can get it. */
  publish(offer: string, mid: string, trackName: string): Promise<{ answer: string; track: TrackRef & Source }> {
    return this.next(async (sessionId) => {
      const answer = await this.sfu.publish(sessionId, offer, mid, trackName);
      this.mids.add(mid);
      this.connectable = true;
      return { answer, track: { sessionId, trackName, by: this } };
    });
  }

  pull(tracks: (TrackWish & Source)[]) {
    return this.next(async (sessionId) => {
      // Also if no reply comes.
      for (const { by } of tracks) if (by) this.sources.add(by);
      this.receives ||= this.sources.size > 0;
      for (const s of this.sources) if (s.over) this.sources.delete(s);
      const r = await this.sfu.pull(sessionId, tracks);
      r.mids.forEach((mid, i) => {
        if (mid === null) return;
        this.mids.add(mid);
        if (tracks[i].by) tracks[i].by.given = true;
      });
      return r;
    });
  }

  /** Stop receiving some of it. Throws if that didn't work for all; then `end` is the way to make sure. */
  stop(mids: string[]) {
    return this.next(async (sessionId) => {
      const left = await this.sfu.close(sessionId, mids);
      for (const mid of mids) if (!left.includes(mid)) this.mids.delete(mid);
      if (left.length) throw new SfuError('still_open');
    });
  }

  setLayers(tracks: { mid: string; high: boolean }[]) {
    return this.next((sessionId) => this.sfu.setLayers(sessionId, tracks));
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
    this.ending ??= Promise.all([this.closeAll(), this.last])
      .then(() => this.closeAll())
      .then(() => {
        this.over = true;
      });
    return this.ending;
  }

  /** Ended, and still being watched, for whatever reason. */
  get watched() {
    return this.pending && !this.gone;
  }
  /** Ended, and not yet clear whether its browser ever connected. */
  get lingering() {
    return this.watched && !this.failures;
  }
  /** The links it was given something from that are still open. */
  get waitsFor(): Link[] {
    return [...this.sources].filter((s) => !s.over);
  }
  /** Its browser has disconnected; we only make sure that it stays that way. */
  get gone() {
    return this.goneAt !== null;
  }

  /**
   * Whether its browser could still hear, see, or be heard. For one that receives, that's until everything it was given
   * has been closed at its source, by when there's nothing left to receive. New microphones and cameras are new tracks,
   * which it was never given.
   */
  private matters(since: number): boolean {
    if (this.receives) return this.waitsFor.length > 0;
    return this.given || Date.now() - since < GIVE_UP_MS;
  }

  private async closeAll(): Promise<void> {
    if (!this.sessionId || !this.connectable) return;
    const since = Date.now();
    this.pending = true;
    let idle = false;
    while (this.mids.size || this.unsure) {
      const err: SfuError | null = await (idle ? this.slots.run(this.whose, () => this.tryClosing()) : this.tryClosing());
      if (!this.mids.size && !this.unsure) break;
      if (!isGone(err)) this.goneAt = null;
      else if (Date.now() - (this.goneAt ??= Date.now()) >= GONE_MS) break;
      // Nothing flows without a connection, but it must not start to.
      idle = isGone(err) || err?.status === 425;
      if (err && !idle) report('could not stop someone’s audio or video at Cloudflare yet; trying again', err.message);
      const wait = idle ? IDLE_DELAY_MS : troubleDelay(this.failures++);
      await new Promise((r) => setTimeout(r, wait).unref());
      if (!this.matters(since)) break;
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
