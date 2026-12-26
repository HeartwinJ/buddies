import { useEffect, useState, type FormEvent } from 'react';
import { Button, Loader } from '@mantine/core';
import { acceptInvite, api, errorText, useAccount, type ApiResult } from '../account.ts';
import { navigate, useHash } from '../ui.ts';
import { BrandMark } from '../components/Brand.tsx';
import { Centered } from '../components/Centered.tsx';
import { SignInDialog } from '../components/account/SignInDialog.tsx';
import { NewAccountForm } from '../components/account/NewAccountForm.tsx';
import { NewPassword, newPasswordErrors, type FormErrors } from '../components/account/fields.tsx';

/**
 * The pages behind an invite link (/invite#token) and a password-reset link (/reset#token). Both check the link first,
 * then ask for a password.
 */
export function LinkPage({ kind }: { kind: 'invite' | 'reset' }) {
  const token = useHash();
  // By token, so that opening another link in the same tab starts over.
  return kind === 'invite' ? <InvitePage key={token} token={token} /> : <ResetPage key={token} token={token} />;
}

const DEAD: Record<string, { title: string; text: string }> = {
  used: { title: 'This link was already used', text: 'Each link works once. If it wasn’t you, ask for a new one.' },
  expired: { title: 'This link has expired', text: 'Ask for a new one.' },
  not_found: { title: 'This link doesn’t work', text: 'Check that you have all of it, or ask for a new one.' },
  accounts_off: { title: 'This link doesn’t work', text: 'This server runs without accounts. You can play without one.' },
};

/** Look the link up. `dead` is why it can't be used, if so. */
function useLink<T>(path: string, token: string) {
  const [link, setLink] = useState<ApiResult<T> | null>(null);
  const check = () => {
    setLink(null);
    void api<T>('POST', path, { token }).then(setLink);
  };
  useEffect(check, [path, token]);
  return { link, check, fail: (error: string) => setLink({ ok: false, error }) };
}

function LinkProblem({ link, check }: { link: ApiResult<unknown> | null; check: () => void }) {
  if (!link || link.ok)
    return (
      <Centered>
        <Loader size="sm" />
        <p className="muted">Checking the link…</p>
      </Centered>
    );
  const dead = DEAD[link.error];
  return (
    <Centered>
      <h2>{dead?.title ?? 'Couldn’t check this link'}</h2>
      <p className="muted">{dead?.text ?? errorText(link)}</p>
      {!dead && (
        <Button size="md" fullWidth onClick={check}>
          Try again
        </Button>
      )}
      <Button size="md" fullWidth variant={dead ? 'filled' : 'default'} onClick={() => navigate('/')}>
        Home
      </Button>
    </Centered>
  );
}

function InvitePage({ token }: { token: string }) {
  const { user } = useAccount();
  const { link, check, fail } = useLink('/invites/check', token);

  if (!link?.ok) return <LinkProblem link={link} check={check} />;

  return (
    <Centered>
      <BrandMark size={44} />
      <h2>You’re invited</h2>
      <p className="muted">Pick a username and password to make your account.</p>
      {user && <p className="form-note">You’re signed in as {user.username}. This makes another account and signs you in to that one.</p>}
      <NewAccountForm
        create={(username, password) => acceptInvite(token, username, password)}
        onDone={() => navigate('/', true)}
        onError={(r) => {
          if (!DEAD[r.error]) return false;
          fail(r.error);
          return true;
        }}
      />
    </Centered>
  );
}

function ResetPage({ token }: { token: string }) {
  const { link, check, fail } = useLink<{ username: string }>('/resets/check', token);
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [errors, setErrors] = useState<FormErrors>({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  if (done)
    return (
      <Centered>
        <h2>Password changed</h2>
        <p className="muted">Sign in with the new one. Every device that was signed in has been signed out.</p>
        <Button size="md" fullWidth onClick={() => setSigningIn(true)}>
          Sign in
        </Button>
        <Button size="md" fullWidth variant="default" onClick={() => navigate('/', true)}>
          Home
        </Button>
        <SignInDialog opened={signingIn} onClose={() => setSigningIn(false)} onDone={() => navigate('/', true)} />
      </Centered>
    );
  if (!link?.ok) return <LinkProblem link={link} check={check} />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const found: FormErrors = newPasswordErrors(password, again);
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    const r = await api('POST', '/resets/use', { token, password });
    setBusy(false);
    if (r.ok) setDone(true);
    else if (DEAD[r.error]) fail(r.error);
    else setErrors({ form: errorText(r) });
  };

  return (
    <Centered>
      <BrandMark size={44} />
      <h2>Choose a new password</h2>
      <p className="muted">
        For <strong>{link.data.username}</strong>. Changing it signs you out everywhere.
      </p>
      <form className="stack" onSubmit={submit} noValidate>
        {/* For password managers: which account the new password belongs to. */}
        <input type="text" name="username" autoComplete="username" value={link.data.username} readOnly hidden />
        <NewPassword autoFocus {...{ password, setPassword, again, setAgain, errors }} />
        <Button size="md" type="submit" fullWidth loading={busy}>
          Change password
        </Button>
      </form>
    </Centered>
  );
}
