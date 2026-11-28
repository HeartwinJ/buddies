import { expect, test, type Page } from '@playwright/test';
import { createRoom, expectNoHorizontalScroll, joinRoom, watchErrors } from './helpers';

async function startTicTacToe(page: Page) {
  await page.locator('.game-card', { hasText: 'Tic-tac-toe' }).click();
  await page.locator('.lobby-footer').getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('grid', { name: 'Tic-tac-toe board' })).toBeVisible();
}

/** Returns [mover, other] by checking whose banner says "Your turn". */
async function whoseTurn(a: Page, b: Page): Promise<[Page, Page]> {
  await expect(a.getByText(/Your turn|Their turn/).first()).toBeVisible();
  return (await a.getByText('Your turn').count()) ? [a, b] : [b, a];
}

test('play a game of tic-tac-toe to a win, then rematch and go back to the lobby', async ({ page, browser }) => {
  const check = watchErrors(page);
  const code = await createRoom(page, 'Alice');
  const bob = await joinRoom(browser, code, 'Bob');
  await startTicTacToe(page);
  await expect(bob.page.getByRole('grid', { name: 'Tic-tac-toe board' })).toBeVisible();

  const [first, second] = await whoseTurn(page, bob.page);
  // First player takes the top row (cells 1,2,3); second plays 4,5.
  const moves: [Page, number][] = [[first, 1], [second, 4], [first, 2], [second, 5], [first, 3]];
  for (const [p, cell] of moves) {
    await p.getByRole('button', { name: `Empty cell ${cell}` }).click();
    await expect(p.getByLabel(new RegExp(`at ${cell}$`))).toBeVisible();
  }
  await expect(first.getByText('You win! 🎉')).toBeVisible();
  await expect(second.getByText(/wins$/)).toBeVisible();

  await first.getByRole('button', { name: 'Play again' }).click();
  await expect(page.getByRole('button', { name: 'Empty cell 1' })).toBeVisible();

  // Host ends the game through the confirm dialog.
  await page.getByRole('button', { name: /Back to lobby|Lobby/ }).first().click();
  await page.getByRole('dialog', { name: 'End this game?' }).getByRole('button', { name: 'End game' }).click();
  await expect(page.getByRole('heading', { name: /Pick a game/ })).toBeVisible();
  await expect(bob.page.getByRole('heading', { name: /Pick a game/ })).toBeVisible();
  await bob.ctx.close();
  check();
});

test('resigning gives the opponent the win', async ({ page, browser }) => {
  const code = await createRoom(page, 'Alice');
  const bob = await joinRoom(browser, code, 'Bob');
  await startTicTacToe(page);
  await bob.page.getByRole('button', { name: /Resign/ }).click();
  await bob.page.getByRole('dialog', { name: 'Resign this game?' }).getByRole('button', { name: 'Resign' }).click();
  await expect(page.getByText('You win! 🎉')).toBeVisible();
  await bob.ctx.close();
});

test('how to play opens as a dialog in the lobby and in game', async ({ page, browser }) => {
  const code = await createRoom(page, 'Alice');
  const bob = await joinRoom(browser, code, 'Bob');
  await page.locator('.game-card', { hasText: 'Tic-tac-toe' }).click();
  await page.locator('.lobby-footer').getByRole('button', { name: 'How to play' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Goal:')).toBeVisible();
  await dialog.getByRole('button', { name: 'Got it' }).click();
  await expect(dialog).toBeHidden();
  await page.locator('.lobby-footer').getByRole('button', { name: 'Start' }).click();
  await page.locator('.game-bar').getByRole('button', { name: 'How to play' }).click();
  await expect(page.getByRole('dialog').getByText('Goal:')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expectNoHorizontalScroll(page);
  await bob.ctx.close();
});

test('guests cannot pick games and see who they are waiting for', async ({ page, browser }) => {
  const code = await createRoom(page, 'Alice');
  const bob = await joinRoom(browser, code, 'Bob');
  await expect(bob.page.getByText('Waiting for Alice to pick a game…')).toBeVisible();
  await expect(bob.page.locator('.game-card').first()).toBeDisabled();
  await page.locator('.game-card', { hasText: 'Tic-tac-toe' }).click();
  await expect(bob.page.getByText('Waiting for host to start…')).toBeVisible();
  await bob.ctx.close();
});
