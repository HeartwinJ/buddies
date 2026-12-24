/**
 * Tiny synthesized sound effects (WebAudio, no audio files).
 * The AudioContext is created lazily on the first user gesture (browsers block audio before that);
 * sounds requested before then are silently dropped.
 */
import { useSyncExternalStore } from 'react';

export type SoundName = 'click' | 'move' | 'capture' | 'snap' | 'turn' | 'win' | 'lose' | 'draw' | 'chat';

const MUTE_KEY = 'buddies.muted';

let muted = (() => {
  try {
    return localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
})();
const muteListeners = new Set<() => void>();

export function isMuted(): boolean {
  return muted;
}

export function setMuted(m: boolean): void {
  if (m === muted) return;
  muted = m;
  try {
    localStorage.setItem(MUTE_KEY, m ? '1' : '0');
  } catch {
    /* private mode etc. */
  }
  muteListeners.forEach((l) => l());
}

export function useMuted(): [boolean, (m: boolean) => void] {
  const m = useSyncExternalStore(
    (l) => {
      muteListeners.add(l);
      return () => muteListeners.delete(l);
    },
    () => muted,
  );
  return [m, setMuted];
}

// ---------- audio graph ----------

let ctx: AudioContext | null = null;
let out: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;

function unlock() {
  if (!ctx) {
    const AC: typeof AudioContext | undefined = window.AudioContext ?? (window as any).webkitAudioContext;
    if (!AC) return;
    try {
      ctx = new AC();
    } catch {
      return;
    }
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.ratio.value = 4;
    out = ctx.createGain();
    out.gain.value = 0.55;
    out.connect(comp).connect(ctx.destination);
  }
  // Suspended until a click, or interrupted by a phone call or a microphone starting (iOS).
  if (ctx.state !== 'running') void ctx.resume().catch(() => {});
}

if (typeof window !== 'undefined') {
  for (const ev of ['pointerdown', 'keydown', 'touchend'] as const) {
    window.addEventListener(ev, unlock, { capture: true, passive: true });
  }
}

interface ToneOpts {
  type?: OscillatorType;
  /** Peak gain (0..1) before the master volume. */
  gain?: number;
  /** Glide to this frequency over the tone's duration. */
  to?: number;
  attack?: number;
}

function tone(freq: number, at: number, dur: number, { type = 'sine', gain = 0.2, to, attack = 0.006 }: ToneOpts = {}) {
  if (!ctx || !out) return;
  const t = ctx.currentTime + at;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (to) osc.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(out);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

/** Short band-passed noise burst (wooden knock / splash texture). */
function noise(at: number, dur: number, { freq = 1800, q = 1.2, gain = 0.15 } = {}) {
  if (!ctx || !out) return;
  if (!noiseBuf) {
    noiseBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.5), ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const t = ctx.currentTime + at;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.value = freq;
  f.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(out);
  src.start(t);
  src.stop(t + dur + 0.02);
}

const SOUNDS: Record<SoundName, () => void> = {
  click: () => tone(1100, 0, 0.05, { gain: 0.08 }),
  move: () => {
    tone(520, 0, 0.11, { type: 'triangle', to: 360, gain: 0.22 });
    noise(0, 0.04, { freq: 2400, gain: 0.05 });
  },
  capture: () => {
    tone(440, 0, 0.12, { type: 'triangle', to: 300, gain: 0.22 });
    noise(0, 0.12, { freq: 900, q: 0.8, gain: 0.12 });
    tone(660, 0.07, 0.14, { type: 'sine', to: 880, gain: 0.12 });
  },
  snap: () => {
    noise(0, 0.035, { freq: 3200, q: 2, gain: 0.14 });
    tone(1250, 0, 0.06, { type: 'triangle', to: 900, gain: 0.1 });
  },
  turn: () => {
    tone(659.25, 0, 0.22, { gain: 0.12, attack: 0.015 });
    tone(880, 0.11, 0.32, { gain: 0.12, attack: 0.015 });
  },
  win: () => {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, i * 0.09, 0.3 + i * 0.06, { type: 'triangle', gain: 0.16, attack: 0.01 }));
    tone(1567.98, 0.36, 0.5, { gain: 0.05, attack: 0.02 });
  },
  lose: () => {
    [392, 329.63, 261.63].forEach((f, i) => tone(f, i * 0.16, 0.34, { gain: 0.14, attack: 0.02 }));
  },
  draw: () => {
    tone(587.33, 0, 0.26, { type: 'triangle', gain: 0.13, attack: 0.01 });
    tone(587.33, 0.16, 0.34, { type: 'triangle', gain: 0.11, attack: 0.01 });
  },
  chat: () => tone(700, 0, 0.1, { gain: 0.1, to: 1050, attack: 0.01 }),
};

export function play(name: 'click' | 'move' | 'capture' | 'snap' | 'turn' | 'win' | 'lose' | 'draw' | 'chat'): void {
  if (muted || !ctx || ctx.state !== 'running') {
    // A suspended context (e.g. after the tab was backgrounded on mobile) may resume for the next one.
    if (!muted && ctx && ctx.state !== 'closed') void ctx.resume().catch(() => {});
    return;
  }
  try {
    SOUNDS[name]?.();
  } catch {
    /* never let a sound break the game */
  }
}

// ---------- shared bus for richer, game-specific sound (e.g. Nightfall's cutscenes and ambience) ----------

let verb: ConvolverNode | null = null;
const readyListeners = new Set<() => void>();
let watching = false;

/**
 * The live audio graph, or null while muted or before the first user gesture. `verb` is a shared reverb send.
 * Callers build their own nodes on `ctx` and connect them to `out` (dry) and/or `verb` (wet).
 */
export function audioBus(): { ctx: AudioContext; out: AudioNode; verb: AudioNode } | null {
  if (muted || !ctx || !out) return null;
  if (ctx.state !== 'running') {
    if (ctx.state !== 'closed') void ctx.resume().catch(() => {});
    return null;
  }
  if (!verb) {
    const len = Math.floor(ctx.sampleRate * 2.6);
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
    }
    verb = ctx.createConvolver();
    verb.buffer = ir;
    const wet = ctx.createGain();
    wet.gain.value = 0.4;
    verb.connect(wet).connect(out);
  }
  return { ctx, out, verb };
}

/** Subscribe to the audio becoming usable (first gesture, resume after backgrounding) and to mute changes. */
export function onAudioChange(cb: () => void): () => void {
  readyListeners.add(cb);
  muteListeners.add(cb);
  if (!watching && typeof window !== 'undefined') {
    watching = true;
    const poke = () => {
      if (ctx && !ctx.onstatechange) ctx.onstatechange = () => readyListeners.forEach((l) => l());
      readyListeners.forEach((l) => l());
    };
    for (const ev of ['pointerdown', 'keydown', 'touchend'] as const) window.addEventListener(ev, () => setTimeout(poke, 0), { passive: true });
  }
  return () => {
    readyListeners.delete(cb);
    muteListeners.delete(cb);
  };
}
