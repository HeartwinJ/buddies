import { expect, test, type Page } from '@playwright/test';
import { createRoom, expectNoHorizontalScroll, joinRoom, watchErrors } from './helpers';

/** Tap the first playable card twice, if it's this page's turn; true if it played. */
async function playIfUp(p: Page) {
  const play = p.getByRole('button', { name: /^Play/ });
  if (!(await play.isVisible())) return false;
  const card = p.locator('.cr-hand button.pc:not(:disabled)').first();
  if (!(await card.isVisible())) return false;
  // Cards in a hand overlap: tap the visible strip at the left edge.
  await card.click({ position: { x: 8, y: 24 } });
  if (!(await play.isEnabled())) return false;
  await card.click({ position: { x: 8, y: 24 } });
  return true;
}

test('Hearts: the deal, the pass, and a trick swept to its winner', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const check = watchErrors(page);
  const code = await createRoom(page, 'Alice');
  const bob = await joinRoom(browser, code, 'Bob');
  const cara = await joinRoom(browser, code, 'Cara');
  const all = [page, bob.page, cara.page];

  await page.locator('.game-card', { hasText: 'Hearts' }).click();
  await page.locator('.lobby-footer').getByRole('button', { name: 'Start' }).click();

  // 17 cards each (3 players); the others' hands are fans of backs.
  const hand = page.getByRole('group', { name: 'Your hand' });
  await expect(hand.locator('button.pc')).toHaveCount(17, { timeout: 15_000 });
  await expect(page.getByRole('img', { name: '17 cards' })).toHaveCount(2);

  // Everyone passes three.
  for (const p of all) {
    const cards = p.getByRole('group', { name: 'Your hand' }).locator('button.pc');
    for (let k = 0; k < 3; k++) await cards.nth(k).click({ position: { x: 8, y: 24 } });
    await p.getByRole('button', { name: /^Pass / }).click();
  }
  await expect(page.getByText('Pass three left')).toBeHidden({ timeout: 10_000 });

  // Play the first trick: three cards land, then they're swept to a pile.
  let played = 0;
  await expect(async () => {
    for (const p of all) if (await playIfUp(p)) played++;
    expect(played).toBeGreaterThanOrEqual(3);
  }).toPass({ timeout: 30_000 });
  await expect(page.getByText(/^1 trick$|^♥ \d/)).toBeVisible({ timeout: 10_000 });
  await expect(hand.locator('button.pc, [role=img]')).toHaveCount(16);
  await expectNoHorizontalScroll(page);

  await bob.ctx.close();
  await cara.ctx.close();
  check();
});
