import type { DatabaseSync } from 'node:sqlite';
import { trouble } from '../accounts/trouble.ts';
import type { Calls } from '../calls/calls.ts';
import type { ActiveGame, Room, RoomManager } from '../rooms.ts';
import { GUESTS, addUsage, pruneUsage, slotOf, type GameRow, type PlayRow, type TimeRow } from './store.ts';

/** How often we look at who is where. What happens in between is off by this much at most, either way. */
export const LOOK_MS = 5000;
/** Looks further apart than this (a stalled or suspended server) count as this long: nobody knows what happened. */
const GAP_MS = 3 * LOOK_MS;
const SAVE_MS = 60_000;
/** With the database out of order for long, stop collecting rather than fill up the memory. */
const WAITING_MAX = 20_000;

/**
 * Counts how much rooms, games and calls are used, for the admin page.
 *
 * It doesn't follow anyone coming and going. Every few seconds it looks at who is in a room right now and adds the time
 * since the last look. So there's no session to be left open by a crash or counted twice by a reconnect, and someone in
 * several tabs, rooms or on several devices is one person. Durations come from a clock that only goes forward; the
 * time of day only decides where they're filed.
 *
 * Nothing in here throws, and nothing waits for it: a look is a loop over the rooms, and the database is only written
 * once a minute. If that fails, the amounts wait in memory for the next time.
 */
export class UsageTracker {
  private time = new Map<string, TimeRow>();
  private games = new Map<string, GameRow>();
  private plays = new Map<string, PlayRow>();
  private over = new WeakSet<ActiveGame>();
  private lookedAt: number;
  private timers: NodeJS.Timeout[] = [];

  constructor(
    private readonly db: DatabaseSync,
    private readonly rooms: RoomManager,
    private readonly calls: Pick<Calls, 'view'> | null,
    /** Days that usage is kept (0 = no age limit). */
    readonly days: number,
    private readonly now: () => number = Date.now,
    private readonly elapsed: () => number = () => performance.now(),
  ) {
    this.lookedAt = elapsed();
    rooms.onGame = (room) => this.gameChanged(room);
    this.prune();
  }

  start(): this {
    const every = (ms: number, fn: () => void) => this.timers.push(setInterval(fn, ms).unref());
    every(LOOK_MS, () => this.look());
    every(SAVE_MS, () => this.save());
    every(60 * 60_000, () => this.prune());
    return this;
  }

  /** The server is stopping. */
  stop() {
    this.timers.forEach(clearInterval);
    this.look();
    this.save();
  }

  private prune() {
    try {
      pruneUsage(this.db, this.days, this.now());
    } catch (err) {
      trouble('could not clean up old usage', err);
    }
  }

  // ---------- adding up ----------

  private get full() {
    return this.time.size + this.games.size + this.plays.size >= WAITING_MAX;
  }

  private addTime(userId: string, roomMs: number, callMs: number) {
    const slot = slotOf(this.now());
    const key = `${slot} ${userId}`;
    const r = this.time.get(key) ?? { slot, userId, roomMs: 0, callMs: 0 };
    r.roomMs += roomMs;
    r.callMs += callMs;
    this.time.set(key, r);
  }
  private addGame(userId: string, gameId: string, add: { playMs?: number; started?: number; finished?: number }) {
    const slot = slotOf(this.now());
    const key = `${slot} ${gameId} ${userId}`;
    const r = this.games.get(key) ?? { slot, userId, gameId, playMs: 0, started: 0, finished: 0 };
    r.playMs += add.playMs ?? 0;
    r.started += add.started ?? 0;
    r.finished += add.finished ?? 0;
    this.games.set(key, r);
  }
  private addPlay(gameId: string, what: 'started' | 'finished') {
    const slot = slotOf(this.now());
    const key = `${slot} ${gameId}`;
    const r = this.plays.get(key) ?? { slot, gameId, started: 0, finished: 0 };
    r[what]++;
    this.plays.set(key, r);
  }

  /** Add the time since the last look to everyone who is around. */
  look() {
    const at = this.elapsed();
    const ms = Math.min(GAP_MS, Math.max(0, at - this.lookedAt));
    this.lookedAt = at;
    if (this.full) return;
    try {
      const people = new Map<string, { userId: string; inCall: boolean; gameId: string | null }>();
      for (const room of this.rooms.rooms.values()) {
        const g = room.status === 'playing' ? room.game : null;
        if (g) this.countPlayers(room, g);
        const inCall = new Set(this.calls?.view(room).members.map((m) => m.id));
        for (const p of room.players.values()) {
          if (!p.connected) continue;
          const userId = room.accountIdOf(p.id) ?? GUESTS;
          const key = userId === GUESTS ? `guest ${p.id}` : userId;
          const who = people.get(key) ?? { userId, inCall: false, gameId: null };
          who.inCall ||= inCall.has(p.id);
          if (g?.seats.includes(p.id)) who.gameId ??= g.module.meta.id;
          people.set(key, who);
        }
      }
      for (const { userId, inCall, gameId } of people.values()) {
        this.addTime(userId, ms, inCall ? ms : 0);
        if (gameId) this.addGame(userId, gameId, { playMs: ms });
      }
    } catch (err) {
      trouble('could not count usage', err);
    }
  }

  // ---------- games ----------

  /** A game has begun or ended, or the room went back to the lobby. */
  private gameChanged(room: Room) {
    try {
      const g = room.game;
      if (!g || this.over.has(g) || this.full) return;
      this.countPlayers(room, g);
      if (room.status !== 'ended' || !g.counted) return;
      this.over.add(g);
      const gameId = g.module.meta.id;
      this.addPlay(gameId, 'finished');
      const done = new Set<string>();
      for (const id of g.seats) {
        const who = g.counted[id];
        if (who !== GUESTS && done.has(who)) continue;
        done.add(who);
        this.addGame(who, gameId, { finished: 1 });
      }
      // Nobody needs to know any more.
      g.counted = {};
    } catch (err) {
      trouble('could not count a game', err);
    }
  }

  /**
   * Count a game for whoever has got a seat in it: once for an account, whatever devices it plays on, and once for a
   * guest's device. `counted` remembers who that was, and is saved with the room. So nobody counts again after they
   * leave and come back, sign in or out, change device, or the server restarts; and whoever a game was started for is
   * the one it's finished for.
   */
  private countPlayers(room: Room, g: ActiveGame) {
    if (g.counted === null) return;
    const gameId = g.module.meta.id;
    if (!g.counted) {
      g.counted = {};
      this.addPlay(gameId, 'started');
    }
    for (const id of g.seats) {
      if (id in g.counted) continue;
      const who = room.accountIdOf(id) ?? GUESTS;
      const again = who !== GUESTS && Object.values(g.counted).includes(who);
      g.counted[id] = who;
      room.revision++;
      if (!again) this.addGame(who, gameId, { started: 1 });
    }
  }

  // ---------- saving ----------

  save() {
    if (!this.time.size && !this.games.size && !this.plays.size) return;
    try {
      addUsage(this.db, this.time.values(), this.games.values(), this.plays.values());
      this.time.clear();
      this.games.clear();
      this.plays.clear();
    } catch (err) {
      trouble('could not save usage, trying again in a minute', err);
    }
  }
}
