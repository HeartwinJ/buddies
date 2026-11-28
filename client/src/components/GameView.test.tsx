import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { notifications } from '@mantine/notifications';
import type { GameProps } from '../games/types.ts';

const playSpy = vi.hoisted(() => vi.fn());
const mounts = vi.hoisted(() => ({ count: 0 }));
vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);
vi.mock('../sound.ts', async (orig) => ({ ...(await orig<typeof import('../sound.ts')>()), play: playSpy }));
// A stub game so these tests exercise the GameView chrome, not a real board.
vi.mock('../games/index.ts', async () => {
  const { useEffect } = await import('react');
  function Stub({ view, me, seats, send, nameOf }: GameProps<{ label: string }>) {
    useEffect(() => {
      mounts.count++;
    }, []);
    return (
      <div>
        <span>stub:{view?.label}</span>
        <span>me:{me}</span>
        <span>seats:{seats.join(',')}</span>
        <span>opponent:{nameOf('p2')}</span>
        <span>unknown:{nameOf('zz')}</span>
        <button onClick={() => void send({ move: 1 })}>stub move</button>
      </div>
    );
  }
  return { GAME_COMPONENTS: { tictactoe: Stub, jigsaw: Stub } };
});

import { GameView, type FocusControls } from './GameView.tsx';
import { ConfirmHost } from './Confirm.tsx';
import { setMuted } from '../sound.ts';
import { fakeNet, makePlayer, makeRoom, resetFakeNet } from '../test/fakeNet.ts';
import { renderWithTheme } from '../test/render.tsx';
import type { RoomView } from '../../../shared/protocol.ts';
import type { GameResult } from '../../../shared/games/types.ts';

function playingRoom(patch: Partial<RoomView> = {}, result: GameResult | null = null, gameId = 'tictactoe'): RoomView {
  return makeRoom({
    status: result ? 'ended' : 'playing',
    selectedGame: gameId,
    game: { id: gameId, seats: ['p1', 'p2'], view: { label: 'v1' }, result },
    ...patch,
  });
}

function setup(room: RoomView, focus?: FocusControls) {
  const user = userEvent.setup();
  const r = renderWithTheme(
    <>
      <GameView room={room} focus={focus} />
      <ConfirmHost />
    </>,
  );
  const rerender = (next: RoomView, f = focus) =>
    r.rerender(
      <>
        <GameView room={next} focus={f} />
        <ConfirmHost />
      </>,
    );
  return { user, ...r, rerender };
}

beforeEach(() => {
  resetFakeNet();
  playSpy.mockClear();
  mounts.count = 0;
  localStorage.clear();
  setMuted(false);
});
afterEach(() => {
  act(() => notifications.clean());
  vi.useRealTimers();
});

describe('GameView', () => {
  it('renders the game name and passes props to the game component', () => {
    setup(playingRoom());
    expect(screen.getByRole('heading', { name: /Tic-tac-toe/ })).toBeInTheDocument();
    expect(screen.getByText('stub:v1')).toBeInTheDocument();
    expect(screen.getByText('me:p1')).toBeInTheDocument();
    expect(screen.getByText('seats:p1,p2')).toBeInTheDocument();
    expect(screen.getByText('opponent:Bob')).toBeInTheDocument();
    expect(screen.getByText('unknown:?')).toBeInTheDocument();
    expect(screen.queryByText('Spectating')).not.toBeInTheDocument();
  });

  it('send() forwards to act and toasts a rejected action', async () => {
    fakeNet.act.mockResolvedValue({ ok: false, error: 'Not your turn' });
    const { user } = setup(playingRoom());
    await user.click(screen.getByRole('button', { name: 'stub move' }));
    expect(fakeNet.act).toHaveBeenCalledWith({ move: 1 });
    expect(await screen.findByText('Not your turn')).toBeInTheDocument();
  });

  it('shows a fallback for an unknown game component', () => {
    setup(makeRoom({ status: 'playing', game: { id: 'checkers', seats: ['p1', 'p2'], view: null, result: null } }));
    expect(screen.getByText('This game isn’t available in this version.')).toBeInTheDocument();
  });

  it('spectators get a badge and no Resign', () => {
    setup(playingRoom({ you: 'p3', players: [makePlayer(1), makePlayer(2), makePlayer(3)] }));
    expect(screen.getByText('Spectating')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Resign' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Back to lobby/ })).not.toBeInTheDocument();
  });

  it('mute toggle flips aria-pressed and persists', async () => {
    const { user } = setup(playingRoom());
    await user.click(screen.getByRole('button', { name: 'Mute sounds' }));
    const unmute = screen.getByRole('button', { name: 'Unmute sounds' });
    expect(unmute).toHaveAttribute('aria-pressed', 'true');
    expect(localStorage.getItem('buddies.muted')).toBe('1');
    await user.click(unmute);
    expect(screen.getByRole('button', { name: 'Mute sounds' })).toHaveAttribute('aria-pressed', 'false');
  });

  describe('resign', () => {
    it('asks first; Cancel does nothing', async () => {
      const { user } = setup(playingRoom());
      await user.click(screen.getByRole('button', { name: 'Resign' }));
      const dialog = await screen.findByRole('dialog', { name: 'Resign this game?' });
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      expect(fakeNet.emitWithAck).not.toHaveBeenCalled();
    });

    it('confirming emits room:resign; errors are toasted', async () => {
      fakeNet.emitWithAck.mockImplementation((_e: string, ...a: unknown[]) => (a[0] as (e: unknown, r: unknown) => void)(null, { ok: false, error: 'Too late' }));
      const { user } = setup(playingRoom());
      await user.click(screen.getByRole('button', { name: 'Resign' }));
      const dialog = await screen.findByRole('dialog', { name: 'Resign this game?' });
      await user.click(within(dialog).getByRole('button', { name: 'Resign' }));
      expect(fakeNet.emitWithAck).toHaveBeenCalledWith('room:resign', expect.any(Function));
      expect(await screen.findByText('Too late')).toBeInTheDocument();
    });

    it('a resign timeout toasts "Server did not respond"', async () => {
      fakeNet.emitWithAck.mockImplementation((_e: string, ...a: unknown[]) => (a[0] as (e: unknown) => void)(new Error('timeout')));
      const { user } = setup(playingRoom());
      await user.click(screen.getByRole('button', { name: 'Resign' }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Resign' }));
      expect(await screen.findByText('Server did not respond')).toBeInTheDocument();
    });

    it('not offered for join-mid-game (co-op) games or once the game ended', () => {
      const { rerender } = setup(playingRoom({}, null, 'jigsaw'));
      expect(screen.queryByRole('button', { name: 'Resign' })).not.toBeInTheDocument();
      rerender(playingRoom({}, { winners: ['p1'] }));
      expect(screen.queryByRole('button', { name: 'Resign' })).not.toBeInTheDocument();
    });
  });

  describe('back to lobby (host)', () => {
    it('guests do not get it', () => {
      setup(playingRoom({ you: 'p2' }));
      expect(screen.queryByRole('button', { name: /Back to lobby/ })).not.toBeInTheDocument();
    });

    it('mid-game it asks for confirmation first', async () => {
      const { user } = setup(playingRoom());
      await user.click(screen.getByRole('button', { name: /Back to lobby/ }));
      const dialog = await screen.findByRole('dialog', { name: 'End this game?' });
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      expect(fakeNet.backToLobby).not.toHaveBeenCalled();
      await user.click(screen.getByRole('button', { name: /Back to lobby/ }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'End game' }));
      expect(fakeNet.backToLobby).toHaveBeenCalledTimes(1);
    });

    it('after the game ended it goes straight back', async () => {
      const { user } = setup(playingRoom({}, { winners: ['p1'] }));
      await user.click(screen.getByRole('button', { name: /Back to lobby/ }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(fakeNet.backToLobby).toHaveBeenCalled();
    });

    it('toasts a failure', async () => {
      fakeNet.backToLobby.mockResolvedValue({ ok: false, error: 'Nope' });
      const { user } = setup(playingRoom({}, { winners: ['p1'] }));
      await user.click(screen.getByRole('button', { name: /Back to lobby/ }));
      expect(await screen.findByText('Nope')).toBeInTheDocument();
    });
  });

  describe('result bar', () => {
    it.each<[string, Partial<RoomView>, GameResult, string]>([
      ['win', {}, { winners: ['p1'], summary: 'Three in a row!' }, 'You win! 🎉'],
      ['lose', {}, { winners: ['p2'] }, 'Bob wins'],
      ['draw', {}, { winners: [], draw: true }, 'It’s a draw!'],
      ['co-op', {}, { winners: ['p1', 'p2'] }, 'You did it together! 🎉'],
      ['co-op loss (no winners, no draw)', {}, { winners: [], summary: 'Out of lives' }, 'Game over'],
    ])('%s', (_label, patch, result, text) => {
      setup(playingRoom(patch, result));
      expect(screen.getByText(text)).toBeInTheDocument();
      if (result.summary) expect(screen.getByText(result.summary)).toBeInTheDocument();
    });

    // Regression: spectators of a co-op win used to be told "You did it together".
    it('spectators of a co-op win are not told "You did it together"', () => {
      setup(playingRoom({ you: 'p3', players: [makePlayer(1), makePlayer(2), makePlayer(3)] }, { winners: ['p1', 'p2'] }));
      expect(screen.queryByText('You did it together! 🎉')).not.toBeInTheDocument();
    });

    it('lists several winners in a 3+ seat game', () => {
      const room = playingRoom({ players: [makePlayer(1), makePlayer(2), makePlayer(3)] }, { winners: ['p2', 'p3'] });
      room.game!.seats = ['p1', 'p2', 'p3'];
      setup(room);
      expect(screen.getByText('Bob & Cara wins')).toBeInTheDocument();
    });

    it('Play again calls rematch and toasts errors; host also gets Lobby', async () => {
      fakeNet.rematch.mockResolvedValue({ ok: false, error: 'Not enough players' });
      const { user } = setup(playingRoom({}, { winners: ['p1'] }));
      await user.click(screen.getByRole('button', { name: 'Play again' }));
      expect(fakeNet.rematch).toHaveBeenCalled();
      expect(await screen.findByText('Not enough players')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Lobby' }));
      expect(fakeNet.backToLobby).toHaveBeenCalled();
    });

    it('spectating guests get neither Play again nor Lobby', () => {
      setup(playingRoom({ you: 'p3', players: [makePlayer(1), makePlayer(2), makePlayer(3)] }, { winners: ['p1'] }));
      expect(screen.queryByRole('button', { name: 'Play again' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Lobby' })).not.toBeInTheDocument();
    });

    it('seated guests get Play again but not Lobby', () => {
      setup(playingRoom({ you: 'p2' }, { winners: ['p1'] }));
      expect(screen.getByRole('button', { name: 'Play again' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Lobby' })).not.toBeInTheDocument();
    });
  });

  describe('end-of-game sound', () => {
    it('plays win/lose/draw once when a result appears, never on mount', () => {
      vi.useFakeTimers();
      const { rerender, unmount } = setup(playingRoom());
      rerender(playingRoom({}, { winners: ['p1'] }));
      act(() => vi.advanceTimersByTime(300));
      expect(playSpy).toHaveBeenCalledWith('win');
      unmount();

      playSpy.mockClear();
      const lose = setup(playingRoom());
      lose.rerender(playingRoom({}, { winners: ['p2'] }));
      act(() => vi.advanceTimersByTime(300));
      expect(playSpy).toHaveBeenCalledWith('lose');
      lose.unmount();

      playSpy.mockClear();
      setup(playingRoom({}, { winners: [], draw: true }));
      act(() => vi.advanceTimersByTime(300));
      expect(playSpy).not.toHaveBeenCalled();
    });
  });

  it('remounts the game component on a rematch', () => {
    const { rerender } = setup(playingRoom());
    expect(mounts.count).toBe(1);
    rerender(playingRoom({}, { winners: ['p1'] }));
    expect(mounts.count).toBe(1);
    rerender(playingRoom());
    expect(mounts.count).toBe(2);
  });

  describe('focus controls', () => {
    const focus = (patch: Partial<FocusControls> = {}): FocusControls => ({ on: false, toggle: vi.fn(), openChat: vi.fn(), unread: 0, ...patch });

    it('no focus props → no full-screen button', () => {
      setup(playingRoom());
      expect(screen.queryByRole('button', { name: 'Full screen' })).not.toBeInTheDocument();
    });

    it('Full screen toggles; chat button only while focused, with unread count', async () => {
      const f = focus();
      const { user, rerender } = setup(playingRoom(), f);
      expect(screen.queryByRole('button', { name: /Players and chat/ })).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Full screen' }));
      expect(f.toggle).toHaveBeenCalled();

      const on = focus({ on: true, unread: 2 });
      rerender(playingRoom(), on);
      expect(screen.getByRole('button', { name: 'Exit full screen' })).toHaveAttribute('aria-pressed', 'true');
      await user.click(screen.getByRole('button', { name: 'Players and chat (2 unread)' }));
      expect(on.openChat).toHaveBeenCalled();
      rerender(playingRoom(), focus({ on: true }));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Players and chat' })).toBeInTheDocument());
    });
  });
});
