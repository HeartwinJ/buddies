import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, screen } from '@testing-library/react';
import { renderWithTheme } from '../test/render.tsx';
import { makeRoom } from '../test/fakeNet.ts';
import type { TurnClockView } from '../../../shared/games/turntimer.ts';

const playSpy = vi.hoisted(() => vi.fn());
vi.mock('../sound.ts', () => ({ play: playSpy }));
vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);

import { TurnBanner, TurnTimer, useCountdown, useMoveSound, useTurnAlert } from './common.tsx';
import { resetFakeNet } from '../test/fakeNet.ts';

const setHidden = (hidden: boolean) => Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });

beforeEach(() => {
  resetFakeNet();
  playSpy.mockClear();
  setHidden(false);
  document.title = 'Room ABCD · Buddies';
});
afterEach(() => {
  vi.useRealTimers();
  setHidden(false);
});

describe('TurnBanner', () => {
  const game = { id: 'tictactoe', seats: ['p1', 'p2'], view: null, result: null };

  it('shows both players and "Your turn" for you', () => {
    const room = makeRoom({ status: 'playing', game });
    const { container } = renderWithTheme(<TurnBanner room={room} seats={['p1', 'p2']} turn={0} marks={['✕', '◯']} />);
    expect(screen.getByText('Alice')).toBeInTheDocument();
    expect(screen.getByText('Bob')).toBeInTheDocument();
    expect(screen.getByText('(you)')).toBeInTheDocument();
    expect(screen.getByText('Your turn')).toBeInTheDocument();
    expect(screen.getByText('✕')).toBeInTheDocument();
    expect(container.querySelectorAll('.turn-player.active')).toHaveLength(1);
  });

  it('"Their turn" when the opponent moves; "<name>’s turn" for spectators', () => {
    const room = makeRoom({ status: 'playing', game });
    const { unmount } = renderWithTheme(<TurnBanner room={room} seats={['p1', 'p2']} turn={1} />);
    expect(screen.getByText('Their turn')).toBeInTheDocument();
    unmount();
    renderWithTheme(<TurnBanner room={{ ...room, you: 'p3' }} seats={['p1', 'p2']} turn={1} />);
    expect(screen.getByText('Bob’s turn')).toBeInTheDocument();
  });

  it('no active player once the game is over', () => {
    const room = makeRoom({ status: 'ended', game });
    const { container } = renderWithTheme(<TurnBanner room={room} seats={['p1', 'p2']} turn={0} />);
    expect(container.querySelector('.active')).toBeNull();
    expect(screen.queryByText('Your turn')).not.toBeInTheDocument();
  });

  it('shows the room score once someone has won a round', () => {
    const room0 = makeRoom({ status: 'playing', game, scores: { tictactoe: { p1: 0 } } });
    const { container, rerender } = renderWithTheme(<TurnBanner room={room0} seats={['p1', 'p2']} turn={0} />);
    expect(container.querySelector('.turn-score')).toBeNull();
    const room1 = makeRoom({ status: 'playing', game, scores: { tictactoe: { p2: 2 } } });
    rerender(<TurnBanner room={room1} seats={['p1', 'p2']} turn={0} />);
    expect([...container.querySelectorAll('.turn-score')].map((e) => e.textContent)).toEqual(['0', '2']);
  });

  it('unknown seat ids render as ?', () => {
    renderWithTheme(<TurnBanner room={makeRoom({ status: 'playing', game })} seats={['p1', 'zz']} turn={0} />);
    expect(screen.getByText('?')).toBeInTheDocument();
  });
});

describe('useMoveSound', () => {
  it('stays quiet on mount and plays once per key change', () => {
    const { rerender } = renderHook(({ k, s }) => useMoveSound(k, s), { initialProps: { k: 0 as number, s: 'move' as const } });
    expect(playSpy).not.toHaveBeenCalled();
    rerender({ k: 0, s: 'move' });
    expect(playSpy).not.toHaveBeenCalled();
    rerender({ k: 1, s: 'move' });
    expect(playSpy).toHaveBeenCalledWith('move');
    expect(playSpy).toHaveBeenCalledTimes(1);
  });

  it('a null sound changes the baseline without playing', () => {
    const { rerender } = renderHook(({ k, s }) => useMoveSound(k, s), { initialProps: { k: 'a', s: null as 'snap' | null } });
    rerender({ k: 'b', s: null });
    expect(playSpy).not.toHaveBeenCalled();
    rerender({ k: 'c', s: 'snap' });
    expect(playSpy).toHaveBeenCalledWith('snap');
  });
});

describe('useTurnAlert', () => {
  it('is quiet when mounting on your turn with the tab visible', () => {
    vi.useFakeTimers();
    renderHook(() => useTurnAlert(true));
    vi.advanceTimersByTime(1000);
    expect(playSpy).not.toHaveBeenCalled();
  });

  it('chimes (after a short delay) when your turn starts', () => {
    vi.useFakeTimers();
    const { rerender } = renderHook(({ mine }) => useTurnAlert(mine), { initialProps: { mine: false } });
    rerender({ mine: true });
    expect(playSpy).not.toHaveBeenCalled();
    vi.advanceTimersByTime(300);
    expect(playSpy).toHaveBeenCalledWith('turn');
  });

  it('prefixes the title while hidden and strips it when visible again', () => {
    vi.useFakeTimers();
    setHidden(true);
    const { rerender } = renderHook(({ mine }) => useTurnAlert(mine), { initialProps: { mine: false } });
    rerender({ mine: true });
    expect(document.title).toBe('● Your turn · Room ABCD · Buddies');
    setHidden(false);
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(document.title).toBe('Room ABCD · Buddies');
  });

  it('chimes on mount if the tab is hidden, and strips the prefix when the turn passes', () => {
    vi.useFakeTimers();
    setHidden(true);
    const { rerender, unmount } = renderHook(({ mine }) => useTurnAlert(mine), { initialProps: { mine: true } });
    vi.advanceTimersByTime(300);
    expect(playSpy).toHaveBeenCalledWith('turn');
    expect(document.title.startsWith('● Your turn · ')).toBe(true);
    rerender({ mine: false });
    expect(document.title).toBe('Room ABCD · Buddies');
    rerender({ mine: true });
    unmount();
    expect(document.title).toBe('Room ABCD · Buddies');
  });
});

describe('useCountdown', () => {
  it('null without a deadline; counts down and never goes negative', () => {
    vi.useFakeTimers({ now: 10_000 });
    const { result, rerender } = renderHook(({ d }) => useCountdown(d), { initialProps: { d: null as number | null } });
    expect(result.current).toBeNull();
    rerender({ d: 12_000 });
    expect(result.current).toBe(2000);
    act(() => vi.advanceTimersByTime(1000));
    expect(result.current).toBe(1000);
    act(() => vi.advanceTimersByTime(5000));
    expect(result.current).toBe(0);
  });
});

describe('TurnTimer', () => {
  const clock = (patch: Partial<TurnClockView> = {}): TurnClockView => ({ player: 'p1', deadline: Date.now() + 45_000, limit: 60_000, away: [], lapsed: null, ...patch });
  const playing = makeRoom({ status: 'playing', game: { id: 'tictactoe', seats: ['p1', 'p2'], view: null, result: null } });

  it('renders nothing without a clock, or when the game is not playing', () => {
    const { container, rerender } = renderWithTheme(<TurnTimer clock={undefined} room={playing} />);
    expect(container.querySelector('[role="timer"]')).toBeNull();
    rerender(<TurnTimer clock={clock()} room={{ ...playing, status: 'ended' }} />);
    expect(screen.queryByRole('timer')).not.toBeInTheDocument();
    rerender(<TurnTimer clock={clock({ player: null, deadline: null })} room={playing} />);
    expect(screen.queryByRole('timer')).not.toBeInTheDocument();
  });

  it('shows your remaining time', () => {
    vi.useFakeTimers({ now: 100_000 });
    renderWithTheme(<TurnTimer clock={clock({ deadline: 145_000 })} room={playing} />);
    const t = screen.getByRole('timer', { name: 'Your turn: 45 seconds left' });
    expect(t).toHaveTextContent('45s');
    expect(t).toHaveClass('mine');
    expect(t).not.toHaveClass('urgent');
  });

  it('formats minutes and names the other player, marking them away', () => {
    vi.useFakeTimers({ now: 100_000 });
    renderWithTheme(<TurnTimer clock={clock({ player: 'p2', deadline: 190_000, limit: 120_000, away: ['p2'] })} room={playing} />);
    const t = screen.getByRole('timer', { name: 'Bob: 90 seconds left' });
    expect(t).toHaveTextContent('Bob (away)');
    expect(t).toHaveTextContent('1:30');
  });

  it('chimes once when your clock drops under 10 s', () => {
    vi.useFakeTimers({ now: 100_000 });
    renderWithTheme(<TurnTimer clock={clock({ deadline: 111_000 })} room={playing} />);
    expect(playSpy).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1500));
    expect(screen.getByRole('timer')).toHaveClass('urgent');
    act(() => vi.advanceTimersByTime(1500));
    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(playSpy).toHaveBeenCalledWith('turn');
  });

  it('does not chime for 10-second turns', () => {
    vi.useFakeTimers({ now: 100_000 });
    renderWithTheme(<TurnTimer clock={clock({ deadline: 110_000, limit: 10_000 })} room={playing} />);
    act(() => vi.advanceTimersByTime(2000));
    expect(playSpy).not.toHaveBeenCalled();
  });

  it('toasts when the timer moved for you (once per lapse, not on mount)', async () => {
    const { rerender } = renderWithTheme(<TurnTimer clock={clock({ lapsed: { player: 'p1', n: 1 } })} room={playing} />);
    expect(screen.queryByText(/Time ran out/)).not.toBeInTheDocument();
    rerender(<TurnTimer clock={clock({ lapsed: { player: 'p1', n: 2 } })} room={playing} />);
    expect(await screen.findByText('Time ran out — a move was made for you')).toBeInTheDocument();
  });
});
