/** The admin page's Rooms, Usage and Server sections: the API types shared by the server and the client. */
import type { PlayerId } from './games/types.ts';
import type { RoomStatus } from './protocol.ts';

// ---------- rooms ----------

/** How someone is in the room's call. They can speak unless they're muted or only listening. */
export type AdminCallState = 'on' | 'muted' | 'listening';

export interface AdminRoomPerson {
  id: PlayerId;
  name: string;
  color: string;
  online: boolean;
  role: 'host' | 'cohost' | null;
  /** The username they're signed in with, or null for a guest. */
  account: string | null;
  /** Has a seat in the running game. */
  playing: boolean;
  call: AdminCallState | null;
  /** Others in the call can see their camera. */
  camera: boolean;
}

/**
 * GET /api/admin/rooms. Only what's listed here, and never anything from inside a game (state, hands, roles, options,
 * results) or the chat: the owner may be playing in one of these rooms.
 */
export interface AdminRoom {
  code: string;
  openedAt: number;
  status: RoomStatus;
  /** The id of the game being played, or just played; null in the lobby. */
  game: string | null;
  locked: boolean;
  /** It's kept on disk, so it stays when everyone leaves and when the server restarts. */
  saved: boolean;
  people: AdminRoomPerson[];
}

// ---------- usage ----------

export const USAGE_RANGES = ['7d', '30d', 'all'] as const;
export type UsageRange = (typeof USAGE_RANGES)[number];

/** Times are in ms. */
export interface UsageTotals {
  roomMs: number;
  gameMs: number;
  callMs: number;
  started: number;
  finished: number;
}
export interface UsageDay {
  /** "2026-12-02", in the viewer's time zone. */
  day: string;
  roomMs: number;
  gameMs: number;
  callMs: number;
}
export interface UsageGame {
  /** A game's id. */
  id: string;
  started: number;
  finished: number;
  ms: number;
}
export interface UsagePerson extends UsageTotals {
  id: string;
  username: string;
}

interface UsageReport {
  /** The time zone the days and hours are in: the viewer's, or UTC if the server doesn't know it. */
  zone: string;
  /** Days that usage is kept (0 = no age limit). */
  keepDays: number;
  totals: UsageTotals;
  /** The same length of time just before; null for all time, or if usage isn't kept that long. */
  previous: UsageTotals | null;
  /** Every day of the range (for all time: since the first one with anything). */
  days: UsageDay[];
  /** Most played first. */
  games: UsageGame[];
}
/** GET /api/admin/usage?range=&zone= */
export interface UsageOverview extends UsageReport {
  /** Accounts, by time in rooms. */
  people: UsagePerson[];
  /** Everyone without an account, all together. */
  guests: UsageTotals;
  /** Time in rooms by weekday (Monday first) and hour. */
  hours: number[][];
}
/** GET /api/admin/usage/:id?range=&zone= */
export interface UsageDetail extends UsageReport {
  id: string;
  username: string;
}

// ---------- server ----------

/** GET /api/admin/server. Sizes are in bytes, and null when they can't be found out. */
export interface ServerInfo {
  version: string | null;
  node: string;
  startedAt: number;
  uptimeMs: number;
  memory: {
    used: number;
    /** What the process may use (a container's limit); null without one. */
    limit: number | null;
    /** The machine's. */
    total: number;
  };
  connections: number;
  rooms: { open: number; live: number; saved: number };
  calls: { count: number; people: number };
  disk: { data: number | null; database: number | null; free: number | null };
  cloudflare: { calls: boolean; turn: boolean };
}

/**
 * POST /api/admin/server/test. refused: Cloudflare didn't accept the app's id and secret · failed: it answered, but not
 * with what it should.
 */
export type CloudflareResult = 'ok' | 'refused' | 'timeout' | 'unreachable' | 'failed';
export interface CloudflareTest {
  result: CloudflareResult;
  ms: number;
}
