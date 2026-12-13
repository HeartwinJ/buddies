import { expect, test, type Page } from '@playwright/test';
import { createRoom, expectNoHorizontalScroll, joinRoom, watchErrors } from './helpers';

/** On this page's turn: play the lowest card(s) that will go, else pass. True if it moved. */
async function moveIfUp(p: Page) {
  const play = p.getByRole('button', { name: /^Play/ });
  if (!(await play.isVisible())) return false;
  // "Your turn…": the last play is still landing.
  if ((await p.locator('.lg-prompt').first().textContent())?.endsWith('…')) return false;
  const pass = p.getByRole('button', { name: 'Pass', exact: true });
  const cards = p.locator('.cr-hand button.pc:not(:disabled)');
  const k = await cards.count();
  for (let j = 0; j < Math.min(k, 4); j++) {
    // Cards in a hand overlap (and a picked card rises over its neighbour): click it directly.
    await cards.nth(j).dispatchEvent('click');
    if (await play.isEnabled()) {
      await play.click();
      return true;
    }
  }
  if ((await pass.isVisible()) && (await pass.isEnabled())) {
    await pass.click();
    return true;
  }
  return false;
}

test('President: plays pile up in the middle and a won trick is swept away', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const check = watchErrors(page);
  const code = await createRoom(page, 'Alice');
  const bob = await joinRoom(browser, code, 'Bob');
  const cara = await joinRoom(browser, code, 'Cara');
  const all = [page, bob.page, cara.page];

  await page.locator('.game-card', { hasText: 'President' }).click();
  await page.locator('.lobby-footer').getByRole('button', { name: 'Start' }).click();

  // 52 cards over three: 17 or 18 each; the others' hands are fans of backs.
  await expect.poll(() => page.getByRole('group', { name: 'Your hand' }).locator('.pc').count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(17);
  await expect(page.getByRole('img', { name: /^1[78] cards$/ })).toHaveCount(2);

  // Play until a trick has been won: the pile goes to the discard heap and someone leads again.
  let moves = 0;
  await expect(async () => {
    for (const p of all) if (await moveIfUp(p)) moves++;
    expect(moves).toBeGreaterThanOrEqual(4);
    await expect(page.getByRole('img', { name: /^Discard heap: \d+ cards?$/ })).toHaveCount(1, { timeout: 1500 });
  }).toPass({ timeout: 60_000 });
  await expectNoHorizontalScroll(page);

  await bob.ctx.close();
  await cara.ctx.close();
  check();
});
