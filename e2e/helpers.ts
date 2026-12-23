import { devices, expect, type Browser, type Page, type TestInfo } from '@playwright/test';

/** The owner's account on the e2e server that has accounts (see playwright.config.ts). */
export const OWNER = { username: 'harper', password: 'owner-password' };
export const ACCOUNTS_URL = `http://localhost:${Number(process.env.E2E_PORT ?? 3250) + 1}`;

/** The one with accounts and voice calls, and the fake SFU behind it (see sfu/). The keys are made up. */
export const CALLS_URL = `http://localhost:${Number(process.env.E2E_PORT ?? 3250) + 2}`;
const FAKE_SFU_URL = `http://127.0.0.1:${Number(process.env.E2E_PORT ?? 3250) + 3}`;
export const FAKE_SFU = {
  url: FAKE_SFU_URL,
  env: { FAKE_SFU_URL, CF_SFU_APP_ID: 'test-app', CF_SFU_APP_SECRET: 'test-app-secret', CF_TURN_KEY_ID: 'test-turn', CF_TURN_API_TOKEN: 'test-turn-token' },
};

/** Fails the test on any uncaught page error or console error (React warnings included). */
export function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  return () => expect(errors, errors.join('\n')).toEqual([]);
}

export const isPhone = (info: TestInfo) => info.project.name === 'phone';

/** Create a room from the home page as `name`; returns the room code. */
export async function createRoom(page: Page, name: string): Promise<string> {
  await page.goto('/');
  await page.getByLabel('Your nickname').fill(name);
  await page.getByRole('button', { name: 'Create a room' }).click();
  await page.waitForURL(/\/r\/[A-Z0-9]{4}$/);
  await expect(page.getByRole('heading', { name: /Pick a game/ })).toBeVisible();
  return page.url().split('/').pop()!;
}

/** Join an existing room in a fresh browser context as `name` (a desktop browser unless `phone`). */
export async function joinRoom(browser: Browser, code: string, name: string, phone = false, baseURL?: string) {
  // Explicit device either way: newContext() otherwise inherits the project's device (phone project → phone guest).
  const ctx = await browser.newContext({ ...(phone ? devices['Pixel 7'] : devices['Desktop Chrome']), ...(baseURL && { baseURL }) });
  const page = await ctx.newPage();
  await page.goto(`/r/${code}`);
  await page.getByLabel('Your nickname').fill(name);
  await page.getByRole('button', { name: 'Join' }).click();
  await expect(page.getByRole('heading', { name: /Pick a game/ })).toBeVisible();
  return { ctx, page };
}

/** Open the chat/people panel if it is a drawer at this width (phones), no-op on desktop. */
export async function openPanel(page: Page, info: TestInfo) {
  if (isPhone(info)) await page.getByRole('button', { name: /Show players and chat/ }).click();
}

/** Pick an action from someone's ⋯ menu (the People tab must be open). */
export async function personMenu(page: Page, name: string, action: string) {
  await page.getByRole('button', { name: `Options for ${name}`, exact: true }).click();
  await page.getByRole('menuitem', { name: action, exact: true }).click();
}

/** The page has no horizontal scrolling. */
export async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}
