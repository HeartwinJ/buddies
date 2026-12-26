import { useSyncExternalStore } from 'react';
import type { AccountInfo, SessionInfo, SessionUser } from '../../shared/accounts.ts';
import { LIMITS } from '../../shared/protocol.ts';
import { getName, setName, socket } from './net.ts';

/**
 * Who you're signed in as. Accounts are optional: everything here is in addition to the token + nickname identity in
 * net.ts, which stays the same whether you're signed in or not.
 */

export interface AccountState {
  /** Null until the server has answered. */
  accounts: boolean | null;
  /** Whether anyone can make an account right now, without an invite. */
  signUps: boolean;
  user: SessionUser | null;
}

let state: AccountState = { accounts: null, signUps: false, user: null };
const listeners = new Set<() => void>();

export function useAccount(): AccountState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

function adopt(next: AccountState) {
  state = next;
  // Only ever fills an empty nickname.
  if (next.user && !getName()) setName(next.user.username.slice(0, LIMITS.nameLength));
  listeners.forEach((l) => l());
}

// ---------- requests ----------

export type ApiResult<T = object> = { ok: true; data: T } | { ok: false; error: string; retryAfter?: number };

/** Call the server's JSON API. Failures come back as a code from the server, or 'offline'. */
export async function api<T = object>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: object): Promise<ApiResult<T>> {
  try {
    const res = await fetch(`/api${path}`, { method, ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
    const data = await res.json();
    return res.ok ? { ok: true, data } : { ok: false, error: String(data.error), retryAfter: data.retryAfter };
  } catch {
    return { ok: false, error: 'offline' };
  }
}

/** Wording for the codes that can come up anywhere; pass `own` for the ones only this action knows. */
export function errorText(r: { error: string; retryAfter?: number }, own: Record<string, string> = {}): string {
  if (own[r.error]) return own[r.error];
  if (r.error === 'rate_limited') return `Too many tries. Wait ${Math.ceil((r.retryAfter ?? 60) / 60)} min and try again.`;
  if (r.error === 'signed_out') return 'You’ve been signed out. Sign in and try again.';
  if (r.error === 'busy') return 'The server is busy. Try again in a moment.';
  if (r.error === 'offline') return 'Couldn’t reach the server. Check your connection and try again.';
  return 'Something went wrong. Try again.';
}

// ---------- staying in step with the server ----------

let asked = 0;
/** Ask the server who we are. */
export async function refresh() {
  const mine = ++asked;
  const r = await api<SessionInfo>('GET', '/session');
  if (r.ok && mine === asked) adopt({ accounts: r.data.accounts, signUps: r.data.signUps, user: r.data.user });
}

/** After the session cookie changed: have the socket we already have follow it, without leaving the room. */
async function follow() {
  await refresh();
  if (!state.user) return;
  const r = await api<{ ticket: string }>('POST', '/account/ticket');
  if (r.ok) socket.timeout(8000).emit('account:attach', { ticket: r.data.ticket }, () => {});
}

/** Tell this browser's other tabs (they share the cookie), and follow it here. */
function cookieChanged(): Promise<void> {
  try {
    localStorage.setItem('buddies.session', String(Date.now()));
  } catch {
    /* private mode etc. */
  }
  return follow();
}
window.addEventListener('storage', (e) => {
  if (e.key === 'buddies.session') void follow();
});
// A new connection brings the cookie along by itself.
socket.on('connect', () => void refresh());
// Signed out or renamed by the server, or signed in to another account in another tab.
socket.on('account:changed', () => void follow());

// ---------- actions ----------

/** Run a request that changes the session, then catch up with it. */
async function change(path: string, body?: object): Promise<ApiResult> {
  const r = await api('POST', path, body);
  if (r.ok) await cookieChanged();
  return r;
}

export const signIn = (username: string, password: string) => change('/login', { username, password });
export const signUp = (username: string, password: string) => change('/signup', { username, password });
export const signOut = () => change('/logout');
export const acceptInvite = (token: string, username: string, password: string) => change('/invites/accept', { token, username, password });
export const changePassword = (current: string, next: string) => change('/account/password', { current, next });
export const signOutOthers = () => change('/account/sign-out-others');
export const loadAccount = () => api<AccountInfo>('GET', '/account');
