import { io, type Socket } from 'socket.io-client';
import { useSyncExternalStore } from 'react';
import type { Ack, ChatMessage, ClientToServer, RoomView, ServerToClient } from '../../shared/protocol.ts';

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

// ---------- socket + store ----------

export const socket: Socket<ServerToClient, ClientToServer> = io({ autoConnect: true });

export interface NetState {
  connected: boolean;
  room: RoomView | null;
  chat: ChatMessage[];
  kicked: boolean;
}

let state: NetState = { connected: false, room: null, chat: [], kicked: false };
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
socket.on('room:state', (room) => set({ room }));
socket.on('chat:history', (chat) => set({ chat }));
socket.on('chat:message', (msg) => set({ chat: [...state.chat, msg].slice(-100) }));
socket.on('room:kicked', () => {
  wantedRoom = null;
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

const TIMEOUT = { ok: false as const, error: 'Server did not respond' };

export function createRoom(): Promise<Ack<{ code: string }>> {
  return new Promise((resolve) => {
    socket.timeout(8000).emit('room:create', { name: getName(), token: TOKEN }, (err, r) => {
      if (!err && r.ok) wantedRoom = r.code;
      resolve(err ? TIMEOUT : r);
    });
  });
}

export function joinRoom(code: string): Promise<Ack> {
  wantedRoom = code.toUpperCase();
  set({ kicked: false });
  return new Promise((resolve) => {
    socket.timeout(8000).emit('room:join', { code: wantedRoom!, name: getName(), token: TOKEN }, (err, r) => {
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

export function sendChat(text: string) {
  socket.emit('chat:send', text);
}
