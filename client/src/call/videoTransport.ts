/**
 * Moves a call's video, over two connections of its own: one for your camera, one for the others'. So whatever happens
 * to video, the voices are on other connections and go on. Works like the voice's (see transport.ts), except that the
 * camera isn't sent anew for as long as it takes: after a while it's given up, as it's only ever turned on by hand.
 */
import { CAMERA_LAYERS, hasLayers, type IceServer, type PulledCamera } from '../../../shared/calls.ts';
import { Failed, Half, gathered, type Ask, type TransportEvents } from './transport.ts';

export interface VideoEvents extends TransportEvents {
  /** The camera couldn't be sent for too long ("lost"), or the page or the camera stood still ("still"). */
  onGaveUp: (why: 'lost' | 'still') => void;
}

const WATCH_MS = 5000;
/** Like someone whose page lost the server, a camera has about this long to come back by itself. */
const LOST_MS = 30_000;
/** Cloudflare forgets a camera after 30 s without a packet. */
const STILL_MS = 20_000;

/**
 * Large pictures that do badly here, twice in a row, make way for small ones, and are tried again after a while: longer
 * each time, until one has been fine for some time.
 */
const LOOK_MS = 2500;
const BAD_LOOKS = 2;
const AGAIN_MS = 15_000;
const AGAIN_MAX_MS = 5 * 60_000;
const FINE_MS = 2 * 60_000;

/**
 * What each quality may take, in bit/s. A face in a small tile needs little. (That's the picture. Chrome adds padding of
 * its own to the low quality, so about 250 kbit/s of it arrives at the others.)
 */
export const HIGH = { lines: 360, maxBitrate: 600_000, maxFramerate: 24 };
export const LOW = { lines: 180, maxBitrate: 150_000, maxFramerate: 15 };
/** From a browser that can only make one, which then goes to everyone, however small their tile. */
export const ONLY = { lines: 270, maxBitrate: 300_000, maxFramerate: 20 };

/** Both qualities of a camera. Its shorter side counts, so that a phone held upright gets the same. */
export function encodings(track: MediaStreamTrack): RTCRtpEncodingParameters[] {
  return [
    { rid: CAMERA_LAYERS.high, ...limits(track, HIGH) },
    { rid: CAMERA_LAYERS.low, ...limits(track, LOW) },
  ];
}
function limits(track: MediaStreamTrack, q: typeof HIGH): RTCRtpEncodingParameters {
  const { width = 640, height = 360 } = track.getSettings();
  return { scaleResolutionDownBy: Math.max(1, Math.min(width, height) / q.lines), maxBitrate: q.maxBitrate, maxFramerate: q.maxFramerate, priority: 'low', networkPriority: 'low' };
}

/** Every browser can play VP8, and make it in two qualities. */
function preferVp8(tx: RTCRtpTransceiver) {
  const codecs = RTCRtpReceiver.getCapabilities?.('video')?.codecs ?? [];
  const wanted = codecs.filter((c) => /^video\/(vp8|rtx)$/i.test(c.mimeType));
  if (wanted.some((c) => /vp8/i.test(c.mimeType))) tx.setCodecPreferences?.(wanted);
}

class Filming extends Half {
  protected override readonly busyText = 'You’ve turned your camera on and off too often. It’ll be back in a moment.';
  declare protected readonly events: VideoEvents;
  track: MediaStreamTrack | null = null;
  offs = 0;
  /** Only the low quality, to leave the network to the voices. */
  saving = false;
  live = false;
  private sender: RTCRtpSender | null = null;
  /** The camera in the sender, with its quality settings. */
  private set: { track: MediaStreamTrack; saving: boolean } | null = null;
  /** The browser makes both qualities. */
  private both = true;
  private packets = 0;
  /** When packets last went out, or (while not live) since when we've been trying. */
  private movedAt = 0;

  start(track: MediaStreamTrack | null) {
    if (track && !this.track) this.movedAt = Date.now();
    this.track = track;
    if (!track) this.drop();
  }

  protected dropped() {
    this.sender = this.set = null;
    if (!this.live) return;
    this.live = false;
    this.movedAt = Date.now();
    this.events.onSending(false);
  }

  /** Bring the sender in line with the chosen camera. */
  private async adjust(track: MediaStreamTrack) {
    const sender = this.sender!;
    const { saving } = this;
    if (this.set?.track === track && this.set.saving === saving) return;
    if (sender.track !== track) await sender.replaceTrack(track);
    const params = sender.getParameters();
    const wanted = encodings(track);
    params.encodings = this.both
      ? params.encodings.map((e) => ({ ...e, ...wanted.find((w) => w.rid === e.rid), active: !saving || e.rid !== CAMERA_LAYERS.high }))
      : params.encodings.map((e, i) => ({ ...e, ...limits(track, saving ? LOW : ONLY), active: i === 0 }));
    await sender.setParameters(params);
    this.set = { track, saving };
  }

  protected async step(): Promise<boolean> {
    const track = this.track;
    if (!track) {
      this.drop();
      return false;
    }
    if (this.live) {
      await this.adjust(track);
      return false;
    }
    this.drop();
    const pc = this.connect('max-bundle');
    const tx = pc.addTransceiver(track, { direction: 'sendonly', sendEncodings: encodings(track) });
    preferVp8(tx);
    await pc.setLocalDescription();
    await gathered(pc);
    if (this.pc !== pc) throw new Failed('replaced', '');
    const { sdp, cam } = await this.request<{ sdp: string; cam: number }>('call:cam-publish', { sdp: pc.localDescription!.sdp, mid: tx.mid, offs: this.offs });
    this.sender = tx.sender;
    this.both = hasLayers(pc.localDescription!.sdp);
    await pc.setRemoteDescription({ type: 'answer', sdp });
    // Before anything is sent.
    if (this.both) this.set = { track, saving: false };
    // A browser that can't be told sends as it likes.
    else await this.adjust(track).catch(() => {});
    await this.connected(pc);
    await this.request('call:cam-live', { cam });
    this.live = true;
    this.packets = 0;
    this.movedAt = Date.now();
    this.events.onSending(true);
    if (this.saving || this.track !== track) await this.adjust(this.track!);
    return false;
  }

  async watch() {
    const { track, sender, pc } = this;
    if (!track || this.paused) return;
    if (this.live) {
      let packets = 0;
      for (const s of (await sender!.getStats()).values()) if (s.type === 'outbound-rtp') packets += s.packetsSent;
      if (this.pc !== pc || this.track !== track) return;
      if (packets !== this.packets) {
        this.packets = packets;
        this.movedAt = Date.now();
      }
    }
    const idle = Date.now() - this.movedAt;
    if (idle >= (this.live ? STILL_MS : LOST_MS)) this.events.onGaveUp(this.live ? 'still' : 'lost');
  }

  /** The time without the server doesn't count; the server has its own limit for that. */
  waited() {
    this.movedAt = Date.now();
  }
}

/** What has arrived of a picture so far: packets, frames, and seconds that it stood still. */
interface Arrived {
  at: number;
  packets: number;
  lost: number;
  frames: number;
  dropped: number;
  frozen: number;
}
/**
 * Whether a picture does badly because of us: our network, or a device too slow for it. Few frames, or a picture that
 * stands still, can be the sender's doing (a dark room, a busy phone), so that only counts together with packets that
 * are lost or come irregularly. (`jitter` goes by when they were sent.)
 */
function badly(now: Arrived, before: Arrived, jitter: number) {
  const [packets, lost, frames, dropped, frozen] = (['packets', 'lost', 'frames', 'dropped', 'frozen'] as const).map((k) => Math.max(0, now[k] - before[k]));
  const share = packets + lost >= 20 ? lost / (packets + lost) : 0;
  const still = frozen * 1000 > (now.at - before.at) * 0.1;
  return share > 0.08 || (still && (share > 0.02 || jitter > 0.1)) || (frames >= 10 && dropped / frames > 0.3);
}


export interface Wish {
  id: string;
  high: boolean;
}

class Watching extends Half {
  protected override readonly keepWhenBusy = true;
  wanted = new Map<number, Wish>();
  saving = false;
  /** What this connection has, by publication number. */
  private has = new Map<number, { id: string; receiver: RTCRtpReceiver }>();
  /** The large ones, since when they are, and how they're doing. */
  private large = new Map<number, { before: Arrived | null; bad: number; since: number }>();
  /** People whose picture did badly: it's small until then, and how many times in a row that has happened. */
  private rests = new Map<string, { until: number; times: number }>();
  /** Those it was the case for at the last look. */
  private resting = '';
  /** What we last asked for, if the server took it and has nothing more to give. */
  private told = '';
  /** The server may have a connection of ours. */
  private open = false;

  protected dropped() {
    for (const { id } of this.has.values()) this.events.onTrack(id, null);
    this.has.clear();
    this.sized([]);
    this.told = '';
  }

  /** These are large now. The change itself isn't smooth, so a picture is only looked at from the next look on. */
  private sized(large: number[]) {
    for (const cam of this.large.keys()) if (!large.includes(cam)) this.large.delete(cam);
    for (const cam of large) if (!this.large.has(cam)) this.large.set(cam, { before: null, bad: 0, since: Date.now() });
  }

  /** Whether someone's picture stays small for now. */
  private small(id: string) {
    return Date.now() < (this.rests.get(id)?.until ?? 0);
  }

  /** See how the large pictures are doing. */
  async look() {
    if (this.paused) return;
    for (const [cam, seen] of [...this.large]) {
      const got = this.has.get(cam);
      if (!got) continue;
      const stats = await got.receiver.getStats();
      // It may have changed meanwhile.
      if (this.large.get(cam) !== seen) continue;
      const s = [...stats.values()].find((x) => x.type === 'inbound-rtp');
      if (!s) continue;
      const now: Arrived = { at: Date.now(), packets: s.packetsReceived ?? 0, lost: s.packetsLost ?? 0, frames: s.framesReceived ?? 0, dropped: s.framesDropped ?? 0, frozen: s.totalFreezesDuration ?? 0 };
      seen.bad = seen.before && badly(now, seen.before, s.jitter ?? 0) ? seen.bad + 1 : 0;
      seen.before = now;
      if (seen.bad < BAD_LOOKS) continue;
      const times = now.at - seen.since >= FINE_MS ? 0 : (this.rests.get(got.id)?.times ?? 0);
      this.rests.set(got.id, { until: now.at + Math.min(AGAIN_MAX_MS, AGAIN_MS * 2 ** times), times: times + 1 });
    }
    const resting = [...this.rests.keys()].filter((id) => this.small(id)).join(' ');
    if (resting === this.resting) return;
    this.resting = resting;
    await this.update();
  }

  protected async step(): Promise<boolean> {
    for (const [cam, { id }] of this.has) {
      if (this.wanted.has(cam)) continue;
      this.has.delete(cam);
      this.events.onTrack(id, null);
    }
    const want = [...this.wanted].map(([cam, { id, high }]) => ({ cam, high: high && !this.saving && !this.small(id) })).sort((a, b) => a.cam - b.cam);
    if (!want.length) {
      this.drop();
      if (this.open) await this.request('call:cam-watch', { fresh: false, want });
      this.open = false;
      return false;
    }
    const key = JSON.stringify(want);
    if (this.pc && this.told === key) return false;
    const fresh = !this.pc;
    const pc = this.pc ?? this.connect('balanced');
    this.open = true;
    const r = await this.request<{ sdp?: string; tracks: PulledCamera[]; retry: boolean }>('call:cam-watch', { fresh, want });
    this.told = r.retry ? '' : key;
    this.sized(want.flatMap((w) => (w.high ? [w.cam] : [])));
    if (!r.sdp) {
      if (fresh) this.drop();
      return r.retry;
    }
    await pc.setRemoteDescription({ type: 'offer', sdp: r.sdp });
    await pc.setLocalDescription();
    await gathered(pc);
    if (this.pc !== pc) throw new Failed('replaced', '');
    await this.request('call:cam-answer', { sdp: pc.localDescription!.sdp });
    if (r.tracks.length) await this.connected(pc);
    for (const { mid, id, cam } of r.tracks) {
      const { receiver } = pc.getTransceivers().find((t) => t.mid === mid)!;
      this.has.set(cam, { id, receiver });
      this.events.onTrack(id, receiver.track);
    }
    return r.retry;
  }
}

export class VideoTransport {
  private readonly out: Filming;
  private readonly in: Watching;
  private readonly timer: ReturnType<typeof setInterval>;
  private readonly looks: ReturnType<typeof setInterval>;

  constructor(ice: IceServer[], ask: Ask, events: VideoEvents) {
    const troubled = new Set<Half>();
    const trouble = (from: Half, text: string | null) => {
      if (text) troubled.add(from);
      else if (!troubled.delete(from)) return;
      events.onTrouble(troubled.size ? text : null);
    };
    this.out = new Filming(ice, ask, events, trouble);
    this.in = new Watching(ice, ask, events, trouble);
    this.looks = setInterval(() => void this.in.look().catch(() => {}), LOOK_MS);
    let last = Date.now();
    this.timer = setInterval(() => {
      const now = Date.now();
      // By the clock on the wall: the page was frozen, or the computer asleep.
      if (now - last > STILL_MS + WATCH_MS && this.out.track) events.onGaveUp('still');
      else void this.out.watch().catch(() => {});
      last = now;
    }, WATCH_MS);
  }

  /** Send this camera; null stops. `offs`: see `call:cam-publish`. */
  send(track: MediaStreamTrack | null, offs: number) {
    this.out.offs = offs;
    this.out.start(track);
    void this.out.update();
  }

  /** Send it over a new connection, though all is well with this one. */
  replace() {
    if (this.out.live) this.out.restart();
  }

  /** Which cameras to receive, by publication number. */
  receive(wanted: Map<number, Wish>) {
    this.in.wanted = wanted;
    // Even in the middle of connecting.
    if (!wanted.size) this.in.drop();
    void this.in.update();
  }

  /** The voices need the network: send and receive only the low quality. */
  save(on: boolean) {
    this.out.saving = this.in.saving = on;
    void this.out.update();
    void this.in.update();
  }

  pause() {
    this.out.paused = this.in.paused = true;
  }

  resume({ publishing, fresh }: { publishing: boolean; fresh: boolean }) {
    if (fresh) this.in.drop();
    if (!publishing) this.out.drop();
    this.out.waited();
    this.out.paused = this.in.paused = false;
    void this.out.update();
    void this.in.update();
  }

  renew(ice: IceServer[]) {
    for (const half of [this.out, this.in]) void half.renew(ice).catch(() => {});
  }

  close() {
    clearInterval(this.timer);
    clearInterval(this.looks);
    this.out.close();
    this.in.close();
  }
}
