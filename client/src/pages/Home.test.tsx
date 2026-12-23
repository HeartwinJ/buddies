import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { notifications } from '@mantine/notifications';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);

import { Home } from './Home.tsx';
import { fakeNet, fakeNetModule, resetFakeNet } from '../test/fakeNet.ts';
import { fakeApi } from '../test/fakeApi.ts';
import { renderWithTheme } from '../test/render.tsx';
import { GAME_METAS } from '../../../shared/games/registry.ts';

const connect = (fakeNetModule.socket.on.mock.calls as unknown as [string, () => void][]).find(([ev]) => ev === 'connect')![1];

beforeEach(() => {
  resetFakeNet();
  history.replaceState(null, '', '/');
});
afterEach(() => act(() => notifications.clean()));

const nickname = () => screen.getByRole('textbox', { name: 'Your nickname' });
const codeInput = () => screen.getByRole('textbox', { name: 'Room code' });

describe('Home', () => {
  it('prefills the saved nickname and lists every game', () => {
    fakeNet.getName.mockReturnValue('Sam');
    renderWithTheme(<Home />);
    expect(nickname()).toHaveValue('Sam');
    expect(document.title).toBe('Buddies');
    expect(screen.getByText(`${GAME_METAS.length} to choose from`)).toBeInTheDocument();
    for (const g of GAME_METAS) expect(screen.getByText(g.name)).toBeInTheDocument();
  });

  it('signing in fills an empty nickname, but leaves one being typed alone', async () => {
    const session = { accounts: true, user: null as object | null };
    fakeApi({ 'GET /session': () => ({ ...session }) });
    const { unmount } = renderWithTheme(<Home />);
    await act(async () => connect());
    fakeNet.getName.mockReturnValue('sam');
    session.user = { username: 'sam', owner: false };
    await act(async () => connect());
    expect(nickname()).toHaveValue('sam');
    unmount();
    session.user = null;
    await act(async () => connect());
    fakeNet.getName.mockReturnValue('');
    renderWithTheme(<Home />);
    await userEvent.setup().type(nickname(), 'Zed');
    session.user = { username: 'sam', owner: false };
    await act(async () => connect());
    expect(nickname()).toHaveValue('Zed');
    session.accounts = false;
    session.user = null;
    await act(async () => connect());
    vi.unstubAllGlobals();
  });

  it('requires a nickname to create a room', async () => {
    const user = userEvent.setup();
    renderWithTheme(<Home />);
    await user.click(screen.getByRole('button', { name: 'Create a room' }));
    expect(await screen.findByText('Pick a nickname first')).toBeInTheDocument();
    expect(fakeNet.createRoom).not.toHaveBeenCalled();
    expect(location.pathname).toBe('/');
  });

  it('creates a room, saves the name and navigates to it', async () => {
    const user = userEvent.setup();
    fakeNet.createRoom.mockResolvedValue({ ok: true, code: 'WXYZ' });
    renderWithTheme(<Home />);
    await user.type(nickname(), 'Sam');
    await user.click(screen.getByRole('button', { name: 'Create a room' }));
    await waitFor(() => expect(location.pathname).toBe('/r/WXYZ'));
    expect(fakeNet.setName).toHaveBeenCalledWith('Sam');
  });

  it('Enter in the nickname field creates a room', async () => {
    const user = userEvent.setup();
    renderWithTheme(<Home />);
    await user.type(nickname(), 'Sam{Enter}');
    await waitFor(() => expect(location.pathname).toBe('/r/ABCD'));
  });

  it('shows the server error when creating fails', async () => {
    const user = userEvent.setup();
    fakeNet.createRoom.mockResolvedValue({ ok: false, error: 'Server did not respond' });
    renderWithTheme(<Home />);
    await user.type(nickname(), 'Sam');
    await user.click(screen.getByRole('button', { name: 'Create a room' }));
    expect(await screen.findByText('Server did not respond')).toBeInTheDocument();
    expect(location.pathname).toBe('/');
  });

  it('the code field uppercases and strips non-alphanumerics', async () => {
    const user = userEvent.setup();
    renderWithTheme(<Home />);
    await user.type(codeInput(), 'a-b c');
    expect(codeInput()).toHaveValue('ABC');
  });

  it('rejects codes that are not 4 characters', async () => {
    const user = userEvent.setup();
    renderWithTheme(<Home />);
    await user.type(codeInput(), 'abc');
    await user.click(screen.getByRole('button', { name: 'Join' }));
    expect(await screen.findByText('Room codes are 4 characters')).toBeInTheDocument();
    expect(location.pathname).toBe('/');
  });

  it('joins a valid code (without requiring a nickname here)', async () => {
    const user = userEvent.setup();
    renderWithTheme(<Home />);
    await user.type(codeInput(), 'wxyz{Enter}');
    expect(location.pathname).toBe('/r/WXYZ');
    expect(fakeNet.setName).not.toHaveBeenCalled();
  });

  it('joining saves a typed nickname', async () => {
    const user = userEvent.setup();
    renderWithTheme(<Home />);
    await user.type(nickname(), 'Sam');
    await user.type(codeInput(), 'wxyz');
    await user.click(screen.getByRole('button', { name: 'Join' }));
    expect(fakeNet.setName).toHaveBeenCalledWith('Sam');
  });

  it('no rejoin button without a last room', () => {
    renderWithTheme(<Home />);
    expect(fakeNet.roomExists).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /Rejoin room/ })).not.toBeInTheDocument();
  });

  it('no rejoin button when the last room no longer exists', async () => {
    fakeNet.getLastRoom.mockReturnValue('OLDR');
    let resolve!: (v: boolean) => void;
    fakeNet.roomExists.mockReturnValue(new Promise((r) => (resolve = r)));
    renderWithTheme(<Home />);
    expect(fakeNet.roomExists).toHaveBeenCalledWith('OLDR');
    await act(async () => resolve(false));
    expect(screen.queryByRole('button', { name: /Rejoin room/ })).not.toBeInTheDocument();
  });

  it('offers a rejoin button when the last room still exists, and it navigates there', async () => {
    const user = userEvent.setup();
    fakeNet.getLastRoom.mockReturnValue('LAST');
    fakeNet.roomExists.mockResolvedValue(true);
    renderWithTheme(<Home />);
    const btn = await screen.findByRole('button', { name: /Rejoin room LAST/ });
    await user.click(btn);
    expect(location.pathname).toBe('/r/LAST');
  });

  it('ignores the roomExists answer after unmount', async () => {
    fakeNet.getLastRoom.mockReturnValue('LAST');
    let resolve!: (v: boolean) => void;
    fakeNet.roomExists.mockReturnValue(new Promise((r) => (resolve = r)));
    const errors = vi.spyOn(console, 'error');
    const { unmount } = renderWithTheme(<Home />);
    unmount();
    await act(async () => resolve(true));
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});
