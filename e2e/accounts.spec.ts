import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { ACCOUNTS_URL, OWNER, createRoom, expectNoHorizontalScroll, isPhone, joinRoom, openPanel, watchErrors } from './helpers';

// The server with accounts keeps its database between runs, so every test makes its own people.
const unique = (name: string) => `${name}-${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
const PASSWORD = 'a-good-password';

async function signIn(page: Page, username: string, password: string) {
  await page.getByRole('button', { name: 'Sign in' }).click();
  const dialog = page.getByRole('dialog', { name: 'Sign in' });
  await dialog.getByLabel('Username').fill(username);
  await dialog.getByLabel('Password', { exact: true }).fill(password);
  await dialog.getByRole('button', { name: 'Sign in' }).click();
}
const accountButton = (page: Page, username: string) => page.getByRole('button', { name: `Account: ${username}` });

/** The API as this page's browser would call it: with its cookies, whatever the UI shows. */
const api = (page: Page, method: string, path: string, body?: object) =>
  page.evaluate(
    async ([method, path, body]) => {
      const res = await fetch(`/api${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
      return { status: res.status, body: await res.json() };
    },
    [method, path, body] as const,
  );

async function newPage(browser: Browser, info: { project: { use: object } }): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ ...info.project.use, baseURL: ACCOUNTS_URL });
  const page = await ctx.newPage();
  await page.goto('/');
  return { ctx, page };
}
/** The owner, signed in, in a browser of their own. */
async function owner(browser: Browser, info: { project: { use: object } }) {
  const o = await newPage(browser, info);
  expect((await api(o.page, 'POST', '/login', OWNER)).status).toBe(200);
  return o;
}
/** Make an account through an invite, signed in on `page`. */
async function member(ownerPage: Page, page: Page, name: string) {
  const username = unique(name);
  const { body } = await api(ownerPage, 'POST', '/admin/invites', {});
  expect((await api(page, 'POST', '/invites/accept', { token: body.token, username, password: PASSWORD })).status).toBe(200);
  await page.reload();
  return username;
}
async function personMenu(page: Page, username: string, action: string) {
  await page.getByLabel('Search accounts').fill(username);
  await page.getByRole('button', { name: `Options for ${username}` }).click();
  await page.getByRole('menuitem', { name: action, exact: true }).click();
}

test.describe('with accounts', () => {
  test.use({ baseURL: ACCOUNTS_URL });

  test('the owner signs in, after a wrong password, and finds the admin page', async ({ page }) => {
    await page.goto('/');
    await signIn(page, OWNER.username, 'not-the-password');
    const dialog = page.getByRole('dialog', { name: 'Sign in' });
    await expect(dialog.getByRole('alert')).toHaveText('Wrong username or password.');
    await dialog.getByLabel('Password', { exact: true }).fill(OWNER.password);
    await dialog.getByRole('button', { name: 'Sign in' }).click();
    await expect(dialog).toHaveCount(0);
    // The empty nickname is filled in from the username.
    await expect(page.getByLabel('Your nickname')).toHaveValue(OWNER.username);

    await accountButton(page, OWNER.username).click();
    await page.getByRole('menuitem', { name: 'Admin' }).click();
    await expect(page.getByRole('list', { name: 'Accounts' })).toContainText(OWNER.username);
    await expectNoHorizontalScroll(page);
    await page.getByRole('tab', { name: 'Activity' }).click();
    await expect(page.getByText(`Wrong password for ${OWNER.username}`).first()).toBeVisible();
    await expectNoHorizontalScroll(page);
    // The session cookie is out of reach of scripts, and lasts over a reload.
    expect(await page.evaluate(() => document.cookie)).toBe('');
    await page.reload();
    await expect(page.getByRole('tab', { name: 'Activity' })).toHaveAttribute('aria-selected', 'true');
  });

  test('the owner opens sign-up, someone joins without an invite, and it closes again', async ({ page, browser }, info) => {
    // The switch is the whole server's, so only one project may flip it at a time.
    test.skip(isPhone(info), 'covered on desktop');
    const check = watchErrors(page);
    const o = await owner(browser, info);
    await o.page.goto('/admin');
    const toggle = o.page.getByRole('switch', { name: 'Open sign-up' });
    await expect(toggle).toBeEnabled();
    await expect(toggle).not.toBeChecked();
    await page.goto('/');
    try {
      await toggle.click();
      await expect(toggle).toBeChecked();

      // This page was loaded before.
      const username = unique('joe');
      await page.getByRole('button', { name: 'Sign in' }).click();
      await page.getByRole('button', { name: 'Create an account' }).click();
      const dialog = page.getByRole('dialog', { name: 'Create account' });
      await dialog.getByLabel('Username').fill(username);
      await dialog.getByLabel('Password', { exact: true }).fill(PASSWORD);
      await dialog.getByLabel('Password again').fill(PASSWORD);
      await dialog.getByRole('button', { name: 'Create account' }).click();
      await expect(accountButton(page, username)).toBeVisible();
      check();

      await expect(toggle).toBeEnabled();
      await toggle.click();
      await expect(toggle).not.toBeChecked();
      const late = await newPage(browser, info);
      expect(await api(late.page, 'POST', '/signup', { username: unique('late'), password: PASSWORD })).toMatchObject({ status: 403, body: { error: 'signups_closed' } });
      await late.ctx.close();
    } finally {
      await api(o.page, 'PATCH', '/admin/settings', { signUps: false });
    }
    await o.ctx.close();
  });

  test('the owner asks a guest in the room to create an account, and they keep their seat', async ({ browser }, info) => {
    const o = await owner(browser, info);
    const code = await createRoom(o.page, 'Harper');
    const guest = await joinRoom(browser, code, unique('Pat'), isPhone(info), ACCOUNTS_URL);
    const check = watchErrors(guest.page);
    await openPanel(o.page, info);
    await o.page.getByRole('tab', { name: /People/ }).click();
    const button = o.page.getByRole('button', { name: /^Invite Pat.* to create an account$/ });
    await button.click();
    const dialog = guest.page.getByRole('dialog', { name: 'Create an account?' });
    await expect(dialog.getByLabel('Username')).toHaveValue(/^Pat-/);
    await expectNoHorizontalScroll(guest.page);
    await dialog.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await dialog.getByLabel('Password again').fill(PASSWORD);
    await dialog.getByRole('button', { name: 'Create account' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(button).toHaveCount(0);
    await expect(guest.page).toHaveURL(new RegExp(`/r/${code}$`));
    await openPanel(guest.page, info);
    await guest.page.getByRole('tab', { name: /People/ }).click();
    await expect(guest.page.getByText('Signed in as')).toBeVisible();
    // They aren't told who has an account.
    await expect(guest.page.getByRole('button', { name: /to create an account/ })).toHaveCount(0);
    check();
    await guest.ctx.close();
    await o.ctx.close();
  });

  test('an invite link makes an account, once', async ({ page, browser }, info) => {
    const check = watchErrors(page);
    const o = await owner(browser, info);
    const username = unique('sam');
    await o.page.goto('/admin');
    await o.page.getByLabel('Who’s it for?').fill(username);
    await o.page.getByRole('button', { name: 'Make an invite link' }).click();
    const link = await o.page.getByRole('textbox', { name: 'Invite link' }).inputValue();
    await o.page.getByRole('button', { name: 'Done' }).click();

    // The secret never gets as far as the server's (or a proxy's) log of addresses.
    const urls: string[] = [];
    page.on('request', (r) => urls.push(r.url()));
    const answer = await page.goto(link);
    expect(answer!.headers()).toMatchObject({ 'referrer-policy': 'no-referrer', 'content-security-policy': "frame-ancestors 'none'" });
    await page.getByLabel('Username').fill(username);
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByLabel('Password again').fill(PASSWORD);
    await expectNoHorizontalScroll(page);
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(accountButton(page, username)).toBeVisible();
    await expect(page).toHaveURL(`${ACCOUNTS_URL}/`);
    const token = link.split('#')[1];
    expect(token).toBeTruthy();
    // Playwright shows the page's own address with its fragment, which isn't sent.
    expect(urls.filter((u) => u.split('#')[0].includes(token))).toEqual([]);
    check();

    await page.goto(link);
    await expect(page.getByRole('heading', { name: 'This link was already used' })).toBeVisible();
    await o.ctx.close();
  });

  test('disabling someone in a room makes them a guest at once; they keep playing', async ({ page, browser }, info) => {
    const o = await owner(browser, info);
    await page.goto('/');
    const username = await member(o.page, page, 'dis');
    const code = await createRoom(page, 'Dana');
    await openPanel(page, info);
    await page.getByRole('tab', { name: /People/ }).click();
    await expect(accountButton(page, username)).toBeVisible();

    await o.page.goto('/admin');
    await personMenu(o.page, username, 'Disable');
    await o.page.getByRole('dialog', { name: `Disable ${username}?` }).getByRole('button', { name: 'Disable' }).click();
    await expect(o.page.getByText(`${username} is disabled`)).toBeVisible();

    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/r/${code}$`));
    // Still there, and still the host.
    await expect(page.getByRole('listitem').filter({ hasText: 'Dana' }).getByLabel('Host', { exact: true })).toBeVisible();
    await signIn(page, username, PASSWORD);
    await expect(page.getByRole('alert')).toContainText('disabled');
    await o.ctx.close();
  });

  test('signing out in one tab doesn’t reopen dialogs in another', async ({ page, context, browser }, info) => {
    const o = await owner(browser, info);
    const other = await newPage(browser, info);
    const username = await member(o.page, other.page, 'tabs');
    await page.goto('/');
    const second = await context.newPage();
    await second.goto('/');
    await second.getByRole('button', { name: 'Sign in' }).click();
    await expect(second.getByRole('dialog')).toBeVisible();
    await signIn(page, username, PASSWORD);
    await expect(accountButton(second, username)).toBeVisible();
    await expect(second.getByRole('dialog')).toHaveCount(0);
    await accountButton(page, username).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(second.getByRole('button', { name: 'Sign in' })).toBeVisible();
    await expect(second.getByRole('dialog')).toHaveCount(0);
    await o.ctx.close();
    await other.ctx.close();
  });

  test('a reset link sets a new password', async ({ page, browser }, info) => {
    const o = await owner(browser, info);
    await page.goto('/');
    const username = await member(o.page, page, 'res');
    await o.page.goto('/admin');
    await personMenu(o.page, username, 'Password reset link');
    const link = await o.page.getByRole('textbox', { name: `Password reset for ${username}` }).inputValue();

    await page.goto(link);
    await page.getByLabel('Password', { exact: true }).fill('another-password');
    await page.getByLabel('Password again').fill('another-password');
    await page.getByRole('button', { name: 'Change password' }).click();
    await expect(page.getByRole('heading', { name: 'Password changed' })).toBeVisible();
    expect((await api(page, 'POST', '/login', { username, password: PASSWORD })).status).toBe(401);
    await signIn(page, username, 'another-password');
    await expect(accountButton(page, username)).toBeVisible();
    await o.ctx.close();
  });

  test('signing in and out in a room keeps your place', async ({ page, browser }, info) => {
    const o = await owner(browser, info);
    const other = await newPage(browser, info);
    const username = await member(o.page, other.page, 'keep');
    await createRoom(page, 'Kim');
    await openPanel(page, info);
    await page.getByRole('tab', { name: /People/ }).click();
    await signIn(page, username, PASSWORD);
    // It has a "Sign in" button too, for as long as it takes to close.
    await expect(page.getByRole('dialog', { name: 'Sign in' })).toHaveCount(0);
    await accountButton(page, username).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
    // The nickname they chose stays, and nobody left or joined on the way.
    const me = page.getByRole('listitem').filter({ hasText: 'Kim' });
    await expect(me.getByLabel('Host', { exact: true })).toBeVisible();
    await page.getByRole('tab', { name: /Chat/ }).click();
    await expect(page.getByText(/Kim (left|disconnected)/)).toHaveCount(0);
    await o.ctx.close();
    await other.ctx.close();
  });

  test('guests and members are refused by the admin page and its routes', async ({ page, browser }, info) => {
    const o = await owner(browser, info);
    await page.goto('/admin');
    await expect(page.getByRole('heading', { name: 'This page is for the owner' })).toBeVisible();
    const tryAll = async (status: number) => {
      for (const [method, path] of [
        ['GET', '/admin/users'],
        ['PATCH', '/admin/users/owner'],
        ['DELETE', '/admin/users/owner'],
        ['POST', '/admin/users/owner/reset'],
        ['POST', '/admin/users/owner/sign-out'],
        ['GET', '/admin/invites'],
        ['POST', '/admin/invites'],
        ['DELETE', '/admin/invites/1'],
        ['GET', '/admin/activity'],
      ])
        expect((await api(page, method, path)).status, `${method} ${path}`).toBe(status);
    };
    await tryAll(401);
    const username = await member(o.page, page, 'mem');
    await expect(page.getByRole('heading', { name: 'This page is for the owner' })).toBeVisible();
    await tryAll(403);
    await page.goto('/');
    await accountButton(page, username).click();
    await expect(page.getByRole('menuitem', { name: 'Your account' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Admin' })).toHaveCount(0);
    await o.ctx.close();
  });

  test('guests create, join and play without being asked for anything', async ({ page, browser }) => {
    await guestsPlay(page, browser, ACCOUNTS_URL);
  });
});

test('without accounts there is no sign-in, and guests play the same', async ({ page, browser, baseURL }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Create a room' })).toBeVisible();
  expect((await api(page, 'GET', '/session')).body).toEqual({ accounts: false, signUps: false, user: null });
  await expect(page.getByRole('button', { name: 'Sign in' })).toHaveCount(0);
  expect((await api(page, 'POST', '/login', OWNER)).status).toBe(404);
  expect((await api(page, 'GET', '/admin/users')).status).toBe(404);
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'This page is for the owner' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in' })).toHaveCount(0);
  await guestsPlay(page, browser, baseURL!);
});

async function guestsPlay(page: Page, browser: Browser, origin: string) {
  const check = watchErrors(page);
  const code = await createRoom(page, 'Alice');
  const bob = await joinRoom(browser, code, 'Bob', false, origin);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.locator('.game-card', { hasText: 'Tic-tac-toe' }).click();
  await page.locator('.lobby-footer').getByRole('button', { name: 'Start' }).click();
  for (const p of [page, bob.page]) await expect(p.getByRole('grid', { name: 'Tic-tac-toe board' })).toBeVisible();
  await expect(page.getByText(/Your turn|Their turn/).first()).toBeVisible();
  const mover = (await page.getByText('Your turn').count()) ? page : bob.page;
  await mover.getByRole('button', { name: 'Empty cell 5' }).click();
  for (const p of [page, bob.page]) await expect(p.getByLabel(/at 5$/)).toBeVisible();
  await bob.ctx.close();
  check();
}
