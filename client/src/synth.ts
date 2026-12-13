/**
 * Small WebAudio synthesis helpers shared by the games that generate their own sound (Nightfall, the lounge
 * tables). Everything plays on the shared bus from sound.ts, so the global mute applies; no audio files.
 */
import type { audioBus } from './sound.ts';

export type Bus = NonNullable<ReturnType<typeof audioBus>>;

let noiseBuf: AudioBuffer | null = null;
export function noiseBuffer(ctx: AudioContext) {
  if (!noiseBuf || noiseBuf.sampleRate !== ctx.sampleRate) {
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return noiseBuf;
}

export function send(b: Bus, g: AudioNode, wet: number, dest: AudioNode = b.out) {
  g.connect(dest);
  if (wet > 0) {
    const s = b.ctx.createGain();
    s.gain.value = wet;
    g.connect(s).connect(b.verb);
  }
}

export function envelope(p: AudioParam, t: number, attack: number, peak: number, decay: number) {
  p.setValueAtTime(0.0001, t);
  p.exponentialRampToValueAtTime(peak, t + attack);
  p.exponentialRampToValueAtTime(0.0001, t + attack + decay);
}

interface ToneOpts {
  type?: OscillatorType;
  gain?: number;
  to?: number;
  attack?: number;
  wet?: number;
  lp?: number;
}

export function tone(b: Bus, f: number, at: number, dur: number, { type = 'sine', gain = 0.2, to, attack = 0.01, wet = 0.3, lp }: ToneOpts = {}) {
  const t = b.ctx.currentTime + at;
  const o = b.ctx.createOscillator();
  const g = b.ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + attack + dur);
  envelope(g.gain, t, attack, gain, dur);
  let n: AudioNode = o;
  if (lp) {
    const fl = b.ctx.createBiquadFilter();
    fl.type = 'lowpass';
    fl.frequency.value = lp;
    o.connect(fl);
    n = fl;
  }
  n.connect(g);
  send(b, g, wet);
  o.start(t);
  o.stop(t + attack + dur + 0.05);
}

interface NoiseOpts {
  type?: BiquadFilterType;
  freq?: number;
  to?: number;
  q?: number;
  gain?: number;
  attack?: number;
  wet?: number;
}

export function noise(b: Bus, at: number, dur: number, { type = 'bandpass', freq = 1000, to, q = 1, gain = 0.2, attack = 0.005, wet = 0.3 }: NoiseOpts = {}) {
  const t = b.ctx.currentTime + at;
  const s = b.ctx.createBufferSource();
  const f = b.ctx.createBiquadFilter();
  const g = b.ctx.createGain();
  s.buffer = noiseBuffer(b.ctx);
  s.loop = true;
  f.type = type;
  f.frequency.setValueAtTime(freq, t);
  if (to) f.frequency.exponentialRampToValueAtTime(to, t + attack + dur);
  f.Q.value = q;
  envelope(g.gain, t, attack, gain, dur);
  s.connect(f).connect(g);
  send(b, g, wet);
  s.start(t);
  s.stop(t + attack + dur + 0.05);
}
