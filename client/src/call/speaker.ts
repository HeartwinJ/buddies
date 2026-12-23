/** Plays the others' microphones, one audio element each. */
export class Speaker {
  private playing = new Map<string, HTMLAudioElement>();
  private waiting = false;

  /** `onBlocked`: the browser wants a click first (its autoplay rules). The next one starts the sound. */
  constructor(private readonly onBlocked: () => void) {}

  set(id: string, track: MediaStreamTrack | null) {
    const old = this.playing.get(id);
    if (old) {
      old.pause();
      old.srcObject = null;
      this.playing.delete(id);
    }
    if (!track) return;
    const el = new Audio();
    el.srcObject = new MediaStream([track]);
    this.playing.set(id, el);
    this.play(el);
  }

  /** Someone shown as muted isn't heard, even if their browser still sends something. */
  silence(isMuted: (id: string) => boolean) {
    for (const [id, el] of this.playing) el.muted = isMuted(id);
  }

  private play(el: HTMLAudioElement) {
    el.play().catch((err: Error) => {
      if (err.name !== 'NotAllowedError' || this.waiting) return;
      this.waiting = true;
      this.onBlocked();
      for (const ev of GESTURES) window.addEventListener(ev, this.onGesture, true);
    });
  }

  private onGesture = () => {
    this.stopWaiting();
    for (const el of this.playing.values()) this.play(el);
  };
  private stopWaiting() {
    this.waiting = false;
    for (const ev of GESTURES) window.removeEventListener(ev, this.onGesture, true);
  }

  /** Phones pause sound when the page goes to the background or a call comes in. */
  resume() {
    for (const el of this.playing.values()) if (el.paused) this.play(el);
  }

  stop() {
    this.stopWaiting();
    for (const id of [...this.playing.keys()]) this.set(id, null);
  }
}

const GESTURES = ['pointerup', 'keydown'] as const;
