import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Badge, Button, Loader, Modal } from '@mantine/core';
import type { AccountInfo } from '../../../../shared/accounts.ts';
import { changePassword, errorText, loadAccount, signOut, signOutOthers, type ApiResult } from '../../account.ts';
import { toast } from '../../ui.ts';
import { confirmAction } from '../Confirm.tsx';
import { PlayerAvatar } from '../PlayerAvatar.tsx';
import { PASSWORD_RULE, PasswordField, newPasswordErrors } from './fields.tsx';

const memberSince = (at: number) => new Date(at).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });

export function AccountDialog({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  // Escape in the confirm dialog on top must not close this one too.
  const [confirming, setConfirming] = useState(false);
  return (
    <Modal opened={opened} onClose={onClose} title="Your account" centered radius="xl" size="md" zIndex={300} closeOnEscape={!confirming}>
      <Content onClose={onClose} setConfirming={setConfirming} />
    </Modal>
  );
}

function Content({ onClose, setConfirming }: { onClose: () => void; setConfirming: (on: boolean) => void }) {
  const [account, setAccount] = useState<ApiResult<AccountInfo> | null>(null);
  const shown = useRef(false);
  useEffect(() => {
    void loadAccount().then(setAccount);
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);

  if (!account)
    return (
      <div className="dialog-loading" role="status" aria-label="Loading">
        <Loader size="sm" />
      </div>
    );
  if (!account.ok) return <p className="form-error">{errorText(account)}</p>;
  const { username, owner, createdAt } = account.data;

  const run = async (action: Promise<ApiResult>, done: string) => {
    const r = await action;
    toast(r.ok ? done : errorText(r), r.ok ? 'info' : 'error');
    return r.ok;
  };
  const others = async () => {
    setConfirming(true);
    const ok = await confirmAction({ title: 'Sign out other devices?', message: 'Every other browser signed in as you becomes a guest. This one stays signed in.', confirmLabel: 'Sign them out' });
    setConfirming(false);
    // Not if this browser switched accounts while the question was open: it was about the other one.
    if (ok && shown.current) await run(signOutOthers(), 'Your other devices are signed out');
  };
  const leave = async () => {
    if (await run(signOut(), 'You’re signed out')) onClose();
  };

  return (
    <div className="room-settings">
      <div className="acct-head">
        <PlayerAvatar name={username} color="var(--accent)" size={44} />
        <div className="acct-who">
          <span className="acct-name">
            <strong className="ellipsis">{username}</strong>
            {owner && <Badge variant="light" c="var(--accent)">Owner</Badge>}
          </span>
          <p>Member since {memberSince(createdAt)}</p>
        </div>
      </div>
      <div>
        <strong>Password</strong>
        {owner ? (
          <p>
            Yours is <code>ADMIN_PASSWORD</code> in the server’s settings. Change it there and restart the server.
          </p>
        ) : (
          <PasswordForm />
        )}
      </div>
      <div className="rs-row acct-row">
        <div className="rs-text">
          <strong>Other devices</strong>
          <p>Sign out everywhere except in this browser.</p>
        </div>
        <Button variant="default" onClick={() => void others()}>
          Sign out others
        </Button>
      </div>
      <div className="rs-row acct-row">
        <div className="rs-text">
          <strong>This browser</strong>
          <p>Carry on as a guest. If you’re in a room, you stay in it.</p>
        </div>
        <Button variant="default" onClick={() => void leave()}>
          Sign out
        </Button>
      </div>
    </div>
  );
}

function PasswordForm() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [errors, setErrors] = useState<{ current?: string; password?: string; again?: string }>({});
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const found = current ? newPasswordErrors(next, again) : { current: 'Enter your current password.' };
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    const r = await changePassword(current, next);
    setBusy(false);
    if (!r.ok) return setErrors({ current: errorText(r, { wrong_password: 'That isn’t your current password.' }) });
    setCurrent('');
    setNext('');
    setAgain('');
    toast('Password changed. Your other devices are signed out.', 'info');
  };

  return (
    <form className="stack acct-password" onSubmit={submit} noValidate>
      <PasswordField size="sm" label="Current password" value={current} onChange={(e) => setCurrent(e.currentTarget.value)} error={errors.current} autoComplete="current-password" />
      <PasswordField size="sm" label="New password" placeholder={PASSWORD_RULE} value={next} onChange={(e) => setNext(e.currentTarget.value)} error={errors.password} autoComplete="new-password" />
      <PasswordField size="sm" label="New password again" value={again} onChange={(e) => setAgain(e.currentTarget.value)} error={errors.again} autoComplete="new-password" />
      <Button type="submit" variant="default" loading={busy}>
        Change password
      </Button>
    </form>
  );
}
