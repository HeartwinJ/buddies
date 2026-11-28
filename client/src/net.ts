import { io, type Socket } from 'socket.io-client';
import { useSyncExternalStore } from 'react';
import type { Ack, ChatMessage, ClientToServer, PointerMsg, PointerRelay, RoomView, ServerToClient } from '../../shared/protocol.ts';
import { play } from './sound.ts';

// ---------- identity (no accounts: a random secret token + nickname in localStorage) ----------

function storageGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function storageSet(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode etc. */
  }
}

function randomToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

let token = storageGet('buddies.token');
if (!token) {
  token = randomToken();
  storageSet('buddies.token', token);
}
export const TOKEN = token;

export function getName(): string {
  return storageGet('buddies.name') ?? '';
}
export function setName(name: string) {
  storageSet('buddies.name', name.trim());
}

/** Code of the last room we were in (offered as "Rejoin" on the home page). */
export function getLastRoom(): string | null {
  const c = storageGet('buddies.lastRoom');
  return c && /^[A-Z0-9]{4}$/.test(c) ? c : null;
}
function setLastRoom(code: string | null) {
  try {
    if (code) localStorage.setItem('buddies.lastRoom', code);
    else localStorage.removeItem('buddies.lastRoom');
  } catch {
    /* ignore */
  }
}

/** Whether a room code still exists on the server. */
export async function roomExists(code: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/rooms/${encodeURIComponent(code)}`);
    if (!res.ok) return false;
    return !!((await res.json()) as { exists?: boolean }).exists;
  } catch {
    return false;
  }
}

// ---------- socket + store ----------

export const socket: Socket<ServerToClient, ClientToServer> = io({ autoConnect: true });

export interface NetState {
  connected: boolean;
  room: RoomView | null;
  chat: ChatMessage[];
  kicked: boolean;
  /** Bumped each time the chat history arrives (on every join / rejoin), so the UI can mark it as read. */
  historyRev: number;
}

let state: NetState = { connected: false, room: null, chat: [], kicked: false, historyRev: 0 };
const listeners = new Set<() => void>();
function set(patch: Partial<NetState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export function useNet(): NetState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

/** Code of the room we want to be in; re-joined automatically after reconnects. */
let wantedRoom: string | null = null;

socket.on('connect', () => {
  set({ connected: true });
  if (wantedRoom) void joinRoom(wantedRoom);
});
socket.on('disconnect', () => set({ connected: false }));
/** Estimated (server clock − local clock) in ms, from the `now` stamp on room updates. */
let clockOffset = 0;
socket.on('room:state', (room) => {
  if (typeof room.now === 'number') {
    const sample = room.now - Date.now();
    // Smooth, but jump straight to the first sample. Network latency biases this slightly low (by ~½ RTT).
    clockOffset = clockOffset === 0 ? sample : clockOffset * 0.8 + sample * 0.2;
  }
  set({ room });
});

/** The server's current time (epoch ms) — use for countdowns against deadlines stored in game state. */
export function serverNow(): number {
  return Date.now() + clockOffset;
}
socket.on('chat:history', (chat) => set({ chat, historyRev: state.historyRev + 1 }));
socket.on('chat:message', (msg) => {
  set({ chat: [...state.chat, msg].slice(-100) });
  if (msg.from && msg.from !== state.room?.you) play('chat');
});
socket.on('room:kicked', () => {
  wantedRoom = null;
  setLastRoom(null);
  set({ room: null, chat: [], kicked: true });
});

type GameEventListener = (data: any) => void;
const gameListeners = new Set<GameEventListener>();
socket.on('game:event', (data) => gameListeners.forEach((l) => l(data)));
/** Subscribe to targeted game events (module `events`). Returns an unsubscribe fn. */
export function onGameEvent(fn: GameEventListener): () => void {
  gameListeners.add(fn);
  return () => gameListeners.delete(fn);
}

type PointerListener = (p: PointerRelay) => void;
const pointerListeners = new Set<PointerListener>();
socket.on('pointer:move', (p) => pointerListeners.forEach((l) => l(p)));
/** Subscribe to other players' live pointers (see games/pointer.tsx). Returns an unsubscribe fn. */
export function onPointer(fn: PointerListener): () => void {
  pointerListeners.add(fn);
  return () => pointerListeners.delete(fn);
}
/** Share your pointer. Moves are volatile (droppable); hides are sent reliably. */
export function sendPointer(p: PointerMsg) {
  if (p.pos) socket.volatile.emit('pointer:move', p);
  else socket.emit('pointer:move', p);
}

const TIMEOUT = { ok: false as const, error: 'Server did not respond' };

export function createRoom(): Promise<Ack<{ code: string }>> {
  return new Promise((resolve) => {
    socket.timeout(8000).emit('room:create', { name: getName(), token: TOKEN }, (err, r) => {
      if (!err && r.ok) {
        wantedRoom = r.code;
        setLastRoom(r.code);
      }
      resolve(err ? TIMEOUT : r);
    });
  });
}

export function joinRoom(code: string): Promise<Ack> {
  wantedRoom = code.toUpperCase();
  set({ kicked: false });
  return new Promise((resolve) => {
    const joining = wantedRoom!;
    socket.timeout(8000).emit('room:join', { code: joining, name: getName(), token: TOKEN }, (err, r) => {
      if (!err && r.ok) setLastRoom(joining);
      resolve(err ? TIMEOUT : r);
    });
  });
}

export function leaveRoom() {
  wantedRoom = null;
  socket.emit('room:leave');
  set({ room: null, chat: [] });
}

// start/rematch may wait for server-side preparation (e.g. downloading a puzzle image).
function call(event: 'room:start' | 'room:rematch' | 'room:lobby', timeout = 8000): Promise<Ack> {
  return new Promise((resolve) => socket.timeout(timeout).emit(event, (err: unknown, r: Ack) => resolve(err ? TIMEOUT : r)));
}
export const startGame = () => call('room:start', 30_000);
export const rematch = () => call('room:rematch', 30_000);
export const backToLobby = () => call('room:lobby');

export function selectGame(gameId: string, options: Record<string, string | number>): Promise<Ack> {
  return new Promise((resolve) =>
    socket.timeout(8000).emit('room:select', { gameId, options }, (err, r) => resolve(err ? TIMEOUT : r)),
  );
}

export function kick(playerId: string): Promise<Ack> {
  return new Promise((resolve) =>
    socket.timeout(8000).emit('room:kick', { playerId }, (err, r) => resolve(err ? TIMEOUT : r)),
  );
}

/** Send a game action and wait for the server to accept/reject it. */
export function act(action: unknown): Promise<Ack> {
  return new Promise((resolve) =>
    socket.timeout(8000).emit('game:action', action, (err: unknown, r: Ack) => resolve(err ? TIMEOUT : r)),
  );
}

/** Fire-and-forget action (for high-frequency updates like drag moves). */
export function actVolatile(action: unknown) {
  socket.volatile.emit('game:action', action, () => {});
}

/** Change your own nickname in the current room (also remembered for future rooms). */
export function renameSelf(name: string): Promise<Ack<{ name: string }>> {
  return new Promise((resolve) =>
    socket.timeout(8000).emit('room:rename', { name }, (err, r) => {
      if (!err && r.ok) setName(r.name);
      resolve(err ? TIMEOUT : r);
    }),
  );
}

export function sendChat(text: string) {
  socket.emit('chat:send', text);
}
