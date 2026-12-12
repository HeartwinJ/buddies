import { expect, test, type Page } from '@playwright/test';
import { createRoom, expectNoHorizontalScroll, joinRoom, watchErrors } from './helpers';

const roleOf = async (page: Page) => (await page.locator('.nf-role-front .nf-role-name').textContent())?.trim();

test('Nightfall: the intro plays and can be skipped, the night picks and the vote happen in the square', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const check = watchErrors(page);
  const code = await createRoom(page, 'Alice');
  const guests = [];
  for (const name of ['Bob', 'Cara', 'Dan', 'Eve']) guests.push(await joinRoom(browser, code, name));
  const pages: Record<string, Page> = { Alice: page, ...Object.fromEntries(guests.map((g, i) => [['Bob', 'Cara', 'Dan', 'Eve'][i], g.page])) };

  await page.locator('.game-card', { hasText: 'Nightfall' }).click();
  await page.getByLabel('Stargazer').selectOption('off');
  await page.getByLabel('Warden').selectOption('off');
  await page.locator('.lobby-footer').getByRole('button', { name: 'Start' }).click();

  // The opening cutscene plays for everyone; a tap skips it on your own screen only.
  const intro = page.getByRole('button', { name: /Welcome to Hollowmere\. Tap to skip\./ });
  await expect(intro).toBeVisible({ timeout: 15_000 });
  await intro.click();
  await expect(page.getByRole('button', { name: 'Peek at your role' })).toBeVisible();
  await expect(page.getByRole('region', { name: /Hollowmere · 5 of 5 standing/ })).toBeVisible();

  // Wait for everyone's intro to finish, then find the lone Shade.
  for (const p of Object.values(pages)) await expect(p.locator('.nf-role-front')).toBeAttached({ timeout: 15_000 });
  const roles: Record<string, string | undefined> = {};
  for (const [name, p] of Object.entries(pages)) roles[name] = await roleOf(p);
  const shade = Object.keys(roles).find((n) => roles[n] === 'Shade')!;
  expect(shade).toBeTruthy();
  const prey = Object.keys(roles).find((n) => n !== shade && n !== 'Alice')!;

  await page.getByRole('button', { name: 'Begin the night' }).click();
  const sp = pages[shade];
  // The night cutscene bridges the phases; skip it, then pick prey by tapping their seat.
  await sp.getByRole('button', { name: /Night falls on Hollowmere\. Tap to skip\./ }).click({ timeout: 15_000 });
  await sp.getByRole('button', { name: `Take ${prey} tonight` }).click();

  // Dawn: everyone sees who was taken.
  await expect(page.getByText(`${prey} was taken in the night`).first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Start the vote' }).click({ timeout: 15_000 });
  await page.getByRole('button', { name: /The village gathers\. Tap to skip\./ }).click({ timeout: 15_000 });

  const target = shade === 'Alice' ? Object.keys(roles).find((n) => n !== 'Alice' && n !== prey)! : shade;
  await page.getByRole('button', { name: `Vote to banish ${target}` }).click();
  await expect(page.getByText(`You voted to banish ${target}`)).toBeVisible();
  await page.getByRole('button', { name: 'Spare everyone' }).click();
  await expect(page.getByText('You voted to spare everyone')).toBeVisible();
  await expectNoHorizontalScroll(page);

  for (const g of guests) await g.ctx.close();
  check();
});
