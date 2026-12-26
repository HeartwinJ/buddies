import { createHash, randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { INVITE_NOTE_MAX, USERNAME_RE, type AdminInvite, type LinkState, type MadeLink } from '../../../shared/accounts.ts';
import { transaction } from './db.ts';
import { forgetUser } from '../usage/store.ts';
import { hashPasswordSync, verifyPasswordSync } from './passwords.ts';

/**
 * Accounts, and the single-use links that make them (invites) or give them a new password (resets).
 * - The owner is made from ADMIN_USERNAME / ADMIN_PASSWORD at startup and has the fixed id 'owner'.
 * - Everyone else comes from an invite, or signs up while the owner has that open (it's closed by default).
 * - Bumping `sessionEpoch` ends every session of the account.
 */

export const OWNER_ID = 'owner';
export const RESET_MS = 24 * 60 * 60_000;

export interface User {
  id: string;
  username: string;
  passwordHash: string;
  owner: boolean;
  disabled: boolean;
  sessionEpoch: number;
  createdAt: number;
  lastSeenAt: number | null;
}

type Row = Record<string, unknown>;
const num = (v: unknown) => (v == null ? null : Number(v));
const str = (v: unknown) => (v == null ? null : String(v));

const toUser = (r: Row): User => ({
  id: String(r.id),
  username: String(r.username),
  passwordHash: String(r.passwordHash),
  owner: !!r.owner,
  disabled: !!r.disabled,
  sessionEpoch: Number(r.sessionEpoch),
  createdAt: Number(r.createdAt),
  lastSeenAt: num(r.lastSeenAt),
});

/** A valid username, or null. */
export function cleanUsername(raw: unknown): string | null {
  const name = typeof raw === 'string' ? raw.trim() : '';
  return USERNAME_RE.test(name) ? name : null;
}

export function userById(db: DatabaseSync, id: string): User | null {
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  return row ? toUser(row) : null;
}

export function userByName(db: DatabaseSync, username: string): User | null {
  const row = db.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE').get(username);
  return row ? toUser(row) : null;
}

export const listUsers = (db: DatabaseSync): User[] => db.prepare('SELECT * FROM users ORDER BY createdAt, id').all().map(toUser);

export function insertUser(db: DatabaseSync, u: { id: string; username: string; passwordHash: string; owner?: boolean }, now: number) {
  db.prepare('INSERT INTO users (id, username, passwordHash, owner, createdAt) VALUES (?, ?, ?, ?, ?)').run(u.id, u.username, u.passwordHash, u.owner ? 1 : 0, now);
}

/** A new member's account. */
function addMember(db: DatabaseSync, username: string, passwordHash: string, now: number): User | 'taken' {
  if (userByName(db, username)) return 'taken';
  const id = randomBytes(12).toString('base64url');
  insertUser(db, { id, username, passwordHash }, now);
  return userById(db, id)!;
}

/** False if someone else has that name. */
export function renameUser(db: DatabaseSync, id: string, username: string): boolean {
  const holder = userByName(db, username);
  if (holder && holder.id !== id) return false;
  if (holder?.username === username) return true;
  db.prepare('UPDATE users SET username = ? WHERE id = ?').run(username, id);
  return true;
}

export function endAllSessions(db: DatabaseSync, id: string) {
  db.prepare('UPDATE users SET sessionEpoch = sessionEpoch + 1 WHERE id = ?').run(id);
}

/** Also ends every session, and any reset link that is still waiting (it must not undo the new password). */
export function setPassword(db: DatabaseSync, id: string, passwordHash: string) {
  // In this order, so that if only the first works, nothing has changed that matters.
  db.prepare('DELETE FROM password_resets WHERE userId = ? AND usedAt IS NULL').run(id);
  db.prepare('UPDATE users SET passwordHash = ?, sessionEpoch = sessionEpoch + 1 WHERE id = ?').run(passwordHash, id);
}

/** Disabling ends every session, so nothing comes back to life when the account is enabled again. */
export function setDisabled(db: DatabaseSync, id: string, disabled: boolean) {
  db.prepare('UPDATE users SET disabled = ?, sessionEpoch = sessionEpoch + 1 WHERE id = ?').run(disabled ? 1 : 0, id);
}

export function deleteUser(db: DatabaseSync, id: string) {
  transaction(db, () => {
    db.prepare('DELETE FROM password_resets WHERE userId = ?').run(id);
    forgetUser(db, id);
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
  });
}

export function touchUser(db: DatabaseSync, id: string, now: number) {
  db.prepare('UPDATE users SET lastSeenAt = ? WHERE id = ?').run(now, id);
}

/**
 * Make the owner's account match the environment, on every start. A changed password also ends the owner's sessions.
 * Returns false if ADMIN_USERNAME belongs to a member, in which case the owner keeps their old name.
 */
export function seedOwner(db: DatabaseSync, username: string, password: string, now: number): boolean {
  const owner = userById(db, OWNER_ID);
  if (!owner) {
    insertUser(db, { id: OWNER_ID, username, passwordHash: hashPasswordSync(password), owner: true }, now);
    return true;
  }
  if (!verifyPasswordSync(password, owner.passwordHash)) setPassword(db, OWNER_ID, hashPasswordSync(password));
  return renameUser(db, OWNER_ID, username);
}

// ---------- open sign-up ----------

/** Whether anyone can make an account without an invite. */
export const signUpsOpen = (db: DatabaseSync): boolean => db.prepare("SELECT value FROM settings WHERE key = 'signUps'").get()?.value === 'open';

export function setSignUps(db: DatabaseSync, open: boolean) {
  db.prepare("INSERT INTO settings (key, value) VALUES ('signUps', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(open ? 'open' : 'closed');
}

/** Make an account without an invite, if that's (still) open. */
export function signUp(db: DatabaseSync, username: string, passwordHash: string, now: number): User | 'signups_closed' | 'taken' {
  return transaction(db, () => (signUpsOpen(db) ? addMember(db, username, passwordHash, now) : 'signups_closed'));
}

// ---------- links ----------

/** 192 random bits, so a plain hash is enough to store. */
const newToken = () => randomBytes(24).toString('base64url');
const hashToken = (token: string) => createHash('sha256').update(token).digest('base64url');

function linkState(row: Row | undefined, now: number): LinkState {
  if (!row) return 'not_found';
  if (row.usedAt != null) return 'used';
  return Number(row.expiresAt) <= now ? 'expired' : 'valid';
}

/** Free text from the owner: one line, no control or text-direction characters. */
export function cleanNote(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const note = raw.replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cf}]/gu, '').trim();
  return [...note].slice(0, INVITE_NOTE_MAX).join('') || null;
}

export function createInvite(db: DatabaseSync, note: string | null, ttlMs: number, now: number): MadeLink {
  const token = newToken();
  const expiresAt = now + ttlMs;
  db.prepare('INSERT INTO invites (tokenHash, note, createdAt, expiresAt) VALUES (?, ?, ?, ?)').run(hashToken(token), note, now, expiresAt);
  return { token, expiresAt };
}

/** Newest first. */
export function listInvites(db: DatabaseSync): AdminInvite[] {
  const rows = db.prepare('SELECT i.*, u.username FROM invites i LEFT JOIN users u ON u.id = i.usedBy ORDER BY i.id DESC').all();
  return rows.map((r) => ({
    id: Number(r.id),
    note: str(r.note),
    createdAt: Number(r.createdAt),
    expiresAt: Number(r.expiresAt),
    usedAt: num(r.usedAt),
    usedBy: str(r.username),
  }));
}

/** Delete an invite nobody has used yet. Returns its note, or undefined if there's no such invite. */
export function revokeInvite(db: DatabaseSync, id: number): string | null | undefined {
  const row = db.prepare('DELETE FROM invites WHERE id = ? AND usedAt IS NULL RETURNING note').get(id);
  return row && str(row.note);
}

export function inviteState(db: DatabaseSync, token: string, now: number): LinkState {
  return linkState(db.prepare('SELECT * FROM invites WHERE tokenHash = ?').get(hashToken(token)), now);
}

/** Make the account and use up the invite, together. Says why not otherwise; a taken name leaves the invite unused. */
export function redeemInvite(db: DatabaseSync, token: string, username: string, passwordHash: string, now: number): User | Exclude<LinkState, 'valid'> | 'taken' {
  return transaction(db, () => {
    const state = inviteState(db, token, now);
    if (state !== 'valid') return state;
    const user = addMember(db, username, passwordHash, now);
    if (user !== 'taken') db.prepare('UPDATE invites SET usedAt = ?, usedBy = ? WHERE tokenHash = ?').run(now, user.id, hashToken(token));
    return user;
  });
}

/** A new reset link; the account's earlier unused ones stop working. */
export function createReset(db: DatabaseSync, userId: string, now: number): MadeLink {
  const token = newToken();
  const expiresAt = now + RESET_MS;
  transaction(db, () => {
    db.prepare('DELETE FROM password_resets WHERE userId = ? AND usedAt IS NULL').run(userId);
    db.prepare('INSERT INTO password_resets (tokenHash, userId, expiresAt) VALUES (?, ?, ?)').run(hashToken(token), userId, expiresAt);
  });
  return { token, expiresAt };
}

export function resetState(db: DatabaseSync, token: string, now: number): { state: LinkState; user: User | null } {
  const row = db.prepare('SELECT * FROM password_resets WHERE tokenHash = ?').get(hashToken(token));
  const state = linkState(row, now);
  return { state, user: state === 'valid' ? userById(db, String(row!.userId)) : null };
}

/** Set the password and use up the link, together. Returns whose it was, or null if the link isn't good (any more). */
export function redeemReset(db: DatabaseSync, token: string, passwordHash: string, now: number): User | null {
  return transaction(db, () => {
    const { user } = resetState(db, token, now);
    if (!user) return null;
    // Marked first: setPassword drops the account's unused links.
    db.prepare('UPDATE password_resets SET usedAt = ? WHERE tokenHash = ?').run(now, hashToken(token));
    setPassword(db, user.id, passwordHash);
    return user;
  });
}
