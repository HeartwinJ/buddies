import { expect, test } from '@playwright/test';
import { createRoom, expectNoHorizontalScroll, joinRoom, watchErrors } from './helpers';

test('Go Fish: ask for a rank and the answer plays out at the table', async ({ page, browser }) => {
  test.setTimeout(60_000);
  const check = watchErrors(page);
  const code = await createRoom(page, 'Alice');
  const bob = await joinRoom(browser, code, 'Bob');

  await page.locator('.game-card', { hasText: 'Go Fish' }).click();
  await page.locator('.lobby-footer').getByRole('button', { name: 'Start' }).click();

  // Two players: 7 cards each (less any book dealt straight away); the rest is the pond.
  const mine = page.getByRole('group', { name: 'Your hand' }).locator('.pc');
  await expect(mine.first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('img', { name: /^Pond: \d+ cards$/ })).toHaveCount(1);
  await expect(bob.page.getByRole('img', { name: /^\d cards$/ })).toHaveCount(1);

  // Alice asks first: tap a card for its rank (Bob is the only one to ask).
  await expect(page.locator('.lg-mine.turn')).toBeVisible({ timeout: 10_000 });
  await page.locator('.cr-hand button.pc').first().dispatchEvent('click');
  const ask = page.getByRole('button', { name: /^Ask Bob for / });
  const rank = (await ask.textContent())!.replace('Ask Bob for ', '');
  await ask.click();

  // Bob sees the question, then the answer: cards handed over, or "Go fish!" and a card from the pond.
  await expect(bob.page.getByText(`Got any ${rank}?`)).toBeVisible({ timeout: 5000 });
  await expect(page.getByText(/^(Here — \d|Go fish!)$/)).toBeVisible({ timeout: 5000 });
  await expectNoHorizontalScroll(page);

  await bob.ctx.close();
  check();
});
