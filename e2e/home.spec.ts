import { expect, test } from '@playwright/test';
import { createRoom, expectNoHorizontalScroll, watchErrors } from './helpers';

test('home renders in the dark copper theme without errors', async ({ page }) => {
  const check = watchErrors(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Little games for you and your people/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Games', exact: true })).toBeVisible();
  // Dark-only: canvas is --bg, primary button is copper with near-black text.
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(11, 12, 15)');
  const cta = page.getByRole('button', { name: 'Create a room' });
  expect(await cta.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(198, 107, 61)');
  await expectNoHorizontalScroll(page);
  check();
});

test('creating a room needs a nickname', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Your nickname').fill('');
  await page.getByRole('button', { name: 'Create a room' }).click();
  await expect(page.getByText('Pick a nickname first')).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
});

test('join validates and uppercases the room code', async ({ page }) => {
  await page.goto('/');
  const code = page.getByLabel('Room code');
  await code.fill('ab');
  await expect(code).toHaveValue('AB');
  await page.getByRole('button', { name: 'Join' }).click();
  await expect(page.getByText('Room codes are 4 characters')).toBeVisible();
});

test('an unknown room shows an error with a way home', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Your nickname').fill('Zed');
  await page.getByLabel('Room code').fill('ZZZZ');
  await page.getByRole('button', { name: 'Join' }).click();
  await expect(page.getByText(/may have expired/)).toBeVisible();
  await page.getByRole('button', { name: 'Home' }).click();
  await expect(page).toHaveURL(/\/$/);
});

test('closing the room page and coming back home offers to rejoin it', async ({ page }) => {
  const code = await createRoom(page, 'Alice');
  // Not "Leave" (that removes you, and an empty room closes): just navigate away, like closing the tab.
  await page.goto('/');
  await expect(page.getByText(`Rejoin room ${code}`)).toBeVisible();
});

test('leaving the room takes you home', async ({ page }) => {
  await createRoom(page, 'Alice');
  await page.getByRole('button', { name: 'Leave room' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { name: /Little games/ })).toBeVisible();
});
