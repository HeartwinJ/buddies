import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { notifications } from '@mantine/notifications';
import type { FocusControls } from '../components/GameView.tsx';
import type { RoomView } from '../../../shared/protocol.ts';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);
// Lobby and GameView have their own tests; stub them so these tests focus on the room shell.
vi.mock('../components/Lobby.tsx', () => ({
  Lobby: ({ room, view }: { room: RoomView; view?: { grid: boolean; show: (grid: boolean) => void } }) => (
    <div>
      <div>lobby:{room.code}</div>
      {view && <button onClick={() => view.show(!view.grid)}>grid:{String(view.grid)}</button>}
    </div>
  ),
}));
vi.mock('../components/GameView.tsx', () => ({
  GameView: ({ focus }: { focus: FocusControls }) => (
    <div>
      <span>game view</span>
      <span>focus:{String(focus.on)}</span>
      <span>game-unread:{focus.unread}</span>
      <button onClick={focus.toggle}>toggle focus</button>
      <button onClick={focus.openChat}>open chat</button>
      {focus.on && focus.extra}
    </div>
  ),
}));

import { RoomPage } from './RoomPage.tsx';
import { fakeNet, makeMsg, makeRoom, resetFakeNet } from '../test/fakeNet.ts';
import { renderWithTheme } from '../test/render.tsx';
import { reloadMyGames } from '../myGames.ts';
import { fakeNetModule } from '../test/fakeNet.ts';
import { fakeApi } from '../test/fakeApi.ts';
import { answers, hello, member, resetCall, stubPlayback, tell, view } from '../test/fakeCall.ts';
import { stubRtc } from '../test/fakeRtc.ts';
import { openPanel } from '../call/store.ts';

const connect = (fakeNetModule.socket.on.mock.calls as unknown as [string, () => void][]).find(([ev]) => ev === 'connect')![1];

const setHidden = (hidden: boolean) => Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });

function setNarrow(narrow: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: narrow && query.includes('max-width: 860px'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }) as unknown as MediaQueryList,
  );
}

beforeEach(() => {
  resetFakeNet();
  fakeNet.getName.mockReturnValue('Alice');
  history.replaceState(null, '', '/r/ABCD');
  setHidden(false);
});
afterEach(() => {
  act(() => notifications.clean());
  vi.restoreAllMocks();
  vi.useRealTimers();
  setHidden(false);
});

function setup(code = 'ABCD') {
  const user = userEvent.setup();
  return { user, ...renderWithTheme(<RoomPage code={code} />) };
}
/** Render already inside the room (store holds the room before mount). */
function inRoom(room: RoomView = makeRoom(), chat = [] as ReturnType<typeof makeMsg>[]) {
  fakeNet.setState({ room, chat });
  return setup(room.code);
}
const panelToggle = () => screen.getByRole('button', { name: /players and chat/ });

describe('RoomPage gates', () => {
  it('signing in on the nickname card fills it in, without joining for you', async () => {
    fakeNet.getName.mockReturnValue('');
    const session = { accounts: true, user: null as object | null };
    fakeApi({ 'GET /session': () => ({ ...session }) });
    setup();
    await act(async () => connect());
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    fakeNet.getName.mockReturnValue('sam');
    session.user = { username: 'sam', owner: false };
    await act(async () => connect());
    expect(screen.getByRole('textbox', { name: 'Your nickname' })).toHaveValue('sam');
    expect(fakeNet.joinRoom).not.toHaveBeenCalled();
    Object.assign(session, { accounts: false, user: null });
    await act(async () => connect());
    vi.unstubAllGlobals();
  });

  it('asks for a nickname first when none is saved', async () => {
    fakeNet.getName.mockReturnValue('');
    const { user } = setup();
    expect(screen.getByRole('heading', { name: /Joining room ABCD/ })).toBeInTheDocument();
    expect(fakeNet.joinRoom).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Join' }));
    expect(await screen.findByText('Pick a nickname first')).toBeInTheDocument();
    expect(fakeNet.joinRoom).not.toHaveBeenCalled();

    await user.type(screen.getByRole('textbox', { name: 'Your nickname' }), 'Sam{Enter}');
    expect(fakeNet.setName).toHaveBeenCalledWith('Sam');
    expect(fakeNet.joinRoom).toHaveBeenCalledWith('ABCD');
  });

  it('joins with the saved name and shows a loader meanwhile', () => {
    fakeNet.joinRoom.mockReturnValue(new Promise(() => {}));
    setup();
    expect(fakeNet.joinRoom).toHaveBeenCalledWith('ABCD');
    expect(screen.getByText('Joining room ABCD…')).toBeInTheDocument();
  });

  it('does not re-join when the store already holds this room', () => {
    inRoom();
    expect(fakeNet.joinRoom).not.toHaveBeenCalled();
    expect(screen.getByText('lobby:ABCD')).toBeInTheDocument();
  });

  it('shows the join error with a way home', async () => {
    fakeNet.joinRoom.mockResolvedValue({ ok: false, error: 'Room not found' });
    const { user } = setup();
    expect(await screen.findByRole('heading', { name: 'Room not found' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Home' }));
    expect(location.pathname).toBe('/');
  });

  it.each([
    ['removed', 'You were removed from the room'],
    ['removed-blocked', 'You were removed and blocked'],
    ['blocked', 'You’ve been blocked from this room'],
    ['closed', 'This room was closed'],
    ['admin-removed', 'You were removed from the room'],
    ['admin-blocked', 'You were removed and blocked'],
    ['admin-closed', 'This room was closed'],
    ['not-found', 'Room not found'],
  ] as const)('out of the room (%s): says why and offers Home', async (exit, title) => {
    const { user } = inRoom();
    fakeNet.setState({ room: null, chat: [], exit });
    expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Home' }));
    expect(location.pathname).toBe('/');
  });

  it.each([
    ['locked', 'This room is locked'],
    ['full', 'This room is full'],
  ] as const)('a %s room can be tried again', async (exit, title) => {
    fakeNet.setState({ exit });
    const { user } = setup();
    expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
    fakeNet.joinRoom.mockClear();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(fakeNet.joinRoom).toHaveBeenCalledWith('ABCD');
  });

  it('a room view for another code still shows the loader', () => {
    fakeNet.setState({ room: makeRoom({ code: 'ZZZZ' }) });
    setup('ABCD');
    expect(screen.getByText('Joining room ABCD…')).toBeInTheDocument();
  });
});

describe('RoomPage in a room', () => {
  it('shows the code, sets the tab title, and resets it on unmount', () => {
    const { unmount } = inRoom();
    expect(screen.getByText('ABCD', { selector: '.room-title .code' })).toBeInTheDocument();
    expect(document.title).toBe('Room ABCD · Buddies');
    unmount();
    expect(document.title).toBe('Buddies');
  });

  it('everyone sees the lock; only people who manage the room get its settings', () => {
    inRoom(makeRoom({ you: 'p2' }));
    expect(screen.queryByRole('img', { name: 'Room is locked' })).not.toBeInTheDocument();
    fakeNet.setState({ room: makeRoom({ you: 'p2', locked: true }) });
    expect(screen.getByRole('img', { name: 'Room is locked' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Room settings' })).not.toBeInTheDocument();
    fakeNet.setState({ room: makeRoom({ manage: { blocked: [], muted: [] } }) });
    expect(screen.getByRole('button', { name: 'Room settings' })).toBeInTheDocument();
  });

  it('Leave leaves and goes home; so does the brand button', async () => {
    const { user, unmount } = inRoom();
    await user.click(screen.getByRole('button', { name: 'Leave room' }));
    expect(fakeNet.leaveRoom).toHaveBeenCalledTimes(1);
    expect(location.pathname).toBe('/');
    unmount();
    const second = inRoom();
    await second.user.click(screen.getByRole('button', { name: 'Buddies home (leaves the room)' }));
    expect(fakeNet.leaveRoom).toHaveBeenCalledTimes(2);
  });

  it('Invite copies the room link and briefly shows "Copied"', async () => {
    const { user } = inRoom();
    const invite = screen.getByRole('button', { name: /Invite/ });
    expect(screen.queryByText('Copied')).not.toBeInTheDocument();
    await user.click(invite);
    expect(await navigator.clipboard.readText()).toBe(`${location.origin}/r/ABCD`);
    expect(screen.getByText('Copied')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Copied')).not.toBeInTheDocument(), { timeout: 3000 });
  });

  it('Invite falls back to a toast with the link when the clipboard is blocked', async () => {
    const { user } = inRoom();
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('blocked'));
    await user.click(screen.getByRole('button', { name: /Invite/ }));
    expect(await screen.findByText(`Invite link: ${location.origin}/r/ABCD`)).toBeInTheDocument();
    expect(screen.queryByText('Copied')).not.toBeInTheDocument();
  });

  it('Invite uses the share sheet on touch devices', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });
    try {
      const { user } = inRoom();
      vi.spyOn(window, 'matchMedia').mockImplementation((q: string) => ({ matches: q === '(pointer: coarse)', media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) as unknown as MediaQueryList);
      await user.click(screen.getByRole('button', { name: /Invite/ }));
      expect(share).toHaveBeenCalledWith({ title: 'Join my Buddies room', url: `${location.origin}/r/ABCD` });
      expect(screen.queryByText('Copied')).not.toBeInTheDocument();
    } finally {
      delete (navigator as { share?: unknown }).share;
    }
  });

  it('shows the game view once the game starts', () => {
    inRoom(makeRoom({ status: 'playing', game: { id: 'tictactoe', seats: ['p1', 'p2'], view: null, result: null } }));
    expect(screen.getByText('game view')).toBeInTheDocument();
  });

  it('remembers each started game for the lobby\'s "Your games" row', () => {
    localStorage.clear();
    reloadMyGames();
    inRoom(makeRoom({ status: 'playing', selectedGame: 'chess', game: { id: 's1', seats: ['p1', 'p2'], view: null, result: null } }));
    act(() => fakeNet.setState({ room: makeRoom({ status: 'lobby', selectedGame: 'chess' }) }));
    act(() => fakeNet.setState({ room: makeRoom({ status: 'playing', selectedGame: 'ludo', game: { id: 's2', seats: ['p1', 'p2'], view: null, result: null } }) }));
    expect(JSON.parse(localStorage.getItem('buddies.recentGames')!)).toEqual(['ludo', 'chess']);
  });
});

describe('side panel + unread', () => {
  it('wide: the panel toggle collapses and expands the side panel', async () => {
    const { user, container } = inRoom();
    expect(panelToggle()).toHaveAccessibleName('Hide players and chat');
    expect(panelToggle()).toHaveAttribute('aria-expanded', 'true');
    await user.click(panelToggle());
    expect(panelToggle()).toHaveAccessibleName('Show players and chat');
    expect(panelToggle()).toHaveAttribute('aria-expanded', 'false');
    expect(container.querySelector('.room')).toHaveClass('side-collapsed');
  });

  it('messages from others while the panel is hidden count as unread; reopening clears', async () => {
    const { user } = inRoom(makeRoom(), [makeMsg({ text: 'history' })]);
    await user.click(panelToggle());
    expect(panelToggle()).toHaveAccessibleName('Show players and chat');

    fakeNet.setState({ chat: [...fakeNet.state.chat, makeMsg({ text: 'a' }), makeMsg({ from: 'p1', name: 'Alice', text: 'mine' }), makeMsg({ from: null, name: '', text: 'sys' })] });
    expect(panelToggle()).toHaveAccessibleName('Show players and chat (1 unread)');
    fakeNet.setState({ chat: [...fakeNet.state.chat, makeMsg({ text: 'b' })] });
    expect(panelToggle()).toHaveAccessibleName('Show players and chat (2 unread)');

    await user.click(panelToggle());
    expect(panelToggle()).toHaveAccessibleName('Hide players and chat');
    await user.click(panelToggle());
    expect(panelToggle()).toHaveAccessibleName('Show players and chat');
  });

  // Regression: the first message in an empty chat used to be marked as read while the panel was hidden.
  it('the first message in an empty chat counts as unread while the panel is hidden', async () => {
    const { user } = inRoom(makeRoom(), []);
    await user.click(panelToggle());
    fakeNet.setState({ chat: [makeMsg({ text: 'first!' })] });
    expect(panelToggle()).toHaveAccessibleName('Show players and chat (1 unread)');
  });

  it('chat history received on joining counts as seen', () => {
    setNarrow(true);
    fakeNet.joinRoom.mockReturnValue(new Promise(() => {}));
    setup();
    fakeNet.setState({ room: makeRoom(), chat: [makeMsg(), makeMsg()], historyRev: 1 });
    expect(panelToggle()).toHaveAccessibleName('Show players and chat');
  });

  it('narrow: the toggle opens a drawer; Escape and the backdrop close it', async () => {
    setNarrow(true);
    const { user, container } = inRoom();
    expect(panelToggle()).toHaveAccessibleName('Show players and chat');
    await user.click(panelToggle());
    expect(container.querySelector('.room')).toHaveClass('drawer-open');
    expect(document.body.style.overflow).toBe('hidden');
    // The toggle's tooltip is open while hovered and (via floating-ui) swallows the first Escape to close
    // itself, so move the pointer away first; the window handler then closes the drawer.
    await user.unhover(panelToggle());
    await user.keyboard('{Escape}');
    expect(container.querySelector('.room')).not.toHaveClass('drawer-open');
    expect(document.body.style.overflow).toBe('');

    await user.click(panelToggle());
    await user.click(container.querySelector('.drawer-backdrop')!);
    expect(container.querySelector('.room')).not.toHaveClass('drawer-open');
    await user.click(panelToggle());
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(container.querySelector('.room')).not.toHaveClass('drawer-open');
  });

  it('counts unread in the tab title while the tab is hidden', () => {
    inRoom(makeRoom(), [makeMsg()]);
    setHidden(true);
    fakeNet.setState({ chat: [...fakeNet.state.chat, makeMsg(), makeMsg({ from: 'p1', name: 'Alice' })] });
    expect(document.title).toBe('(1) Room ABCD · Buddies');
    fakeNet.setState({ chat: [...fakeNet.state.chat, makeMsg()] });
    expect(document.title).toBe('(2) Room ABCD · Buddies');
    setHidden(false);
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(document.title).toBe('Room ABCD · Buddies');
  });
});

describe('focus mode', () => {
  const playing = () => makeRoom({ status: 'playing', game: { id: 'tictactoe', seats: ['p1', 'p2'], view: null, result: null } });

  it('hides the panel, enters browser fullscreen, and the game can open chat in a drawer', async () => {
    const requestFullscreen = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(document.documentElement, 'requestFullscreen', { configurable: true, value: requestFullscreen });
    try {
      const { user, container } = inRoom(playing(), [makeMsg({ from: null, name: '', text: 'Alice joined' })]);
      expect(screen.getByText('focus:false')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'toggle focus' }));
      expect(screen.getByText('focus:true')).toBeInTheDocument();
      expect(container.querySelector('.room')).toHaveClass('focus');
      expect(requestFullscreen).toHaveBeenCalled();
      expect(panelToggle()).toHaveAttribute('aria-expanded', 'false');

      fakeNet.setState({ chat: [...fakeNet.state.chat, makeMsg()] });
      expect(screen.getByText('game-unread:1')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'open chat' }));
      expect(container.querySelector('.room')).toHaveClass('drawer-open');
      expect(screen.getByText('game-unread:0')).toBeInTheDocument();
    } finally {
      delete (document.documentElement as { requestFullscreen?: unknown }).requestFullscreen;
    }
  });

  it('leaving browser fullscreen also leaves focus mode', async () => {
    let fsEl: Element | null = null;
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => fsEl });
    Object.defineProperty(document.documentElement, 'requestFullscreen', {
      configurable: true,
      value: vi.fn(() => {
        fsEl = document.documentElement;
        return Promise.resolve();
      }),
    });
    try {
      const { user } = inRoom(playing());
      await user.click(screen.getByRole('button', { name: 'toggle focus' }));
      expect(screen.getByText('focus:true')).toBeInTheDocument();
      fsEl = null;
      act(() => {
        document.dispatchEvent(new Event('fullscreenchange'));
      });
      expect(screen.getByText('focus:false')).toBeInTheDocument();
    } finally {
      delete (document.documentElement as { requestFullscreen?: unknown }).requestFullscreen;
      delete (document as { fullscreenElement?: unknown }).fullscreenElement;
    }
  });

  it('toggling focus off exits the browser fullscreen it entered', async () => {
    let fsEl: Element | null = null;
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => fsEl });
    Object.defineProperty(document.documentElement, 'requestFullscreen', {
      configurable: true,
      value: vi.fn(() => {
        fsEl = document.documentElement;
        return Promise.resolve();
      }),
    });
    const exitFullscreen = vi.fn(() => {
      fsEl = null;
      return Promise.resolve();
    });
    Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exitFullscreen });
    try {
      const { user } = inRoom(playing());
      await user.click(screen.getByRole('button', { name: 'toggle focus' }));
      expect(screen.getByText('focus:true')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'toggle focus' }));
      expect(screen.getByText('focus:false')).toBeInTheDocument();
      expect(exitFullscreen).toHaveBeenCalledOnce();
    } finally {
      delete (document.documentElement as { requestFullscreen?: unknown }).requestFullscreen;
      delete (document as { fullscreenElement?: unknown }).fullscreenElement;
      delete (document as { exitFullscreen?: unknown }).exitFullscreen;
    }
  });

  it('focus preference has no effect in the lobby', async () => {
    const { container } = inRoom(playing());
    await userEvent.click(screen.getByRole('button', { name: 'toggle focus' }));
    expect(container.querySelector('.room')).toHaveClass('focus');
    fakeNet.setState({ room: { ...playing(), status: 'lobby', game: null } });
    expect(container.querySelector('.room')).not.toHaveClass('focus');
  });
});

describe('the call', () => {
  beforeEach(() => {
    resetCall();
    stubRtc();
    stubPlayback();
    answers['call:publish'] = { ok: true, sdp: 'v=0\r\nm=audio 9 X 111\r\n', mic: 1 };
    answers['call:pull'] = { ok: true, tracks: [], retry: false };
  });
  afterEach(() => vi.unstubAllGlobals());

  const room = () => document.querySelector('.room')!;
  const joinButton = () => screen.getByRole('button', { name: /^Join \d/ });
  async function enter(user: ReturnType<typeof userEvent.setup>) {
    await hello({ view: view([member('p2')]) });
    await user.click(screen.getByRole('button', { name: /^Join call/ }));
    await waitFor(() => expect(joinButton()).toBeEnabled());
    await user.click(joinButton());
    await waitFor(() => expect(room()).toHaveClass('in-call'));
    await tell('call:state', view([member('p1'), member('p2')]));
  }

  it('has its panel in the side panel’s place, and a rail when that’s collapsed', async () => {
    const { user } = inRoom();
    expect(room()).not.toHaveClass('with-calls');
    await hello({ view: view([member('p2')]) });
    await user.click(screen.getByRole('button', { name: /^Join call/ }));
    expect(room()).toHaveClass('with-call-panel');
    // The panel button goes back to the side panel.
    await user.click(panelToggle());
    expect(room()).not.toHaveClass('with-call-panel', 'side-collapsed');
    await enter(user);
    expect(screen.queryByRole('complementary', { name: 'Join the call' })).not.toBeInTheDocument();
    await user.click(panelToggle());
    expect(room()).toHaveClass('side-collapsed', 'with-rail');
    // With everyone in the large grid, there's no need for the rail.
    await user.click(screen.getByRole('button', { name: 'grid:false' }));
    expect(room()).not.toHaveClass('with-rail');
    await user.click(screen.getByRole('button', { name: 'Leave call' }));
    expect(room()).not.toHaveClass('in-call');
    await enter(user);
    expect(screen.getByRole('button', { name: 'grid:false' })).toBeInTheDocument();
    await user.click(panelToggle());
  });

  it('is in the game’s bar in full screen, and ends when you leave the room', async () => {
    const { user } = inRoom(makeRoom({ status: 'playing', selectedGame: 'tictactoe', game: { id: 'g9', seats: ['p1', 'p2'], view: {}, result: null } }));
    await enter(user);
    expect(screen.getAllByRole('button', { name: 'Mute' })).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'toggle focus' }));
    expect(screen.getAllByRole('button', { name: 'Mute' })).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'toggle focus' }));
    fakeNet.setState({ room: null, exit: { reason: 'kicked', code: 'ABCD' } as any });
    fakeNet.setState({ room: makeRoom(), exit: null });
    await waitFor(() => expect(room()).not.toHaveClass('in-call'));
    expect(room()).not.toHaveClass('with-calls');
  });

  it('on phones has a bar of its own, and either the call’s panel or the drawer is open', async () => {
    setNarrow(true);
    const { user } = inRoom();
    await enter(user);
    expect(screen.getByRole('region', { name: 'Call' })).toHaveClass('call-bar');
    await user.click(panelToggle());
    expect(room()).toHaveClass('drawer-open');
    await act(() => openPanel());
    expect(room()).toHaveClass('with-call-panel');
    expect(room()).not.toHaveClass('drawer-open');
    expect(document.querySelector('.room-main')).toHaveAttribute('inert');
    await user.click(panelToggle());
    expect(room()).not.toHaveClass('with-call-panel');
  });
});
