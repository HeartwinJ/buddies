/**
 * Moves a call's voices. (For its video, see videoTransport.ts.) The rest of the client only knows `CallTransport`; this one goes through Cloudflare's SFU, with
 * our server making every request to it (see shared/calls.ts for the messages).
 *
 * One connection sends, another receives, each only while there's something to send or receive. A connection that
 * breaks is thrown away and made anew: simpler than repairing it, and the only safe way after a reply got lost.
 */
import type { CallAck, IceServer, PulledTrack } from '../../../shared/calls.ts';

export interface CallTransport {
  /** Send this microphone from now on; null stops. */
  send(track: MediaStreamTrack | null): void;
  /** Whose microphones to receive: publication number → person. */
  receive(wanted: Map<number, string>): void;
  /** The server can't be reached; nothing is asked of it until `resume`. */
  pause(): void;
  /** `publishing`: the server still has our microphone. `fresh`: it has nothing of ours. */
  resume(p: { publishing: boolean; fresh: boolean }): void;
  /** Cloudflare gets no sound from our microphone, so the server closed it: send it anew. */
  resend(): void;
  /** Send it over a new connection, though all is well with this one. */
  replace(): void;
  /** Servers for finding a way through from now on; the ones before stop working soon. */
  renew(ice: IceServer[]): void;
  close(): void;
}

export interface TransportEvents {
  /** Someone's microphone arrived, was replaced, or ended (null). */
  onTrack: (id: string, track: MediaStreamTrack | null) => void;
  /** Whether our microphone is getting through. */
  onSending: (on: boolean) => void;
  /** What's wrong, in words for the person, or null when all is well again. */
  onTrouble: (text: string | null) => void;
  /** The server says we may not do this (any more). */
  onRefused: (reason: string) => void;
  /** Much of the sound gets lost on the way, or (false) hasn't for a while. */
  onStrain?: (on: boolean) => void;
}

/** Ask the server something. Resolves with `reason: 'timeout'` if there's no reply. */
export type Ask = <T>(event: string, payload: object) => Promise<CallAck<T> | { ok: false; error: string; reason: 'timeout' }>;

const GATHER_MS = 1500;
const CONNECT_MS = 15_000;
/** A connection often recovers from "disconnected" by itself. */
const DISCONNECTED_MS = 5000;
const WATCH_MS = 5000;
/** Cloudflare drops a track after 30 s without a packet, so a silent sender is replaced before that. */
const STALLED_MS = 20_000;
const retryDelay = (failures: number) => Math.min(15_000, 1000 * 2 ** failures);
const BLOCKED = 'Couldn’t connect to the call. Your network may be blocking it. Still trying…';
const NO_REPLY = 'The server isn’t answering. Still trying…';
const BUSY = 'You’ve turned your microphone on and off too often. It’ll be back in a moment.';
/** Waits before sending a microphone again that didn't arrive, until it has been fine for a while. */
const resendDelay = (times: number) => Math.min(60_000, 2000 * 2 ** times);
const FINE_MS = 2 * 60_000;
/** Losing this share of the sound, twice in a row, is a strain; and after so many looks without, it's over. */
const STRAIN = 0.08;
const CALM_LOOKS = 6;
/** Too few packets to judge by. */
const LOSS_MIN = 50;

/** Opus for talk: mono, up to 32 kbit/s, next to nothing during silence. Goes into the answer, which the sender obeys. */
export function tuneVoice(sdp: string): string {
  const pt = /^a=rtpmap:(\d+) opus\//im.exec(sdp)?.[1];
  if (!pt) return sdp;
  const wanted = { usedtx: '1', useinbandfec: '1', maxaveragebitrate: '32000' };
  const line = new RegExp(`^a=fmtp:${pt} (.*?)(\r?)$`, 'gm');
  const params = (now: string) => {
    const all = new Map(now.split(';').flatMap((p) => (p.trim() ? [p.trim().split('=') as [string, string]] : [])));
    for (const [k, v] of Object.entries(wanted)) all.set(k, v);
    return [...all].map(([k, v]) => `${k}=${v}`).join(';');
  };
  if (line.test(sdp)) return sdp.replace(line, (_, now: string, cr: string) => `a=fmtp:${pt} ${params(now)}${cr}`);
  return sdp.replace(new RegExp(`^(a=rtpmap:${pt} .*?)(\r?)$`, 'gm'), (_, map: string, cr: string) => `${map}${cr}\na=fmtp:${pt} ${params('')}${cr}`);
}

/** Wait until our side's addresses are known, but not for ones that take forever. Without media, there are none. */
export function gathered(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete' || !/^m=/m.test(pc.localDescription!.sdp)) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, GATHER_MS);
    pc.addEventListener('icegatheringstatechange', () => {
      if (pc.iceGatheringState !== 'complete') return;
      clearTimeout(timer);
      resolve();
    });
  });
}

/** A request that failed: `reason` as in CallRefusal, 'timeout', or 'blocked' when the media can't get through. */
export class Failed extends Error {
  constructor(
    readonly reason: string | undefined,
    readonly text: string,
  ) {
    super(reason);
  }
}

/** What sending and receiving have in common: keep at it until the wish is met, one step at a time, and start over when it breaks. */
export abstract class Half {
  protected pc: RTCPeerConnection | null = null;
  private running = false;
  private again = false;
  private failures = 0;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private timers = new Set<ReturnType<typeof setTimeout>>();
  paused = false;

  constructor(
    private ice: IceServer[],
    private readonly ask: Ask,
    protected readonly events: TransportEvents,
    private readonly trouble: (from: Half, text: string | null) => void,
  ) {}

  /** Do what's needed now. Resolves true when it should be called again after a while. */
  protected abstract step(): Promise<boolean>;
  protected abstract dropped(): void;
  protected readonly keepWhenBusy: boolean = false;
  protected readonly busyText: string = BUSY;
  private counted = { got: 0, lost: 0 };

  /** Something changed: look at what's needed. */
  async update() {
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    clearTimeout(this.retry);
    let later = false;
    try {
      do {
        this.again = false;
        if (!this.paused) later = await this.step();
      } while (this.again);
      if (!later && !this.paused) this.fine();
    } catch (err) {
      this.failed(err);
      later = true;
    }
    this.running = false;
    if (this.again) void this.update();
    else if (later && !this.paused) this.retry = setTimeout(() => void this.update(), retryDelay(this.failures++));
  }

  protected fine() {
    this.failures = 0;
    this.trouble(this, null);
  }

  private failed(err: unknown) {
    const { reason, text } = err instanceof Failed ? err : new Failed('blocked', BLOCKED);
    // Nothing is wrong with the connection, and others are being heard through it. It only takes a little longer.
    if (reason === 'busy' && this.keepWhenBusy) return;
    this.drop();
    // "replaced" is part of normal life: a host muted us, or the server wants a new connection.
    if (reason === 'account' || reason === 'gone' || reason === 'off' || reason === 'guests' || reason === 'cameras') this.events.onRefused(reason);
    else if (reason !== 'replaced' && !this.paused) this.trouble(this, text);
  }

  protected async request<T>(event: string, payload: object): Promise<T> {
    const pc = this.pc;
    const r = await this.ask<T>(event, payload);
    if (!r.ok) throw new Failed(r.reason, r.reason === 'busy' ? this.busyText : r.reason === 'timeout' ? NO_REPLY : `${r.error} Still trying…`);
    // Dropped while we were waiting: what came back is about a connection that's gone.
    if (this.pc !== pc) throw new Failed('replaced', '');
    return r as T;
  }

  protected connect(bundlePolicy: RTCBundlePolicy): RTCPeerConnection {
    const pc = (this.pc = new RTCPeerConnection({ iceServers: this.ice, bundlePolicy }));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const broken = (after: number) => {
      timer = setTimeout(() => {
        if (this.pc !== pc) return;
        this.drop();
        this.trouble(this, BLOCKED);
        void this.update();
      }, after);
      this.timers.add(timer);
    };
    pc.addEventListener('connectionstatechange', () => {
      clearTimeout(timer);
      if (pc.connectionState === 'disconnected') broken(DISCONNECTED_MS);
      else if (pc.connectionState === 'failed') broken(0);
    });
    return pc;
  }

  /** Resolves once media can flow. */
  protected connected(pc: RTCPeerConnection): Promise<void> {
    return new Promise((resolve, reject) => {
      const check = () => {
        if (pc.connectionState === 'connected') resolve();
        else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') reject(new Failed('blocked', BLOCKED));
        else return;
        clearTimeout(timer);
      };
      const timer = setTimeout(() => reject(new Failed('blocked', BLOCKED)), CONNECT_MS);
      this.timers.add(timer);
      pc.addEventListener('connectionstatechange', check);
      check();
    });
  }

  /** The share of packets that got lost since the last look, or null if there's too little to go by. */
  async loss(): Promise<number | null> {
    const pc = this.pc;
    if (pc?.connectionState !== 'connected') return null;
    let [got, lost] = [0, 0];
    let sent: number | null = null;
    for (const s of (await pc.getStats()).values()) {
      if (s.type === 'inbound-rtp') [got, lost] = [got + s.packetsReceived, lost + s.packetsLost];
      // Of what we send, the other side keeps count.
      if (s.type === 'remote-inbound-rtp') sent = s.fractionLost ?? null;
    }
    const before = this.counted;
    this.counted = { got, lost };
    const all = got - before.got + lost - before.lost;
    return sent ?? (all >= LOSS_MIN ? (lost - before.lost) / all : null);
  }

  /** Throw the connection away. */
  drop() {
    if (!this.pc) return;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    this.pc.close();
    // Closing fires no event, and someone may be waiting for one.
    this.pc.dispatchEvent(new Event('connectionstatechange'));
    this.pc = null;
    this.dropped();
  }

  /** Start over, after a while if there's reason to wait. */
  restart(after = 0) {
    this.drop();
    clearTimeout(this.retry);
    if (after) this.retry = setTimeout(() => void this.update(), after);
    else void this.update();
  }

  /** Use these servers. A connection that goes through a relay would lose it with the old ones, so it's replaced. */
  async renew(ice: IceServer[]) {
    this.ice = ice;
    const pc = this.pc;
    if (!pc || pc.connectionState !== 'connected') return;
    const stats = await pc.getStats();
    let relayed = false;
    stats.forEach((s) => {
      if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded') relayed ||= stats.get(s.localCandidateId)?.candidateType === 'relay';
    });
    if (relayed && this.pc === pc) this.restart();
  }

  close() {
    this.paused = true;
    clearTimeout(this.retry);
    this.drop();
  }
}

class Sending extends Half {
  track: MediaStreamTrack | null = null;
  private sender: RTCRtpSender | null = null;
  live = false;
  private packets = 0;
  private movedAt = 0;
  private resent = 0;
  private resentAt = -Infinity;

  protected dropped() {
    this.sender = null;
    if (this.live) this.events.onSending((this.live = false));
  }

  protected async step(): Promise<boolean> {
    const track = this.track;
    if (!track) {
      this.drop();
      return false;
    }
    if (this.live) {
      // Another microphone: same connection.
      if (this.sender!.track !== track) await this.sender!.replaceTrack(track);
      return false;
    }
    this.drop();
    const pc = this.connect('max-bundle');
    const tx = pc.addTransceiver(track, { direction: 'sendonly' });
    await pc.setLocalDescription();
    await gathered(pc);
    if (this.pc !== pc) throw new Failed('replaced', '');
    const { sdp, mic } = await this.request<{ sdp: string; mic: number }>('call:publish', { sdp: pc.localDescription!.sdp, mid: tx.mid, muted: !track.enabled });
    await pc.setRemoteDescription({ type: 'answer', sdp: tuneVoice(sdp) });
    await this.connected(pc);
    await this.request('call:live', { mic });
    this.sender = tx.sender;
    this.live = true;
    this.packets = 0;
    this.movedAt = performance.now();
    this.events.onSending(true);
    return false;
  }

  /** Replace a sender whose packets stopped: a phone that had the page in the background, say. */
  async watch() {
    const { sender, pc } = this;
    if (!sender || !this.live) return;
    let packets = 0;
    for (const s of (await sender.getStats()).values()) if (s.type === 'outbound-rtp') packets = s.packetsSent;
    if (this.pc !== pc) return;
    const now = performance.now();
    if (packets !== this.packets) {
      this.packets = packets;
      this.movedAt = now;
    } else if (now - this.movedAt >= STALLED_MS) this.restart();
  }

  resend() {
    const now = performance.now();
    if (now - this.resentAt > FINE_MS) this.resent = 0;
    this.resentAt = now;
    this.restart(resendDelay(this.resent++));
  }
}

class Receiving extends Half {
  protected override readonly keepWhenBusy = true;
  wanted = new Map<number, string>();
  /** What this connection has: publication number → person. */
  private has = new Map<number, string>();

  protected dropped() {
    for (const id of this.has.values()) this.events.onTrack(id, null);
    this.has.clear();
  }

  protected async step(): Promise<boolean> {
    for (const [mic, id] of this.has) {
      if (this.wanted.has(mic)) continue;
      this.has.delete(mic);
      // Not if they're already back with a new one.
      if (![...this.has.values()].includes(id)) this.events.onTrack(id, null);
    }
    if ([...this.wanted.keys()].every((mic) => this.has.has(mic))) {
      if (!this.wanted.size) this.drop();
      return false;
    }
    const fresh = !this.pc;
    // Cloudflare bundles its offers anyway, and "max-bundle" doesn't take one without media.
    const pc = this.pc ?? this.connect('balanced');
    const r = await this.request<{ sdp?: string; tracks: PulledTrack[]; retry: boolean }>('call:pull', { fresh });
    if (!r.sdp) {
      if (fresh) this.drop();
      return r.retry;
    }
    await pc.setRemoteDescription({ type: 'offer', sdp: r.sdp });
    await pc.setLocalDescription();
    await gathered(pc);
    if (this.pc !== pc) throw new Failed('replaced', '');
    await this.request('call:answer', { sdp: pc.localDescription!.sdp });
    // An offer may have nobody in it yet, and perhaps nothing to connect for.
    if (r.tracks.length) await this.connected(pc);
    for (const { mid, id, mic } of r.tracks) {
      this.has.set(mic, id);
      this.events.onTrack(id, pc.getTransceivers().find((t) => t.mid === mid)!.receiver.track);
    }
    // Whoever came or went meanwhile called update(), which looks again.
    return r.retry;
  }
}

export class SfuTransport implements CallTransport {
  private readonly out: Sending;
  private readonly in: Receiving;
  private readonly troubles = new Map<Half, string>();
  private readonly timer: ReturnType<typeof setInterval>;

  constructor(ice: IceServer[], ask: Ask, events: TransportEvents) {
    const trouble = (from: Half, text: string | null) => {
      if (text) this.troubles.set(from, text);
      else if (!this.troubles.delete(from)) return;
      events.onTrouble([...this.troubles.values()][0] ?? null);
    };
    this.out = new Sending(ice, ask, events, trouble);
    this.in = new Receiving(ice, ask, events, trouble);
    let [bad, calm] = [0, 0];
    const strain = async () => {
      const losses = await Promise.all([this.out.loss(), this.in.loss()]);
      if (losses.some((l) => l !== null && l > STRAIN)) {
        calm = 0;
        if (++bad === 2) events.onStrain?.(true);
      } else if (bad >= 2) {
        if (++calm < CALM_LOOKS) return;
        bad = 0;
        events.onStrain?.(false);
      } else bad = 0;
    };
    let last = performance.now();
    this.timer = setInterval(() => {
      const now = performance.now();
      // The page was frozen, so our microphone was silent for too long, whatever the numbers say.
      if (now - last > STALLED_MS + WATCH_MS && this.out.live) this.out.restart();
      else void this.out.watch().catch(() => {});
      last = now;
      void strain().catch(() => {});
    }, WATCH_MS);
  }

  send(track: MediaStreamTrack | null) {
    this.out.track = track;
    // Cut off right away, even in the middle of connecting.
    if (!track) this.out.drop();
    void this.out.update();
  }

  receive(wanted: Map<number, string>) {
    this.in.wanted = wanted;
    void this.in.update();
  }

  pause() {
    this.out.paused = this.in.paused = true;
  }

  resume({ publishing, fresh }: { publishing: boolean; fresh: boolean }) {
    if (fresh) this.in.drop();
    if (!publishing) this.out.drop();
    this.out.paused = this.in.paused = false;
    void this.out.update();
    void this.in.update();
  }

  resend() {
    if (this.out.track) this.out.resend();
  }

  replace() {
    if (this.out.live) this.out.restart();
  }

  renew(ice: IceServer[]) {
    for (const half of [this.out, this.in]) void half.renew(ice).catch(() => {});
  }

  close() {
    clearInterval(this.timer);
    this.out.close();
    this.in.close();
  }
}
