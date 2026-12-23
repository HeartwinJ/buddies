import { PasswordInput, TextInput, type PasswordInputProps, type TextInputProps } from '@mantine/core';
import { PASSWORD_MIN, USERNAME_RE, isValidPassword } from '../../../../shared/accounts.ts';

export const USERNAME_RULE = '3–32 letters, digits, dots, dashes or underscores.';
export const PASSWORD_RULE = `Use at least ${PASSWORD_MIN} characters.`;

export const usernameError = (name: string) => (USERNAME_RE.test(name.trim()) ? null : USERNAME_RULE);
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
