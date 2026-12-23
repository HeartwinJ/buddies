import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { ChatMessage, RoomView } from '../../shared/protocol.ts';

// A fake socket.io client: records handlers registered with `on` and every emit, and lets a test decide
// how (and whether) acks are answered.
type Handler = (...a: any[]) => void;
type AckReply = { err: unknown; r?: unknown } | 'never';
const sock = vi.hoisted(() => {
  const s = {
    handlers: new Map<string, Handler[]>(),
    emitted: [] as { event: string; args: unknown[]; timeout?: number; volatile?: boolean }[],
    /** How the next timeout().emit ack is answered (default: ok). */
    replies: [] as AckReply[],
    fire(event: string, ...args: unknown[]) {
      (s.handlers.get(event) ?? []).forEach((h) => h(...args));
    },
  };
  return s;
});
const playSpy = vi.hoisted(() => vi.fn());

vi.mock('socket.io-client', () => ({
  io: () => {
    const answer = (args: unknown[]) => {
      const ack = args[args.length - 1];
      if (typeof ack !== 'function') return;
      const reply = sock.replies.shift() ?? { err: null, r: { ok: true } };
      if (reply === 'never') return;
      (ack as Handler)(reply.err, reply.r);
    };
    return {
      on: (ev: string, h: Handler) => {
        sock.handlers.set(ev, [...(sock.handlers.get(ev) ?? []), h]);
      },
      emit: (event: string, ...args: unknown[]) => sock.emitted.push({ event, args }),
      volatile: { emit: (event: string, ...args: unknown[]) => sock.emitted.push({ event, args, volatile: true }) },
      timeout: (ms: number) => ({
        emit: (event: string, ...args: unknown[]) => {
          sock.emitted.push({ event, args, timeout: ms });
          answer(args);
        },
      }),
    };
  },
}));
vi.mock('./sound.ts', () => ({ play: playSpy }));

type Net = typeof import('./net.ts');
let net: Net;

async function loadNet(): Promise<Net> {
  vi.resetModules();
  sock.handlers.clear();
  return import('./net.ts');
}

const room = (patch: Partial<RoomView> = {}): RoomView => ({
  code: 'ABCD',
  hostId: 'me',
  coHostIds: [],
  you: 'me',
  players: [],
  status: 'lobby',
  selectedGame: null,
  options: {},
  game: null,
  now: Date.now(),
  scores: {},
  locked: false,
  chatMode: 'everyone',
  chatMuted: false,
  ...patch,
});
const msg = (id: number, from: string | null, text = 'hi'): ChatMessage => ({ id, from, name: from ?? '', text, at: 0 });
const lastEmit = () => sock.emitted[sock.emitted.length - 1];

beforeEach(async () => {
  localStorage.clear();
  sock.emitted.length = 0;
  sock.replies.length = 0;
  playSpy.mockClear();
  net = await loadNet();
});
afterEach(() => vi.unstubAllGlobals());

describe('identity', () => {
  it('creates a 48-hex-char token once and reuses it on reload', async () => {
    expect(net.TOKEN).toMatch(/^[0-9a-f]{48}$/);
    expect(localStorage.getItem('buddies.token')).toBe(net.TOKEN);
    const again = await loadNet();
    expect(again.TOKEN).toBe(net.TOKEN);
  });

  it('getName/setName round-trip and trim', () => {
    expect(net.getName()).toBe('');
    net.setName('  Sam  ');
    expect(net.getName()).toBe('Sam');
    expect(localStorage.getItem('buddies.name')).toBe('Sam');
  });

  it('getLastRoom only accepts a valid 4-char code', () => {
    expect(net.getLastRoom()).toBeNull();
    localStorage.setItem('buddies.lastRoom', 'WXYZ');
    expect(net.getLastRoom()).toBe('WXYZ');
    localStorage.setItem('buddies.lastRoom', 'abcd');
    expect(net.getLastRoom()).toBeNull();
    localStorage.setItem('buddies.lastRoom', 'TOOLONG');
    expect(net.getLastRoom()).toBeNull();
  });

  it('storage failures are swallowed', () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied');
    });
    expect(net.getName()).toBe('');
    expect(() => net.setName('x')).not.toThrow();
    expect(net.getLastRoom()).toBeNull();
    get.mockRestore();
    set.mockRestore();
  });

  it('still gets a fresh token when storage is unavailable at load', async () => {
    const denied = () => {
      throw new Error('denied');
    };
    vi.stubGlobal('localStorage', { getItem: denied, setItem: denied, removeItem: denied });
    const fresh = await loadNet();
    expect(fresh.TOKEN).toMatch(/^[0-9a-f]{48}$/);
    expect(fresh.getName()).toBe('');
    expect(fresh.getLastRoom()).toBeNull();
  });
});

describe('roomExists', () => {
  it('true when the API says so', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ exists: true }) });
    vi.stubGlobal('fetch', fetchMock);
    await expect(net.roomExists('AB/C')).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledWith('/api/rooms/AB%2FC');
  });

  it('false for exists:false, non-OK responses and network errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ exists: false }) }));
    await expect(net.roomExists('ABCD')).resolves.toBe(false);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, json: () => Promise.resolve({ exists: true }) }));
    await expect(net.roomExists('ABCD')).resolves.toBe(false);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    await expect(net.roomExists('ABCD')).resolves.toBe(false);
  });
});

describe('store', () => {
  const useStore = () => renderHook(() => net.useNet());

  it('starts disconnected and empty; connect/disconnect toggle `connected`', () => {
    const { result } = useStore();
    expect(result.current).toEqual({ connected: false, room: null, chat: [], exit: null, historyRev: 0 });
    act(() => sock.fire('connect'));
    expect(result.current.connected).toBe(true);
    act(() => sock.fire('disconnect'));
    expect(result.current.connected).toBe(false);
  });

  it('room:state stores the room', () => {
    const { result } = useStore();
    const r = room();
    act(() => sock.fire('room:state', r));
    expect(result.current.room).toBe(r);
  });

  it('chat:history replaces and chat:message appends (capped at 100)', () => {
    const { result } = useStore();
    const rev = result.current.historyRev;
    act(() => sock.fire('chat:history', [msg(1, 'a'), msg(2, 'b')]));
    expect(result.current.chat.map((m) => m.id)).toEqual([1, 2]);
    expect(result.current.historyRev).toBe(rev + 1); // marks the history as read in RoomPage
    act(() => sock.fire('chat:message', msg(3, 'a')));
    expect(result.current.historyRev).toBe(rev + 1);
    expect(result.current.chat.map((m) => m.id)).toEqual([1, 2, 3]);
    act(() => {
      for (let i = 4; i <= 120; i++) sock.fire('chat:message', msg(i, null));
    });
    expect(result.current.chat).toHaveLength(100);
    expect(result.current.chat[0].id).toBe(21);
    expect(result.current.chat[99].id).toBe(120);
  });

  it('plays the chat sound only for messages from other players', () => {
    useStore();
    act(() => sock.fire('room:state', room({ you: 'me' })));
    act(() => sock.fire('chat:message', msg(1, 'me')));
    act(() => sock.fire('chat:message', msg(2, null)));
    expect(playSpy).not.toHaveBeenCalled();
    act(() => sock.fire('chat:message', msg(3, 'other')));
    expect(playSpy).toHaveBeenCalledWith('chat');
  });

  it.each([
    ['room:kicked', undefined, 'removed'],
    ['room:kicked', { blocked: false }, 'removed'],
    ['room:kicked', { blocked: true }, 'removed-blocked'],
    ['room:kicked', { blocked: false, admin: true }, 'admin-removed'],
    ['room:kicked', { blocked: true, admin: true }, 'admin-blocked'],
    ['room:closed', undefined, 'closed'],
    ['room:closed', {}, 'closed'],
    ['room:closed', { admin: true }, 'admin-closed'],
  ])('%s %o clears the room, chat and last room and says why', async (event, payload, exit) => {
    const { result } = useStore();
    await act(() => net.joinRoom('ABCD'));
    expect(localStorage.getItem('buddies.lastRoom')).toBe('ABCD');
    act(() => {
      sock.fire('room:state', room());
      sock.fire('chat:history', [msg(1, 'x')]);
      sock.fire(event, payload);
    });
    expect(result.current).toMatchObject({ room: null, chat: [], exit });
    expect(localStorage.getItem('buddies.lastRoom')).toBeNull();
    // ...and it does not auto-rejoin on reconnect.
    sock.emitted.length = 0;
    act(() => sock.fire('connect'));
    expect(sock.emitted.find((e) => e.event === 'room:join')).toBeUndefined();
  });

  it('serverNow follows the server clock offset from room:state', () => {
    vi.useFakeTimers({ now: 1_000_000 });
    try {
      act(() => sock.fire('room:state', room({ now: 1_005_000 })));
      expect(net.serverNow()).toBe(1_005_000);
      // Later samples are smoothed (80/20).
      act(() => sock.fire('room:state', room({ now: 1_010_000 })));
      expect(net.serverNow()).toBe(1_000_000 + 5000 * 0.8 + 10_000 * 0.2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('actions', () => {
  it('joinRoom uppercases, sends name+token, stores the last room and clears the exit reason', async () => {
    const { result } = renderHook(() => net.useNet());
    act(() => sock.fire('room:kicked'));
    expect(result.current.exit).toBe('removed');
    net.setName('Sam');
    let r: unknown;
    await act(async () => {
      r = await net.joinRoom('wxyz');
    });
    expect(r).toEqual({ ok: true });
    expect(result.current.exit).toBeNull();
    expect(lastEmit()).toMatchObject({ event: 'room:join', timeout: 8000 });
    expect(lastEmit().args[0]).toEqual({ code: 'WXYZ', name: 'Sam', token: net.TOKEN });
    expect(net.getLastRoom()).toBe('WXYZ');
  });

  it('joinRoom passes server errors through and does not store the room', async () => {
    sock.replies.push({ err: null, r: { ok: false, error: 'Room not found' } });
    await expect(net.joinRoom('NOPE')).resolves.toEqual({ ok: false, error: 'Room not found' });
    expect(net.getLastRoom()).toBeNull();
  });

  it('joinRoom resolves a timeout error when the server does not answer', async () => {
    sock.replies.push({ err: new Error('timeout') });
    await expect(net.joinRoom('ABCD')).resolves.toEqual({ ok: false, error: 'Server did not respond' });
  });

  it('re-joins the wanted room after a reconnect', async () => {
    await net.joinRoom('ABCD');
    sock.emitted.length = 0;
    act(() => sock.fire('connect'));
    expect(sock.emitted.map((e) => e.event)).toEqual(['room:join']);
    expect((sock.emitted[0].args[0] as { code: string }).code).toBe('ABCD');
  });

  it.each([
    ['blocked', null],
    ['not-found', null],
    ['locked', 'ABCD'],
    ['full', 'ABCD'],
  ] as const)('a refused re-join (%s) leaves the room once instead of retrying', async (reason, lastRoom) => {
    const { result } = renderHook(() => net.useNet());
    await act(() => net.joinRoom('ABCD'));
    act(() => sock.fire('room:state', room()));
    sock.replies.push({ err: null, r: { ok: false, error: 'No', reason } });
    await act(async () => sock.fire('connect'));
    expect(result.current).toMatchObject({ room: null, exit: reason });
    expect(net.getLastRoom()).toBe(lastRoom);
    sock.emitted.length = 0;
    act(() => sock.fire('connect'));
    expect(sock.emitted).toEqual([]);
  });

  it('being refused by another room keeps "Rejoin" for the last one', async () => {
    await net.joinRoom('ABCD');
    net.leaveRoom();
    sock.replies.push({ err: null, r: { ok: false, error: 'Room not found', reason: 'not-found' } });
    await net.joinRoom('ABCE');
    expect(net.getLastRoom()).toBe('ABCD');
  });

  it('creating a room clears why you left the last one', async () => {
    const { result } = renderHook(() => net.useNet());
    act(() => sock.fire('room:closed'));
    expect(result.current.exit).toBe('closed');
    sock.replies.push({ err: null, r: { ok: true, code: 'NEWR' } });
    await act(() => net.createRoom());
    expect(result.current.exit).toBeNull();
  });

  it('host controls send their events and map timeouts', async () => {
    const calls: [() => Promise<unknown>, string, unknown[]][] = [
      [() => net.kick('p2', true), 'room:kick', [{ playerId: 'p2', block: true }]],
      [() => net.unblock('p2'), 'room:unblock', [{ playerId: 'p2' }]],
      [() => net.muteChat('p2', true), 'room:mute', [{ playerId: 'p2', on: true }]],
      [() => net.setCoHost('p2', false), 'room:cohost', [{ playerId: 'p2', on: false }]],
      [() => net.makeHost('p2'), 'room:transfer', [{ playerId: 'p2' }]],
      [() => net.updateRoom({ locked: true }), 'room:settings', [{ locked: true }]],
      [() => net.closeRoom(), 'room:close', []],
    ];
    for (const [run, event, args] of calls) {
      await expect(run()).resolves.toEqual({ ok: true });
      expect(lastEmit()).toMatchObject({ event, timeout: 8000 });
      expect(lastEmit().args.slice(0, -1)).toEqual(args);
      sock.replies.push({ err: new Error('t') });
      await expect(run()).resolves.toEqual({ ok: false, error: 'Server did not respond' });
    }
  });

  it('createRoom resolves the code and remembers it', async () => {
    net.setName('Host');
    sock.replies.push({ err: null, r: { ok: true, code: 'NEWR' } });
    await expect(net.createRoom()).resolves.toEqual({ ok: true, code: 'NEWR' });
    expect(lastEmit().args[0]).toEqual({ name: 'Host', token: net.TOKEN });
    expect(net.getLastRoom()).toBe('NEWR');
    // The created room is the one we re-join after reconnecting.
    sock.emitted.length = 0;
    act(() => sock.fire('connect'));
    expect((sock.emitted[0].args[0] as { code: string }).code).toBe('NEWR');
  });

  it('createRoom passes errors and timeouts through', async () => {
    sock.replies.push({ err: null, r: { ok: false, error: 'Too many rooms' } });
    await expect(net.createRoom()).resolves.toEqual({ ok: false, error: 'Too many rooms' });
    sock.replies.push({ err: new Error('timeout') });
    await expect(net.createRoom()).resolves.toEqual({ ok: false, error: 'Server did not respond' });
    expect(net.getLastRoom()).toBeNull();
  });

  it('leaveRoom emits room:leave, clears the store and stops auto-rejoin', async () => {
    const { result } = renderHook(() => net.useNet());
    await act(() => net.joinRoom('ABCD'));
    act(() => {
      sock.fire('room:state', room());
      sock.fire('chat:history', [msg(1, 'x')]);
    });
    act(() => net.leaveRoom());
    expect(lastEmit().event).toBe('room:leave');
    expect(result.current.room).toBeNull();
    expect(result.current.chat).toEqual([]);
    sock.emitted.length = 0;
    act(() => sock.fire('connect'));
    expect(sock.emitted).toHaveLength(0);
  });

  it('start/rematch wait up to 30 s; lobby, select, kick, act wait 8 s', async () => {
    await net.startGame();
    expect(lastEmit()).toMatchObject({ event: 'room:start', timeout: 30_000 });
    await net.rematch();
    expect(lastEmit()).toMatchObject({ event: 'room:rematch', timeout: 30_000 });
    await net.backToLobby();
    expect(lastEmit()).toMatchObject({ event: 'room:lobby', timeout: 8000 });
    await net.selectGame('tictactoe', { a: 1 });
    expect(lastEmit()).toMatchObject({ event: 'room:select', timeout: 8000 });
    expect(lastEmit().args[0]).toEqual({ gameId: 'tictactoe', options: { a: 1 } });
    await net.kick('p2');
    expect(lastEmit().args[0]).toEqual({ playerId: 'p2', block: false });
    await net.act({ cell: 3 });
    expect(lastEmit()).toMatchObject({ event: 'game:action', timeout: 8000 });
    expect(lastEmit().args[0]).toEqual({ cell: 3 });
  });

  it.each(['startGame', 'rematch', 'backToLobby'] as const)('%s maps a timeout to an error ack', async (fn) => {
    sock.replies.push({ err: new Error('timeout') });
    await expect(net[fn]()).resolves.toEqual({ ok: false, error: 'Server did not respond' });
  });

  it('selectGame, kick and act map timeouts too', async () => {
    sock.replies.push({ err: new Error('t') }, { err: new Error('t') }, { err: new Error('t') });
    const TIMEOUT = { ok: false, error: 'Server did not respond' };
    await expect(net.selectGame('x', {})).resolves.toEqual(TIMEOUT);
    await expect(net.kick('x')).resolves.toEqual(TIMEOUT);
    await expect(net.act(1)).resolves.toEqual(TIMEOUT);
  });

  it('renameSelf stores the server-cleaned name on success only', async () => {
    sock.replies.push({ err: null, r: { ok: true, name: 'Clean Name' } });
    await expect(net.renameSelf('  Clean   Name ')).resolves.toEqual({ ok: true, name: 'Clean Name' });
    expect(net.getName()).toBe('Clean Name');
    sock.replies.push({ err: null, r: { ok: false, error: 'Name taken' } });
    await net.renameSelf('Other');
    expect(net.getName()).toBe('Clean Name');
    sock.replies.push({ err: new Error('t') });
    await expect(net.renameSelf('X')).resolves.toEqual({ ok: false, error: 'Server did not respond' });
  });

  it('sendChat, actVolatile and sendPointer emit the right events', () => {
    net.sendChat('yo');
    expect(lastEmit()).toEqual({ event: 'chat:send', args: ['yo'] });
    net.actVolatile({ drag: 1 });
    expect(lastEmit()).toMatchObject({ event: 'game:action', volatile: true });
    net.sendPointer({ s: 'board', pos: [0.5, 0.5] });
    expect(lastEmit()).toMatchObject({ event: 'pointer:move', volatile: true });
    net.sendPointer({ s: 'board', pos: null });
    expect(lastEmit()).toEqual({ event: 'pointer:move', args: [{ s: 'board', pos: null }] });
  });
});

describe('event subscriptions', () => {
  it('onGameEvent delivers game:event until unsubscribed', () => {
    const fn = vi.fn();
    const off = net.onGameEvent(fn);
    sock.fire('game:event', { a: 1 });
    expect(fn).toHaveBeenCalledWith({ a: 1 });
    off();
    sock.fire('game:event', { a: 2 });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('onPointer delivers pointer:move until unsubscribed', () => {
    const fn = vi.fn();
    const off = net.onPointer(fn);
    const p = { p: 'x', s: 'board', pos: [1, 2] };
    sock.fire('pointer:move', p);
    expect(fn).toHaveBeenCalledWith(p);
    off();
    sock.fire('pointer:move', p);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
