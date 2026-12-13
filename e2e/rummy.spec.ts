import { expect, test } from '@playwright/test';
import { createRoom, expectNoHorizontalScroll, joinRoom, watchErrors } from './helpers';

test('Rummy: draw from the stock, discard, and the turn moves on at the table', async ({ page, browser }) => {
  test.setTimeout(60_000);
  const check = watchErrors(page);
  const code = await createRoom(page, 'Alice');
  const bob = await joinRoom(browser, code, 'Bob');

  await page.locator('.game-card', { hasText: 'Rummy' }).click();
  await page.locator('.lobby-footer').getByRole('button', { name: 'Start' }).click();

  // Two players: 10 cards each; one card turned up on the discard; the rest is the stock.
  const mine = page.getByRole('group', { name: 'Your hand' }).locator('.pc');
  await expect(mine).toHaveCount(10, { timeout: 15_000 });
  await expect(bob.page.getByRole('img', { name: '10 cards' })).toHaveCount(1);
  await expect(page.getByRole('group', { name: 'Melds on the table' })).toContainText('Melds go here');

  // Alice draws by tapping the stock: her hand grows, and Bob sees her fan grow once the card lands.
  await page.getByRole('button', { name: 'Draw from the stock (31 cards)' }).click();
  await expect(mine).toHaveCount(11);
  await expect(bob.page.getByRole('img', { name: '11 cards' })).toHaveCount(1);

  // Then she discards one (once the draw has settled); it flies onto the pile and it's Bob's turn to draw.
  await expect(page.locator('.lg-mine.turn')).toBeVisible();
  await mine.last().dispatchEvent('click');
  const discard = page.getByRole('button', { name: /^Discard / });
  const card = (await discard.textContent())!.replace('Discard ', '');
  await discard.click();
  await expect(mine).toHaveCount(10);
  await expect(bob.page.getByRole('button', { name: `Take ${card}`, exact: true })).toBeEnabled({ timeout: 5000 });
  await expect(bob.page.getByText('Draw from the stock, or take the top discard')).toBeVisible();
  await expectNoHorizontalScroll(page);

  await bob.ctx.close();
  check();
});
