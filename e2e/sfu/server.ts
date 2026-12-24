// The fake SFU as a server of its own, for the browser tests: PORT=3253 node --import tsx e2e/sfu/server.ts
// IDLE_MS: how long a silent track lasts, instead of Cloudflare's 30 s.
// Besides Cloudflare's API it answers GET /state with what is being published and sent right now.
import { createServer } from 'node:http';
import { chromiumMedia } from './chromium.ts';
import { FakeSfu } from './fake.ts';

const { media, close } = await chromiumMedia();
const sfu = new FakeSfu(undefined, undefined, media);
// Nothing listens there: on one machine, browsers find each other without help, and nothing leaves it.
sfu.turnServers = [{ urls: ['stun:127.0.0.1:9'] }];
if (process.env.IDLE_MS) sfu.idleMs = Number(process.env.IDLE_MS);
setInterval(() => void sfu.sweep().catch((err) => console.error('[fake sfu]', err)), 500);

const server = createServer(async (req, res) => {
  const reply = (status: number, body: unknown) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
  if (req.url === '/state') return reply(200, { publishing: sfu.publishing().map((t) => t.ufrag), sending: sfu.sending().length, passed: sfu.publishing().flatMap((t) => (t.passed ? [t.ufrag] : [])), watching: sfu.watching(), overlaps: sfu.overlaps });
  // /fail-next/<ufrag>/<lines|bare>: the next request for that microphone fails.
  const [, what, ufrag, shape] = req.url!.split('/');
  if (what === 'fail-next') {
    for (const t of sfu.publishing()) if (t.ufrag === decodeURIComponent(ufrag)) sfu.failNext.set(t, shape as 'lines' | 'bare');
    return reply(200, {});
  }
  let body = '';
  for await (const chunk of req) body += chunk;
  try {
    const r = await sfu.handle(req.method!, req.url!.replace(/^\/v1/, ''), String(req.headers.authorization), body || undefined);
    if (r) reply(r.status, r.body);
  } catch (err) {
    console.error('[fake sfu]', err);
    reply(500, { errorCode: 'internal_error' });
  }
});
server.listen(Number(process.env.PORT), '127.0.0.1', () => console.log(`fake SFU on :${process.env.PORT}`));
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => void close().finally(() => process.exit(0)));
