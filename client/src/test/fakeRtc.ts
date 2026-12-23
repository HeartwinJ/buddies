/** WebRTC and microphone stand-ins for happy-dom, which has neither. `stubRtc()` installs them. */
import { vi } from 'vitest';

export class FakeTrack extends EventTarget {
  enabled = true;
  stopped = false;
  constructor(readonly id = 'mic') {
    super();
  }
  stop() {
    this.stopped = true;
  }
  getSettings() {
    return { deviceId: this.id };
  }
}
export const track = (id?: string) => new FakeTrack(id) as unknown as MediaStreamTrack & FakeTrack;

export class FakeSender {
  packets = 0;
  constructor(public track: unknown) {}
  replaceTrack = vi.fn(async (t: unknown) => void (this.track = t));
  getStats = async () => new Map([['x', { type: 'codec' }], ['o', { type: 'outbound-rtp', packetsSent: this.packets }]]);
}

const OFFERED = 'v=0\r\nm=audio 9 X 111\r\n';

export class FakePc extends EventTarget {
  static all: FakePc[] = [];
  /** Connect by itself as soon as both descriptions are there. */
  static auto = true;
  static gathers = true;
  connectionState = 'new';
  iceGatheringState = 'new';
  localDescription: { sdp: string } | null = null;
  remote: { type: string; sdp: string }[] = [];
  senders: FakeSender[] = [];
  transceivers: { mid: string; sender: FakeSender; receiver: { track: MediaStreamTrack } }[] = [];
  constructor(readonly config: RTCConfiguration) {
    super();
    FakePc.all.push(this);
  }
  addTransceiver(t: unknown) {
    const tx = { mid: '0', sender: new FakeSender(t), receiver: { track: track('unused') } };
    this.transceivers.push(tx);
    return tx;
  }
  getTransceivers() {
    return this.transceivers;
  }
  async setLocalDescription() {
    // Without media in the offer, there's none in the answer, and nothing to connect.
    const media = !this.remote.length || this.remote.some((d) => /mids:|^m=/m.test(d.sdp));
    this.localDescription = { sdp: media ? OFFERED : 'v=0\r\n' };
    if (!media) return;
    if (FakePc.gathers) this.iceGatheringState = 'complete';
    this.settle();
  }
  async setRemoteDescription(d: { type: string; sdp: string }) {
    this.remote.push(d);
    // An offer announces its tracks as "mids:0,1".
    for (const mid of /mids:(\S+)/.exec(d.sdp)?.[1].split(',') ?? []) this.transceivers.push({ mid, sender: new FakeSender(null), receiver: { track: track(`remote-${mid}`) } });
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

export const media = {
  getUserMedia: vi.fn(),
  enumerateDevices: vi.fn(),
  devicechange: () => {},
};

export function stubRtc() {
  FakePc.all = [];
  FakePc.auto = FakePc.gathers = true;
  FakeAudioContext.all = [];
  FakeAudioContext.level = 0;
  vi.stubGlobal('RTCPeerConnection', FakePc);
  vi.stubGlobal('AudioContext', FakeAudioContext);
  // happy-dom's own, which its audio elements insist on; it wouldn't take our tracks.
  const Real = MediaStream;
  vi.stubGlobal('MediaStream', class extends Real {
    constructor(readonly tracks: unknown[]) {
      super();
    }
  });
  media.getUserMedia.mockReset().mockImplementation(async (c: { audio: { deviceId?: { exact: string } } }) => {
    const t = track(c.audio.deviceId?.exact ?? 'default');
    return { getAudioTracks: () => [t] };
  });
  media.enumerateDevices.mockReset().mockResolvedValue([
    { kind: 'audioinput', deviceId: 'default', label: 'Built-in' },
    { kind: 'audioinput', deviceId: 'usb', label: '' },
    { kind: 'videoinput', deviceId: 'cam', label: 'Camera' },
  ]);
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { ...media, addEventListener: (_: string, l: () => void) => (media.devicechange = l) },
  });
}
export const domError = (name: string) => Object.assign(new Error(name), { name });
