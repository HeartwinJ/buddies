// Checks the Cloudflare keys for calls, for real: npm run check:calls (it reads them from .env or the environment).
//
// It makes a short call with itself on your Cloudflare app: a headless browser on this machine publishes a test tone and a
// moving test picture through the same code the server uses, a second connection receives them in each quality, and then
// the server side cuts them off, as when a host mutes someone. That's a few seconds of audio and about a minute of video
// (a few MB) on your account's usage. No microphone or camera is used, everything is closed at the end, and the keys are
// never printed.
import { chromium } from 'playwright';
import { callsConfig } from '../server/src/calls/config.ts';
import { IceServers } from '../server/src/calls/ice.ts';
import { Link } from '../server/src/calls/link.ts';
import { Sfu, SfuError } from '../server/src/calls/sfu.ts';
import { encodings } from '../client/src/call/videoTransport.ts';

const HINTS: Record<string, string> = {
  not_found: 'Cloudflare doesn’t know this CF_SFU_APP_ID.',
  unauthorized: 'CF_SFU_APP_SECRET doesn’t belong to this CF_SFU_APP_ID.',
  unreachable: 'This machine couldn’t reach rtc.live.cloudflare.com.',
  timeout: 'Cloudflare took too long to answer.',
};

async function step<T>(what: string, run: () => Promise<T>): Promise<T> {
  process.stdout.write(`${what} … `);
  try {
    const result = await run();
    console.log('ok');
    return result;
  } catch (err) {
    console.log('FAILED');
    // Only codes and our own words, never a request or a reply.
    const code = err instanceof SfuError ? `${err.code}${err.status ? `, HTTP ${err.status}` : ''}` : (err as Error).message.split('\n')[0];
    console.log(`  ${code}. ${HINTS[(err as SfuError).code] ?? ''}`);
    throw new Stop();
  }
}
class Stop extends Error {}
/** What arrived of the picture in a while, and (all in kbit/s) what of it was packet headers, or sent before; and what each quality sent. */
type Seen = { frames: number; width: number; kbps: number; headers: number; repeated: number; sent: Record<string, number> };

const config = callsConfig(process.env, true);
if (!config) {
  console.log('Set CF_SFU_APP_ID and CF_SFU_APP_SECRET first, in .env or in the environment.');
  process.exit(1);
}
console.log('Making a short test call with itself on your Cloudflare app (a few MB, about a minute)…\n');

/** Cloudflare's last reply to closing tracks: only its codes. */
let closed = '';
const sfu = new Sfu(config, async (url, init) => {
  const res = await fetch(url, init);
  if (String(url).endsWith('/tracks/close')) {
    const code = (x: any) => (typeof x?.errorCode === 'string' && /^\w+$/.test(x.errorCode) ? x.errorCode : 'ok');
    const r: any = await res.clone().json().catch(() => null);
    closed = `HTTP ${res.status} ${code(r)}, tracks: ${(Array.isArray(r?.tracks) ? r.tracks.map(code) : []).join(' ') || 'none'}`;
  }
  return res;
});
const [out, back, camera, viewer] = [new Link(sfu), new Link(sfu), new Link(sfu), new Link(sfu)];
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
let failed = false;
try {
  await step('The app id and secret are accepted', () => sfu.newSession());
  const ice = config.turn
    ? await step('The TURN key gives out credentials', async () => {
        const { iceServers } = await new IceServers(config.turn).get();
        if (!iceServers.some((s) => s.credential)) throw new Error('Cloudflare refused CF_TURN_KEY_ID and CF_TURN_API_TOKEN');
        return iceServers;
      })
    : (await new IceServers(null).get()).iceServers;

  const page = await browser.newPage();
  // A helper that tsx expects around functions.
  await page.evaluate('globalThis.__name = (f) => f');
  await page.evaluate((e) => ((window as any).encodings = e), encodings({ getSettings: () => ({ width: 640, height: 360 }) } as MediaStreamTrack));
  await page.evaluate((iceServers) => {
    const w = window as any;
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const connect = (policy: RTCIceTransportPolicy = 'all') => new RTCPeerConnection({ iceServers: iceServers as RTCIceServer[], bundlePolicy: 'max-bundle', iceTransportPolicy: policy });
    const described = async (pc: RTCPeerConnection) => {
      await pc.setLocalDescription();
      for (let i = 0; i < 40 && pc.iceGatheringState !== 'complete'; i++) await wait(50);
      return pc.localDescription!.sdp;
    };
    const connected = async (pc: RTCPeerConnection) => {
      for (let i = 0; i < 150 && pc.connectionState !== 'connected'; i++) await wait(100);
      if (pc.connectionState !== 'connected') throw new Error(`the connection is "${pc.connectionState}" after 15 s; a firewall may be in the way`);
    };
    w.offer = async () => {
      const ctx = new AudioContext();
      const tone = ctx.createOscillator();
      const to = ctx.createMediaStreamDestination();
      tone.connect(to);
      tone.start();
      w.out = connect();
      const tx = w.out.addTransceiver(to.stream.getAudioTracks()[0], { direction: 'sendonly' });
      return { sdp: await described(w.out), mid: tx.mid };
    };
    /** Something that moves all the time, and is easy to draw and to encode on a busy machine. */
    w.film = async () => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 360 });
      const g = canvas.getContext('2d')!;
      setInterval(() => {
        for (let i = 0; i < 6; i++) {
          g.fillStyle = `hsl(${Math.random() * 360} 60% 50%)`;
          g.fillRect(Math.random() * 640, Math.random() * 360, 80, 60);
        }
      }, 40);
      const [track] = canvas.captureStream(24).getVideoTracks();
      // Or the browser makes the picture smaller by itself when it's busy.
      track.contentHint = 'detail';
      w.camera = connect();
      const tx = w.camera.addTransceiver(track, { direction: 'sendonly', sendEncodings: w.encodings });
      tx.setCodecPreferences(RTCRtpReceiver.getCapabilities('video')!.codecs.filter((c) => /vp8|rtx/i.test(c.mimeType)));
      return { sdp: await described(w.camera), mid: tx.mid };
    };
    w.publish = async (sdp: string, which = 'out') => {
      await w[which].setRemoteDescription({ type: 'answer', sdp });
      await connected(w[which]);
    };
    w.show = async (sdp: string) => {
      w.viewer ??= connect();
      w.viewer.ontrack = (e: RTCTrackEvent) => {
        const v = Object.assign(document.createElement('video'), { muted: true, srcObject: new MediaStream([e.track]) });
        void v.play();
      };
      await w.viewer.setRemoteDescription({ type: 'offer', sdp });
      return described(w.viewer);
    };
    /** What arrives of the picture in the next `ms`. */
    w.seen = async (ms: number) => {
      const now = async () => {
        const n = { frames: 0, bytes: 0, headers: 0, repeated: 0, width: 0, sent: {} as Record<string, number> };
        for (const s of (await w.viewer.getStats()).values())
          if (s.type === 'inbound-rtp' && s.kind === 'video') {
            n.frames += s.framesDecoded ?? 0;
            n.bytes += s.bytesReceived + s.headerBytesReceived;
            n.headers += s.headerBytesReceived;
            n.repeated += s.retransmittedBytesReceived ?? 0;
            // Of the one that arrived last, as sections that were stopped keep their numbers.
            if (s.lastPacketReceivedTimestamp >= (w.latest ?? 0)) [w.latest, n.width] = [s.lastPacketReceivedTimestamp, s.frameWidth];
          }
        for (const s of (await w.camera.getStats()).values()) if (s.type === 'outbound-rtp') n.sent[s.rid ?? 'only'] = s.bytesSent + s.headerBytesSent;
        return n;
      };
      const [before, from] = [await now(), performance.now()];
      await wait(ms);
      const [after, to] = [await now(), performance.now()];
      const kbps = (a: number, b: number) => Math.round((Math.max(0, a - b) * 8) / (to - from));
      return {
        frames: after.frames - before.frames,
        width: after.width,
        kbps: kbps(after.bytes, before.bytes),
        headers: kbps(after.headers, before.headers),
        repeated: kbps(after.repeated, before.repeated),
        sent: Object.fromEntries(Object.entries(after.sent).map(([rid, n]) => [rid, kbps(n, before.sent[rid] ?? 0)])),
      };
    };
    w.receive = async (sdp: string) => {
      w.back = connect();
      w.back.ontrack = (e: RTCTrackEvent) => {
        const a = new Audio();
        a.srcObject = new MediaStream([e.track]);
        void a.play();
      };
      await w.back.setRemoteDescription({ type: 'offer', sdp });
      return described(w.back);
    };
    /** Loudness received in the next second. */
    w.heard = async () => {
      const energy = async () => [...(await w.back.getStats()).values()].reduce((n: number, s: any) => n + (s.type === 'inbound-rtp' ? s.totalAudioEnergy : 0), 0);
      const before = await energy();
      await wait(1000);
      return (await energy()) - before;
    };
    w.relays = async () => {
      const pc = connect('relay');
      pc.createDataChannel('x');
      return (await described(pc)).includes('typ relay');
    };
  }, ice);
  const run = <T>(fn: string, ...args: unknown[]) => page.evaluate(([f, a]) => (window as any)[f](...a), [fn, args] as const) as Promise<T>;
  const until = async (loud: boolean, problem: string) => {
    for (let i = 0; i < 10; i++) if ((await run<number>('heard')) > 0.001 === loud) return;
    throw new Error(problem);
  };

  if (config.turn) {
    await step('TURN relays connections', async () => {
      if (!(await run<boolean>('relays'))) throw new Error('no relay address came back; this network may block TURN as well');
    });
  }
  const track = await step('A microphone can be published', async () => {
    const { sdp, mid } = await run<{ sdp: string; mid: string }>('offer');
    const { answer, track } = await out.publish(sdp, mid, 'buddies-check');
    await run('publish', answer);
    return track;
  });
  await step('Someone else hears it', async () => {
    const { offer } = await back.pull([track]);
    if (!offer) throw new Error('Cloudflare didn’t find the published track');
    await back.answer(await run('receive', offer));
    await until(true, 'connected, but no sound arrived');
  });
  await step('The server can cut it off', async () => {
    await out.end();
    await until(false, 'the sound went on after the track was closed');
  });
  const picture = await step('A camera can be published', async () => {
    const { sdp, mid } = await run<{ sdp: string; mid: string }>('film');
    const { answer, track } = await camera.publish(sdp, mid, 'buddies-check-camera');
    await run('publish', answer, 'camera');
    return track;
  });
  const show = async () => {
    // Its first packets may still be on their way.
    for (let i = 0; i < 5; i++) {
      const { offer, mids } = await viewer.pull([{ ...picture, high: false }]);
      if (offer) await viewer.answer(await run('show', offer));
      if (mids[0] !== null) return mids[0];
      await new Promise((r) => setTimeout(r, 1000));
    }
    throw new Error('Cloudflare didn’t find the published camera');
  };
  /** Wait for a picture of this width, which has to stay, or for none at all. Returns what it uses once it has settled. */
  const picturesOf = async (width: number, problem: string): Promise<Seen> => {
    const widths = new Set<number>();
    const until = Date.now() + 15_000;
    while (Date.now() < until) {
      const s = await run<Seen>('seen', 2000);
      if (s.frames) widths.add(s.width);
      if (!width && !s.frames) return s;
      if (!width || !s.frames || s.width !== width) continue;
      let settled = s;
      for (let i = 0; i < 3; i++) {
        settled = await run<Seen>('seen', 4000);
        if (!settled.frames) throw new Error(`a picture of ${width} pixels arrived, but then it stopped`);
        if (settled.width !== width) throw new Error(`a picture of ${width} pixels arrived, but then it changed to ${settled.width}`);
      }
      return settled;
    }
    throw new Error(`${problem} (${widths.size ? `${[...widths].join(' and ')} pixels wide ones did` : 'nothing did'})`);
  };
  const [large, small] = [640, 320];
  let mid = '';
  const low = await step('Someone else sees it small', async () => {
    mid = await show();
    return picturesOf(small, 'no picture of 320 pixels arrived');
  });
  const high = await step('It switches to large', async () => {
    await viewer.setLayers([{ mid, high: true }]);
    return picturesOf(large, 'no picture of 640 pixels arrived');
  });
  await step('And back to small', async () => {
    await viewer.setLayers([{ mid, high: false }]);
    await picturesOf(small, 'the picture stayed large');
  });
  await step('It stops when it isn’t shown', async () => {
    await viewer.stop([mid]);
    await picturesOf(0, 'the picture went on');
  });
  await step('It comes back on the same connection', async () => {
    mid = await show();
    await picturesOf(small, 'no picture arrived');
  });
  await step('The server can cut the camera off', async () => {
    await camera.end();
    await picturesOf(0, 'the picture went on after the camera was closed');
  });
  await step('What’s left of it at the viewer can be closed too', async () => {
    // If not, the app gives up that connection and makes a new one.
    await viewer.stop([mid]).catch((err) => console.log(`no (${err.code})`));
    console.log(`  Cloudflare said: ${closed}`);
  });
  const used = (name: string, { kbps, headers, repeated, sent }: Seen) =>
    console.log(`${name}: received ${kbps} kbit/s, of which ${headers} headers and ${repeated} sent twice. The camera sent ${Object.entries(sent).map(([rid, n]) => `${n} (${rid})`).join(' and ')}.`);
  console.log('');
  used('Small', low);
  used('Large', high);
  console.log('Calls will work with these keys.');
} catch (err) {
  failed = true;
  if (!(err instanceof Stop)) console.log(`Unexpected problem: ${(err as Error).message.split('\n')[0]}`);
} finally {
  await browser.close();
  // Closing is retried for a while; don't keep the person waiting for that.
  await Promise.race([Promise.all([out, back, camera, viewer].map((l) => l.end())), new Promise((r) => setTimeout(r, 10_000))]);
}
process.exit(failed ? 1 : 0);
