import { expect, test } from '@playwright/test';
import { createRoom, expectNoHorizontalScroll, watchErrors } from './helpers';

test('lobby: fit filter, search, jump bar and "Your games"', async ({ page }) => {
  const check = watchErrors(page);
  await createRoom(page, 'Alice');

  // Alone in the room: only games that work for one player are listed.
  await expect(page.getByRole('switch', { name: 'Fits 1 player' })).toBeChecked();
  await expect(page.locator('.game-card', { hasText: 'Jigsaw' })).toBeVisible();
  await expect(page.locator('.game-card', { hasText: 'Chess' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Show all games' }).click();
  await expect(page.locator('.game-card', { hasText: 'Chess' })).toContainText('Needs 2');

  // Jumping to a section scrolls the game list, not the page: the top bar stays put.
  const nav = page.getByRole('navigation', { name: 'Jump to a kind of game' });
  await nav.getByRole('button', { name: /^Cards/ }).click();
  await expect(page.getByRole('region', { name: /^Cards/ })).toBeInViewport();
  await expect(page.getByRole('button', { name: /Leave/ }).first()).toBeInViewport();
  await expect(nav.getByRole('button', { name: /^Cards/ })).toHaveAttribute('aria-current', 'true');

  await page.getByRole('textbox', { name: 'Search games' }).fill('bingo');
  await expect(page.locator('.game-card')).toHaveCount(1);
  await page.locator('.game-card', { hasText: 'Bingo' }).click();
  await page.locator('.lobby-footer').getByRole('button', { name: 'Pin Bingo' }).click();
  await page.getByRole('textbox', { name: 'Search games' }).fill('');
  await expect(page.getByRole('region', { name: 'Your games' }).getByRole('button', { name: /Bingo/ })).toBeVisible();
  await expectNoHorizontalScroll(page);
  check();
});
