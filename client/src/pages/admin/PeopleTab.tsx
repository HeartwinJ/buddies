import { useState, type FormEvent } from 'react';
import { ActionIcon, Badge, Button, Group, Menu, Modal, Select, Switch, TextInput } from '@mantine/core';
import { IconCheck, IconCopy, IconDots, IconKey, IconLock, IconLockOpen, IconLogout, IconPencil, IconSearch, IconTrash } from '@tabler/icons-react';
import { INVITE_DAYS, INVITE_NOTE_MAX, type AdminInvite, type AdminSettings, type AdminUser, type MadeLink } from '../../../../shared/accounts.ts';
import { api, errorText } from '../../account.ts';
import { toast } from '../../ui.ts';
import { confirmAction } from '../../components/Confirm.tsx';
import { PlayerAvatar } from '../../components/PlayerAvatar.tsx';
import { UsernameInput, usernameError } from '../../components/account/fields.tsx';
import { Pane, Waiting, formatAgo, formatDate, formatUntil, perform, useLoad } from './shared.tsx';

interface Link {
  url: string;
  title: string;
  text: string;
}
const urlOf = (kind: 'invite' | 'reset', link: MadeLink) => `${location.origin}/${kind}#${link.token}`;

export function PeopleTab() {
  const [link, setLink] = useState<Link | null>(null);
  return (
    <div className="admin-split">
      <Accounts showLink={setLink} />
      <Invites showLink={setLink} />
      {link && <LinkDialog link={link} onClose={() => setLink(null)} />}
    </div>
  );
}

// ---------- accounts ----------

/** The owner, then who's online, then by when they were last seen; disabled accounts last. */
export function sortUsers(users: AdminUser[]): AdminUser[] {
  const rank = (u: AdminUser) => (u.owner ? 0 : u.disabled ? 3 : u.online ? 1 : 2);
  return [...users].sort((a, b) => rank(a) - rank(b) || (b.lastSeenAt ?? 0) - (a.lastSeenAt ?? 0) || a.username.localeCompare(b.username));
}

function Accounts({ showLink }: { showLink: (l: Link) => void }) {
  const { data: users, error, reload } = useLoad<AdminUser[]>('/users');
  const [query, setQuery] = useState('');
  const [renaming, setRenaming] = useState<AdminUser | null>(null);
  const q = query.trim().toLowerCase();
  const shown = sortUsers(users ?? []).filter((u) => u.username.toLowerCase().includes(q));

  const path = (u: AdminUser) => `/admin/users/${encodeURIComponent(u.id)}`;
  const change = async (action: ReturnType<typeof api>, done: string) => {
    await perform(action, done);
    await reload();
  };
  const setDisabled = (u: AdminUser, disabled: boolean) => change(api('PATCH', path(u), { disabled }), `${u.username} is ${disabled ? 'disabled' : 'enabled again'}`);

  const disable = async (u: AdminUser) => {
    const ok = await confirmAction({
      title: `Disable ${u.username}?`,
      message: 'They’re signed out right away, everywhere, and can’t sign in until you enable them again. They can still play as a guest.',
      confirmLabel: 'Disable',
      danger: true,
    });
    if (ok) await setDisabled(u, true);
  };
  const signOut = async (u: AdminUser) => {
    const ok = await confirmAction({ title: `Sign ${u.username} out everywhere?`, message: 'Every browser they’re signed in on becomes a guest’s. They can sign in again with their password.', confirmLabel: 'Sign out' });
    if (ok) await change(api('POST', `${path(u)}/sign-out`), `${u.username} is signed out everywhere`);
  };
  const remove = async (u: AdminUser) => {
    const ok = await confirmAction({
      title: `Delete ${u.username}?`,
      message: 'They’re signed out right away and the account is gone. This can’t be undone.',
      confirmLabel: 'Delete account',
      danger: true,
    });
    if (ok) await change(api('DELETE', path(u)), `${u.username} is deleted`);
  };
  const reset = async (u: AdminUser) => {
    const made = await perform(api<MadeLink>('POST', `${path(u)}/reset`));
    if (made) {
      showLink({
        url: urlOf('reset', made),
        title: `Password reset for ${u.username}`,
        text: 'Send them this link to choose a new password. It works once, for 24 hours, and replaces any earlier one. You won’t see it again.',
      });
    }
  };

  return (
    <Pane
      title="Accounts"
      count={users?.length}
      actions={<TextInput size="xs" className="admin-search" value={query} onChange={(e) => setQuery(e.currentTarget.value)} placeholder="Search" aria-label="Search accounts" leftSection={<IconSearch size={14} />} />}
    >
      {!users ? (
        <Waiting error={error} retry={() => void reload()} />
      ) : shown.length === 0 ? (
        <p className="admin-empty">Nobody matches.</p>
      ) : (
        <ul className="admin-list" aria-label="Accounts">
          {shown.map((u) => (
            <li key={u.id} className={u.disabled ? 'off' : ''}>
              <PlayerAvatar name={u.username} color={u.disabled ? 'var(--surface-3)' : 'var(--accent)'} size={32} online={u.online || undefined} />
              <div className="admin-main">
                <span className="admin-name">
                  <span className="ellipsis">{u.username}</span>
                  {u.owner && (
                    <Badge size="xs" variant="light" c="var(--accent)">
                      Owner
                    </Badge>
                  )}
                  {u.disabled && (
                    <Badge size="xs" variant="light" color="var(--danger)">
                      Disabled
                    </Badge>
                  )}
                </span>
                <span className="admin-meta">
                  {u.online ? <span className="admin-online">Online now</span> : u.lastSeenAt ? `Seen ${formatAgo(u.lastSeenAt)}` : 'Not seen yet'} · Joined {formatDate(u.createdAt)}
                </span>
              </div>
              {!u.owner && (
                <Menu position="bottom-end" width={208} shadow="md">
                  <Menu.Target>
                    <ActionIcon variant="subtle" color="gray" size={32} aria-label={`Options for ${u.username}`}>
                      <IconDots size={18} />
                    </ActionIcon>
                  </Menu.Target>
                  <Menu.Dropdown>
                    <Menu.Item leftSection={<IconPencil size={16} />} onClick={() => setRenaming(u)}>
                      Rename
                    </Menu.Item>
                    <Menu.Item leftSection={<IconKey size={16} />} onClick={() => void reset(u)}>
                      Password reset link
                    </Menu.Item>
                    <Menu.Item leftSection={<IconLogout size={16} />} onClick={() => void signOut(u)}>
                      Sign out everywhere
                    </Menu.Item>
                    <Menu.Divider />
                    {u.disabled ? (
                      <Menu.Item leftSection={<IconLockOpen size={16} />} onClick={() => void setDisabled(u, false)}>
                        Enable
                      </Menu.Item>
                    ) : (
                      <Menu.Item color="var(--danger)" leftSection={<IconLock size={16} />} onClick={() => void disable(u)}>
                        Disable
                      </Menu.Item>
                    )}
                    <Menu.Item color="var(--danger)" leftSection={<IconTrash size={16} />} onClick={() => void remove(u)}>
                      Delete account
                    </Menu.Item>
                  </Menu.Dropdown>
                </Menu>
              )}
            </li>
          ))}
        </ul>
      )}
      {renaming && (
        <RenameDialog
          user={renaming}
          onClose={() => {
            setRenaming(null);
            void reload();
          }}
        />
      )}
    </Pane>
  );
}

function RenameDialog({ user, onClose }: { user: AdminUser; onClose: () => void }) {
  const [name, setName] = useState(user.username);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const invalid = usernameError(name);
    if (invalid) return setError(invalid);
    setBusy(true);
    const r = await api('PATCH', `/admin/users/${encodeURIComponent(user.id)}`, { username: name.trim() });
    setBusy(false);
    if (!r.ok) return setError(errorText(r, { taken: 'Someone else has that name.' }));
    toast(`${user.username} is now ${name.trim()}`, 'info');
    onClose();
  };
  return (
    <Modal opened onClose={onClose} title={`Rename ${user.username}`} centered radius="xl" size="sm" zIndex={300}>
      <form className="stack" onSubmit={submit} noValidate>
        <UsernameInput value={name} onChange={(e) => setName(e.currentTarget.value)} error={error} autoComplete="off" data-autofocus />
        <p className="form-note">They sign in with the new name from now on. Their nickname in rooms doesn’t change.</p>
        <Group justify="flex-end" gap="sm">
          <Button variant="default" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy}>
            Rename
          </Button>
        </Group>
      </form>
    </Modal>
  );
}

// ---------- invites ----------

const EXPIRY = [1, 3, INVITE_DAYS.default, 14, INVITE_DAYS.max].map((d) => ({ value: String(d), label: d === 1 ? '1 day' : `${d} days` }));

/** Lets anyone make an account, without an invite. */
function OpenSignUp() {
  const { data, reload } = useLoad<AdminSettings>('/settings');
  const [busy, setBusy] = useState(false);
  const change = async (signUps: boolean) => {
    setBusy(true);
    await perform(api('PATCH', '/admin/settings', { signUps }), signUps ? 'Anyone can sign up now' : 'Sign-up is closed');
    await reload();
    setBusy(false);
  };
  return (
    <Switch
      className="open-signup"
      label="Open sign-up"
      aria-label="Open sign-up"
      description="Anyone who can reach this site can make an account, without an invite. With an account, they can also talk and use cameras in calls."
      checked={data?.signUps ?? false}
      disabled={!data || busy}
      onChange={(e) => void change(e.currentTarget.checked)}
    />
  );
}

function Invites({ showLink }: { showLink: (l: Link) => void }) {
  const { data: invites, error, reload } = useLoad<AdminInvite[]>('/invites');
  const [note, setNote] = useState('');
  const [days, setDays] = useState(String(INVITE_DAYS.default));
  const [busy, setBusy] = useState(false);
  const [showPast, setShowPast] = useState(false);
  const now = Date.now();
  const isOpen = (i: AdminInvite) => i.usedAt === null && i.expiresAt > now;
  const open = (invites ?? []).filter(isOpen);
  const past = (invites ?? []).filter((i) => !isOpen(i));

  const invite = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const made = await perform(api<MadeLink>('POST', '/admin/invites', { note, days: Number(days) }));
    setBusy(false);
    if (!made) return;
    setNote('');
    void reload();
    showLink({ url: urlOf('invite', made), title: 'Invite link', text: `Whoever opens it can make one account. It works once and expires ${formatUntil(made.expiresAt)}. You won’t see it again, so copy it now.` });
  };
  const revoke = async (i: AdminInvite) => {
    const ok = await confirmAction({ title: 'Revoke this invite?', message: 'Its link stops working right away.', confirmLabel: 'Revoke', danger: true });
    if (!ok) return;
    await perform(api('DELETE', `/admin/invites/${i.id}`), 'Invite revoked');
    await reload();
  };
  const row = (i: AdminInvite) => (
    <li key={i.id}>
      <div className="admin-main">
        <span className="admin-name">
          <span className="ellipsis">{i.note ?? 'Invite'}</span>
        </span>
        <span className="admin-meta">
          {isOpen(i) ? `Expires ${formatUntil(i.expiresAt, now)}` : i.usedAt === null ? `Expired ${formatDate(i.expiresAt)}` : `Used by ${i.usedBy ?? 'a deleted account'}, ${formatDate(i.usedAt)}`}
        </span>
      </div>
      {isOpen(i) && (
        <Button size="xs" variant="default" onClick={() => void revoke(i)} aria-label={`Revoke ${i.note ?? 'invite'}`}>
          Revoke
        </Button>
      )}
    </li>
  );

  return (
    <Pane title="Invites" count={invites ? open.length : undefined}>
      <OpenSignUp />
      <form className="invite-form" onSubmit={invite}>
        <TextInput label="Who’s it for?" placeholder="Optional" value={note} maxLength={INVITE_NOTE_MAX} onChange={(e) => setNote(e.currentTarget.value)} />
        <Select label="Expires after" data={EXPIRY} value={days} onChange={(v) => setDays(v!)} allowDeselect={false} />
        <Button type="submit" loading={busy}>
          Make an invite link
        </Button>
      </form>
      {!invites ? (
        <Waiting error={error} retry={() => void reload()} />
      ) : (
        <>
          {open.length ? (
            <ul className="admin-list" aria-label="Open invites">
              {open.map(row)}
            </ul>
          ) : (
            <p className="admin-empty">No open invites.</p>
          )}
          {past.length > 0 && (
            <>
              <Button variant="subtle" color="gray" size="xs" className="past-toggle" aria-expanded={showPast} onClick={() => setShowPast(!showPast)}>
                {showPast ? 'Hide' : 'Show'} used and expired ({past.length})
              </Button>
              {showPast && (
                <ul className="admin-list" aria-label="Used and expired invites">
                  {past.map(row)}
                </ul>
              )}
            </>
          )}
        </>
      )}
    </Pane>
  );
}

// ---------- a freshly made link ----------

function LinkDialog({ link, onClose }: { link: Link; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
    } catch {
      // Not allowed, or not over HTTPS.
      toast('Couldn’t copy it. Select the link and copy it yourself.');
    }
  };
  return (
    // Only its buttons close it: the link can't be shown again.
    <Modal opened onClose={onClose} title={link.title} centered radius="xl" size="md" zIndex={300} closeOnClickOutside={false}>
      <div className="stack">
        <p className="form-note">{link.text}</p>
        <TextInput readOnly value={link.url} aria-label={link.title} onFocus={(e) => e.currentTarget.select()} />
        <Group justify="flex-end" gap="sm">
          <Button variant="default" onClick={onClose}>
            Done
          </Button>
          <Button leftSection={copied ? <IconCheck size={16} /> : <IconCopy size={16} />} onClick={() => void copy()}>
            {copied ? 'Copied' : 'Copy link'}
          </Button>
        </Group>
      </div>
    </Modal>
  );
}
