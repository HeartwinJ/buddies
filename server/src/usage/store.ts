import type { DatabaseSync } from 'node:sqlite';
import { transaction } from '../accounts/db.ts';

/**
 * Where usage is kept (tables usage_*, migration 2 in accounts/db.ts): amounts of time, and numbers of games, added up
 * per quarter of an hour. There are no sessions, rooms, names or addresses in it.
 */

/** Long enough to keep few rows, short enough for the hours of every time zone (some are 45 min off). */
export const SLOT_MS = 15 * 60_000;
export const slotOf = (at: number) => Math.floor(at / SLOT_MS);

/** Everyone without an account, counted together. Also what's left of deleted accounts. */
export const GUESTS = '';

export interface TimeRow {
  slot: number;
  userId: string;
  roomMs: number;
  callMs: number;
}
export interface GameRow {
  slot: number;
  userId: string;
  gameId: string;
  playMs: number;
  started: number;
  finished: number;
}
/** A game counts once here, however many people play it. */
export interface PlayRow {
  slot: number;
  gameId: string;
  started: number;
  finished: number;
}

/** Add to what's there; all of it or (throwing) nothing. Accounts that are gone by now count with the guests. */
export function addUsage(db: DatabaseSync, time: Iterable<TimeRow>, games: Iterable<GameRow>, plays: Iterable<PlayRow>) {
  transaction(db, () => {
    const exists = db.prepare('SELECT 1 FROM users WHERE id = ?');
    const known = new Map<string, string>([[GUESTS, GUESTS]]);
    const who = (id: string) => {
      if (!known.has(id)) known.set(id, exists.get(id) ? id : GUESTS);
      return known.get(id)!;
    };
    const addTime = db.prepare(
      `INSERT INTO usage_time (slot, userId, roomMs, callMs) VALUES (?, ?, ?, ?)
       ON CONFLICT DO UPDATE SET roomMs = roomMs + excluded.roomMs, callMs = callMs + excluded.callMs`,
    );
    for (const r of time) addTime.run(r.slot, who(r.userId), Math.round(r.roomMs), Math.round(r.callMs));
    const addGame = db.prepare(
      `INSERT INTO usage_games (slot, userId, gameId, playMs, started, finished) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT DO UPDATE SET playMs = playMs + excluded.playMs, started = started + excluded.started, finished = finished + excluded.finished`,
    );
    for (const r of games) addGame.run(r.slot, who(r.userId), r.gameId, Math.round(r.playMs), r.started, r.finished);
    const addPlay = db.prepare(
      `INSERT INTO usage_plays (slot, gameId, started, finished) VALUES (?, ?, ?, ?)
       ON CONFLICT DO UPDATE SET started = started + excluded.started, finished = finished + excluded.finished`,
    );
    for (const r of plays) addPlay.run(r.slot, r.gameId, r.started, r.finished);
  });
}

/** An account is being deleted: its rows go, and only the guests' totals keep the amounts. Runs in the caller's transaction. */
export function forgetUser(db: DatabaseSync, id: string) {
  db.prepare(
    `INSERT INTO usage_time (slot, userId, roomMs, callMs) SELECT slot, '${GUESTS}', roomMs, callMs FROM usage_time WHERE userId = ?
     ON CONFLICT DO UPDATE SET roomMs = roomMs + excluded.roomMs, callMs = callMs + excluded.callMs`,
  ).run(id);
  db.prepare('DELETE FROM usage_time WHERE userId = ?').run(id);
  db.prepare(
    `INSERT INTO usage_games (slot, userId, gameId, playMs, started, finished) SELECT slot, '${GUESTS}', gameId, playMs, started, finished FROM usage_games WHERE userId = ?
     ON CONFLICT DO UPDATE SET playMs = playMs + excluded.playMs, started = started + excluded.started, finished = finished + excluded.finished`,
  ).run(id);
  db.prepare('DELETE FROM usage_games WHERE userId = ?').run(id);
}

/** Drop usage older than `days` (0 = no age limit). */
export function pruneUsage(db: DatabaseSync, days: number, now: number) {
  if (days <= 0) return;
  for (const table of ['usage_time', 'usage_games', 'usage_plays']) db.prepare(`DELETE FROM ${table} WHERE slot < ?`).run(slotOf(now - days * 24 * 60 * 60_000));
}
