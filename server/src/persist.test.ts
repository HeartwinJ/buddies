// server/src/persist.ts: room snapshots on disk (save on status change / periodically, restore, delete).
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { DATA } = vi.hoisted(() => {
  const os = require('node:os') as typeof import('node:os');
  const fs = require('node:fs') as typeof import('node:fs');
  const p = require('node:path') as typeof import('node:path');
  const DATA = fs.mkdtempSync(p.join(os.tmpdir(), 'buddies-persist-'));
  process.env.DATA_DIR = DATA;
  delete process.env.SNAPSHOT_MS;
  return { DATA };
});

import { setupPersistence } from './persist.ts';
import { RoomManager, type Room } from './rooms.ts';
import { ROOMS_DIR } from './paths.ts';
import { GAME_BY_ID } from '../../shared/games/registry.ts';
import type { GameModule } from '../../shared/games/types.ts';

const io = { to: () => ({ emit() {}, except() { return this; } }), sockets: { sockets: new Map() } } as any;

/** Minimal persistent / non-persistent games. */
const mk = (id: string, persistent: boolean): GameModule<{ n: number; over?: boolean }> => ({
  meta: { id, name: id, description: '', icon: '', minPlayers: 1, maxPlayers: 4, persistent },
  setup: () => ({ n: 0 }),
  action: (s, _p, a: any) => {
    s.n++;
    if (a === 'end') s.over = true;
    return { state: s };
  },
  view: (s) => s,
  result: (s) => (s.over ? { winners: [] , draw: true } : null),
});

const file = (code: string) => path.join(ROOMS_DIR, `${code}.json`);
const read = (code: string) => JSON.parse(readFileSync(file(code), 'utf8'));

async function startRoom(mgr: RoomManager, game: string): Promise<Room> {
  const room = mgr.create();
  room.addSocket('alice', 'Alice', 's1');
  room.select(game, {});
  expect(await room.start()).toBeNull();
  return room;
}

beforeEach(() => {
  GAME_BY_ID.ptoy = mk('ptoy', true);
  GAME_BY_ID.ntoy = mk('ntoy', false);
  rmSync(ROOMS_DIR, { recursive: true, force: true });
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  delete GAME_BY_ID.ptoy;
  delete GAME_BY_ID.ntoy;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('setupPersistence', () => {
  it('uses DATA_DIR/rooms (never ./data) and creates it', () => {
    expect(ROOMS_DIR).toBe(path.join(DATA, 'rooms'));
    setupPersistence(new RoomManager(io));
    expect(existsSync(ROOMS_DIR)).toBe(true);
  });

  it('saves a persistent game when it starts and ends, and deletes it on return to the lobby', async () => {
    const mgr = new RoomManager(io);
    setupPersistence(mgr);
    const room = await startRoom(mgr, 'ptoy');
    expect(read(room.code)).toMatchObject({ v: 1, code: room.code, status: 'playing', game: { id: 'ptoy', state: { n: 0 } } });
    room.action('alice', 'end');
    expect(read(room.code).status).toBe('ended');
    room.toLobby();
    expect(existsSync(file(room.code))).toBe(false);
    expect(readdirSync(ROOMS_DIR)).toEqual([]);
  });

  it('never saves non-persistent games', async () => {
    const mgr = new RoomManager(io);
    setupPersistence(mgr);
    const room = await startRoom(mgr, 'ntoy');
    room.action('alice', 'end');
    room.toLobby();
    expect(readdirSync(ROOMS_DIR)).toEqual([]);
  });

  it('deletes the snapshot when the room is deleted', async () => {
    const mgr = new RoomManager(io);
    setupPersistence(mgr);
    const room = await startRoom(mgr, 'ptoy');
    room.action('alice', 'end'); // ended: empty room is deleted right away when the last player leaves
    room.removePlayer('alice', 'left');
    expect(mgr.rooms.size).toBe(0);
    expect(existsSync(file(room.code))).toBe(false);
  });

  it('saves a block or lock at once, restores it, and closing the room deletes the snapshot for good', async () => {
    const mgr = new RoomManager(io);
    setupPersistence(mgr);
    const room = await startRoom(mgr, 'ptoy');
    room.addSocket('bob', 'Bob', 's2');
    room.kick('alice', 'bob', true);
    expect(read(room.code).access.blocked).toEqual([{ id: 'bob', name: 'Bob' }]);
    room.updateSettings('alice', { locked: true });
    expect(read(room.code).access.locked).toBe(true);
    room.dispose();

    const mgr2 = new RoomManager(io);
    setupPersistence(mgr2);
    const back = mgr2.get(room.code)!;
    expect(back.addSocket('bob', 'Bob', 's2')).toMatchObject({ reason: 'blocked' });
    back.addSocket('alice', 'Alice', 's1');
    expect(back.close('alice')).toBeNull();
    vi.advanceTimersByTime(60_000);
    expect(readdirSync(ROOMS_DIR)).toEqual([]);
    const mgr3 = new RoomManager(io);
    setupPersistence(mgr3);
    expect(mgr3.rooms.size).toBe(0);
  });

  it('saveAll and the periodic timer write only changed rooms', async () => {
    const mgr = new RoomManager(io);
    const p = setupPersistence(mgr);
    const room = await startRoom(mgr, 'ptoy');
    room.action('alice', 'x');
    expect(read(room.code).game.state.n).toBe(0);
    p.saveAll();
    expect(read(room.code).game.state.n).toBe(1);
    // Unchanged: no rewrite (detect by removing the file).
    rmSync(file(room.code));
    p.saveAll();
    expect(existsSync(file(room.code))).toBe(false);
    room.action('alice', 'x');
    vi.advanceTimersByTime(30_000);
    expect(read(room.code).game.state.n).toBe(2);
  });

  it('restores snapshots on startup and drops invalid ones', async () => {
    const mgr1 = new RoomManager(io);
    setupPersistence(mgr1);
    const room = await startRoom(mgr1, 'ptoy');
    room.action('alice', 'x');
    mgr1.rooms.get(room.code)!.dispose();
    // Write the latest state, then add some junk files.
    writeFileSync(file(room.code), JSON.stringify(room.snapshot()));
    writeFileSync(file('ZZZZ'), JSON.stringify({ ...room.snapshot(), code: 'YYYY' })); // code mismatch -> removed
    writeFileSync(file('QQQQ'), JSON.stringify({ ...room.snapshot(), code: 'QQQQ', game: { id: 'gone' } })); // unknown game -> removed
    writeFileSync(file('BROK'), '{not json'); // unreadable -> logged, kept
    writeFileSync(path.join(ROOMS_DIR, 'notes.txt'), 'hi'); // ignored

    const mgr2 = new RoomManager(io);
    setupPersistence(mgr2);
    const restored = mgr2.get(room.code)!;
    expect(restored).toBeTruthy();
    expect(restored.status).toBe('playing');
    expect((restored.game!.state as any).n).toBe(1);
    expect(mgr2.rooms.size).toBe(1);
    expect(readdirSync(ROOMS_DIR).sort()).toEqual(['BROK.json', `${room.code}.json`, 'notes.txt'].sort());
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('could not restore BROK.json'), expect.anything());
    // A restored, unchanged room is not rewritten by saveAll.
    const before = statSync(file(room.code)).mtimeMs;
    rmSync(file(room.code));
    vi.advanceTimersByTime(30_000);
    expect(existsSync(file(room.code))).toBe(false);
    void before;
  });

  it('logs and survives a failed save', async () => {
    const mgr = new RoomManager(io);
    setupPersistence(mgr);
    const room = mgr.create();
    mkdirSync(`${file(room.code)}.tmp`, { recursive: true }); // writeFileSync onto a directory fails
    room.addSocket('alice', 'Alice', 's1');
    room.select('ptoy', {});
    expect(await room.start()).toBeNull();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining(`save ${room.code} failed`), expect.anything());
    expect(existsSync(file(room.code))).toBe(false);
  });

  it('logs a failed delete', async () => {
    const mgr = new RoomManager(io);
    setupPersistence(mgr);
    const room = await startRoom(mgr, 'ptoy');
    rmSync(file(room.code));
    mkdirSync(path.join(file(room.code), 'x'), { recursive: true }); // unlinkSync on a non-empty dir fails
    room.toLobby();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining(`delete ${room.code} failed`), expect.anything());
    rmSync(file(room.code), { recursive: true });
  });
});

describe('setupPersistence with an unusable data dir', () => {
  it('returns a no-op saver when the rooms dir cannot be created', async () => {
    const blocker = path.join(mkdtempSafe(), 'file');
    writeFileSync(blocker, 'not a dir');
    vi.resetModules();
    const old = process.env.DATA_DIR;
    process.env.DATA_DIR = blocker;
    try {
      const { setupPersistence: setup } = await import('./persist.ts');
      const { RoomManager: RM } = await import('./rooms.ts');
      const mgr = new RM(io);
      const p = setup(mgr);
      expect(() => p.saveAll()).not.toThrow();
      expect(mgr.onStatus).toBeUndefined();
      expect(console.error).toHaveBeenCalledWith('[persist] cannot create', path.join(blocker, 'rooms'), expect.anything());
    } finally {
      process.env.DATA_DIR = old;
    }
  });
});

function mkdtempSafe() {
  const d = path.join(tmpdir(), `buddies-persist-x-${process.pid}-${Date.now()}`);
  mkdirSync(d, { recursive: true });
  return d;
}
