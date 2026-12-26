import { useState, type FormEvent } from 'react';
import { Button } from '@mantine/core';
import { errorText, type ApiResult } from '../../account.ts';
import { toast } from '../../ui.ts';
import { NewPassword, USERNAME_RULE, UsernameInput, newPasswordErrors, usernameError, type FormErrors } from './fields.tsx';

const GONE = 'This invite doesn’t work any more. Ask for a new one.';
const ERRORS = { signups_closed: 'Sign-up has just been closed. Ask whoever runs this server for an invite.', not_found: GONE, used: GONE, expired: GONE };

interface Props {
  create: (username: string, password: string) => Promise<ApiResult>;
  onDone: () => void;
  /** Returns true if it dealt with the error. */
  onError?: (r: { error: string }) => boolean;
  /** To start with. */
  name?: string;
  autoFocus?: boolean;
}

/** Pick a username and password: for an invite, or while sign-up is open. */
export function NewAccountForm({ create, onDone, onError, name = '', autoFocus = true }: Props) {
  const [username, setUsername] = useState(name);
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [errors, setErrors] = useState<FormErrors>({});
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const nameError = usernameError(username);
    const found: FormErrors = { ...newPasswordErrors(password, again), ...(nameError && { username: nameError }) };
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    const r = await create(username.trim(), password);
    setBusy(false);
    if (r.ok) {
      toast(`Welcome, ${username.trim()}! You’re signed in.`, 'info');
      onDone();
    } else if (r.error === 'taken') setErrors({ username: 'That username is taken. Try another one.' });
    else if (!onError?.(r)) setErrors({ form: errorText(r, ERRORS) });
  };

  return (
    <form className="stack" onSubmit={submit} noValidate>
      <UsernameInput autoFocus={autoFocus} data-autofocus={autoFocus || undefined} placeholder="e.g. sam" value={username} onChange={(e) => setUsername(e.currentTarget.value)} error={errors.username} description={errors.username ? undefined : USERNAME_RULE} />
      <NewPassword {...{ password, setPassword, again, setAgain, errors }} />
      <Button size="md" type="submit" fullWidth loading={busy}>
        Create account
      </Button>
    </form>
  );
}
