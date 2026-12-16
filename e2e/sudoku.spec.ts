import { expect, test } from '@playwright/test';
import { createRoom, expectNoHorizontalScroll, joinRoom, watchErrors } from './helpers';

test('Sudoku: co-op, a digit typed by one player shows up for the other', async ({ page, browser }) => {
  test.setTimeout(60_000);
  const check = watchErrors(page);
  const code = await createRoom(page, 'Alice');
  const bob = await joinRoom(browser, code, 'Bob');

  await page.locator('.game-card', { hasText: 'Sudoku' }).click();
  await page.locator('.lobby-footer').getByRole('button', { name: 'Start' }).click();

  const grid = page.getByRole('grid', { name: 'Sudoku grid' });
  await expect(grid).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Pick a cell')).toBeVisible();

  // The first empty cell: tap it, then a digit on the pad.
  const empty = grid.getByRole('gridcell', { name: /, empty$/ }).first();
  const label = (await empty.getAttribute('aria-label'))!.replace(/, empty$/, '');
  await empty.click();
  // Bob sees Alice's selection in her colour.
  const bobGrid = bob.page.getByRole('grid', { name: 'Sudoku grid' });
  await expect(bobGrid.getByRole('gridcell', { name: `${label}, empty` })).toHaveClass(/cursor/);
  await page.getByRole('group', { name: 'Digits' }).getByRole('button', { name: '5', exact: true }).click();

  await expect(grid.getByRole('gridcell', { name: `${label}, 5` })).toBeVisible();
  await expect(bobGrid.getByRole('gridcell', { name: `${label}, 5` })).toBeVisible();
  await expectNoHorizontalScroll(page);

  await bob.ctx.close();
  check();
});
