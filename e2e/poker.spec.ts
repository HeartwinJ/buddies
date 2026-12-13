import { expect, test, type Page } from '@playwright/test';
import { createRoom, expectNoHorizontalScroll, joinRoom, watchErrors } from './helpers';

/** Check or call when it's this page's turn (or shove, with `allIn`); true if it acted. */
async function playIfUp(p: Page, allIn = false) {
  const b = allIn ? p.getByRole('button', { name: /^All in \(/ }) : p.getByRole('button', { name: /^(Check|Call)/ });
  if ((await b.isVisible()) && (await b.isEnabled())) {
    await b.click();
    return true;
  }
  return false;
}

test('Poker: a hand checked down to the showdown, then an all-in runout with the cards up', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const check = watchErrors(page);
  const code = await createRoom(page, 'Alice');
  const bob = await joinRoom(browser, code, 'Bob');

  await page.locator('.game-card', { hasText: 'Poker' }).click();
  await page.locator('.lobby-footer').getByRole('button', { name: 'Start' }).click();

  // Two hole cards each: yours face up, Bob's backs.
  await expect(page.getByRole('img', { name: 'face-down card' })).toHaveCount(2, { timeout: 15_000 });
  await expect(page.getByRole('img', { name: / of (spades|hearts|diamonds|clubs)$/ })).toHaveCount(2);

  // Check it down: the board comes out and the hands are shown.
  await expect(async () => {
    await playIfUp(page);
    await playIfUp(bob.page);
    await expect(page.getByRole('button', { name: 'Next hand' })).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 45_000 });
  // The full board and your hand (Bob's too, unless he mucks a loser).
  await expect.poll(() => page.getByRole('img', { name: / of (spades|hearts|diamonds|clubs)$/ }).count(), { timeout: 10_000 }).toBeGreaterThanOrEqual(7);
  await expectNoHorizontalScroll(page);

  // Next hand: both shove; the hands turn face up before the board runs out.
  await page.getByRole('button', { name: 'Next hand' }).click();
  await bob.page.getByRole('button', { name: 'Next hand' }).click();
  await expect(async () => {
    await playIfUp(page, true);
    await playIfUp(bob.page, true);
    await expect(page.getByText('All in — running out the board')).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  await expect(page.getByRole('img', { name: 'face-down card' })).toHaveCount(0, { timeout: 5000 });
  await expect(page.getByRole('img', { name: / of (spades|hearts|diamonds|clubs)$/ })).toHaveCount(9, { timeout: 20_000 });
  await expect(page.getByText(/Game over|You won every chip!/).or(page.getByRole('button', { name: 'Next hand' })).first()).toBeVisible({ timeout: 20_000 });

  await bob.ctx.close();
  check();
});
