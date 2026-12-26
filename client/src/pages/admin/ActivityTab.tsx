import { useState } from 'react';
import { Button, Select } from '@mantine/core';
import { IconAlertTriangle, IconDoor, IconKey, IconLink, IconLogin2, IconUser } from '@tabler/icons-react';
import { ACTIVITY, type ActivityEvent, type ActivityGroup } from '../../../../shared/accounts.ts';
import { api } from '../../account.ts';
import { Pane, Waiting, formatAgo, perform, useLoad } from './shared.tsx';

interface Page {
  events: ActivityEvent[];
  more: boolean;
}

const FILTERS = [
  { value: 'all', label: 'Everything' },
  { value: 'signins', label: 'Sign-ins' },
  { value: 'failed', label: 'Failed sign-ins' },
  { value: 'accounts', label: 'Accounts' },
  { value: 'invites', label: 'Invites' },
  { value: 'resets', label: 'Password resets' },
  { value: 'rooms', label: 'Rooms' },
];
const kindsOf = (filter: string): string => (filter === 'all' ? '' : filter === 'failed' ? 'login.failed,login.locked' : ACTIVITY[filter as ActivityGroup].join(','));

/** An event as a sentence. */
export function describe(e: ActivityEvent): string {
  const actor = e.actor ?? 'A deleted account';
  const target = e.target ?? 'a deleted account';
  const forNote = e.detail ? ` for ${e.detail}` : '';
  switch (e.kind) {
    case 'login.ok':
      return `${actor} signed in`;
    case 'login.failed':
      if (e.detail === 'disabled') return `${e.target ?? 'A deleted account'} tried to sign in, but is disabled`;
      return e.target ? `Wrong password for ${e.target}` : 'Failed sign-in with an unknown username';
    case 'login.locked':
      return 'Too many failed sign-ins: blocked for 10 minutes';
    case 'user.joined':
      return `${actor} signed up`;
    case 'signups.opened':
      return `${actor} opened sign-up to everyone`;
    case 'signups.closed':
      return `${actor} closed sign-up`;
    case 'user.renamed':
      return `${actor} renamed ${e.detail} to ${target}`;
    case 'user.disabled':
      return `${actor} disabled ${target}`;
    case 'user.enabled':
      return `${actor} enabled ${target}`;
    case 'user.deleted':
      return `${actor} deleted ${e.detail}`;
    case 'user.signedOut':
      return `${actor} signed ${target} out everywhere`;
    case 'user.signedOutOthers':
      return `${actor} signed out their other devices`;
    case 'user.passwordChanged':
      return `${actor} changed their password`;
    case 'invite.created':
      return `${actor} made an invite${forNote}`;
    case 'invite.used':
      return `${actor} joined with an invite`;
    case 'invite.revoked':
      return `${actor} revoked an invite${forNote}`;
    case 'reset.created':
      return `${actor} made a password reset link for ${target}`;
    case 'reset.used':
      return `${actor} chose a new password with a reset link`;
    // Guests aren't named in the log.
    case 'room.removed':
      return `${actor} removed ${e.target ?? 'someone'} from room ${e.detail}`;
    case 'room.blocked':
      return `${actor} removed and blocked ${e.target ?? 'someone'} from room ${e.detail}`;
    case 'room.closed':
      return `${actor} closed room ${e.detail}`;
    case 'room.callEnded':
      return `${actor} ended the call in room ${e.detail}`;
  }
}

function iconOf({ kind }: ActivityEvent) {
  if (kind === 'login.failed' || kind === 'login.locked') return <IconAlertTriangle size={16} />;
  const icons = { login: <IconLogin2 size={16} />, user: <IconUser size={16} />, signups: <IconUser size={16} />, invite: <IconLink size={16} />, reset: <IconKey size={16} />, room: <IconDoor size={16} /> };
  return icons[kind.split('.')[0] as keyof typeof icons];
}

export function ActivityTab() {
  const [filter, setFilter] = useState('all');
  const kinds = kindsOf(filter);
  const { data, error, reload } = useLoad<Page>(`/activity?kinds=${kinds}`);
  /** Older pages, below the newest one that keeps refreshing. */
  const [loaded, setLoaded] = useState<(Page & { filter: string }) | null>(null);
  const older = loaded?.filter === filter ? loaded : null;
  const [busy, setBusy] = useState(false);

  // The newest page moves on as things happen, so the two can overlap.
  const newest = data?.events ?? [];
  const events = [...newest, ...(older?.events ?? []).filter((e) => !newest.some((n) => n.id === e.id))];
  const loadOlder = async () => {
    setBusy(true);
    const page = await perform(api<Page>('GET', `/admin/activity?kinds=${kinds}&before=${events[events.length - 1].id}`));
    setBusy(false);
    // With what's shown now, so nothing falls in between when the newest page moves on.
    if (page) setLoaded({ filter, events: [...events, ...page.events], more: page.more });
  };

  return (
    <Pane title="Activity" actions={<Select size="xs" className="admin-filter" data={FILTERS} value={filter} onChange={(v) => setFilter(v!)} allowDeselect={false} aria-label="Show" />}>
      {!data ? (
        <Waiting error={error} retry={() => void reload()} />
      ) : events.length === 0 ? (
        <p className="admin-empty">Nothing here yet.</p>
      ) : (
        <>
          <ul className="admin-list activity" aria-label="Activity">
            {events.map((e) => (
              <li key={e.id} className={e.kind === 'login.failed' || e.kind === 'login.locked' ? 'failed' : ''}>
                <span className="activity-icon" aria-hidden>
                  {iconOf(e)}
                </span>
                <span className="activity-text">{describe(e)}</span>
                <span className="activity-ip">{e.ip}</span>
                <time dateTime={new Date(e.at).toISOString()} title={new Date(e.at).toLocaleString()}>
                  {formatAgo(e.at)}
                </time>
              </li>
            ))}
          </ul>
          {(older ?? data).more && (
            <Button variant="subtle" color="gray" size="xs" className="past-toggle" loading={busy} onClick={() => void loadOlder()}>
              Load older
            </Button>
          )}
        </>
      )}
    </Pane>
  );
}
