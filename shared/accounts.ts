/** Accounts: the rules and API types shared by the server and the client. Accounts are optional; guests never need any of this. */

/** Usernames are unique ignoring case. */
export const USERNAME_RE = /^[A-Za-z0-9_.-]{3,32}$/;
export const PASSWORD_MIN = 8;
/** Longer input is refused before hashing. */
export const PASSWORD_MAX = 1000;
export const INVITE_DAYS = { min: 1, max: 30, default: 7 } as const;
export const INVITE_NOTE_MAX = 60;

export const isValidPassword = (v: unknown): v is string => typeof v === 'string' && [...v].length >= PASSWORD_MIN && v.length <= PASSWORD_MAX;

/** Who you're signed in as. */
export interface SessionUser {
  username: string;
  /** The owner of this server (ADMIN_USERNAME / ADMIN_PASSWORD), who can open the admin page. */
  owner: boolean;
}

/** GET /api/session */
export interface SessionInfo {
  /** False when the server runs without accounts. */
  accounts: boolean;
  /** Whether anyone can make an account right now, without an invite. */
  signUps: boolean;
  user: SessionUser | null;
}

/** GET /api/account */
export interface AccountInfo extends SessionUser {
  createdAt: number;
}

export interface AdminUser extends AccountInfo {
  id: string;
  disabled: boolean;
  online: boolean;
  lastSeenAt: number | null;
}

export interface AdminInvite {
  id: number;
  note: string | null;
  createdAt: number;
  expiresAt: number;
  usedAt: number | null;
  /** Username of the account made with it (null if unused, or if that account was deleted). */
  usedBy: string | null;
}

/** GET and PATCH /api/admin/settings: what the owner can change while the server runs. */
export interface AdminSettings {
  signUps: boolean;
}

/** A link's token, sent once when it's made: the server only keeps a hash. */
export interface MadeLink {
  token: string;
  expiresAt: number;
}

export type LinkState = 'valid' | 'not_found' | 'used' | 'expired';

/** The activity log's groups, as offered by the admin page's filter. */
export const ACTIVITY = {
  signins: ['login.ok', 'login.failed', 'login.locked'],
  accounts: ['user.joined', 'signups.opened', 'signups.closed', 'user.renamed', 'user.disabled', 'user.enabled', 'user.deleted', 'user.signedOut', 'user.signedOutOthers', 'user.passwordChanged'],
  invites: ['invite.created', 'invite.used', 'invite.revoked'],
  resets: ['reset.created', 'reset.used'],
  rooms: ['room.removed', 'room.blocked', 'room.closed', 'room.callEnded'],
} as const;
export type ActivityGroup = keyof typeof ACTIVITY;
export type ActivityKind = (typeof ACTIVITY)[ActivityGroup][number];

export interface ActivityEvent {
  id: number;
  at: number;
  kind: ActivityKind;
  /** Usernames, or null: nobody signed in, or an account that has been deleted since. */
  actor: string | null;
  target: string | null;
  ip: string | null;
  detail: string | null;
}
