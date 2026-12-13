import { expect, test } from '@playwright/test';
import { createRoom, expectNoHorizontalScroll, joinRoom, watchErrors } from './helpers';

test('Literature: four players in two teams, an ask plays out at the table', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const check = watchErrors(page);
  const code = await createRoom(page, 'Alice');
  const others = [];
  for (const name of ['Bob', 'Cara', 'Dan']) others.push(await joinRoom(browser, code, name));
  const [bob] = others;

  await page.locator('.game-card', { hasText: 'Literature' }).click();
  await page.locator('.lobby-footer').getByRole('button', { name: 'Start' }).click();

  // Four players: each team gets 27 cards, so 13 or 14 each; the nine sets start open.
  const mine = page.getByRole('group', { name: 'Your hand' }).locator('.pc');
  await expect(mine.first()).toBeVisible({ timeout: 15_000 });
  expect([13, 14]).toContain(await mine.count());
  await expect(page.getByRole('img', { name: /: open$/ })).toHaveCount(9);

  // Alice asks first: tap a card in her hand for its set, pick a card of it she lacks, and someone on the other team.
  await expect(page.locator('.lg-mine.turn')).toBeVisible({ timeout: 10_000 });
  await page.locator('.cr-hand button.pc:not([disabled])').first().dispatchEvent('click');
  await page.getByRole('group', { name: 'Cards you can ask for' }).locator('button.pc').first().click();
  await page.getByRole('group', { name: 'Who to ask' }).getByRole('button', { name: /^Bob/ }).click();
  const ask = page.getByRole('button', { name: /^Ask Bob for the / });
  const card = (await ask.textContent())!.replace('Ask Bob for the ', '');
  await ask.click();

  // Bob sees the question, then everyone sees the answer.
  await expect(bob.page.getByText(`Got the ${card}?`)).toBeVisible({ timeout: 5000 });
  await expect(page.getByText(/^(Here you go|No)$/)).toBeVisible({ timeout: 5000 });
  await expectNoHorizontalScroll(page);

  for (const o of others) await o.ctx.close();
  check();
});
