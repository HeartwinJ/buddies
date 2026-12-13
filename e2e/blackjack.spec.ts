import { expect, test, type Page } from '@playwright/test';
import { createRoom, expectNoHorizontalScroll, joinRoom, watchErrors } from './helpers';

/** Stand whenever it's this page's turn; true if it acted. */
async function standIfUp(p: Page) {
  const stand = p.getByRole('button', { name: 'Stand', exact: true });
  if ((await stand.isVisible()) && (await stand.isEnabled())) {
    await stand.click();
    return true;
  }
  return false;
}

test('Blackjack: bets land on the felt, the deal plays out, then the hand settles at the lounge table', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const check = watchErrors(page);
  const code = await createRoom(page, 'Alice');
  const bob = await joinRoom(browser, code, 'Bob');

  await page.locator('.game-card', { hasText: 'Blackjack' }).click();
  await page.locator('.lobby-footer').getByRole('button', { name: 'Start' }).click();

  // The call for bets is a banner over the table; a tap skips it.
  const banner = page.getByRole('button', { name: /Place your bets\. Hand 1 of 10\. Tap to skip\./ });
  await expect(banner).toBeVisible({ timeout: 15_000 });
  await banner.click();
  await expect(banner).toBeHidden();

  await page.getByRole('button', { name: 'Add 100', exact: true }).click();
  await page.getByRole('button', { name: 'Bet 100' }).click();
  await expect(page.getByText(/Bet 100 locked in/)).toBeVisible();
  await expect(page.getByRole('img', { name: '100 chips' })).toBeVisible();

  await bob.page.getByRole('button', { name: 'Add 50', exact: true }).click();
  await bob.page.getByRole('button', { name: 'Bet 50' }).click();

  // The deal: four player cards and the dealer's two, one of them face down.
  await expect(page.getByRole('img', { name: 'face-down card' })).toHaveCount(1, { timeout: 10_000 });
  await expect(page.getByRole('img', { name: / of (spades|hearts|diamonds|clubs)$/ })).toHaveCount(5, { timeout: 10_000 });

  // Everyone stands; the dealer plays and the hand settles.
  await expect(async () => {
    await standIfUp(page);
    await standIfUp(bob.page);
    await expect(page.getByRole('button', { name: 'Next hand' })).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  await expect(page.locator('.lg-prompt').first()).toHaveText(/You won|You lost|bet back/, { timeout: 10_000 });
  await expectNoHorizontalScroll(page);

  await bob.ctx.close();
  check();
});
