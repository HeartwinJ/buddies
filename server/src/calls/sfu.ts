import { CAMERA_LAYERS } from '../../../shared/calls.ts';

/**
 * Cloudflare Realtime SFU's HTTPS API (https://developers.cloudflare.com/realtime/sfu/api/). One session is one
 * WebRTC connection of one browser. Holds the app secret, which must never reach a client or the log.
 */

export const CLOUDFLARE = 'https://rtc.live.cloudflare.com/v1';
const TIMEOUT_MS = 8000;
/**
 * For requests that Cloudflare may hold on to before it answers: 11 s while a browser is still connecting, and "in
 * time" (it doesn't say how long) while a source sends nothing.
 */
const SLOW_MS = 16_000;

export type Fetch = typeof fetch;

export class SfuError extends Error {
  constructor(
    readonly code: string,
    readonly status = 0,
    /** No clear answer (a timeout, a server error), so it may have been done all the same. */
    readonly uncertain = false,
  ) {
    super(code);
  }
}

interface TrackResult {
  mid?: string;
  sessionId?: string;
  trackName?: string;
  errorCode?: string;
}
interface Reply {
  errorCode?: string;
  sessionId?: string;
  sessionDescription?: { type: string; sdp: string };
  requiresImmediateRenegotiation?: boolean;
  tracks?: (TrackResult & { status?: string })[];
}

/** A published microphone or camera, as the SFU knows it. */
export interface TrackRef {
  sessionId: string;
  trackName: string;
}
/** What to receive. `high`: which quality, of a camera that's sent in two. */
export interface TrackWish extends TrackRef {
  high?: boolean;
}

/**
 * Which quality to pass on. A high one that the sender has stopped sending makes way for the low one by itself. For a
 * receiver whose network can't take it, Cloudflare could do that too (priorityOrdering: 'asciibetical'), but with that
 * the high one often never arrives, on any network. So the receiver asks for the low one (see videoTransport.ts).
 */
const layer = (high: boolean) => ({
  preferredRid: high ? CAMERA_LAYERS.high : CAMERA_LAYERS.low,
  priorityOrdering: 'none',
  ridNotAvailable: 'asciibetical',
});

export class Sfu {
  constructor(
    private readonly app: { appId: string; appSecret: string },
    private readonly fetchFn: Fetch = fetch,
    private readonly timeoutMs = TIMEOUT_MS,
    private readonly slowMs = SLOW_MS,
  ) {}

  private async request(method: string, path: string, body?: object, timeoutMs = this.timeoutMs): Promise<Reply> {
    let status = 0;
    let reply: Reply;
    try {
      const res = await this.fetchFn(`${CLOUDFLARE}/apps/${encodeURIComponent(this.app.appId)}${path}`, {
        method,
        headers: { Authorization: `Bearer ${this.app.appSecret}`, ...(body && { 'Content-Type': 'application/json' }) },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      status = res.status;
      reply = (await res.json()) as Reply;
      if (!reply || typeof reply !== 'object') throw new TypeError('not an object');
    } catch (err) {
      const name = (err as Error)?.name;
      throw new SfuError(status ? 'unreadable_reply' : name === 'TimeoutError' ? 'timeout' : 'unreachable', status, true);
    }
    // Codes are plain words. Anything else could be the request echoed back, so it isn't kept.
    const code = typeof reply.errorCode === 'string' && /^\w{1,60}$/.test(reply.errorCode) ? reply.errorCode : null;
    if (reply.errorCode || status >= 400) throw new SfuError(code ?? `http_${status}`, status, status >= 500);
    return reply;
  }

  private session(id: string, path = '') {
    return `/sessions/${encodeURIComponent(id)}${path}`;
  }

  private tracksOf(reply: Reply) {
    return Array.isArray(reply.tracks) ? reply.tracks.filter((t) => t && typeof t === 'object') : [];
  }

  async newSession(): Promise<string> {
    const { sessionId } = await this.request('POST', '/sessions/new');
    if (typeof sessionId !== 'string' || !sessionId) throw new SfuError('unreadable_reply');
    return sessionId;
  }

  /** Publish the microphone or camera on `mid` of a browser's offer. Returns the answer. */
  async publish(sessionId: string, offer: string, mid: string, trackName: string): Promise<string> {
    const reply = await this.request('POST', this.session(sessionId, '/tracks/new'), {
      sessionDescription: { type: 'offer', sdp: offer },
      tracks: [{ location: 'local', mid, trackName }],
    });
    const [track] = this.tracksOf(reply);
    if (track?.errorCode) throw new SfuError(String(track.errorCode));
    if (!track || reply.sessionDescription?.type !== 'answer') throw new SfuError('unreadable_reply', 0, true);
    return reply.sessionDescription.sdp;
  }

  /**
   * Have `sessionId` receive others' microphones or cameras. Each can fail on its own. An `offer` has to be answered with
   * `answer()` before anything else happens on this session.
   */
  async pull(sessionId: string, tracks: TrackWish[]): Promise<{ offer: string | null; mids: (string | null)[] }> {
    const reply = await this.request('POST', this.session(sessionId, '/tracks/new'), {
      tracks: tracks.map(({ sessionId, trackName, high }) => ({ location: 'remote', sessionId, trackName, ...(high !== undefined && { simulcast: layer(high) }) })),
    }, this.slowMs);
    const results = this.tracksOf(reply);
    const mids = tracks.map((t) => {
      const r = results.find((x) => x.sessionId === t.sessionId && x.trackName === t.trackName);
      return r && !r.errorCode && typeof r.mid === 'string' ? r.mid : null;
    });
    // Even when every track failed, Cloudflare may send a description. It only wants an answer if it says so.
    if (mids.every((m) => m === null) && reply.requiresImmediateRenegotiation !== true) return { offer: null, mids };
    if (reply.sessionDescription?.type !== 'offer') throw new SfuError('unreadable_reply', 0, true);
    return { offer: reply.sessionDescription.sdp, mids };
  }

  async answer(sessionId: string, sdp: string): Promise<void> {
    await this.request('PUT', this.session(sessionId, '/renegotiate'), { sessionDescription: { type: 'answer', sdp } });
  }

  /** Switch cameras that `sessionId` receives to another quality. */
  async setLayers(sessionId: string, tracks: { mid: string; high: boolean }[]): Promise<void> {
    const reply = await this.request('PUT', this.session(sessionId, '/tracks/update'), { tracks: tracks.map(({ mid, high }) => ({ mid, simulcast: layer(high) })) });
    const failed = this.tracksOf(reply).find((t) => t.errorCode);
    if (failed) throw new SfuError(String(failed.errorCode));
  }

  /** Stop tracks at once, without needing the browser's cooperation. Returns the ones that are still going. */
  async close(sessionId: string, mids: string[]): Promise<string[]> {
    const reply = await this.request('PUT', this.session(sessionId, '/tracks/close'), { tracks: mids.map((mid) => ({ mid })), force: true }, this.slowMs);
    const results = this.tracksOf(reply);
    return mids.filter((mid) => {
      const r = results.find((x) => x.mid === mid);
      // close_track_error: it wasn't there, or was closed already.
      return !r || (r.errorCode && r.errorCode !== 'close_track_error');
    });
  }

  /** The tracks a session has open, for when a reply that would have said so got lost. */
  async openTracks(sessionId: string): Promise<string[]> {
    const reply = await this.request('GET', this.session(sessionId), undefined, this.slowMs);
    return this.tracksOf(reply).flatMap((t) => (t.status !== 'inactive' && typeof t.mid === 'string' ? [t.mid] : []));
  }
}
