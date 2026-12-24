import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen } from '@testing-library/react';

vi.mock('./net.ts', async () => (await import('./test/fakeNet.ts')).fakeNetModule);
vi.mock('./pages/Home.tsx', () => ({ Home: () => <div>home page</div> }));
vi.mock('./pages/RoomPage.tsx', () => ({ RoomPage: ({ code }: { code: string }) => <div>room {code}</div> }));

vi.mock('./pages/LinkPages.tsx', () => ({
  LinkPage: ({ kind }: { kind: string }) => <div>{kind} link</div>,
}));
vi.mock('./pages/admin/AdminPage.tsx', () => ({ AdminPage: () => <div>admin page</div> }));

import { App } from './App.tsx';
import { fakeNet, resetFakeNet } from './test/fakeNet.ts';
import { renderWithTheme } from './test/render.tsx';
import { navigate } from './ui.ts';

beforeEach(() => {
  resetFakeNet();
  history.replaceState(null, '', '/');
});
afterEach(() => vi.useRealTimers());

describe('App', () => {
  it('routes / to Home and /r/<code> to the room (upper-cased)', () => {
    renderWithTheme(<App />);
    expect(screen.getByText('home page')).toBeInTheDocument();
    act(() => navigate('/r/abcd/'));
    expect(screen.getByText('room ABCD')).toBeInTheDocument();
    act(() => navigate('/r/abcde'));
    expect(screen.getByText('home page')).toBeInTheDocument();
  });

  it('routes invite and reset links and the admin page', () => {
    renderWithTheme(<App />);
    for (const [path, text] of [
      ['/invite#a-B_9', 'invite link'],
      ['/reset/#xyz', 'reset link'],
      ['/admin', 'admin page'],
      ['/invites', 'home page'],
      ['/administrator', 'home page'],
    ]) {
      act(() => navigate(path));
      expect(screen.getByText(text), path).toBeInTheDocument();
    }
  });

  it('shows "Connecting…" only after a second without a first connection', () => {
    vi.useFakeTimers();
    fakeNet.setState({ connected: false });
    renderWithTheme(<App />);
    expect(screen.queryByRole('status')).toBeNull();
    act(() => vi.advanceTimersByTime(999));
    expect(screen.queryByRole('status')).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByRole('status')).toHaveTextContent('Connecting…');
    fakeNet.setState({ connected: true });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('says "Reconnecting…" after a drop, and stays silent for a brief blip', () => {
    vi.useFakeTimers();
    renderWithTheme(<App />);
    fakeNet.setState({ connected: false });
    act(() => vi.advanceTimersByTime(500));
    fakeNet.setState({ connected: true });
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.queryByRole('status')).toBeNull();
    fakeNet.setState({ connected: false });
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByRole('status')).toHaveTextContent('Reconnecting…');
  });
});
