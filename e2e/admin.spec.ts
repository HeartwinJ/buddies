import { expect, test, type Browser, type Page } from '@playwright/test';
import { ACCOUNTS_URL, CALLS_URL, OWNER, createRoom, expectNoHorizontalScroll, isPhone, joinRoom, watchErrors } from './helpers';
import { host, joinCall, other, publishing, withDevices } from './calls.helpers';

// The admin page's Rooms, Usage and Server sections. The owner is never in the rooms.
test.use({ baseURL: ACCOUNTS_URL, launchOptions: withDevices.launchOptions });

const unique = (name: string) => `${name}-${Date.now().toString(36)}${Math.floor(Math.random() * 46656).toString(36)}`;
const api = (page: Page, method: string, path: string, body?: object) =>
  page.evaluate(
    async ([method, path, body]) => {
      const res = await fetch(`/api${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
      return { status: res.status, body: await res.json() };
    },
    [method, path, body] as const,
  );

/** The owner on a section of the admin page. */
async function admin(page: Page, section: string) {
  await page.goto('/');
  expect((await api(page, 'POST', '/login', OWNER)).status).toBe(200);
  await page.goto(`/admin#${section}`);
  await expect(page.getByRole('tab', { selected: true })).toHaveText(new RegExp(section, 'i'));
}
/** A room with Hana hosting and Theo in it, each in their own browser. */
async function roomOfTwo(browser: Browser, phone: boolean) {
  const ctx = await browser.newContext({ baseURL: ACCOUNTS_URL });
  const hana = await ctx.newPage();
  const code = await createRoom(hana, 'Hana');
  const theo = await joinRoom(browser, code, 'Theo', phone, ACCOUNTS_URL);
  return { code, hana, theo: theo.page, close: () => Promise.all([ctx.close(), theo.ctx.close()]) };
}
async function openRoom(page: Page, code: string) {
  await page.getByLabel('Search rooms').fill(code);
  await page.getByRole('list', { name: 'Rooms' }).getByRole('button', { name: new RegExp(code) }).click();
  return page.getByRole('region', { name: `Room ${code}` });
}
const confirm = (page: Page, title: string, button: string) => page.getByRole('dialog', { name: title }).getByRole('button', { name: button, exact: true }).click();

test('rooms: remove, block and close, without being there or seeing the game', async ({ page, browser }, info) => {
  const check = watchErrors(page);
  const r = await roomOfTwo(browser, isPhone(info));
  await r.hana.locator('.game-card', { hasText: 'Poker' }).click();
  await r.hana.locator('.lobby-footer').getByRole('button', { name: 'Start' }).click();
  await expect(r.theo.getByRole('heading', { name: /Pick a game/ })).toHaveCount(0);

  await admin(page, 'rooms');
  const room = await openRoom(page, r.code);
  await expect(room).toContainText('Poker');
  await expect(room.getByRole('listitem')).toHaveText([/Hana.*Host.*Guest/, /Theo.*Guest/]);
  await expectNoHorizontalScroll(page);
  // Nothing from inside the game in the answer either: exactly these fields.
  const all = (await api(page, 'GET', '/admin/rooms')).body as Record<string, any>[];
  const mine = all.find((x) => x.code === r.code)!;
  expect(Object.keys(mine).sort()).toEqual(['code', 'game', 'locked', 'openedAt', 'people', 'saved', 'status']);
  expect(Object.keys(mine.people[0]).sort()).toEqual(['account', 'call', 'camera', 'color', 'id', 'name', 'online', 'playing', 'role']);

  await room.getByRole('button', { name: 'Options for Theo' }).click();
  await page.getByRole('menuitem', { name: 'Remove', exact: true }).click();
  await confirm(page, `Remove Theo from room ${r.code}?`, 'Remove');
  await expect(r.theo.getByText(`An admin took you out of room ${r.code}. You can start your own any time.`)).toBeVisible();
  await expect(room.getByRole('listitem')).toHaveCount(1);
  // They can come back, until they are blocked.
  await r.theo.goto(`/r/${r.code}`);
  await expect(room.getByRole('button', { name: 'Options for Theo' })).toBeVisible({ timeout: 10_000 });
  await room.getByRole('button', { name: 'Options for Theo' }).click();
  await page.getByRole('menuitem', { name: 'Remove and block' }).click();
  await confirm(page, `Remove and block Theo from room ${r.code}?`, 'Remove and block');
  await expect(r.theo.getByRole('heading', { name: 'You were removed and blocked' })).toBeVisible();
  await r.theo.goto(`/r/${r.code}`);
  await expect(r.theo.getByRole('heading', { name: 'You’ve been blocked from this room' })).toBeVisible();

  await room.getByRole('button', { name: 'Close room' }).click();
  await confirm(page, `Close room ${r.code}?`, 'Close room');
  await expect(r.hana.getByText(`An admin closed room ${r.code} for everyone.`)).toBeVisible();
  await expect(page.getByText('This room has closed.')).toBeVisible();

  await page.getByRole('tab', { name: 'Activity' }).click();
  for (const done of ['removed someone from', 'removed and blocked someone from', 'closed']) await expect(page.getByText(`${OWNER.username} ${done} room ${r.code}`)).toBeVisible();
  check();
  await r.close();
});

test('guests and members are refused on every route', async ({ page, browser }) => {
  await admin(page, 'rooms');
  const ctx = await browser.newContext({ baseURL: ACCOUNTS_URL });
  const other = await ctx.newPage();
  const code = await createRoom(other, 'Mia');
  const player = (await api(page, 'GET', '/admin/rooms')).body.find((r: { code: string }) => r.code === code).people[0].id;
  const refused = async () => {
    for (const [method, path] of [
      ['GET', '/admin/rooms'],
      ['POST', `/admin/rooms/${code}/remove`],
      ['DELETE', `/admin/rooms/${code}/call`],
      ['DELETE', `/admin/rooms/${code}`],
      ['GET', '/admin/usage'],
      ['GET', '/admin/usage/anyone'],
      ['GET', '/admin/server'],
      ['POST', '/admin/server/test'],
    ]) {
      const r = await api(other, method, path, method === 'POST' ? { playerId: player } : undefined);
      expect([401, 403], `${method} ${path}`).toContain(r.status);
      expect(Object.keys(r.body)).toEqual(['error']);
    }
  };
  await refused();
  const { body } = await api(page, 'POST', '/admin/invites', {});
  expect((await api(other, 'POST', '/invites/accept', { token: body.token, username: unique('mia'), password: 'a-good-password' })).status).toBe(200);
  await refused();
  await expect(other.getByRole('heading', { name: /Pick a game/ })).toBeVisible();
  await ctx.close();
});

test('usage: a member’s time and games are counted under their name, a guest’s only in the sum', async ({ page, browser }, info) => {
  const check = watchErrors(page);
  await admin(page, 'usage');
  const r = await roomOfTwo(browser, isPhone(info));
  const { body } = await api(page, 'POST', '/admin/invites', {});
  const username = unique('hana');
  expect((await api(r.hana, 'POST', '/invites/accept', { token: body.token, username, password: 'a-good-password' })).status).toBe(200);
  await r.hana.reload();
  await r.hana.locator('.game-card', { hasText: 'Four in a Row' }).click();
  await r.hana.locator('.lobby-footer').getByRole('button', { name: 'Start' }).click();
  // The server looks every 5 seconds.
  const usage = async () => (await api(page, 'GET', '/admin/usage?range=7d&zone=UTC')).body;
  await expect.poll(async () => (await usage()).people.find((p: { username: string }) => p.username === username)?.gameMs ?? 0, { timeout: 20_000 }).toBeGreaterThan(4000);
  const report = await usage();
  expect(report.people.find((p: { username: string }) => p.username === username)).toMatchObject({ started: 1, finished: 0 });
  expect(report.guests.roomMs).toBeGreaterThan(0);
  expect(JSON.stringify(report)).not.toMatch(new RegExp(`Theo|${r.code}`));

  await page.reload();
  await page.getByRole('button', { name: new RegExp(`^${username}`) }).click();
  const person = page.getByRole('region', { name: username });
  await expect(person.getByRole('list', { name: 'Most played games' })).toContainText('Four in a Row');
  await expect(person.getByRole('img', { name: 'Time in rooms per day, 7 days' })).toBeVisible();
  await expectNoHorizontalScroll(page);
  if (isPhone(info)) await page.getByRole('button', { name: 'Back to the list' }).click();
  else await page.getByRole('button', { name: /^Everyone/ }).click();
  await expect(page.getByRole('img', { name: /Busy hours/ })).toBeVisible();
  await expectNoHorizontalScroll(page);
  check();
  await r.close();
});

test.describe('with calls', () => {
  test.use({ baseURL: CALLS_URL });

  test('the server’s numbers and the connection test', async ({ page }) => {
    const check = watchErrors(page);
    await admin(page, 'server');
    const calls = page.getByRole('region', { name: 'Voice and video calls' });
    await calls.getByRole('button', { name: 'Test connection' }).click();
    await expect(calls.getByText(/It works/)).toBeVisible();
    await expectNoHorizontalScroll(page);
    const answer = JSON.stringify((await api(page, 'GET', '/admin/server')).body);
    expect(answer).not.toMatch(/test-app|test-turn|data-e2e/);

    check();
  });

  test('cameras: seen on the admin page as a mark; removing someone or ending the call turns everything off', async ({ page, browser }, info) => {
    test.setTimeout(90_000);
    const check = watchErrors(page);
    // Every microphone and camera a page opens, to see that it lets go of them.
    const note = (p: Page) =>
      p.context().addInitScript(() => {
        const w = window as any;
        w.opened = [];
        const devices = navigator.mediaDevices;
        const real = devices.getUserMedia.bind(devices);
        devices.getUserMedia = async (c) => {
          const stream = await real(c);
          w.opened.push(...stream.getTracks());
          return stream;
        };
      });
    const inUse = (p: Page) => p.evaluate(() => [...new Set((window as any).opened.filter((t: MediaStreamTrack) => t.readyState === 'live').map((t: MediaStreamTrack) => t.kind))].sort());
    const ctx = await browser.newContext({ ...info.project.use, baseURL: CALLS_URL, permissions: ['microphone', 'camera'] });
    const sam = await ctx.newPage();
    await note(sam);
    const code = await host(sam);
    const theo = await other(browser, sam, code, 'Theo', { phone: isPhone(info) });
    await note(theo.page);
    const mia = await other(browser, sam, code, 'Mia');
    await note(mia.page);
    for (const p of [theo.page, mia.page]) await p.reload();
    for (const p of [sam, theo.page, mia.page]) {
      await joinCall(p);
      await p.getByRole('button', { name: 'Turn camera on' }).click();
      await expect.poll(() => inUse(p)).toEqual(['audio', 'video']);
    }

    await admin(page, 'rooms');
    const room = await openRoom(page, code);
    await expect(room.getByRole('img', { name: 'Camera on' })).toHaveCount(3, { timeout: 20_000 });
    await expect(room.getByText('3, 3 cameras on')).toBeVisible();
    await expect(page.locator('video')).toHaveCount(0);
    await expectNoHorizontalScroll(page);

    await room.getByRole('button', { name: 'Options for Mia' }).click();
    await page.getByRole('menuitem', { name: 'Remove and block' }).click();
    await confirm(page, `Remove and block Mia from room ${code}?`, 'Remove and block');
    await expect(mia.page.getByRole('heading', { name: 'You were removed and blocked' })).toBeVisible();
    await expect.poll(() => inUse(mia.page)).toEqual([]);
    await expect.poll(() => publishing(mia.page)).toEqual([]);
    expect(await inUse(theo.page)).toEqual(['audio', 'video']);
    await expect(room.getByRole('img', { name: 'Camera on' })).toHaveCount(2, { timeout: 10_000 });

    await room.getByRole('button', { name: 'End call' }).click();
    await confirm(page, `End the call in room ${code}?`, 'End call');
    for (const p of [sam, theo.page]) {
      await expect(p.getByRole('alert').getByText('An admin ended the call')).toBeVisible();
      await expect(p.getByRole('button', { name: 'Leave call' })).toHaveCount(0);
      await expect(p.locator('.call-video.on')).toHaveCount(0);
      expect(await inUse(p)).toEqual([]);
      await expect.poll(() => publishing(p)).toEqual([]);
    }
    await expect(room.getByRole('button', { name: 'End call' })).toHaveCount(0, { timeout: 10_000 });

    // Someone starts another one, and the room is closed on them.
    await joinCall(sam);
    await sam.getByRole('button', { name: 'Turn camera on' }).click();
    await expect.poll(() => inUse(sam)).toEqual(['audio', 'video']);
    await room.getByRole('button', { name: 'Close room' }).click();
    await confirm(page, `Close room ${code}?`, 'Close room');
    await expect(sam.getByText(`An admin closed room ${code} for everyone.`)).toBeVisible();
    await expect.poll(() => inUse(sam)).toEqual([]);
    await expect.poll(() => publishing(sam)).toEqual([]);
    check();
    for (const c of [ctx, theo.ctx, mia.ctx]) await c.close();
  });
});
