import type { GameResult, PlayerId } from './games/types.ts';
import type { ChatMode } from './roles.ts';
import type { CallClientToServer, CallServerToClient } from './calls.ts';

export const LIMITS = {
  nameLength: 20,
  chatLength: 300,
  chatHistory: 100,
  maxPlayersPerRoom: 15,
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
  /** Members who help run the room (see roles.ts). */
  coHostIds: PlayerId[];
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
  /** While locked, only people who were already members can come in. */
  locked: boolean;
  chatMode: ChatMode;
  /** Your own chat has been muted by a host. */
  chatMuted: boolean;
  /** Only sent to people who can manage the room. */
  manage?: RoomManageView;
  /** People here without an account, whom you can invite to make one. Only sent to the owner of this server. */
  guests?: PlayerId[];
}

export interface RoomManageView {
  /** With their nickname when they were blocked. */
  blocked: PersonRef[];
  /** Members whose chat is muted. */
  muted: PlayerId[];
  /** Co-hosts who aren't members right now but still hold the role. Only sent to the host, who can take it away. */
  awayCoHosts?: PersonRef[];
}

/** What the host and co-hosts can change about a room. */
export interface RoomSettings {
  locked?: boolean;
  chatMode?: ChatMode;
  /** Voice calls on or off, and whether guests may listen (only on servers that have calls). */
  calls?: boolean;
  callGuests?: boolean;
}

export interface PersonRef {
  id: PlayerId;
  name: string;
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

/** Why a room can't be entered (lets the client show the right screen and stop retrying). */
export type JoinRefusal = 'not-found' | 'blocked' | 'locked' | 'full';

export type Ack<T = {}> = ({ ok: true } & T) | { ok: false; error: string; reason?: JoinRefusal };

export interface ClientToServer extends CallClientToServer {
  'room:create': (p: { name: string; token: string }, ack: (r: Ack<{ code: string }>) => void) => void;
  'room:join': (p: { code: string; name: string; token: string }, ack: (r: Ack) => void) => void;
  'room:leave': () => void;
  'room:select': (p: { gameId: string; options: Record<string, string | number> }, ack: (r: Ack) => void) => void;
  'room:start': (ack: (r: Ack) => void) => void;
  'room:rematch': (ack: (r: Ack) => void) => void;
  'room:lobby': (ack: (r: Ack) => void) => void;
  /** Concede the current 2-player game (seated players only); the other seat wins. */
  'room:resign': (ack: (r: Ack) => void) => void;
  /** Remove someone; with `block` they can't come back until unblocked. */
  'room:kick': (p: { playerId: PlayerId; block?: boolean }, ack: (r: Ack) => void) => void;
  'room:unblock': (p: { playerId: PlayerId }, ack: (r: Ack) => void) => void;
  'room:mute': (p: { playerId: PlayerId; on: boolean }, ack: (r: Ack) => void) => void;
  /** Host only. */
  'room:cohost': (p: { playerId: PlayerId; on: boolean }, ack: (r: Ack) => void) => void;
  /** Host only: hand the room over; the old host becomes a co-host. */
  'room:transfer': (p: { playerId: PlayerId }, ack: (r: Ack) => void) => void;
  'room:settings': (p: RoomSettings, ack: (r: Ack) => void) => void;
  /** End the room for everyone. */
  'room:close': (ack: (r: Ack) => void) => void;
  /** Change your own nickname (same cleaning as join). Broadcasts state + a system chat line. */
  'room:rename': (p: { name: string }, ack: (r: Ack<{ name: string }>) => void) => void;
  /** Sign this socket in to the account the page has just signed in to, with a code from POST /api/account/ticket. */
  'account:attach': (p: { ticket: string }, ack: (r: Ack) => void) => void;
  /** The owner of this server only: ask someone here without an account to make one. */
  'account:offer': (p: { playerId: PlayerId }, ack: (r: Ack) => void) => void;
  'game:action': (action: unknown, ack: (r: Ack) => void) => void;
  'chat:send': (text: string) => void;
  /** Fire-and-forget pointer position (seated players during a game; throttled server-side). */
  'pointer:move': (p: PointerMsg) => void;
}

export interface ServerToClient extends CallServerToClient {
  'room:state': (room: RoomView) => void;
  /** `admin`: by the server's owner, not a host. */
  'room:kicked': (p: { blocked: boolean; admin?: boolean }) => void;
  'room:closed': (p: { admin?: boolean }) => void;
  /** Your account changed, or you've been signed out: ask the server who you are again. */
  'account:changed': () => void;
  /** The owner of this server (`by`, their nickname) asks you to make an account. `token` is an invite's. */
  'account:offered': (p: { by: string; token: string }) => void;
  'game:event': (data: unknown) => void;
  'chat:history': (msgs: ChatMessage[]) => void;
  'chat:message': (msg: ChatMessage) => void;
  'pointer:move': (p: PointerRelay) => void;
}
