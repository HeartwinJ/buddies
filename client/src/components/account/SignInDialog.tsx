import { useEffect, useState, type FormEvent } from 'react';
import { Button, Modal } from '@mantine/core';
import { errorText, refresh, signIn, signUp, useAccount } from '../../account.ts';
import { NewAccountForm } from './NewAccountForm.tsx';
import { PasswordField, UsernameInput } from './fields.tsx';

const ERRORS = {
  wrong_login: 'Wrong username or password.',
  disabled: 'This account is disabled. Ask whoever runs this server.',
};

/** Sign in, or make an account while the owner has sign-up open. */
export function SignInDialog({ opened, onClose, onDone = onClose }: { opened: boolean; onClose: () => void; onDone?: () => void }) {
  const [creating, setCreating] = useState(false);
  // Sign-up may have been opened or closed since this page loaded.
  useEffect(() => {
    if (!opened) return;
    setCreating(false);
    void refresh();
  }, [opened]);
  return (
    <Modal opened={opened} onClose={onClose} title={creating ? 'Create account' : 'Sign in'} centered radius="xl" size="sm" zIndex={300}>
      {creating ? (
        <div className="stack">
          <NewAccountForm create={signUp} onDone={onDone} />
          <Button variant="subtle" color="gray" onClick={() => setCreating(false)}>
            I already have an account
          </Button>
        </div>
      ) : (
        <SignInForm onDone={onDone} onCreate={() => setCreating(true)} />
      )}
    </Modal>
  );
}

function SignInForm({ onDone, onCreate }: { onDone: () => void; onCreate: () => void }) {
  const { signUps } = useAccount();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) return setError('Enter your username and password.');
    setBusy(true);
    const r = await signIn(username, password);
    setBusy(false);
    if (r.ok) return onDone();
    setError(errorText(r, ERRORS));
  };

  return (
    <form className="stack" onSubmit={submit} noValidate>
      <UsernameInput value={username} onChange={(e) => setUsername(e.currentTarget.value)} data-autofocus />
      <PasswordField value={password} onChange={(e) => setPassword(e.currentTarget.value)} autoComplete="current-password" />
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <Button type="submit" size="md" fullWidth loading={busy}>
        Sign in
      </Button>
      {signUps && (
        <Button variant="default" size="md" fullWidth onClick={onCreate}>
          Create an account
        </Button>
      )}
      <p className="form-note">
        You don’t need an account to play. {signUps ? 'If you forgot your password, ask whoever runs this server for a reset link.' : 'They’re by invitation; if you forgot your password, ask whoever invited you for a reset link.'}
      </p>
    </form>
  );
}
