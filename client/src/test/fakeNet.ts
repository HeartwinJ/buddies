/**
 * A controllable stand-in for client/src/net.ts, for component tests. Use it with:
 *
 *   vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);
 *   import { fakeNet, resetFakeNet } from '../test/fakeNet.ts';
 *
 * `fakeNet.setState({...})` drives what `useNet()` returns (re-rendering subscribers); every action is a
 * `vi.fn` resolving `{ ok: true }` by default — override per test with `mockResolvedValueOnce`.
 */
import { act as reactAct } from '@testing-library/react';
import { useSyncExternalStore } from 'react';
import { vi } from 'vitest';
import type { Ack, ChatMessage, PlayerPublic, RoomView } from '../../../shared/protocol.ts';
import type { RoomExit } from '../net.ts';

export interface FakeNetState {
  connected: boolean;
  room: RoomView | null;
  chat: ChatMessage[];
  exit: RoomExit | null;
  historyRev: number;
}

const initial = (): FakeNetState => ({ connected: true, room: null, chat: [], exit: null, historyRev: 0 });
let state = initial();
const listeners = new Set<() => void>();

const ok = (): Promise<Ack> => Promise.resolve({ ok: true });

/** Spy for socket.timeout(ms).emit(event, ...args, ack); the default handler acks `{ ok: true }`. */
const emitWithAck = vi.fn((_event: string, ...args: unknown[]) => {
  const ack = args[args.length - 1];
  if (typeof ack === 'function') (ack as (err: unknown, r: Ack) => void)(null, { ok: true });
});

function makeActions() {
  return {
    getName: vi.fn(() => ''),
    setName: vi.fn(),
    getLastRoom: vi.fn((): string | null => null),
    roomExists: vi.fn((_code: string) => Promise.resolve(false)),
    createRoom: vi.fn((): Promise<Ack<{ code: string }>> => Promise.resolve({ ok: true, code: 'ABCD' })),
    joinRoom: vi.fn((_code: string) => ok()),
    leaveRoom: vi.fn(),
    startGame: vi.fn(ok),
    rematch: vi.fn(ok),
    backToLobby: vi.fn(ok),
    selectGame: vi.fn((_id: string, _opts: Record<string, string | number>) => ok()),
    offerAccount: vi.fn((_id: string) => ok()),
    kick: vi.fn((_id: string, _block?: boolean) => ok()),
    unblock: vi.fn((_id: string) => ok()),
    muteChat: vi.fn((_id: string, _on: boolean) => ok()),
    setCoHost: vi.fn((_id: string, _on: boolean) => ok()),
    makeHost: vi.fn((_id: string) => ok()),
    updateRoom: vi.fn((_s: object) => ok()),
    closeRoom: vi.fn(ok),
    act: vi.fn((_a: unknown) => ok()),
    actVolatile: vi.fn(),
    renameSelf: vi.fn((name: string): Promise<Ack<{ name: string }>> => Promise.resolve({ ok: true, name })),
    sendChat: vi.fn(),
    sendPointer: vi.fn(),
    onGameEvent: vi.fn((_fn: (d: unknown) => void) => () => {}),
    onPointer: vi.fn((_fn: unknown) => () => {}),
    serverNow: vi.fn(() => Date.now()),
  };
}

export const fakeNet = {
  ...makeActions(),
  emitWithAck,
  get state() {
    return state;
  },
  /** Patch the store (wrapped in act so subscribed components update). */
  setState(patch: Partial<FakeNetState>) {
    reactAct(() => {
      state = { ...state, ...patch };
      listeners.forEach((l) => l());
    });
  },
};

export function resetFakeNet() {
  state = initial();
  Object.assign(fakeNet, makeActions());
  emitWithAck.mockClear();
  emitWithAck.mockImplementation((_event: string, ...args: unknown[]) => {
    const ack = args[args.length - 1];
    if (typeof ack === 'function') (ack as (err: unknown, r: Ack) => void)(null, { ok: true });
  });
}

function useNet(): FakeNetState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

/** What modules under test listen for, kept when mocks are cleared. */
export const socketHandlers: [string, (...a: unknown[]) => void][] = [];

const socket = {
  timeout: vi.fn(() => ({ emit: (...a: [string, ...unknown[]]) => emitWithAck(...a) })),
  emit: vi.fn(),
  volatile: { emit: vi.fn() },
  on: vi.fn((event: string, handler: (...a: unknown[]) => void) => void socketHandlers.push([event, handler])),
  off: vi.fn(),
  /** The connection underneath. */
  io: { on: vi.fn((event: string, handler: (...a: unknown[]) => void) => void socketHandlers.push([`io:${event}`, handler])) },
};

// The module object handed to vi.mock: each export delegates to the current spy on `fakeNet`, so
// resetFakeNet() (which swaps in fresh spies) is picked up without re-mocking.
type Actions = ReturnType<typeof makeActions>;
const delegate = <K extends keyof Actions>(k: K) => ((...a: unknown[]) => (fakeNet[k] as (...x: unknown[]) => unknown)(...a)) as Actions[K];

export const fakeNetModule = {
  TOKEN: 'test-token',
  socket,
  useNet,
  getName: delegate('getName'),
  setName: delegate('setName'),
  getLastRoom: delegate('getLastRoom'),
  roomExists: delegate('roomExists'),
  createRoom: delegate('createRoom'),
  joinRoom: delegate('joinRoom'),
  leaveRoom: delegate('leaveRoom'),
  startGame: delegate('startGame'),
  rematch: delegate('rematch'),
  backToLobby: delegate('backToLobby'),
  selectGame: delegate('selectGame'),
  offerAccount: delegate('offerAccount'),
  kick: delegate('kick'),
  unblock: delegate('unblock'),
  muteChat: delegate('muteChat'),
  setCoHost: delegate('setCoHost'),
  makeHost: delegate('makeHost'),
  updateRoom: delegate('updateRoom'),
  closeRoom: delegate('closeRoom'),
  act: delegate('act'),
  actVolatile: delegate('actVolatile'),
  renameSelf: delegate('renameSelf'),
  sendChat: delegate('sendChat'),
  sendPointer: delegate('sendPointer'),
  onGameEvent: delegate('onGameEvent'),
  onPointer: delegate('onPointer'),
  serverNow: delegate('serverNow'),
};

// ---------- fixtures ----------

const COLORS = ['#e8590c', '#1c7ed6', '#2f9e44', '#ae3ec9', '#f08c00', '#0ca678'];

export function makePlayer(i: number, patch: Partial<PlayerPublic> = {}): PlayerPublic {
  return { id: `p${i}`, name: ['Alice', 'Bob', 'Cara', 'Dan', 'Eve', 'Finn'][i - 1] ?? `P${i}`, color: COLORS[(i - 1) % COLORS.length], connected: true, ...patch };
}

/** A lobby room with Alice (p1, host, you) and Bob (p2). */
export function makeRoom(patch: Partial<RoomView> = {}): RoomView {
  return {
    code: 'ABCD',
    hostId: 'p1',
    coHostIds: [],
    you: 'p1',
    players: [makePlayer(1), makePlayer(2)],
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
  };
}

let nextMsgId = 1;
export function makeMsg(patch: Partial<ChatMessage> = {}): ChatMessage {
  return { id: nextMsgId++, from: 'p2', name: 'Bob', text: 'hello', at: Date.now(), ...patch };
}
