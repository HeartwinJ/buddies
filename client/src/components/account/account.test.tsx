import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { notifications } from '@mantine/notifications';

vi.mock('../../net.ts', async () => (await import('../../test/fakeNet.ts')).fakeNetModule);

import { fakeNet, fakeNetModule, resetFakeNet, socketHandlers } from '../../test/fakeNet.ts';
import { fail, fakeApi } from '../../test/fakeApi.ts';
import { renderWithTheme } from '../../test/render.tsx';
import '../../account.ts';
import { ConfirmHost } from '../Confirm.tsx';
import { AccountMenu } from './AccountMenu.tsx';
import { AccountOffer } from './AccountOffer.tsx';
import { usernameFrom } from './fields.tsx';

const handlers = Object.fromEntries((fakeNetModule.socket.on.mock.calls as unknown as [string, () => void][]).map(([ev, h]) => [ev, h]));
let user: { username: string; owner: boolean } | null;
let accounts = true;
let signUps = false;
let api: ReturnType<typeof fakeApi>;
const sam = { username: 'sam', owner: false };

beforeEach(() => {
  resetFakeNet();
  user = null;
  accounts = true;
  signUps = false;
  history.replaceState(null, '', '/');
  api = fakeApi({
    'GET /session': () => ({ accounts, signUps, user }),
    'POST /account/ticket': { ticket: 'T' },
    'POST /login': () => ((user = sam), { user }),
    'POST /logout': () => ((user = null), { ok: true }),
    'GET /account': () => ({ ...user, createdAt: new Date(2026, 2, 4).getTime() }),
    'POST /account/password': { ok: true },
    'POST /account/sign-out-others': { ok: true },
  });
});
afterEach(() => {
  act(() => notifications.clean());
  vi.unstubAllGlobals();
});

async function setup(ui = <AccountMenu />) {
  const r = renderWithTheme(
    <>
      {ui}
      <ConfirmHost />
    </>,
  );
  await act(async () => handlers.connect());
  return { u: userEvent.setup(), ...r };
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const dialog = () => screen.findByRole('dialog');

describe('AccountMenu', () => {
  it('shows nothing on a server without accounts', async () => {
    accounts = false;
    await setup();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('signs in: checks the fields, says what’s wrong, then closes', async () => {
    const { u } = await setup();
    await u.click(button('Sign in'));
    const d = within(await dialog());
    await u.click(d.getByRole('button', { name: 'Sign in' }));
    expect(d.getByRole('alert')).toHaveTextContent('Enter your username and password.');
    api.routes['POST /login'] = fail(401, 'wrong_login');
    await u.type(d.getByLabelText('Username'), 'sam');
    await u.type(d.getByLabelText('Password'), 'pw{Enter}');
    await waitFor(() => expect(d.getByRole('alert')).toHaveTextContent('Wrong username or password.'));
    api.routes['POST /login'] = fail(429, 'rate_limited', { retryAfter: 600 });
    await u.click(d.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(d.getByRole('alert')).toHaveTextContent('Wait 10 min'));
    api.routes['POST /login'] = () => ((user = sam), { user });
    await u.click(d.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(button('Account: sam')).toBeInTheDocument();
    expect(fakeNetModule.setName).toBeTypeOf('function');
  });

  it('makes an account while sign-up is open, also if that was opened after the page loaded', async () => {
    const { u } = await setup();
    signUps = true;
    await u.click(button('Sign in'));
    await u.click(await screen.findByRole('button', { name: 'Create an account' }));
    await u.click(button('I already have an account'));
    await u.click(button('Create an account'));
    const d = within(await screen.findByRole('dialog', { name: 'Create account' }));
    await u.type(d.getByLabelText('Username'), 'sam');
    await u.type(d.getByLabelText('Password'), 'sams-password');
    await u.type(d.getByLabelText('Password again'), 'sams-password');
    api.routes['POST /signup'] = fail(403, 'signups_closed');
    await u.click(d.getByRole('button', { name: 'Create account' }));
    expect(await d.findByRole('alert')).toHaveTextContent('Sign-up has just been closed.');
    api.routes['POST /signup'] = () => ((user = sam), { user });
    await u.click(d.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.last('POST /signup')!.body).toEqual({ username: 'sam', password: 'sams-password' });
    expect(button('Account: sam')).toBeInTheDocument();
  });

  it('offers no account while sign-up is closed', async () => {
    const { u } = await setup();
    await u.click(button('Sign in'));
    expect(within(await dialog()).getByText(/by invitation/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create an account' })).toBeNull();
  });

  it('the sign-in dialog can be closed', async () => {
    const { u } = await setup();
    await u.click(button('Sign in'));
    await dialog();
    await u.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('members get their account and sign out, not Admin', async () => {
    user = sam;
    const { u } = await setup(<AccountMenu inRoom />);
    expect(screen.getByText('Signed in as')).toBeInTheDocument();
    await u.click(button('Account: sam'));
    expect(screen.queryByRole('menuitem', { name: 'Admin' })).toBeNull();
    await u.click(await screen.findByRole('menuitem', { name: 'Sign out' }));
    expect(await screen.findByText('You’re signed out')).toBeInTheDocument();
    expect(screen.getByText('You’re playing as a guest')).toBeInTheDocument();
  });

  it('says so when signing out fails', async () => {
    user = sam;
    delete api.routes['POST /logout'];
    const { u } = await setup();
    await u.click(button('Account: sam'));
    await u.click(await screen.findByRole('menuitem', { name: 'Sign out' }));
    expect(await screen.findByText(/Couldn’t reach the server/)).toBeInTheDocument();
    expect(button('Account: sam')).toBeInTheDocument();
  });

  it('the owner gets Admin: here on Home, in a new tab from a room', async () => {
    user = { username: 'harper', owner: true };
    const { u, unmount } = await setup();
    await u.click(button('Account: harper'));
    await u.click(await screen.findByRole('menuitem', { name: 'Admin' }));
    expect(location.pathname).toBe('/admin');
    unmount();
    const again = await setup(<AccountMenu inRoom />);
    await again.u.click(button('Account: harper'));
    const link = await screen.findByRole('menuitem', { name: 'Admin' });
    expect(link).toHaveAttribute('href', '/admin');
    expect(link).toHaveAttribute('target', '_blank');
  });
});

describe('following another tab', () => {
  const become = async (who: typeof user) => {
    user = who;
    await act(async () => handlers['account:changed']());
  };
  const gone = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  it('a sign-in dialog closes when signed in elsewhere, and stays closed after signing out', async () => {
    const { u } = await setup();
    await u.click(button('Sign in'));
    await dialog();
    await become(sam);
    await gone();
    await become(null);
    expect(button('Sign in')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('the account dialog closes with its account, and doesn’t come back', async () => {
    user = sam;
    const { u } = await setup();
    const open = async (name: string) => {
      await u.click(button(`Account: ${name}`));
      await u.click(await screen.findByRole('menuitem', { name: 'Your account' }));
      return within(await dialog());
    };
    await open('sam');
    await become(null);
    await gone();
    await become(sam);
    expect(screen.queryByRole('dialog')).toBeNull();

    // Switched to another account while a question about the first was open: the answer does nothing.
    const d = await open('sam');
    await u.click(await d.findByRole('button', { name: 'Sign out others' }));
    const ask = within(await screen.findByRole('dialog', { name: 'Sign out other devices?' }));
    await become({ username: 'amy', owner: false });
    await u.click(ask.getByRole('button', { name: 'Sign them out' }));
    await gone();
    expect(api.last('POST /account/sign-out-others')).toBeUndefined();
    expect(await (await open('amy')).findByText('amy')).toBeInTheDocument();
  });
});

describe('AccountDialog', () => {
  async function open(who = sam) {
    user = who;
    const r = await setup();
    await r.u.click(button(/^Account: /));
    await r.u.click(await screen.findByRole('menuitem', { name: 'Your account' }));
    return { ...r, d: within(await dialog()) };
  }

  it('shows who you are and since when; the owner’s password is in the settings', async () => {
    const { d, u } = await open({ username: 'harper', owner: true });
    expect(await d.findByText('Member since March 4, 2026')).toBeInTheDocument();
    expect(d.getByText('Owner')).toBeInTheDocument();
    expect(d.getByText('ADMIN_PASSWORD')).toBeInTheDocument();
    expect(d.queryByLabelText('Current password')).toBeNull();
    await u.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('says so when it can’t load', async () => {
    api.routes['GET /account'] = fail(401, 'signed_out');
    const { d } = await open();
    expect(await d.findByText(/You’ve been signed out/)).toBeInTheDocument();
  });

  it('changes the password', async () => {
    const { d, u } = await open();
    const current = await d.findByLabelText('Current password');
    const [next, again] = [d.getByLabelText('New password'), d.getByLabelText('New password again')];
    const submit = () => u.click(d.getByRole('button', { name: 'Change password' }));
    await submit();
    expect(d.getByText('Enter your current password.')).toBeInTheDocument();
    await u.type(current, 'old-password');
    await u.type(next, 'short');
    await submit();
    expect(d.getByText('Use at least 8 characters.')).toBeInTheDocument();
    await u.type(next, '-no-more');
    await submit();
    expect(d.getByText('The passwords don’t match.')).toBeInTheDocument();
    expect(api.last('POST /account/password')).toBeUndefined();
    await u.type(again, 'short-no-more');
    api.routes['POST /account/password'] = fail(401, 'wrong_password');
    await submit();
    expect(await d.findByText('That isn’t your current password.')).toBeInTheDocument();
    api.routes['POST /account/password'] = { ok: true };
    await submit();
    expect(await screen.findByText(/Password changed/)).toBeInTheDocument();
    expect(api.last('POST /account/password')!.body).toEqual({ current: 'old-password', next: 'short-no-more' });
    expect(current).toHaveValue('');
  });

  it('signs other devices out after asking', async () => {
    const { d, u } = await open();
    await u.click(await d.findByRole('button', { name: 'Sign out others' }));
    const ask = async () => within(await screen.findByRole('dialog', { name: 'Sign out other devices?' }));
    await u.click((await ask()).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(1));
    expect(api.last('POST /account/sign-out-others')).toBeUndefined();
    await u.click(d.getByRole('button', { name: 'Sign out others' }));
    await u.click((await ask()).getByRole('button', { name: 'Sign them out' }));
    expect(await screen.findByText('Your other devices are signed out')).toBeInTheDocument();
  });

  it('signs out here, closing itself; a failure keeps it open', async () => {
    const { d, u } = await open();
    const ok = api.routes['POST /logout'];
    delete api.routes['POST /logout'];
    await u.click(await d.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText(/Couldn’t reach the server/)).toBeInTheDocument();
    api.routes['POST /logout'] = ok;
    await u.click(d.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(button('Sign in')).toBeInTheDocument();
  });
});

describe('AccountOffer', () => {
  const offered = (token: string) => act(async () => socketHandlers.filter(([ev]) => ev === 'account:offered').at(-1)![1]({ by: 'Harper', token }));

  it('asks when invited, suggests the nickname, and creates the account', async () => {
    fakeNet.getName.mockReturnValue('Sam Lee');
    api.routes['POST /invites/accept'] = fail(410, 'expired');
    const { u } = await setup(<AccountOffer />);
    expect(screen.queryByRole('dialog')).toBeNull();
    await offered('ONE');
    const d = within(await screen.findByRole('dialog', { name: 'Create an account?' }));
    expect(d.getByText('Harper')).toBeInTheDocument();
    expect(d.getByLabelText('Username')).toHaveValue('Sam-Lee');
    // Keys meant for the game do nothing.
    await u.keyboard('x{Escape}');
    expect(d.getByLabelText('Username')).toHaveValue('Sam-Lee');
    await u.type(d.getByLabelText('Password'), 'sams-password');
    await u.type(d.getByLabelText('Password again'), 'sams-password');
    await u.click(d.getByRole('button', { name: 'Create account' }));
    expect(await d.findByRole('alert')).toHaveTextContent('This invite doesn’t work any more.');
    api.routes['POST /invites/accept'] = () => ((user = sam), { user });
    await u.click(d.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.last('POST /invites/accept')!.body).toEqual({ token: 'ONE', username: 'Sam-Lee', password: 'sams-password' });
  });

  it('can wait, and can be asked again', async () => {
    const { u } = await setup(<AccountOffer />);
    await offered('ONE');
    await u.click(await screen.findByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await offered('ONE');
    expect(await dialog()).toBeInTheDocument();
  });

  it('suggests only names that are allowed', () => {
    expect([' Zoë  B ', '🎲', 'Al', 'x'.repeat(40)].map(usernameFrom)).toEqual(['Zoe-B', '', '', 'x'.repeat(32)]);
  });
});
