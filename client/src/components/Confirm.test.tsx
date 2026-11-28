import { describe, expect, it } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfirmHost, confirmAction } from './Confirm.tsx';
import { renderWithTheme } from '../test/render.tsx';

function ask(opts: Parameters<typeof confirmAction>[0] = { title: 'Remove Bob?', message: 'They can rejoin.', confirmLabel: 'Remove', danger: true }) {
  let p!: Promise<boolean>;
  act(() => {
    p = confirmAction(opts);
  });
  return p;
}

describe('confirmAction / ConfirmHost', () => {
  it('renders nothing until asked', () => {
    renderWithTheme(<ConfirmHost />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows title, message and labels; confirm resolves true and closes', async () => {
    renderWithTheme(<ConfirmHost />);
    const p = ask();
    const dialog = await screen.findByRole('dialog', { name: 'Remove Bob?' });
    expect(dialog).toHaveTextContent('They can rejoin.');
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await expect(p).resolves.toBe(true);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('Cancel resolves false', async () => {
    renderWithTheme(<ConfirmHost />);
    const p = ask();
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await expect(p).resolves.toBe(false);
  });

  it('Escape resolves false', async () => {
    renderWithTheme(<ConfirmHost />);
    const p = ask();
    await screen.findByRole('dialog');
    await userEvent.keyboard('{Escape}');
    await expect(p).resolves.toBe(false);
  });

  it('defaults the confirm label to OK and omits an empty message', async () => {
    renderWithTheme(<ConfirmHost />);
    const p = ask({ title: 'Sure?' });
    const dialog = await screen.findByRole('dialog', { name: 'Sure?' });
    expect(dialog).not.toHaveTextContent('undefined');
    await userEvent.click(screen.getByRole('button', { name: 'OK' }));
    await expect(p).resolves.toBe(true);
  });

  it('a second request cancels the first and replaces the dialog', async () => {
    renderWithTheme(<ConfirmHost />);
    const first = ask({ title: 'First?' });
    await screen.findByRole('dialog', { name: 'First?' });
    const second = ask({ title: 'Second?', confirmLabel: 'Yes' });
    await expect(first).resolves.toBe(false);
    expect(await screen.findByRole('dialog', { name: 'Second?' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Yes' }));
    await expect(second).resolves.toBe(true);
  });
});
