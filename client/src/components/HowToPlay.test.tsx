import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HowToButton } from './HowToPlay.tsx';
import { HOW_TO } from '../games/howto.ts';
import { GAME_METAS } from '../../../shared/games/registry.ts';
import { renderWithTheme } from '../test/render.tsx';

describe('HowToButton', () => {
  it('renders nothing for a game without instructions', () => {
    renderWithTheme(<HowToButton gameId="no-such-game" />);
    expect(screen.queryByRole('button', { name: 'How to play' })).not.toBeInTheDocument();
  });

  it('opens a dialog with the game name, goal, steps and tips, and closes with "Got it"', async () => {
    const user = userEvent.setup();
    renderWithTheme(<HowToButton gameId="tictactoe" />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'How to play' }));

    const dialog = await screen.findByRole('dialog');
    const h = HOW_TO.tictactoe;
    expect(dialog).toHaveTextContent('Tic-tac-toe');
    expect(dialog).toHaveTextContent(`Goal: ${h.goal}`);
    const lists = within(dialog).getAllByRole('list');
    expect(within(lists[0]).getAllByRole('listitem').map((li) => li.textContent)).toEqual(h.steps);
    expect(within(dialog).getByRole('heading', { name: 'Good to know' })).toBeInTheDocument();
    expect(dialog).toHaveTextContent(h.tips![0]);

    await user.click(within(dialog).getByRole('button', { name: 'Got it' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('compact variant is an icon button and also closes with Escape', async () => {
    const user = userEvent.setup();
    renderWithTheme(<HowToButton gameId="dots" compact />);
    const btn = screen.getByRole('button', { name: 'How to play' });
    expect(btn).not.toHaveTextContent('How to play');
    await user.click(btn);
    expect(await screen.findByRole('dialog')).toHaveTextContent(HOW_TO.dots.goal);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('every registered game has how-to text', () => {
    for (const g of GAME_METAS) expect(HOW_TO[g.id], g.id).toBeDefined();
  });
});
