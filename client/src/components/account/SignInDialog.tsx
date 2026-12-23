import { useState, type FormEvent } from 'react';
import { Button, Modal } from '@mantine/core';
import { errorText, signIn } from '../../account.ts';
import { PasswordField, UsernameInput } from './fields.tsx';

const ERRORS = {
  wrong_login: 'Wrong username or password.',
  disabled: 'This account is disabled. Ask whoever runs this server.',
};

export function SignInDialog({ opened, onClose, onDone = onClose }: { opened: boolean; onClose: () => void; onDone?: () => void }) {
  return (
    <Modal opened={opened} onClose={onClose} title="Sign in" centered radius="xl" size="sm" zIndex={300}>
      <SignInForm onDone={onDone} />
    </Modal>
  );
}

function SignInForm({ onDone }: { onDone: () => void }) {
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
      <p className="form-note">You don’t need an account to play. They’re by invitation; if you forgot your password, ask whoever invited you for a reset link.</p>
    </form>
  );
}
