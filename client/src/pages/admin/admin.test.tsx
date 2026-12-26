import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { notifications } from '@mantine/notifications';

vi.mock('../../net.ts', async () => (await import('../../test/fakeNet.ts')).fakeNetModule);

import type { ActivityEvent, AdminInvite, AdminUser } from '../../../../shared/accounts.ts';
import { ACTIVITY } from '../../../../shared/accounts.ts';
import { fakeNetModule } from '../../test/fakeNet.ts';
import { fail, fakeApi } from '../../test/fakeApi.ts';
import { renderWithTheme } from '../../test/render.tsx';
import { ConfirmHost } from '../../components/Confirm.tsx';
import { describe as sentence } from './ActivityTab.tsx';
import { AdminPage } from './AdminPage.tsx';
import { sortUsers } from './PeopleTab.tsx';
import { formatAgo, formatDate, formatUntil } from './shared.tsx';

const connect = (fakeNetModule.socket.on.mock.calls as unknown as [string, () => void][]).find(([ev]) => ev === 'connect')![1];
const DAY = 24 * 60 * 60_000;
const now = Date.now();
const person = (username: string, patch: Partial<AdminUser> = {}): AdminUser => ({ id: `id-${username}`, username, owner: false, disabled: false, online: false, createdAt: now - 90 * DAY, lastSeenAt: null, ...patch });
const inviteRow = (id: number, patch: Partial<AdminInvite> = {}): AdminInvite => ({ id, note: null, createdAt: now, expiresAt: now + 3 * DAY, usedAt: null, usedBy: null, ...patch });
const event = (id: number, kind: ActivityEvent['kind'], patch: Partial<ActivityEvent> = {}): ActivityEvent => ({ id, at: now, kind, actor: 'harper', target: 'sam', ip: '203.0.113.7', detail: null, ...patch });

let me: { username: string; owner: boolean } | null;
let accounts = true;
let users: AdminUser[];
let invites: AdminInvite[];
let signUps: boolean;
let api: ReturnType<typeof fakeApi>;

beforeEach(() => {
  me = { username: 'harper', owner: true };
  accounts = true;
  history.replaceState(null, '', '/admin');
  users = [person('sam', { online: true, lastSeenAt: now }), person('harper', { id: 'owner', owner: true }), person('old', { disabled: true, lastSeenAt: now - 3 * DAY }), person('zoe')];
  invites = [];
  signUps = false;
  api = fakeApi({
    'GET /session': () => ({ accounts, user: me }),
    'GET /admin/users': () => users,
    'GET /admin/invites': () => invites,
    'POST /admin/invites': { token: 'TOKEN', expiresAt: now + 7 * DAY },
    'GET /admin/settings': () => ({ signUps }),
    'PATCH /admin/settings': (b: { signUps: boolean }) => ((signUps = b.signUps), { signUps }),
    'GET /admin/activity': { events: [], more: false },
  });
});
afterEach(() => {
  act(() => notifications.clean());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const u = userEvent.setup();
async function open() {
  const r = renderWithTheme(
    <>
      <AdminPage />
      <ConfirmHost />
    </>,
  );
  await act(async () => connect());
  return r;
}
async function openPeople() {
  const r = await open();
  await screen.findByRole('list', { name: 'Accounts' });
  return r;
}
const names = () => within(screen.getByRole('list', { name: 'Accounts' })).getAllByRole('listitem').map((li) => li.querySelector('.ellipsis')!.textContent);
async function menu(name: string, action: string) {
  await u.click(screen.getByRole('button', { name: `Options for ${name}` }));
  await u.click(await screen.findByRole('menuitem', { name: action }));
}
const confirm = async (title: string, action: string) => u.click(within(await screen.findByRole('dialog', { name: title })).getByRole('button', { name: action }));

describe('who gets in', () => {
  it('waits for the answer, then refuses a guest but offers to sign in', async () => {
    me = null;
    await open();
    expect(await screen.findByRole('heading', { name: 'This page is for the owner' })).toBeInTheDocument();
    expect(document.title).toBe('Admin · Buddies');
    await u.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByRole('dialog');
    await u.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await u.click(screen.getByRole('button', { name: 'Home' }));
    expect(location.pathname).toBe('/');
    expect(api.calls.some((c) => c.route.includes('/admin'))).toBe(false);
  });
  it('refuses members, and everyone when accounts are off', async () => {
    me = { username: 'sam', owner: false };
    const { unmount } = await open();
    expect(await screen.findByRole('heading', { name: 'This page is for the owner' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
    unmount();
    me = null;
    accounts = false;
    await open();
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
  });
});

describe('the page', () => {
  it('keeps the section in the address', async () => {
    const { unmount } = await openPeople();
    await u.click(screen.getByRole('tab', { name: 'Activity' }));
    expect(location.hash).toBe('#activity');
    expect(await screen.findByText('Nothing here yet.')).toBeInTheDocument();
    unmount();
    await open();
    expect(await screen.findByRole('tab', { name: 'Activity' })).toHaveAttribute('aria-selected', 'true');
    await u.click(screen.getByRole('button', { name: 'Buddies home' }));
    expect(location.pathname).toBe('/');
  });

  it('refreshes while visible, and keeps what it has when that fails', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await openPeople();
    users = [...users, person('new')];
    await act(async () => void (await vi.advanceTimersByTimeAsync(15_000)));
    expect(names()).toContain('new');
    delete api.routes['GET /admin/users'];
    await act(async () => void (await vi.advanceTimersByTimeAsync(15_000)));
    expect(names()).toContain('new');
    const count = api.calls.length;
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    await act(async () => void (await vi.advanceTimersByTimeAsync(15_000)));
    expect(api.calls.length).toBe(count);
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
    expect(api.calls.length).toBeGreaterThan(count);
  });

  it('offers to try again when nothing loaded', async () => {
    delete api.routes['GET /admin/users'];
    api.routes['GET /admin/invites'] = fail(401, 'signed_out');
    await open();
    expect(await screen.findByText(/Couldn’t reach the server/)).toBeInTheDocument();
    api.routes['GET /admin/users'] = () => users;
    api.routes['GET /admin/invites'] = () => invites;
    for (const b of screen.getAllByRole('button', { name: 'Try again' })) await u.click(b);
    expect(await screen.findByRole('list', { name: 'Accounts' })).toBeInTheDocument();
    expect(await screen.findByText('No open invites.')).toBeInTheDocument();
  });
});

describe('accounts', () => {
  it('lists the owner first, then by who’s around; and searches', async () => {
    await openPeople();
    expect(names()).toEqual(['harper', 'sam', 'zoe', 'old']);
    expect(screen.getByText('Online now')).toBeInTheDocument();
    expect(screen.getByText(/Seen 3 days ago/)).toBeInTheDocument();
    expect(screen.getAllByText(/Not seen yet/)).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Options for harper' })).toBeNull();
    await u.type(screen.getByLabelText('Search accounts'), ' SA');
    expect(names()).toEqual(['sam']);
    await u.type(screen.getByLabelText('Search accounts'), 'xx');
    expect(screen.getByText('Nobody matches.')).toBeInTheDocument();
  });

  it('sortUsers: last seen, then name', () => {
    const list = [person('b'), person('a'), person('c', { lastSeenAt: 5 }), person('d', { lastSeenAt: 9 })];
    expect(sortUsers(list).map((x) => x.username)).toEqual(['d', 'c', 'a', 'b']);
  });

  it('asks before anything drastic, and does nothing if you cancel', async () => {
    await openPeople();
    for (const [action, title] of [
      ['Disable', 'Disable sam?'],
      ['Sign out everywhere', 'Sign sam out everywhere?'],
      ['Delete account', 'Delete sam?'],
    ]) {
      await menu('sam', action);
      await confirm(title, 'Cancel');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    }
    expect(api.calls.every((c) => c.route.startsWith('GET'))).toBe(true);
  });

  it('disables, enables, signs out and deletes', async () => {
    api.routes['PATCH /admin/users/id-sam'] = { ok: true };
    api.routes['PATCH /admin/users/id-old'] = { ok: true };
    api.routes['POST /admin/users/id-sam/sign-out'] = { ok: true };
    api.routes['DELETE /admin/users/id-sam'] = { ok: true };
    await openPeople();
    await menu('sam', 'Disable');
    await confirm('Disable sam?', 'Disable');
    expect(await screen.findByText('sam is disabled')).toBeInTheDocument();
    expect(api.last('PATCH /admin/users/id-sam')!.body).toEqual({ disabled: true });
    await menu('old', 'Enable');
    expect(await screen.findByText('old is enabled again')).toBeInTheDocument();
    await menu('sam', 'Sign out everywhere');
    await confirm('Sign sam out everywhere?', 'Sign out');
    expect(await screen.findByText('sam is signed out everywhere')).toBeInTheDocument();
    act(() => notifications.clean());
    await menu('sam', 'Delete account');
    users = users.filter((x) => x.username !== 'sam');
    await confirm('Delete sam?', 'Delete account');
    expect(await screen.findByText('sam is deleted')).toBeInTheDocument();
    await waitFor(() => expect(names()).not.toContain('sam'));
  });

  it('says what went wrong', async () => {
    api.routes['PATCH /admin/users/id-old'] = fail(404, 'not_found');
    await openPeople();
    await menu('old', 'Enable');
    expect(await screen.findByText('That isn’t there any more.')).toBeInTheDocument();
  });

  it('renames', async () => {
    api.routes['PATCH /admin/users/id-sam'] = fail(409, 'taken');
    await openPeople();
    await menu('sam', 'Rename');
    const d = within(await screen.findByRole('dialog', { name: 'Rename sam' }));
    const field = d.getByLabelText('Username');
    await u.clear(field);
    await u.type(field, 'x{Enter}');
    expect(d.getByText(/3–32 letters/)).toBeInTheDocument();
    await u.clear(field);
    await u.type(field, 'sammy{Enter}');
    expect(await d.findByText('Someone else has that name.')).toBeInTheDocument();
    api.routes['PATCH /admin/users/id-sam'] = { ok: true };
    await u.click(d.getByRole('button', { name: 'Rename' }));
    expect(await screen.findByText('sam is now sammy')).toBeInTheDocument();
    expect(api.last('PATCH /admin/users/id-sam')!.body).toEqual({ username: 'sammy' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await menu('zoe', 'Rename');
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('makes a reset link to copy', async () => {
    api.routes['POST /admin/users/id-sam/reset'] = fail(500, 'server_error');
    await openPeople();
    await menu('sam', 'Password reset link');
    expect(await screen.findByText('Something went wrong. Try again.')).toBeInTheDocument();
    api.routes['POST /admin/users/id-sam/reset'] = { token: 'RESET', expiresAt: now + DAY };
    await menu('sam', 'Password reset link');
    const box = await screen.findByRole('textbox', { name: 'Password reset for sam' });
    expect(box).toHaveValue(`${location.origin}/reset#RESET`);
    await u.click(box);
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('no'));
    await u.click(screen.getByRole('button', { name: 'Copy link' }));
    expect(await screen.findByText(/Couldn’t copy it/)).toBeInTheDocument();
    write.mockResolvedValue();
    await u.click(screen.getByRole('button', { name: 'Copy link' }));
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
    expect(write).toHaveBeenLastCalledWith(`${location.origin}/reset#RESET`);
    await u.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('open sign-up', () => {
  it('is switched on and off, and stays as it was when that fails', async () => {
    await openPeople();
    const toggle = screen.getByRole('switch', { name: 'Open sign-up' });
    await waitFor(() => expect(toggle).toBeEnabled());
    expect(toggle).not.toBeChecked();
    await u.click(toggle);
    expect(await screen.findByText('Anyone can sign up now')).toBeInTheDocument();
    await waitFor(() => expect(toggle).toBeEnabled());
    expect(toggle).toBeChecked();
    const patch = api.routes['PATCH /admin/settings'];
    api.routes['PATCH /admin/settings'] = fail(500, 'server_error');
    await u.click(toggle);
    expect(await screen.findByText('Something went wrong. Try again.')).toBeInTheDocument();
    await waitFor(() => expect(toggle).toBeEnabled());
    expect(toggle).toBeChecked();
    api.routes['PATCH /admin/settings'] = patch;
    await u.click(toggle);
    expect(await screen.findByText('Sign-up is closed')).toBeInTheDocument();
    await waitFor(() => expect(toggle).not.toBeChecked());
  });
});

describe('invites', () => {
  it('are made with a note and an expiry', async () => {
    await openPeople();
    await u.type(screen.getByLabelText('Who’s it for?'), 'Mo');
    await u.click(screen.getByRole('combobox', { name: 'Expires after' }));
    await u.click(await screen.findByRole('option', { name: '1 day' }));
    const made = api.routes['POST /admin/invites'];
    api.routes['POST /admin/invites'] = fail(500, 'server_error');
    await u.click(screen.getByRole('button', { name: 'Make an invite link' }));
    expect(await screen.findByText('Something went wrong. Try again.')).toBeInTheDocument();
    expect(screen.getByLabelText('Who’s it for?')).toHaveValue('Mo');
    api.routes['POST /admin/invites'] = made;
    await u.click(screen.getByRole('button', { name: 'Make an invite link' }));
    expect(await screen.findByRole('textbox', { name: 'Invite link' })).toHaveValue(`${location.origin}/invite#TOKEN`);
    expect(api.last('POST /admin/invites')!.body).toEqual({ note: 'Mo', days: 1 });
    expect(screen.getByLabelText('Who’s it for?')).toHaveValue('');
  });

  it('open ones can be revoked; used and expired ones are behind a toggle', async () => {
    invites = [inviteRow(4, { note: 'Mo' }), inviteRow(3), inviteRow(2, { usedAt: now, usedBy: 'sam' }), inviteRow(1, { usedAt: now }), inviteRow(0, { expiresAt: now - 1 })];
    api.routes['DELETE /admin/invites/4'] = { ok: true };
    await openPeople();
    const list = within(await screen.findByRole('list', { name: 'Open invites' }));
    expect(list.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.queryByText(/Used by sam/)).toBeNull();
    await u.click(screen.getByRole('button', { name: 'Show used and expired (3)' }));
    const past = within(screen.getByRole('list', { name: 'Used and expired invites' }));
    expect(past.getByText(/^Used by sam/)).toBeInTheDocument();
    expect(past.getByText(/^Used by a deleted account/)).toBeInTheDocument();
    expect(past.getByText(/^Expired/)).toBeInTheDocument();
    expect(past.queryByRole('button')).toBeNull();
    await u.click(screen.getByRole('button', { name: 'Revoke invite' }));
    await confirm('Revoke this invite?', 'Cancel');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await u.click(screen.getByRole('button', { name: 'Revoke Mo' }));
    await confirm('Revoke this invite?', 'Revoke');
    expect(await screen.findByText('Invite revoked')).toBeInTheDocument();
    expect(api.last('DELETE /admin/invites/4')).toBeTruthy();
    await u.click(screen.getByRole('button', { name: 'Hide used and expired (3)' }));
    expect(screen.queryByText(/^Used by/)).toBeNull();
  });
});

describe('activity', () => {
  const rows = () => within(screen.getByRole('list', { name: 'Activity' })).getAllByRole('listitem').map((li) => li.querySelector('.activity-text')!.textContent);

  it('filters, and pages back without repeating what has moved', async () => {
    location.hash = '#activity';
    const page = (events: ActivityEvent[], more: boolean) => ({ events, more });
    api.routes['GET /admin/activity?kinds='] = page([event(9, 'login.ok'), event(8, 'user.disabled')], true);
    api.routes['GET /admin/activity?kinds=&before=8'] = fail(500, 'server_error');
    api.routes['GET /admin/activity?kinds=login.failed,login.locked'] = page([event(5, 'login.locked', { ip: null })], false);
    api.routes[`GET /admin/activity?kinds=${ACTIVITY.invites.join(',')}`] = page([event(4, 'invite.used')], false);
    await open();
    expect(await screen.findByText('harper signed in')).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Load older' }));
    expect(await screen.findByText('Something went wrong. Try again.')).toBeInTheDocument();
    api.routes['GET /admin/activity?kinds=&before=8'] = page([event(7, 'reset.used')], false);
    await u.click(screen.getByRole('button', { name: 'Load older' }));
    await waitFor(() => expect(rows()).toEqual(['harper signed in', 'harper disabled sam', 'harper chose a new password with a reset link']));
    expect(screen.queryByRole('button', { name: 'Load older' })).toBeNull();

    const show = async (name: string) => {
      await u.click(screen.getByRole('combobox', { name: 'Show' }));
      await u.click(await screen.findByRole('option', { name }));
    };
    await show('Failed sign-ins');
    await waitFor(() => expect(rows()).toEqual(['Too many failed sign-ins: blocked for 10 minutes']));
    await show('Invites');
    await waitFor(() => expect(rows()).toEqual(['harper joined with an invite']));
  });

  it('offers to try again', async () => {
    location.hash = '#activity';
    delete api.routes['GET /admin/activity'];
    await open();
    await u.click(await screen.findByRole('button', { name: 'Try again' }));
    api.routes['GET /admin/activity'] = { events: [event(1, 'login.ok')], more: false };
    await u.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('harper signed in')).toBeInTheDocument();
  });

  it('has a sentence for everything', () => {
    const say = (kind: ActivityEvent['kind'], patch: Partial<ActivityEvent> = {}) => sentence(event(1, kind, patch));
    const gone = { actor: null, target: null };
    for (const kind of Object.values(ACTIVITY).flat()) expect(say(kind, { detail: 'x' })).toBeTruthy();
    expect(say('login.failed')).toBe('Wrong password for sam');
    expect(say('login.failed', gone)).toBe('Failed sign-in with an unknown username');
    expect(say('login.failed', { detail: 'disabled' })).toBe('sam tried to sign in, but is disabled');
    expect(say('login.failed', { ...gone, detail: 'disabled' })).toBe('A deleted account tried to sign in, but is disabled');
    expect(say('invite.created', { detail: 'Mo' })).toBe('harper made an invite for Mo');
    expect(say('invite.created')).toBe('harper made an invite');
    expect(say('room.removed', { detail: 'ABCD' })).toBe('harper removed sam from room ABCD');
    expect(say('room.blocked', { target: null, detail: 'ABCD' })).toBe('harper removed and blocked someone from room ABCD');
    expect(say('room.removed', { target: null, detail: 'ABCD' })).toBe('harper removed someone from room ABCD');
    expect(say('user.disabled', gone)).toBe('A deleted account disabled a deleted account');
  });
});

it('dates and times', () => {
  const at = new Date(2026, 5, 15, 12).getTime();
  const H = 60 * 60_000;
  expect([30_000, 5 * 60_000, 3 * H, DAY, 5 * DAY].map((d) => formatAgo(at - d, at))).toEqual(['just now', '5 min ago', '3 h ago', '1 day ago', '5 days ago']);
  expect(formatAgo(at - 40 * DAY, at)).toBe(formatDate(at - 40 * DAY));
  expect([60_000, H, 5 * H, DAY, 7 * DAY - 1].map((d) => formatUntil(at + d, at))).toEqual(['in under an hour', 'in 1 hour', 'in 5 hours', 'in 1 day', 'in 7 days']);
});
