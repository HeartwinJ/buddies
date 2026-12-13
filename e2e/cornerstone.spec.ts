import { expect, test } from '@playwright/test';
import { createRoom, expectNoHorizontalScroll, isPhone, joinRoom, watchErrors } from './helpers';

test('Cornerstone: two players, a piece goes down on the start corner', async ({ page, browser }, info) => {
  test.setTimeout(60_000);
  const check = watchErrors(page);
  const code = await createRoom(page, 'Alice');
  const bob = await joinRoom(browser, code, 'Bob');

  await page.locator('.game-card', { hasText: 'Cornerstone' }).click();
  await page.locator('.lobby-footer').getByRole('button', { name: 'Start' }).click();

  const board = page.getByRole('group', { name: 'Board, 20 by 20' });
  await expect(board).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Your turn — place a Teal piece')).toBeVisible();
  await expect(bob.page.getByText('Alice is placing Teal')).toBeVisible();

  // Pick the straight five and put it along the top edge from the top-left corner.
  const five = page.getByRole('group', { name: 'Teal pieces' }).getByRole('button').nth(10);
  const box = (await board.boundingBox())!;
  const sq = box.width / 20;
  if (isPhone(info)) {
    // A tap starts the piece somewhere it fits; Place puts it down.
    await five.tap();
    await page.getByRole('button', { name: /Place/ }).click();
  } else {
    await five.click();
    await page.mouse.move(box.x + sq * 2.5, box.y + sq * 0.5);
    await expect(board.locator('.cs-ghost.ok span')).toHaveCount(5);
    await page.mouse.click(box.x + sq * 2.5, box.y + sq * 0.5);
  }

  await expect(board.locator('.cs-tile')).toHaveCount(5);
  await expect(bob.page.getByText('Your turn — place an Amber piece')).toBeVisible();
  await expect(bob.page.getByRole('group', { name: /^Board/ }).locator('.cs-tile')).toHaveCount(5);
  await expectNoHorizontalScroll(page);

  await bob.ctx.close();
  check();
});
