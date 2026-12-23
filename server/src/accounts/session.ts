import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Session cookies: `b1.<userId>.<epoch>.<expiresAt>.<sid>.<HMAC-SHA256 of the rest>`. The signature only proves that we
 * issued it. Whether it still counts (account enabled, same epoch, not signed out) is checked by accounts.ts every
 * time it's used.
 */

/** Not WatchParty's name: on localhost, or under one parent domain, the two can end up in the same cookie header. */
export const SESSION_COOKIE = 'buddies_session';
export const SESSION_MS = 30 * 24 * 60 * 60_000;

export interface Session {
  userId: string;
  /** The account's sessionEpoch when it signed in; moving the epoch on ends every session of the account. */
  epoch: number;
  expiresAt: number;
  /** This session's own id, shared by every tab of the browser. */
  sid: string;
}

const sign = (secret: string, payload: string) => createHmac('sha256', secret).update(payload).digest('base64url');

export function newSession(userId: string, epoch: number, now: number): Session {
  return { userId, epoch, expiresAt: now + SESSION_MS, sid: randomBytes(18).toString('base64url') };
}

export function sealSession(secret: string, s: Session): string {
  const payload = `b1.${s.userId}.${s.epoch}.${s.expiresAt}.${s.sid}`;
  return `${payload}.${sign(secret, payload)}`;
}

/** The session in a cookie value if we signed it and it hasn't expired. */
export function openSession(secret: string, token: string | undefined, now: number): Session | null {
  const m = token && token.length < 300 && token.match(/^(b1\.([\w-]+)\.(\d+)\.(\d+)\.([\w-]+))\.([\w-]+)$/);
  if (!m) return null;
  const expected = Buffer.from(sign(secret, m[1]));
  const actual = Buffer.from(m[6]);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  const expiresAt = Number(m[4]);
  return expiresAt > now ? { userId: m[2], epoch: Number(m[3]), expiresAt, sid: m[5] } : null;
}

/** One cookie from a Cookie header. */
export function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return undefined;
}
