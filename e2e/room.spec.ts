import { expect, test } from '@playwright/test';
import { createRoom, expectNoHorizontalScroll, isPhone, joinRoom, openPanel, watchErrors } from './helpers';

test('two players chat, see each other, rename and kick', async ({ page, browser }, info) => {
  const check = watchErrors(page);
  const code = await createRoom(page, 'Alice');
  const bob = await joinRoom(browser, code, 'Bob');

  // Chat both ways (Bob is on desktop size).
  await openPanel(page, info);
  await bob.page.getByLabel('Chat message').fill('hello from bob');
  await bob.page.getByLabel('Chat message').press('Enter');
  await expect(page.getByText('hello from bob')).toBeVisible();
  await page.getByLabel('Chat message').fill('hi bob 👋');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(bob.page.getByText('hi bob 👋')).toBeVisible();

  // People tab: both present, Alice is host and can rename herself.
  await page.getByRole('tab', { name: /People/ }).click();
  await expect(page.getByText('Bob', { exact: true })).toBeVisible();
  await page.getByTitle('Change your nickname').click();
  const rename = page.getByLabel('Your nickname');
  await rename.fill('Alicia');
  await rename.press('Enter');
  await bob.page.getByRole('tab', { name: /People/ }).click();
  await expect(bob.page.getByText('Alicia', { exact: true })).toBeVisible();

  // Kick goes through the themed confirm dialog; cancel first, then confirm.
  await page.getByRole('button', { name: 'Remove Bob' }).click();
  const dialog = page.getByRole('dialog', { name: 'Remove Bob?' });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: 'Remove Bob' }).click();
  await page.getByRole('dialog', { name: 'Remove Bob?' }).getByRole('button', { name: 'Remove' }).click();
  await expect(bob.page.getByRole('heading', { name: 'You were removed from the room' })).toBeVisible();
  await bob.ctx.close();
  check();
});

test('invite button copies the room link', async ({ page, context }, info) => {
  test.skip(isPhone(info), 'phones use the native share sheet');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const code = await createRoom(page, 'Alice');
  await page.getByRole('button', { name: /Invite/ }).click();
  await expect(page.getByText('Copied')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(new RegExp(`/r/${code}$`));
});

test('side panel collapses on desktop and is a drawer on phones, with an unread badge', async ({ page, browser }, info) => {
  const code = await createRoom(page, 'Alice');
  const bob = await joinRoom(browser, code, 'Bob');
  if (isPhone(info)) {
    await expect(page.getByRole('complementary', { name: 'Players and chat' })).not.toBeInViewport();
  } else {
    await expect(page.getByLabel('Chat message')).toBeVisible();
    await page.getByRole('button', { name: /Hide players and chat/ }).click();
    await expect(page.getByLabel('Chat message')).toBeHidden();
  }
  await bob.page.getByLabel('Chat message').fill('ping');
  await bob.page.getByLabel('Chat message').press('Enter');
  await expect(page.getByRole('button', { name: /Show players and chat \(1 unread\)/ })).toBeVisible();
  await page.getByRole('button', { name: /Show players and chat/ }).click();
  await expect(page.getByText('ping')).toBeVisible();
  await expectNoHorizontalScroll(page);
  await bob.ctx.close();
});

test('joining by link asks for a nickname first', async ({ page, browser }) => {
  const code = await createRoom(page, 'Alice');
  const ctx = await browser.newContext();
  const guest = await ctx.newPage();
  await guest.goto(`/r/${code}`);
  await expect(guest.getByRole('heading', { name: `Joining room ${code}` })).toBeVisible();
  await guest.getByRole('button', { name: 'Join' }).click();
  await expect(guest.getByText('Pick a nickname first')).toBeVisible();
  await ctx.close();
});
