import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { notifications } from '@mantine/notifications';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);

import { Sidebar } from './Sidebar.tsx';
import { ConfirmHost } from './Confirm.tsx';
import { fakeNet, makeMsg, makePlayer, makeRoom, resetFakeNet } from '../test/fakeNet.ts';
import { renderWithTheme } from '../test/render.tsx';
import type { RoomView } from '../../../shared/protocol.ts';

beforeEach(() => resetFakeNet());
afterEach(() => act(() => notifications.clean()));

function setup(room: RoomView = makeRoom(), onClose = vi.fn()) {
  fakeNet.setState({ room });
  const user = userEvent.setup();
  const r = renderWithTheme(
    <>
      <Sidebar room={room} onClose={onClose} />
      <ConfirmHost />
    </>,
  );
  return { user, onClose, ...r };
}
const chatTab = () => screen.getByRole('tab', { name: /Chat/ });
const peopleTab = () => screen.getByRole('tab', { name: /People/ });

describe('Sidebar tabs', () => {
  it('opens on Chat; People shows the online count', async () => {
    const room = makeRoom({ players: [makePlayer(1), makePlayer(2), makePlayer(3, { connected: false })] });
    const { user } = setup(room);
    expect(chatTab()).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('No messages yet. Say hi!')).toBeInTheDocument();
    expect(peopleTab()).toHaveTextContent('2');
    await user.click(peopleTab());
    expect(peopleTab()).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByText('away')).toBeInTheDocument();
  });

  it('Close button calls onClose', async () => {
    const { user, onClose } = setup();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('counts unread messages from others on the Chat tab while People is open', async () => {
    fakeNet.setState({ chat: [makeMsg({ text: 'old' })] });
    const { user } = setup();
    await user.click(peopleTab());
    expect(chatTab()).toHaveTextContent(/^Chat$/);
    fakeNet.setState({ chat: [...fakeNet.state.chat, makeMsg({ text: 'new 1' }), makeMsg({ from: 'p1', name: 'Alice', text: 'mine' }), makeMsg({ from: null, name: '', text: 'Cara joined' }), makeMsg({ text: 'new 2' })] });
    expect(chatTab()).toHaveTextContent('Chat2');
    await user.click(chatTab());
    expect(chatTab()).toHaveTextContent(/^Chat$/);
    await user.click(peopleTab());
    expect(chatTab()).toHaveTextContent(/^Chat$/);
  });
});

describe('Chat', () => {
  it('groups consecutive messages by author within 5 minutes', () => {
    const t = Date.now();
    fakeNet.setState({
      chat: [
        makeMsg({ text: 'one', at: t }),
        makeMsg({ text: 'two', at: t + 60_000 }),
        makeMsg({ text: 'three', at: t + 60_000 + 5 * 60_000 }),
        makeMsg({ from: 'p1', name: 'Alice', text: 'four', at: t + 7 * 60_000 }),
        makeMsg({ text: 'five', at: t + 7 * 60_000 + 1000 }),
      ],
    });
    setup();
    // Bob's name header appears for "one", "three" (5 min gap) and "five" (after Alice), not "two".
    expect(screen.getAllByText('Bob')).toHaveLength(3);
    expect(screen.getAllByText('Alice')).toHaveLength(1);
    expect(screen.getByText('two').closest('.msg')).toHaveClass('cont');
    expect(screen.getByText('three').closest('.msg')).not.toHaveClass('cont');
  });

  it('system messages render without an author', () => {
    fakeNet.setState({ chat: [makeMsg({ from: null, name: '', text: 'Bob joined' })] });
    setup();
    const line = screen.getByText('Bob joined');
    expect(line.closest('.msg')).toHaveClass('system');
    expect(screen.queryByText('No messages yet. Say hi!')).not.toBeInTheDocument();
  });

  it.each([
    ['🎉', true],
    ['👍🏽 🎉', true],
    ['👨‍👩‍👧', true],
    ['hi 🎉', false],
    ['123', false],
    ['🎉🎉🎉🎉🎉🎉🎉', false], // longer than 12 UTF-16 units
  ])('emoji-only styling for %j → %s', (text, emoji) => {
    fakeNet.setState({ chat: [makeMsg({ text })] });
    setup();
    const el = screen.getByText(text);
    if (emoji) expect(el).toHaveClass('emoji');
    else expect(el).not.toHaveClass('emoji');
  });

  it('sends trimmed-nonempty messages via the form and clears the input', async () => {
    const { user } = setup();
    const input = screen.getByRole('textbox', { name: 'Chat message' });
    const send = screen.getByRole('button', { name: 'Send' });
    expect(send).toBeDisabled();
    await user.type(input, '   ');
    expect(send).toBeDisabled();
    await user.type(input, '{Enter}');
    expect(fakeNet.sendChat).not.toHaveBeenCalled();
    await user.clear(input);
    await user.type(input, 'hello there{Enter}');
    expect(fakeNet.sendChat).toHaveBeenCalledWith('hello there');
    expect(input).toHaveValue('');
    await user.type(input, 'again');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(fakeNet.sendChat).toHaveBeenLastCalledWith('again');
  });
});

describe('People', () => {
  it('marks the host and you; shows game scores', async () => {
    const room = makeRoom({
      hostId: 'p2',
      status: 'playing',
      game: { id: 'tictactoe', seats: ['p1', 'p2'], view: null, result: null },
      scores: { tictactoe: { p1: 3 } },
    });
    const { user } = setup(room);
    await user.click(peopleTab());
    const rows = screen.getAllByRole('listitem');
    expect(within(rows[0]).getByText('you')).toBeInTheDocument();
    expect(within(rows[1]).getByLabelText('Host')).toBeInTheDocument();
    expect(rows[0]).toHaveTextContent('3');
    expect(rows[1]).toHaveTextContent('0');
  });

  it('rename yourself inline: Enter saves via renameSelf', async () => {
    const { user } = setup();
    await user.click(peopleTab());
    await user.click(screen.getByTitle('Change your nickname'));
    const input = screen.getByRole('textbox', { name: 'Your nickname' });
    expect(input).toHaveValue('Alice');
    await user.clear(input);
    await user.type(input, '  Ally   Cat {Enter}');
    expect(fakeNet.renameSelf).toHaveBeenCalledWith('Ally Cat');
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Your nickname' })).not.toBeInTheDocument());
  });

  it('blurring the field saves the rename once, even while a save is in flight', async () => {
    let resolve!: (r: { ok: true; name: string }) => void;
    fakeNet.renameSelf.mockReturnValue(new Promise((r) => (resolve = r)));
    const { user } = setup();
    await user.click(peopleTab());
    await user.click(screen.getByTitle('Change your nickname'));
    const input = screen.getByRole('textbox', { name: 'Your nickname' });
    await user.type(input, 'ie{Enter}');
    await user.click(document.body);
    expect(fakeNet.renameSelf).toHaveBeenCalledTimes(1);
    expect(fakeNet.renameSelf).toHaveBeenCalledWith('Aliceie');
    await act(async () => resolve({ ok: true, name: 'Aliceie' }));
    expect(screen.queryByRole('textbox', { name: 'Your nickname' })).not.toBeInTheDocument();
  });

  it('Escape cancels the rename without saving (even though the field blurs)', async () => {
    const { user } = setup();
    await user.click(peopleTab());
    await user.click(screen.getByTitle('Change your nickname'));
    const input = screen.getByRole('textbox', { name: 'Your nickname' });
    await user.type(input, 'xyz{Escape}');
    expect(screen.queryByRole('textbox', { name: 'Your nickname' })).not.toBeInTheDocument();
    expect(fakeNet.renameSelf).not.toHaveBeenCalled();
  });

  it('unchanged or blank names just close the editor', async () => {
    const { user } = setup();
    await user.click(peopleTab());
    await user.click(screen.getByTitle('Change your nickname'));
    await user.type(screen.getByRole('textbox', { name: 'Your nickname' }), '{Enter}');
    expect(screen.queryByRole('textbox', { name: 'Your nickname' })).not.toBeInTheDocument();
    await user.click(screen.getByTitle('Change your nickname'));
    await user.clear(screen.getByRole('textbox', { name: 'Your nickname' }));
    await user.type(screen.getByRole('textbox', { name: 'Your nickname' }), '{Enter}');
    expect(fakeNet.renameSelf).not.toHaveBeenCalled();
  });

  it('a rejected rename toasts and keeps editing', async () => {
    fakeNet.renameSelf.mockResolvedValue({ ok: false, error: 'That name is taken' });
    const { user } = setup();
    await user.click(peopleTab());
    await user.click(screen.getByTitle('Change your nickname'));
    await user.type(screen.getByRole('textbox', { name: 'Your nickname' }), 'Bob{Enter}');
    expect(await screen.findByText('That name is taken')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Your nickname' })).toBeInTheDocument();
  });

  it('guests see no kick buttons', async () => {
    const { user } = setup(makeRoom({ you: 'p2' }));
    await user.click(peopleTab());
    expect(screen.queryByRole('button', { name: /^Remove/ })).not.toBeInTheDocument();
  });

  it('host kick asks for confirmation; Cancel does nothing', async () => {
    const { user } = setup();
    await user.click(peopleTab());
    expect(screen.queryByRole('button', { name: 'Remove Alice' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove Bob' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove Bob?' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(fakeNet.kick).not.toHaveBeenCalled();
  });

  it('host kick: confirming calls kick and toasts errors', async () => {
    fakeNet.kick.mockResolvedValue({ ok: false, error: 'Player already left' });
    const { user } = setup();
    await user.click(peopleTab());
    await user.click(screen.getByRole('button', { name: 'Remove Bob' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove Bob?' });
    await user.click(within(dialog).getByRole('button', { name: 'Remove' }));
    expect(fakeNet.kick).toHaveBeenCalledWith('p2');
    expect(await screen.findByText('Player already left')).toBeInTheDocument();
  });
});
