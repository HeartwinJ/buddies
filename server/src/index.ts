import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import path from 'node:path';
import express from 'express';
import { Server } from 'socket.io';
import type { ClientToServer, ServerToClient } from '../../shared/protocol.ts';
import { RoomManager } from './rooms.ts';
import { registerSockets } from './socket.ts';

const PORT = Number(process.env.PORT ?? 3000);
const CLIENT_DIST = path.resolve(process.cwd(), 'client/dist');

const app = express();
app.disable('x-powered-by');
const server = createServer(app);
const io = new Server<ClientToServer, ServerToClient>(server, {
  maxHttpBufferSize: 1e6,
  pingInterval: 20_000,
  pingTimeout: 20_000,
});

const rooms = new RoomManager(io);
registerSockets(io, rooms);

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, rooms: rooms.rooms.size, sockets: io.engine.clientsCount });
});

app.get('/api/rooms/:code', (req, res) => {
  const room = rooms.get(req.params.code);
  res.status(room ? 200 : 404).json({ exists: !!room });
});

if (existsSync(CLIENT_DIST)) {
  app.use(express.static(CLIENT_DIST, { index: false, maxAge: '1h' }));
  app.get(/^\/(?!api\/|socket\.io\/).*/, (_req, res) => res.sendFile(path.join(CLIENT_DIST, 'index.html')));
} else {
  console.log('[server] client/dist not found — run the Vite dev server for the UI');
}

server.listen(PORT, () => console.log(`[server] listening on :${PORT}`));

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    console.log(`[server] ${sig}, shutting down`);
    io.close();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  });
}
