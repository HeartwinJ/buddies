import { expect, test } from '@playwright/test';
import { CALLS_URL, FAKE_SFU, expectNoHorizontalScroll, isPhone, openPanel, personMenu, watchErrors } from './helpers';
import { io } from 'socket.io-client';
import { PASSWORD, emitAs, hears, host, joinButton, joinCall, leaveCall, other, people, post, publishing, speakingMarks, unique, withDevices } from './calls.helpers';

// Voice calls between real browsers, over real WebRTC connections and a stand-in for Cloudflare's SFU (see sfu/).
// (Cameras: cameras.spec.ts.)
test.use(withDevices);
// Each call takes several browsers and connections.
test.describe.configure({ mode: 'default', timeout: 60_000 });

test('two people talk: join, speaking marks, mute, leave', async ({ page, browser }, info) => {
  const check = watchErrors(page);
  const code = await host(page);
  const theo = await other(browser, page, code, 'Theo');
  await joinCall(page);
  await expect(theo.page.getByRole('button', { name: /Join call,? 1/ })).toBeVisible();
  await joinCall(theo.page);
  await hears(page, 1);
  await hears(theo.page, 1);
  await expect.poll(() => speakingMarks(theo.page), { timeout: 10_000 }).toBeGreaterThan(0);
  await expectNoHorizontalScroll(page);

  // Muted with the key: silence, and a mark for the other. Not while typing.
  await page.locator('body').press('m');
  await expect(page.getByRole('button', { name: 'Unmute', exact: true })).toBeVisible();
  await expect(theo.page.getByRole('complementary').getByRole('img', { name: 'Muted' }).first()).toBeVisible();
  await hears(theo.page, 0);
  await openPanel(page, info);
  await page.getByLabel('Chat message').pressSequentially('hmm');
  await expect(page.getByRole('button', { name: 'Unmute', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Unmute', exact: true }).click();
  await hears(theo.page, 1);

  await leaveCall(theo.page);
  await hears(page, 0);
  await expect(joinButton(theo.page)).toBeVisible();
  check();
  await theo.ctx.close();
});

test('a guest listens in, can’t talk, and signs in to talk without leaving', async ({ page, browser }, info) => {
  const code = await host(page);
  const username = unique('noor');
  const { token } = await post(page, '/admin/invites', {});
  const noor = await other(browser, page, code, 'Noor', { guest: true, phone: isPhone(info) });
  await post(noor.page, '/invites/accept', { token, username, password: PASSWORD });
  await post(noor.page, '/logout', {});
  await noor.page.reload();
  await expect(noor.page.getByRole('button', { name: 'No call yet' })).toBeDisabled();
  await joinCall(page);
  await noor.page.getByRole('button', { name: /Listen in/ }).click();
  await hears(noor.page, 1);
  await expect(noor.page.getByRole('button', { name: 'Mute', exact: true })).toHaveCount(0);

  await noor.page.getByRole('button', { name: 'Sign in to talk' }).click();
  const dialog = noor.page.getByRole('dialog', { name: 'Sign in' });
  await dialog.getByLabel('Username').fill(username);
  await dialog.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await dialog.getByRole('button', { name: 'Sign in' }).click();
  await noor.page.getByRole('button', { name: 'Turn on your microphone' }).click();
  await hears(page, 1);
  await hears(noor.page, 1);

  // Signed out by themselves: cut off, still listening.
  await post(noor.page, '/logout', {});
  await hears(page, 0);
  await hears(noor.page, 1);
  await noor.ctx.close();
});

test('the server refuses a guest who tries to publish', async ({ page, browser }) => {
  const code = await host(page);
  const guest = await other(browser, page, code, 'Noor', { guest: true });
  const sdp = 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n';
  expect(await emitAs(guest.page, code, 'call:publish', { sdp, mid: '0', muted: false })).toEqual({ joined: true, r: { ok: false, error: 'Sign in to talk', reason: 'account' } });
  expect((await emitAs(guest.page, code, 'call:moderate', { playerId: 'x', action: 'mute' })).r).toMatchObject({ ok: false });
  expect((await emitAs(guest.page, code, 'room:settings', { calls: false })).r).toMatchObject({ ok: false, error: 'Only the host or a co-host can do that' });
  await guest.ctx.close();
});

test('a host mutes, mutes everyone and removes; the muted can undo it themselves', async ({ page, browser }, info) => {
  const code = await host(page);
  const theo = await other(browser, page, code, 'Theo');
  await joinCall(page);
  await joinCall(theo.page);
  await hears(page, 1);
  await people(page, info);
  await personMenu(page, 'Theo', 'Mute');
  await expect(theo.page.getByText('A host muted you')).toBeVisible();
  await hears(page, 0);
  await page.getByRole('button', { name: 'Options for Theo', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Muted', exact: true })).toBeDisabled();
  await page.keyboard.press('Escape');
  await theo.page.getByRole('button', { name: 'Unmute', exact: true }).click();
  await hears(page, 1);

  if (isPhone(info)) {
    await page.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: /Call settings/ }).click();
    await page.getByRole('button', { name: 'Mute everyone' }).click();
    await page.getByRole('button', { name: 'Done' }).click();
  } else await page.getByRole('button', { name: 'Mute all' }).click();
  await hears(page, 0);
  // The host isn't muted by it.
  await hears(theo.page, 1);

  if (isPhone(info)) await people(page, info);
  await personMenu(page, 'Theo', 'Remove from call');
  await expect(theo.page.getByText('A host removed you from the call')).toBeVisible();
  await expect(joinButton(theo.page)).toBeVisible();
  await expect(theo.page.getByRole('heading', { name: /Pick a game/ })).toBeVisible();
  await theo.ctx.close();
});

test('turning calls off ends the call; guests can be kept out', async ({ page, browser }) => {
  const code = await host(page);
  const guest = await other(browser, page, code, 'Noor', { guest: true });
  await joinCall(page);
  await guest.page.getByRole('button', { name: /Listen in/ }).click();
  await hears(guest.page, 1);
  await page.getByRole('button', { name: 'Room settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Room settings' });
  await settings.getByText('Guests can listen').scrollIntoViewIfNeeded();
  await settings.getByRole('switch', { name: 'Guests can listen' }).click({ force: true });
  await expect(guest.page.getByText('Only people with an account can be in this call now')).toBeVisible();
  await expect(guest.page.getByRole('button', { name: 'Sign in to join' })).toBeVisible();
  await settings.getByRole('switch', { name: 'Voice calls' }).click({ force: true });
  await expect(guest.page.getByRole('button', { name: 'Calls off' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Calls off' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Leave call' })).toHaveCount(0);
  await guest.ctx.close();
});

test('a reload goes back into the call as it was; a second tab takes over', async ({ page, browser }) => {
  const code = await host(page);
  const theo = await other(browser, page, code, 'Theo');
  await joinCall(page);
  await joinCall(theo.page, { muted: true });
  await hears(theo.page, 1);
  await theo.page.reload();
  await expect(theo.page.getByRole('button', { name: 'Unmute', exact: true })).toBeVisible({ timeout: 15_000 });
  await hears(theo.page, 1);
  await hears(page, 0);
  await theo.page.getByRole('button', { name: 'Unmute', exact: true }).click();
  await hears(page, 1);

  // Another tab doesn't join by itself.
  const tab = await theo.ctx.newPage();
  await tab.goto(`/r/${code}`);
  await expect(joinButton(tab)).toBeVisible();
  // "Join muted" is remembered from before.
  await joinCall(tab, { muted: true });
  await tab.getByRole('button', { name: 'Unmute', exact: true }).click();
  await expect(theo.page.getByText('You’re in the call in another tab')).toBeVisible();
  await expect(theo.page.getByRole('button', { name: 'Leave call' })).toHaveCount(0);
  await hears(page, 1);
  await theo.ctx.close();
});

test('losing the server for too long ends the call, without coming back by itself', async ({ page, browser }) => {
  const code = await host(page);
  const theo = await other(browser, page, code, 'Theo');
  // Lets us cut Theo off from the server, but not from Cloudflare.
  let cut = false;
  const lines = new Set<{ close(): Promise<void> }>();
  await theo.page.routeWebSocket(/socket\.io/, (ws) => {
    if (cut) return void ws.close();
    ws.connectToServer();
    lines.add(ws);
  });
  await theo.page.route(/socket\.io/, (route) => (cut ? route.abort() : route.fallback()));
  await theo.page.reload();
  await joinCall(page);
  await joinCall(theo.page);
  await hears(page, 1);

  cut = true;
  for (const ws of lines) await ws.close();
  await expect(theo.page.getByText('You lost the connection for too long')).toBeVisible({ timeout: 30_000 });
  await expect(theo.page.getByRole('button', { name: 'Leave call' })).toHaveCount(0);
  await expect(theo.page.getByRole('button', { name: 'Reconnecting…' }).first()).toBeDisabled();
  await hears(page, 0);
  expect(await theo.page.evaluate(() => (window as any).pcs.every((pc: RTCPeerConnection) => pc.connectionState === 'closed'))).toBe(true);

  cut = false;
  await expect(joinButton(theo.page)).toBeEnabled({ timeout: 15_000 });
  await expect(theo.page.getByRole('button', { name: 'Leave call' })).toHaveCount(0);
  await joinCall(theo.page);
  await hears(page, 1);
  await theo.ctx.close();
});

test('a muted microphone keeps its place at Cloudflare', async ({ page, browser }) => {
  const code = await host(page);
  const theo = await other(browser, page, code, 'Theo');
  await joinCall(page);
  await joinCall(theo.page);
  await hears(theo.page, 1);
  const before = await publishing(page);
  expect(before).toHaveLength(1);
  await page.getByRole('button', { name: 'Mute', exact: true }).click();
  // Longer than the fake waits before it drops a silent track (playwright.config.ts).
  await page.waitForTimeout(8000);
  expect(await publishing(page)).toEqual(before);
  await page.getByRole('button', { name: 'Unmute', exact: true }).click();
  await hears(theo.page, 1);
  expect(await publishing(page)).toEqual(before);
  await theo.ctx.close();
});

for (const shape of ['lines', 'bare'])
  test(`someone whose first request for sound comes to nothing hears it on the same connection (${shape})`, async ({ page, browser }) => {
    const code = await host(page);
    const gus = await other(browser, page, code, 'Gus', { guest: true });
    await joinCall(page);
    await expect.poll(() => publishing(page)).toHaveLength(1);
    const [ufrag] = await publishing(page);
    // Once the server has checked Sam's microphone, the next to ask for it is Gus.
    await expect.poll(async () => (await (await page.request.get(`${FAKE_SFU.url}/state`)).json()).passed).toContain(ufrag);
    await page.request.get(`${FAKE_SFU.url}/fail-next/${encodeURIComponent(ufrag)}/${shape}`);
    await gus.page.getByRole('button', { name: /^Listen in/ }).first().click();
    await hears(gus.page, 1);
    // One connection, and an offer before the one with Sam in it.
    expect(await gus.page.evaluate(() => (window as any).pcs.map((pc: any) => pc.offers))).toEqual([2]);
    await expect(gus.page.getByText(/Still trying/)).toHaveCount(0);
    await gus.ctx.close();
  });

test('nothing moves as the call goes on, and the game stays in view', async ({ page, browser }, info) => {
  const code = await host(page);
  const theo = await other(browser, page, code, 'Theo');
  await joinCall(theo.page);
  await page.getByRole('button', { name: /^Tic-tac-toe/ }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.locator('.game-stage')).toBeVisible();
  const boxes = () =>
    page.evaluate(() =>
      Object.fromEntries(
        ['.call-slot', '.invite', '.topbar', '.room-main', '.game-bar', '.game-stage', '.side-tabs', '.call-bar'].flatMap((s) => {
          const el = document.querySelector(s);
          const { x, y, width, height } = el?.getBoundingClientRect() ?? new DOMRect();
          return el && width ? [[s, [x, y, width, height].map(Math.round)]] : [];
        }),
      ),
    );
  await expect(page.getByRole('button', { name: /Join call,? 1/ })).toBeVisible();
  const out = await boxes();
  await joinCall(page);
  const joined = await boxes();
  // On a phone the call gets a bar of its own, above the game. Elsewhere, joining moves nothing.
  if (isPhone(info)) {
    expect(joined['.game-bar'][1]).toBe(joined['.call-bar'][1] + joined['.call-bar'][3]);
    expect(joined['.topbar']).toEqual(out['.topbar']);
  } else expect(joined).toEqual(out);
  await page.getByRole('button', { name: 'Mute', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Unmute', exact: true })).toBeVisible();
  expect(await boxes()).toEqual(joined);
  await leaveCall(theo.page);
  await expect(page.getByRole('button', { name: 'Leave call' })).toBeVisible();
  expect(await boxes()).toEqual(joined);
  await page.getByRole('button', { name: 'Full screen' }).click();
  await expect(page.getByRole('button', { name: 'Unmute', exact: true })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('button', { name: 'Leave call' })).toBeInViewport({ ratio: 1 });
  await expectNoHorizontalScroll(page);
  await theo.ctx.close();
});

test('on a phone, the panel for joining covers everything it lies over, in the lobby and in games', async ({ page }, info) => {
  test.skip(!isPhone(info), 'elsewhere it lies over nothing');
  const code = await host(page);
  const bots = await Promise.all(
    Array.from({ length: 4 }, async (_, i) => {
      const s = io(CALLS_URL, { forceNew: true, transports: ['websocket'] });
      const id = new Promise<string>((r) => s.once('room:state', (room) => r(room.you)));
      expect(await s.emitWithAck('room:join', { code, name: `Guest ${i + 1}`, token: unique(`cover-token-${i}`) })).toMatchObject({ ok: true });
      return { s, id: await id };
    }),
  );
  const panel = page.getByRole('complementary', { name: 'Start a call' });
  /** What of the page shows through, or takes taps, where the panel is. */
  const through = () =>
    panel.evaluate((el) => {
      // What it lies over is inert, which elementFromPoint would skip.
      const main = el.closest('.room')!.querySelector<HTMLElement>('.room-main')!;
      main.inert = false;
      const box = el.getBoundingClientRect();
      const found = new Set<string>();
      for (let y = box.top + 4; y < box.bottom; y += 8)
        for (let x = box.left + 4; x < box.right; x += 16) {
          const at = document.elementFromPoint(x, y);
          if (at && !el.contains(at)) found.add(at.outerHTML.slice(0, 80));
        }
      main.inert = true;
      return [...found];
    });
  const check = async (where: string) => {
    await joinButton(page).click();
    await expect(panel).toBeVisible();
    await expect.poll(through, { message: where }).toEqual([]);
    // A trial click fails if anything else would get it.
    await panel.getByRole('button', { name: /^Start call/ }).click({ trial: true });
    await panel.getByRole('button', { name: 'Close' }).click();
    await expect(panel).toHaveCount(0);
  };
  // With a game picked, there's a bar at the bottom.
  await page.getByRole('button', { name: /^Codewords/ }).first().click();
  await expect(page.locator('.lobby-footer')).toBeVisible();
  await check('lobby');
  // Someone else runs the games, so that it's the same way for all of them.
  const { s, id } = bots[0];
  expect((await emitAs(page, code, 'room:cohost', { playerId: id, on: true })).r).toMatchObject({ ok: true });
  for (const gameId of ['boomtown', 'letterdash', 'emojiriddle', 'shortfuse', 'codewords', 'poker', 'cornerstone', 'blastzone', 'seabattle']) {
    await s.emitWithAck('room:select', { gameId, options: {} });
    expect(await s.emitWithAck('room:start'), gameId).toMatchObject({ ok: true });
    await expect(page.locator('.game-stage')).toBeVisible();
    await check(gameId);
    await s.emitWithAck('room:lobby');
    await expect(page.locator('.game-stage')).toHaveCount(0);
  }
  bots.forEach((b) => b.s.disconnect());
});

test('fifteen people fit in the room and in the call', async ({ page, browser }) => {
  const code = await host(page);
  const bots = await Promise.all(
    Array.from({ length: 14 }, async (_, i) => {
      const s = io(CALLS_URL, { forceNew: true, transports: ['websocket'] });
      expect(await s.emitWithAck('room:join', { code, name: `Guest ${i + 1}`, token: unique(`bot-token-${i}`) })).toMatchObject({ ok: true });
      expect(await s.emitWithAck('call:join', { session: 'b'.repeat(32), muted: true, talk: false })).toMatchObject({ ok: true });
      return s;
    }),
  );
  await joinCall(page);
  await expect(page.getByRole('button', { name: 'Large grid' })).toBeVisible();
  await page.getByRole('button', { name: 'Large grid' }).click();
  await expect(page.locator('.call-tile')).toHaveCount(15);
  for (const tile of await page.locator('.call-tile').all()) await expect(tile).toBeInViewport({ ratio: 1 });
  await expectNoHorizontalScroll(page);
  const late = await browser.newContext({ baseURL: CALLS_URL });
  const p = await late.newPage();
  await p.goto(`/r/${code}`);
  await p.getByLabel('Your nickname').fill('Late');
  await p.getByRole('button', { name: 'Join' }).click();
  await expect(p.getByRole('heading', { name: 'This room is full' })).toBeVisible();
  bots.forEach((s) => s.disconnect());
  await late.close();
});

test('leaving the room stops everything at the SFU', async ({ page }) => {
  await host(page);
  await joinCall(page);
  await expect.poll(() => publishing(page)).toHaveLength(1);
  await expect.poll(() => page.evaluate(() => (window as any).pcs.some((pc: RTCPeerConnection) => pc.connectionState === 'connected'))).toBe(true);
  await page.getByRole('button', { name: 'Leave room' }).click();
  await expect.poll(() => publishing(page)).toEqual([]);
});

test('a microphone that isn’t allowed is explained, and listening still works', async ({ page, browser }) => {
  const code = await host(page);
  const theo = await other(browser, page, code, 'Theo');
  await joinCall(page);
  await theo.page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('no', 'NotAllowedError'));
  });
  await joinButton(theo.page).click();
  await expect(theo.page.getByRole('alert').filter({ hasText: 'The microphone is blocked' })).toBeVisible();
  await theo.page.getByRole('button', { name: 'Join without a microphone' }).click();
  await hears(theo.page, 1);
  await expect(theo.page.getByRole('button', { name: 'Turn on your microphone' })).toBeVisible();
  await theo.ctx.close();
});

test('without keys, nothing about calls is there', async ({ page }) => {
  await page.goto(CALLS_URL.replace(/\d+$/, (p) => String(Number(p) - 2)));
  await page.getByLabel('Your nickname').fill('Sam');
  await page.getByRole('button', { name: 'Create a room' }).click();
  await expect(page.getByRole('heading', { name: /Pick a game/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /call|listen in/i })).toHaveCount(0);
  await page.getByRole('button', { name: 'Room settings' }).click();
  await expect(page.getByText('Lock room')).toBeVisible();
  await expect(page.getByText('Voice calls')).toHaveCount(0);
  await page.keyboard.press('Escape');
  const code = page.url().split('/').pop()!;
  expect((await emitAs(page, code, 'call:join', {})).r).toEqual({ ok: false, error: 'This server has no calls' });
});
