import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { fail, fakeApi } from './test/fakeApi.ts';

const net = vi.hoisted(() => {
  const n = {
    handlers: {} as Record<string, () => void>,
    emitted: [] as unknown[][],
    name: '',
  };
  return n;
});
vi.mock('./net.ts', () => ({
  getName: () => net.name,
  setName: (v: string) => (net.name = v),
  socket: {
    on: (ev: string, h: () => void) => (net.handlers[ev] = h),
    timeout: () => ({
      emit: (...a: unknown[]) => {
        net.emitted.push(a);
        (a.at(-1) as () => void)();
      },
    }),
  },
}));

type Account = typeof import('./account.ts');
let account: Account;
let session: { accounts: boolean; user: { username: string; owner: boolean } | null };
let api: ReturnType<typeof fakeApi>;
let listeners: [string, EventListener][] = [];
const sam = { username: 'sam', owner: false };

beforeEach(async () => {
  net.name = '';
  net.emitted.length = 0;
  localStorage.clear();
  session = { accounts: true, user: null };
  api = fakeApi({
    'GET /session': () => ({ ...session }),
    'POST /account/ticket': { ticket: 'T' },
    'POST /login': () => {
      session.user = sam;
      return { user: sam };
    },
    'POST /logout': () => {
      session.user = null;
      return { ok: true };
    },
  });
  vi.resetModules();
  const listen = vi.spyOn(window, 'addEventListener');
  account = await import('./account.ts');
  listeners = listen.mock.calls.map(([ev, h]) => [ev, h as EventListener]);
  listen.mockRestore();
});
afterEach(() => {
  // Every test has its own copy of the module; the earlier ones must not keep listening.
  for (const [ev, h] of listeners) window.removeEventListener(ev, h);
  vi.unstubAllGlobals();
});

const state = () => renderHook(() => account.useAccount()).result.current;

describe('the session', () => {
  it('is asked for on every connection, which already carries the cookie', async () => {
    expect(state()).toEqual({ accounts: null, signUps: false, user: null });
    session.user = sam;
    await act(async () => net.handlers.connect());
    expect(state()).toEqual({ accounts: true, user: sam });
    expect(net.emitted).toEqual([]);
  });

  it('stays as it was when the server can’t be reached', async () => {
    await act(async () => net.handlers.connect());
    delete api.routes['GET /session'];
    await act(async () => net.handlers.connect());
    expect(state()).toEqual({ accounts: true, user: null });
  });

  it('the latest answer wins, whatever order they arrive in', async () => {
    let first!: (v: object) => void;
    api.routes['GET /session'] = () => new Promise((r) => (first = r));
    net.handlers.connect();
    await vi.waitFor(() => expect(first).toBeTruthy());
    api.routes['GET /session'] = { accounts: true, user: sam };
    await act(async () => net.handlers.connect());
    await act(async () => first({ accounts: true, user: null }));
    expect(state().user).toEqual(sam);
  });
});

describe('signing in and out', () => {
  it('brings the live socket along with a ticket, and tells other tabs', async () => {
    let r;
    await act(async () => (r = await account.signIn('sam', 'pw')));
    expect(r).toMatchObject({ ok: true });
    expect(api.last('POST /login')!.body).toEqual({ username: 'sam', password: 'pw' });
    expect(net.emitted).toEqual([['account:attach', { ticket: 'T' }, expect.any(Function)]]);
    expect(localStorage.getItem('buddies.session')).toBeTruthy();
    expect(state().user).toEqual(sam);
    await act(async () => void (await account.signOut()));
    expect(state().user).toBeNull();
    expect(net.emitted).toHaveLength(1);
  });

  it('a refusal changes nothing', async () => {
    api.routes['POST /login'] = fail(401, 'wrong_login');
    expect(await account.signIn('sam', 'pw')).toEqual({ ok: false, error: 'wrong_login', retryAfter: undefined });
    expect(api.calls).toHaveLength(1);
    expect(localStorage.getItem('buddies.session')).toBeNull();
  });

  it('works when storage doesn’t', async () => {
    vi.stubGlobal('localStorage', {
      setItem() {
        throw new Error('denied');
      },
    });
    await act(async () => void (await account.signIn('sam', 'pw')));
    expect(state().user).toEqual(sam);
  });

  it('follows other tabs, and the server saying something changed', async () => {
    session.user = sam;
    await act(async () => void window.dispatchEvent(new StorageEvent('storage', { key: 'buddies.name' })));
    expect(api.calls).toHaveLength(0);
    await act(async () => void window.dispatchEvent(new StorageEvent('storage', { key: 'buddies.session' })));
    await waitFor(() => expect(net.emitted).toHaveLength(1));
    session.user = null;
    await act(async () => net.handlers['account:changed']());
    await waitFor(() => expect(state().user).toBeNull());
    // Signed in according to the page, but no ticket: nothing to send.
    session.user = sam;
    api.routes['POST /account/ticket'] = fail(401, 'signed_out');
    await act(async () => net.handlers['account:changed']());
    expect(net.emitted).toHaveLength(1);
  });
});

describe('the nickname', () => {
  it('is filled from the username when empty, cut to size, and never replaced', async () => {
    session.user = { username: 'a-very-long-username-indeed', owner: false };
    await act(async () => net.handlers.connect());
    expect(net.name).toBe('a-very-long-username');
    session.user = sam;
    await act(async () => net.handlers.connect());
    expect(net.name).toBe('a-very-long-username');
  });
});

it('errorText: the action’s own wording first, then the general ones', () => {
  const { errorText } = account;
  expect(errorText({ error: 'taken' }, { taken: 'Taken!' })).toBe('Taken!');
  expect(errorText({ error: 'rate_limited', retryAfter: 61 })).toBe('Too many tries. Wait 2 min and try again.');
  expect(errorText({ error: 'rate_limited' })).toContain('Wait 1 min');
  expect(errorText({ error: 'signed_out' })).toMatch(/signed out/);
  expect(errorText({ error: 'busy' })).toMatch(/busy/);
  expect(errorText({ error: 'offline' })).toMatch(/reach the server/);
  expect(errorText({ error: 'whatever' })).toBe('Something went wrong. Try again.');
});
