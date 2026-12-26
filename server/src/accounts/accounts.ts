import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Server, Socket } from 'socket.io';
import { INVITE_DAYS, type SessionUser } from '../../../shared/accounts.ts';
import { pruneActivity, record, type ActivityInput } from './activity.ts';
import type { AccountsConfig } from './config.ts';
import { fromOurPages } from './origin.ts';
import { dummyHash, verifyPassword } from './passwords.ts';
import { SESSION_COOKIE, newSession, openSession, readCookie, sealSession, type Session } from './session.ts';
import { trouble } from './trouble.ts';
import { cleanNote, cleanUsername, createInvite, inviteState, seedOwner, touchUser, userById, userByName, type User } from './users.ts';

/** Which session a socket is signed in with. Only this module reads or writes it; others ask `accountOf`. */
interface AccountData {
  session?: Session;
}
type S = Socket<any, any, any, AccountData>;

const TICKET_MS = 30_000;
/** After failing to write a last-seen time, how long until the next try: with the database locked, each one waits. */
const TOUCH_RETRY_MS = 10_000;

export const publicUser = (u: User): SessionUser => ({ username: u.username, owner: u.owner });

/**
 * Accounts, sessions and which live sockets they're on. Only exists when accounts are on (ADMIN_PASSWORD is set).
 *
 * A session is only ever as good as `check` says at that moment, for requests and sockets alike. On top of that,
 * `recheck` tells sockets whose session has just ended.
 *
 * Trouble with the database (a full disk, a lock) must never interrupt a game. So whatever rooms and sockets call
 * (`accountOf`, `connect`, `disconnected`, `recheck`) and the hourly `prune` never throw: until the database answers
 * again, everyone counts as a guest. The rest throws, and the request that asked for it fails.
 */
export class Accounts {
  /** A socket's account changed, or its session ended (null). Set by socket.ts to keep the room up to date. */
  onSocketAccount: (socket: Socket, account: User | null) => void = () => {};
  /** Connections that are gone but still stand for someone: calls keep a place for people who reload. */
  awaySockets: () => Iterable<Socket> = () => [];
  /** Single-use codes that sign a live socket in (see `ticket`). */
  private tickets = new Map<string, { session: Session; expiresAt: number }>();
  private touchAgainAt = 0;
  /** Tokens of the invites offered to people in rooms, by player id (see `offer`). */
  private offers = new Map<string, string>();

  constructor(
    readonly db: DatabaseSync,
    private readonly io: Server<any, any, any, AccountData>,
    private readonly config: AccountsConfig,
    readonly now: () => number = Date.now,
  ) {
    if (!seedOwner(db, config.ownerName, config.ownerPassword, now())) {
      console.warn('[accounts] ADMIN_USERNAME belongs to someone else’s account, so the owner keeps their old username');
    }
    this.prune();
  }

  log(event: ActivityInput) {
    record(this.db, event, this.now());
  }

  /** Housekeeping, run every hour. */
  prune() {
    const now = this.now();
    try {
      pruneActivity(this.db, this.config.activityDays, now);
      this.db.prepare('DELETE FROM ended_sessions WHERE expiresAt <= ?').run(now);
      this.db.prepare('DELETE FROM password_resets WHERE expiresAt <= ?').run(now - 30 * 24 * 60 * 60_000);
    } catch (err) {
      trouble('could not clean up', err);
    }
    this.recheck();
  }

  /** Note that an account is being used. Only for show, so failing to is fine. */
  private touch(userId: string) {
    const now = this.now();
    if (now < this.touchAgainAt) return;
    try {
      touchUser(this.db, userId, now);
    } catch (err) {
      this.touchAgainAt = now + TOUCH_RETRY_MS;
      trouble('could not save when someone was last seen', err);
    }
  }

  // ---------- signing in ----------

  /** Whose username and password these are, or null. Says nothing about sessions; `user.disabled` is up to the caller. */
  async checkPassword(username: unknown, password: unknown): Promise<{ user: User | null; ok: boolean }> {
    const name = cleanUsername(username);
    const user = name ? userByName(this.db, name) : null;
    const ok = await verifyPassword(password, user?.passwordHash ?? dummyHash());
    // Checking takes a moment. The account may have been deleted, disabled or given a new password meanwhile.
    const current = user && userById(this.db, user.id);
    return { user: current, ok: ok && !!current && current.passwordHash === user!.passwordHash };
  }

  /**
   * Start a session for an account, however it proved who it is. Returns the session and its cookie value. If the
   * account changed since `user` was read, the session is already worthless.
   */
  startSession(user: User): { session: Session; cookie: string } {
    this.touch(user.id);
    const session = newSession(user.id, user.sessionEpoch, this.now());
    return { session, cookie: sealSession(this.config.secret, session) };
  }

  /** The account a session belongs to, if it still counts: enabled, not expired, and not signed out here or elsewhere. */
  check(session: Session | undefined | null): User | null {
    if (!session || session.expiresAt <= this.now()) return null;
    const user = userById(this.db, session.userId);
    if (!user || user.disabled || user.sessionEpoch !== session.epoch) return null;
    return this.db.prepare('SELECT 1 FROM ended_sessions WHERE sid = ?').get(session.sid) ? null : user;
  }

  /** The session in a Cookie header, if it still counts. */
  fromCookies(header: string | undefined): { session: Session; user: User } | null {
    const session = openSession(this.config.secret, readCookie(header, SESSION_COOKIE), this.now());
    const user = this.check(session);
    return user && { session: session!, user };
  }

  /** Sign one browser out. */
  endSession(session: Session) {
    this.db.prepare('INSERT OR IGNORE INTO ended_sessions (sid, expiresAt) VALUES (?, ?)').run(session.sid, session.expiresAt);
    this.recheck();
  }

  // ---------- invites offered in a room ----------

  /** An invite for someone in a room, good for a day. Asking again gives the same one while it can still be used. */
  offer(owner: User, playerId: string, nickname: string): string {
    const now = this.now();
    for (const [id, token] of this.offers) if (inviteState(this.db, token, now) !== 'valid') this.offers.delete(id);
    const open = this.offers.get(playerId);
    if (open) return open;
    const note = cleanNote(nickname);
    const { token } = createInvite(this.db, note, INVITE_DAYS.min * 24 * 60 * 60_000, now);
    this.offers.set(playerId, token);
    this.log({ kind: 'invite.created', actorId: owner.id, detail: note });
    return token;
  }

  // ---------- live sockets ----------

  /**
   * The enabled account this socket is signed in to right now, or null for a guest. Checked against the database each
   * time, so this is what to gate anything on that needs an account.
   */
  accountOf(socket: Socket): User | null {
    try {
      return this.check((socket as S).data.session);
    } catch (err) {
      trouble('could not look up an account, so it counts as a guest', err);
      return null;
    }
  }

  /** A new socket brings the browser's cookie along. The cookie only counts if one of our own pages opened the socket. */
  connect(socket: Socket) {
    const { headers } = socket.handshake;
    try {
      const found = fromOurPages(headers) ? this.fromCookies(headers.cookie) : null;
      if (found) this.setSession(socket, found.session, found.user);
    } catch (err) {
      trouble('could not sign a connection in, so it counts as a guest', err);
    }
  }

  disconnected(socket: Socket) {
    const user = this.accountOf(socket);
    if (user) this.touch(user.id);
  }

  /**
   * For signing in without reconnecting, which would interrupt a game: the page can't see its HttpOnly cookie, so it
   * trades the cookie for a one-time code and sends that over the socket it already has.
   */
  ticket(session: Session): string {
    const now = this.now();
    for (const [code, t] of this.tickets) if (t.expiresAt <= now) this.tickets.delete(code);
    const code = randomBytes(24).toString('base64url');
    this.tickets.set(code, { session, expiresAt: now + TICKET_MS });
    return code;
  }

  /** Sign a live socket in with a ticket. */
  attach(socket: Socket, code: unknown): boolean {
    const t = typeof code === 'string' ? this.tickets.get(code) : undefined;
    this.tickets.delete(code as string);
    const user = t && t.expiresAt > this.now() ? this.check(t.session) : null;
    if (!user) return false;
    this.setSession(socket, t!.session, user);
    return true;
  }

  private setSession(socket: Socket, session: Session, user: User) {
    (socket as S).data.session = session;
    this.touch(user.id);
    this.onSocketAccount(socket, user);
  }

  /** Move a browser's sockets to its new session, so ending the account's other sessions leaves them alone. */
  renew(old: Session, session: Session) {
    for (const s of this.io.sockets.sockets.values()) if (s.data.session?.sid === old.sid) s.data.session = session;
  }

  /**
   * After anything that ends sessions: every socket whose session no longer counts becomes a guest's at once, staying
   * in its room, and its page is told to look again.
   */
  recheck() {
    for (const s of [...this.io.sockets.sockets.values(), ...(this.awaySockets() as Iterable<S>)]) {
      try {
        // Not accountOf: a database that doesn't answer is no reason to sign people out for good.
        if (!s.data.session || this.check(s.data.session)) continue;
        s.data.session = undefined;
        s.emit('account:changed');
        this.onSocketAccount(s, null);
      } catch (err) {
        trouble('could not check who is still signed in', err);
      }
    }
  }

  /** Sessions also just run out. Cheap enough to ask every few seconds. */
  expire() {
    const now = this.now();
    if ([...this.io.sockets.sockets.values(), ...(this.awaySockets() as Iterable<S>)].some((s) => s.data.session && s.data.session.expiresAt <= now)) this.recheck();
  }

  /** Have an account's open pages fetch who they are again (after a rename). */
  refreshPages(userId: string) {
    for (const s of this.io.sockets.sockets.values()) if (s.data.session?.userId === userId) s.emit('account:changed');
  }

  /** Accounts with a page open right now. */
  online(): Set<string> {
    const ids = new Set<string>();
    for (const s of this.io.sockets.sockets.values()) {
      const user = this.accountOf(s);
      if (user) ids.add(user.id);
    }
    return ids;
  }
}
