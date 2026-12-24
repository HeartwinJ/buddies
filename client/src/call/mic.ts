/** Getting at a microphone, and measuring how loud it is. */
import { SpeakingDetector, rmsDb } from './speaking.ts';

/** What can be wrong with a microphone or camera. */
export type DeviceTrouble = 'insecure' | 'blocked' | 'busy' | 'missing' | 'failed';

export const MIC_TROUBLE: Record<DeviceTrouble, { title: string; hint: string }> = {
  insecure: { title: 'The microphone needs a secure page', hint: 'Browsers only allow it over HTTPS (or on localhost). Whoever runs this server can set that up.' },
  blocked: { title: 'The microphone is blocked', hint: 'Allow it for this site in your browser’s address bar or settings, then try again.' },
  busy: { title: 'The microphone is busy', hint: 'Another app may be using it. Close that, or pick another microphone.' },
  missing: { title: 'No microphone found', hint: 'Plug one in, then try again.' },
  failed: { title: 'The microphone didn’t start', hint: 'Try again, or pick another one.' },
};

export function troubleOf(err: unknown): DeviceTrouble {
  switch ((err as Error | null)?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'blocked';
    case 'NotReadableError':
    case 'AbortError':
      return 'busy';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'missing';
    default:
      return 'failed';
  }
}

/** Open a microphone. If the one asked for is gone, the default one is used. */
export async function openMic(deviceId: string | null): Promise<{ track: MediaStreamTrack } | { trouble: DeviceTrouble }> {
  const devices = navigator.mediaDevices as MediaDevices | undefined;
  if (!devices?.getUserMedia) return { trouble: window.isSecureContext ? 'failed' : 'insecure' };
  const open = async (id: string | null) => {
    const stream = await devices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1, ...(id && { deviceId: { exact: id } }) },
    });
    return { track: stream.getAudioTracks()[0] };
  };
  try {
    return await open(deviceId);
  } catch (err) {
    const trouble = troubleOf(err);
    if (deviceId && trouble === 'missing') return openMic(null);
    return { trouble };
  }
}

export interface DeviceChoice {
  value: string;
  label: string;
}
/** The microphones there are. Browsers only name them once one has been allowed. */
export async function listMics(): Promise<DeviceChoice[]> {
  try {
    const all = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput' && d.deviceId);
    // Chrome lists the default one twice: as itself, and as "Default - …".
    return all.map((d, i) => ({ value: d.deviceId, label: d.label || `Microphone ${i + 1}` }));
  } catch {
    return [];
  }
}

const TICK_MS = 50;

/** Listens in on a microphone: how loud it is now, and whether someone is speaking. */
export class Meter {
  db = -100;
  private readonly ctx: AudioContext | null = null;
  private readonly timer: ReturnType<typeof setInterval> | undefined;

  constructor(track: MediaStreamTrack, onSpeaking: (on: boolean) => void) {
    try {
      this.ctx = new AudioContext();
      const analyser = this.ctx.createAnalyser();
      analyser.fftSize = 1024;
      this.ctx.createMediaStreamSource(new MediaStream([track])).connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      const detector = new SpeakingDetector();
      let was = false;
      this.timer = setInterval(() => {
        // Suspended until a click, or interrupted by a phone call.
        if (this.ctx!.state !== 'running') void this.ctx!.resume().catch(() => {});
        analyser.getFloatTimeDomainData(samples);
        this.db = track.enabled ? rmsDb(samples) : -100;
        const on = detector.update(this.db, performance.now());
        // Muting ends it at once.
        const speaking = on && track.enabled;
        if (speaking !== was) onSpeaking((was = speaking));
      }, TICK_MS);
    } catch {
      // Without WebAudio there are no bars and no ring. Talking still works.
    }
  }

  stop() {
    clearInterval(this.timer);
    void this.ctx?.close().catch(() => {});
  }
}
