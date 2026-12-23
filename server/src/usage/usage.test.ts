import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../accounts/db.ts';
import { deleteUser, insertUser } from '../accounts/users.ts';
import { RoomManager, type Room } from '../rooms.ts';
import { usageDetail, usageOverview, zoneClock } from './reports.ts';
import { SLOT_MS, addUsage, pruneUsage, slotOf } from './store.ts';
import { LOOK_MS, UsageTracker } from './tracker.ts';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const NOON = Date.UTC(2026, 11, 16, 12); // a Wednesday

let db: DatabaseSync;
let rooms: RoomManager;
let usage: UsageTracker;
let clock: number;
let steady: number;
let inCall: Set<string>;
const io = { to: () => io, except: () => io, emit: () => true, sockets: { sockets: new Map() } } as any;
const calls = { view: (room: Room) => ({ on: true, guests: true, members: [...room.players.keys()].filter((id) => inCall.has(id)).map((id) => ({ id, listening: false, muted: false, speaking: false, mic: 1, cam: null })), cameras: 0 }) };

const track = (days = 365) => new UsageTracker(db, rooms, calls, days, () => clock, () => steady);
beforeEach(() => {
  clock = NOON;
  steady = 0;
  inCall = new Set();
  for (const m of ['log', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation(() => {});
  db = openDatabase(':memory:');
  for (const name of ['sam', 'kim']) insertUser(db, { id: name, username: name, passwordHash: 'x' }, NOON);
  rooms = new RoomManager(io);
  usage = track();
});
afterEach(() => {
  for (const r of rooms.rooms.values()) r.dispose();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Time goes by, with the tracker looking every so often. */
function pass(ms: number) {
  for (let t = 0; t < ms; t += LOOK_MS) {
    clock += LOOK_MS;
    steady += LOOK_MS;
    usage.look();
  }
}
const all = async (range: '7d' | '30d' | 'all' = '7d') => {
  usage.save();
  return usageOverview(db, range, 'UTC', usage.days, clock);
};
const of = async (id: string) => {
  usage.save();
  return usageDetail(db, { id, username: id }, '7d', 'UTC', 365, clock);
};
const rowsIn = (table: string) => db.prepare(`SELECT * FROM ${table}`).all();
/** A room with these people: 'sam' is signed in, 'guest:x' isn't. */
function roomWith(...people: string[]) {
  const room = rooms.create();
  for (const p of people) enter(room, p);
  return room;
}
const enter = (room: Room, who: string, socket = `s-${who}`, id = `p-${who}`) => room.addSocket(id, who, socket, who.startsWith('guest') ? undefined : who);
async function play(room: Room, gameId = 'tictactoe') {
  room.select(gameId, {});
  expect(await room.start()).toBeNull();
}
const win = (room: Room) => room.resign(room.game!.seats[0]);

describe('time', () => {
  it('counts being in a room, a game and a call, each on its own', async () => {
    const room = roomWith('sam', 'kim', 'guest:g');
    pass(10 * MIN);
    await play(room);
    inCall.add('p-kim').add('p-guest:g');
    pass(5 * MIN);
    win(room);
    pass(MIN);
    // The two with a seat; the guest watched. An ended game is over.
    expect((await of('sam')).totals).toEqual({ roomMs: 16 * MIN, gameMs: 5 * MIN, callMs: 0, started: 1, finished: 1 });
    expect((await of('kim')).totals).toEqual({ roomMs: 16 * MIN, gameMs: 5 * MIN, callMs: 6 * MIN, started: 1, finished: 1 });
    expect((await all()).guests).toEqual({ roomMs: 16 * MIN, gameMs: 0, callMs: 6 * MIN, started: 0, finished: 0 });
    expect((await all()).totals).toEqual({ roomMs: 48 * MIN, gameMs: 10 * MIN, callMs: 12 * MIN, started: 1, finished: 1 });
  });

  it('counts one person once, whatever tabs, devices and rooms they are in', async () => {
    const room = roomWith('sam');
    enter(room, 'sam', 'second-tab');
    enter(room, 'sam', 'on-the-phone', 'p-phone');
    enter(roomWith(), 'sam', 'third-tab');
    // A guest in two rooms is one guest; two guests are two.
    enter(room, 'guest:g');
    enter(rooms.create(), 'guest:g');
    enter(room, 'guest:h');
    inCall.add('p-phone');
    pass(10 * MIN);
    expect((await of('sam')).totals).toMatchObject({ roomMs: 10 * MIN, callMs: 10 * MIN });
    expect((await all()).guests.roomMs).toBe(20 * MIN);
  });

  it('stops while someone is away, and goes on when they are back', async () => {
    const room = roomWith('sam', 'kim');
    pass(MIN);
    room.removeSocket('p-sam', 's-sam');
    pass(MIN);
    enter(room, 'sam', 'again');
    pass(MIN);
    room.setAccount('p-sam', undefined);
    pass(MIN);
    expect((await of('sam')).totals.roomMs).toBe(2 * MIN);
    expect((await of('kim')).totals.roomMs).toBe(4 * MIN);
    expect((await all()).guests.roomMs).toBe(MIN);
  });

  it('isn’t fooled by the clock being set, or the server being held up', async () => {
    roomWith('sam');
    pass(MIN);
    clock -= 3 * HOUR;
    pass(MIN);
    clock += 3 * HOUR;
    pass(MIN);
    // Suspended for a day: counts as 15 s.
    clock += DAY;
    steady += DAY;
    usage.look();
    expect((await of('sam')).totals.roomMs).toBe(3 * MIN + 15_000);
    steady -= HOUR;
    usage.look();
    expect((await of('sam')).totals.roomMs).toBe(3 * MIN + 15_000);
  });

  it('a crash loses what wasn’t saved, and leaves nothing open', async () => {
    roomWith('sam');
    pass(5 * MIN);
    usage.save();
    pass(30_000);
    // The server comes back after an hour, without the room.
    rooms = new RoomManager(io);
    clock += HOUR;
    usage = track();
    pass(5 * MIN);
    expect((await of('sam')).totals.roomMs).toBe(5 * MIN);
  });

  it('runs by itself, and saves when stopped', () => {
    vi.useFakeTimers();
    roomWith('sam');
    usage.start();
    steady = 5000;
    vi.advanceTimersByTime(LOOK_MS);
    expect(rowsIn('usage_time')).toEqual([]);
    vi.advanceTimersByTime(MIN);
    expect(rowsIn('usage_time')).toEqual([{ slot: slotOf(NOON), userId: 'sam', roomMs: 5000, callMs: 0 }]);
    vi.advanceTimersByTime(HOUR);
    steady = 9000;
    usage.stop();
    vi.advanceTimersByTime(HOUR);
    expect(rowsIn('usage_time')).toMatchObject([{ roomMs: 9000 }]);
  });
  it('works without calls', () => {
    usage = new UsageTracker(db, rooms, null, 0);
    roomWith('sam');
    usage.look();
    usage.stop();
    expect(rowsIn('usage_time')).toHaveLength(1);
  });
});

describe('games', () => {
  it('a rematch is another game; one that is broken off isn’t finished', async () => {
    const room = roomWith('sam', 'kim');
    await play(room);
    win(room);
    expect(await room.rematch()).toBeNull();
    room.toLobby();
    await play(room);
    room.removePlayer('p-kim', 'left');
    expect((await of('sam')).totals).toMatchObject({ started: 3, finished: 1 });
    expect((await all()).games).toEqual([{ id: 'tictactoe', started: 3, finished: 1, ms: 0 }]);
  });

  it('counts someone who comes in halfway, once, however often they leave', async () => {
    const room = roomWith('sam');
    await play(room, 'bingo');
    pass(MIN);
    for (let i = 0; i < 3; i++) {
      enter(room, 'kim');
      pass(MIN);
      room.removePlayer('p-kim', 'left');
      pass(MIN);
    }
    expect((await of('kim')).totals).toMatchObject({ started: 1, finished: 0, gameMs: 3 * MIN });
    expect((await all()).totals).toMatchObject({ started: 1 });
  });

  it('counts once for someone who signs in halfway or plays on two devices', async () => {
    const room = roomWith('guest:g', 'sam');
    enter(room, 'sam', 'phone', 'p-phone');
    await play(room, 'bingo');
    room.setAccount('p-guest:g', 'kim');
    pass(MIN);
    room.game!.result = { winners: [] };
    room.status = 'ended';
    rooms.onGame!(room);
    rooms.onGame!(room);
    expect((await of('sam')).totals).toMatchObject({ started: 1, finished: 1, gameMs: MIN });
    // It began as a guest's game, and ends as one.
    expect((await of('kim')).totals).toMatchObject({ started: 0, finished: 0, gameMs: MIN });
    expect((await all()).guests).toMatchObject({ started: 1, finished: 1 });
    expect((await all()).totals).toMatchObject({ started: 1, finished: 1 });
  });

  it('a saved game isn’t counted again after a restart, except for new people', async () => {
    const room = roomWith('sam');
    room.game = { module: (await import('../../../shared/games/registry.ts')).GAME_BY_ID.jigsaw, state: {}, seats: ['p-sam'], result: null };
    room.status = 'playing';
    rooms.onGame!(room);
    const snap = JSON.parse(JSON.stringify(room.snapshot()));
    expect(snap.game.counted).toEqual({ 'p-sam': 'sam' });
    const restart = (s: object) => {
      usage.stop();
      rooms = new RoomManager(io);
      usage = track();
      const back = rooms.restore({ ...s, game: { ...snap.game, ...(s as any).game, seats: [] } } as any)!;
      back.game!.module = { ...back.game!.module, playerJoined: undefined, playerLeft: undefined, nextTick: undefined, view: () => null };
      enter(back, 'sam');
      enter(back, 'kim');
      pass(MIN);
      return back;
    };
    const back = restart(snap);
    expect((await all()).games).toEqual([{ id: 'jigsaw', started: 1, finished: 0, ms: 2 * MIN }]);
    expect((await of('sam')).totals).toMatchObject({ started: 1 });
    expect((await of('kim')).totals).toMatchObject({ started: 1 });
    back.status = 'ended';
    rooms.onGame!(back);
    expect((await of('sam')).totals).toMatchObject({ started: 1, finished: 1 });
    expect((await all()).totals).toMatchObject({ started: 1, finished: 1 });
  });

  describe('changing device', () => {
    const finish = (room: Room) => {
      (room as any).finish({ winners: [] });
      expect(room.status).toBe('ended');
    };
    /** The server restarts: rooms come back without anyone in them. */
    const restart = (room: Room) => {
      const snap = JSON.parse(JSON.stringify(room.snapshot()));
      usage.stop();
      room.dispose();
      rooms = new RoomManager(io);
      usage = track();
      return rooms.restore(snap)!;
    };
    const laptop = (room: Room) => enter(room, 'sam', 'laptop', 'p-laptop');
    const jigsaw = async (...people: string[]) => {
      const room = roomWith(...people);
      const { GAME_BY_ID } = await import('../../../shared/games/registry.ts');
      const real = GAME_BY_ID.jigsaw;
      // Its pieces don't matter here.
      for (const f of ['playerJoined', 'playerLeft'] as const) vi.spyOn(real, f).mockImplementation((state: unknown) => ({ state }) as any);
      vi.spyOn(real, 'view').mockReturnValue({} as any);
      room.game = { module: real, state: {}, seats: [...room.players.keys()], result: null };
      room.status = 'playing';
      rooms.onGame!(room);
      return room;
    };

    it.each([
      ['before the other leaves', true],
      ['after it has left', false],
    ])('joining on the laptop %s is the same game', async (_, overlap) => {
      const room = roomWith('sam', 'kim');
      await play(room, 'bingo');
      if (overlap) laptop(room);
      pass(LOOK_MS);
      room.removePlayer('p-sam', 'left');
      if (!overlap) laptop(room);
      finish(room);
      expect((await of('sam')).totals).toMatchObject({ started: 1, finished: 1 });
      expect((await of('kim')).totals).toMatchObject({ started: 1, finished: 1 });
      expect((await all()).totals).toMatchObject({ started: 1, finished: 1 });
      expect(room.game!.counted).toEqual({});
    });

    it('also over a restart', async () => {
      const back = restart(await jigsaw('sam'));
      laptop(back);
      pass(LOOK_MS);
      expect((await of('sam')).totals).toMatchObject({ started: 1, finished: 0 });
      finish(back);
      expect((await of('sam')).totals).toMatchObject({ started: 1, finished: 1 });
      expect(back.snapshot()!.game.counted).toEqual({});
    });

    it('a guest who signs in, or someone who signs out, around a restart ends the game as who began it', async () => {
      const room = await jigsaw('guest:g', 'sam');
      room.setAccount('p-guest:g', 'kim');
      pass(LOOK_MS);
      const back = restart(room);
      enter(back, 'kim', 's', 'p-guest:g');
      enter(back, 'guest', 's2', 'p-sam');
      finish(back);
      expect((await of('kim')).totals).toMatchObject({ started: 0, finished: 0 });
      expect((await of('sam')).totals).toMatchObject({ started: 1, finished: 1 });
      expect((await all()).guests).toMatchObject({ started: 1, finished: 1 });
    });
  });

  it('one saved before games were counted isn’t, not even its end', async () => {
    const snap = { v: 1, code: 'OLDG', status: 'playing', selectedGame: 'tictactoe', game: { id: 'tictactoe', state: {}, seats: ['p-sam'], result: null }, savedAt: 1 };
    const room = rooms.restore(snap as any)!;
    enter(room, 'sam');
    pass(MIN);
    (room as any).finish({ winners: [] });
    expect((await of('sam')).totals).toMatchObject({ started: 0, finished: 0, gameMs: MIN });
    expect((await all()).totals).toMatchObject({ started: 0, finished: 0 });
    expect(room.snapshot()!.game.counted).toBeUndefined();
  });
});

describe('what is kept', () => {
  it('is ids, a game, amounts and quarters of an hour; nothing else', async () => {
    const room = roomWith('sam', 'guest:Nickname');
    room.say('p-sam', 'hello there');
    await play(room);
    pass(MIN);
    win(room);
    usage.save();
    const slot = slotOf(NOON);
    expect(rowsIn('usage_time')).toEqual([
      { slot, userId: '', roomMs: MIN, callMs: 0 },
      { slot, userId: 'sam', roomMs: MIN, callMs: 0 },
    ]);
    expect(rowsIn('usage_games')).toEqual([
      { slot, userId: '', gameId: 'tictactoe', playMs: MIN, started: 1, finished: 1 },
      { slot, userId: 'sam', gameId: 'tictactoe', playMs: MIN, started: 1, finished: 1 },
    ]);
    expect(rowsIn('usage_plays')).toEqual([{ slot, gameId: 'tictactoe', started: 1, finished: 1 }]);
  });

  it('deleting an account leaves only its amounts, with the guests’', async () => {
    const room = roomWith('sam', 'guest:g');
    await play(room);
    pass(MIN);
    usage.save();
    const before = (await all()).totals;
    deleteUser(db, 'sam');
    expect(JSON.stringify([rowsIn('usage_time'), rowsIn('usage_games')])).not.toContain('sam');
    expect((await all()).totals).toEqual(before);
    expect((await all()).guests).toMatchObject({ roomMs: 2 * MIN, started: 2 });
    // What was still to be saved for them joins it.
    pass(MIN);
    usage.save();
    expect(JSON.stringify([rowsIn('usage_time'), rowsIn('usage_games')])).not.toContain('sam');
    expect((await all()).people).toEqual([]);
  });

  it('goes after so many days, or never', () => {
    const old = [{ slot: slotOf(NOON - 366 * DAY), userId: 'sam', roomMs: 1, callMs: 0 }, { slot: slotOf(NOON - 364 * DAY), userId: 'sam', roomMs: 2, callMs: 0 }];
    addUsage(db, old, [], []);
    pruneUsage(db, 0, NOON);
    expect(rowsIn('usage_time')).toHaveLength(2);
    track();
    expect(rowsIn('usage_time')).toMatchObject([{ roomMs: 2 }]);
  });
});

describe('trouble', () => {
  const broken = (what: string) => (console.error as any).mock.calls.some(([m]: [string]) => m.includes(what));

  it('with the database: games go on, and nothing is lost or counted twice when it’s back', async () => {
    const room = roomWith('sam', 'kim');
    const exec = db.exec.bind(db);
    const failing = vi.spyOn(db, 'exec').mockImplementation((sql) => {
      if (sql === 'COMMIT') throw new Error('disk is full');
      return exec(sql);
    });
    await play(room);
    pass(MIN);
    expect(() => usage.save()).not.toThrow();
    expect(broken('could not save usage')).toBe(true);
    expect(win(room)).toBeNull();
    failing.mockRestore();
    expect(rowsIn('usage_time')).toEqual([]);
    expect((await of('sam')).totals).toMatchObject({ roomMs: MIN, started: 1, finished: 1 });
    expect((await of('sam')).totals).toMatchObject({ roomMs: MIN, started: 1, finished: 1 });
  });

  it('with anything else doesn’t reach the room', async () => {
    const room = roomWith('sam', 'kim');
    vi.spyOn(room, 'accountIdOf').mockImplementation(() => {
      throw new Error('bug');
    });
    await play(room);
    expect(room.status).toBe('playing');
    expect(() => pass(LOOK_MS)).not.toThrow();
    expect(broken('could not count a game')).toBe(true);
    expect(broken('could not count usage')).toBe(true);
    db.close();
    expect(() => track()).not.toThrow();
    expect(broken('could not clean up old usage')).toBe(true);
  });

  it('stops collecting when too much waits', async () => {
    const room = roomWith('sam', 'kim');
    pass(LOOK_MS);
    const waiting = (usage as any).time as Map<string, object>;
    for (let i = 0; i < 20_000; i++) waiting.set(`x${i}`, {});
    const size = waiting.size;
    clock += HOUR;
    pass(LOOK_MS);
    await play(room);
    expect(waiting.size).toBe(size);
    expect((usage as any).games.size).toBe(0);
  });
});

describe('reports', () => {
  const at = (when: number, userId: string, roomMs = MIN) => addUsage(db, [{ slot: slotOf(when), userId, roomMs, callMs: 0 }], [{ slot: slotOf(when), userId, gameId: 'chess', playMs: roomMs, started: 1, finished: 0 }], [{ slot: slotOf(when), gameId: 'chess', started: 1, finished: 0 }]);
  const overview = (range: '7d' | '30d' | 'all', zone = 'UTC', keep = 365) => usageOverview(db, range, zone, keep, NOON);

  it('compares with the time just before, up to the same time of day', async () => {
    at(NOON - HOUR, 'sam');
    at(NOON - 6 * DAY, 'sam');
    at(NOON - 7 * DAY, 'sam', 5 * MIN);
    // A week ago, but later in the day than now.
    at(NOON - 7 * DAY + HOUR, 'sam', 9 * MIN);
    at(NOON - 13 * DAY, 'kim', 7 * MIN);
    at(NOON - 14 * DAY, 'kim', 100 * MIN);
    const r = await overview('7d');
    expect(r.totals).toMatchObject({ roomMs: 2 * MIN, started: 2 });
    expect(r.previous).toMatchObject({ roomMs: 12 * MIN, started: 2 });
    expect(r.people.map((p) => p.username)).toEqual(['sam']);
    expect(r.days.map((d) => [d.day, d.roomMs])).toEqual([['2026-12-10', MIN], ...['11', '12', '13', '14', '15'].map((d) => [`2026-12-${d}`, 0]), ['2026-12-16', MIN]]);
    // Not if that long ago has been cleaned up.
    expect((await overview('7d', 'UTC', 14)).previous).not.toBeNull();
    expect((await overview('7d', 'UTC', 13)).previous).toBeNull();
    expect((await overview('30d', 'UTC', 0)).previous).not.toBeNull();
    const ever = await overview('all');
    expect(ever.previous).toBeNull();
    expect(ever.days).toHaveLength(15);
    expect(ever.totals.roomMs).toBe(123 * MIN);
  });

  it('nothing yet', async () => {
    const r = await overview('all');
    expect(r).toMatchObject({ people: [], games: [], days: [{ day: '2026-12-16', roomMs: 0 }], totals: { roomMs: 0, started: 0 } });
    expect(r.hours.flat().every((v) => v === 0)).toBe(true);
  });

  it('isn’t stretched by a server that once had the wrong clock', async () => {
    at(0, 'sam');
    at(NOON - 2 * DAY, 'sam');
    const r = await overview('all', 'America/New_York', 0);
    expect(r.days).toHaveLength(3);
    expect(r.totals).toMatchObject({ roomMs: MIN, started: 1 });
    // Still wrong.
    expect((await usageOverview(db, 'all', 'UTC', 0, HOUR)).days).toHaveLength(1);
  });

  it('puts days and hours in the viewer’s time zone', async () => {
    at(Date.UTC(2026, 11, 14, 18, 15), 'sam'); // Monday
    const cell = async (zone: string) => {
      const r = await overview('7d', zone);
      const d = r.hours.findIndex((row) => row.some(Boolean));
      return [r.zone, d, r.hours[d].findIndex(Boolean), r.days.find((x) => x.roomMs)!.day];
    };
    expect(await cell('UTC')).toEqual(['UTC', 0, 18, '2026-12-14']);
    // Midnight exactly, thanks to the quarters: 5 h 45 min ahead.
    expect(await cell('Asia/Kathmandu')).toEqual(['Asia/Kathmandu', 1, 0, '2026-12-15']);
    expect(await cell('America/New_York')).toEqual(['America/New_York', 0, 13, '2026-12-14']);
    expect(await cell('Not/AZone')).toEqual(['UTC', 0, 18, '2026-12-14']);
  });

  it('knows when the clocks change', () => {
    const { offset } = zoneClock('Europe/Berlin');
    const change = Date.UTC(2026, 2, 29, 1);
    expect([offset(change - SLOT_MS), offset(change), offset(change + DAY)]).toEqual([HOUR, 2 * HOUR, 2 * HOUR]);
  });

  it('most played first', async () => {
    const game = (gameId: string, started: number, playMs: number) => addUsage(db, [], [{ slot: slotOf(NOON), userId: 'sam', gameId, playMs, started, finished: 0 }], started ? [{ slot: slotOf(NOON), gameId, started, finished: 0 }] : []);
    game('chess', 1, 5);
    game('poker', 2, 1);
    game('bingo', 1, 9);
    game('ludo', 1, 5);
    game('hearts', 0, 5);
    addUsage(db, [], [], [{ slot: slotOf(NOON), gameId: 'yacht', started: 0, finished: 1 }]);
    expect((await overview('7d')).games.map((g) => g.id)).toEqual(['poker', 'bingo', 'chess', 'ludo', 'hearts', 'yacht']);
    expect((await usageDetail(db, { id: 'sam', username: 'sam' }, '7d', 'UTC', 365, NOON)).games.map((g) => g.id)).toEqual(['poker', 'bingo', 'chess', 'ludo', 'hearts']);
    expect((await overview('7d')).people).toMatchObject([{ username: 'sam', roomMs: 0, started: 5 }]);
  });
});
