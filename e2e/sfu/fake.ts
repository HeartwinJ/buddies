/**
 * A stand-in for Cloudflare's Realtime SFU, written from its documentation and OpenAPI schema
 * (https://developers.cloudflare.com/realtime/sfu/api/). It checks what the real one checks: the secret, the shape of
 * requests, one change at a time per session, and that offers get answered. What carries the media is pluggable: the
 * unit tests use none (`noMedia`), the browser tests a real browser (chromium.ts).
 *
 * Measured on the real one, beyond the documentation:
 * - Closing or inspecting a session whose browser isn't connected gets a 425 after 11 s, one that doesn't exist a 500.
 *   Inspecting one that was never used gets a 410 after 5 s, and so do both once the browser has disconnected.
 * - Asking for a track that never had any sound fails for it at once, with `not_found_track_error`. If that was all, there
 *   is still an offer, and nothing else works until it's answered. An unknown track gets no offer.
 * - A track that had sound before is passed on, even if nothing has been sent for 35 s.
 *
 * Simulcast is only acted out: a browser takes just one quality from another browser, so whoever asks for the low one gets
 * that made smaller here. Requests have to fit the documentation, but this can't show that Cloudflare takes both, sends
 * the one asked for, falls back to the other when it has to, or how much either costs.
 */
import { randomUUID } from 'node:crypto';

export interface Media {
  /** Take a browser's offer; returns the answer. */
  accept(session: string, offer: string): Promise<string>;
  /** Send published tracks, in the quality asked for if any, to a session: returns an offer and the media section of each. */
  send(session: string, from: { session: string; mid: string; rid?: string }[]): Promise<{ offer: string; mids: string[] }>;
  /** An offer without any of the tracks that were asked for; `lines`: with a media section for one all the same. */
  empty(session: string, lines: boolean): Promise<string>;
  finish(session: string, answer: string): Promise<void>;
  /** Send another quality from now on. */
  setLayer(session: string, mid: string, rid: string): Promise<void>;
  /** Stop a track, without telling the browser. */
  stop(session: string, mid: string): Promise<void>;
  /** The state of a session's connection, once descriptions have been exchanged. One that's lost is "closed", though it may come back. */
  state(session: string): Promise<'connecting' | 'connected' | 'closed'>;
  /** Packets received on a published track so far. */
  packets(session: string, mid: string): Promise<number>;
}

const SDP = 'v=0\r\no=- 0 0 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=rtpmap:111 opus/48000/2\r\n';
export const noMedia = (): Media => {
  const next = new Map<string, number>();
  return {
    accept: async () => SDP,
    send: async (session, from) => {
      const first = next.get(session) ?? 0;
      next.set(session, first + from.length);
      return { offer: SDP, mids: from.map((_, i) => String(first + i)) };
    },
    empty: async () => SDP,
    finish: async () => {},
    setLayer: async () => {},
    stop: async () => {},
    state: async () => 'connected',
    packets: async () => ++packets,
  };
};
/** Without media, every look finds new packets, so tracks are never silent. */
let packets = 0;

export interface FakeTrack {
  location: 'local' | 'remote';
  mid: string;
  trackName: string;
  /** The publisher, for a remote track. */
  sessionId?: string;
  open: boolean;
  /** For a published one: packets at the last look, and when they last went up. Null before the first. */
  packets: number;
  heardAt: number | null;
  /** Someone has asked for it with success. */
  passed?: boolean;
  /** For a published one: which connection of which browser it comes from. */
  ufrag?: string;
  kind: 'audio' | 'video';
  /** The qualities a published camera comes in, if more than one. */
  rids: string[];
  /** For a received one: the quality asked for. */
  rid?: string;
}
interface Session {
  tracks: FakeTrack[];
  /** It sent an offer that hasn't been answered. */
  offered: boolean;
  /** A request is under way. */
  busy: boolean;
  /** Descriptions were exchanged, so its browser can connect. */
  answered: boolean;
  /** Its browser had disconnected when we last looked. */
  gone: boolean;
  /** Which connection of which browser answered its offers. */
  ufrag?: string;
}

export type Op = 'new' | 'publish' | 'pull' | 'answer' | 'close' | 'update' | 'inspect' | 'turn';
/** What to do to a request: fail it, lose the reply (after doing it), or hold it until a promise resolves. */
export type Trouble = { status: number; code: string } | 'lose-reply' | Promise<unknown>;

const ufragOf = (sdp: string) => /a=ice-ufrag:(\S+)/.exec(sdp)?.[1];
const isRefusal = (t: unknown): t is { status: number; code: string } => !!t && typeof t === 'object' && 'code' in t;

export class FakeSfu {
  sessions = new Map<string, Session>();
  /** Every request, in order. */
  log: { op: Op; session?: string }[] = [];
  /** Requests that broke Cloudflare's rules on order. */
  overlaps = 0;
  /** How long it holds back "not connected yet", and "no sound from that track". */
  connectWaitMs = 11_000;
  unusedWaitMs = 5000;
  goneWaitMs = 5200;
  emptyWaitMs = 5000;
  /**
   * Documented, but not seen when measured, so only on in tests about it. A track is dropped after so long without a
   * packet (documented: 30 s; checked when it matters, and by `sweep`), and one that stopped sending gets
   * `empty_track_error` after so long.
   */
  idleMs = Infinity;
  quietMs = Infinity;
  /**
   * Tracks that fail the next time someone asks for them, as if their first packet were still on its way; and whether
   * the offer that comes with nothing but failures has a media section. (Cloudflare's has: one, inactive.)
   */
  failNext = new Map<FakeTrack, 'lines' | 'bare'>();
  /** Return something to disturb a request. */
  trouble: (op: Op, body: any) => Trouble | null | undefined = () => null;
  turnServers: unknown = [{ urls: ['stun:stun.example:3478', 'stun:stun.example:53'] }, { urls: ['turn:turn.example:3478?transport=udp'], username: 'u', credential: 'c' }];

  constructor(
    readonly app = { id: 'test-app', secret: 'test-app-secret' },
    readonly turn = { id: 'test-turn', token: 'test-turn-token' },
    private readonly media: Media = noMedia(),
  ) {}

  /** Published tracks that are open, i.e. that someone could be heard through. */
  publishing(): FakeTrack[] {
    return [...this.sessions.values()].flatMap((s) => (s.gone ? [] : s.tracks.filter((t) => t.location === 'local' && t.open)));
  }
  /** Tracks being sent to people: what Cloudflare charges for. Nothing goes to a browser that has no way to connect. */
  sending(): FakeTrack[] {
    return [...this.sessions.values()].flatMap((s) => (s.answered && !s.gone ? s.tracks : []).filter((t) => t.location === 'remote' && t.open && this.source(t)));
  }
  /** Cameras being sent: from and to which connection, and in which quality. */
  watching() {
    return [...this.sessions.values()].flatMap((s) => (s.answered && !s.gone ? s.tracks : []).flatMap((t) => (t.location === 'remote' && t.open && t.kind === 'video' && this.source(t) ? [{ from: this.source(t)!.ufrag, to: s.ufrag, rid: t.rid }] : [])));
  }
  count = (op: Op) => this.log.filter((l) => l.op === op).length;

  private source(t: { sessionId?: string; trackName?: string }) {
    return this.sessions.get(t.sessionId ?? '')?.tracks.find((s) => s.location === 'local' && s.open && s.trackName === t.trackName);
  }

  /** Look at the packets of every published track, and drop those that have been silent for too long. */
  async sweep() {
    for (const [id, s] of this.sessions) if (s.answered) s.gone = (await this.media.state(id)) === 'closed';
    for (const [id, s] of this.sessions) for (const t of s.tracks) if (t.location === 'local' && t.open) await this.look(id, t);
  }
  private async look(session: string, t: FakeTrack) {
    const packets = await this.media.packets(session, t.mid);
    if (packets > t.packets) {
      t.packets = packets;
      t.heardAt = Date.now();
    } else if (t.heardAt !== null && Date.now() - t.heardAt >= this.idleMs) {
      t.open = false;
      await this.media.stop(session, t.mid);
    }
  }

  /** Use in place of `fetch`. Honours the abort signal, like the real thing. */
  fetch = ((url: string, init: RequestInit = {}) =>
    new Promise<Response>((resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(init.signal!.reason));
      this.handle(init.method ?? 'GET', new URL(url).pathname.replace(/^\/v1/, ''), String(new Headers(init.headers).get('authorization')), init.body as string | undefined).then(
        (r) => r && resolve(new Response(JSON.stringify(r.body), { status: r.status })),
        reject,
      );
    })) as typeof fetch;

  /** Null: the reply was lost. */
  async handle(method: string, path: string, authorization: string, body?: string): Promise<{ status: number; body: any } | null> {
    const fail = (status: number, errorCode: string) => ({ status, body: { errorCode, errorDescription: `${errorCode} for ${authorization} and ${body}` } });
    const [, kind, app, , id, ...rest] = path.split('/');
    if (kind === 'turn') return this.credentials(path, authorization, fail);
    if (kind !== 'apps' || app !== this.app.id) return fail(404, 'not_found');
    if (authorization !== `Bearer ${this.app.secret}`) return fail(401, 'unauthorized');
    let json: any;
    try {
      json = body === undefined ? undefined : JSON.parse(body);
    } catch {
      return fail(400, 'decoding_error');
    }
    const action = `${method} ${rest.join('/')}`;
    const remote = json?.tracks?.[0]?.location === 'remote';
    const op: Op | undefined = method === 'POST' && id === 'new' ? 'new' : ({ 'POST tracks/new': remote ? 'pull' : 'publish', 'PUT renegotiate': 'answer', 'PUT tracks/close': 'close', 'PUT tracks/update': 'update', 'GET ': 'inspect' } as const)[action];
    if (!op) return fail(404, 'not_found');
    this.log.push({ op, session: op === 'new' ? undefined : id });
    const trouble = await this.trouble(op, json);
    if (isRefusal(trouble)) return fail(trouble.status, trouble.code);
    const reply = op === 'new' ? this.open(json, fail) : await this.change(op, id, json, fail);
    return trouble === 'lose-reply' ? null : reply;
  }

  private credentials(path: string, authorization: string, fail: (status: number, code: string) => { status: number; body: any }) {
    this.log.push({ op: 'turn' });
    if (path !== `/turn/keys/${this.turn.id}/credentials/generate-ice-servers` || authorization !== `Bearer ${this.turn.token}`) return fail(401, 'unauthorized');
    const trouble = this.trouble('turn', undefined);
    if (isRefusal(trouble)) return fail(trouble.status, trouble.code);
    return { status: 201, body: { iceServers: this.turnServers } };
  }

  private open(json: any, fail: (status: number, code: string) => { status: number; body: any }) {
    // "Send POST /sessions/new with no request body."
    if (json !== undefined) return fail(400, 'decoding_error');
    const sessionId = randomUUID().replaceAll('-', '');
    this.sessions.set(sessionId, { tracks: [], offered: false, busy: false, answered: false, gone: false });
    return { status: 201, body: { sessionId } };
  }

  private async change(op: Op, id: string, json: any, fail: (status: number, code: string) => { status: number; body: any }) {
    const s = this.sessions.get(id);
    if (!s) return op === 'close' || op === 'inspect' ? fail(500, 'internal_error') : fail(410, 'session_error');
    if (op === 'inspect' && !s.answered && !s.offered) {
      await new Promise((r) => setTimeout(r, this.unusedWaitMs));
      return fail(410, 'session_error');
    }
    // The first exchange of descriptions is what lets a browser connect.
    if (op === 'inspect' || op === 'close' || (s.answered && op !== 'answer')) {
      let state = s.answered ? await this.media.state(id) : 'connecting';
      if (state === 'connecting') {
        await new Promise((r) => setTimeout(r, this.connectWaitMs));
        state = s.answered ? await this.media.state(id) : state;
        if (state === 'connecting') return fail(425, 'session_error');
      }
      if (state === 'closed') {
        s.gone = true;
        await new Promise((r) => setTimeout(r, this.goneWaitMs));
        return fail(410, 'session_error');
      }
      s.gone = false;
    }
    if (op === 'inspect') return { status: 200, body: { tracks: s.tracks.map(({ open, packets: _p, heardAt: _h, ufrag: _u, passed: _d, kind: _k, rids: _r, rid: _i, ...t }) => ({ ...t, status: open ? 'active' : 'inactive' })), dataChannels: [] } };
    if (op === 'close') return this.close(id, s, json, fail);
    if (op === 'update') return this.update(id, s, json, fail);
    if (op === 'pull' && json?.tracks?.every((t: any) => !this.source(t)))
      return { status: 200, body: { requiresImmediateRenegotiation: false, tracks: json.tracks.map((t: any) => this.notFound(t)) } };
    // One change at a time, and an offer has to be answered before the next.
    if (s.busy || (s.offered && op !== 'answer')) {
      this.overlaps++;
      return fail(406, 'invalid_session_description');
    }
    s.busy = true;
    try {
      if (op === 'answer') return await this.answer(id, s, json, fail);
      const tracks: any[] = json?.tracks;
      if (!Array.isArray(tracks) || !tracks.length || tracks.length > 64 || new Set(tracks.map((t) => t.location)).size > 1) return fail(406, 'invalid_params');
      if (tracks.some((t) => this.wrongLayer(t.simulcast, this.source(t)))) return fail(400, 'invalid_params');
      return op === 'pull' ? await this.pull(id, s, tracks) : await this.publish(id, s, tracks, json.sessionDescription, fail);
    } finally {
      s.busy = false;
    }
  }

  private async publish(id: string, s: Session, tracks: any[], offer: any, fail: (status: number, code: string) => { status: number; body: any }) {
    if (offer?.type !== 'offer' || !offer.sdp) return fail(406, 'invalid_session_description');
    const sdp = await this.media.accept(id, offer.sdp);
    const kind = /^m=video/m.test(offer.sdp) ? 'video' : 'audio';
    const rids = /^a=simulcast:send (\S+)/m.exec(offer.sdp)?.[1].split(';') ?? [];
    for (const { mid, trackName } of tracks) s.tracks.push({ location: 'local', mid, trackName, open: true, packets: 0, heardAt: null, ufrag: ufragOf(offer.sdp), kind, rids });
    s.answered = true;
    return { status: 200, body: { requiresImmediateRenegotiation: false, tracks: tracks.map(({ mid, trackName }) => ({ mid, trackName })), sessionDescription: { type: 'answer', sdp } } };
  }

  /** The quality to pass on. With this order the real one often doesn't get to the high one, so here it never does. */
  private layerOf(simulcast: any): string | undefined {
    return simulcast?.priorityOrdering === 'asciibetical' ? 'l' : simulcast?.preferredRid;
  }

  /** What's wrong with a wish for a quality, if anything. (The real one's codes for this aren't documented.) */
  private wrongLayer(simulcast: any, source: FakeTrack | undefined) {
    if (!simulcast) return false;
    const orders = [undefined, 'none', 'asciibetical'];
    return !orders.includes(simulcast.priorityOrdering) || !orders.includes(simulcast.ridNotAvailable) || (source && !source.rids.includes(simulcast.preferredRid));
  }

  private async update(id: string, s: Session, json: any, fail: (status: number, code: string) => { status: number; body: any }) {
    if (!json?.tracks?.length) return fail(406, 'invalid_params');
    const change = async ({ mid, simulcast }: any) => {
      const t = s.tracks.find((x) => x.mid === mid && x.location === 'remote' && x.open);
      if (!t || !simulcast || this.wrongLayer(simulcast, this.source(t))) return { mid, errorCode: 'update_track_error', errorDescription: 'Not configured for this' };
      t.rid = this.layerOf(simulcast)!;
      await this.media.setLayer(id, mid, t.rid);
      return { mid };
    };
    const tracks = await Promise.all(json.tracks.map(change));
    return { status: 200, body: { requiresImmediateRenegotiation: false, tracks } };
  }

  private async pull(id: string, s: Session, tracks: any[]) {
    const known = tracks.map((t) => this.source(t));
    const lines = known.every((t) => !t || this.failNext.get(t) !== 'bare');
    const why = await Promise.all(known.map((t, i) => this.unavailable(tracks[i].sessionId, t)));
    const found = known.map((t, i) => (why[i] ? undefined : t));
    const failed = (t: any) => this.notFound(t, why[tracks.indexOf(t)]!);
    if (!found.some(Boolean)) {
      // (Measured on a new session; taken to be the same on one in use.)
      const sdp = await this.media.empty(id, lines);
      s.offered = true;
      return { status: 200, body: { requiresImmediateRenegotiation: true, tracks: tracks.map(failed), sessionDescription: { type: 'offer', sdp } } };
    }
    const from = tracks.flatMap((t, i) => (found[i] ? [{ session: t.sessionId as string, mid: found[i].mid, rid: this.layerOf(t.simulcast) }] : []));
    const { offer, mids } = await this.media.send(id, from);
    s.offered = true;
    const results = tracks.map((t, i) => {
      if (!found[i]) return failed(t);
      const mid = mids.shift()!;
      found[i].passed = true;
      s.tracks.push({ location: 'remote', mid, trackName: t.trackName, sessionId: t.sessionId, open: true, packets: 0, heardAt: null, kind: found[i].kind, rids: [], rid: this.layerOf(t.simulcast) });
      return { sessionId: t.sessionId, trackName: t.trackName, mid };
    });
    return { status: 200, body: { requiresImmediateRenegotiation: true, tracks: results, sessionDescription: { type: 'offer', sdp: offer } } };
  }

  private notFound = (t: any, errorCode = 'not_found_track_error') => ({ sessionId: t.sessionId, trackName: t.trackName, errorCode, errorDescription: 'Track not found' });

  /** Why a track can't be passed on, if so. One that went quiet is waited for first. */
  private async unavailable(session: string, t: FakeTrack | undefined): Promise<string | null> {
    if (t) await this.look(session, t);
    if (!t?.open || t.heardAt === null || this.failNext.delete(t)) return 'not_found_track_error';
    for (let waited = 0; Date.now() - t.heardAt >= this.quietMs; waited += 100) {
      if (waited >= this.emptyWaitMs) return 'empty_track_error';
      await new Promise((r) => setTimeout(r, 100));
      await this.look(session, t);
      if (!t.open) return 'not_found_track_error';
    }
    return null;
  }

  private async answer(id: string, s: Session, json: any, fail: (status: number, code: string) => { status: number; body: any }) {
    if (!s.offered || json?.sessionDescription?.type !== 'answer') return fail(406, 'invalid_session_description');
    await this.media.finish(id, json.sessionDescription.sdp);
    s.offered = false;
    s.answered = true;
    s.ufrag = ufragOf(json.sessionDescription.sdp);
    return { status: 200, body: {} };
  }

  private async close(id: string, s: Session, json: any, fail: (status: number, code: string) => { status: number; body: any }) {
    if (json?.force !== true || !json.tracks?.length) return fail(406, 'invalid_params');
    const results = [];
    for (const { mid } of json.tracks) {
      const track = s.tracks.find((t) => t.mid === mid && t.open);
      if (track) {
        track.open = false;
        await this.media.stop(id, mid);
        results.push({ mid });
      } else results.push({ mid, errorCode: 'close_track_error', errorDescription: 'Track doesn’t exist or was already closed' });
    }
    return { status: 200, body: { requiresImmediateRenegotiation: false, tracks: results } };
  }
}
