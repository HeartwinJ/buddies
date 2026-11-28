import { expect, test, type Page } from '@playwright/test';
import { createRoom, expectNoHorizontalScroll, isPhone, joinRoom, watchErrors } from './helpers';

async function start(page: Page, game: string) {
  await page.locator('.game-card', { hasText: game }).click();
  await page.getByRole('combobox', { name: /^Rounds to win/ }).selectOption('1');
  await page.locator('.lobby-footer').getByRole('button', { name: 'Start' }).click();
}

test('Blast Zone: standing on your own bomb loses the round', async ({ page, browser }, info) => {
  const check = watchErrors(page);
  const code = await createRoom(page, 'Alice');
  const bob = await joinRoom(browser, code, 'Bob');
  await start(page, 'Blast Zone');
  await expect(page.getByRole('img', { name: /Arena/ })).toBeVisible();
  await expect(bob.page.getByRole('img', { name: /Arena/ })).toBeVisible();
  // Wait out the countdown, then Alice drops a bomb and stays put.
  await expect(page.getByText(/Closes in/)).toBeVisible({ timeout: 10_000 });
  if (isPhone(info)) await page.getByRole('button', { name: 'Drop a bomb' }).dispatchEvent('pointerdown');
  else await page.keyboard.press('Space');
  await expect(bob.page.getByText('You win! 🎉')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/Bob wins/).first()).toBeVisible();
  await expectNoHorizontalScroll(page);
  await bob.ctx.close();
  check();
});

test('Light Trails: a single round plays to a result', async ({ page, browser }, info) => {
  const check = watchErrors(page);
  const code = await createRoom(page, 'Alice');
  const bob = await joinRoom(browser, code, 'Bob');
  await start(page, 'Light Trails');
  await expect(page.getByRole('img', { name: /Arena/ })).toBeVisible();
  if (isPhone(info)) await expect(page.getByRole('group', { name: 'Direction pad' })).toBeVisible();
  // Alice weaves (a staircase) while Bob rides straight, so they don't crash on the same tick.
  const result = page.locator('.result-bar');
  for (let i = 0; i < 60 && !(await result.isVisible()); i++) {
    await page.keyboard.press(i % 2 ? 'ArrowUp' : 'ArrowRight');
    await page.waitForTimeout(250);
  }
  await expect(result).toBeVisible({ timeout: 30_000 });
  await expect(bob.page.locator('.result-bar')).toBeVisible();
  await expectNoHorizontalScroll(page);
  await bob.ctx.close();
  check();
});
