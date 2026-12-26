import { createHash } from 'node:crypto';
import type { Server } from 'socket.io';
import type { PersonRef, ChatMessage, ClientToServer, JoinRefusal, PlayerPublic, PointerMsg, PointerRelay, RoomManageView, RoomSettings, RoomStatus, RoomView, ServerToClient } from '../../shared/protocol.ts';
import { LIMITS } from '../../shared/protocol.ts';
import { GAME_BY_ID, defaultOptions } from '../../shared/games/registry.ts';
import type { ActionReturn, GameEvent, GameModule, GameResult, PlayerId } from '../../shared/games/types.ts';
import { isError, validOptionValue } from '../../shared/games/types.ts';
import { canManage, canModerate, chatRefusal, isCoHost, type ChatMode } from '../../shared/roles.ts';
import { OWNER_ID } from './accounts/users.ts';
import { PREPARE, type PrepareResult } from './hooks.ts';

type IO = Server<ClientToServer, ServerToClient>;

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const COLORS = ['#e8505b', '#3b82f6', '#22c55e', '#f59e0b', '#a855f7', '#14b8a6', '#ec4899', '#84cc16', '#f97316', '#06b6d4', '#8b5cf6', '#64748b', '#a1662f', '#d946ef', '#15803d'];

const LOBBY_GRACE_MS = 60_000;
const GAME_GRACE_MS = 5 * 60_000;
/** How long a host who dropped off (without leaving) keeps the role. */
const HOST_GRACE_MS = 60_000;
const EMPTY_ROOM_MS = 30 * 60_000;
const EMPTY_PERSISTENT_ROOM_MS = 7 * 24 * 60 * 60_000;

export function playerIdFromToken(token: string): PlayerId {
  return createHash('sha256').update(token).digest('base64url').slice(0, 12);
}

export function cleanName(name: unknown): string {
  // Straight from clients: String() on an arbitrary object can throw.
  return (typeof name === 'string' || typeof name === 'number' ? String(name) : '').replace(/\s+/g, ' ').trim().slice(0, LIMITS.nameLength) || 'Player';
}

const POINTER_KEY = /^[\w:.-]{1,40}$/;
const unit = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(1, Math.max(0, v)) * 10000) / 10000 : null);

/** Validates and normalises a client pointer message (see PointerMsg). Returns null if malformed. */
export function cleanPointer(m: unknown): PointerMsg | null {
  if (!m || typeof m !== 'object') return null;
  const { s, c, k, pos, tap } = m as Record<string, unknown>;
  if (typeof s !== 'string' || !POINTER_KEY.test(s)) return null;
  if (c !== undefined && (typeof c !== 'string' || !POINTER_KEY.test(c))) return null;
  if (k !== undefined && (typeof k !== 'string' || !POINTER_KEY.test(k))) return null;
  const out: PointerMsg = { s, pos: null };
  if (c !== undefined) out.c = c;
  if (k !== undefined) out.k = k;
  if (pos !== null) {
    if (!Array.isArray(pos) || pos.length !== 2) return null;
    const x = unit(pos[0]);
    const y = unit(pos[1]);
    if (x === null || y === null) return null;
    out.pos = [x, y];
    if (tap === true) out.tap = true;
  }
  return out;
}

interface Player extends PlayerPublic {
  sockets: Set<string>;
  leaveTimer?: NodeJS.Timeout;
  renamedAt?: number;
}

export interface ActiveGame {
  module: GameModule;
  state: unknown;
  seats: PlayerId[];
  result: GameResult | null;
  /**
   * Who the usage tracker counted each player as (see usage/tracker.ts). Emptied when the game ends. Null for a game
   * that isn't counted, because it was saved before that began. Never sent to anyone.
   */
  counted?: Record<PlayerId, string> | null;
}

/** On-disk form of a room running a `persistent` game (see persist.ts). */
export interface RoomSnapshot {
  v: 1;
  code: string;
  status: RoomStatus;
  selectedGame: string | null;
  options: Record<string, string | number>;
  /** Missing in older snapshots. */
  seen?: string[];
  scores: Record<string, Record<PlayerId, number>>;
  game: { id: string; state: unknown; seats: PlayerId[]; result: GameResult | null; counted?: Record<PlayerId, string> };
  /** Roles and moderation. Missing in snapshots written before host controls existed. */
  access?: RoomAccess;
  /** Missing in older snapshots. */
  openedAt?: number;
  savedAt: number;
}

export interface RoomAccess {
  hostId: PlayerId;
  coHostIds: PlayerId[];
  /** Nicknames of the host and co-hosts, for when they aren't members any more. */
  roleNames: PersonRef[];
  /** `account` is the account they were signed in to. Missing in older snapshots, like `accounts`. */
  blocked: (PersonRef & { account?: string; admin?: boolean })[];
  locked: boolean;
  /** Who may come in while the room is locked. */
  allowed: PlayerId[];
  muted: PlayerId[];
  chatMode: ChatMode;
  /** The accounts of the host and co-hosts, by player id. */
  accounts?: [PlayerId, string][];
  /** Voice calls and guests listening in: on when missing. */
  calls?: boolean;
  callGuests?: boolean;
}

/** left: on purpose · timeout: their seat expired while they were away · removed: by a host. */
type Departure = 'left' | 'timeout' | 'removed';

const REFUSALS: Record<Exclude<JoinRefusal, 'not-found'>, string> = {
  blocked: 'You’ve been blocked from this room',
  locked: 'This room is locked',
  full: 'Room is full',
};

/** The rooms' voice calls, if the server has them (see calls/calls.ts). None of these throw. */
export interface RoomCalls {
  memberGone(room: Room, id: PlayerId): void;
  roomGone(room: Room): void;
  /** A host changed who may be in the call, or in the room. */
  settingsChanged(room: Room): void;
  /** The server's owner ends the call. False if there was none. */
  endAll(room: Room): boolean;
}

export interface RoomHooks {
  calls?: () => RoomCalls | null;
  onEmpty: (room: Room) => void;
  /** Status changed (game began, ended, or went back to the lobby). */
  onStatus?: (room: Room) => void;
  /** A role or moderation setting changed. */
  onSettings?: (room: Room) => void;
}

/** How much a room remembers of what its games used up. */
const MAX_SEEN = 200;

const HOST_ONLY = 'Only the host can do that';
/** For things the host and co-hosts can do. */
export const NOT_ALLOWED = 'Only the host or a co-host can do that';

export class Room {
  /** '' while nobody holds the role; the next person to come in then takes it. */
  hostId: PlayerId = '';
  /** Kept while a co-host is away, even after their seat expires; lost when they leave or are removed. */
  coHostIds: PlayerId[] = [];
  locked = false;
  chatMode: ChatMode = 'everyone';
  calls = true;
  callGuests = true;
  /** `admin`: by the server's owner, so having a role here is no way around it. */
  private blocked = new Map<PlayerId, { name: string; account?: string; admin?: boolean }>();
  /**
   * The account (id) members and away role holders are signed in to, so that a block can cover it. Only for the server:
   * it must never end up in a view, a message or a log line.
   */
  private accounts = new Map<PlayerId, string>();
  private allowed = new Set<PlayerId>();
  private muted = new Set<PlayerId>();
  /** Nicknames of role holders whose seat has expired. */
  private roleNames = new Map<PlayerId, string>();
  players = new Map<PlayerId, Player>();
  status: RoomStatus = 'lobby';
  selectedGame: string | null = null;
  options: Record<string, string | number> = {};
  /** What earlier games here used up, oldest first (PrepareResult.seen), so it isn't dealt again. */
  seen: string[] = [];
  game: ActiveGame | null = null;
  scores: Record<string, Record<PlayerId, number>> = {};
  chat: ChatMessage[] = [];
  /** Bumped on every game state change (lets snapshots skip unchanged rooms). */
  revision = 0;
  openedAt = Date.now();
  private preparing = false;
  private hadHost = false;
  disposed = false;
  private chatSeq = 0;
  private emptyTimer?: NodeJS.Timeout;
  private tickTimer?: NodeJS.Timeout;
  private hostTimer?: NodeJS.Timeout;
  /** Pointer relay throttle per player: when the last move was relayed, and whether it's currently hidden. */
  private pointers = new Map<PlayerId, { movedAt: number; hidden: boolean }>();

  constructor(
    readonly code: string,
    private readonly io: IO,
    private readonly hooks: RoomHooks,
  ) {}

  private onEmpty(room: Room) {
    this.hooks.onEmpty(room);
  }

  get channel() {
    return `room:${this.code}`;
  }
  personal(id: PlayerId) {
    return `p:${this.code}:${id}`;
  }

  // ---------- membership ----------

  /**
   * Why this person can't come in right now, or null. Members always can (another tab, a reconnect), unless they've
   * signed in to a blocked account meanwhile. If an admin blocked that account, this also ends their role and seat.
   */
  refusal(id: PlayerId, account?: string): { error: string; reason: JoinRefusal } | null {
    const refuse = (reason: keyof typeof REFUSALS) => ({ error: REFUSALS[reason], reason });
    if (this.accountBlocked(id, account)) {
      if (this.players.has(id) || canManage(this, id)) this.signedInBlocked(id, account!);
      return refuse('blocked');
    }
    if (this.players.has(id)) return null;
    if (this.blocked.has(id)) return refuse('blocked');
    if (this.locked && !this.allowed.has(id) && !canManage(this, id)) return refuse('locked');
    if (this.players.size >= LIMITS.maxPlayersPerRoom) return refuse('full');
    return null;
  }

  addSocket(id: PlayerId, name: string, socketId: string, account?: string): Player | { error: string; reason: JoinRefusal } {
    const refused = this.refusal(id, account);
    if (refused) return refused;
    let p = this.players.get(id);
    if (!p) {
      const used = new Set([...this.players.values()].map((x) => x.color));
      const color = COLORS.find((c) => !used.has(c)) ?? COLORS[this.players.size % COLORS.length];
      p = { id, name, color, connected: true, sockets: new Set() };
      this.players.set(id, p);
      // A muted person's lines would let them write through their nickname.
      if (!this.muted.has(id)) this.system(`${name} joined`);
    } else if (p.name !== name) {
      p.name = name;
    }
    // Without an account, but with another tab that has one: still that account.
    if (account || !p.sockets.size) this.noteAccount(id, account);
    if (!this.hostId) this.setHost(id);
    else if (this.hostId === id) this.stopHostTimer();
    const wasAway = !p.connected;
    // Join-mid-game games seat newcomers, and members who weren't seated (e.g. offline when the game started),
    // unless the game has late joiners watch (they then stay unseated, i.e. spectators, until the next game).
    let seatedNow = false;
    const seatsLate = this.game?.module.meta.joinMidGame && this.game.module.meta.lateJoiners !== 'watch';
    if (this.game && this.status === 'playing' && seatsLate && !this.game.seats.includes(id)) {
      this.game.seats.push(id);
      seatedNow = true;
      if (this.game.module.playerJoined) this.applyOutcome(id, this.game.module.playerJoined(this.game.state, id));
    }
    if (p.leaveTimer) clearTimeout(p.leaveTimer);
    p.leaveTimer = undefined;
    p.sockets.add(socketId);
    p.connected = true;
    if (wasAway && !seatedNow && this.game && this.status === 'playing' && this.game.seats.includes(id) && this.game.module.playerReconnected) {
      this.applyOutcome(id, this.game.module.playerReconnected(this.game.state, id), false);
    }
    if (this.emptyTimer) clearTimeout(this.emptyTimer);
    this.emptyTimer = undefined;
    return p;
  }

  /** Rename a member. Returns an error string, or null on success (including no-op renames). */
  rename(id: PlayerId, rawName: unknown): string | null {
    const p = this.players.get(id);
    if (!p) return 'Not in this room';
    const name = cleanName(rawName);
    if (name === p.name) return null;
    const now = Date.now();
    if (p.renamedAt && now - p.renamedAt < 1000) return 'Slow down a little';
    p.renamedAt = now;
    const old = p.name;
    p.name = name;
    if (!this.chatRefused(id)) this.system(`${old} is now ${name}`);
    this.broadcast();
    return null;
  }

  removeSocket(id: PlayerId, socketId: string) {
    const p = this.players.get(id);
    if (!p) return;
    p.sockets.delete(socketId);
    if (p.sockets.size > 0) return;
    p.connected = false;
    const seated = this.status !== 'lobby' && this.game?.seats.includes(id);
    if (seated && this.status === 'playing' && this.game?.module.playerDisconnected) {
      this.applyOutcome(id, this.game.module.playerDisconnected(this.game.state, id), false);
    }
    p.leaveTimer = this.after(() => this.removePlayer(id, `${p.name} disconnected`, 'timeout'), seated ? GAME_GRACE_MS : LOBBY_GRACE_MS);
    if (id === this.hostId) this.startHostTimer();
    this.checkEmpty();
    this.broadcast();
  }

  removePlayer(id: PlayerId, reason: string, how: Departure = 'left') {
    const p = this.players.get(id);
    if (!p) return;
    if (p.leaveTimer) clearTimeout(p.leaveTimer);
    this.detach(p);
    this.hooks.calls?.()?.memberGone(this, id);
    this.players.delete(id);
    this.pointers.delete(id);
    if (how === 'timeout' && canManage(this, id)) this.roleNames.set(id, p.name);
    else this.accounts.delete(id);
    if (how !== 'timeout') this.dropCoHost(id);
    if (how === 'removed') this.allowed.delete(id);
    if (how === 'removed' || !this.muted.has(id)) this.system(reason);

    if (this.game && this.game.seats.includes(id)) {
      const mod = this.game.module;
      if (mod.meta.joinMidGame) {
        this.game.seats = this.game.seats.filter((s) => s !== id);
        if (mod.playerLeft) this.applyOutcome(id, mod.playerLeft(this.game.state, id), false);
      } else if (this.status === 'playing') {
        this.system(`Game stopped — ${this.muted.has(id) ? 'a player' : p.name} left`);
        this.toLobby();
      }
    }
    if (id === this.hostId) this.passHost(how === 'timeout');
    else if (how !== 'timeout') this.settingsChanged();
    // Persistent games (jigsaw) keep their room alive while empty; checkEmpty schedules the long expiry.
    if (this.players.size === 0 && !(this.status === 'playing' && this.game?.module.meta.persistent)) {
      this.onEmpty(this);
      return;
    }
    this.checkEmpty();
    this.broadcast();
  }

  // ---------- accounts (optional; see server/src/accounts) ----------

  /** The account (id) someone here is signed in to. For the admin page and usage counts; other players must never learn it. */
  accountIdOf(id: PlayerId): string | undefined {
    return this.accounts.get(id);
  }

  private noteAccount(id: PlayerId, account: string | undefined) {
    if (this.accounts.get(id) === account) return;
    if (account) this.accounts.set(id, account);
    else this.accounts.delete(id);
    if (canManage(this, id)) this.settingsChanged();
  }

  /** For the owner of this server: who here has no account. Nobody else may be told. */
  private guestsFor(id: PlayerId): PlayerId[] | undefined {
    if (this.accounts.get(id) !== OWNER_ID) return undefined;
    return [...this.players.values()].filter((p) => p.connected && !this.accounts.has(p.id)).map((p) => p.id);
  }

  /** Whether `account` is blocked here. Whoever runs the room can't lock themselves out by signing in, unless an admin blocked them. */
  private accountBlocked(id: PlayerId, account: string | undefined): boolean {
    return !!account && [...this.blocked.values()].some((b) => b.account === account && (b.admin || !canManage(this, id)));
  }

  /** Someone turns out to have a blocked account: they're out. After an admin's block this device is blocked too. */
  private signedInBlocked(id: PlayerId, account: string) {
    if ([...this.blocked.values()].some((b) => b.account === account && b.admin)) {
      this.blocked.set(id, { name: this.nameOf(id), account, admin: true });
      this.putOut(id, true, true);
      this.blockedByAdmin();
      return;
    }
    this.io.to(this.personal(id)).emit('room:kicked', { blocked: true });
    this.removePlayer(id, `${this.nameOf(id)} was removed`, 'removed');
  }

  /** A member signed in or out while in the room. They keep their place, unless that account is blocked here. */
  setAccount(id: PlayerId, account: string | undefined) {
    if (!this.players.has(id)) return;
    const wasOwner = this.accounts.get(id) === OWNER_ID;
    this.noteAccount(id, account);
    if (this.accountBlocked(id, account)) this.signedInBlocked(id, account!);
    // Only the owner's view depends on who has an account.
    for (const p of this.players.values()) {
      if (p.connected && (this.accounts.get(p.id) === OWNER_ID || (wasOwner && p.id === id))) this.io.to(this.personal(p.id)).emit('room:state', this.viewFor(p.id));
    }
  }

  /**
   * The account a block of `id` by `actor` should cover, and the other members using it. No account if anyone using it
   * is out of the actor's reach (themselves, the host): blocking one device must not put those out.
   */
  private accountToBlock(actor: PlayerId, id: PlayerId): { account?: string; others: PlayerId[] } {
    const account = this.accounts.get(id);
    const others = account ? [...this.accounts].filter(([p, a]) => a === account && p !== id).map(([p]) => p) : [];
    return others.every((p) => canModerate(this, actor, p)) ? { account, others } : { others: [] };
  }

  /** Take a member's sockets out of the room. */
  private detach(p: Player) {
    for (const sid of p.sockets) {
      const s = this.io.sockets.sockets.get(sid);
      if (!s) continue;
      s.leave(this.channel);
      s.leave(this.personal(p.id));
      s.data.code = undefined;
    }
  }

  /** setTimeout whose callback can't take the process down (it may run game code). */
  private after(fn: () => void, ms: number) {
    return setTimeout(() => {
      try {
        fn();
      } catch (err) {
        console.error(`[${this.code}] timer error`, err);
      }
    }, ms);
  }

  // ---------- roles ----------

  private nameOf(id: PlayerId): string {
    return this.players.get(id)?.name ?? this.roleNames.get(id) ?? 'Someone';
  }

  private dropCoHost(id: PlayerId) {
    this.coHostIds = this.coHostIds.filter((c) => c !== id);
    this.roleNames.delete(id);
    if (!this.players.has(id)) this.accounts.delete(id);
  }

  private setHost(id: PlayerId) {
    this.stopHostTimer();
    this.hostId = id;
    this.dropCoHost(id);
    this.muted.delete(id); // nobody could unmute them
    // The very first host needs no announcement.
    if (this.hadHost) this.system(`${this.players.get(id)!.name} is now the host`);
    this.hadHost = true;
    this.settingsChanged();
  }

  private startHostTimer() {
    this.stopHostTimer();
    this.hostTimer = this.after(() => {
      this.passHost(true);
      this.broadcast();
    }, HOST_GRACE_MS);
  }

  private stopHostTimer() {
    if (this.hostTimer) clearTimeout(this.hostTimer);
    this.hostTimer = undefined;
  }

  /**
   * The host left, or didn't come back in time: the longest-standing connected co-host takes over, else the
   * longest-standing connected member (`players` is in join order), else whoever comes in next. A host who only
   * lost their connection stays on as a co-host, like after a transfer.
   */
  private passHost(droppedOff: boolean) {
    this.stopHostTimer();
    if (droppedOff) this.coHostIds.push(this.hostId);
    this.hostId = '';
    const here = [...this.players.values()].filter((p) => p.connected);
    const next = here.find((p) => isCoHost(this, p.id)) ?? here[0];
    if (next) this.setHost(next.id);
    else this.settingsChanged();
  }

  /** Roles and moderation settings are saved right away, so a restart can't undo a block or a lock. */
  private settingsChanged() {
    this.revision++;
    this.hooks.onSettings?.(this);
  }

  // ---------- moderation (each checks that `actor` is allowed to; returns an error or null) ----------

  /** The person `actor` wants to act on (a member, or a co-host whose seat has expired), or why they can't. */
  private target(actor: PlayerId, id: PlayerId, verb: string): { name: string; connected: boolean } | string {
    const p = this.players.get(id);
    if ((!p && !isCoHost(this, id)) || id === actor) return `Cannot ${verb} that player`;
    return canModerate(this, actor, id) ? { name: this.nameOf(id), connected: !!p?.connected } : NOT_ALLOWED;
  }

  kick(actor: PlayerId, id: PlayerId, block = false): string | null {
    const p = this.target(actor, id, 'kick');
    if (typeof p === 'string') return p;
    if (block) {
      const { account, others } = this.accountToBlock(actor, id);
      this.blocked.set(id, { name: p.name, account });
      // The same person on another device.
      for (const other of others) this.putOut(other, true);
    }
    this.putOut(id, block);
    if (block) this.hooks.calls?.()?.settingsChanged(this);
    return null;
  }

  /** Remove someone, member or not; when blocking, `kick` has worked out who and has checked that it's allowed. */
  private putOut(id: PlayerId, block: boolean, admin = false) {
    const name = this.nameOf(id);
    if (block && !this.blocked.has(id)) this.blocked.set(id, { name, account: this.accounts.get(id) });
    this.io.to(this.personal(id)).emit('room:kicked', { blocked: block, ...(admin && { admin }) });
    const line = `${name} was removed${block ? ' and blocked' : ''}${admin ? ' by an admin' : ''}`;
    if (this.players.has(id)) {
      this.removePlayer(id, line, 'removed');
      return;
    }
    // A co-host who is no longer a member, or the host of a restored room: take away the role and the way back in.
    this.dropCoHost(id);
    this.allowed.delete(id);
    this.system(line);
    if (id === this.hostId) this.passHost(false);
    else this.settingsChanged();
    this.broadcast();
  }

  unblock(actor: PlayerId, id: PlayerId): string | null {
    if (!canManage(this, actor)) return NOT_ALLOWED;
    const b = this.blocked.get(id);
    if (!b) return 'That person isn’t blocked';
    this.blocked.delete(id);
    // Their account too, wherever else it's blocked, or they'd still be refused without anyone seeing why.
    if (b.account) for (const other of this.blocked.values()) if (other.account === b.account) other.account = undefined;
    this.system(`${b.name} was unblocked`);
    this.settingsChanged();
    this.broadcast();
    return null;
  }

  mute(actor: PlayerId, id: PlayerId, on: boolean): string | null {
    const p = this.target(actor, id, 'mute');
    if (typeof p === 'string') return p;
    if (this.muted.has(id) === on) return null;
    if (on) this.muted.add(id);
    else this.muted.delete(id);
    this.system(on ? `${p.name} was muted in chat` : `${p.name} can chat again`);
    this.settingsChanged();
    this.broadcast();
    return null;
  }

  setCoHost(actor: PlayerId, id: PlayerId, on: boolean): string | null {
    if (actor !== this.hostId) return HOST_ONLY;
    const p = this.target(actor, id, 'change');
    if (typeof p === 'string') return p;
    if (isCoHost(this, id) === on) return null;
    if (on) this.coHostIds = [...this.coHostIds, id];
    else this.dropCoHost(id);
    this.system(`${p.name} is ${on ? 'now' : 'no longer'} a co-host`);
    this.settingsChanged();
    this.broadcast();
    return null;
  }

  transferHost(actor: PlayerId, id: PlayerId): string | null {
    if (actor !== this.hostId) return HOST_ONLY;
    const p = this.target(actor, id, 'promote');
    if (typeof p === 'string') return p;
    if (!p.connected) return `${p.name} is away right now`;
    this.coHostIds.push(actor);
    this.setHost(id);
    this.broadcast();
    return null;
  }

  updateSettings(actor: PlayerId, s: { [K in keyof RoomSettings]: unknown }): string | null {
    const me = this.players.get(actor);
    if (!me || !canManage(this, actor)) return NOT_ALLOWED;
    if (typeof s.locked === 'boolean' && s.locked !== this.locked) {
      this.locked = s.locked;
      this.allowed = new Set(s.locked ? this.players.keys() : []);
      this.system(`${me.name} ${s.locked ? 'locked' : 'unlocked'} the room`);
      this.hooks.calls?.()?.settingsChanged(this);
    }
    if ((s.chatMode === 'everyone' || s.chatMode === 'hosts') && s.chatMode !== this.chatMode) {
      this.chatMode = s.chatMode;
      this.system(s.chatMode === 'hosts' ? `${me.name} limited chat to hosts` : `${me.name} opened chat to everyone`);
    }
    this.updateCalls(me.name, s);
    this.settingsChanged();
    this.broadcast();
    return null;
  }

  private updateCalls(by: string, s: { calls?: unknown; callGuests?: unknown }) {
    const calls = this.hooks.calls?.();
    if (!calls) return;
    const before = [this.calls, this.callGuests];
    if (typeof s.calls === 'boolean' && s.calls !== this.calls) {
      this.calls = s.calls;
      this.system(`${by} turned calls ${s.calls ? 'on' : 'off'}`);
    }
    if (typeof s.callGuests === 'boolean' && s.callGuests !== this.callGuests) {
      this.callGuests = s.callGuests;
      this.system(s.callGuests ? `${by} let guests listen to calls` : `${by} limited calls to people with an account`);
    }
    if (before[0] !== this.calls || before[1] !== this.callGuests) calls.settingsChanged(this);
  }

  /** End the room for everyone. Deleting it also drops its snapshot, so it doesn't come back after a restart. */
  close(actor: PlayerId): string | null {
    if (!canManage(this, actor)) return NOT_ALLOWED;
    this.end({});
    return null;
  }

  private end(how: { admin?: true }) {
    this.io.to(this.channel).emit('room:closed', how);
    for (const p of this.players.values()) this.detach(p);
    this.onEmpty(this);
  }

  // ---------- the server's owner, from the admin page (who may is checked there; nobody needs to be a member) ----------

  /**
   * Remove a member, whatever their role. A block covers their account and all its devices, also ones that sign in
   * later. The room's other hosts can undo it. False if they aren't a member.
   */
  removeByAdmin(id: PlayerId, block: boolean): boolean {
    if (!this.players.has(id)) return false;
    if (block) {
      const account = this.accounts.get(id);
      const devices = [id, ...[...this.accounts].flatMap(([other, a]) => (a === account && other !== id ? [other] : []))];
      for (const d of devices) this.blocked.set(d, { name: this.nameOf(d), account, admin: true });
      // The host last, or they would pass that on to their own other device.
      for (const d of devices.sort((a, b) => Number(a === this.hostId) - Number(b === this.hostId))) this.putOut(d, true, true);
      this.blockedByAdmin();
    } else this.putOut(id, false, true);
    return true;
  }

  /** As after a host's block: what the blocked person's connections were given in the call is replaced. */
  private blockedByAdmin() {
    if (!this.disposed) this.hooks.calls?.()?.settingsChanged(this);
  }

  closeByAdmin() {
    this.end({ admin: true });
  }

  /** People can start another one. False if there was no call. */
  endCallByAdmin(): boolean {
    if (!this.hooks.calls?.()?.endAll(this)) return false;
    this.system('An admin ended the call');
    return true;
  }

  private checkEmpty() {
    const anyone = [...this.players.values()].some((p) => p.connected);
    if (anyone || this.emptyTimer) return;
    const persistent = this.status === 'playing' && this.game?.module.meta.persistent;
    this.emptyTimer = this.after(() => this.onEmpty(this), persistent ? EMPTY_PERSISTENT_ROOM_MS : EMPTY_ROOM_MS);
  }

  dispose() {
    this.disposed = true;
    if (this.emptyTimer) clearTimeout(this.emptyTimer);
    if (this.tickTimer) clearTimeout(this.tickTimer);
    this.stopHostTimer();
    for (const p of this.players.values()) if (p.leaveTimer) clearTimeout(p.leaveTimer);
  }

  // ---------- lobby / game control ----------

  select(gameId: string, options: Record<string, string | number>): string | null {
    const mod = GAME_BY_ID[gameId];
    if (!mod) return 'Unknown game';
    if (this.status === 'playing') return 'A game is in progress';
    const opts = defaultOptions(mod.meta);
    for (const o of mod.meta.options ?? []) {
      const v = validOptionValue(o, options?.[o.key]);
      if (v !== undefined) opts[o.key] = v;
    }
    this.selectedGame = gameId;
    this.options = opts;
    this.broadcast();
    return null;
  }

  async start(): Promise<string | null> {
    const mod = this.selectedGame ? GAME_BY_ID[this.selectedGame] : null;
    if (!mod) return 'Pick a game first';
    if (this.status === 'playing') return 'A game is in progress';
    const present = () => [...this.players.values()].filter((p) => p.connected).map((p) => p.id);
    const tooFew = `${mod.meta.name} needs at least ${mod.meta.minPlayers} players`;
    if (present().length < mod.meta.minPlayers) return tooFew;
    const ready = await this.prepare(mod);
    if (typeof ready === 'string') return ready;
    if ((this.status as RoomStatus) === 'playing' || this.disposed || this.selectedGame !== mod.meta.id) return 'The room changed while starting';
    const seats = present();
    if (seats.length < mod.meta.minPlayers) return tooFew;
    this.usePrepared(ready);
    this.begin(mod, seats.slice(0, mod.meta.maxPlayers), ready.options);
    this.system(`Started ${mod.meta.name}`);
    return null;
  }

  async rematch(): Promise<string | null> {
    if (!this.game || this.status !== 'ended') return 'Nothing to rematch';
    const mod = this.game.module;
    const ready = await this.prepare(mod);
    if (typeof ready === 'string') return ready;
    if (!this.game || this.status !== 'ended' || this.disposed || this.game.module !== mod) return 'The room changed while starting';
    // Last game's players who are still here (someone who has dropped off isn't dealt in, so nobody waits on them),
    // rotated so a different player starts; then free seats go to connected spectators in join order.
    const kept = this.game.seats.filter((id) => this.players.get(id)?.connected);
    const seats = [...kept.slice(1), ...kept.slice(0, 1)];
    for (const p of this.players.values()) {
      if (seats.length >= mod.meta.maxPlayers) break;
      if (p.connected && !seats.includes(p.id)) seats.push(p.id);
    }
    if (seats.length < mod.meta.minPlayers) return 'Not enough players';
    this.usePrepared(ready);
    this.begin(mod, seats, ready.options, this.game.state);
    return null;
  }

  /** Runs the game's optional server-side async preparation (hooks.ts). Returns its result or an error. */
  private async prepare(mod: GameModule): Promise<PrepareResult | string> {
    const hook = PREPARE[mod.meta.id];
    if (!hook) return { options: this.options };
    if (this.preparing) return 'Already starting…';
    this.preparing = true;
    try {
      const r = await hook(this.options, this.seen);
      if (r.notice) this.system(r.notice);
      return r;
    } catch (err) {
      console.error(`[${this.code}] prepare failed`, err);
      return err instanceof Error && err.message ? err.message : 'Could not prepare the game';
    } finally {
      this.preparing = false;
    }
  }

  /** The prepared game is really starting: remember what it used. */
  private usePrepared({ seen, next }: PrepareResult) {
    if (seen !== undefined) this.seen = [...this.seen.filter((s) => s !== seen), seen].slice(-MAX_SEEN);
    if (next) this.options = { ...this.options, ...next };
  }

  toLobby() {
    this.status = 'lobby';
    this.game = null;
    this.scheduleTick();
    this.revision++;
    this.hooks.onStatus?.(this);
    this.broadcast();
  }

  private begin(mod: GameModule, seats: PlayerId[], options: Record<string, string | number> = this.options, previous?: unknown) {
    const state = mod.setup({ players: seats, options, random: Math.random, previous });
    this.game = { module: mod, state, seats, result: null };
    this.status = 'playing';
    this.revision++;
    this.checkResult();
    this.scheduleTick();
    this.hooks.onStatus?.(this);
    this.broadcast();
  }

  // ---------- timers (GameModule.nextTick / tick) ----------

  private scheduleTick() {
    if (this.tickTimer) clearTimeout(this.tickTimer);
    this.tickTimer = undefined;
    const g = this.game;
    if (!g || this.status !== 'playing' || this.disposed || !g.module.tick || !g.module.nextTick) return;
    let at: number | null;
    try {
      at = g.module.nextTick(g.state);
    } catch (err) {
      console.error(`[${this.code}] nextTick error`, err);
      return;
    }
    if (at == null || !Number.isFinite(at)) return;
    // setTimeout caps at ~24.8 days; re-check periodically for anything further out.
    const delay = Math.min(Math.max(0, at - Date.now()), 2 ** 31 - 1);
    this.tickTimer = this.after(() => this.runTick(), delay);
  }

  private runTick() {
    this.tickTimer = undefined;
    const g = this.game;
    if (!g || this.status !== 'playing' || !g.module.tick) return;
    let out: ActionReturn<unknown>;
    try {
      out = g.module.tick(g.state, Date.now(), Math.random);
    } catch (err) {
      console.error(`[${this.code}] tick error`, err);
      return;
    }
    if (isError(out)) {
      this.scheduleTick();
      return;
    }
    this.applyOutcome('', out);
  }

  // ---------- snapshots (games with meta.persistent) ----------

  snapshot(): RoomSnapshot | null {
    if (!this.game || this.status === 'lobby') return null;
    const g = this.game;
    return {
      v: 1,
      code: this.code,
      status: this.status,
      selectedGame: this.selectedGame,
      options: this.options,
      seen: this.seen,
      scores: this.scores,
      game: { id: g.module.meta.id, state: g.state, seats: g.seats, result: g.result, counted: g.counted ?? undefined },
      openedAt: this.openedAt,
      access: {
        hostId: this.hostId,
        coHostIds: this.coHostIds,
        roleNames: [this.hostId, ...this.coHostIds].filter(Boolean).map((id) => ({ id, name: this.nameOf(id) })),
        blocked: [...this.blocked].map(([id, b]) => ({ id, ...b })),
        locked: this.locked,
        allowed: [...this.allowed],
        muted: [...this.muted],
        chatMode: this.chatMode,
        accounts: [...this.accounts].filter(([id]) => canManage(this, id)),
        calls: this.calls,
        callGuests: this.callGuests,
      },
      savedAt: Date.now(),
    };
  }

  /**
   * Load a snapshot into this fresh, empty room. For joinMidGame games that seat late joiners the seats are
   * emptied (playerLeft is called for each) and players re-join through playerJoined. The host gets the usual grace
   * period to come back; if the snapshot has no host, the first person in takes over.
   */
  restore(snap: RoomSnapshot): boolean {
    const mod = GAME_BY_ID[snap?.game?.id];
    if (!mod || snap.v !== 1) return false;
    this.status = snap.status === 'ended' ? 'ended' : 'playing';
    this.selectedGame = snap.selectedGame;
    this.options = snap.options ?? {};
    this.seen = snap.seen ?? [];
    this.scores = snap.scores ?? {};
    this.game = { module: mod, state: snap.game.state, seats: [], result: snap.game.result, counted: snap.game.counted ?? null };
    this.openedAt = snap.openedAt ?? snap.savedAt ?? this.openedAt;
    if (mod.meta.joinMidGame && mod.meta.lateJoiners !== 'watch') {
      for (const id of snap.game.seats ?? []) {
        const out = mod.playerLeft?.(this.game.state, id);
        if (out && !isError(out)) this.game.state = out.state;
      }
    } else {
      this.game.seats = snap.game.seats ?? [];
    }
    const a = snap.access;
    if (a) {
      this.hostId = a.hostId;
      this.hadHost = true;
      this.coHostIds = [...a.coHostIds];
      this.roleNames = new Map(a.roleNames.map((r) => [r.id, r.name]));
      this.blocked = new Map(a.blocked.map((b) => [b.id, { name: b.name, account: b.account, admin: b.admin }]));
      this.locked = a.locked;
      this.allowed = new Set(a.allowed);
      this.muted = new Set(a.muted);
      this.chatMode = a.chatMode;
      this.accounts = new Map(a.accounts);
      this.calls = a.calls !== false;
      this.callGuests = a.callGuests !== false;
      if (this.hostId) this.startHostTimer();
    }
    this.scheduleTick();
    this.checkEmpty();
    return true;
  }

  action(id: PlayerId, action: unknown): string | null {
    if (!this.game || this.status !== 'playing') return 'No game in progress';
    let out: ActionReturn<unknown>;
    try {
      out = this.game.module.action(this.game.state, id, action, Math.random, { hostId: this.hostId, coHostIds: this.coHostIds });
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
    this.revision++;
    for (const ev of out.events ?? []) this.emitEvent(actor, ev);
    const ended = this.checkResult();
    this.scheduleTick();
    if (broadcast && (!out.skipView || ended)) this.broadcast();
  }

  /**
   * A seated player concedes a 2-player game: the other seat wins and it counts in the score.
   * Not offered for co-op / join-mid-game games.
   */
  resign(id: PlayerId): string | null {
    const g = this.game;
    if (!g || this.status !== 'playing') return 'No game in progress';
    if (g.seats.length !== 2 || g.module.meta.joinMidGame) return 'This game can’t be resigned';
    if (!g.seats.includes(id)) return 'Only players can resign';
    const name = this.players.get(id)?.name ?? 'Someone';
    this.revision++;
    this.finish({ winners: g.seats.filter((s) => s !== id), summary: `${name} resigned` });
    this.system(`${name} resigned`);
    this.broadcast();
    return null;
  }

  private checkResult(): boolean {
    if (!this.game || this.status !== 'playing') return false;
    const result = this.game.module.result(this.game.state);
    if (!result) return false;
    this.finish(result);
    return true;
  }

  private finish(result: GameResult) {
    if (!this.game) return;
    this.game.result = result;
    this.status = 'ended';
    if (this.tickTimer) clearTimeout(this.tickTimer);
    this.tickTimer = undefined;
    const gid = this.game.module.meta.id;
    const tally = (this.scores[gid] ??= {});
    if (!result.draw) for (const w of result.winners) tally[w] = (tally[w] ?? 0) + 1;
    this.hooks.onStatus?.(this);
  }

  private emitEvent(actor: PlayerId, ev: GameEvent) {
    if (ev.to === 'all') this.io.to(this.channel).emit('game:event', ev.data);
    else if (ev.to === 'others') this.io.to(this.channel).except(this.personal(actor)).emit('game:event', ev.data);
    else this.io.to(this.personal(ev.to)).emit('game:event', ev.data);
  }

  // ---------- live pointers (ephemeral, never part of game state) ----------

  /**
   * Relay a seated player's pointer to everyone else in the room. Moves are throttled to one per
   * LIMITS.pointerMinMs per player (extras are dropped; clients send a trailing update); a hide passes
   * whenever the pointer is showing. Returns what was relayed, or null if dropped.
   */
  pointer(id: PlayerId, raw: unknown, now = Date.now()): PointerRelay | null {
    if (!this.game || this.status !== 'playing' || !this.game.seats.includes(id)) return null;
    const msg = cleanPointer(raw);
    if (!msg) return null;
    const last = this.pointers.get(id) ?? { movedAt: -Infinity, hidden: true };
    if (msg.pos === null) {
      if (last.hidden) return null;
      last.hidden = true;
    } else {
      if (now - last.movedAt < LIMITS.pointerMinMs) return null;
      last.movedAt = now;
      last.hidden = false;
    }
    this.pointers.set(id, last);
    const relay: PointerRelay = { ...msg, p: id };
    this.io.to(this.channel).except(this.personal(id)).emit('pointer:move', relay);
    return relay;
  }

  // ---------- chat ----------

  say(id: PlayerId, text: unknown) {
    const p = this.players.get(id);
    const clean = (typeof text === 'string' ? text : '').trim().slice(0, LIMITS.chatLength);
    if (!p || !clean || this.chatRefused(id)) return;
    this.pushChat({ from: id, name: p.name, text: clean });
  }

  private chatRefused(id: PlayerId): boolean {
    return !!chatRefusal(this, id, this.muted.has(id));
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

  private blockedList(): PersonRef[] {
    return [...this.blocked].map(([id, b]) => ({ id, name: b.name }));
  }

  private manageView(id: PlayerId): RoomManageView {
    const away = this.coHostIds.filter((c) => !this.players.has(c)).map((c) => ({ id: c, name: this.nameOf(c) }));
    return {
      blocked: this.blockedList(),
      muted: [...this.muted].filter((m) => this.players.has(m)),
      ...(id === this.hostId && { awayCoHosts: away }),
    };
  }

  viewFor(id: PlayerId): RoomView {
    const guests = this.guestsFor(id);
    const g = this.game;
    return {
      code: this.code,
      hostId: this.hostId,
      coHostIds: this.coHostIds.filter((c) => this.players.has(c)),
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
      locked: this.locked,
      chatMode: this.chatMode,
      chatMuted: this.muted.has(id),
      ...(canManage(this, id) && { manage: this.manageView(id) }),
      ...(guests && { guests }),
      now: Date.now(),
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
  /** Optional listeners (used by persist.ts). */
  onStatus?: (room: Room) => void;
  onSettings?: (room: Room) => void;
  onDelete?: (room: Room) => void;
  /** Like onStatus, for the usage tracker. Called first, so that what it notes is saved with the room. */
  onGame?: (room: Room) => void;
  /** Voice calls, on servers that have them. */
  calls: RoomCalls | null = null;
  constructor(private readonly io: IO) {}

  private make(code: string): Room {
    const room = new Room(code, this.io, { calls: () => this.calls, onEmpty: (r) => this.delete(r), onStatus: (r) => this.statusChanged(r), onSettings: (r) => this.onSettings?.(r) });
    this.rooms.set(code, room);
    return room;
  }

  private statusChanged(room: Room) {
    this.onGame?.(room);
    this.onStatus?.(room);
  }

  create(): Room {
    let code: string;
    do {
      code = Array.from({ length: 4 }, () => CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)]).join('');
    } while (this.rooms.has(code));
    const room = this.make(code);
    console.log(`[rooms] created ${code} (${this.rooms.size} active)`);
    return room;
  }

  /** Recreate a room from a snapshot (after a server restart). */
  restore(snap: RoomSnapshot): Room | null {
    const code = String(snap?.code ?? '');
    if (!/^[A-Z0-9]{4}$/.test(code) || this.rooms.has(code)) return null;
    const room = this.make(code);
    if (!room.restore(snap)) {
      this.rooms.delete(code);
      return null;
    }
    console.log(`[rooms] restored ${code} (${this.rooms.size} active)`);
    return room;
  }

  /** Drop a room nobody ever entered (its creator's join was refused), so it can't linger without an expiry timer. */
  discardIfEmpty(room: Room) {
    if (room.players.size === 0 && this.rooms.get(room.code) === room) this.delete(room);
  }

  get(code: unknown): Room | undefined {
    return typeof code === 'string' ? this.rooms.get(code.toUpperCase().trim()) : undefined;
  }

  private delete(room: Room) {
    room.dispose();
    this.calls?.roomGone(room);
    this.rooms.delete(room.code);
    this.onDelete?.(room);
    console.log(`[rooms] deleted ${room.code} (${this.rooms.size} active)`);
  }
}
