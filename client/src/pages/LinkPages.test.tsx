import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { notifications } from '@mantine/notifications';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);

import { fakeNetModule } from '../test/fakeNet.ts';
import { fail, fakeApi } from '../test/fakeApi.ts';
import { renderWithTheme } from '../test/render.tsx';
import { navigate } from '../ui.ts';
import { LinkPage } from './LinkPages.tsx';

const connect = (fakeNetModule.socket.on.mock.calls as unknown as [string, () => void][]).find(([ev]) => ev === 'connect')![1];
let user: { username: string; owner: boolean } | null = null;
let api: ReturnType<typeof fakeApi>;
beforeEach(() => {
  user = null;
  history.replaceState(null, '', '/invite#tok');
  api = fakeApi({
    'GET /session': () => ({ accounts: true, user }),
    'POST /account/ticket': { ticket: 'T' },
    'POST /invites/check': { ok: true },
    'POST /invites/accept': (b: { username: string }) => ((user = { username: b.username, owner: false }), { user }),
    'POST /resets/check': { username: 'sam' },
    'POST /resets/use': { ok: true },
    'POST /login': () => ((user = { username: 'sam', owner: false }), { user }),
  });
});
afterEach(() => {
  act(() => notifications.clean());
  vi.unstubAllGlobals();
});

const u = userEvent.setup();
const click = (name: string) => u.click(screen.getByRole('button', { name }));

describe('InvitePage', () => {
  it('makes an account after checking the fields, and goes home signed in', async () => {
    renderWithTheme(<LinkPage kind="invite" />);
    expect(screen.getByText('Checking the link…')).toBeInTheDocument();
    await u.type(await screen.findByLabelText('Username'), 'a b');
    await click('Create account');
    expect(screen.getByText('3–32 letters, digits, dots, dashes or underscores.')).toBeInTheDocument();
    expect(screen.getByText('Use at least 8 characters.')).toBeInTheDocument();
    expect(api.last('POST /invites/accept')).toBeUndefined();
    await u.clear(screen.getByLabelText('Username'));
    await u.type(screen.getByLabelText('Username'), 'sam');
    await u.type(screen.getByLabelText('Password'), 'sams-password');
    await u.type(screen.getByLabelText('Password again'), 'sams-password');

    api.routes['POST /invites/accept'] = fail(409, 'taken');
    await click('Create account');
    expect(await screen.findByText('That username is taken. Try another one.')).toBeInTheDocument();
    api.routes['POST /invites/accept'] = fail(429, 'rate_limited', { retryAfter: 60 });
    await click('Create account');
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many tries');
    api.routes['POST /invites/accept'] = { user: {} };
    await click('Create account');
    await waitFor(() => expect(location.pathname).toBe('/'));
    expect(api.last('POST /invites/accept')!.body).toEqual({ token: 'tok', username: 'sam', password: 'sams-password' });
    expect(await screen.findByText('Welcome, sam! You’re signed in.')).toBeInTheDocument();
  });

  it.each([
    ['used', 'This link was already used'],
    ['expired', 'This link has expired'],
    ['not_found', 'This link doesn’t work'],
    ['accounts_off', 'This link doesn’t work'],
  ])('a link that is %s is a dead end with a way home', async (error, title) => {
    api.routes['POST /invites/check'] = fail(410, error);
    renderWithTheme(<LinkPage kind="invite" />);
    expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    await click('Home');
    expect(location.pathname).toBe('/');
  });

  it('can check again after a network error; a link used meanwhile is a dead end', async () => {
    delete api.routes['POST /invites/check'];
    renderWithTheme(<LinkPage kind="invite" />);
    expect(await screen.findByText(/Couldn’t reach the server/)).toBeInTheDocument();
    api.routes['POST /invites/check'] = { ok: true };
    await click('Try again');
    await u.type(await screen.findByLabelText('Username'), 'sam');
    await u.type(screen.getByLabelText('Password'), 'sams-password');
    await u.type(screen.getByLabelText('Password again'), 'sams-password');
    api.routes['POST /invites/accept'] = fail(410, 'used');
    await click('Create account');
    expect(await screen.findByRole('heading', { name: 'This link was already used' })).toBeInTheDocument();
  });

  it('starts over when another link is opened in the same tab', async () => {
    renderWithTheme(<LinkPage kind="invite" />);
    await u.type(await screen.findByLabelText('Username'), 'sam');
    act(() => navigate('/invite#other'));
    expect(await screen.findByLabelText('Username')).toHaveValue('');
    expect(api.last('POST /invites/check')!.body).toEqual({ token: 'other' });
  });

  it('says so if you’re signed in already', async () => {
    user = { username: 'harper', owner: true };
    renderWithTheme(<LinkPage kind="invite" />);
    await act(async () => connect());
    expect(await screen.findByText(/You’re signed in as harper/)).toBeInTheDocument();
  });
});

describe('ResetPage', () => {
  const fill = async (a: string, b: string) => {
    await u.clear(await screen.findByLabelText('Password'));
    await u.clear(screen.getByLabelText('Password again'));
    await u.type(screen.getByLabelText('Password'), a);
    await u.type(screen.getByLabelText('Password again'), b);
    await click('Change password');
  };

  it('sets a new password, then offers to sign in with it', async () => {
    renderWithTheme(<LinkPage kind="reset" />);
    expect(await screen.findByText('sam')).toBeInTheDocument();
    await fill('new-password', 'other-password');
    expect(screen.getByText('The passwords don’t match.')).toBeInTheDocument();
    api.routes['POST /resets/use'] = fail(500, 'server_error');
    await fill('new-password', 'new-password');
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
    api.routes['POST /resets/use'] = { ok: true };
    await fill('new-password', 'new-password');
    expect(await screen.findByRole('heading', { name: 'Password changed' })).toBeInTheDocument();
    expect(api.last('POST /resets/use')!.body).toEqual({ token: 'tok', password: 'new-password' });

    await click('Sign in');
    await screen.findByRole('dialog');
    await u.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await click('Sign in');
    await screen.findByRole('dialog');
    await u.type(screen.getByLabelText('Username'), 'sam');
    await u.type(screen.getByLabelText('Password'), 'new-password{Enter}');
    await waitFor(() => expect(location.pathname).toBe('/'));
  });

  it('home without signing in; a link that stopped working meanwhile', async () => {
    const { unmount } = renderWithTheme(<LinkPage kind="reset" />);
    await fill('new-password', 'new-password');
    await screen.findByRole('heading', { name: 'Password changed' });
    await click('Home');
    expect(location.pathname).toBe('/');
    unmount();
    history.replaceState(null, '', '/reset#tok');
    renderWithTheme(<LinkPage kind="reset" />);
    api.routes['POST /resets/use'] = fail(410, 'expired');
    await fill('new-password', 'new-password');
    expect(await screen.findByRole('heading', { name: 'This link has expired' })).toBeInTheDocument();
  });
});
