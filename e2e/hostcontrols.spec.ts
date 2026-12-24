import { expect, test, type Page } from '@playwright/test';
import { createRoom, expectNoHorizontalScroll, joinRoom, openPanel, personMenu, watchErrors } from './helpers';

const people = (page: Page) => page.getByRole('tab', { name: /People/ }).click();
const settings = (page: Page) => page.getByRole('button', { name: 'Room settings' });
const row = (page: Page, name: string) => page.getByRole('listitem').filter({ hasText: name });

/** Emit a room event on a fresh socket using this page's identity, bypassing the UI. Returns the server's ack. */
async function emitAs(page: Page, code: string, event: string, ...args: unknown[]) {
  const { io } = await import('socket.io-client');
  const [token, name] = await page.evaluate(() => [localStorage.getItem('buddies.token'), localStorage.getItem('buddies.name')]);
  const s = io(new URL(page.url()).origin, { transports: ['websocket'], forceNew: true });
  try {
    await s.emitWithAck('room:join', { code, name, token });
    return await s.timeout(5000).emitWithAck(event, ...args);
  } finally {
    s.close();
  }
}

test('transfer the room: the new host has the controls and the old one stays as co-host', async ({ page, browser }, info) => {
  const check = watchErrors(page);
  const code = await createRoom(page, 'Alice');
  const bob = await joinRoom(browser, code, 'Bob');
  await expect(settings(bob.page)).toHaveCount(0);
  await openPanel(page, info);
  await people(page);
  await personMenu(page, 'Bob', 'Make host');
  await page.getByRole('dialog', { name: 'Make Bob the host?' }).getByRole('button', { name: 'Make host' }).click();
  await expect(row(page, 'Bob').getByLabel('Host', { exact: true })).toBeVisible();
  await expect(row(page, 'Alice').getByLabel('Co-host')).toBeVisible();
  // Alice can't act on the host any more; Bob can act on her.
  await expect(page.getByRole('button', { name: 'Options for Bob' })).toHaveCount(0);
  await people(bob.page);
  await expect(bob.page.getByRole('button', { name: 'Options for Alice' })).toBeVisible();
  await expectNoHorizontalScroll(page);
  await bob.ctx.close();
  check();
});

test('a host who reloads is still the host', async ({ page, browser }) => {
  const code = await createRoom(page, 'Alice');
  const bob = await joinRoom(browser, code, 'Bob');
  await page.reload();
  await expect(page.getByText('You’re the host')).toBeVisible();
  await expect(bob.page.getByText('Waiting for Alice')).toBeVisible();
  await bob.ctx.close();
});

test('a co-host runs the game and moderates members, but not the host', async ({ page, browser }, info) => {
  const code = await createRoom(page, 'Alice');
  const bob = await joinRoom(browser, code, 'Bob');
  const cara = await joinRoom(browser, code, 'Cara');
  // The server refuses a plain member, whatever their client shows.
  const refused = { ok: false, error: 'Only the host or a co-host can do that' };
  expect(await emitAs(bob.page, code, 'room:settings', { locked: true })).toEqual(refused);
  expect(await emitAs(bob.page, code, 'room:close')).toEqual(refused);

  await openPanel(page, info);
  await people(page);
  await personMenu(page, 'Bob', 'Make co-host');
  await expect(bob.page.getByText('You’re a co-host')).toBeVisible();
  expect(await emitAs(bob.page, code, 'room:cohost', { playerId: 'x', on: true })).toEqual({ ok: false, error: 'Only the host can do that' });

  // Three people are here, so the "fits" filter hides two-player games.
  await bob.page.getByRole('button', { name: 'Show all games' }).click();
  await bob.page.getByRole('button', { name: /Tic-tac-toe/i }).first().click();
  await bob.page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(bob.page.getByRole('button', { name: 'Back to lobby' })).toBeVisible();
  await expect(cara.page.getByText('Spectating')).toBeVisible();

  await people(bob.page);
  await expect(bob.page.getByRole('button', { name: 'Options for Alice' })).toHaveCount(0);
  await personMenu(bob.page, 'Cara', 'Mute chat');
  await expect(cara.page.getByPlaceholder('A host muted your chat')).toBeDisabled();
  await personMenu(bob.page, 'Cara', 'Unmute chat');
  await expect(cara.page.getByPlaceholder('Message')).toBeEnabled();

  await settings(bob.page).click();
  await bob.page.getByText('Hosts only', { exact: true }).click();
  await expect(cara.page.getByPlaceholder('Only hosts can chat right now')).toBeDisabled();

  // Removing a player from this game would end it, and the dialog says so (the host removes the co-host).
  await personMenu(page, 'Bob', 'Remove');
  const dialog = page.getByRole('dialog', { name: 'Remove Bob?' });
  await expect(dialog).toContainText('this ends the current game');
  await dialog.getByRole('button', { name: 'Remove' }).click();
  await expect(bob.page.getByRole('heading', { name: 'You were removed from the room' })).toBeVisible();
  await expect(cara.page.getByRole('heading', { name: 'Pick a game' })).toBeVisible();
  await bob.ctx.close();
  await cara.ctx.close();
});

test('a blocked person can’t come back until unblocked', async ({ page, browser }, info) => {
  const code = await createRoom(page, 'Alice');
  const bob = await joinRoom(browser, code, 'Bob');
  await openPanel(page, info);
  await people(page);
  await personMenu(page, 'Bob', 'Remove and block');
  await page.getByRole('dialog', { name: 'Remove and block Bob?' }).getByRole('button', { name: 'Remove and block' }).click();
  await expect(bob.page.getByRole('heading', { name: 'You were removed and blocked' })).toBeVisible();
  await bob.page.reload();
  await expect(bob.page.getByRole('heading', { name: 'You’ve been blocked from this room' })).toBeVisible();

  if (await page.getByRole('button', { name: 'Close', exact: true }).isVisible()) await page.getByRole('button', { name: 'Close', exact: true }).click();
  await settings(page).click();
  await page.getByRole('button', { name: 'Unblock Bob' }).click();
  await expect(page.getByText('Nobody is blocked.')).toBeVisible();
  await bob.page.reload();
  await expect(bob.page.getByRole('heading', { name: 'Pick a game' })).toBeVisible();
  await bob.ctx.close();
});

test('a locked room keeps newcomers out but lets members back in', async ({ page, browser }) => {
  const code = await createRoom(page, 'Alice');
  const bob = await joinRoom(browser, code, 'Bob');
  await settings(page).click();
  await page.getByText('Lock room').locator('xpath=../..').locator('.mantine-Switch-track').click();
  await expect(page.getByRole('switch', { name: 'Lock room' })).toBeChecked();
  await expect(bob.page.getByLabel('Room is locked')).toBeVisible();
  await expectNoHorizontalScroll(page);

  const ctx = await browser.newContext();
  const cara = await ctx.newPage();
  await cara.goto(`/r/${code}`);
  await cara.getByLabel('Your nickname').fill('Cara');
  await cara.getByRole('button', { name: 'Join' }).click();
  await expect(cara.getByRole('heading', { name: 'This room is locked' })).toBeVisible();
  await bob.page.reload();
  await expect(bob.page.getByRole('heading', { name: 'Pick a game' })).toBeVisible();

  await page.locator('.rs-row .mantine-Switch-track').click();
  await expect(bob.page.getByLabel('Room is locked')).toHaveCount(0);
  await cara.getByRole('button', { name: 'Try again' }).click();
  await expect(cara.getByRole('heading', { name: 'Pick a game' })).toBeVisible();
  await ctx.close();
  await bob.ctx.close();
});

test('closing the room ends it for everyone', async ({ page, browser }) => {
  const code = await createRoom(page, 'Alice');
  const bob = await joinRoom(browser, code, 'Bob');
  await settings(page).click();
  await page.getByRole('button', { name: 'Close room' }).click();
  await page.getByRole('dialog', { name: 'Close this room?' }).getByRole('button', { name: 'Close room' }).click();
  for (const p of [page, bob.page]) await expect(p.getByRole('heading', { name: 'This room was closed' })).toBeVisible();
  await bob.page.reload();
  await expect(bob.page.getByRole('heading', { name: 'Room not found' })).toBeVisible();
  await bob.ctx.close();
});

test('after closing a room, a new one opens normally', async ({ page }) => {
  const code = await createRoom(page, 'Alice');
  await settings(page).click();
  await page.getByRole('button', { name: 'Close room' }).click();
  await page.getByRole('dialog', { name: 'Close this room?' }).getByRole('button', { name: 'Close room' }).click();
  await expect(page.getByRole('heading', { name: 'This room was closed' })).toBeVisible();
  // Through the page's own navigation: a reload would hide a stale "closed" state.
  await page.getByRole('button', { name: 'Home' }).click();
  await page.getByRole('button', { name: 'Create a room' }).click();
  await expect(page.getByRole('heading', { name: 'Pick a game' })).toBeVisible();
  expect(page.url()).not.toContain(code);
});

test('Escape closes only the top layer: menu, dialog, then the drawer', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'phone', 'the panel is a drawer on phones only');
  const code = await createRoom(page, 'Alice');
  const bob = await joinRoom(browser, code, 'Bob');
  await openPanel(page, info);
  await people(page);
  const drawer = page.locator('.room.drawer-open');
  await page.getByRole('button', { name: 'Options for Bob' }).click();
  // The menu takes the key once focus has moved into it.
  await expect(page.locator('[role="menu"]:focus-within')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(drawer).toHaveCount(1);
  await personMenu(page, 'Bob', 'Remove');
  await expect(page.getByRole('dialog', { name: 'Remove Bob?' })).toBeVisible();
  await page.keyboard.press('Escape');
  // Until it has faded out (its title goes first), the dialog is still the top layer.
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(drawer).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await bob.ctx.close();
});

test('removing a Nightfall player warns the same way whatever their role', async ({ page, browser }, info) => {
  test.skip(info.project.name === 'phone', 'same dialog at every size');
  test.setTimeout(90_000);
  const code = await createRoom(page, 'Alice');
  const others = [];
  for (const n of ['Bob', 'Cara', 'Dan', 'Eve', 'Finn']) others.push({ n, ...(await joinRoom(browser, code, n)) });
  await page.locator('.game-card', { hasText: 'Shade' }).first().click();
  await page.locator('.lobby-footer').getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('button', { name: 'Back to lobby' })).toBeVisible();
  // Their seats are kept; six open Nightfall pages would only slow the run down.
  for (const o of others) await o.ctx.close();
  await people(page);
  const said = new Set<string>();
  for (const { n } of others) {
    await personMenu(page, n, 'Remove');
    const dialog = page.getByRole('dialog', { name: `Remove ${n}?` });
    await expect(dialog).toContainText('This may end the current game.');
    said.add((await dialog.innerText()).replaceAll(n, 'X'));
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
  }
  expect(said.size).toBe(1);
});
