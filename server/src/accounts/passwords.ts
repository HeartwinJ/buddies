import { randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';
import { PASSWORD_MAX } from '../../../shared/accounts.ts';

/**
 * Passwords are hashed with scrypt and a random salt, stored as `scrypt$N$r$p$salt$key` (base64url). The parameters
 * are stored too, so the cost can be raised later without breaking existing hashes.
 */
const PARAMS = { N: 16384, r: 8, p: 1 };
const KEY_LENGTH = 32;
type Params = typeof PARAMS;

const options = (p: Params) => ({ ...p, maxmem: 64 * 1024 * 1024 });

/** Too many passwords are being checked at once; the API answers 503. */
export class Busy extends Error {
  readonly status = 503;
}

/**
 * Hashing takes memory and one of Node's few worker threads, which files need too. So only this many run at once, a
 * limited number wait their turn, and the rest are turned away.
 */
export const HASHES = { running: 2, waiting: 30 };
let running = 0;
const waiting: (() => void)[] = [];

async function derive(password: string, salt: Buffer, length: number, params: Params): Promise<Buffer> {
  if (running < HASHES.running) running++;
  else if (waiting.length >= HASHES.waiting) throw new Busy('too many passwords to check');
  // Whoever finishes hands their place over.
  else await new Promise<void>((go) => waiting.push(go));
  try {
    return await scryptAsync(password, salt, length, params);
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

function scryptAsync(password: string, salt: Buffer, length: number, params: Params): Promise<Buffer> {
  return new Promise((resolve, reject) => scrypt(password, salt, length, options(params), (err, key) => (err ? reject(err) : resolve(key))));
}

const format = (salt: Buffer, key: Buffer) => ['scrypt', PARAMS.N, PARAMS.r, PARAMS.p, salt.toString('base64url'), key.toString('base64url')].join('$');

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return format(salt, await derive(password, salt, KEY_LENGTH, PARAMS));
}

/** For startup only (the owner's password). */
export function hashPasswordSync(password: string): string {
  const salt = randomBytes(16);
  return format(salt, scryptSync(password, salt, KEY_LENGTH, options(PARAMS)));
}

function parse(stored: string) {
  const m = stored.match(/^scrypt\$(\d+)\$(\d+)\$(\d+)\$([\w-]+)\$([\w-]+)$/);
  if (!m) return null;
  return { params: { N: Number(m[1]), r: Number(m[2]), p: Number(m[3]) }, salt: Buffer.from(m[4], 'base64url'), key: Buffer.from(m[5], 'base64url') };
}

/** Whether `password` (straight from a client) matches the stored hash. */
export async function verifyPassword(password: unknown, stored: string): Promise<boolean> {
  const h = parse(stored);
  if (!h || typeof password !== 'string' || password.length > PASSWORD_MAX) return false;
  return timingSafeEqual(await derive(password, h.salt, h.key.length, h.params), h.key);
}

/** For startup only (has ADMIN_PASSWORD changed?). */
export function verifyPasswordSync(password: string, stored: string): boolean {
  const h = parse(stored);
  return !!h && timingSafeEqual(scryptSync(password, h.salt, h.key.length, options(h.params)), h.key);
}

let dummy: string | undefined;
/** Checked when the username doesn't exist, so that takes as long as a wrong password (no probing for usernames). */
export function dummyHash(): string {
  return (dummy ??= hashPasswordSync(randomBytes(16).toString('hex')));
}
