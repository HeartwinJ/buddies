import { randomBytes } from 'node:crypto';
import type { Server, Socket } from 'socket.io';
import { CALL_MAX, SDP_MAX, audioOnly, type CallAck, type CallEnd, type CallHello, type CallRefusal, type CallView, type IceGrant, type Joined, type PulledTrack } from '../../../shared/calls.ts';
import type { PlayerId } from '../../../shared/games/types.ts';
import type { ClientToServer, ServerToClient } from '../../../shared/protocol.ts';
import { canManage, canModerate } from '../../../shared/roles.ts';
import { NOT_ALLOWED, type Room, type RoomCalls } from '../rooms.ts';
import { RateLimiter } from '../accounts/limits.ts';
import { Link, Slots } from './link.ts';
import { report } from './report.ts';
import { SfuError, type Sfu, type TrackRef } from './sfu.ts';

type IO = Server<ClientToServer, ServerToClient>;
type S = Socket<any, any>;

/** Someone whose page lost its connection (or is reloading) has this long to come back. */
const AWAY_MS = 20_000;
/** How long a browser may take to connect a microphone, or to answer an offer. */
const BROWSER_MS = 20_000;
/**
 * How long a microphone counts as fine after Cloudflare passed it on. Longer ago, and it's checked before someone new
 * gets it: one that sends nothing would hold up, or fail, a request for everyone's.
 */
const FINE_MS = 10_000;
/** How long someone waits for such checks. Microphones that take longer come with their next request. */
const CHECK_WAIT_MS = 1500;
/** Tries at a microphone whose sound doesn't arrive, and at one we get no clear answer about. */
const SILENT_MAX = 3;
const UNCLEAR_MAX = 8;
/**
 * Connections that never got through have to be watched for an hour (see link.ts). With so many of theirs, someone can
 * only make another one every so often. (A normal leave counts for 5 s, until Cloudflare says that the browser is gone.)
 */
const LINGERING_MAX = 8;
const EXTRA_MS = 2 * 60_000;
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
  wait: 'Your last connections to the call didn’t get through. The next try can take two minutes.',
  bad: 'Bad request',
};
const refuse = (reason: CallRefusal) => ({ ok: false as const, error: ERRORS[reason], reason });

/** A microphone that others can hear once it's `live`. */
interface Mic {
  /** Its public number. */
  n: number;
  link: Link;
  track: TrackRef | null;
  /** Its browser says it's connected. */
  live: boolean;
  /** Cloudflare has passed it on, so the others are told about it. */
  shown: boolean;
  /** When it last did. */
  fineAt: number;
  checking: Promise<void> | null;
  timer?: NodeJS.Timeout;
}

/** The connection someone hears the others through. */
interface Ear {
  link: Link;
  /** The microphones (by number) it receives already. */
  has: Set<number>;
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
  mic: Mic | null;
  ear: Ear | null;
  awayTimer?: NodeJS.Timeout;
}

interface Call {
  room: Room;
  members: Map<PlayerId, Member>;
}

export interface CallsDeps {
  io: IO;
  sfu: Sfu;
  ice: { get(): Promise<IceGrant> };
  /** Whether a connection is signed in to an enabled account right now. */
  hasAccount: (socket: Socket) => boolean;
}

/**
 * The voice call of each room: who's in it, and what the SFU may do for them. Browsers only ever name each other by
 * player id and publication number; which SFU sessions and tracks those are stays here.
 *
 * Only in memory. Nothing here may throw into a room or a game, or keep one waiting.
 */
export class Calls implements RoomCalls {
  private calls = new Map<string, Call>();
  private micSeq = 0;
  private links = new Map<Link, PlayerId>();
  private slots = new Slots();
  private extra = new RateLimiter(1, EXTRA_MS);
  /** Who was muted by a host and hasn't turned their microphone on since. Survives a reload. */
  private hostMuted = new WeakMap<Room, Set<PlayerId>>();
  private closing = false;

  constructor(private readonly deps: CallsDeps) {}

  // ---------- what the room sees ----------

  view(room: Room): CallView {
    const members = [...(this.calls.get(room.code)?.members.values() ?? [])].map((m) => {
      const shown = !!m.mic?.shown;
      return { id: m.id, listening: !m.talks, muted: m.talks && (m.muted || !shown), speaking: m.speaking && shown, mic: shown ? m.mic!.n : null };
    });
    return { on: room.calls, guests: room.callGuests, members };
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
    const m: Member = resumed ? before! : { id, session, socket, away: false, account, talks: false, muted: false, speaking: false, mic: null, ear: null };
    m.socket = socket;
    m.away = false;
    m.account = account;
    if (!account) this.dropMic(m);
    m.talks = account && (p!.talk === true || !!m.mic);
    // Someone muted by a host while their page was away or reloading stays muted.
    m.muted = p!.muted === true || !!this.hostMuted.get(room)?.has(id);
    if (m.muted) m.speaking = false;
    // Keeps their place in the list.
    call.members.set(id, m);
    this.changed(room);
    return { ok: true, ...ice, resumed, publishing: !!m.mic?.live, muted: m.muted };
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

  /** Whether someone has to wait with another connection, because too many of theirs never got through. */
  private mustWait(id: PlayerId): boolean {
    let lingering = 0;
    for (const [link, owner] of this.links) if (owner === id && link.lingering) lingering++;
    return lingering >= LINGERING_MAX && !!this.extra.hit(id, Date.now());
  }
  private newLink(id: PlayerId): Link {
    const link = new Link(this.deps.sfu, this.slots);
    this.links.set(link, id);
    return link;
  }
  private endLink(link: Link) {
    void link.end().finally(() => this.links.delete(link));
  }

  private dropMic(m: Member) {
    m.speaking = false;
    if (!m.mic) return;
    clearTimeout(m.mic.timer);
    this.endLink(m.mic.link);
    m.mic = null;
  }
  private dropEar(m: Member) {
    if (!m.ear) return;
    clearTimeout(m.ear.timer);
    this.endLink(m.ear.link);
    m.ear = null;
  }
  private dropMedia(m: Member) {
    this.dropMic(m);
    this.dropEar(m);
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
      this.dropMic(m);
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

  settingsChanged(room: Room) {
    for (const m of [...(this.calls.get(room.code)?.members.values() ?? [])]) {
      const refused = this.refusal(room, m.account);
      if (refused) this.end(room, m, refused as CallEnd);
    }
    this.changed(room);
  }

  /** The server is stopping: don't leave people talking on a call that nobody watches over. */
  async close(): Promise<void> {
    this.closing = true;
    for (const { room, members } of [...this.calls.values()]) for (const m of [...members.values()]) this.end(room, m);
    await Promise.all([...this.links.keys()].flatMap((l) => (l.gone ? [] : [l.end()])));
  }

  // ---------- talking ----------

  /** Turn a failed SFU request into a refusal, noting it for whoever runs the server. */
  private failed(what: string, err: unknown): ReturnType<typeof refuse> {
    if (!(err instanceof SfuError)) throw err;
    if (err.code !== 'ended') report(`Cloudflare couldn’t ${what}`, err.status ? `${err.code}, HTTP ${err.status}` : err.code);
    return refuse('sfu');
  }

  private validSdp(sdp: unknown): sdp is string {
    return typeof sdp === 'string' && sdp.length <= SDP_MAX && audioOnly(sdp);
  }

  async publish(room: Room, socket: S, p: { session?: unknown; sdp?: unknown; mid?: unknown; muted?: unknown } | undefined): Promise<CallAck<{ sdp: string; mic: number }>> {
    const m = this.member(room, socket, p?.session);
    if (!m) return refuse('gone');
    const { sdp, mid } = p!;
    if (!this.validSdp(sdp) || typeof mid !== 'string' || !/^[\w-]{1,32}$/.test(mid)) return refuse('bad');
    if (!this.deps.hasAccount(socket)) return refuse('account');
    if (this.closing) return refuse('sfu');
    this.dropMic(m);
    if (this.mustWait(m.id)) {
      this.changed(room);
      return refuse('wait');
    }
    this.hostMuted.get(room)?.delete(m.id);
    const mic: Mic = { n: ++this.micSeq, link: this.newLink(m.id), track: null, live: false, shown: false, fineAt: 0, checking: null };
    m.mic = mic;
    m.talks = true;
    m.muted = p!.muted === true;
    this.changed(room);
    try {
      // The name says nothing about who it is or where.
      const { answer, track } = await mic.link.publish(sdp, mid, randomBytes(12).toString('hex'));
      // Muted, removed, signed out or published anew while Cloudflare was busy: dropMic has ended this link.
      if (m.mic !== mic) return refuse('replaced');
      if (!this.deps.hasAccount(socket)) {
        this.accountChanged(socket);
        return refuse('account');
      }
      mic.track = track;
      mic.timer = setTimeout(() => this.micFailed(room, m, mic), BROWSER_MS);
      mic.timer.unref();
      return { ok: true, sdp: answer, mic: mic.n };
    } catch (err) {
      const reply = this.failed('take a microphone', err);
      if (m.mic !== mic) return refuse('replaced');
      this.micFailed(room, m, mic);
      return reply;
    }
  }

  private micFailed(room: Room, m: Member, mic: Mic) {
    if (m.mic !== mic) return;
    this.dropMic(m);
    this.changed(room);
  }

  /** Their microphone's connection is up. The others hear of it once Cloudflare turns out to pass it on. */
  live(room: Room, socket: S, p: { session?: unknown; mic?: unknown } | undefined): CallAck {
    const m = this.member(room, socket, p?.session);
    if (!m) return refuse('gone');
    if (!m.mic?.track || m.mic.n !== p!.mic) return refuse('replaced');
    if (m.mic.live) return { ok: true };
    clearTimeout(m.mic.timer);
    m.mic.live = true;
    void this.check(room, m, m.mic);
    return { ok: true };
  }

  /** Whether Cloudflare passes a microphone on. Resolves when that's clear, or it has been given up. */
  private check(room: Room, m: Member, mic: Mic): Promise<void> {
    mic.checking ??= this.tryMic(room, m, mic)
      .catch((err) => console.error('[calls] checking a microphone', err))
      .finally(() => (mic.checking = null));
    return mic.checking;
  }

  /**
   * Ask for a microphone from a session of our own, so that whatever is wrong with it holds up nobody. No browser ever
   * connects to that session, so nothing is sent, and there's nothing to close.
   */
  private async tryMic(room: Room, m: Member, mic: Mic) {
    let silent = 0;
    for (let i = 0; i < UNCLEAR_MAX && silent < SILENT_MAX; i++) {
      if (i) await new Promise((r) => setTimeout(r, Math.min(15_000, 1000 * 2 ** (i - 1))).unref());
      if (m.mic !== mic) return;
      try {
        const { mids } = await new Link(this.deps.sfu).pull([mic.track!]);
        if (m.mic !== mic) return;
        if (mids[0] !== null) {
          mic.fineAt = Date.now();
          if (!mic.shown) {
            mic.shown = true;
            this.changed(room);
          }
          return;
        }
        silent++;
      } catch (err) {
        this.failed('check a microphone', err);
        // It worked before, so the trouble may well be Cloudflare's. Whoever wants it next asks again.
        if (mic.shown) return;
      }
    }
    if (m.mic !== mic) return;
    this.micFailed(room, m, mic);
    m.socket.emit('call:lost');
  }

  unpublish(room: Room, socket: S, session: unknown) {
    const m = this.member(room, socket, session);
    if (!m?.talks) return;
    this.dropMic(m);
    m.talks = false;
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

  // ---------- hearing ----------

  async pull(room: Room, socket: S, p: { session?: unknown; fresh?: unknown } | undefined): Promise<CallAck<{ sdp?: string; tracks: PulledTrack[]; retry: boolean }>> {
    const m = this.member(room, socket, p?.session);
    if (!m) return refuse('gone');
    if (p!.fresh === true) this.dropEar(m);
    if (m.ear && (m.ear.busy || m.ear.has.size >= PULLS_MAX)) {
      // It didn't get, or didn't answer, the last offer.
      this.dropEar(m);
    }
    if (!m.ear && p!.fresh !== true) return refuse('replaced');
    if (this.closing) return refuse('sfu');
    if (!m.ear && this.mustWait(m.id)) return refuse('wait');
    const has = m.ear?.has ?? new Set<number>();
    const ear: Ear = (m.ear ??= { link: this.newLink(m.id), has, busy: null });
    const others = () => [...this.calls.get(room.code)!.members.values()].flatMap((o) => (o !== m && o.mic?.shown && !has.has(o.mic.n) ? [{ o, mic: o.mic }] : []));
    const isFine = ({ mic }: { mic: Mic }) => Date.now() - mic.fineAt < FINE_MS;
    if (!others().length) return { ok: true, tracks: [], retry: false };
    ear.busy = 'asking';
    try {
      const unsure = others().filter((x) => !isFine(x));
      if (unsure.length) {
        let timer: NodeJS.Timeout;
        await Promise.race([Promise.all(unsure.map(({ o, mic }) => this.check(room, o, mic))), new Promise((r) => (timer = setTimeout(r, CHECK_WAIT_MS)))]);
        clearTimeout(timer!);
        if (m.ear !== ear) return refuse('replaced');
      }
      const wanted = others().filter(isFine);
      const { offer, mids } = wanted.length ? await ear.link.pull(wanted.map(({ mic }) => mic.track!)) : { offer: null, mids: [] };
      if (m.ear !== ear) return refuse('replaced');
      ear.busy = null;
      // One that fails after all is checked again before anyone asks for it.
      wanted.forEach(({ mic }, i) => mids[i] === null && (mic.fineAt = 0));
      const tracks = wanted.flatMap(({ o, mic }, i) => (mids[i] === null ? [] : [{ id: o.id, mic: mic.n, mid: mids[i] }]));
      const retry = others().length > tracks.length;
      if (offer === null) return { ok: true, tracks: [], retry };
      for (const t of tracks) ear.has.add(t.mic);
      ear.busy = 'offered';
      ear.timer = setTimeout(() => m.ear === ear && this.dropEar(m), BROWSER_MS);
      ear.timer.unref();
      return { ok: true, sdp: offer, tracks, retry };
    } catch (err) {
      if (err instanceof SfuError && err.status === 425 && m.ear === ear) {
        // Cloudflare doesn't have the browser's connection yet. Without anyone on it, a new one is the surer way.
        if (!ear.has.size) {
          this.dropEar(m);
          return refuse('replaced');
        }
        // Nothing was done, so nothing is lost.
        ear.busy = null;
        return { ok: true, tracks: [], retry: true };
      }
      const reply = this.failed('pass on the others’ audio', err);
      if (m.ear !== ear) return refuse('replaced');
      this.dropEar(m);
      return reply;
    }
  }

  async answer(room: Room, socket: S, p: { session?: unknown; sdp?: unknown } | undefined): Promise<CallAck> {
    const m = this.member(room, socket, p?.session);
    if (!m) return refuse('gone');
    const sdp = p!.sdp;
    // One without media answers an offer without any: nothing of what was asked for could be had yet.
    if (!this.validSdp(sdp) && !(typeof sdp === 'string' && sdp.length <= SDP_MAX && sdp.startsWith('v=0') && !/^m=/m.test(sdp))) return refuse('bad');
    const ear = m.ear;
    if (ear?.busy !== 'offered') return refuse('replaced');
    clearTimeout(ear.timer);
    ear.busy = 'asking';
    try {
      await ear.link.answer(sdp);
      ear.busy = null;
      return m.ear === ear ? { ok: true } : refuse('replaced');
    } catch (err) {
      this.failed('finish a connection', err);
      if (m.ear === ear) this.dropEar(m);
      return refuse('replaced');
    }
  }

  // ---------- hosts ----------

  /** Cut someone's microphone off. They can turn it on again themselves; nobody else can. */
  private muteMember(room: Room, m: Member) {
    this.dropMic(m);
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
    else if (p!.action !== 'mute') return ERRORS.bad;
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
