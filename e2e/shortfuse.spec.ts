import { expect, test } from '@playwright/test';
import { createRoom, expectNoHorizontalScroll, joinRoom, watchErrors } from './helpers';
import { FUSE_CATEGORIES } from '../shared/games/shortfuse-categories.ts';

test('Short Fuse: a miss stays put, a good answer passes the fuse', async ({ page, browser }) => {
  test.setTimeout(60_000);
  const check = watchErrors(page);
  const code = await createRoom(page, 'Alice');
  const bob = await joinRoom(browser, code, 'Bob');

  await page.locator('.game-card', { hasText: 'Short Fuse' }).click();
  await page.locator('.lobby-footer').getByRole('button', { name: 'Start' }).click();

  // After the intro, Alice holds the fuse.
  const box = page.getByRole('textbox', { name: 'Your answer' });
  await expect(box).toBeEnabled({ timeout: 15_000 });
  await expect(page.getByLabel('Alice, holding the fuse')).toBeVisible();

  // Bob watches Alice type.
  await box.fill('zzzz');
  await expect(bob.page.getByLabel('Alice, holding the fuse')).toContainText('zzzz');
  await box.press('Enter');
  await expect(page.getByText('Not on the list')).toBeVisible();

  // A real answer from the category on screen passes it to Bob.
  const name = (await page.locator('.sf-cat-name').textContent())!;
  const cat = FUSE_CATEGORIES.find((c) => c.name === name)!;
  await box.fill(cat.common.split('|')[0].split('/')[0]);
  await box.press('Enter');
  await expect(bob.page.getByLabel('Bob, holding the fuse')).toBeVisible();
  await expect(bob.page.getByRole('textbox', { name: 'Your answer' })).toBeEnabled();
  await expect(page.getByLabel('Said this round')).toBeVisible();
  await expectNoHorizontalScroll(page);

  await bob.ctx.close();
  check();
});
