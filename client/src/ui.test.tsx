import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, screen, render } from '@testing-library/react';
import { notifications } from '@mantine/notifications';
import { navigate, playerCountLabel, toast, usePath } from './ui.ts';
import { renderWithTheme } from './test/render.tsx';

function PathProbe() {
  return <span data-testid="path">{usePath()}</span>;
}

describe('router', () => {
  beforeEach(() => history.replaceState(null, '', '/'));

  it('usePath reflects the current location', () => {
    history.replaceState(null, '', '/r/WXYZ');
    render(<PathProbe />);
    expect(screen.getByTestId('path')).toHaveTextContent('/r/WXYZ');
  });

  it('navigate pushes a history entry and re-renders subscribers', () => {
    render(<PathProbe />);
    const before = history.length;
    act(() => navigate('/r/ABCD'));
    expect(location.pathname).toBe('/r/ABCD');
    expect(screen.getByTestId('path')).toHaveTextContent('/r/ABCD');
    expect(history.length).toBe(before + 1);
  });

  it('navigate(path, true) replaces the current entry', () => {
    render(<PathProbe />);
    const before = history.length;
    act(() => navigate('/r/QQQQ', true));
    expect(screen.getByTestId('path')).toHaveTextContent('/r/QQQQ');
    expect(history.length).toBe(before);
  });

  it('popstate (browser back/forward) updates usePath', () => {
    render(<PathProbe />);
    act(() => {
      history.replaceState(null, '', '/r/BACK');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(screen.getByTestId('path')).toHaveTextContent('/r/BACK');
  });

  it('stops notifying after unmount', () => {
    const { unmount } = render(<PathProbe />);
    unmount();
    expect(() => act(() => navigate('/after'))).not.toThrow();
  });
});

describe('toast', () => {
  afterEach(() => act(() => notifications.clean()));

  it('shows the message as a Mantine notification', async () => {
    renderWithTheme(<div />);
    act(() => toast('Something went wrong'));
    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
  });

  it('info toasts also show', async () => {
    renderWithTheme(<div />);
    act(() => toast('Invite link: x', 'info'));
    expect(await screen.findByText('Invite link: x')).toBeInTheDocument();
  });
});

describe('playerCountLabel', () => {
  it.each([
    [{ minPlayers: 1, maxPlayers: 1 }, '1 player'],
    [{ minPlayers: 2, maxPlayers: 2 }, '2 players'],
    [{ minPlayers: 2, maxPlayers: 8 }, '2–8 players'],
    [{ minPlayers: 1, maxPlayers: 12 }, '1–12 players'],
  ])('%j → %s', (meta, label) => {
    expect(playerCountLabel(meta)).toBe(label);
  });
});
