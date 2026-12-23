import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { notifications } from '@mantine/notifications';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);

import { Lobby } from './Lobby.tsx';
import { fakeNet, makePlayer, makeRoom, resetFakeNet } from '../test/fakeNet.ts';
import { hello, member, resetCall, tell, view } from '../test/fakeCall.ts';
import { leftRoom } from '../call/store.ts';
import { renderWithTheme } from '../test/render.tsx';
import { GAME_BY_ID, GAME_GROUPS, GAME_METAS, defaultOptions } from '../../../shared/games/registry.ts';
import { markPlayed, reloadMyGames } from '../myGames.ts';
import type { RoomView } from '../../../shared/protocol.ts';

beforeEach(() => {
  resetFakeNet();
  localStorage.clear();
  reloadMyGames();
});
afterEach(() => act(() => notifications.clean()));

function setup(room: RoomView) {
  const user = userEvent.setup();
  return { user, ...renderWithTheme(<Lobby room={room} />) };
}
const card = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) });

describe('Lobby', () => {
  it('host sees every game for the group size and the host prompt', () => {
    setup(makeRoom());
    expect(screen.getByText('You’re the host')).toHaveTextContent('You’re the host — choose a game and hit start.');
    for (const g of GAME_METAS.filter((m) => m.minPlayers <= 2 && m.maxPlayers >= 2)) expect(card(g.name)).toBeEnabled();
  });

  it('"Fits" hides games for a different group size until "Show all games"', async () => {
    const { user } = setup(makeRoom());
    const misfits = GAME_METAS.filter((m) => m.minPlayers > 2 || m.maxPlayers < 2);
    expect(misfits.length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: new RegExp(`^${misfits[0].name}`) })).not.toBeInTheDocument();
    expect(screen.getByText(`${misfits.length} more games need a different number of players.`)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show all games' }));
    for (const g of GAME_METAS) expect(card(g.name)).toBeEnabled();
    expect(card(misfits[0].name)).toHaveTextContent(`Needs ${misfits[0].minPlayers}`);
    expect(screen.getByRole('switch', { name: 'Fits 2 players' })).not.toBeChecked();
    expect(localStorage.getItem('buddies.lobbyFits')).toBe('0');
  });

  it('games are grouped by kind, with a jump bar', () => {
    setup(makeRoom());
    const nav = screen.getByRole('navigation', { name: 'Jump to a kind of game' });
    for (const gr of GAME_GROUPS) {
      expect(screen.getByRole('region', { name: new RegExp(`^${gr.label}`) })).toBeInTheDocument();
      expect(within(nav).getByRole('button', { name: new RegExp(`^${gr.label}`) })).toBeInTheDocument();
    }
  });

  it('search filters by name and description, and says when nothing matches', async () => {
    const { user } = setup(makeRoom());
    const search = screen.getByRole('textbox', { name: 'Search games' });
    await user.type(search, 'chess');
    expect(card('Chess')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Checkers/ })).not.toBeInTheDocument();
    await user.clear(search);
    await user.type(search, 'checkmate');
    expect(card('Chess')).toBeInTheDocument();
    await user.clear(search);
    await user.type(search, 'zzzz');
    expect(screen.getByText('No games match “zzzz”.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(search).toHaveValue('');
    expect(card('Chess')).toBeInTheDocument();
  });

  it('search respects "Fits" and offers the hidden matches', async () => {
    const { user } = setup(makeRoom());
    await user.type(screen.getByRole('textbox', { name: 'Search games' }), 'nightfall');
    expect(screen.queryByRole('button', { name: /^Nightfall/ })).not.toBeInTheDocument();
    expect(screen.getByText('1 more game matching “nightfall” needs a different number of players.')).toBeInTheDocument();
  });

  it('"Your games" lists pinned games first, then recently played ones', async () => {
    markPlayed('chess');
    markPlayed('jigsaw');
    localStorage.setItem('buddies.pinnedGames', JSON.stringify(['ludo']));
    reloadMyGames();
    setup(makeRoom());
    const mine = screen.getByRole('region', { name: 'Your games' });
    expect(within(mine).getAllByRole('button').map((b) => b.textContent)).toEqual([
      `${GAME_BY_ID.ludo.meta.icon}Ludo`,
      `${GAME_BY_ID.jigsaw.meta.icon}Jigsaw`,
      `${GAME_BY_ID.chess.meta.icon}Chess`,
    ]);
    await userEvent.setup().click(within(mine).getByRole('button', { name: /Jigsaw/ }));
    expect(fakeNet.selectGame).toHaveBeenCalledWith('jigsaw', defaultOptions(GAME_BY_ID.jigsaw.meta));
  });

  it('no "Your games" row on a fresh device', () => {
    setup(makeRoom());
    expect(screen.queryByRole('region', { name: 'Your games' })).not.toBeInTheDocument();
  });

  it('the selected game can be pinned and unpinned from the footer', async () => {
    const { user } = setup(makeRoom({ selectedGame: 'tictactoe' }));
    await user.click(screen.getByRole('button', { name: 'Pin Tic-tac-toe' }));
    expect(JSON.parse(localStorage.getItem('buddies.pinnedGames')!)).toEqual(['tictactoe']);
    expect(within(screen.getByRole('region', { name: 'Your games' })).getByRole('button', { name: /Tic-tac-toe/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Unpin Tic-tac-toe' }));
    expect(JSON.parse(localStorage.getItem('buddies.pinnedGames')!)).toEqual([]);
  });

  it('guest waits for the host and cannot pick', async () => {
    const { user } = setup(makeRoom({ you: 'p2' }));
    expect(screen.getByText('Waiting for Alice to pick a game…')).toBeInTheDocument();
    const c = card('Tic-tac-toe');
    expect(c).toBeDisabled();
    await user.click(c);
    expect(fakeNet.selectGame).not.toHaveBeenCalled();
  });

  it('host picks a game with its default options', async () => {
    const { user } = setup(makeRoom());
    await user.click(card('Snakes'));
    expect(fakeNet.selectGame).toHaveBeenCalledWith('snakes', defaultOptions(GAME_BY_ID.snakes.meta));
  });

  it('re-picking the selected game keeps its current options', async () => {
    const opts = { ...defaultOptions(GAME_BY_ID.snakes.meta), finish: 'exact' };
    const { user } = setup(makeRoom({ selectedGame: 'snakes', options: opts }));
    expect(card('Snakes')).toHaveAttribute('aria-pressed', 'true');
    await user.click(card('Snakes'));
    expect(fakeNet.selectGame).toHaveBeenCalledWith('snakes', opts);
  });

  it('toasts a failed selection', async () => {
    fakeNet.selectGame.mockResolvedValue({ ok: false, error: 'Only the host can do that' });
    const { user } = setup(makeRoom());
    await user.click(card('Tic-tac-toe'));
    expect(await screen.findByText('Only the host can do that')).toBeInTheDocument();
  });

  it('shows the selected game footer with player count and how-to', () => {
    setup(makeRoom({ selectedGame: 'tictactoe' }));
    expect(screen.getByRole('button', { name: 'How to play' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start' })).toBeEnabled();
  });

  it('Start is disabled below minPlayers (offline players do not count)', () => {
    setup(makeRoom({ selectedGame: 'tictactoe', players: [makePlayer(1), makePlayer(2, { connected: false })] }));
    const btn = screen.getByRole('button', { name: 'Need 2 players' });
    expect(btn).toBeDisabled();
  });

  it('Start calls startGame and toasts errors', async () => {
    fakeNet.startGame.mockResolvedValue({ ok: false, error: 'Could not download the picture' });
    const { user } = setup(makeRoom({ selectedGame: 'tictactoe' }));
    await user.click(screen.getByRole('button', { name: 'Start' }));
    expect(fakeNet.startGame).toHaveBeenCalled();
    expect(await screen.findByText('Could not download the picture')).toBeInTheDocument();
  });

  it('notes that extra players will spectate', () => {
    setup(makeRoom({ selectedGame: 'tictactoe', players: [makePlayer(1), makePlayer(2), makePlayer(3)] }));
    expect(screen.getByText('Only 2 can play — others will watch.')).toBeInTheDocument();
  });

  it('guest sees options read-only and a waiting note instead of Start', () => {
    setup(makeRoom({ you: 'p2', selectedGame: 'snakes', options: defaultOptions(GAME_BY_ID.snakes.meta) }));
    expect(screen.queryByRole('button', { name: 'Start' })).not.toBeInTheDocument();
    expect(screen.getByText('Waiting for host to start…')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: /^Finish/ })).toBeDisabled();
  });

  it('select options commit the typed choice value', async () => {
    const opts = defaultOptions(GAME_BY_ID.snakes.meta);
    const { user } = setup(makeRoom({ selectedGame: 'snakes', options: opts }));
    const finish = screen.getByRole('combobox', { name: /^Finish/ });
    expect(finish).toHaveValue('any');
    await user.selectOptions(finish, 'exact');
    expect(fakeNet.selectGame).toHaveBeenCalledWith('snakes', { ...opts, finish: 'exact' });
  });

  it('numeric select options keep their number type (turn timer)', async () => {
    const opts = defaultOptions(GAME_BY_ID.ludo.meta);
    const { user } = setup(makeRoom({ selectedGame: 'ludo', options: opts }));
    await user.selectOptions(screen.getByRole('combobox', { name: /^Turn timer/ }), '30');
    expect(fakeNet.selectGame).toHaveBeenCalledWith('ludo', { ...opts, turnTimer: 30 });
  });

  it('toasts when the server rejects an option change', async () => {
    fakeNet.selectGame.mockResolvedValueOnce({ ok: false, error: 'Nope' });
    const opts = defaultOptions(GAME_BY_ID.snakes.meta);
    const { user } = setup(makeRoom({ selectedGame: 'snakes', options: opts }));
    await user.selectOptions(screen.getByRole('combobox', { name: /^Finish/ }), 'exact');
    expect(await screen.findByText('Nope')).toBeInTheDocument();
  });

  it('the search box clears with its button and with Escape', async () => {
    const { user } = setup(makeRoom());
    const search = screen.getByRole('textbox', { name: 'Search games' });
    await user.type(search, 'chess');
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(search).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'Clear' })).not.toBeInTheDocument();
    await user.type(search, 'chess{Escape}');
    expect(search).toHaveValue('');
  });

  it('the "Fits" switch toggles the filter both ways, with a singular label for one player', async () => {
    const { user } = setup(makeRoom({ players: [makePlayer(1), makePlayer(2, { connected: false })] }));
    const sw = screen.getByRole('switch', { name: 'Fits 1 player' });
    expect(sw).toBeChecked();
    await user.click(sw);
    expect(sw).not.toBeChecked();
    expect(localStorage.getItem('buddies.lobbyFits')).toBe('0');
    await user.click(sw);
    expect(sw).toBeChecked();
    expect(localStorage.getItem('buddies.lobbyFits')).toBe('1');
  });

  describe('jump bar', () => {
    afterEach(() => vi.unstubAllGlobals());

    it("scrolls the room's game area to the section, below the sticky tools", async () => {
      const matchMedia = vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
      const user = userEvent.setup();
      const { container } = renderWithTheme(
        <div className="room-main">
          <Lobby room={makeRoom()} />
        </div>,
      );
      const root = container.querySelector<HTMLElement>('.room-main')!;
      root.scrollTo = vi.fn() as typeof root.scrollTo;
      const nav = screen.getByRole('navigation', { name: 'Jump to a kind of game' });
      await user.click(within(nav).getAllByRole('button')[1]);
      expect(root.scrollTo).toHaveBeenCalledWith({ top: expect.any(Number), behavior: 'auto' });
      expect((root.scrollTo as ReturnType<typeof vi.fn>).mock.calls[0][0].top).toBeGreaterThanOrEqual(0);
      matchMedia.mockReturnValue({ matches: false } as MediaQueryList);
      await user.click(within(nav).getAllByRole('button')[0]);
      expect(root.scrollTo).toHaveBeenLastCalledWith({ top: expect.any(Number), behavior: 'smooth' });
      matchMedia.mockRestore();
    });

    it('falls back to scrollIntoView outside a room', async () => {
      const { user } = setup(makeRoom());
      const section = document.querySelector<HTMLElement>('.lobby-section')!;
      const spy = vi.spyOn(section, 'scrollIntoView');
      const nav = screen.getByRole('navigation', { name: 'Jump to a kind of game' });
      await user.click(within(nav).getAllByRole('button')[0]);
      expect(spy).toHaveBeenCalledWith({ block: 'start' });
    });

    it('highlights the chip of the topmost visible section', () => {
      let fire!: (entries: { target: Element; isIntersecting: boolean }[]) => void;
      const observed: Element[] = [];
      const disconnect = vi.fn();
      vi.stubGlobal(
        'IntersectionObserver',
        class {
          constructor(cb: typeof fire) {
            fire = cb;
          }
          observe(el: Element) {
            observed.push(el);
          }
          disconnect = disconnect;
        },
      );
      const { unmount } = setup(makeRoom());
      const chips = within(screen.getByRole('navigation')).getAllByRole('button');
      expect(observed).toHaveLength(chips.length);
      const chip = (i: number) => chips[i];
      act(() => fire([{ target: observed[1], isIntersecting: true }]));
      expect(chip(1)).toHaveAttribute('aria-current', 'true');
      expect(chip(1)).toHaveClass('on');
      expect(chip(0)).not.toHaveAttribute('aria-current');
      act(() => fire([{ target: observed[0], isIntersecting: true }]));
      expect(chip(0)).toHaveAttribute('aria-current', 'true');
      expect(chip(1)).not.toHaveAttribute('aria-current');
      act(() =>
        fire([
          { target: observed[0], isIntersecting: false },
          { target: observed[1], isIntersecting: false },
        ]),
      );
      expect(screen.getByRole('navigation').querySelector('.on')).toBeNull();
      unmount();
      expect(disconnect).toHaveBeenCalled();
    });
  });

  it('conditional (showIf) options appear only when their condition holds', () => {
    const opts = defaultOptions(GAME_BY_ID.snakes.meta);
    const { rerender } = setup(makeRoom({ selectedGame: 'snakes', options: opts }));
    expect(screen.queryByRole('textbox', { name: /Board code/ })).not.toBeInTheDocument();
    rerender(<Lobby room={makeRoom({ selectedGame: 'snakes', options: { ...opts, board: 'random' } })} />);
    expect(screen.getByRole('textbox', { name: /Board code/ })).toBeInTheDocument();
  });

  describe('text options', () => {
    const opts = { ...defaultOptions(GAME_BY_ID.snakes.meta), board: 'random' };
    const seed = () => screen.getByRole('textbox', { name: /Board code/ });

    it('commit on Enter (trimmed)', async () => {
      const { user } = setup(makeRoom({ selectedGame: 'snakes', options: opts }));
      await user.type(seed(), ' abc123 {Enter}');
      expect(fakeNet.selectGame).toHaveBeenCalledWith('snakes', { ...opts, seed: 'abc123' });
    });

    it('commit on blur; unchanged values are not sent', async () => {
      const { user } = setup(makeRoom({ selectedGame: 'snakes', options: opts }));
      await user.click(seed());
      await user.tab();
      expect(fakeNet.selectGame).not.toHaveBeenCalled();
      await user.type(seed(), 'XY');
      await user.tab();
      expect(fakeNet.selectGame).toHaveBeenCalledWith('snakes', { ...opts, seed: 'XY' });
    });

    it('invalid values toast and revert', async () => {
      const { user } = setup(makeRoom({ selectedGame: 'snakes', options: { ...opts, seed: 'OK1' } }));
      await user.clear(seed());
      await user.type(seed(), 'no way!{Enter}');
      expect(await screen.findByText('That board code isn’t valid')).toBeInTheDocument();
      expect(fakeNet.selectGame).not.toHaveBeenCalled();
      expect(seed()).toHaveValue('OK1');
    });

    it('follows the room value when not editing', () => {
      const { rerender } = setup(makeRoom({ selectedGame: 'snakes', options: { ...opts, seed: 'A' } }));
      expect(seed()).toHaveValue('A');
      rerender(<Lobby room={makeRoom({ selectedGame: 'snakes', options: { ...opts, seed: 'B' } })} />);
      expect(seed()).toHaveValue('B');
    });

    it('keeps the host’s draft while editing even if the room value changes', async () => {
      const { user, rerender } = setup(makeRoom({ selectedGame: 'snakes', options: { ...opts, seed: 'A' } }));
      await user.type(seed(), 'Z');
      rerender(<Lobby room={makeRoom({ selectedGame: 'snakes', options: { ...opts, seed: 'B' } })} />);
      expect(seed()).toHaveValue('AZ');
      await user.tab();
      await waitFor(() => expect(fakeNet.selectGame).toHaveBeenCalledWith('snakes', { ...opts, seed: 'AZ' }));
    });
  });
});

describe('during a call', () => {
  it('switches between the games and everyone in the call', async () => {
    resetCall();
    await hello({ view: view([member('p1')]) });
    const show = vi.fn();
    const { rerender } = renderWithTheme(<Lobby room={makeRoom()} view={{ grid: false, show }} />);
    await userEvent.click(screen.getByRole('button', { name: 'Large grid' }));
    expect(show).toHaveBeenCalledWith(true);
    rerender(<Lobby room={makeRoom()} view={{ grid: true, show }} />);
    expect(screen.getByText('1 person')).toHaveTextContent('1 person, 0 cameras on');
    await hello({ view: view([member('p1'), member('p2')]) });
    expect(screen.getByText('2 people')).toHaveTextContent('2 people, 0 cameras on');
    act(() => leftRoom());
  });

  it('in a room bigger than any game, the biggest games fit', () => {
    setup(makeRoom({ players: Array.from({ length: 15 }, (_, i) => makePlayer(i + 1)) }));
    const most = Math.max(...GAME_METAS.map((g) => g.maxPlayers));
    expect(screen.getByRole('switch', { name: `Fits ${most} players` })).toBeChecked();
    expect(card(GAME_METAS.find((g) => g.maxPlayers === most)!.name)).toBeInTheDocument();
  });
});

it('doesn’t render again because someone speaks', async () => {
  resetCall();
  const room = makeRoom();
  const { players } = room;
  let looks = 0;
  Object.defineProperty(room, 'players', { get: () => (looks++, players) });
  await hello({ view: view([member('p2')]) });
  renderWithTheme(<Lobby room={room} />);
  await tell('call:state', view([member('p2', { cam: 7 })]));
  const before = looks;
  expect(before).toBeGreaterThan(0);
  for (const on of [true, false, true]) await tell('call:speaking', { id: 'p2', on });
  expect(looks).toBe(before);
  act(() => leftRoom());
});
