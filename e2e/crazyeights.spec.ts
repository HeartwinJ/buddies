import { expect, test } from '@playwright/test';
import { createRoom, expectNoHorizontalScroll, joinRoom, watchErrors } from './helpers';

test('Crazy Eights: the deal, a play onto the discard (or a draw from the stock)', async ({ page, browser }) => {
  test.setTimeout(60_000);
  const check = watchErrors(page);
  const code = await createRoom(page, 'Alice');
  const bob = await joinRoom(browser, code, 'Bob');

  await page.locator('.game-card', { hasText: 'Crazy Eights' }).click();
  await page.locator('.lobby-footer').getByRole('button', { name: 'Start' }).click();

  // Two players: 7 cards each; Bob's hand is a fan of backs; a card is turned up with its suit beside it.
  await expect(page.getByRole('group', { name: 'Your hand' }).locator('.pc')).toHaveCount(7, { timeout: 15_000 });
  await expect(page.getByRole('img', { name: '7 cards' })).toHaveCount(1);
  await expect(page.getByRole('img', { name: /^Suit to follow: / })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Draw from the stock (37 cards)' })).toBeVisible();

  // Alice leads round 1: play a card that matches (it lands face up on the discard), or draw one.
  const mine = page.getByRole('group', { name: 'Your hand' }).locator('.pc');
  const ok = page.locator('.cr-hand button.pc:not(:disabled)');
  await expect(page.locator('.lg-mine.turn')).toBeVisible({ timeout: 10_000 });
  if (await ok.count()) {
    const card = (await ok.first().getAttribute('aria-label'))!;
    await ok.first().dispatchEvent('click');
    // An 8 asks for a suit first.
    await page.getByRole('button', { name: 'Call spades' }).click({ timeout: 1000 }).catch(() => {});
    await expect(page.getByRole('img', { name: card })).toBeVisible();
    await expect(mine).toHaveCount(6);
    await expect(bob.page.getByRole('img', { name: card })).toBeVisible();
    await expect(bob.page.getByRole('img', { name: '6 cards' })).toHaveCount(1);
  } else {
    await page.getByRole('button', { name: /^Draw from the stock/ }).click();
    await expect(mine).toHaveCount(8);
    await expect(bob.page.getByRole('img', { name: '8 cards' })).toHaveCount(1);
  }

  await expectNoHorizontalScroll(page);

  await bob.ctx.close();
  check();
});
