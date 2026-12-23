/** WebRTC, microphone and camera stand-ins for happy-dom, which has none of them. `stubRtc()` installs them. */
import { vi } from 'vitest';

export class FakeTrack extends EventTarget {
  enabled = true;
  stopped = false;
  muted = false;
  label = '';
  settings: MediaTrackSettings = {};
  constructor(readonly id = 'mic') {
    super();
  }
  stop() {
    this.stopped = true;
  }
  getSettings() {
    return { deviceId: this.id, ...this.settings };
  }
  /** Nothing comes from it for now, or something does again. */
  mute(on: boolean) {
    this.muted = on;
    this.dispatchEvent(new Event(on ? 'mute' : 'unmute'));
  }
}
export const track = (id?: string) => new FakeTrack(id) as unknown as MediaStreamTrack & FakeTrack;

export class FakeSender {
  packets = 0;
  constructor(
    public track: unknown,
    public encodings: any[] = [],
  ) {}
  getParameters = () => ({ encodings: this.encodings });
  setParameters = vi.fn(async (p: { encodings: any[] }) => void (this.encodings = p.encodings));
  replaceTrack = vi.fn(async (t: unknown) => void (this.track = t));
  getStats = async () => new Map([['x', { type: 'codec' }], ['o', { type: 'outbound-rtp', packetsSent: this.packets }]]);
}

export class FakeReceiver {
  /** What has arrived, as in the browser's statistics. */
  got: Record<string, number> | null = null;
  constructor(readonly track: MediaStreamTrack) {}
  getStats = async () => new Map([['x', { type: 'codec' }], ...(this.got ? [['i', { type: 'inbound-rtp', ...this.got }] as const] : [])] as [string, object][]);
}

const OFFERED = 'v=0\r\nm=audio 9 X 111\r\n';

export class FakePc extends EventTarget {
  static all: FakePc[] = [];
  /** Connect by itself as soon as both descriptions are there. */
  static auto = true;
  static gathers = true;
  /** This browser can send two qualities at once. */
  static simulcast = true;
  connectionState = 'new';
  iceGatheringState = 'new';
  localDescription: { sdp: string } | null = null;
  remote: { type: string; sdp: string }[] = [];
  senders: FakeSender[] = [];
  transceivers: { mid: string; sender: FakeSender; receiver: FakeReceiver; codecs?: unknown[]; setCodecPreferences?: unknown }[] = [];
  /** What `getStats` finds. */
  stats: object[] = [];
  getStats = async () => new Map(this.stats.map((s, i) => [String(i), s]));
  constructor(readonly config: RTCConfiguration) {
    super();
    FakePc.all.push(this);
  }
  addTransceiver(t: unknown, init?: { sendEncodings?: any[] }) {
    const tx = { mid: '0', sender: new FakeSender(t, init?.sendEncodings), receiver: new FakeReceiver(track('unused')), codecs: [] as unknown[], setCodecPreferences: (c: unknown[]) => void (tx.codecs = c) };
    this.transceivers.push(tx);
    return tx;
  }
  getTransceivers() {
    return this.transceivers;
  }
  async setLocalDescription() {
    // Without media in the offer, there's none in the answer, and nothing to connect.
    const media = !this.remote.length || this.remote.some((d) => /mids:|^m=/m.test(d.sdp));
    this.localDescription = { sdp: media ? OFFERED + (FakePc.simulcast && this.transceivers.some((t) => t.sender.encodings.length === 2) ? 'a=simulcast:send h;l\r\n' : '') : 'v=0\r\n' };
    if (!media) return;
    if (FakePc.gathers) this.iceGatheringState = 'complete';
    this.settle();
  }
  async setRemoteDescription(d: { type: string; sdp: string }) {
    this.remote.push(d);
    // An offer announces its tracks as "mids:0,1".
    for (const mid of /mids:(\S+)/.exec(d.sdp)?.[1].split(',') ?? []) this.transceivers.push({ mid, sender: new FakeSender(null), receiver: new FakeReceiver(track(`remote-${mid}`)) });
    this.settle();
  }
  private settle() {
    if (FakePc.auto && this.localDescription && this.remote.length && this.connectionState === 'new') this.become('connected');
  }
  become(state: string) {
    this.connectionState = state;
    this.dispatchEvent(new Event('connectionstatechange'));
  }
  gathered() {
    this.iceGatheringState = 'gathering';
    this.dispatchEvent(new Event('icegatheringstatechange'));
    this.iceGatheringState = 'complete';
    this.dispatchEvent(new Event('icegatheringstatechange'));
  }
  close() {
    this.connectionState = 'closed';
  }
}

export class FakeAudioContext {
  static all: FakeAudioContext[] = [];
  /** What the microphone picks up now: every sample has this value. */
  static level = 0;
  state = 'suspended';
  constructor() {
    FakeAudioContext.all.push(this);
  }
  resume = vi.fn(async () => void (this.state = 'running'));
  close = vi.fn(async () => {});
  createAnalyser = () => ({ fftSize: 0, getFloatTimeDomainData: (a: Float32Array) => a.fill(FakeAudioContext.level) });
  createMediaStreamSource = () => ({ connect: () => {} });
}

/** Tells tiles whether they're in view: all are, unless a test says otherwise. */
export class FakeView {
  static all = new Set<FakeView>();
  private el: Element | null = null;
  constructor(private readonly on: (entries: { isIntersecting: boolean }[]) => void) {}
  observe(el: Element) {
    this.el = el;
    FakeView.all.add(this);
    this.on([{ isIntersecting: true }]);
  }
  disconnect() {
    FakeView.all.delete(this);
  }
  static scroll(el: Element, isIntersecting: boolean) {
    for (const v of FakeView.all) if (v.el === el) v.on([{ isIntersecting }]);
  }
}

export const media = {
  getUserMedia: vi.fn(),
  enumerateDevices: vi.fn(),
  devicechange: () => {},
};

export function stubRtc() {
  FakePc.all = [];
  FakePc.simulcast = true;
  FakePc.auto = FakePc.gathers = true;
  FakeAudioContext.all = [];
  FakeAudioContext.level = 0;
  FakeView.all.clear();
  vi.stubGlobal('IntersectionObserver', FakeView);
  vi.stubGlobal('RTCRtpReceiver', { getCapabilities: () => ({ codecs: ['video/H264', 'video/VP8', 'video/rtx', 'video/AV1'].map((mimeType) => ({ mimeType })) }) });
  vi.stubGlobal('RTCPeerConnection', FakePc);
  vi.stubGlobal('AudioContext', FakeAudioContext);
  // happy-dom's own, which its audio elements insist on; it wouldn't take our tracks.
  const Real = MediaStream;
  vi.stubGlobal('MediaStream', class extends Real {
    constructor(readonly tracks: unknown[]) {
      super();
    }
  });
  media.getUserMedia.mockReset().mockImplementation(async (c: Record<'audio' | 'video', { deviceId?: { exact: string } } | undefined>) => {
    const t = track((c.video ?? c.audio)!.deviceId?.exact ?? (c.video ? 'cam' : 'default'));
    return { getAudioTracks: () => [t], getVideoTracks: () => [t] };
  });
  media.enumerateDevices.mockReset().mockResolvedValue([
    { kind: 'audioinput', deviceId: 'default', label: 'Built-in' },
    { kind: 'audioinput', deviceId: 'usb', label: '' },
    { kind: 'videoinput', deviceId: 'cam', label: 'Front camera' },
    { kind: 'videoinput', deviceId: 'back', label: '' },
  ]);
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { ...media, addEventListener: (_: string, l: () => void) => (media.devicechange = l) },
  });
}
export const domError = (name: string) => Object.assign(new Error(name), { name });
