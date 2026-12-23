import { randomBytes } from 'node:crypto';
import type { Server, Socket } from 'socket.io';
import { CALL_MAX, CAMERA_MAX, SDP_MAX, hasLayers, isAnswer, oneCamera, only, type CallAck, type CallEnd, type CallHello, type CallRefusal, type CallView, type IceGrant, type Joined, type PulledCamera, type PulledTrack } from '../../../shared/calls.ts';
import type { PlayerId } from '../../../shared/games/types.ts';
import type { ClientToServer, ServerToClient } from '../../../shared/protocol.ts';
import { canManage, canModerate } from '../../../shared/roles.ts';
import { NOT_ALLOWED, type Room, type RoomCalls } from '../rooms.ts';
import { RateLimiter } from '../accounts/limits.ts';
import { Link, Slots } from './link.ts';
import { report } from './report.ts';
import { SfuError, type Sfu, type TrackWish } from './sfu.ts';

type IO = Server<ClientToServer, ServerToClient>;
type S = Socket<any, any>;

/** Someone whose page lost its connection (or is reloading) has this long to come back. */
const AWAY_MS = 20_000;
/** How long a browser may take to connect a microphone or camera, or to answer an offer. */
const BROWSER_MS = 20_000;
/**
 * How long a microphone or camera counts as fine after Cloudflare passed it on. Longer ago, and it's checked before someone new
 * gets it: one that sends nothing would hold up, or fail, a request for everyone's.
 */
const FINE_MS = 10_000;
/** How long someone waits for such checks. What takes longer comes with their next request. */
const CHECK_WAIT_MS = 1500;
/** Tries at a microphone or camera from which nothing arrives, and at one we get no clear answer about. */
const SILENT_MAX = 3;
const UNCLEAR_MAX = 8;
/**
 * Connections that never got through have to be watched, maybe for as long as the call goes on (see link.ts). With so
 * many of theirs, someone can only make another one every so often. Counted apart for video, which must not cost anyone
 * their voice. (A normal leave counts for 5 s, until Cloudflare says that the browser is gone.)
 */
const LINGERING_MAX = 8;
const EXTRA_MS = 2 * 60_000;
/**
 * And no more at all with this many until some are settled, as giving up on one isn't safe. This goes by account. Guests
 * can be as many people as they like, so all guests of a room share one allowance, and can only use up their own.
 */
const WATCHED_MAX = 40;
/**
 * The way out: with this many in a room (or any, when a host decides who may be there), whoever talks or films sends
 * anew. The old connections were only given what is closed by that, so they're worthless and forgotten. It costs a
 * moment of silence, so not too often. The wait before it lets normal leaves settle.
 */
const PILE = 20;
const REFRESH_MS = 2 * 60_000;
const SETTLE_MS = 8000;
/** Media sections of a receiving connection are never reused. With this many, it's time for a new connection. */
const PULLS_MAX = 60;

const ERRORS: Record<CallRefusal, string> = {
  off: 'Calls are turned off in this room',
  guests: 'Only people with an account can join the call in this room',
  account: 'Sign in to talk',
  full: 'The call is full',
  gone: 'You’re not in the call',
  replaced: 'The connection to the call was lost',
  sfu: 'Calls aren’t working right now. Try again in a moment.',
  busy: 'Slow down a little',
  cameras: `${CAMERA_MAX} cameras are already on`,
  wait: 'Your last connections to the call didn’t get through. The next try can take two minutes.',
  bad: 'Bad request',
};
const refuse = (reason: CallRefusal) => ({ ok: false as const, error: ERRORS[reason], reason });

type Published = Awaited<ReturnType<Link['publish']>>['track'];

/** Someone's microphone or camera, on its way to the others. */
interface Feed {
  /** Its public number. */
  n: number;
  link: Link;
  track: Published | null;
  /** Its browser says it's connected. */
  live: boolean;
  /** Cloudflare has passed it on, so the others are told about it. */
  shown: boolean;
  /** When it last did. */
  fineAt: number;
  checking: Promise<void> | null;
  timer?: NodeJS.Timeout;
  /** A camera that comes in both qualities. */
  layers: boolean;
}

/** The connection someone hears, or sees, the others through. */
interface Inlet {
  link: Link;
  /** What it receives already, by number. */
  has: Map<number, { mid: string; high: boolean }>;
  /** Media sections so far. */
  used: number;
  /** While an offer waits for the browser's answer, or a request is under way. */
  busy: 'asking' | 'offered' | null;
  timer?: NodeJS.Timeout;
}

interface Member {
  id: PlayerId;
  session: string;
  /** Their page's connection; the last one while they're away. */
  socket: S;
  away: boolean;
  /** Signed in, as far as we know. Asked again each time it matters. */
  account: boolean;
  /** They have a microphone, muted or not. */
  talks: boolean;
  muted: boolean;
  speaking: boolean;
  mic: Feed | null;
  ear: Inlet | null;
  /** From the moment it asks for one of the few places for cameras. */
  cam: Feed | null;
  eye: Inlet | null;
  /** How often their camera was cut off. A page has to know of the last time before it may turn it on again. */
  offs: number;
  awayTimer?: NodeJS.Timeout;
}

/** Outgoing and incoming media. Each has its own connection, so video that's in trouble leaves voice alone. */
type Out = 'mic' | 'cam';
type In = 'ear' | 'eye';
const isVideo = (which: Out | In) => which === 'cam' || which === 'eye';

interface Call {
  room: Room;
  members: Map<PlayerId, Member>;
}

interface Found {
  o: Member;
  feed: Feed;
  high: boolean;
}
const NAME = { mic: 'microphone', cam: 'camera' };
const wish = ({ track, layers }: Feed, high: boolean): Published & TrackWish => (layers ? { ...track!, high } : track!);

interface Refresh {
  at: number;
  least: number;
  timer: NodeJS.Timeout | null;
}

export interface CallsDeps {
  io: IO;
  sfu: Sfu;
  ice: { get(): Promise<IceGrant> };
  /** Whether a connection is signed in to an enabled account right now. */
  hasAccount: (socket: Socket) => boolean;
  /** Which one. */
  accountId: (socket: Socket) => string | null;
}

/**
 * The call of each room: who's in it, and what the SFU may do for them. Browsers only ever name each other by
 * player id and publication number; which SFU sessions and tracks those are stays here.
 *
 * Only in memory. Nothing here may throw into a room or a game, or keep one waiting.
 */
export class Calls implements RoomCalls {
  private calls = new Map<string, Call>();
  private feedSeq = 0;
  private links = new Map<Link, { id: PlayerId; who: string; room: Room; video: boolean }>();
  private slots = { audio: new Slots(), video: new Slots() };
  private extra = new RateLimiter(1, EXTRA_MS);
  /** Rooms where everyone will send, or has just sent, anew: when, and with how many connections waiting at least. */
  private refreshes = new WeakMap<Room, Refresh>();
  /** Who was muted by a host and hasn't turned their microphone on since. Survives a reload. */
  private hostMuted = new WeakMap<Room, Set<PlayerId>>();
  /** Who was away when an admin ended the call. Their page would go back in by itself, and start it again. */
  private missedEnd = new WeakMap<Room, Map<PlayerId, number>>();
  private closing = false;

  constructor(private readonly deps: CallsDeps) {}

  // ---------- what the room sees ----------

  view(room: Room): CallView {
    const members = [...(this.calls.get(room.code)?.members.values() ?? [])].map((m) => {
      const shown = !!m.mic?.shown;
      return { id: m.id, listening: !m.talks, muted: m.talks && (m.muted || !shown), speaking: m.speaking && shown, mic: shown ? m.mic!.n : null, cam: m.cam?.shown ? m.cam.n : null };
    });
    return { on: room.calls, guests: room.callGuests, members, cameras: this.cameras(room) };
  }
  /** Places taken by cameras, shown or not. */
  private cameras(room: Room) {
    return [...(this.calls.get(room.code)?.members.values() ?? [])].filter((m) => m.cam).length;
  }

  private changed(room: Room) {
    this.deps.io.to(room.channel).emit('call:state', this.view(room));
  }

  /** For a connection that has just entered the room. */
  hello(socket: S, room: Room) {
    socket.emit('call:hello', { code: room.code, you: socket.data.playerId, canTalk: this.deps.hasAccount(socket), view: this.view(room) } satisfies CallHello);
  }

  // ---------- coming and going ----------

  private member(room: Room, socket: S, session: unknown): Member | null {
    const m = this.calls.get(room.code)?.members.get(socket.data.playerId);
    return m && !m.away && m.socket === socket && m.session === session ? m : null;
  }

  /** Whoever is in a call over this connection. Doesn't trust what the socket says about its room or person now. */
  private *over(socket: S): Generator<{ room: Room; m: Member }> {
    for (const { room, members } of [...this.calls.values()]) for (const m of [...members.values()]) if (m.socket === socket) yield { room, m };
  }

  /** Connections that are gone, of people who may still come back. Their accounts still have to be watched. */
  awaySockets(): Socket[] {
    return [...this.calls.values()].flatMap(({ members }) => [...members.values()].filter((m) => m.away).map((m) => m.socket));
  }

  private refusal(room: Room, account: boolean): CallRefusal | null {
    if (!room.calls) return 'off';
    return account || room.callGuests ? null : 'guests';
  }

  async join(room: Room, socket: S, id: PlayerId, p: { session?: unknown; muted?: unknown; talk?: unknown } | undefined): Promise<CallAck<Joined>> {
    const session = p?.session;
    if (typeof session !== 'string' || !/^\w{16,64}$/.test(session)) return refuse('bad');
    const ice = await this.deps.ice.get();
    if (this.closing) return refuse('sfu');
    // Checked after waiting: they may have left, been removed or signed out meanwhile.
    if (room.disposed || !socket.connected || socket.data.code !== room.code || socket.data.playerId !== id) return refuse('gone');
    const account = this.deps.hasAccount(socket);
    const refused = this.refusal(room, account);
    if (refused) return refuse(refused);
    const missed = this.missedEnd.get(room);
    if (Date.now() - (missed?.get(id) ?? -Infinity) < AWAY_MS) {
      missed!.delete(id);
      return { ...refuse('gone'), error: 'An admin ended the call' };
    }
    let call = this.calls.get(room.code);
    if (!call) this.calls.set(room.code, (call = { room, members: new Map() }));
    const before = call.members.get(id);
    if (!before && call.members.size >= CALL_MAX) return refuse('full');

    const resumed = before?.session === session;
    if (before) {
      clearTimeout(before.awayTimer);
      if (!resumed) {
        // Another tab of theirs, or this one before a reload.
        this.dropMedia(before);
        if (!before.away) before.socket.emit('call:ended', { reason: 'elsewhere' });
      }
    }
    const m: Member = resumed ? before! : { id, session, socket, away: false, account, talks: false, muted: false, speaking: false, mic: null, ear: null, cam: null, eye: null, offs: 0 };
    m.socket = socket;
    m.away = false;
    m.account = account;
    if (!account) this.dropAccountMedia(m);
    m.talks = account && (p!.talk === true || !!m.mic);
    // Someone muted by a host while their page was away or reloading stays muted.
    m.muted = p!.muted === true || !!this.hostMuted.get(room)?.has(id);
    if (m.muted) m.speaking = false;
    // Keeps their place in the list.
    call.members.set(id, m);
    this.changed(room);
    return { ok: true, ...ice, resumed, publishing: !!m.mic?.live, muted: m.muted, camera: !!m.cam, filming: !!m.cam?.live, offs: m.offs };
  }

  leave(room: Room, socket: S, session: unknown) {
    // Also over a new connection, without having gone back in: nobody else knows the session.
    const m = this.calls.get(room.code)?.members.get(socket.data.playerId);
    if (!m || m.session !== session) return;
    this.hostMuted.get(room)?.delete(m.id);
    this.end(room, m);
  }

  async ice(room: Room, socket: S, session: unknown): Promise<CallAck<IceGrant>> {
    if (!this.member(room, socket, session)) return refuse('gone');
    return { ok: true, ...(await this.deps.ice.get()) };
  }

  /** Take someone out of the call and stop all their media, whatever their browser does. */
  private end(room: Room, m: Member, reason?: CallEnd) {
    const call = this.calls.get(room.code);
    if (call?.members.get(m.id) !== m) return;
    call.members.delete(m.id);
    if (!call.members.size) this.calls.delete(room.code);
    clearTimeout(m.awayTimer);
    this.dropMedia(m);
    if (reason) m.socket.emit('call:ended', { reason });
    if (!room.disposed) this.changed(room);
  }

  /** Whose allowance someone's connections count towards: their account's, or that of the room's guests. */
  private payer(room: Room, m: Member) {
    return this.deps.accountId(m.socket) ?? `guests of ${room.code}`;
  }
  /** Whether someone has to wait with another connection, because too many never got through. Asked before giving up what they have. */
  private mustWait(room: Room, m: Member, video: boolean): boolean {
    const who = this.payer(room, m);
    let [lingering, watched] = [0, 0];
    for (const [link, of] of this.links) {
      if (of.video !== video || of.who !== who || !link.watched) continue;
      watched++;
      if (link.lingering && of.id === m.id) lingering++;
    }
    if (this.lingering(room).length >= PILE) this.refresh(room, PILE);
    if (watched >= WATCHED_MAX) return true;
    return lingering >= LINGERING_MAX && !!this.extra.hit(video ? `${m.id} video` : m.id, Date.now());
  }
  private lingering(room: Room): Link[] {
    return [...this.links].flatMap(([link, of]) => (of.room === room && link.lingering ? [link] : []));
  }

  /** Soon, have everyone whose microphone or camera was given to a connection that never got through send it anew. */
  private refresh(room: Room, least: number) {
    const before = this.refreshes.get(room);
    if (before?.timer) {
      before.least = Math.min(before.least, least);
      return;
    }
    const next: Refresh = { at: before?.at ?? -Infinity, least, timer: null };
    next.timer = setTimeout(() => {
      next.timer = null;
      const waiting = this.lingering(room);
      if (waiting.length < next.least) return;
      next.at = Date.now();
      this.sendAnew(room, new Set(waiting.flatMap((l) => l.waitsFor)));
    }, Math.max(SETTLE_MS, next.at + REFRESH_MS - Date.now()));
    next.timer.unref();
    this.refreshes.set(room, next);
  }
  private sendAnew(room: Room, given: Set<Link>) {
    for (const m of this.calls.get(room.code)?.members.values() ?? []) {
      const which = (['mic', 'cam'] as const).filter((w) => m[w] && given.has(m[w].link));
      for (const w of which) {
        const feed = m[w]!;
        // Someone whose page doesn't do it is cut off. A page that is away does it when it's back.
        clearTimeout(feed.timer);
        feed.timer = setTimeout(() => this.feedLost(room, m, w, feed), BROWSER_MS);
        feed.timer.unref();
      }
      if (which.length) m.socket.emit('call:renew', { mic: which.includes('mic'), cam: which.includes('cam') });
    }
  }

  private newLink(room: Room, m: Member, video: boolean): Link {
    const who = this.payer(room, m);
    const link = new Link(this.deps.sfu, this.slots[video ? 'video' : 'audio'], who);
    this.links.set(link, { id: m.id, who, room, video });
    return link;
  }
  private endLink(link: Link) {
    void link.end().finally(() => this.links.delete(link));
  }

  private drop(m: Member, which: Out | In) {
    if (which === 'mic') m.speaking = false;
    const media = m[which];
    if (!media) return;
    clearTimeout(media.timer);
    this.endLink(media.link);
    m[which] = null;
  }
  private dropMedia(m: Member) {
    for (const which of ['mic', 'ear', 'cam', 'eye'] as const) this.drop(m, which);
  }
  /** All that takes an account. */
  private dropAccountMedia(m: Member) {
    for (const which of ['mic', 'cam', 'eye'] as const) this.drop(m, which);
  }

  /**
   * The connection is gone: a reload, a short drop, or they closed the page. `forGood`: it's now for another room or
   * person.
   */
  socketGone(socket: S, forGood = false) {
    for (const { room, m } of this.over(socket)) {
      if (forGood) {
        this.end(room, m, 'left');
        continue;
      }
      m.away = true;
      clearTimeout(m.awayTimer);
      m.awayTimer = setTimeout(() => this.end(room, m), AWAY_MS);
      m.awayTimer.unref();
      if (m.speaking) {
        m.speaking = false;
        this.changed(room);
      }
    }
  }

  /** A socket signed in or out, or the account behind it is gone. */
  accountChanged(socket: S) {
    const account = this.deps.hasAccount(socket);
    if (socket.data.code) socket.emit('call:can-talk', account);
    for (const { room, m } of this.over(socket)) {
      m.account = account;
      if (account) continue;
      if (!room.callGuests) {
        this.end(room, m, 'guests');
        continue;
      }
      this.dropAccountMedia(m);
      m.talks = false;
      this.changed(room);
    }
  }

  // ---------- from the room (RoomCalls) ----------

  memberGone(room: Room, id: PlayerId) {
    this.hostMuted.get(room)?.delete(id);
    const m = this.calls.get(room.code)?.members.get(id);
    if (m) this.end(room, m, 'left');
  }

  roomGone(room: Room) {
    for (const m of [...(this.calls.get(room.code)?.members.values() ?? [])]) this.end(room, m, 'left');
  }

  endAll(room: Room): boolean {
    const members = [...(this.calls.get(room.code)?.members.values() ?? [])];
    this.missedEnd.set(room, new Map(members.flatMap((m) => (m.away ? [[m.id, Date.now()]] : []))));
    for (const m of members) this.end(room, m, 'admin');
    return members.length > 0;
  }

  settingsChanged(room: Room) {
    for (const m of [...(this.calls.get(room.code)?.members.values() ?? [])]) {
      const refused = this.refusal(room, m.account);
      if (refused) this.end(room, m, refused as CallEnd);
    }
    this.refresh(room, 1);
    this.changed(room);
  }

  /** The server is stopping: don't leave people talking on a call that nobody watches over. */
  async close(): Promise<void> {
    this.closing = true;
    for (const { room, members } of [...this.calls.values()]) for (const m of [...members.values()]) this.end(room, m);
    await Promise.all([...this.links.keys()].flatMap((l) => (l.gone ? [] : [l.end()])));
  }

  // ---------- talking, and being seen ----------

  /** Turn a failed SFU request into a refusal, noting it for whoever runs the server. */
  private failed(what: string, err: unknown): ReturnType<typeof refuse> {
    if (!(err instanceof SfuError)) throw err;
    if (err.code !== 'ended') report(`Cloudflare couldn’t ${what}`, err.status ? `${err.code}, HTTP ${err.status}` : err.code);
    return refuse('sfu');
  }

  private isSdp(sdp: unknown): sdp is string {
    return typeof sdp === 'string' && sdp.length <= SDP_MAX;
  }

  publish(room: Room, socket: S, p: { session?: unknown; sdp?: unknown; mid?: unknown; muted?: unknown } | undefined): Promise<CallAck<{ sdp: string; mic: number }>> {
    return this.send(room, socket, p, 'mic', (n, sdp) => ({ sdp, mic: n }));
  }
  publishCamera(room: Room, socket: S, p: { session?: unknown; sdp?: unknown; mid?: unknown; offs?: unknown } | undefined): Promise<CallAck<{ sdp: string; cam: number }>> {
    return this.send(room, socket, p, 'cam', (n, sdp) => ({ sdp, cam: n }));
  }

  private async send<T>(
    room: Room,
    socket: S,
    p: { session?: unknown; sdp?: unknown; mid?: unknown; muted?: unknown; offs?: unknown } | undefined,
    which: Out,
    reply: (n: number, sdp: string) => T,
  ): Promise<CallAck<T>> {
    const m = this.member(room, socket, p?.session);
    if (!m) return refuse('gone');
    const { sdp, mid } = p!;
    const video = which === 'cam';
    if (!this.isSdp(sdp) || !(video ? oneCamera(sdp) : only('audio', sdp)) || typeof mid !== 'string' || !/^[\w-]{1,32}$/.test(mid)) return refuse('bad');
    if (!this.deps.hasAccount(socket)) return refuse('account');
    if (this.closing) return refuse('sfu');
    // Sent before they heard that it was turned off.
    if (video && p!.offs !== m.offs) return refuse('replaced');
    // Nothing is waited for between this and taking the place, so there can't be one too many.
    if (video && !m.cam && this.cameras(room) >= CAMERA_MAX) return refuse('cameras');
    if (this.mustWait(room, m, video)) return refuse('wait');
    this.drop(m, which);
    const feed: Feed = { n: ++this.feedSeq, link: this.newLink(room, m, video), track: null, live: false, shown: false, fineAt: 0, checking: null, layers: video && hasLayers(sdp) };
    m[which] = feed;
    if (!video) {
      this.hostMuted.get(room)?.delete(m.id);
      m.talks = true;
      m.muted = p!.muted === true;
    }
    this.changed(room);
    try {
      // The name says nothing about who it is or where.
      const { answer, track } = await feed.link.publish(sdp, mid, randomBytes(12).toString('hex'));
      // Muted, removed, signed out or published anew while Cloudflare was busy: `drop` has ended this link.
      if (m[which] !== feed) return refuse('replaced');
      if (!this.deps.hasAccount(socket)) {
        this.accountChanged(socket);
        return refuse('account');
      }
      feed.track = track;
      feed.timer = setTimeout(() => this.sendFailed(room, m, which, feed), BROWSER_MS);
      feed.timer.unref();
      return { ok: true, ...reply(feed.n, answer) };
    } catch (err) {
      const refusal = this.failed(`take a ${NAME[which]}`, err);
      if (m[which] !== feed) return refuse('replaced');
      this.sendFailed(room, m, which, feed);
      return refusal;
    }
  }

  private sendFailed(room: Room, m: Member, which: Out, feed: Feed) {
    if (m[which] !== feed) return;
    this.drop(m, which);
    this.changed(room);
  }

  /** The connection of their microphone or camera is up. The others hear of it once Cloudflare turns out to pass it on. */
  live(room: Room, socket: S, p: { session?: unknown; mic?: unknown; cam?: unknown } | undefined, which: Out = 'mic'): CallAck {
    const m = this.member(room, socket, p?.session);
    if (!m) return refuse('gone');
    const feed = m[which];
    if (!feed?.track || feed.n !== p![which]) return refuse('replaced');
    if (feed.live) return { ok: true };
    clearTimeout(feed.timer);
    feed.live = true;
    void this.check(room, m, which, feed);
    return { ok: true };
  }

  /** Whether Cloudflare passes a microphone or camera on. Resolves when that's clear, or it has been given up. */
  private check(room: Room, m: Member, which: Out, feed: Feed): Promise<void> {
    feed.checking ??= this.tryFeed(room, m, which, feed)
      .catch((err) => console.error(`[calls] checking a ${NAME[which]}`, err))
      .finally(() => (feed.checking = null));
    return feed.checking;
  }

  /**
   * Ask for it from a session of our own, so that whatever is wrong with it holds up nobody. No browser ever connects to
   * that session, so nothing is sent, and there's nothing to close.
   */
  private async tryFeed(room: Room, m: Member, which: Out, feed: Feed) {
    let silent = 0;
    for (let i = 0; i < UNCLEAR_MAX && silent < SILENT_MAX; i++) {
      if (i) await new Promise((r) => setTimeout(r, Math.min(15_000, 1000 * 2 ** (i - 1))).unref());
      if (m[which] !== feed) return;
      try {
        const { mids } = await new Link(this.deps.sfu).pull([wish(feed, false)]);
        if (m[which] !== feed) return;
        if (mids[0] !== null) {
          feed.fineAt = Date.now();
          if (!feed.shown) {
            feed.shown = true;
            this.changed(room);
          }
          return;
        }
        silent++;
      } catch (err) {
        this.failed(`check a ${NAME[which]}`, err);
        // It worked before, so the trouble may well be Cloudflare's. Whoever wants it next asks again.
        if (feed.shown) return;
      }
    }
    this.feedLost(room, m, which, feed);
  }

  private feedLost(room: Room, m: Member, which: Out, feed: Feed) {
    if (m[which] !== feed) return;
    if (which === 'cam') return this.cameraOff(room, m, 'trouble');
    this.sendFailed(room, m, which, feed);
    m.socket.emit('call:lost');
  }

  unpublish(room: Room, socket: S, session: unknown) {
    const m = this.member(room, socket, session);
    if (!m?.talks) return;
    this.drop(m, 'mic');
    m.talks = false;
    this.changed(room);
  }

  unpublishCamera(room: Room, socket: S, session: unknown) {
    const m = this.member(room, socket, session);
    if (!m?.cam) return;
    this.drop(m, 'cam');
    this.changed(room);
  }

  /** Cut someone's camera off. It takes their own hand to turn it on again. */
  private cameraOff(room: Room, m: Member, by: 'host' | 'trouble') {
    this.drop(m, 'cam');
    m.offs++;
    m.socket.emit('call:cam-off', { by, offs: m.offs });
    this.changed(room);
  }

  setMuted(room: Room, socket: S, p: { session?: unknown; muted?: unknown } | undefined): CallAck {
    const m = this.member(room, socket, p?.session);
    if (!m) return refuse('gone');
    if (typeof p!.muted !== 'boolean') return refuse('bad');
    if (m.muted === p!.muted) return { ok: true };
    m.muted = p!.muted;
    if (m.muted) m.speaking = false;
    this.changed(room);
    return { ok: true };
  }

  speaking(room: Room, socket: S, p: { session?: unknown; on?: unknown } | undefined) {
    const m = this.member(room, socket, p?.session);
    const on = p?.on === true;
    if (!m || m.speaking === on || (on && (m.muted || !m.mic?.live))) return;
    m.speaking = on;
    this.deps.io.to(room.channel).emit('call:speaking', { id: m.id, on });
  }

  // ---------- hearing and seeing ----------

  /** Everyone else's microphones, or cameras, that can be passed on. */
  private others(room: Room, m: Member, which: Out): Found[] {
    return [...(this.calls.get(room.code)?.members.values() ?? [])].flatMap((o) => {
      const feed = o[which];
      return o !== m && feed?.shown ? [{ o, feed, high: false }] : [];
    });
  }

  async pull(room: Room, socket: S, p: { session?: unknown; fresh?: unknown } | undefined): Promise<CallAck<{ sdp?: string; tracks: PulledTrack[]; retry: boolean }>> {
    const m = this.member(room, socket, p?.session);
    if (!m) return refuse('gone');
    const ear = this.inlet(room, m, 'ear', p!.fresh === true);
    if (typeof ear === 'string') return refuse(ear);
    const r = await this.take(room, m, 'ear', ear, () => this.others(room, m, 'mic'));
    return r.ok ? { ...r, tracks: r.tracks.map(({ id, mid, n }) => ({ id, mid, mic: n })) } : r;
  }

  /**
   * Send someone the cameras that their page shows, and no others: what's sent is what it costs. Only with an account,
   * whatever their browser asks for.
   */
  async watch(room: Room, socket: S, p: { session?: unknown; fresh?: unknown; want?: unknown } | undefined): Promise<CallAck<{ sdp?: string; tracks: PulledCamera[]; retry: boolean }>> {
    const m = this.member(room, socket, p?.session);
    if (!m) return refuse('gone');
    if (!Array.isArray(p!.want) || p!.want.length > CAMERA_MAX) return refuse('bad');
    const want = new Map(p!.want.map((w): [unknown, boolean] => [w?.cam, w?.high === true]));
    if (!want.size) {
      this.drop(m, 'eye');
      return { ok: true, tracks: [], retry: false };
    }
    if (!this.deps.hasAccount(socket)) return refuse('account');
    const eye = this.inlet(room, m, 'eye', p!.fresh === true);
    if (typeof eye === 'string') return refuse(eye);
    const cams = () => this.others(room, m, 'cam').flatMap((x) => (want.has(x.feed.n) ? [{ ...x, high: want.get(x.feed.n)! }] : []));
    eye.busy = 'asking';
    try {
      const unwanted = [...eye.has].filter(([n]) => !want.has(n));
      if (unwanted.length) {
        await eye.link.stop(unwanted.map(([, { mid }]) => mid));
        for (const [n] of unwanted) eye.has.delete(n);
      }
      const other = cams().flatMap(({ feed, high }) => {
        const had = eye.has.get(feed.n);
        return had && had.high !== high && feed.layers ? [{ had, high }] : [];
      });
      if (other.length) {
        await eye.link.setLayers(other.map(({ had, high }) => ({ mid: had.mid, high })));
        for (const { had, high } of other) had.high = high;
      }
    } catch (err) {
      // Start over: ending the connection makes sure that nothing unwanted goes on.
      this.failed('stop or change someone’s video', err);
      if (m.eye === eye) this.drop(m, 'eye');
      return refuse('replaced');
    }
    if (m.eye !== eye) return refuse('replaced');
    eye.busy = null;
    const r = await this.take(room, m, 'eye', eye, cams);
    if (r.ok && !this.deps.hasAccount(socket)) {
      this.accountChanged(socket);
      return refuse('account');
    }
    return r.ok ? { ...r, tracks: r.tracks.map(({ id, mid, n }) => ({ id, mid, cam: n })) } : r;
  }

  /** The connection to receive with, a new one if need be; or why there can't be any. */
  private inlet(room: Room, m: Member, side: In, fresh: boolean): Inlet | CallRefusal {
    const now = m[side];
    if (!fresh) {
      // Busy: it didn't get, or didn't answer, the last offer.
      if (now && !now.busy && now.used < PULLS_MAX) return this.closing ? 'sfu' : now;
      this.drop(m, side);
      return 'replaced';
    }
    if (this.closing) return 'sfu';
    const video = isVideo(side);
    if (this.mustWait(room, m, video)) return 'wait';
    this.drop(m, side);
    return (m[side] = { link: this.newLink(room, m, video), has: new Map(), used: 0, busy: null });
  }

  /** Get what an inlet doesn't have yet of `wanted`. */
  private async take(room: Room, m: Member, side: In, inlet: Inlet, wanted: () => Found[]): Promise<CallAck<{ sdp?: string; tracks: { id: PlayerId; n: number; mid: string }[]; retry: boolean }>> {
    const missing = () => wanted().filter(({ feed }) => !inlet.has.has(feed.n));
    const isFine = ({ feed }: Found) => Date.now() - feed.fineAt < FINE_MS;
    if (!missing().length) return { ok: true, tracks: [], retry: false };
    inlet.busy = 'asking';
    try {
      const unsure = missing().filter((x) => !isFine(x));
      if (unsure.length) {
        let timer: NodeJS.Timeout;
        const checks = unsure.map(({ o, feed }) => this.check(room, o, side === 'ear' ? 'mic' : 'cam', feed));
        await Promise.race([Promise.all(checks), new Promise((r) => (timer = setTimeout(r, CHECK_WAIT_MS)))]);
        clearTimeout(timer!);
        if (m[side] !== inlet) return refuse('replaced');
      }
      const ready = missing().filter(isFine);
      const { offer, mids } = ready.length ? await inlet.link.pull(ready.map(({ feed, high }) => wish(feed, high))) : { offer: null, mids: [] };
      if (m[side] !== inlet) return refuse('replaced');
      inlet.busy = null;
      // One that fails after all is checked again before anyone asks for it.
      ready.forEach(({ feed }, i) => mids[i] === null && (feed.fineAt = 0));
      const got = ready.flatMap(({ o, feed, high }, i) => (mids[i] === null ? [] : [{ id: o.id, n: feed.n, mid: mids[i], high }]));
      const retry = missing().length > got.length;
      if (offer === null) return { ok: true, tracks: [], retry };
      for (const { n, mid, high } of got) inlet.has.set(n, { mid, high });
      inlet.used += got.length;
      inlet.busy = 'offered';
      inlet.timer = setTimeout(() => m[side] === inlet && this.drop(m, side), BROWSER_MS);
      inlet.timer.unref();
      return { ok: true, sdp: offer, tracks: got, retry };
    } catch (err) {
      if (err instanceof SfuError && err.status === 425 && m[side] === inlet) {
        // Cloudflare doesn't have the browser's connection yet. Without anyone on it, a new one is the surer way.
        if (!inlet.has.size) {
          this.drop(m, side);
          return refuse('replaced');
        }
        // Nothing was done, so nothing is lost.
        inlet.busy = null;
        return { ok: true, tracks: [], retry: true };
      }
      const reply = this.failed(`pass on the others’ ${side === 'ear' ? 'audio' : 'video'}`, err);
      if (m[side] !== inlet) return refuse('replaced');
      this.drop(m, side);
      return reply;
    }
  }

  async answer(room: Room, socket: S, p: { session?: unknown; sdp?: unknown } | undefined, side: In = 'ear'): Promise<CallAck> {
    const m = this.member(room, socket, p?.session);
    if (!m) return refuse('gone');
    const sdp = p!.sdp;
    if (!this.isSdp(sdp) || !isAnswer(isVideo(side) ? 'video' : 'audio', sdp)) return refuse('bad');
    const inlet = m[side];
    if (inlet?.busy !== 'offered') return refuse('replaced');
    clearTimeout(inlet.timer);
    inlet.busy = 'asking';
    try {
      await inlet.link.answer(sdp);
      inlet.busy = null;
      return m[side] === inlet ? { ok: true } : refuse('replaced');
    } catch (err) {
      this.failed('finish a connection', err);
      if (m[side] === inlet) this.drop(m, side);
      return refuse('replaced');
    }
  }

  // ---------- hosts ----------

  /** Cut someone's microphone off. They can turn it on again themselves; nobody else can. */
  private muteMember(room: Room, m: Member) {
    this.drop(m, 'mic');
    m.muted = true;
    if (!this.hostMuted.has(room)) this.hostMuted.set(room, new Set());
    this.hostMuted.get(room)!.add(m.id);
    m.socket.emit('call:muted');
  }

  moderate(room: Room, actor: PlayerId, p: { playerId?: unknown; action?: unknown } | undefined): string | null {
    const id = p?.playerId;
    const m = typeof id === 'string' ? this.calls.get(room.code)?.members.get(id) : undefined;
    if (!m) return 'They’re not in the call';
    if (!canModerate(room, actor, m.id)) return NOT_ALLOWED;
    if (p!.action === 'remove') this.end(room, m, 'removed');
    else if (p!.action === 'camera') {
      // Also between two tries at sending it, or it would come on after all.
      this.cameraOff(room, m, 'host');
    } else if (p!.action !== 'mute') return ERRORS.bad;
    else if (!m.talks) return 'They’re only listening';
    else {
      this.muteMember(room, m);
      this.changed(room);
    }
    return null;
  }

  muteAll(room: Room, actor: PlayerId): string | null {
    if (!canManage(room, actor)) return NOT_ALLOWED;
    for (const m of this.calls.get(room.code)?.members.values() ?? []) if (m.talks && canModerate(room, actor, m.id)) this.muteMember(room, m);
    this.changed(room);
    return null;
  }
}
