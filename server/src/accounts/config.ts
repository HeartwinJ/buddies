import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import express from 'express';
import { PASSWORD_MAX, PASSWORD_MIN, USERNAME_RE } from '../../../shared/accounts.ts';

export interface AccountsConfig {
  ownerName: string;
  ownerPassword: string;
  secret: string;
  /** Days the activity log is kept (0 = no age limit). */
  activityDays: number;
}

type Env = Record<string, string | undefined>;

/**
 * Settings for accounts, or null when they're off (no ADMIN_PASSWORD). Throws an Error with a readable message if a
 * setting can't work: starting without the accounts someone asked for would be worse.
 */
export function accountsConfig(env: Env, dataDir: string): AccountsConfig | null {
  const ownerPassword = env.ADMIN_PASSWORD ?? '';
  if (!ownerPassword) return null;
  const ownerName = env.ADMIN_USERNAME?.trim() || 'admin';
  if (!USERNAME_RE.test(ownerName)) throw new Error('ADMIN_USERNAME must be 3–32 characters: letters, digits, _ . -');
  if (ownerPassword.length > PASSWORD_MAX) throw new Error(`ADMIN_PASSWORD can be at most ${PASSWORD_MAX} characters`);
  if (ownerPassword.length < PASSWORD_MIN) console.warn(`[accounts] ADMIN_PASSWORD is short: use at least ${PASSWORD_MIN} characters, and preferably many more`);
  const activityDays = daysSetting(env, 'ACTIVITY_DAYS');
  if (env.SESSION_SECRET && env.SESSION_SECRET.length < 16) throw new Error('SESSION_SECRET is too short to be safe: use a long random one (openssl rand -hex 32), or leave it empty');
  return { ownerName, ownerPassword, secret: env.SESSION_SECRET || storedSecret(dataDir), activityDays };
}

/** For how many days something is kept: 365 unless set, 0 for no age limit. Throws if it isn't a number of days. */
export function daysSetting(env: Env, name: 'ACTIVITY_DAYS' | 'USAGE_DAYS'): number {
  const days = env[name]?.trim() ? Number(env[name]) : 365;
  if (!Number.isInteger(days) || days < 0) throw new Error(`${name} must be a whole number of days (0 = no age limit)`);
  return days;
}

/** Without SESSION_SECRET: a random one, made once and kept in the data directory, so restarts don't sign everyone out. */
function storedSecret(dataDir: string): string {
  const file = path.join(dataDir, 'session-secret');
  try {
    const kept = readFileSync(file, 'utf8').trim();
    if (kept.length >= 32) return kept;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  const secret = randomBytes(32).toString('base64url');
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(file, secret, { mode: 0o600 });
  // `mode` only applies to a new file.
  chmodSync(file, 0o600);
  return secret;
}

/**
 * TRUST_PROXY → Express's 'trust proxy': which proxies may say who the visitor is (X-Forwarded-For/-Proto). Unset
 * trusts none. 'true' is refused, because it believes whatever address the visitor claims.
 */
export function trustProxy(raw = ''): number | string | false {
  const v = raw.trim();
  if (v === '' || v === 'false') return false;
  if (v === 'true') throw new Error('TRUST_PROXY can’t be "true": set the number of proxies in front of the app, or their addresses');
  if (/^\d+$/.test(v)) return Number(v);
  try {
    express().set('trust proxy', v);
  } catch (err) {
    throw new Error(`TRUST_PROXY must be a number of proxies, or addresses separated by commas like "uniquelocal" or "10.0.0.0/8" (${(err as Error).message})`);
  }
  return v;
}
