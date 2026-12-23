import express, { type Request, type Response } from 'express';
import os from 'node:os';
import { USAGE_RANGES, type ServerInfo, type UsageRange } from '../../../shared/admin.ts';
import type { ActivityKind } from '../../../shared/accounts.ts';
import type { Accounts } from '../accounts/accounts.ts';
import { RateLimiter } from '../accounts/limits.ts';
import { listUsers, userById } from '../accounts/users.ts';
import type { Calls } from '../calls/calls.ts';
import { persistable } from '../persist.ts';
import type { Room, RoomManager } from '../rooms.ts';
import { usageDetail, usageOverview } from '../usage/reports.ts';
import type { UsageTracker } from '../usage/tracker.ts';
import { isLive, listRooms } from './rooms.ts';
import { memoryLimit, readVersion, type Cloudflare, type Disk } from './server.ts';

export interface AdminDeps {
  accounts: Accounts;
  rooms: RoomManager;
  calls: Pick<Calls, 'view'> | null;
  usage: UsageTracker;
  disk: Disk;
  cloudflare: Cloudflare;
  connections: () => number;
}

const refuse = (res: Response, status: number, error: string) => void res.status(status).json({ error });

/**
 * More of the admin page's API, under /api/admin. accounts/routes.ts puts it behind its checks: only the owner gets
 * here, and only from our own pages.
 *
 *   GET    /rooms                       DELETE /rooms/:code → close it        DELETE /rooms/:code/call → end the call
 *   POST   /rooms/:code/remove {playerId, block?}
 *   GET    /usage?range=&zone=          GET /usage/:id?range=&zone=
 *   GET    /server                      POST /server/test
 */
export function adminSections({ accounts, rooms, calls, usage, disk, cloudflare, connections }: AdminDeps): express.Router {
  const { db, now } = accounts;
  const api = express.Router();
  const version = readVersion();
  const tests = new RateLimiter(10);

  // ---------- rooms ----------

  api.get('/rooms', (_req, res) => {
    const usernames = new Map(listUsers(db).flatMap((u) => (u.disabled ? [] : [[u.id, u.username] as const])));
    res.json(listRooms(rooms, calls, usernames));
  });

  /** The room in the address, or null after answering. */
  const roomOf = (req: Request<{ code: string }>, res: Response): Room | null => {
    const room = rooms.get(req.params.code);
    if (!room) refuse(res, 404, 'not_found');
    return room ?? null;
  };
  /** Logged with the room's code, and the account it was about. Not with a guest's nickname. */
  const done = (req: Request, res: Response, kind: ActivityKind, room: Room, targetId?: string) => {
    accounts.log({ kind, actorId: res.locals.me.id, targetId, ip: req.ip ?? 'unknown', detail: room.code });
    res.json({ ok: true });
  };

  api.post('/rooms/:code/remove', (req, res) => {
    const { playerId, block } = req.body ?? {};
    if (typeof playerId !== 'string' || (block !== undefined && typeof block !== 'boolean')) return refuse(res, 400, 'bad_request');
    const room = roomOf(req, res);
    if (!room) return;
    const account = room.accountIdOf(playerId);
    if (!room.removeByAdmin(playerId, block === true)) return refuse(res, 404, 'not_found');
    done(req, res, block ? 'room.blocked' : 'room.removed', room, account);
  });
  api.delete('/rooms/:code', (req, res) => {
    const room = roomOf(req, res);
    if (!room) return;
    room.closeByAdmin();
    done(req, res, 'room.closed', room);
  });
  api.delete('/rooms/:code/call', (req, res) => {
    const room = roomOf(req, res);
    if (!room) return;
    if (!room.endCallByAdmin()) return refuse(res, 404, 'not_found');
    done(req, res, 'room.callEnded', room);
  });

  // ---------- usage ----------

  /** The range and time zone asked for, or null after answering. */
  const period = (req: Request<{ id?: string }>, res: Response) => {
    const { range = '7d', zone = 'UTC' } = req.query;
    if (USAGE_RANGES.includes(range as UsageRange) && typeof zone === 'string') {
      // So that it's up to the minute.
      usage.save();
      return { range: range as UsageRange, zone };
    }
    refuse(res, 400, 'bad_request');
    return null;
  };
  api.get('/usage', async (req, res) => {
    const p = period(req, res);
    if (p) res.json(await usageOverview(db, p.range, p.zone, usage.days, now()));
  });
  api.get('/usage/:id', async (req, res) => {
    const p = period(req, res);
    if (!p) return;
    const user = userById(db, req.params.id);
    if (!user) return refuse(res, 404, 'not_found');
    res.json(await usageDetail(db, user, p.range, p.zone, usage.days, now()));
  });

  // ---------- server ----------

  api.get('/server', async (_req, res) => {
    const all = [...rooms.rooms.values()];
    const inCalls = all.map((r) => calls?.view(r).members.length ?? 0).filter((n) => n > 0);
    const uptimeMs = Math.round(process.uptime() * 1000);
    res.json({
      version,
      node: process.version,
      startedAt: now() - uptimeMs,
      uptimeMs,
      memory: { used: process.memoryUsage.rss(), limit: memoryLimit(), total: os.totalmem() },
      connections: connections(),
      rooms: { open: all.length, live: all.filter(isLive).length, saved: all.filter(persistable).length },
      calls: { count: inCalls.length, people: inCalls.reduce((sum, n) => sum + n, 0) },
      disk: await disk.sizes(),
      cloudflare: cloudflare.configured,
    } satisfies ServerInfo);
  });

  api.post('/server/test', async (_req, res) => {
    if (!cloudflare.configured.calls) return refuse(res, 409, 'calls_off');
    const wait = tests.hit('', now());
    if (wait) return void res.set('Retry-After', String(wait)).status(429).json({ error: 'rate_limited', retryAfter: wait });
    res.json(await cloudflare.test());
  });

  return api;
}
