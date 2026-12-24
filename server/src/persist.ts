import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOMS_DIR } from './paths.ts';
import type { Room, RoomManager, RoomSnapshot } from './rooms.ts';

/**
 * Snapshots rooms whose running/ended game has `meta.persistent` to data/rooms/<code>.json
 * (periodically, and right away when a game starts or ends or a role or moderation setting changes), restores them on startup, and
 * deletes a snapshot when its room is deleted or goes back to the lobby.
 */

const INTERVAL_MS = Number(process.env.SNAPSHOT_MS) > 0 ? Number(process.env.SNAPSHOT_MS) : 30_000;

const fileFor = (code: string) => path.join(ROOMS_DIR, `${code}.json`);

/** Whether a room is kept on disk. */
export function persistable(room: Room): boolean {
  return !!room.game?.module.meta.persistent && room.status !== 'lobby' && !room.disposed;
}

export function setupPersistence(rooms: RoomManager) {
  try {
    mkdirSync(ROOMS_DIR, { recursive: true });
  } catch (err) {
    console.error('[persist] cannot create', ROOMS_DIR, err);
    return { saveAll() {} };
  }
  /** Revision of each room at its last save. */
  const saved = new Map<string, number>();

  const save = (room: Room) => {
    const snap = room.snapshot();
    if (!snap) return;
    try {
      const file = fileFor(room.code);
      writeFileSync(`${file}.tmp`, JSON.stringify(snap));
      renameSync(`${file}.tmp`, file);
      saved.set(room.code, room.revision);
    } catch (err) {
      console.error(`[persist] save ${room.code} failed`, err);
    }
  };

  const remove = (code: string) => {
    saved.delete(code);
    try {
      if (existsSync(fileFor(code))) unlinkSync(fileFor(code));
    } catch (err) {
      console.error(`[persist] delete ${code} failed`, err);
    }
  };

  // Restore
  for (const name of readdirSync(ROOMS_DIR)) {
    if (!name.endsWith('.json')) continue;
    const code = name.slice(0, -5);
    try {
      const snap = JSON.parse(readFileSync(path.join(ROOMS_DIR, name), 'utf8')) as RoomSnapshot;
      const room = snap.code === code ? rooms.restore(snap) : null;
      if (room) saved.set(code, room.revision);
      else remove(code);
    } catch (err) {
      console.error(`[persist] could not restore ${name}`, err);
    }
  }

  rooms.onStatus = (room) => (persistable(room) ? save(room) : saved.has(room.code) && remove(room.code));
  rooms.onSettings = (room) => persistable(room) && save(room);
  rooms.onDelete = (room) => remove(room.code);

  const saveAll = (onlyChanged = true) => {
    for (const room of rooms.rooms.values()) {
      if (persistable(room) && (!onlyChanged || saved.get(room.code) !== room.revision)) save(room);
    }
  };
  setInterval(saveAll, INTERVAL_MS).unref();
  return { saveAll: () => saveAll(true) };
}
