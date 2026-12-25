import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import path from 'node:path';
import express from 'express';
import { Server } from 'socket.io';
import type { ClientToServer, ServerToClient } from '../../shared/protocol.ts';
import { RoomManager } from './rooms.ts';
import { registerSockets } from './socket.ts';
import { setupPersistence } from './persist.ts';
import { DATA_DIR } from './paths.ts';
import { daysSetting, trustProxy } from './accounts/config.ts';
import { limitKey } from './accounts/limits.ts';
import { adminSections } from './admin/routes.ts';
import { Cloudflare, Disk } from './admin/server.ts';
import { accountRoutes } from './accounts/routes.ts';
import { startAccounts } from './accounts/start.ts';
import { startCalls } from './calls/start.ts';
import { UsageTracker } from './usage/tracker.ts';
import { securityHeaders } from './headers.ts';
import { MAX_UPLOAD_BYTES, ensureImageDir, imagePath, saveUpload, startImageCleanup, stockThumb } from './images.ts';
import { PHOTOS, pickPhotos } from './photos.ts';

const PORT = Number(process.env.PORT ?? 3000);
const CLIENT_DIST = path.resolve(process.cwd(), 'client/dist');

/** A setting that can't work stops the server with a plain message. */
function orStop<T>(setUp: () => T): T {
  try {
    return setUp();
  } catch (err) {
    console.error(`[server] ${(err as Error).message}`);
    return process.exit(1);
  }
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', orStop(() => trustProxy(process.env.TRUST_PROXY)));
app.use(securityHeaders);
const server = createServer(app);
const io = new Server<ClientToServer, ServerToClient>(server, {
  maxHttpBufferSize: 1e6,
  pingInterval: 20_000,
  pingTimeout: 20_000,
});

const rooms = new RoomManager(io);
const accounts = orStop(() => startAccounts(process.env, DATA_DIR, io));
if (accounts) {
  setInterval(() => accounts.prune(), 60 * 60_000).unref();
  setInterval(() => accounts.expire(), 5000).unref();
}
const calls = startCalls(process.env, io, accounts);
registerSockets(io, rooms, accounts, calls);
const usage = accounts && orStop(() => new UsageTracker(accounts.db, rooms, calls, daysSetting(process.env, 'USAGE_DAYS')).start());
const persistence = setupPersistence(rooms);
try {
  ensureImageDir();
} catch (err) {
  console.error('[server] cannot create image directory', err);
}
// Images used by live rooms (selected option, or the running puzzle's picture) are never cleaned up.
startImageCleanup(function* () {
  for (const room of rooms.rooms.values()) {
    if (typeof room.options.image === 'string') yield room.options.image;
    const file = (room.game?.state as { image?: { file?: unknown } } | null)?.image?.file;
    if (typeof file === 'string') yield file;
  }
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, rooms: rooms.rooms.size, sockets: io.engine.clientsCount });
});

app.get('/api/rooms/:code', (req, res) => {
  const room = rooms.get(req.params.code);
  res.status(room ? 200 : 404).json({ exists: !!room });
});

const sections = accounts && usage && adminSections({ accounts, rooms, calls, usage, disk: new Disk(DATA_DIR), cloudflare: new Cloudflare(process.env, !!calls), connections: () => io.engine.clientsCount });
app.use('/api', accountRoutes(accounts, sections ?? undefined));

// ---------- images (jigsaw puzzles) ----------

const uploadsByIp = new Map<string, number[]>();
setInterval(() => {
  for (const [ip, times] of uploadsByIp) if (times.every((t) => Date.now() - t > 10 * 60_000)) uploadsByIp.delete(ip);
}, 10 * 60_000).unref();
app.post('/api/images', express.raw({ type: () => true, limit: MAX_UPLOAD_BYTES }), async (req, res) => {
  const ip = limitKey(req.ip ?? '');
  const recent = (uploadsByIp.get(ip) ?? []).filter((t) => Date.now() - t < 10 * 60_000);
  if (recent.length >= 30) return void res.status(429).json({ error: 'Too many uploads, try again later' });
  uploadsByIp.set(ip, [...recent, Date.now()]);
  try {
    const r = await saveUpload(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));
    res.status('error' in r ? 400 : 200).json(r);
  } catch (err) {
    console.error('[images] upload failed', err);
    res.status(500).json({ error: 'Could not save the image' });
  }
});

app.get('/api/images/:file', (req, res) => {
  const p = imagePath(req.params.file);
  if (!p || !existsSync(p)) return void res.status(404).json({ error: 'Not found' });
  res.sendFile(p, { maxAge: '30d', immutable: true, dotfiles: 'allow' });
});

/** Six stock photos that suit the piece count: none the room has puzzled already, nor the ones in `not`. */
app.get('/api/jigsaw/photos', (req, res) => {
  const seen = rooms.get(String(req.query.room ?? ''))?.seen ?? [];
  const not = [...seen, ...String(req.query.not ?? '').split(',').slice(0, 50)].filter(Boolean).map(Number);
  res.set('Cache-Control', 'no-store').json({ photos: pickPhotos(Number(req.query.pieces) || 100, 6, not).map((p) => p.id) });
});

app.get('/api/jigsaw/thumbs/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!PHOTOS.has(id)) return void res.status(404).json({ error: 'Not found' });
  try {
    res.sendFile(imagePath(await stockThumb(id))!, { maxAge: '30d', immutable: true, dotfiles: 'allow' });
  } catch (err) {
    console.warn('[images] thumbnail failed:', (err as Error).message);
    res.status(502).json({ error: 'Could not get the photo' });
  }
});

app.use('/api', ((err, _req, res, next) => {
  if (res.headersSent) return next(err);
  const status = typeof err?.status === 'number' ? err.status : 500;
  res.status(status).json({ error: status === 413 ? 'Image too large (max 10 MB)' : 'Bad request' });
}) as express.ErrorRequestHandler);

if (existsSync(CLIENT_DIST)) {
  app.use(express.static(CLIENT_DIST, { index: false, maxAge: '1h' }));
  app.get(/^\/(?!api\/|socket\.io\/).*/, (_req, res) => res.sendFile(path.join(CLIENT_DIST, 'index.html'), { dotfiles: 'allow' }));
} else {
  console.log('[server] client/dist not found — run the Vite dev server for the UI');
}

server.listen(PORT, () => console.log(`[server] listening on :${PORT}, accounts ${accounts ? 'on' : 'off'}, calls ${calls ? 'on' : 'off'}`));

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    console.log(`[server] ${sig}, shutting down`);
    usage?.stop();
    persistence.saveAll();
    // Only takes as long as Cloudflare needs to stop the calls, which is a moment. Docker kills us after 10 s.
    // It can take longer for someone who is just connecting, or while Cloudflare has trouble. Then it's up to the
    // browsers, which end the call after 20 s without us (client/src/call/store.ts).
    await Promise.race([calls?.close(), new Promise((r) => setTimeout(r, calls ? 6000 : 0))]);
    io.close();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  });
}
