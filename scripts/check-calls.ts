// Checks the Cloudflare keys for voice calls, for real: npm run check:calls (it reads them from .env or the environment).
//
// It makes a short call with itself on your Cloudflare app: a headless browser on this machine publishes a test tone
// through the same code the server uses, a second connection receives it, and then the server side cuts it off, as when
// a host mutes someone. That's a few seconds of audio on your account's usage. No microphone is used, everything is
// closed at the end, and the keys are never printed.
import { chromium } from 'playwright';
import { callsConfig } from '../server/src/calls/config.ts';
import { IceServers } from '../server/src/calls/ice.ts';
import { Link } from '../server/src/calls/link.ts';
import { Sfu, SfuError } from '../server/src/calls/sfu.ts';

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

const config = callsConfig(process.env, true);
if (!config) {
  console.log('Set CF_SFU_APP_ID and CF_SFU_APP_SECRET first, in .env or in the environment.');
  process.exit(1);
}
console.log('Making a short test call with itself on your Cloudflare app (a few seconds of audio)…\n');

const sfu = new Sfu(config);
const [out, back] = [new Link(sfu), new Link(sfu)];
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
    w.publish = async (sdp: string) => {
      await w.out.setRemoteDescription({ type: 'answer', sdp });
      await connected(w.out);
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
  console.log('\nVoice calls will work with these keys.');
} catch (err) {
  failed = true;
  if (!(err instanceof Stop)) console.log(`Unexpected problem: ${(err as Error).message.split('\n')[0]}`);
} finally {
  await browser.close();
  // Closing is retried for a while; don't keep the person waiting for that.
  await Promise.race([Promise.all([out.end(), back.end()]), new Promise((r) => setTimeout(r, 10_000))]);
}
process.exit(failed ? 1 : 0);
