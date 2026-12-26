import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { notifications } from '@mantine/notifications';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);

import { Sidebar } from './Sidebar.tsx';
import { ConfirmHost } from './Confirm.tsx';
import { removalWarning } from './PersonMenu.tsx';
import { GAME_METAS } from '../../../shared/games/registry.ts';
import { fakeNet, makeMsg, makePlayer, makeRoom, resetFakeNet } from '../test/fakeNet.ts';
import { asked, hello, member, resetCall, tell, view } from '../test/fakeCall.ts';
import { joinFromPanel, leftRoom } from '../call/store.ts';
import { stubRtc } from '../test/fakeRtc.ts';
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

  it('marks co-hosts and muted people', async () => {
    const { user } = setup(makeRoom({ coHostIds: ['p2'], manage: { blocked: [], muted: ['p2'] } }));
    await user.click(peopleTab());
    const rows = screen.getAllByRole('listitem');
    expect(within(rows[0]).getByLabelText('Host')).toBeInTheDocument();
    expect(within(rows[0]).queryByLabelText('Chat muted')).not.toBeInTheDocument();
    expect(within(rows[1]).getByLabelText('Co-host')).toBeInTheDocument();
    expect(within(rows[1]).getByLabelText('Chat muted')).toBeInTheDocument();
  });

  it('you see your own mute', async () => {
    const { user } = setup(makeRoom({ you: 'p2', chatMuted: true }));
    await user.click(peopleTab());
    expect(within(screen.getAllByRole('listitem')[1]).getByLabelText('Chat muted')).toBeInTheDocument();
  });
});

describe('composer when you can’t write', () => {
  it.each([
    [{ chatMuted: true }, 'A host muted your chat'],
    [{ chatMode: 'hosts' as const }, 'Only hosts can chat right now'],
  ])('%o disables it with a reason, keeping the draft', async (patch, reason) => {
    const { user } = setup(makeRoom({ you: 'p2' }));
    const input = screen.getByRole('textbox', { name: 'Chat message' });
    await user.type(input, 'draft');
    fakeNet.setState({ room: makeRoom({ you: 'p2', ...patch }) });
    expect(input).toBeDisabled();
    expect(input).toHaveValue('');
    expect(input).toHaveAttribute('placeholder', reason);
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    fakeNet.setState({ room: makeRoom({ you: 'p2' }) });
    expect(input).toHaveValue('draft');
  });

  it('a co-host can write in hosts-only chat', () => {
    setup(makeRoom({ you: 'p2', coHostIds: ['p2'], chatMode: 'hosts' }));
    expect(screen.getByRole('textbox', { name: 'Chat message' })).toBeEnabled();
  });
});

describe('person menu', () => {
  const manage = { blocked: [], muted: [] };
  const three = [makePlayer(1), makePlayer(2), makePlayer(3)];
  const open = async (room: RoomView, name: string) => {
    const r = setup(room);
    await r.user.click(peopleTab());
    await r.user.click(screen.getByRole('button', { name: `Options for ${name}` }));
    await screen.findByRole('menu');
    return r;
  };
  const items = () => screen.getAllByRole('menuitem').map((i) => i.textContent);
  const item = (name: string) => screen.getByRole('menuitem', { name });

  it('members get no menus', async () => {
    const { user } = setup(makeRoom({ you: 'p2' }));
    await user.click(peopleTab());
    expect(screen.queryByRole('button', { name: /^Options for/ })).not.toBeInTheDocument();
  });

  it('the host gets everything, but not on their own row', async () => {
    await open(makeRoom({ manage }), 'Bob');
    expect(items()).toEqual(['Make host', 'Make co-host', 'Mute chat', 'Remove', 'Remove and block']);
    expect(screen.queryByRole('button', { name: 'Options for Alice' })).not.toBeInTheDocument();
  });

  it('a co-host can only moderate members', async () => {
    await open(makeRoom({ you: 'p2', coHostIds: ['p2'], players: three, manage }), 'Cara');
    expect(items()).toEqual(['Mute chat', 'Remove', 'Remove and block']);
    expect(screen.queryByRole('button', { name: 'Options for Alice' })).not.toBeInTheDocument();
  });

  it('someone who is away can’t be made host', async () => {
    await open(makeRoom({ players: [makePlayer(1), makePlayer(2, { connected: false })], manage }), 'Bob');
    expect(screen.queryByRole('menuitem', { name: 'Make host' })).not.toBeInTheDocument();
  });

  it('co-host and mute act at once and flip', async () => {
    const { user } = await open(makeRoom({ manage }), 'Bob');
    await user.click(item('Make co-host'));
    expect(fakeNet.setCoHost).toHaveBeenCalledWith('p2', true);
    await user.click(screen.getByRole('button', { name: 'Options for Bob' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Mute chat' }));
    expect(fakeNet.muteChat).toHaveBeenCalledWith('p2', true);
  });

  it('offers the way back for a muted co-host', async () => {
    const { user } = await open(makeRoom({ coHostIds: ['p2'], manage: { blocked: [], muted: ['p2'] } }), 'Bob');
    await user.click(item('Remove as co-host'));
    expect(fakeNet.setCoHost).toHaveBeenCalledWith('p2', false);
    await user.click(screen.getByRole('button', { name: 'Options for Bob' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Unmute chat' }));
    expect(fakeNet.muteChat).toHaveBeenCalledWith('p2', false);
  });

  it('Make host asks first', async () => {
    const { user } = await open(makeRoom({ manage }), 'Bob');
    await user.click(item('Make host'));
    await user.click(within(await screen.findByRole('dialog', { name: 'Make Bob the host?' })).getByRole('button', { name: 'Cancel' }));
    expect(fakeNet.makeHost).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Options for Bob' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Make host' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Make Bob the host?' })).getByRole('button', { name: 'Make host' }));
    expect(fakeNet.makeHost).toHaveBeenCalledWith('p2');
  });

  it('Remove asks first; Cancel does nothing; errors are toasted', async () => {
    fakeNet.kick.mockResolvedValue({ ok: false, error: 'Player already left' });
    const { user } = await open(makeRoom({ manage }), 'Bob');
    await user.click(item('Remove'));
    let dialog = await screen.findByRole('dialog', { name: 'Remove Bob?' });
    expect(dialog).not.toHaveTextContent('ends the current game');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(fakeNet.kick).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Options for Bob' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Remove' }));
    dialog = await screen.findByRole('dialog', { name: 'Remove Bob?' });
    await user.click(within(dialog).getByRole('button', { name: 'Remove' }));
    expect(fakeNet.kick).toHaveBeenCalledWith('p2', false);
    expect(await screen.findByText('Player already left')).toBeInTheDocument();
  });

  const inGame = (id: string, patch: Partial<RoomView> = {}) =>
    makeRoom({ players: three, manage, status: 'playing', game: { id, seats: ['p1', 'p2'], view: null, result: null }, ...patch });

  it('Remove and block warns when it ends the game', async () => {
    const { user } = await open(inGame('tictactoe'), 'Bob');
    await user.click(item('Remove and block'));
    const dialog = await screen.findByRole('dialog', { name: 'Remove and block Bob?' });
    expect(dialog).toHaveTextContent('this ends the current game');
    await user.click(within(dialog).getByRole('button', { name: 'Remove and block' }));
    expect(fakeNet.kick).toHaveBeenCalledWith('p2', true);
  });

  it('warns only about players in a running game, and not in a game that outlives them', () => {
    expect(removalWarning(makeRoom(), 'p2')).toBe('');
    expect(removalWarning(inGame('tictactoe', { status: 'ended' }), 'p2')).toBe('');
    expect(removalWarning(inGame('tictactoe'), 'p3')).toBe('');
    expect(removalWarning(inGame('jigsaw'), 'p2')).toBe('');
    expect(removalWarning(inGame('gone'), 'p2')).toBe('This may end the current game. ');
  });

  // Whose exit would end a game can give away a hidden role, so the wording must be the same for every player,
  // whatever the state, and only games that always stop may say so.
  it.each(GAME_METAS.filter((m) => m.joinMidGame && !m.outlivesPlayers).map((m) => m.id))('%s: the warning reveals nothing', (id) => {
    const views = [null, { phase: 'clues' }, { phase: 'over', roles: { p1: 'shade' } }];
    const all = views.flatMap((view) => ['p1', 'p2', 'p3'].map((p) => removalWarning(inGame(id, { game: { id, seats: ['p1', 'p2', 'p3'], view, result: null } }), p)));
    expect(new Set(all)).toEqual(new Set(['This may end the current game. ']));
  });
});

describe('the call', () => {
  afterEach(() => act(() => leftRoom()));

  it('shows next to people, and hosts can mute or remove them from it', async () => {
    resetCall();
    const { user } = setup(makeRoom({ manage: { blocked: [], muted: [] }, players: [1, 2, 3, 4].map((i) => makePlayer(i)) }));
    await user.click(peopleTab());
    expect(document.querySelector('.call-voice')).not.toBeInTheDocument();
    await hello({ view: view([member('p2'), member('p3', { muted: true }), member('p4', { listening: true, mic: null })]) });
    expect(document.querySelectorAll('.call-voice')).toHaveLength(4);
    expect(screen.getByRole('img', { name: 'In the call' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Muted in the call' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Options for Bob' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Mute' }));
    expect(asked('call:moderate')).toMatchObject({ playerId: 'p2', action: 'mute' });
    await user.click(screen.getByRole('button', { name: 'Options for Dan' }));
    // Dan only listens, so there's nothing to mute.
    const remove = await screen.findByRole('menuitem', { name: 'Remove from call' });
    expect(screen.queryByRole('menuitem', { name: 'Mute' })).not.toBeInTheDocument();
    await user.click(remove);
    expect(asked('call:moderate')).toMatchObject({ playerId: 'p4', action: 'remove' });
  });

  it('shows whose camera is on, to people in the call', async () => {
    resetCall();
    stubRtc();
    const { user } = setup(makeRoom({ players: [1, 2, 3].map((i) => makePlayer(i)) }));
    await user.click(peopleTab());
    await hello({ view: view([member('p2', { cam: 7 }), member('p3')]) });
    expect(screen.queryByRole('img', { name: 'Camera on' })).not.toBeInTheDocument();
    await act(() => joinFromPanel(false));
    expect(screen.getAllByRole('img', { name: 'Camera on' })).toHaveLength(1);
    // The others keep its space, so that the icons line up.
    expect(document.querySelectorAll('.call-voice.cam')).toHaveLength(3);
    vi.unstubAllGlobals();
  });
});

it('doesn’t render again because someone speaks', async () => {
  resetCall();
  const room = makeRoom();
  const { players } = room;
  let looks = 0;
  Object.defineProperty(room, 'players', { get: () => (looks++, players) });
  await hello({ view: view([member('p2')]) });
  renderWithTheme(<Sidebar room={room} onClose={() => {}} call={false} />);
  await userEvent.setup().click(peopleTab());
  await tell('call:state', view([member('p2', { cam: 7 })]));
  const before = looks;
  expect(before).toBeGreaterThan(0);
  for (const on of [true, false, true]) await tell('call:speaking', { id: 'p2', on });
  expect(looks).toBe(before);
  act(() => leftRoom());
});

it('the owner of the server can ask guests to create an account, host or not', async () => {
  const room = makeRoom({ you: 'p2', guests: ['p1'], players: [makePlayer(1), makePlayer(2), makePlayer(3)] });
  fakeNet.setState({ room });
  const user = userEvent.setup();
  renderWithTheme(<Sidebar room={room} onClose={() => {}} />);
  await user.click(screen.getByRole('tab', { name: /People/ }));
  expect(screen.getAllByRole('button', { name: /to create an account/ })).toHaveLength(1);
  await user.click(screen.getByRole('button', { name: 'Invite Alice to create an account' }));
  expect(fakeNet.offerAccount).toHaveBeenCalledWith('p1');
  expect(await screen.findByText('Asked Alice to create an account')).toBeInTheDocument();
  fakeNet.offerAccount.mockResolvedValueOnce({ ok: false, error: 'They aren’t here right now' });
  await user.click(screen.getByRole('button', { name: 'Invite Alice to create an account' }));
  expect(await screen.findByText('They aren’t here right now')).toBeInTheDocument();
});
