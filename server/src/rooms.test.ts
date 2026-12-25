// Unit tests for server/src/rooms.ts (Room + RoomManager), driven through a fake Socket.IO server.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  // rooms.ts -> hooks.ts -> images.ts -> paths.ts reads DATA_DIR at import time: never touch ./data.
  const os = require('node:os') as typeof import('node:os');
  const fs = require('node:fs') as typeof import('node:fs');
  const path = require('node:path') as typeof import('node:path');
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'buddies-rooms-'));
});

import { Room, RoomManager, cleanName, playerIdFromToken, type RoomSnapshot } from './rooms.ts';
import { PREPARE } from './hooks.ts';
import { GAME_BY_ID } from '../../shared/games/registry.ts';
import { LIMITS, type RoomView } from '../../shared/protocol.ts';
import type { GameMeta, GameModule } from '../../shared/games/types.ts';

// ---------- fakes ----------

interface Emit {
  to: string;
  except?: string;
  ev: string;
  data: any;
}

function fakeIO() {
  const emits: Emit[] = [];
  const sockets = new Map<string, { leave: ReturnType<typeof vi.fn>; data: { code?: string } }>();
  const target = (to: string, except?: string): any => ({
    except: (x: string) => target(to, x),
    emit: (ev: string, data: unknown) => {
      emits.push({ to, except, ev, data });
      return true;
    },
  });
  return { io: { to: (t: string) => target(t), sockets: { sockets } } as any, emits, sockets };
}

interface ToyState {
  players: string[];
  moves: number;
  winner?: string;
  draw?: boolean;
  at: number | null;
  ticks: number;
  tickError?: boolean;
  options: Record<string, string | number>;
  previous?: unknown;
  log: string[];
}

const COLORS = ['#e8505b', '#3b82f6', '#22c55e', '#f59e0b', '#a855f7', '#14b8a6', '#ec4899', '#84cc16', '#f97316', '#06b6d4', '#8b5cf6', '#64748b', '#a1662f', '#d946ef', '#15803d'];

/** A controllable game module; registered in GAME_BY_ID under meta.id for the duration of a test. */
function toy(meta: Partial<GameMeta> = {}, extra: Partial<GameModule<ToyState>> = {}): GameModule<ToyState> {
  const mod: GameModule<ToyState> = {
    meta: {
      id: 'toy',
      name: 'Toy',
      description: '',
      icon: '',
      minPlayers: 2,
      maxPlayers: 3,
      options: [
        { key: 'size', label: 'Size', type: 'select', choices: [{ value: 3, label: '3' }, { value: 5, label: '5' }], default: 3 },
        { key: 'word', label: 'Word', type: 'text', default: '', maxLength: 5, pattern: '^[a-z]*$' },
      ],
      ...meta,
    },
    setup: ({ players, options, previous }) => ({ players: [...players], moves: 0, at: null, ticks: 0, options, previous, log: [] }),
    action(s, id, a: any) {
      if (a?.type === 'boom') throw new Error('kaboom');
      if (a?.type === 'bad') return { error: 'Nope' };
      if (a?.type === 'win') s.winner = id;
      if (a?.type === 'draw') s.draw = true;
      if (a?.type === 'timer') s.at = a.at;
      if (a?.type === 'tickError') s.tickError = true;
      s.moves++;
      if (a?.type === 'event') return { state: s, events: [{ to: 'all', data: 'A' }, { to: 'others', data: 'O' }, { to: 'bob', data: 'B' }] };
      if (a?.type === 'quiet') return { state: s, skipView: true };
      return { state: s };
    },
    view: (s, id) => ({ moves: s.moves, me: id }),
    result: (s) => (s.winner ? { winners: [s.winner], summary: 'won' } : s.draw ? { winners: [], draw: true } : null),
    nextTick: (s) => s.at,
    tick(s, now) {
      s.ticks++;
      if (s.tickError) {
        s.at = now + 500;
        return { error: 'not yet' };
      }
      s.at = null;
      return { state: s };
    },
    playerJoined: (s, id) => (s.log.push(`join:${id}`), { state: s }),
    playerLeft: (s, id) => (s.log.push(`left:${id}`), { state: s }),
    playerDisconnected: (s, id) => (s.log.push(`disc:${id}`), { state: s }),
    playerReconnected: (s, id) => (s.log.push(`reco:${id}`), { state: s }),
    ...extra,
  };
  GAME_BY_ID[mod.meta.id] = mod;
  registered.push(mod.meta.id);
  return mod;
}

const registered: string[] = [];
let io: ReturnType<typeof fakeIO>;
let onEmpty: ReturnType<typeof vi.fn<(room: Room) => void>>;
let onStatus: ReturnType<typeof vi.fn<(room: Room) => void>>;

function newRoom(code = 'ABCD') {
  return new Room(code, io.io, { onEmpty, onStatus });
}

/** A room with alice (host), bob and carol connected. */
function roomWith(...names: string[]) {
  const room = newRoom();
  for (const n of names) room.addSocket(n, n[0].toUpperCase() + n.slice(1), `s-${n}`);
  return room;
}

const chatTexts = (room: Room) => room.chat.map((m) => m.text);
const stateFor = (id: string) =>
  io.emits.filter((e) => e.ev === 'room:state' && e.to === `p:ABCD:${id}`).map((e) => e.data as RoomView);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
  io = fakeIO();
  onEmpty = vi.fn();
  onStatus = vi.fn();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  for (const id of registered.splice(0)) {
    delete GAME_BY_ID[id];
    delete PREPARE[id];
  }
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// ---------- helpers ----------

describe('cleanName', () => {
  it('collapses whitespace and trims', () => expect(cleanName('  Al \n  ice ')).toBe('Al ice'));
  it('truncates to LIMITS.nameLength', () => expect(cleanName('x'.repeat(50))).toHaveLength(LIMITS.nameLength));
  it('falls back to Player for empty / missing names', () => {
    expect(cleanName('   ')).toBe('Player');
    expect(cleanName(undefined)).toBe('Player');
    expect(cleanName(null)).toBe('Player');
  });
  it('stringifies numbers, and ignores anything else', () => {
    expect(cleanName(42)).toBe('42');
    expect(cleanName({ toString: 1 })).toBe('Player');
  });
});

describe('playerIdFromToken', () => {
  it('is deterministic, 12 url-safe chars, distinct per token', () => {
    const a = playerIdFromToken('token-aaaaaaaaaaaaaaaa');
    expect(a).toBe(playerIdFromToken('token-aaaaaaaaaaaaaaaa'));
    expect(a).toMatch(/^[A-Za-z0-9_-]{12}$/);
    expect(playerIdFromToken('token-bbbbbbbbbbbbbbbb')).not.toBe(a);
  });
  it('does not reveal the token', () => expect(playerIdFromToken('secret-token-1234')).not.toContain('secret'));
});

// ---------- membership ----------

describe('membership', () => {
  it('first joiner becomes host, gets the first colour and a join message', () => {
    const room = newRoom();
    const p = room.addSocket('alice', 'Alice', 's1');
    expect('error' in p).toBe(false);
    expect(room.hostId).toBe('alice');
    expect(room.players.get('alice')!.color).toBe(COLORS[0]);
    expect(chatTexts(room)).toEqual(['Alice joined']);
    expect(io.emits).toContainEqual(expect.objectContaining({ to: 'room:ABCD', ev: 'chat:message' }));
  });

  it('channel names', () => {
    const room = newRoom();
    expect(room.channel).toBe('room:ABCD');
    expect(room.personal('x')).toBe('p:ABCD:x');
  });

  it('assigns distinct colours up to the room limit, then refuses newcomers', () => {
    const room = newRoom();
    for (let i = 0; i < LIMITS.maxPlayersPerRoom; i++) room.addSocket(`p${i}`, `P${i}`, `s${i}`);
    const colors = [...room.players.values()].map((p) => p.color);
    expect(colors).toEqual(COLORS);
    expect(room.addSocket('late', 'Late', 'sx')).toEqual({ error: 'Room is full', reason: 'full' });
    // An existing member can still add another tab.
    expect('error' in room.addSocket('p3', 'P3', 's-extra')).toBe(false);
  });

  it('reuses a colour freed by a player who left', () => {
    const room = roomWith('alice', 'bob', 'carol');
    room.removePlayer('bob', 'Bob left');
    room.addSocket('dave', 'Dave', 's-d');
    expect(room.players.get('dave')!.color).toBe(COLORS[1]);
  });

  it('rejoining with a different name updates it silently', () => {
    const room = roomWith('alice');
    room.addSocket('alice', 'Alicia', 's2');
    expect(room.players.get('alice')!.name).toBe('Alicia');
    expect(chatTexts(room)).toEqual(['Alice joined']);
  });

  it('multiple sockets: player stays connected until the last one closes', () => {
    const room = roomWith('alice', 'bob');
    room.addSocket('alice', 'Alice', 's-alice-2');
    room.removeSocket('alice', 's-alice');
    expect(room.players.get('alice')!.connected).toBe(true);
    room.removeSocket('alice', 's-alice-2');
    expect(room.players.get('alice')!.connected).toBe(false);
  });

  it('removeSocket / removePlayer ignore unknown players', () => {
    const room = roomWith('alice');
    room.removeSocket('ghost', 'x');
    room.removePlayer('ghost', 'x');
    expect(room.players.size).toBe(1);
  });

  it('a disconnected host keeps the role for the grace period, then it passes on and the lobby seat expires', () => {
    const room = roomWith('alice', 'bob');
    room.removeSocket('alice', 's-alice');
    expect(room.hostId).toBe('alice');
    vi.advanceTimersByTime(59_999);
    expect(room.hostId).toBe('alice');
    expect(room.players.has('alice')).toBe(true);
    vi.advanceTimersByTime(1);
    expect(room.hostId).toBe('bob');
    expect(chatTexts(room).filter((t) => t === 'Bob is now the host')).toHaveLength(1);
    expect(room.players.has('alice')).toBe(false);
    expect(chatTexts(room)).toContain('Alice disconnected');
    expect(stateFor('bob').at(-1)!.hostId).toBe('bob');
  });

  it('reconnecting within the grace period cancels removal and keeps the host role', () => {
    const room = roomWith('alice', 'bob');
    room.removeSocket('alice', 's-alice');
    vi.advanceTimersByTime(30_000);
    room.addSocket('alice', 'Alice', 's-alice-new');
    vi.advanceTimersByTime(120_000);
    expect(room.players.get('alice')!.connected).toBe(true);
    expect(room.hostId).toBe('alice');
    expect(chatTexts(room)).not.toContain('Bob is now the host');
  });

  it('everyone offline: the host is still host when they come back in time', () => {
    const room = roomWith('alice', 'bob');
    room.removeSocket('alice', 's-alice');
    room.removeSocket('bob', 's-bob');
    room.addSocket('bob', 'Bob', 's-b2');
    expect(room.hostId).toBe('alice');
    room.addSocket('alice', 'Alice', 's-a2');
    expect(room.hostId).toBe('alice');
  });

  it('removePlayer detaches the player sockets from the room channels', () => {
    const room = roomWith('alice', 'bob');
    const sock = { leave: vi.fn(), data: { code: 'ABCD' } };
    io.sockets.set('s-bob', sock);
    room.removePlayer('bob', 'Bob was removed');
    expect(sock.leave).toHaveBeenCalledWith('room:ABCD');
    expect(sock.leave).toHaveBeenCalledWith('p:ABCD:bob');
    expect(sock.data.code).toBeUndefined();
    expect(chatTexts(room)).toContain('Bob was removed');
  });

  it('the last player leaving empties the room immediately', () => {
    const room = roomWith('alice');
    room.removePlayer('alice', 'Alice left');
    expect(onEmpty).toHaveBeenCalledWith(room);
  });

  it('a room whose members are all offline expires after the empty timeout', () => {
    const room = newRoom();
    toy({ id: 'toy', joinMidGame: true, minPlayers: 1 });
    room.addSocket('alice', 'Alice', 's1');
    room.select('toy', {});
    // Started game keeps seated players for 5 minutes; empty timer (30 min) is scheduled when the last disconnects.
    return room.start().then(() => {
      room.removeSocket('alice', 's1');
      vi.advanceTimersByTime(5 * 60_000);
      // joinMidGame non-persistent: the seat is dropped; size 0 -> onEmpty right away.
      expect(onEmpty).toHaveBeenCalledTimes(1);
    });
  });

  it('dispose clears all pending timers', () => {
    const room = roomWith('alice', 'bob');
    room.removeSocket('alice', 's-alice');
    room.dispose();
    expect(room.disposed).toBe(true);
    vi.advanceTimersByTime(10 * 60_000);
    expect(room.players.has('alice')).toBe(true);
  });
});

// ---------- roles + moderation ----------

const NOT_ALLOWED = 'Only the host or a co-host can do that';
const HOST_ONLY = 'Only the host can do that';

describe('host succession', () => {
  it('a connected co-host takes over before longer-standing members; the old host is a co-host when back', () => {
    const room = roomWith('alice', 'bob', 'carol', 'dave');
    room.setCoHost('alice', 'dave', true);
    room.removeSocket('alice', 's-alice');
    vi.advanceTimersByTime(60_000);
    expect(room.hostId).toBe('dave');
    room.addSocket('alice', 'Alice', 's-a2');
    expect(room.hostId).toBe('dave');
    expect(room.viewFor('alice')).toMatchObject({ hostId: 'dave', coHostIds: ['alice'] });
  });

  it('skips co-hosts who are away', () => {
    const room = roomWith('alice', 'bob', 'carol');
    room.setCoHost('alice', 'carol', true);
    room.removeSocket('carol', 's-carol');
    room.removePlayer('alice', 'Alice left');
    expect(room.hostId).toBe('bob');
  });

  it('leaving on purpose hands over at once and gives up the role', () => {
    const room = roomWith('alice', 'bob', 'carol');
    room.setCoHost('alice', 'carol', true);
    room.removePlayer('alice', 'Alice left');
    expect(room.hostId).toBe('carol');
    room.addSocket('alice', 'Alice', 's-a2');
    expect(room.coHostIds).toEqual([]);
  });

  it('with nobody connected, the next person in after the grace takes over', async () => {
    toy({ id: 'toy' });
    const room = roomWith('alice', 'bob');
    room.select('toy', {});
    await room.start(); // seats are kept for 5 minutes during a game
    room.removeSocket('bob', 's-bob');
    room.removeSocket('alice', 's-alice');
    vi.advanceTimersByTime(60_000);
    room.addSocket('bob', 'Bob', 's-b2');
    expect(room.hostId).toBe('bob');
    expect(chatTexts(room)).toContain('Bob is now the host');
  });

  it('a host in a game loses the role after the grace but keeps the seat', async () => {
    toy({ id: 'toy' });
    const room = roomWith('alice', 'bob');
    room.select('toy', {});
    await room.start();
    room.removeSocket('alice', 's-alice');
    vi.advanceTimersByTime(60_000);
    expect(room.hostId).toBe('bob');
    expect(room.game!.seats).toContain('alice');
  });

  it('dispose stops the host timer', () => {
    const room = roomWith('alice', 'bob');
    room.removeSocket('alice', 's-alice');
    room.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('co-hosts and transfer', () => {
  it('only the host adds and removes co-hosts; repeats are no-ops', () => {
    const room = roomWith('alice', 'bob', 'carol');
    expect(room.setCoHost('bob', 'carol', true)).toBe(HOST_ONLY);
    expect(room.setCoHost('alice', 'alice', true)).toBe('Cannot change that player');
    expect(room.setCoHost('alice', 'ghost', true)).toBe('Cannot change that player');
    expect(room.setCoHost('alice', 'bob', true)).toBeNull();
    expect(room.setCoHost('alice', 'bob', true)).toBeNull();
    expect(room.setCoHost('bob', 'carol', true)).toBe(HOST_ONLY);
    expect(room.coHostIds).toEqual(['bob']);
    expect(room.setCoHost('alice', 'bob', false)).toBeNull();
    expect(room.coHostIds).toEqual([]);
    expect(chatTexts(room).slice(-2)).toEqual(['Bob is now a co-host', 'Bob is no longer a co-host']);
  });

  it('transfer: host only, to someone who is here; the old host becomes a co-host', () => {
    const room = roomWith('alice', 'bob', 'carol');
    room.setCoHost('alice', 'bob', true);
    expect(room.transferHost('bob', 'bob')).toBe(HOST_ONLY);
    expect(room.transferHost('alice', 'alice')).toBe('Cannot promote that player');
    room.removeSocket('carol', 's-carol');
    expect(room.transferHost('alice', 'carol')).toBe('Carol is away right now');
    expect(room.transferHost('alice', 'bob')).toBeNull();
    expect(room.hostId).toBe('bob');
    expect(room.coHostIds).toEqual(['alice']);
    expect(chatTexts(room)).toContain('Bob is now the host');
  });

  it('becoming host lifts a chat mute (nobody could undo it)', () => {
    const room = roomWith('alice', 'bob');
    room.mute('alice', 'bob', true);
    room.transferHost('alice', 'bob');
    expect(room.viewFor('bob').chatMuted).toBe(false);
  });
});

describe('removing, blocking and muting', () => {
  it('co-hosts act on members only; the host on anyone but themselves', () => {
    const room = roomWith('alice', 'bob', 'carol', 'dave');
    room.setCoHost('alice', 'bob', true);
    room.setCoHost('alice', 'carol', true);
    for (const id of ['alice', 'carol']) {
      expect(room.kick('bob', id)).toBe(NOT_ALLOWED);
      expect(room.kick('bob', id, true)).toBe(NOT_ALLOWED);
      expect(room.mute('bob', id, true)).toBe(NOT_ALLOWED);
    }
    expect(room.kick('bob', 'bob')).toBe('Cannot kick that player');
    expect(room.kick('dave', 'bob')).toBe(NOT_ALLOWED);
    expect(room.unblock('dave', 'x')).toBe(NOT_ALLOWED);
    expect(room.kick('bob', 'dave')).toBeNull();
    expect(room.kick('alice', 'carol')).toBeNull();
    expect([...room.players.keys()]).toEqual(['alice', 'bob']);
  });

  it('a removed person can rejoin, without their co-host role', () => {
    const room = roomWith('alice', 'bob');
    room.setCoHost('alice', 'bob', true);
    room.kick('alice', 'bob');
    expect(io.emits).toContainEqual(expect.objectContaining({ to: 'p:ABCD:bob', ev: 'room:kicked', data: { blocked: false } }));
    expect('error' in room.addSocket('bob', 'Bob', 's-b2')).toBe(false);
    expect(room.coHostIds).toEqual([]);
  });

  it('a blocked person stays out until unblocked', () => {
    const room = roomWith('alice', 'bob');
    room.kick('alice', 'bob', true);
    expect(chatTexts(room)).toContain('Bob was removed and blocked');
    expect(room.addSocket('bob', 'Bob', 's-b2')).toMatchObject({ reason: 'blocked' });
    expect(room.viewFor('alice').manage!.blocked).toEqual([{ id: 'bob', name: 'Bob' }]);
    expect(room.unblock('alice', 'nobody')).toBe('That person isn’t blocked');
    expect(room.unblock('alice', 'bob')).toBeNull();
    expect('error' in room.addSocket('bob', 'Bob', 's-b2')).toBe(false);
  });

  it('a muted person can’t write, even after rejoining, until unmuted', () => {
    const room = roomWith('alice', 'bob');
    expect(room.mute('alice', 'bob', true)).toBeNull();
    expect(room.mute('alice', 'bob', true)).toBeNull();
    room.say('bob', 'one');
    room.removePlayer('bob', 'Bob left');
    room.addSocket('bob', 'Bob', 's-b2');
    room.say('bob', 'two');
    expect(room.viewFor('alice').manage!.muted).toEqual(['bob']);
    expect(room.mute('alice', 'bob', false)).toBeNull();
    room.say('bob', 'three');
    expect(room.chat.filter((m) => m.from === 'bob').map((m) => m.text)).toEqual(['three']);
    expect(chatTexts(room)).toEqual(expect.arrayContaining(['Bob was muted in chat', 'Bob can chat again']));
  });

  it('hosts-only chat lets the host and co-hosts write', () => {
    const room = roomWith('alice', 'bob', 'carol');
    room.setCoHost('alice', 'bob', true);
    expect(room.updateSettings('carol', { chatMode: 'hosts' })).toBe(NOT_ALLOWED);
    expect(room.updateSettings('bob', { chatMode: 'hosts' })).toBeNull();
    for (const id of ['alice', 'bob', 'carol']) room.say(id, `from ${id}`);
    expect(room.chat.filter((m) => m.from).map((m) => m.from)).toEqual(['alice', 'bob']);
    room.updateSettings('alice', { chatMode: 'everyone' });
    room.updateSettings('alice', { chatMode: 'nonsense' });
    room.say('carol', 'hi');
    expect(chatTexts(room).slice(-3)).toEqual(['from bob', 'Alice opened chat to everyone', 'hi']);
  });

  it('a muted person can’t write through their nickname: no rename, join or leave lines', () => {
    const room = roomWith('alice', 'bob');
    room.mute('alice', 'bob', true);
    room.chat.length = 0;
    expect(room.rename('bob', 'you stink')).toBeNull();
    expect(room.players.get('bob')!.name).toBe('you stink');
    room.removePlayer('bob', 'you stink left');
    room.addSocket('bob', 'really badly', 's-b2');
    room.removeSocket('bob', 's-b2');
    vi.advanceTimersByTime(60_000);
    expect(room.players.has('bob')).toBe(false);
    expect(room.chat).toEqual([]);
    // A host's own action is still announced.
    room.addSocket('bob', 'Bob', 's-b3');
    room.kick('alice', 'bob');
    expect(chatTexts(room)).toEqual(['Bob was removed']);
  });

  it('nor through the line about a stopped game', async () => {
    toy({ id: 'toy' });
    const room = roomWith('alice', 'bob');
    room.select('toy', {});
    await room.start();
    room.mute('alice', 'bob', true);
    room.rename('bob', 'rude words');
    room.removePlayer('bob', 'rude words left');
    expect(chatTexts(room).at(-1)).toBe('Game stopped — a player left');
    expect(chatTexts(room).join()).not.toContain('rude');
  });

  it('in hosts-only chat, members’ renames are silent and hosts’ are announced', () => {
    const room = roomWith('alice', 'bob');
    room.updateSettings('alice', { chatMode: 'hosts' });
    room.rename('bob', 'psst');
    room.rename('alice', 'Ally');
    expect(chatTexts(room).at(-1)).toBe('Alice is now Ally');
    expect(chatTexts(room).join()).not.toContain('psst');
  });
});

describe('co-hosts whose seat has expired', () => {
  /** alice hosts; bob and carol are co-hosts, and bob's seat has expired. */
  const away = () => {
    const room = roomWith('alice', 'bob', 'carol', 'dave');
    room.setCoHost('alice', 'bob', true);
    room.setCoHost('alice', 'carol', true);
    room.removeSocket('bob', 's-bob');
    expect(room.viewFor('alice').manage!.awayCoHosts).toEqual([]); // still a member: in the People tab
    vi.advanceTimersByTime(60_000);
    return room;
  };

  it('are listed for the host only', () => {
    const room = away();
    expect(room.viewFor('alice').manage!.awayCoHosts).toEqual([{ id: 'bob', name: 'Bob' }]);
    expect(room.viewFor('alice').coHostIds).toEqual(['carol']);
    expect(room.viewFor('carol').manage).not.toHaveProperty('awayCoHosts');
    expect(room.viewFor('dave')).not.toHaveProperty('manage');
  });

  it('can lose the role while away', () => {
    const room = away();
    expect(room.setCoHost('carol', 'bob', false)).toBe(HOST_ONLY);
    expect(room.setCoHost('alice', 'bob', false)).toBeNull();
    expect(chatTexts(room).at(-1)).toBe('Bob is no longer a co-host');
    room.addSocket('bob', 'Bob', 's-b2');
    expect(room.viewFor('bob').coHostIds).toEqual(['carol']);
    expect(room.viewFor('bob')).not.toHaveProperty('manage');
  });

  it('can be blocked, or removed from a locked room, while away', () => {
    const room = away();
    room.updateSettings('alice', { locked: true });
    expect(room.kick('carol', 'bob', true)).toBe(NOT_ALLOWED);
    expect(room.transferHost('alice', 'bob')).toBe('Bob is away right now');
    expect(room.kick('alice', 'bob')).toBeNull();
    expect(room.addSocket('bob', 'Bob', 's-b2')).toMatchObject({ reason: 'locked' });
    const other = away();
    expect(other.kick('alice', 'bob', true)).toBeNull();
    expect(other.coHostIds).toEqual(['carol']);
    expect(other.addSocket('bob', 'Bob', 's-b2')).toMatchObject({ reason: 'blocked' });
    expect(other.viewFor('alice').manage).toMatchObject({ blocked: [{ id: 'bob', name: 'Bob' }], awayCoHosts: [] });
  });
});

it('a timer callback that throws is contained', () => {
  const room = roomWith('alice', 'bob');
  room.removeSocket('bob', 's-bob');
  vi.spyOn(room, 'removePlayer').mockImplementation(() => {
    throw new Error('boom');
  });
  expect(() => vi.advanceTimersByTime(60_000)).not.toThrow();
  expect(console.error).toHaveBeenCalledWith('[ABCD] timer error', expect.any(Error));
});

describe('blocks that cover an account', () => {
  const join = (room: Room, id: string, account?: string) => room.addSocket(id, id[0].toUpperCase() + id.slice(1), `s-${id}`, account);

  it('put the same person out on every device, and one unblock lets them back', () => {
    const room = newRoom();
    join(room, 'alice');
    join(room, 'bob', 'acc-b');
    join(room, 'bobphone', 'acc-b');
    join(room, 'carol', 'acc-c');
    expect(room.kick('alice', 'bob', true)).toBeNull();
    expect([...room.players.keys()]).toEqual(['alice', 'carol']);
    expect(io.emits.filter((e) => e.ev === 'room:kicked').map((e) => [e.to, e.data.blocked]).sort()).toEqual([
      ['p:ABCD:bob', true],
      ['p:ABCD:bobphone', true],
    ]);
    expect(room.viewFor('alice').manage!.blocked).toEqual([
      { id: 'bob', name: 'Bob' },
      { id: 'bobphone', name: 'Bobphone' },
    ]);
    expect(join(room, 'newbrowser', 'acc-b')).toMatchObject({ reason: 'blocked' });
    expect(room.refusal('newbrowser')).toBeNull();
    room.unblock('alice', 'bob');
    expect(room.refusal('newbrowser', 'acc-b')).toBeNull();
    expect(room.refusal('bobphone')).toMatchObject({ reason: 'blocked' });
  });

  it('just removing someone leaves their other device alone', () => {
    const room = newRoom();
    join(room, 'alice');
    join(room, 'bob', 'acc-b');
    join(room, 'bobphone', 'acc-b');
    room.kick('alice', 'bob');
    expect(room.players.has('bobphone')).toBe(true);
    expect(room.refusal('bob', 'acc-b')).toBeNull();
  });

  it('a co-host can’t reach the host by blocking the host’s other device', () => {
    const room = newRoom();
    join(room, 'alice', 'acc-a');
    join(room, 'bob');
    join(room, 'alicephone', 'acc-a');
    room.setCoHost('alice', 'bob', true);
    expect(room.kick('bob', 'alicephone', true)).toBeNull();
    expect(room.players.has('alice')).toBe(true);
    // Only that browser is blocked.
    expect(room.refusal('alicephone', 'acc-a')).toMatchObject({ reason: 'blocked' });
    expect(room.refusal('alicelaptop', 'acc-a')).toBeNull();
  });

  it('blocking your own other device doesn’t block you', () => {
    const room = newRoom();
    join(room, 'alice', 'acc-a');
    join(room, 'alicephone', 'acc-a');
    room.kick('alice', 'alicephone', true);
    expect(room.refusal('alice', 'acc-a')).toBeNull();
    expect(room.refusal('alicelaptop', 'acc-a')).toBeNull();
  });

  it('signing in to a blocked account puts a member out, but never whoever runs the room', () => {
    const room = newRoom();
    join(room, 'alice');
    join(room, 'bob', 'acc-b');
    join(room, 'carol');
    room.kick('alice', 'bob', true);
    room.setAccount('nobody', 'acc-b');
    room.setAccount('alice', 'acc-b');
    expect(room.players.has('alice')).toBe(true);
    expect(room.refusal('alice', 'acc-b')).toBeNull();
    room.setAccount('carol', 'acc-b');
    expect(room.players.has('carol')).toBe(false);
    expect(chatTexts(room).at(-1)).toBe('Carol was removed');
  });

  describe('an admin’s block', () => {
    const setup = () => {
      const room = new RoomManager(io.io).create();
      join(room, 'phone', 'acc-s');
      join(room, 'laptop');
      join(room, 'kim', 'acc-k');
      return room;
    };
    it.each(['host', 'co-host'])('puts out the %s who signs in to that account later, and their role', (role) => {
      const room = setup();
      room.transferHost('phone', role === 'host' ? 'laptop' : 'kim');
      const host = room.hostId;
      if (role === 'co-host') room.setCoHost(host, 'laptop', true);
      room.setCoHost(host, 'kim', true);
      expect(room.removeByAdmin('phone', true)).toBe(true);
      room.setAccount('laptop', 'acc-s');
      expect([...room.players.keys()]).toEqual(['kim']);
      expect([room.hostId, room.coHostIds]).toEqual(['kim', []]);
      expect(room.unblock('laptop', 'phone')).toBe(NOT_ALLOWED);
      expect(room.refusal('laptop')).toMatchObject({ reason: 'blocked' });
      expect(io.emits.filter((e) => e.ev === 'room:kicked').at(-1)!.data).toEqual({ blocked: true, admin: true });
      // The other hosts may undo it.
      expect(room.unblock('kim', 'phone')).toBeNull();
      expect(room.refusal('phone', 'acc-s')).toBeNull();
    });
    it('also when they come back signed in, after a restart', async () => {
      const room = setup();
      room.setCoHost('phone', 'laptop', true);
      room.setCoHost('phone', 'kim', true);
      room.removeByAdmin('phone', true);
      room.select('bingo', {});
      expect(await room.start()).toBeNull();
      const back = new RoomManager(io.io).restore(JSON.parse(JSON.stringify(room.snapshot())))!;
      join(back, 'kim', 'acc-k');
      expect([back.hostId, ...back.coHostIds].sort()).toEqual(['kim', 'laptop']);
      expect(back.refusal('laptop', 'acc-s')).toMatchObject({ reason: 'blocked' });
      expect([back.hostId, ...back.coHostIds]).toEqual(['kim']);
      expect(back.refusal('laptop')).toMatchObject({ reason: 'blocked' });
      room.dispose();
      back.dispose();
    });
    it('covers a host who isn’t back yet, and never hands the room to their other device', () => {
      const room = setup();
      room.setAccount('laptop', 'acc-s');
      room.removeByAdmin('laptop', true);
      expect([...room.players.keys()]).toEqual(['kim']);
      expect(room.chat.map((m) => m.text)).not.toContain('Laptop is now the host');
      const other = setup();
      // As restored from a snapshot: the host's role is there, they aren't.
      other.players.delete('phone');
      other.setAccount('laptop', 'acc-s');
      other.removeByAdmin('laptop', true);
      expect(other.hostId).toBe('kim');
      expect(other.coHostIds).toEqual([]);
    });
  });

  it('a member who dropped off and signed in to a blocked account can’t slip back in', () => {
    const room = newRoom();
    join(room, 'alice');
    join(room, 'bob', 'acc-b');
    join(room, 'carol');
    room.kick('alice', 'bob', true);
    room.removeSocket('carol', 's-carol');
    expect(join(room, 'carol', 'acc-b')).toMatchObject({ reason: 'blocked' });
    expect(join(room, 'carol')).toMatchObject({ connected: true });
  });

  it('works on someone who is away, and on a co-host whose seat has expired', () => {
    const room = newRoom();
    join(room, 'alice');
    join(room, 'bob', 'acc-b');
    join(room, 'carol', 'acc-c');
    room.setCoHost('alice', 'carol', true);
    room.removeSocket('bob', 's-bob');
    room.kick('alice', 'bob', true);
    expect(room.refusal('x', 'acc-b')).toMatchObject({ reason: 'blocked' });
    room.removeSocket('carol', 's-carol');
    vi.advanceTimersByTime(60_000);
    expect(room.players.has('carol')).toBe(false);
    room.kick('alice', 'carol', true);
    expect(room.refusal('x', 'acc-c')).toMatchObject({ reason: 'blocked' });
  });

  it('forgets the account of whoever leaves, times out or comes back signed out', () => {
    const room = newRoom();
    const accounts = (room as unknown as { accounts: Map<string, string> }).accounts;
    join(room, 'alice', 'acc-a');
    join(room, 'bob', 'acc-b');
    join(room, 'carol', 'acc-c');
    join(room, 'dave', 'acc-d');
    room.removeSocket('dave', 's-dave');
    join(room, 'dave');
    room.removePlayer('bob', 'Bob left');
    room.removeSocket('carol', 's-carol');
    vi.advanceTimersByTime(60_000);
    expect([...accounts]).toEqual([['alice', 'acc-a']]);
  });

  it('survives a restart', async () => {
    toy({ persistent: true });
    const room = newRoom();
    join(room, 'alice', 'acc-a');
    join(room, 'bob', 'acc-b');
    join(room, 'carol', 'acc-c');
    join(room, 'dave', 'acc-d');
    room.setCoHost('alice', 'carol', true);
    room.kick('alice', 'bob', true);
    room.select('toy', {});
    await room.start();
    const snap = JSON.parse(JSON.stringify({ ...room.snapshot(), code: 'WXYZ' })) as RoomSnapshot;
    // Of the people who aren't blocked, only who runs the room.
    expect(JSON.stringify(snap)).not.toContain('acc-d');
    const back = new RoomManager(io.io).restore(snap)!;
    expect(back.refusal('x', 'acc-b')).toMatchObject({ reason: 'blocked' });
    back.addSocket('alice', 'Alice', 'a');
    back.kick('alice', 'carol', true);
    expect(back.refusal('x', 'acc-c')).toMatchObject({ reason: 'blocked' });
    room.dispose();
    back.dispose();
  });

  it('saves a block at once, and a manager’s account when they sign in', () => {
    const onSettings = vi.fn();
    const room = new Room('ABCD', io.io, { onEmpty, onSettings });
    join(room, 'alice');
    join(room, 'bob');
    onSettings.mockClear();
    room.setAccount('bob', 'acc-b');
    expect(onSettings).not.toHaveBeenCalled();
    room.setAccount('alice', 'acc-a');
    expect(onSettings).toHaveBeenCalledOnce();
  });
});

describe('lock', () => {
  it('keeps newcomers out; members come back even after their seat timed out or they left', () => {
    const room = roomWith('alice', 'bob', 'carol');
    expect(room.updateSettings('bob', { locked: true })).toBe(NOT_ALLOWED);
    expect(room.updateSettings('alice', { locked: true })).toBeNull();
    expect(room.addSocket('dave', 'Dave', 's-d')).toEqual({ error: 'This room is locked', reason: 'locked' });
    room.removeSocket('bob', 's-bob');
    vi.advanceTimersByTime(60_000);
    room.removePlayer('carol', 'Carol left');
    expect([...room.players.keys()]).toEqual(['alice']);
    expect('error' in room.addSocket('bob', 'Bob', 's-b2')).toBe(false);
    expect('error' in room.addSocket('carol', 'Carol', 's-c2')).toBe(false);
    room.updateSettings('alice', { locked: false });
    expect('error' in room.addSocket('dave', 'Dave', 's-d')).toBe(false);
    expect(chatTexts(room)).toEqual(expect.arrayContaining(['Alice locked the room', 'Alice unlocked the room']));
  });

  it('someone removed while it is locked waits for the unlock, even if unblocked', () => {
    const room = roomWith('alice', 'bob', 'carol');
    room.updateSettings('alice', { locked: true });
    room.kick('alice', 'bob');
    room.kick('alice', 'carol', true);
    room.unblock('alice', 'carol');
    expect(room.addSocket('bob', 'Bob', 's-b2')).toMatchObject({ reason: 'locked' });
    expect(room.addSocket('carol', 'Carol', 's-c2')).toMatchObject({ reason: 'locked' });
    room.updateSettings('alice', { locked: false });
    expect('error' in room.addSocket('bob', 'Bob', 's-b2')).toBe(false);
  });
});

describe('close', () => {
  it('only for people who manage the room; tells everyone and deletes it', () => {
    const room = roomWith('alice', 'bob');
    const sock = { leave: vi.fn(), data: { code: 'ABCD' as string | undefined } };
    io.sockets.set('s-bob', sock);
    expect(room.close('bob')).toBe(NOT_ALLOWED);
    expect(onEmpty).not.toHaveBeenCalled();
    expect(room.close('alice')).toBeNull();
    expect(io.emits).toContainEqual(expect.objectContaining({ to: 'room:ABCD', ev: 'room:closed' }));
    expect(sock.data.code).toBeUndefined();
    expect(onEmpty).toHaveBeenCalledWith(room);
  });
});

// ---------- rename ----------

describe('rename', () => {
  it('rejects non-members', () => expect(roomWith('alice').rename('ghost', 'X')).toBe('Not in this room'));

  it('no-op rename succeeds without a chat line', () => {
    const room = roomWith('alice');
    expect(room.rename('alice', '  Alice ')).toBeNull();
    expect(chatTexts(room)).toEqual(['Alice joined']);
  });

  it('renames with cleaning, announces and broadcasts', () => {
    const room = roomWith('alice');
    io.emits.length = 0;
    expect(room.rename('alice', '  Al   the  Great ')).toBeNull();
    expect(room.players.get('alice')!.name).toBe('Al the Great');
    expect(chatTexts(room)).toContain('Alice is now Al the Great');
    expect(stateFor('alice').at(-1)!.players[0].name).toBe('Al the Great');
  });

  it('is rate limited to one per second', () => {
    const room = roomWith('alice');
    expect(room.rename('alice', 'A1')).toBeNull();
    expect(room.rename('alice', 'A2')).toBe('Slow down a little');
    vi.advanceTimersByTime(1000);
    expect(room.rename('alice', 'A2')).toBeNull();
    expect(room.players.get('alice')!.name).toBe('A2');
  });
});

// ---------- chat ----------

describe('chat', () => {
  it('say trims, truncates and tags the sender', () => {
    const room = roomWith('alice');
    room.say('alice', `  ${'x'.repeat(400)}  `);
    const m = room.chat.at(-1)!;
    expect(m.from).toBe('alice');
    expect(m.name).toBe('Alice');
    expect(m.text).toHaveLength(LIMITS.chatLength);
    expect(m.at).toBe(Date.now());
  });

  it('ignores blank messages and non-members', () => {
    const room = roomWith('alice');
    room.say('alice', '   ');
    room.say('alice', undefined as any);
    room.say('ghost', 'hi');
    expect(room.chat).toHaveLength(1);
  });

  it('keeps only the last LIMITS.chatHistory messages with increasing ids', () => {
    const room = roomWith('alice');
    for (let i = 0; i < LIMITS.chatHistory + 20; i++) room.say('alice', `m${i}`);
    expect(room.chat).toHaveLength(LIMITS.chatHistory);
    expect(room.chat.at(-1)!.text).toBe(`m${LIMITS.chatHistory + 19}`);
    const ids = room.chat.map((m) => m.id);
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('system messages have no sender and go to the room channel', () => {
    const room = roomWith('alice');
    room.system('hello');
    expect(room.chat.at(-1)).toMatchObject({ from: null, name: '', text: 'hello' });
    expect(io.emits.at(-1)).toMatchObject({ to: 'room:ABCD', ev: 'chat:message' });
  });
});

// ---------- select / start ----------

describe('select', () => {
  it('rejects unknown games', () => expect(roomWith('alice').select('nope', {})).toBe('Unknown game'));

  it('fills defaults and keeps only valid option values', () => {
    toy();
    const room = roomWith('alice');
    expect(room.select('toy', { size: 5, word: 'BAD!', junk: 1 } as any)).toBeNull();
    expect(room.selectedGame).toBe('toy');
    expect(room.options).toEqual({ size: 5, word: '' });
    room.select('toy', { size: 4, word: 'abc' });
    expect(room.options).toEqual({ size: 3, word: 'abc' });
    room.select('toy', undefined as any);
    expect(room.options).toEqual({ size: 3, word: '' });
  });

  it('cannot change game while playing', async () => {
    toy();
    const room = roomWith('alice', 'bob');
    room.select('toy', {});
    await room.start();
    expect(room.select('toy', {})).toBe('A game is in progress');
  });
});

describe('start', () => {
  it('needs a selected game', async () => expect(await roomWith('alice').start()).toBe('Pick a game first'));

  it('needs enough connected players', async () => {
    toy();
    const room = roomWith('alice', 'bob');
    room.select('toy', {});
    room.removeSocket('bob', 's-bob');
    expect(await room.start()).toBe('Toy needs at least 2 players');
  });

  it('seats connected players up to maxPlayers, announces and broadcasts personal views', async () => {
    toy({ maxPlayers: 2 });
    const room = roomWith('alice', 'bob', 'carol');
    room.select('toy', { size: 5 });
    io.emits.length = 0;
    expect(await room.start()).toBeNull();
    expect(room.status).toBe('playing');
    expect(room.game!.seats).toEqual(['alice', 'bob']);
    expect((room.game!.state as ToyState).options).toEqual({ size: 5, word: '' });
    expect(chatTexts(room)).toContain('Started Toy');
    expect(onStatus).toHaveBeenCalledWith(room);
    expect(stateFor('alice').at(-1)!.game!.view).toEqual({ moves: 0, me: 'alice' });
    // Spectators get the view for null.
    expect(stateFor('carol').at(-1)!.game!.view).toEqual({ moves: 0, me: null });
    expect(await room.start()).toBe('A game is in progress');
  });

  it('does not seat disconnected members', async () => {
    toy();
    const room = roomWith('alice', 'bob', 'carol');
    room.removeSocket('carol', 's-carol');
    room.select('toy', {});
    await room.start();
    expect(room.game!.seats).toEqual(['alice', 'bob']);
  });

  it('a game that is over at setup ends immediately', async () => {
    toy({}, { result: () => ({ winners: [], draw: true }) });
    const room = roomWith('alice', 'bob');
    room.select('toy', {});
    await room.start();
    expect(room.status).toBe('ended');
  });

  describe('prepare hooks', () => {
    it('passes prepared options to setup and posts the notice, room options unchanged', async () => {
      toy();
      PREPARE.toy = async (o) => ({ options: { ...o, extra: 7 }, notice: 'Using a fallback' });
      const room = roomWith('alice', 'bob');
      room.select('toy', {});
      expect(await room.start()).toBeNull();
      expect((room.game!.state as ToyState).options).toEqual({ size: 3, word: '', extra: 7 });
      expect(room.options).toEqual({ size: 3, word: '' });
      expect(chatTexts(room)).toContain('Using a fallback');
    });

    it('a thrown Error refuses the start with its message', async () => {
      toy();
      PREPARE.toy = async () => {
        throw new Error('That image is gone');
      };
      const room = roomWith('alice', 'bob');
      room.select('toy', {});
      expect(await room.start()).toBe('That image is gone');
      expect(room.status).toBe('lobby');
    });

    it('a non-Error throw gives a generic message', async () => {
      toy();
      PREPARE.toy = async () => {
        throw 'weird';
      };
      const room = roomWith('alice', 'bob');
      room.select('toy', {});
      expect(await room.start()).toBe('Could not prepare the game');
    });

    it('remembers what games used, also in a snapshot, and applies the next options once started', async () => {
      toy({ persistent: true });
      const calls: (readonly string[])[] = [];
      let n = 0;
      PREPARE.toy = async (o, seen) => {
        calls.push([...seen]);
        return { options: o, seen: `p${n++ % 2}`, next: { word: '' } };
      };
      const room = roomWith('alice', 'bob');
      room.select('toy', { word: 'cat' });
      await room.start();
      expect((room.game!.state as ToyState).options.word).toBe('cat');
      expect(room.options).toEqual({ size: 3, word: '' });
      for (let i = 0; i < 2; i++) {
        room.toLobby();
        await room.start();
      }
      expect(calls).toEqual([[], ['p0'], ['p0', 'p1']]);
      expect(room.seen).toEqual(['p1', 'p0']);
      expect(room.snapshot()!.seen).toEqual(['p1', 'p0']);
    });

    function deferred() {
      let resolve!: (v: any) => void;
      const promise = new Promise<any>((r) => (resolve = r));
      return { promise, resolve };
    }

    it('refuses a second start while preparing', async () => {
      toy();
      const d = deferred();
      PREPARE.toy = () => d.promise;
      const room = roomWith('alice', 'bob');
      room.select('toy', {});
      const first = room.start();
      expect(await room.start()).toBe('Already starting…');
      d.resolve({ options: room.options });
      expect(await first).toBeNull();
    });

    it('refuses when the selected game changed while preparing', async () => {
      toy();
      toy({ id: 'toy2', name: 'Toy 2' });
      const d = deferred();
      PREPARE.toy = () => d.promise;
      const room = roomWith('alice', 'bob');
      room.select('toy', {});
      const p = room.start();
      room.select('toy2', {});
      d.resolve({ options: {} });
      expect(await p).toBe('The room changed while starting');
      expect(room.status).toBe('lobby');
    });

    it('refuses when players dropped below the minimum while preparing', async () => {
      toy();
      const d = deferred();
      PREPARE.toy = () => d.promise;
      const room = roomWith('alice', 'bob');
      room.select('toy', {});
      const p = room.start();
      room.removeSocket('bob', 's-bob');
      d.resolve({ options: {} });
      expect(await p).toBe('Toy needs at least 2 players');
    });
  });

  it('runs a real game (tic-tac-toe) end to end and tallies the score', async () => {
    const room = roomWith('alice', 'bob');
    room.select('tictactoe', {});
    await room.start();
    const [x, o] = room.game!.seats;
    for (const [p, cell] of [[x, 0], [o, 3], [x, 1], [o, 4], [x, 2]] as const) {
      expect(room.action(p, { type: 'place', cell })).toBeNull();
    }
    expect(room.status).toBe('ended');
    expect(room.game!.result!.winners).toEqual([x]);
    expect(room.scores.tictactoe).toEqual({ [x]: 1 });
  });
});

// ---------- actions / results / events ----------

describe('action', () => {
  async function playing(meta: Partial<GameMeta> = {}, extra: Partial<GameModule<ToyState>> = {}) {
    toy(meta, extra);
    const room = roomWith('alice', 'bob', 'carol');
    room.select('toy', {});
    await room.start();
    io.emits.length = 0;
    return room;
  }

  it('no game in progress', () => expect(roomWith('alice').action('alice', {})).toBe('No game in progress'));

  it('module errors are returned without changing the revision', async () => {
    const room = await playing();
    const rev = room.revision;
    expect(room.action('alice', { type: 'bad' })).toBe('Nope');
    expect(room.revision).toBe(rev);
  });

  it('a throwing module gives "Server error"', async () => {
    const room = await playing();
    expect(room.action('alice', { type: 'boom' })).toBe('Server error');
  });

  it('a successful action bumps the revision and broadcasts to connected players', async () => {
    const room = await playing();
    const rev = room.revision;
    expect(room.action('alice', { type: 'go' })).toBeNull();
    expect(room.revision).toBe(rev + 1);
    expect(stateFor('bob').at(-1)!.game!.view).toEqual({ moves: 1, me: 'bob' });
  });

  it('skipView actions do not broadcast', async () => {
    const room = await playing();
    room.action('alice', { type: 'quiet' });
    expect(io.emits.filter((e) => e.ev === 'room:state')).toHaveLength(0);
  });

  it('routes events to all / others / one player', async () => {
    const room = await playing();
    room.action('alice', { type: 'event' });
    const evs = io.emits.filter((e) => e.ev === 'game:event');
    expect(evs).toEqual([
      { to: 'room:ABCD', except: undefined, ev: 'game:event', data: 'A' },
      { to: 'room:ABCD', except: 'p:ABCD:alice', ev: 'game:event', data: 'O' },
      { to: 'p:ABCD:bob', except: undefined, ev: 'game:event', data: 'B' },
    ]);
  });

  it('passes the room roles to the module', async () => {
    const seen: unknown[] = [];
    const room = await playing({}, {
      action: (s, _id, _a, _r, ctx) => {
        seen.push(ctx);
        return { state: s };
      },
    });
    room.action('bob', {});
    room.setCoHost('alice', 'bob', true);
    room.action('bob', {});
    expect(seen).toEqual([{ hostId: 'alice', coHostIds: [] }, { hostId: 'alice', coHostIds: ['bob'] }]);
  });

  it('a win ends the game, tallies the score and stops actions', async () => {
    const room = await playing();
    room.action('bob', { type: 'win' });
    expect(room.status).toBe('ended');
    expect(room.scores.toy).toEqual({ bob: 1 });
    expect(onStatus).toHaveBeenCalledTimes(2);
    expect(room.action('bob', { type: 'go' })).toBe('No game in progress');
  });

  it('a draw does not score', async () => {
    const room = await playing();
    room.action('bob', { type: 'draw' });
    expect(room.status).toBe('ended');
    expect(room.scores.toy).toEqual({});
  });

  it('a game ending on a skipView action still broadcasts', async () => {
    const room = await playing({}, {
      action: (s, id) => {
        s.winner = id;
        return { state: s, skipView: true };
      },
    });
    room.action('alice', {});
    expect(stateFor('alice').at(-1)!.status).toBe('ended');
  });
});

describe('resign', () => {
  it('no game in progress', () => expect(roomWith('alice').resign('alice')).toBe('No game in progress'));

  it('only for 2-seat, non-co-op games', async () => {
    toy();
    const room = roomWith('alice', 'bob', 'carol');
    room.select('toy', {});
    await room.start();
    expect(room.resign('alice')).toBe('This game can’t be resigned');

    toy({ id: 'mid', joinMidGame: true });
    const r2 = newRoom('MIDD');
    r2.addSocket('a', 'A', '1');
    r2.addSocket('b', 'B', '2');
    r2.select('mid', {});
    await r2.start();
    expect(r2.resign('a')).toBe('This game can’t be resigned');
  });

  it('spectators cannot resign; a seated player hands the win to the other', async () => {
    toy({ maxPlayers: 2 });
    const room = roomWith('alice', 'bob', 'carol');
    room.select('toy', {});
    await room.start();
    expect(room.resign('carol')).toBe('Only players can resign');
    expect(room.resign('alice')).toBeNull();
    expect(room.status).toBe('ended');
    expect(room.game!.result).toEqual({ winners: ['bob'], summary: 'Alice resigned' });
    expect(room.scores.toy).toEqual({ bob: 1 });
    expect(chatTexts(room)).toContain('Alice resigned');
  });
});

// ---------- rematch / lobby ----------

describe('rematch', () => {
  async function ended(meta: Partial<GameMeta> = {}, names = ['alice', 'bob', 'carol']) {
    toy(meta);
    const room = roomWith(...names);
    room.select('toy', {});
    await room.start();
    room.action(room.game!.seats[0], { type: 'win' });
    return room;
  }

  it('nothing to rematch in the lobby or mid-game', async () => {
    toy();
    const room = roomWith('alice', 'bob');
    expect(await room.rematch()).toBe('Nothing to rematch');
    room.select('toy', {});
    await room.start();
    expect(await room.rematch()).toBe('Nothing to rematch');
  });

  it('rotates the seats and passes the previous state', async () => {
    const room = await ended();
    const prev = room.game!.state;
    expect(await room.rematch()).toBeNull();
    expect(room.status).toBe('playing');
    expect(room.game!.seats).toEqual(['bob', 'carol', 'alice']);
    expect((room.game!.state as ToyState).previous).toBe(prev);
  });

  it('drops players who left and fills free seats with connected spectators', async () => {
    const room = await ended({ maxPlayers: 2 }, ['alice', 'bob', 'carol', 'dave']);
    expect(room.game!.seats).toEqual(['alice', 'bob']);
    room.removeSocket('alice', 's-alice');
    expect(await room.rematch()).toBeNull();
    expect(room.game!.seats).toEqual(['bob', 'carol']);
  });

  it('not enough players', async () => {
    const room = await ended({}, ['alice', 'bob']);
    room.removeSocket('bob', 's-bob');
    expect(await room.rematch()).toBe('Not enough players');
  });

  it('propagates prepare errors', async () => {
    const room = await ended();
    PREPARE.toy = async () => {
      throw new Error('no image');
    };
    expect(await room.rematch()).toBe('no image');
  });

  it('refuses if the room changed while preparing', async () => {
    const room = await ended();
    let resolve!: (v: any) => void;
    PREPARE.toy = () => new Promise((r) => (resolve = r));
    const p = room.rematch();
    room.toLobby();
    resolve({ options: {} });
    expect(await p).toBe('The room changed while starting');
  });
});

describe('toLobby', () => {
  it('drops the game, bumps the revision and notifies', async () => {
    toy();
    const room = roomWith('alice', 'bob');
    room.select('toy', {});
    await room.start();
    const rev = room.revision;
    room.toLobby();
    expect(room.status).toBe('lobby');
    expect(room.game).toBeNull();
    expect(room.revision).toBe(rev + 1);
    expect(onStatus).toHaveBeenLastCalledWith(room);
    expect(room.selectedGame).toBe('toy');
  });

  it('a seated player leaving a running turn game stops it', async () => {
    toy();
    const room = roomWith('alice', 'bob', 'carol');
    room.select('toy', {});
    await room.start();
    room.removePlayer('bob', 'Bob left');
    expect(room.status).toBe('lobby');
    expect(chatTexts(room)).toContain('Game stopped — Bob left');
  });

  it('seated players get the long grace period during a game', async () => {
    toy();
    const room = roomWith('alice', 'bob');
    room.select('toy', {});
    await room.start();
    room.removeSocket('bob', 's-bob');
    vi.advanceTimersByTime(60_000);
    expect(room.status).toBe('playing');
    vi.advanceTimersByTime(4 * 60_000);
    expect(room.status).toBe('lobby');
    expect(room.players.has('bob')).toBe(false);
  });
});

// ---------- timers ----------

describe('game timers (nextTick / tick)', () => {
  async function timed(extra: Partial<GameModule<ToyState>> = {}) {
    toy({}, extra);
    const room = roomWith('alice', 'bob');
    room.select('toy', {});
    await room.start();
    return room;
  }
  const st = (room: Room) => room.game!.state as ToyState;

  it('runs tick at the requested time and broadcasts', async () => {
    const room = await timed();
    room.action('alice', { type: 'timer', at: Date.now() + 1000 });
    io.emits.length = 0;
    vi.advanceTimersByTime(999);
    expect(st(room).ticks).toBe(0);
    vi.advanceTimersByTime(1);
    expect(st(room).ticks).toBe(1);
    expect(stateFor('alice')).toHaveLength(1);
  });

  it('a tick error reschedules from nextTick', async () => {
    const room = await timed();
    room.action('alice', { type: 'tickError' });
    room.action('alice', { type: 'timer', at: Date.now() + 100 });
    vi.advanceTimersByTime(100);
    expect(st(room).ticks).toBe(1);
    vi.advanceTimersByTime(500);
    expect(st(room).ticks).toBe(2);
  });

  it('throwing nextTick / tick are contained', async () => {
    const room = await timed({ nextTick: () => { throw new Error('x'); } });
    expect(room.action('alice', { type: 'go' })).toBeNull();
    expect(vi.getTimerCount()).toBe(0);

    const r2 = await timed({ tick: () => { throw new Error('y'); } });
    r2.action('alice', { type: 'timer', at: Date.now() + 10 });
    vi.advanceTimersByTime(10);
    expect(r2.status).toBe('playing');
  });

  it('non-finite deadlines schedule nothing; far deadlines are capped', async () => {
    const room = await timed();
    room.action('alice', { type: 'timer', at: Infinity });
    expect(vi.getTimerCount()).toBe(0);
    room.action('alice', { type: 'timer', at: Date.now() + 100 * 86_400_000 });
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(2 ** 31 - 1);
    expect(st(room).ticks).toBe(1);
  });

  it('going to the lobby, finishing or disposing cancels the timer', async () => {
    const room = await timed();
    room.action('alice', { type: 'timer', at: Date.now() + 1000 });
    room.toLobby();
    expect(vi.getTimerCount()).toBe(0);

    const r2 = await timed();
    r2.action('alice', { type: 'timer', at: Date.now() + 1000 });
    r2.action('alice', { type: 'win' });
    expect(vi.getTimerCount()).toBe(0);
  });
});

// ---------- join-mid-game ----------

describe('join-mid-game games', () => {
  async function mid(meta: Partial<GameMeta> = {}) {
    toy({ id: 'mid', joinMidGame: true, maxPlayers: 8, ...meta });
    const room = roomWith('alice', 'bob');
    room.select('mid', {});
    await room.start();
    return room;
  }
  const log = (room: Room) => (room.game!.state as ToyState).log;

  it('seats late joiners via playerJoined', async () => {
    const room = await mid();
    room.addSocket('carol', 'Carol', 's-c');
    expect(room.game!.seats).toEqual(['alice', 'bob', 'carol']);
    expect(log(room)).toEqual(['join:carol']);
  });

  it('lateJoiners: watch leaves newcomers as spectators', async () => {
    const room = await mid({ lateJoiners: 'watch' });
    room.addSocket('carol', 'Carol', 's-c');
    expect(room.game!.seats).toEqual(['alice', 'bob']);
    expect(log(room)).toEqual([]);
  });

  it('a leaver is unseated via playerLeft and the game continues', async () => {
    const room = await mid();
    room.removePlayer('bob', 'Bob left');
    expect(room.status).toBe('playing');
    expect(room.game!.seats).toEqual(['alice']);
    expect(log(room)).toEqual(['left:bob']);
  });

  it('disconnect / reconnect hooks run for seated players', async () => {
    const room = await mid();
    room.removeSocket('bob', 's-bob');
    room.addSocket('bob', 'Bob', 's-bob2');
    expect(log(room)).toEqual(['disc:bob', 'reco:bob']);
  });

  it('a member who was offline at the start is seated on return', async () => {
    toy({ id: 'mid', joinMidGame: true, maxPlayers: 8 });
    const room = roomWith('alice', 'bob', 'carol');
    room.removeSocket('carol', 's-carol');
    room.select('mid', {});
    await room.start();
    expect(room.game!.seats).toEqual(['alice', 'bob']);
    room.addSocket('carol', 'Carol', 's-c2');
    expect(room.game!.seats).toContain('carol');
    expect(log(room)).toEqual(['join:carol']);
  });

  it('persistent games keep an empty room alive for 7 days', async () => {
    toy({ id: 'pers', joinMidGame: true, persistent: true, minPlayers: 1 });
    const room = roomWith('alice');
    room.select('pers', {});
    await room.start();
    room.removeSocket('alice', 's-alice');
    vi.advanceTimersByTime(5 * 60_000);
    expect(room.players.size).toBe(0);
    expect(onEmpty).not.toHaveBeenCalled();
    vi.advanceTimersByTime(7 * 24 * 60 * 60_000);
    expect(onEmpty).toHaveBeenCalledWith(room);
  });
});

// ---------- snapshots ----------

describe('snapshot / restore', () => {
  it('no snapshot in the lobby', () => expect(roomWith('alice').snapshot()).toBeNull());

  it('snapshots a running game', async () => {
    toy();
    const room = roomWith('alice', 'bob');
    room.select('toy', { size: 5 });
    await room.start();
    const snap = room.snapshot()!;
    expect(snap).toMatchObject({ v: 1, code: 'ABCD', status: 'playing', selectedGame: 'toy', options: { size: 5, word: '' } });
    expect(snap.game).toMatchObject({ id: 'toy', seats: ['alice', 'bob'], result: null });
    expect(snap.savedAt).toBe(Date.now());
  });

  const snapOf = (over: Partial<RoomSnapshot> & { gameId?: string; seats?: string[] } = {}): RoomSnapshot => ({
    v: 1,
    code: 'WXYZ',
    status: 'playing',
    selectedGame: over.gameId ?? 'toy',
    options: { size: 3 },
    scores: { toy: { alice: 2 } },
    game: { id: over.gameId ?? 'toy', state: { players: [], moves: 4, at: null, ticks: 0, options: {}, log: [] }, seats: over.seats ?? ['alice', 'bob'], result: null },
    savedAt: 0,
    ...over,
  });

  it('restores a turn game with its seats', () => {
    toy();
    const mgr = new RoomManager(io.io);
    const room = mgr.restore(snapOf())!;
    expect(room).toBeTruthy();
    expect(room.status).toBe('playing');
    expect(room.game!.seats).toEqual(['alice', 'bob']);
    expect(room.scores).toEqual({ toy: { alice: 2 } });
    expect(mgr.get('wxyz')).toBe(room);
  });

  it('restores join-mid-game games with empty seats (playerLeft for each)', () => {
    toy({ id: 'mid', joinMidGame: true });
    const room = new RoomManager(io.io).restore(snapOf({ gameId: 'mid' }))!;
    expect(room.game!.seats).toEqual([]);
    expect((room.game!.state as ToyState).log).toEqual(['left:alice', 'left:bob']);
  });

  it('keeps ended status and defaults missing fields', () => {
    toy();
    const snap = snapOf({ status: 'ended' });
    delete (snap as any).options;
    delete (snap as any).scores;
    const room = new RoomManager(io.io).restore(snap)!;
    expect(room.status).toBe('ended');
    expect(room.options).toEqual({});
    expect(room.scores).toEqual({});
  });

  it('keeps roles and moderation, and gives the host time to come back', async () => {
    toy({ id: 'toy', joinMidGame: true });
    const room = roomWith('alice', 'bob', 'carol', 'dave');
    room.select('toy', {});
    await room.start();
    room.setCoHost('alice', 'bob', true);
    room.kick('alice', 'dave', true);
    room.mute('alice', 'carol', true);
    room.updateSettings('alice', { locked: true, chatMode: 'hosts' });
    const snap = JSON.parse(JSON.stringify({ ...room.snapshot(), code: 'WXYZ' })) as RoomSnapshot;

    const back = new RoomManager(io.io).restore(snap)!;
    expect(back.snapshot()!.access).toEqual(room.snapshot()!.access);
    expect(back.addSocket('dave', 'Dave', 'd')).toMatchObject({ reason: 'blocked' });
    expect(back.addSocket('eve', 'Eve', 'e')).toMatchObject({ reason: 'locked' });
    back.addSocket('carol', 'Carol', 'c');
    back.addSocket('bob', 'Bob', 'b');
    expect(back.hostId).toBe('alice');
    expect(back.viewFor('bob').manage).not.toHaveProperty('awayCoHosts');
    expect(back.viewFor('bob')).toMatchObject({ coHostIds: ['bob'], locked: true, chatMode: 'hosts', manage: { blocked: [{ id: 'dave', name: 'Dave' }], muted: ['carol'] } });
    vi.advanceTimersByTime(60_000);
    expect(back.hostId).toBe('bob');
    // The old host never came back after the restart, but the new one still sees who it is.
    expect(back.viewFor('bob').manage!.awayCoHosts).toEqual([{ id: 'alice', name: 'Alice' }]);
    back.addSocket('alice', 'Alice', 'a');
    expect(back.viewFor('alice').coHostIds).toEqual(['alice']);
    back.dispose();
    room.dispose();
  });

  it('a snapshot without a host: the first person in takes over', () => {
    toy();
    const room = new RoomManager(io.io).restore(snapOf({ access: { hostId: '', coHostIds: [], roleNames: [], blocked: [], locked: false, allowed: [], muted: [], chatMode: 'everyone' } }))!;
    room.addSocket('bob', 'Bob', 'b');
    expect(room.hostId).toBe('bob');
  });

  it('snapshots from before host controls load as an open room whose first joiner is host', () => {
    toy();
    const room = new RoomManager(io.io).restore(snapOf())!;
    room.addSocket('bob', 'Bob', 'b');
    expect(room.viewFor('bob')).toMatchObject({ hostId: 'bob', coHostIds: [], locked: false, chatMode: 'everyone', chatMuted: false, manage: { blocked: [], muted: [] } });
    expect(chatTexts(room)).toEqual(['Bob joined']);
  });

  it('rejects bad codes, duplicates, unknown games and versions', () => {
    toy();
    const mgr = new RoomManager(io.io);
    expect(mgr.restore(snapOf({ code: 'bad!' }))).toBeNull();
    expect(mgr.restore(null as any)).toBeNull();
    expect(mgr.restore(snapOf({ gameId: 'nope' }))).toBeNull();
    expect(mgr.restore({ ...snapOf(), v: 2 } as any)).toBeNull();
    expect(mgr.rooms.size).toBe(0);
    expect(mgr.restore(snapOf())).toBeTruthy();
    expect(mgr.restore(snapOf())).toBeNull();
  });

  it('a restored room nobody rejoins expires (30 min, or 7 days for a running persistent game)', () => {
    toy();
    toy({ id: 'pers', joinMidGame: true, persistent: true });
    const mgr = new RoomManager(io.io);
    mgr.onDelete = vi.fn();
    const a = mgr.restore(snapOf())!;
    const b = mgr.restore(snapOf({ code: 'PPPP', gameId: 'pers' }))!;
    vi.advanceTimersByTime(30 * 60_000);
    expect(mgr.rooms.has(a.code)).toBe(false);
    expect(a.disposed).toBe(true);
    expect(mgr.onDelete).toHaveBeenCalledWith(a);
    expect(mgr.rooms.has(b.code)).toBe(true);
    vi.advanceTimersByTime(7 * 24 * 60 * 60_000);
    expect(mgr.rooms.has(b.code)).toBe(false);
  });

  it('restored ticking games resume their timer', () => {
    toy();
    const snap = snapOf();
    (snap.game.state as ToyState).at = Date.now() + 1000;
    const room = new RoomManager(io.io).restore(snap)!;
    vi.advanceTimersByTime(1000);
    expect((room.game!.state as ToyState).ticks).toBe(1);
  });
});

// ---------- RoomManager ----------

describe('RoomManager', () => {
  it('creates unique 4-char codes from the unambiguous alphabet', () => {
    const mgr = new RoomManager(io.io);
    const codes = new Set(Array.from({ length: 50 }, () => mgr.create().code));
    expect(codes.size).toBe(50);
    for (const c of codes) expect(c).toMatch(/^[A-HJ-NP-Z2-9]{4}$/);
  });

  it('retries on a code collision', () => {
    const seq = [0, 0, 0, 0, 0, 0, 0, 0, 0.5, 0.5, 0.5, 0.5];
    vi.spyOn(Math, 'random').mockImplementation(() => seq.shift() ?? 0.1);
    const mgr = new RoomManager(io.io);
    const a = mgr.create();
    const b = mgr.create();
    expect(a.code).toBe('AAAA');
    expect(b.code).not.toBe('AAAA');
  });

  it('get is case-insensitive and tolerant of junk', () => {
    const mgr = new RoomManager(io.io);
    const r = mgr.create();
    expect(mgr.get(` ${r.code.toLowerCase()} `)).toBe(r);
    expect(mgr.get(undefined as any)).toBeUndefined();
  });

  it('deletes and disposes a room when it empties, forwarding onStatus', async () => {
    const mgr = new RoomManager(io.io);
    mgr.onStatus = vi.fn();
    mgr.onDelete = vi.fn();
    const r = mgr.create();
    r.addSocket('alice', 'Alice', 's');
    r.addSocket('bob', 'Bob', 's2');
    r.select('tictactoe', {});
    await r.start();
    expect(mgr.onStatus).toHaveBeenCalledWith(r);
    r.removePlayer('alice', 'x');
    r.removePlayer('bob', 'x');
    expect(mgr.rooms.size).toBe(0);
    expect(r.disposed).toBe(true);
    expect(mgr.onDelete).toHaveBeenCalledWith(r);
  });
});

describe('viewFor', () => {
  it('includes public player info only and the server clock', () => {
    const room = roomWith('alice', 'bob');
    const v = room.viewFor('bob');
    expect(v).toMatchObject({ code: 'ABCD', hostId: 'alice', you: 'bob', status: 'lobby', game: null, now: Date.now() });
    expect(Object.keys(v.players[0]).sort()).toEqual(['color', 'connected', 'id', 'name']);
  });

  it('broadcast skips disconnected players', () => {
    const room = roomWith('alice', 'bob');
    room.removeSocket('bob', 's-bob');
    io.emits.length = 0;
    room.broadcast();
    expect(io.emits.map((e) => e.to)).toEqual(['p:ABCD:alice']);
  });
});
