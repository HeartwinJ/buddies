import { PasswordInput, TextInput, type PasswordInputProps, type TextInputProps } from '@mantine/core';
import { PASSWORD_MIN, USERNAME_RE, isValidPassword } from '../../../../shared/accounts.ts';

export const USERNAME_RULE = '3–32 letters, digits, dots, dashes or underscores.';
export const PASSWORD_RULE = `Use at least ${PASSWORD_MIN} characters.`;

export const usernameError = (name: string) => (USERNAME_RE.test(name.trim()) ? null : USERNAME_RULE);
/** A username like this nickname, or '' if there's none. */
export function usernameFrom(nickname: string): string {
  const name = nickname.normalize('NFD').trim().replace(/\s+/g, '-').replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 32);
  return USERNAME_RE.test(name) ? name : '';
}

/** What's wrong with a new password typed twice, by field. */
export function newPasswordErrors(password: string, again: string): { password?: string; again?: string } {
  if (!isValidPassword(password)) return { password: PASSWORD_RULE };
  return password === again ? {} : { again: 'The passwords don’t match.' };
}

export const UsernameInput = (props: TextInputProps) => (
  <TextInput label="Username" size="md" maxLength={32} autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} {...props} />
);

export const PasswordField = (props: PasswordInputProps) => (
  <PasswordInput label="Password" size="md" visibilityToggleButtonProps={{ 'aria-label': 'Show or hide the password' }} {...props} />
);

/** What's wrong in a form that sets a password, by field; `form` is about all of it. */
export type FormErrors = { username?: string; password?: string; again?: string; form?: string };

/** A new password, typed twice. */
export function NewPassword(p: { password: string; setPassword: (v: string) => void; again: string; setAgain: (v: string) => void; errors: FormErrors; autoFocus?: boolean }) {
  return (
    <>
      <PasswordField autoFocus={p.autoFocus} placeholder={PASSWORD_RULE} value={p.password} onChange={(e) => p.setPassword(e.currentTarget.value)} error={p.errors.password} autoComplete="new-password" />
      <PasswordField label="Password again" value={p.again} onChange={(e) => p.setAgain(e.currentTarget.value)} error={p.errors.again} autoComplete="new-password" />
      {p.errors.form && (
        <p className="form-error" role="alert">
          {p.errors.form}
        </p>
      )}
    </>
  );
}
