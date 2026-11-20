import { createHash } from 'node:crypto';
import type { Server } from 'socket.io';
import type { ChatMessage, ClientToServer, PlayerPublic, RoomStatus, RoomView, ServerToClient } from '../../shared/protocol.ts';
import { LIMITS } from '../../shared/protocol.ts';
import { GAME_BY_ID, defaultOptions } from '../../shared/games/registry.ts';
import type { ActionReturn, GameEvent, GameModule, GameResult, PlayerId } from '../../shared/games/types.ts';
import { isError } from '../../shared/games/types.ts';

type IO = Server<ClientToServer, ServerToClient>;

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const COLORS = ['#e8505b', '#3b82f6', '#22c55e', '#f59e0b', '#a855f7', '#14b8a6', '#ec4899', '#84cc16', '#f97316', '#06b6d4', '#8b5cf6', '#64748b'];

const LOBBY_GRACE_MS = 60_000;
const GAME_GRACE_MS = 5 * 60_000;
const EMPTY_ROOM_MS = 30 * 60_000;
const EMPTY_PERSISTENT_ROOM_MS = 7 * 24 * 60 * 60_000;

export function playerIdFromToken(token: string): PlayerId {
  return createHash('sha256').update(token).digest('base64url').slice(0, 12);
}

export function cleanName(name: unknown): string {
  return String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, LIMITS.nameLength) || 'Player';
}

interface Player extends PlayerPublic {
  sockets: Set<string>;
  leaveTimer?: NodeJS.Timeout;
}

interface ActiveGame {
  module: GameModule;
  state: unknown;
  seats: PlayerId[];
  result: GameResult | null;
}

export class Room {
  hostId: PlayerId = '';
  players = new Map<PlayerId, Player>();
  status: RoomStatus = 'lobby';
  selectedGame: string | null = null;
  options: Record<string, string | number> = {};
  game: ActiveGame | null = null;
  scores: Record<string, Record<PlayerId, number>> = {};
  chat: ChatMessage[] = [];
  private chatSeq = 0;
  private emptyTimer?: NodeJS.Timeout;

  constructor(
    readonly code: string,
    private readonly io: IO,
    private readonly onEmpty: (room: Room) => void,
  ) {}

  get channel() {
    return `room:${this.code}`;
  }
  personal(id: PlayerId) {
    return `p:${this.code}:${id}`;
  }

  // ---------- membership ----------

  addSocket(id: PlayerId, name: string, socketId: string): Player | { error: string } {
    let p = this.players.get(id);
    if (!p) {
      if (this.players.size >= LIMITS.maxPlayersPerRoom) return { error: 'Room is full' };
      const used = new Set([...this.players.values()].map((x) => x.color));
      const color = COLORS.find((c) => !used.has(c)) ?? COLORS[this.players.size % COLORS.length];
      p = { id, name, color, connected: true, sockets: new Set() };
      this.players.set(id, p);
      if (!this.hostId) this.hostId = id;
      this.system(`${name} joined`);
      if (this.game && this.status === 'playing' && this.game.module.meta.joinMidGame && !this.game.seats.includes(id)) {
        this.game.seats.push(id);
        if (this.game.module.playerJoined) this.applyOutcome(id, this.game.module.playerJoined(this.game.state, id));
      }
    } else if (p.name !== name) {
      p.name = name;
    }
    if (p.leaveTimer) clearTimeout(p.leaveTimer);
    p.leaveTimer = undefined;
    p.sockets.add(socketId);
    p.connected = true;
    if (this.emptyTimer) clearTimeout(this.emptyTimer);
    this.emptyTimer = undefined;
    if (!this.players.get(this.hostId)?.connected) this.hostId = id;
    return p;
  }

  removeSocket(id: PlayerId, socketId: string) {
    const p = this.players.get(id);
    if (!p) return;
    p.sockets.delete(socketId);
    if (p.sockets.size > 0) return;
    p.connected = false;
    const seated = this.status !== 'lobby' && this.game?.seats.includes(id);
    p.leaveTimer = setTimeout(() => this.removePlayer(id, `${p.name} disconnected`), seated ? GAME_GRACE_MS : LOBBY_GRACE_MS);
    this.reassignHostIfNeeded();
    this.checkEmpty();
    this.broadcast();
  }

  removePlayer(id: PlayerId, reason: string) {
    const p = this.players.get(id);
    if (!p) return;
    if (p.leaveTimer) clearTimeout(p.leaveTimer);
    for (const sid of p.sockets) {
      const s = this.io.sockets.sockets.get(sid);
      if (!s) continue;
      s.leave(this.channel);
      s.leave(this.personal(id));
      s.data.code = undefined;
    }
    this.players.delete(id);
    this.system(reason);

    if (this.game && this.game.seats.includes(id)) {
      const mod = this.game.module;
      if (mod.meta.joinMidGame) {
        this.game.seats = this.game.seats.filter((s) => s !== id);
        if (mod.playerLeft) this.applyOutcome(id, mod.playerLeft(this.game.state, id), false);
      } else if (this.status === 'playing') {
        this.system(`Game stopped — ${p.name} left`);
        this.toLobby();
      }
    }
    this.reassignHostIfNeeded();
    // Persistent games (jigsaw) keep their room alive while empty; checkEmpty schedules the long expiry.
    if (this.players.size === 0 && !(this.status === 'playing' && this.game?.module.meta.persistent)) {
      this.onEmpty(this);
      return;
    }
    this.checkEmpty();
    this.broadcast();
  }

  private reassignHostIfNeeded() {
    const host = this.players.get(this.hostId);
    if (host?.connected) return;
    const next = [...this.players.values()].find((p) => p.connected) ?? [...this.players.values()][0];
    if (next && next.id !== this.hostId) {
      this.hostId = next.id;
      this.system(`${next.name} is now the host`);
    }
  }

  private checkEmpty() {
    const anyone = [...this.players.values()].some((p) => p.connected);
    if (anyone || this.emptyTimer) return;
    const persistent = this.status === 'playing' && this.game?.module.meta.persistent;
    this.emptyTimer = setTimeout(() => this.onEmpty(this), persistent ? EMPTY_PERSISTENT_ROOM_MS : EMPTY_ROOM_MS);
  }

  dispose() {
    if (this.emptyTimer) clearTimeout(this.emptyTimer);
    for (const p of this.players.values()) if (p.leaveTimer) clearTimeout(p.leaveTimer);
  }

  // ---------- lobby / game control ----------

  select(gameId: string, options: Record<string, string | number>): string | null {
    const mod = GAME_BY_ID[gameId];
    if (!mod) return 'Unknown game';
    if (this.status === 'playing') return 'A game is in progress';
    const opts = defaultOptions(mod.meta);
    for (const o of mod.meta.options ?? []) {
      const v = options?.[o.key];
      if (o.choices.some((c) => c.value === v)) opts[o.key] = v as string | number;
    }
    this.selectedGame = gameId;
    this.options = opts;
    this.broadcast();
    return null;
  }

  start(): string | null {
    const mod = this.selectedGame ? GAME_BY_ID[this.selectedGame] : null;
    if (!mod) return 'Pick a game first';
    if (this.status === 'playing') return 'A game is in progress';
    const present = [...this.players.values()].filter((p) => p.connected).map((p) => p.id);
    if (present.length < mod.meta.minPlayers) return `${mod.meta.name} needs at least ${mod.meta.minPlayers} players`;
    this.begin(mod, present.slice(0, mod.meta.maxPlayers));
    this.system(`Started ${mod.meta.name}`);
    return null;
  }

  rematch(): string | null {
    if (!this.game || this.status !== 'ended') return 'Nothing to rematch';
    const seats = this.game.seats.filter((id) => this.players.has(id));
    if (seats.length < this.game.module.meta.minPlayers) return 'Not enough players';
    this.begin(this.game.module, [...seats.slice(1), seats[0]]);
    return null;
  }

  toLobby() {
    this.status = 'lobby';
    this.game = null;
    this.broadcast();
  }

  private begin(mod: GameModule, seats: PlayerId[]) {
    const state = mod.setup({ players: seats, options: this.options, random: Math.random });
    this.game = { module: mod, state, seats, result: null };
    this.status = 'playing';
    this.checkResult();
    this.broadcast();
  }

  action(id: PlayerId, action: unknown): string | null {
    if (!this.game || this.status !== 'playing') return 'No game in progress';
    let out: ActionReturn<unknown>;
    try {
      out = this.game.module.action(this.game.state, id, action, Math.random);
    } catch (err) {
      console.error(`[${this.code}] action error`, err);
      return 'Server error';
    }
    if (isError(out)) return out.error;
    this.applyOutcome(id, out);
    return null;
  }

  private applyOutcome(actor: PlayerId, out: ActionReturn<unknown>, broadcast = true) {
    if (!this.game || isError(out)) return;
    this.game.state = out.state;
    for (const ev of out.events ?? []) this.emitEvent(actor, ev);
    const ended = this.checkResult();
    if (broadcast && (!out.skipView || ended)) this.broadcast();
  }

  private checkResult(): boolean {
    if (!this.game || this.status !== 'playing') return false;
    const result = this.game.module.result(this.game.state);
    if (!result) return false;
    this.game.result = result;
    this.status = 'ended';
    const gid = this.game.module.meta.id;
    const tally = (this.scores[gid] ??= {});
    if (!result.draw) for (const w of result.winners) tally[w] = (tally[w] ?? 0) + 1;
    return true;
  }

  private emitEvent(actor: PlayerId, ev: GameEvent) {
    if (ev.to === 'all') this.io.to(this.channel).emit('game:event', ev.data);
    else if (ev.to === 'others') this.io.to(this.channel).except(this.personal(actor)).emit('game:event', ev.data);
    else this.io.to(this.personal(ev.to)).emit('game:event', ev.data);
  }

  // ---------- chat ----------

  say(id: PlayerId, text: string) {
    const p = this.players.get(id);
    const clean = String(text ?? '').trim().slice(0, LIMITS.chatLength);
    if (!p || !clean) return;
    this.pushChat({ from: id, name: p.name, text: clean });
  }

  system(text: string) {
    this.pushChat({ from: null, name: '', text });
  }

  private pushChat(m: Omit<ChatMessage, 'id' | 'at'>) {
    const msg: ChatMessage = { ...m, id: ++this.chatSeq, at: Date.now() };
    this.chat.push(msg);
    if (this.chat.length > LIMITS.chatHistory) this.chat.shift();
    this.io.to(this.channel).emit('chat:message', msg);
  }

  // ---------- views ----------

  viewFor(id: PlayerId): RoomView {
    const g = this.game;
    return {
      code: this.code,
      hostId: this.hostId,
      you: id,
      players: [...this.players.values()].map(({ id, name, color, connected }) => ({ id, name, color, connected })),
      status: this.status,
      selectedGame: this.selectedGame,
      options: this.options,
      game: g
        ? {
            id: g.module.meta.id,
            seats: g.seats,
            view: g.module.view(g.state, g.seats.includes(id) ? id : null),
            result: g.result,
          }
        : null,
      scores: this.scores,
    };
  }

  broadcast() {
    for (const p of this.players.values()) {
      if (p.connected) this.io.to(this.personal(p.id)).emit('room:state', this.viewFor(p.id));
    }
  }
}

export class RoomManager {
  rooms = new Map<string, Room>();
  constructor(private readonly io: IO) {}

  create(): Room {
    let code: string;
    do {
      code = Array.from({ length: 4 }, () => CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)]).join('');
    } while (this.rooms.has(code));
    const room = new Room(code, this.io, (r) => this.delete(r));
    this.rooms.set(code, room);
    console.log(`[rooms] created ${code} (${this.rooms.size} active)`);
    return room;
  }

  get(code: string): Room | undefined {
    return this.rooms.get(String(code ?? '').toUpperCase().trim());
  }

  private delete(room: Room) {
    room.dispose();
    this.rooms.delete(room.code);
    console.log(`[rooms] deleted ${room.code} (${this.rooms.size} active)`);
  }
}
