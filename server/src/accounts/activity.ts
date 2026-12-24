import type { DatabaseSync } from 'node:sqlite';
import { trouble } from './trouble.ts';
import { ACTIVITY, type ActivityEvent, type ActivityKind } from '../../../shared/accounts.ts';

/**
 * The activity log behind the admin page. `detail` is an old username, an invite's note or a room's code at most: never put a
 * password, token, link or cookie in it.
 */

const KINDS: readonly string[] = Object.values(ACTIVITY).flat();
export const isActivityKind = (v: string): v is ActivityKind => KINDS.includes(v);

/**
 * How many events of each kind are kept, whatever their age. Counted by kind so that repeating something anyone can do
 * (signing in and out, wrong passwords) never pushes out what the owner needs to see.
 */
export const MAX_EVENTS = 2_000;

export interface ActivityInput {
  kind: ActivityKind;
  actorId?: string;
  targetId?: string;
  ip?: string;
  detail?: string | null;
}

/** Never throws: failing to log must not break what's being logged. */
export function record(db: DatabaseSync, e: ActivityInput, now: number) {
  try {
    db.prepare('INSERT INTO activity (at, kind, actorId, targetId, ip, detail) VALUES (?, ?, ?, ?, ?, ?)').run(now, e.kind, e.actorId ?? null, e.targetId ?? null, e.ip ?? null, e.detail ?? null);
  } catch (err) {
    trouble(`could not log ${e.kind}`, err);
  }
}

/** Newest first; `before` (an event id) pages back. */
export function listActivity(db: DatabaseSync, opts: { limit: number; before?: number; kinds?: ActivityKind[] }): ActivityEvent[] {
  const kinds = opts.kinds?.length ? opts.kinds : (KINDS as ActivityKind[]);
  const rows = db
    .prepare(
      `SELECT e.*, a.username AS actor, t.username AS target FROM activity e
       LEFT JOIN users a ON a.id = e.actorId LEFT JOIN users t ON t.id = e.targetId
       WHERE e.id < ? AND e.kind IN (${kinds.map(() => '?').join(', ')})
       ORDER BY e.id DESC LIMIT ?`,
    )
    .all(opts.before ?? Number.MAX_SAFE_INTEGER, ...kinds, opts.limit);
  return rows.map(({ id, at, kind, actor, target, ip, detail }) => ({ id, at, kind, actor, target, ip, detail }) as unknown as ActivityEvent);
}

/** Drop events older than `days` (0 = no age limit) and everything past the newest `max` of each kind. */
export function pruneActivity(db: DatabaseSync, days: number, now: number, max = MAX_EVENTS) {
  if (days > 0) db.prepare('DELETE FROM activity WHERE at < ?').run(now - days * 24 * 60 * 60_000);
  const prune = db.prepare('DELETE FROM activity WHERE kind = ? AND id <= (SELECT id FROM activity WHERE kind = ? ORDER BY id DESC LIMIT 1 OFFSET ?)');
  for (const kind of KINDS) prune.run(kind, kind, max);
}
