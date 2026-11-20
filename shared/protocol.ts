import type { GameResult, PlayerId } from './games/types.ts';

export const LIMITS = {
  nameLength: 20,
  chatLength: 300,
  chatHistory: 100,
  maxPlayersPerRoom: 12,
  /** Minimum gap between relayed pointer moves per player (≈20 Hz; clients send at ≈16 Hz). */
  pointerMinMs: 40,
} as const;

export interface PlayerPublic {
  id: PlayerId;
  name: string;
  color: string;
  connected: boolean;
}

export type RoomStatus = 'lobby' | 'playing' | 'ended';

export interface GameSession {
  id: string;
  /** Seated players in this round's turn order. */
  seats: PlayerId[];
  /** Personalised view produced by the module's view(). */
  view: unknown;
  result: GameResult | null;
}

export interface RoomView {
  code: string;
  hostId: PlayerId;
  you: PlayerId;
  players: PlayerPublic[];
  status: RoomStatus;
  selectedGame: string | null;
  options: Record<string, string | number>;
  game: GameSession | null;
  /** Server clock (epoch ms) when this view was sent; clients derive a clock offset for countdowns. */
  now: number;
  /** Wins per player per game id for this room: scores[gameId][playerId]. */
  scores: Record<string, Record<PlayerId, number>>;
}

export interface ChatMessage {
  id: number;
  from: PlayerId | null; // null = system
  name: string;
  text: string;
  at: number;
}

/**
 * Live pointer sharing (see client/src/games/pointer.tsx). Ephemeral: relayed by the room to the other members,
 * never stored in game state. `s` names the surface (e.g. 'board'); `c` is an optional cell key (the element's
 * `data-ptr` attribute) and then x/y are relative to that cell, otherwise to the surface. `k` is a hovered key the
 * game computes itself (x/y stay relative to the surface). pos=null hides it.
 */
export interface PointerMsg {
  s: string;
  c?: string;
  k?: string;
  pos: [x: number, y: number] | null;
  /** Touch/pen press rather than a hovering mouse. */
  tap?: boolean;
}
export interface PointerRelay extends PointerMsg {
  /** Sender. */
  p: PlayerId;
}

export type Ack<T = {}> = ({ ok: true } & T) | { ok: false; error: string };

export interface ClientToServer {
  'room:create': (p: { name: string; token: string }, ack: (r: Ack<{ code: string }>) => void) => void;
  'room:join': (p: { code: string; name: string; token: string }, ack: (r: Ack) => void) => void;
  'room:leave': () => void;
  'room:select': (p: { gameId: string; options: Record<string, string | number> }, ack: (r: Ack) => void) => void;
  'room:start': (ack: (r: Ack) => void) => void;
  'room:rematch': (ack: (r: Ack) => void) => void;
  'room:lobby': (ack: (r: Ack) => void) => void;
  /** Concede the current 2-player game (seated players only); the other seat wins. */
  'room:resign': (ack: (r: Ack) => void) => void;
  'room:kick': (p: { playerId: PlayerId }, ack: (r: Ack) => void) => void;
  /** Change your own nickname (same cleaning as join). Broadcasts state + a system chat line. */
  'room:rename': (p: { name: string }, ack: (r: Ack<{ name: string }>) => void) => void;
  'game:action': (action: unknown, ack: (r: Ack) => void) => void;
  'chat:send': (text: string) => void;
  /** Fire-and-forget pointer position (seated players during a game; throttled server-side). */
  'pointer:move': (p: PointerMsg) => void;
}

export interface ServerToClient {
  'room:state': (room: RoomView) => void;
  'room:kicked': () => void;
  'game:event': (data: unknown) => void;
  'chat:history': (msgs: ChatMessage[]) => void;
  'chat:message': (msg: ChatMessage) => void;
  'pointer:move': (p: PointerRelay) => void;
}
