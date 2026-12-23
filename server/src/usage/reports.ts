import type { DatabaseSync } from 'node:sqlite';
import type { UsageDay, UsageDetail, UsageGame, UsageOverview, UsagePerson, UsageRange, UsageTotals } from '../../../shared/admin.ts';
import { listUsers } from '../accounts/users.ts';
import { GUESTS, SLOT_MS, slotOf } from './store.ts';

/** What the admin page shows of the usage tables. */

const DAY = 24 * 60 * 60_000;
const HOUR = 60 * 60_000;
const TOP_GAMES = 10;
/** Nothing was counted before this. Rows that say so are from a server that started with a wrong clock. */
const EARLIEST = slotOf(Date.UTC(2026, 0, 1));
const DAYS: Record<UsageRange, number | null> = { '7d': 7, '30d': 30, all: null };

/** From one quarter of an hour up to, not including, another. */
interface Slots {
  from: number;
  to: number;
}

/** What to add to a time to get what clocks in `zone` show, as if that were UTC. An unknown zone counts as UTC. */
export function zoneClock(raw: string): { zone: string; offset: (at: number) => number } {
  let zone = raw;
  let format: Intl.DateTimeFormat;
  const make = (timeZone: string) =>
    new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
  try {
    format = make(zone);
  } catch {
    format = make((zone = 'UTC'));
  }
  const ask = (at: number) => {
    const p = Object.fromEntries(format.formatToParts(at).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(at / 60_000) * 60_000;
  };
  // Asking is slow. Most days have the same offset from start to end.
  const days = new Map<number, number | null>();
  return {
    zone,
    offset(at) {
      const day = Math.floor(at / DAY);
      let known = days.get(day);
      if (known === undefined) {
        const [start, end] = [ask(day * DAY), ask((day + 1) * DAY)];
        days.set(day, (known = start === end ? start : null));
      }
      return known ?? ask(at);
    },
  };
}

/** One account (or the guests), or everyone. */
const filter = (userId: string | null) => (userId === null ? { where: 'slot >= ? AND slot < ?', args: [] } : { where: 'slot >= ? AND slot < ? AND userId = ?', args: [userId] });

const n = (v: unknown) => Number(v ?? 0);
const nothing = (): UsageTotals => ({ roomMs: 0, gameMs: 0, callMs: 0, started: 0, finished: 0 });
type Row = Record<string, unknown>;

const PIECE = (30 * DAY) / SLOT_MS;
/**
 * Run a query that adds things up over a month at a time, for `add` to put together, and let everyone's games go first
 * in between: SQLite works on the main thread, and there can be years of usage.
 */
async function addUp(db: DatabaseSync, { from, to }: Slots, sql: string, args: string[], add: (r: Row) => void) {
  const query = db.prepare(sql);
  for (let at = from; at < to; at += PIECE) {
    for (const r of query.all(at, Math.min(to, at + PIECE), ...args)) add(r);
    await new Promise<void>((r) => setImmediate(r));
  }
}

/** For one person: the games they were in. For everyone: each game counts once, and the time is all the players'. */
async function gamesPlayed(db: DatabaseSync, slots: Slots, userId: string | null): Promise<UsageGame[]> {
  const { where, args } = filter(userId);
  const games = new Map<string, UsageGame>();
  const add = (r: Row, counts: boolean) => {
    const id = String(r.gameId);
    const g = games.get(id) ?? { id, ms: 0, started: 0, finished: 0 };
    g.ms += n(r.ms);
    if (counts) {
      g.started += n(r.started);
      g.finished += n(r.finished);
    }
    games.set(id, g);
  };
  await addUp(db, slots, `SELECT gameId, SUM(playMs) AS ms, SUM(started) AS started, SUM(finished) AS finished FROM usage_games WHERE ${where} GROUP BY gameId`, args, (r) => add(r, userId !== null));
  if (userId === null) await addUp(db, slots, `SELECT gameId, SUM(started) AS started, SUM(finished) AS finished FROM usage_plays WHERE ${where} GROUP BY gameId`, args, (r) => add(r, true));
  return [...games.values()].sort((a, b) => b.started - a.started || b.ms - a.ms || a.id.localeCompare(b.id));
}

/** Everything together, and `each` quarter of an hour on the way. */
async function totals(db: DatabaseSync, slots: Slots, userId: string | null, each: (slot: number, t: { roomMs?: number; callMs?: number; gameMs?: number }) => void = () => {}) {
  const { where, args } = filter(userId);
  const sum = nothing();
  await addUp(db, slots, `SELECT slot, SUM(roomMs) AS room, SUM(callMs) AS call FROM usage_time WHERE ${where} GROUP BY slot`, args, (r) => {
    sum.roomMs += n(r.room);
    sum.callMs += n(r.call);
    each(n(r.slot), { roomMs: n(r.room), callMs: n(r.call) });
  });
  await addUp(db, slots, `SELECT slot, SUM(playMs) AS ms FROM usage_games WHERE ${where} GROUP BY slot`, args, (r) => {
    sum.gameMs += n(r.ms);
    each(n(r.slot), { gameMs: n(r.ms) });
  });
  const games = await gamesPlayed(db, slots, userId);
  for (const g of games) {
    sum.started += g.started;
    sum.finished += g.finished;
  }
  return { sum, games };
}

async function report(db: DatabaseSync, range: UsageRange, rawZone: string, keepDays: number, now: number, userId: string | null) {
  const { zone, offset } = zoneClock(rawZone);
  const local = (at: number) => at + offset(at);
  const today = Math.floor(local(now) / DAY);
  const count = DAYS[range];
  const to = slotOf(now) + 1;
  let from: number;
  if (count === null) {
    from = Math.min(to, ...['usage_time', 'usage_games', 'usage_plays'].map((t) => n(db.prepare(`SELECT MIN(slot) AS slot FROM ${t} WHERE slot >= ?`).get(EARLIEST)!.slot ?? to)));
  } else {
    // Midnight there, `count` days ago with today as the first.
    const midnight = (today - count + 1) * DAY;
    from = slotOf(midnight - offset(midnight - offset(now)));
  }

  const hours = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  const days = new Map<number, UsageDay>();
  const dayOf = (day: number) => {
    let d = days.get(day);
    if (!d) days.set(day, (d = { day: new Date(day * DAY).toISOString().slice(0, 10), roomMs: 0, gameMs: 0, callMs: 0 }));
    return d;
  };
  const { sum, games } = await totals(db, { from, to }, userId, (slot, { roomMs = 0, callMs = 0, gameMs = 0 }) => {
    const at = local(slot * SLOT_MS);
    const day = Math.floor(at / DAY);
    const d = dayOf(day);
    d.roomMs += roomMs;
    d.callMs += callMs;
    d.gameMs += gameMs;
    // 1 January 1970 was a Thursday.
    hours[(day + 3) % 7][Math.floor((at % DAY) / HOUR)] += roomMs;
  });
  const first = count !== null ? today - count + 1 : Math.min(today, ...days.keys());
  for (let day = first; day <= today; day++) dayOf(day);

  const shift = (count ?? 0) * DAY;
  const kept = count !== null && (keepDays === 0 || keepDays >= 2 * count);
  return {
    slots: { from, to },
    hours,
    shared: {
      zone,
      keepDays,
      totals: sum,
      previous: kept ? (await totals(db, { from: from - shift / SLOT_MS, to: slotOf(now - shift) + 1 }, userId)).sum : null,
      days: [...days].sort(([a], [b]) => a - b).map(([, d]) => d),
      games: games.slice(0, TOP_GAMES),
    },
  };
}

export async function usageOverview(db: DatabaseSync, range: UsageRange, zone: string, keepDays: number, now: number): Promise<UsageOverview> {
  const { slots, hours, shared } = await report(db, range, zone, keepDays, now, null);
  const people = new Map<string, UsageTotals>();
  const add = (r: Row) => {
    const p = people.get(String(r.userId)) ?? nothing();
    p.roomMs += n(r.room);
    p.callMs += n(r.call);
    p.gameMs += n(r.ms);
    p.started += n(r.started);
    p.finished += n(r.finished);
    people.set(String(r.userId), p);
  };
  await addUp(db, slots, 'SELECT userId, SUM(roomMs) AS room, SUM(callMs) AS call FROM usage_time WHERE slot >= ? AND slot < ? GROUP BY userId', [], add);
  await addUp(db, slots, 'SELECT userId, SUM(playMs) AS ms, SUM(started) AS started, SUM(finished) AS finished FROM usage_games WHERE slot >= ? AND slot < ? GROUP BY userId', [], add);
  return {
    ...shared,
    people: listUsers(db)
      .flatMap(({ id, username }): UsagePerson[] => (people.has(id) ? [{ id, username, ...people.get(id)! }] : []))
      .sort((a, b) => b.roomMs - a.roomMs || a.username.localeCompare(b.username)),
    guests: people.get(GUESTS) ?? nothing(),
    hours,
  };
}

export async function usageDetail(db: DatabaseSync, user: { id: string; username: string }, range: UsageRange, zone: string, keepDays: number, now: number): Promise<UsageDetail> {
  return { ...(await report(db, range, zone, keepDays, now, user.id)).shared, id: user.id, username: user.username };
}
