import { expect, test, type Page } from '@playwright/test';
import { createRoom, expectNoHorizontalScroll, joinRoom, watchErrors } from './helpers';

/** The one page (waiting a while) on which `find` is visible. */
async function onePage(pages: Page[], find: (p: Page) => ReturnType<Page['getByText']>) {
  let hit: Page | undefined;
  await expect
    .poll(async () => {
      const seen = [];
      for (const p of pages) if (await find(p).isVisible()) seen.push(p);
      hit = seen[0];
      return seen.length;
    }, { timeout: 10_000 })
    .toBe(1);
  return hit!;
}

test('Codewords: four players pick teams, a clue is given and a card turned over', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const check = watchErrors(page);
  const code = await createRoom(page, 'Alice');
  const others = [];
  for (const name of ['Bob', 'Cara', 'Dan']) others.push(await joinRoom(browser, code, name));
  const pages: Page[] = [page, ...others.map((o) => o.page)];

  await page.locator('.game-card', { hasText: 'Codewords' }).click();
  await page.locator('.lobby-footer').getByRole('button', { name: 'Start' }).click();

  // Team setup: two teams of two with a clue-giver each, then the host deals.
  await expect(page.getByText('Pick your teams')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('listitem').filter({ hasText: 'clues' })).toHaveCount(2);
  await page.getByRole('button', { name: 'Deal the words' }).click();
  await expect(page.getByRole('group', { name: 'Cards' }).getByRole('button')).toHaveCount(25);

  // Whoever gives the first clue sees the key; the others don't.
  const giver = await onePage(pages, (p) => p.getByText(/^Your turn to give a clue/));
  await expect(giver.locator('.cw-card.keyed')).toHaveCount(25);
  await giver.getByRole('textbox', { name: 'Clue word' }).fill('Galaxy');
  // 'Galaxy' could be on the board; then use another word.
  const board = await giver.getByRole('group', { name: 'Cards' }).innerText();
  if (/galaxy/i.test(board)) await giver.getByRole('textbox', { name: 'Clue word' }).fill('Zzyzx');
  await giver.getByRole('radio', { name: '2' }).click();
  await giver.getByRole('button', { name: 'Give clue' }).click();

  // The giver's teammate guesses: mark a card, then turn it over.
  const guesser = await onePage(pages, (p) => p.getByText('Tap a card to mark it, tap again to turn it over'));
  await expect(guesser.locator('.cw-card.keyed')).toHaveCount(0);
  const first = guesser.locator('.cw-card.can').first();
  await first.click();
  await expect(guesser.locator('.cw-card.marked')).toHaveCount(1);
  await guesser.locator('.cw-card.marked').click();
  for (const p of pages) await expect(p.locator('.cw-card.shown')).toHaveCount(1);
  await expect(page.locator('.cw-log')).toBeVisible();
  await expectNoHorizontalScroll(page);

  for (const o of others) await o.ctx.close();
  check();
});
