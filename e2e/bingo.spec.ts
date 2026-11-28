import { expect, test } from '@playwright/test';
import { createRoom, expectNoHorizontalScroll, watchErrors } from './helpers';

test('solo bingo with the host calling and auto-daub: false claim locks out, a line wins', async ({ page }) => {
  test.setTimeout(90_000);
  const check = watchErrors(page);
  await createRoom(page, 'Alice');
  await page.locator('.game-card', { hasText: 'Bingo' }).click();
  await page.getByLabel('Caller').selectOption('host');
  await page.getByLabel('Auto-daub').selectOption('on');
  await page.locator('.lobby-footer').getByRole('button', { name: 'Start' }).click();
  await expect(page.locator('.bg-card')).toHaveCount(1);

  const call = page.getByRole('button', { name: /Call next ball/ });
  await expect(call).toBeVisible({ timeout: 10_000 });

  // One ball can't make a line: a false claim locks you out.
  await page.getByRole('button', { name: 'BINGO!' }).click();
  await expect(page.getByText(/Locked out/)).toBeVisible();

  const hasLine = () =>
    page.evaluate(() => {
      const on = [...document.querySelectorAll('.bg-card .bg-cell')].map((b) => b.classList.contains('on'));
      const lines: number[][] = [];
      for (let r = 0; r < 5; r++) lines.push([0, 1, 2, 3, 4].map((x) => r * 5 + x));
      for (let c = 0; c < 5; c++) lines.push([0, 1, 2, 3, 4].map((r) => r * 5 + c));
      lines.push([0, 6, 12, 18, 24], [4, 8, 12, 16, 20]);
      return lines.some((l) => l.every((i) => on[i]));
    });
  let n = 1;
  while (!(await hasLine())) {
    await call.click();
    n++;
    await expect(page.getByText(`Ball ${n} of 75`)).toBeVisible();
  }
  await expect(page.getByRole('button', { name: 'BINGO!' })).toBeEnabled({ timeout: 10_000 });
  await page.getByRole('button', { name: 'BINGO!' }).click();
  await expect(page.getByText('You have bingo!')).toBeVisible();
  await expect(page.locator('.bg-winners')).toBeVisible({ timeout: 10_000 });
  await expectNoHorizontalScroll(page);
  check();
});
