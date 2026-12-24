/**
 * Lets a headless Chromium do the SFU's side of WebRTC for the fake SFU: one RTCPeerConnection per session, passing
 * received audio and video on. So the app's own browsers make real connections and carry real media, without Cloudflare.
 */
import { chromium } from 'playwright';
import type { Media } from './fake.ts';

/** Everything runs on this machine, perhaps without any network. */
export const LOCAL_RTC_ARGS = ['--disable-features=WebRtcHideLocalIpsWithMdns', '--allow-loopback-in-peer-connection'];

export async function chromiumMedia(): Promise<{ media: Media; close: () => Promise<void> }> {
  const browser = await chromium.launch({ args: [...LOCAL_RTC_ARGS, '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage();
  // A helper that tsx expects around functions.
  await page.evaluate('globalThis.__name = (f) => f');
  await page.evaluate(() => {
    const w = window as any;
    const pcs = new Map<string, RTCPeerConnection>();
    const pcOf = (id: string) => {
      let pc = pcs.get(id);
      if (!pc) {
        pcs.set(id, (pc = new RTCPeerConnection()));
        pc.onconnectionstatechange = () => pc!.connectionState === 'failed' && pc!.close();
        // Browsers only allow so many, and the server's checks make sessions that nobody ever connects to.
        setTimeout(() => pc!.remoteDescription || pc!.close(), 60_000);
      }
      return pc;
    };
    const at = (pc: RTCPeerConnection, mid: string) => pc.getTransceivers().find((t) => t.mid === mid)!;
    Object.assign(w, { pcOf, at });
    const gathered = async (pc: RTCPeerConnection) => {
      if (pc.iceGatheringState !== 'complete') await new Promise<void>((r) => (pc.onicegatheringstatechange = () => pc.iceGatheringState === 'complete' && r()));
      return pc.localDescription!.sdp;
    };
    w.accept = async (id: string, sdp: string) => {
      const pc = pcOf(id);
      pc.ontrack = (e) => {
        // Chromium only runs a remote track that is being played.
        const a = document.createElement(e.track.kind as 'audio' | 'video');
        a.srcObject = new MediaStream([e.track]);
        a.muted = true;
        void a.play();
      };
      await pc.setRemoteDescription({ type: 'offer', sdp });
      await pc.setLocalDescription();
      return gathered(pc);
    };
    const scale = (rid?: string) => (rid === 'l' ? 2 : 1);
    w.send = async (id: string, from: { session: string; mid: string; rid?: string }[]) => {
      const pc = pcOf(id);
      const added = from.map((f) => {
        const { track } = at(pcOf(f.session), f.mid).receiver;
        return pc.addTransceiver(track, { direction: 'sendonly', ...(track.kind === 'video' && { sendEncodings: [{ scaleResolutionDownBy: scale(f.rid) }] }) });
      });
      await pc.setLocalDescription();
      return { offer: await gathered(pc), mids: added.map((t) => t.mid!) };
    };
    w.setLayer = async (id: string, mid: string, rid: string) => {
      const { sender } = at(pcOf(id), mid);
      const p = sender.getParameters();
      p.encodings[0].scaleResolutionDownBy = scale(rid);
      await sender.setParameters(p);
    };
    w.empty = async (id: string, lines: boolean) => {
      const pc = pcOf(id);
      if (lines) pc.addTransceiver('audio', { direction: 'inactive' });
      await pc.setLocalDescription();
      // Without any media section, there's nothing to gather addresses for.
      return lines ? gathered(pc) : pc.localDescription!.sdp;
    };
    w.finish = (id: string, sdp: string) => pcOf(id).setRemoteDescription({ type: 'answer', sdp });
    w.stop = async (id: string, mid: string) => {
      const t = at(pcOf(id), mid);
      // The browser has gone, and its connection with it.
      if (!t) return;
      if (t.sender.track) await t.sender.replaceTrack(null);
      else t.receiver.track.stop();
      // A source that's cut off is cut off for everyone it was passed on to: their copies are this very track.
      t.receiver.track.enabled = false;
    };
  });
  await page.evaluate(() => {
    const w = window as any;
    // Without any media section, there's nothing to connect.
    w.state = (id: string) => {
      const pc = w.pcOf(id);
      return pc.connectionState === 'new' && !pc.getTransceivers().length ? 'connected' : pc.connectionState;
    };
    w.packets = async (id: string, mid: string) => {
      const track = w.at(w.pcOf(id), mid)?.receiver.track;
      for (const s of (await w.pcOf(id).getStats(track)).values()) if (s.type === 'inbound-rtp') return s.packetsReceived;
      return 0;
    };
  });
  const call = <T>(fn: string, ...args: unknown[]) => page.evaluate(([f, a]) => (window as any)[f as string](...(a as unknown[])), [fn, args] as const) as Promise<T>;
  return {
    media: {
      accept: (s, offer) => call('accept', s, offer),
      send: (s, from) => call('send', s, from),
      empty: (s, lines) => call('empty', s, lines),
      finish: (s, answer) => call('finish', s, answer),
      setLayer: (s, mid, rid) => call('setLayer', s, mid, rid),
      stop: (s, mid) => call('stop', s, mid),
      state: async (s) => {
        const state = await call<RTCPeerConnectionState>('state', s);
        return state === 'connected' ? 'connected' : state === 'new' || state === 'connecting' ? 'connecting' : 'closed';
      },
      packets: (s, mid) => call('packets', s, mid),
    },
    close: () => browser.close(),
  };
}
