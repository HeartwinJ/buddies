import { expect, test, type Page } from '@playwright/test';
import { createRoom, expectNoHorizontalScroll, joinRoom, watchErrors } from './helpers';

const faces = (p: Page) => p.getByRole('img', { name: /^a (one|two|three|four|five|six)$/ });

/** Bid (or call "Liar!" with `liar`) when it's this page's turn; true if it acted. */
async function playIfUp(p: Page, liar = false) {
  const b = liar ? p.getByRole('button', { name: 'Liar!', exact: true }) : p.getByRole('button', { name: /^Bid / });
  if ((await b.isVisible()) && (await b.isEnabled())) {
    await b.click();
    return true;
  }
  return false;
}

test('Liar’s Dice: a bid, a call, the cups come up one by one, then the next round', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const check = watchErrors(page);
  const code = await createRoom(page, 'Alice');
  const bob = await joinRoom(browser, code, 'Bob');

  await page.locator('.game-card', { hasText: 'Liar' }).click();
  await page.locator('.lobby-footer').getByRole('button', { name: 'Start' }).click();

  // Your five dice tumble out; Bob's stay under his cup.
  await expect(faces(page)).toHaveCount(5, { timeout: 15_000 });
  await expect(faces(bob.page)).toHaveCount(5);

  // Whoever opens bids; the other calls.
  await expect(async () => {
    expect((await playIfUp(page)) || (await playIfUp(bob.page))).toBe(true);
  }).toPass({ timeout: 15_000 });
  await expect(page.getByLabel(/^Current bid: /)).toBeVisible({ timeout: 5000 });
  await expect(async () => {
    expect((await playIfUp(page, true)) || (await playIfUp(bob.page, true))).toBe(true);
  }).toPass({ timeout: 15_000 });

  // Every cup comes up (10 dice at the call), the count lands, and one die is lost.
  await expect(page.getByLabel(/^Bid .+, counted \d+$/)).toBeVisible({ timeout: 5000 });
  await expect(faces(page)).toHaveCount(9, { timeout: 15_000 });
  await expectNoHorizontalScroll(page);

  // Both ready: round 2, with fresh dice back under the cups.
  for (const p of [page, bob.page]) await expect(p.getByRole('button', { name: 'Next round', exact: true })).toBeEnabled({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Next round', exact: true }).click();
  await bob.page.getByRole('button', { name: 'Next round', exact: true }).click();
  await expect(page.locator('.lg-head')).toContainText('Round 2', { timeout: 10_000 });
  await expect.poll(() => faces(page).count(), { timeout: 10_000 }).toBeLessThanOrEqual(5);
  await expect(page.getByLabel(/^Bid .+, counted \d+$/)).toHaveCount(0);

  await bob.ctx.close();
  check();
});
