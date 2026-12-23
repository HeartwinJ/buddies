import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { hears, host, joinButton, joinCall, other, people, post, unique, withDevices } from './calls.helpers';
import { CALLS_URL, FAKE_SFU, expectNoHorizontalScroll, isPhone, personMenu, watchErrors } from './helpers';
import { io, type Socket } from 'socket.io-client';

// Cameras in calls between real browsers, over the same stand-in for Cloudflare as calls.spec.ts. It passes on real
// video. (Its two qualities are only acted out: see sfu/fake.ts for what that leaves open.)
test.use(withDevices);
test.describe.configure({ mode: 'default', timeout: 90_000 });

/** How many cameras arrive here right now, picture by picture. */
const seen = (page: Page) =>
  page.evaluate(async () => {
    const frames = async () => {
      const all = new Map<string, number>();
      for (const [i, pc] of (window as any).pcs.entries()) {
        if (pc.connectionState !== 'connected') continue;
        for (const s of (await pc.getStats()).values()) if (s.type === 'inbound-rtp' && s.kind === 'video') all.set(`${i} ${s.id}`, s.framesDecoded ?? 0);
      }
      return all;
    };
    const before = await frames();
    await new Promise((r) => setTimeout(r, 1000));
    return [...(await frames())].filter(([k, v]) => v > (before.get(k) ?? 0) + 1).length;
  });
/** The widths of the pictures that arrive. */
const widths = (page: Page) =>
  page.evaluate(async () => {
    const all: number[] = [];
    for (const pc of (window as any).pcs) if (pc.connectionState === 'connected') for (const s of (await pc.getStats()).values()) if (s.type === 'inbound-rtp' && s.kind === 'video') all.push(s.frameWidth);
    return all;
  });
const sees = (page: Page, n: number) => expect.poll(() => seen(page), { timeout: 20_000 }).toBe(n);
const ufrags = (page: Page) => page.evaluate(() => (window as any).pcs.map((pc: RTCPeerConnection) => /a=ice-ufrag:(\S+)/.exec(pc.localDescription?.sdp ?? '')?.[1]) as string[]);
const state = async (page: Page) => (await (await page.request.get(`${FAKE_SFU.url}/state`)).json()) as { publishing: string[]; watching: { from: string; to: string; rid: string }[] };
/** What the SFU sends this page right now, in which quality. */
const watching = async (page: Page) => {
  const mine = await ufrags(page);
  return (await state(page)).watching.filter((w) => mine.includes(w.to)).map((w) => w.rid);
};
const shown = (page: Page) => page.locator('.call-video.on');
const turnOn = (page: Page) => page.getByRole('button', { name: 'Turn camera on' }).click();
const turnOff = (page: Page) => page.getByRole('button', { name: 'Turn camera off' }).click();
/** Whether the page has its camera open, light and all. */
const lit = (page: Page) => page.evaluate(() => (window as any).cameras.some((t: MediaStreamTrack) => t.readyState === 'live') as boolean);
/** Phones keep the cameras closed until asked. */
const openTray = async (page: Page, info: TestInfo) => {
  if (isPhone(info)) await page.getByRole('button', { name: /^Show \d cameras?$/ }).click();
};
const noteCameras = (page: Page) =>
  page.context().addInitScript(() => {
    const w = window as any;
    w.cameras = [];
    const devices = navigator.mediaDevices;
    const real = devices.getUserMedia.bind(devices);
    devices.getUserMedia = async (c) => {
      const stream = await real(c);
      w.cameras.push(...stream.getVideoTracks());
      return stream;
    };
  });

test('a camera is seen by members and not by guests, in the call only, until it’s off', async ({ page, browser }, info) => {
  const check = watchErrors(page);
  await noteCameras(page);
  const code = await host(page);
  const theo = await other(browser, page, code, 'Theo', { phone: isPhone(info) });
  const noor = await other(browser, page, code, 'Noor', { guest: true, phone: isPhone(info) });
  await joinCall(page);
  await joinCall(theo.page);
  await noor.page.getByRole('button', { name: /Listen in/ }).click();
  expect(await lit(page)).toBe(false);

  await turnOn(page);
  await openTray(page, info);
  await openTray(theo.page, info);
  // Your own is mirrored, and doesn't come from the network; what others see isn't.
  await expect(shown(page)).toHaveCount(1);
  await expect(page.locator('.call-video.mirrored')).toHaveCount(1);
  await expect(shown(theo.page)).toHaveCount(1);
  await expect(theo.page.locator('.call-video.mirrored')).toHaveCount(0);
  await sees(theo.page, 1);
  await sees(page, 0);
  expect(await watching(theo.page)).toHaveLength(1);
  expect(await lit(page)).toBe(true);

  await expect(noor.page.locator('.call-tile, video')).toHaveCount(0);
  await sees(noor.page, 0);
  expect(await watching(noor.page)).toEqual([]);
  await hears(noor.page, 2);

  await turnOff(page);
  await expect(theo.page.locator('.call-tile')).toHaveCount(0);
  await sees(theo.page, 0);
  await expect.poll(() => watching(theo.page)).toEqual([]);
  expect(await lit(page)).toBe(false);
  await hears(theo.page, 1);

  // Someone who isn't in the call sees who's in it, no cameras.
  await turnOn(page);
  await sees(theo.page, 1);
  await theo.page.getByRole('button', { name: 'Leave call' }).click();
  await expect(theo.page.locator('.call-tile, video')).toHaveCount(0);
  await expect.poll(() => watching(theo.page)).toEqual([]);
  check();
  await theo.ctx.close();
  await noor.ctx.close();
});

test('signing in brings the cameras, signing out takes them away, both ways', async ({ page, browser }, info) => {
  const code = await host(page);
  const noor = await other(browser, page, code, 'Noor', { phone: isPhone(info) });
  await noteCameras(noor.page);
  await noor.page.reload();
  await joinCall(page);
  await joinCall(noor.page);
  await turnOn(page);
  await turnOn(noor.page);
  await openTray(page, info);
  await openTray(noor.page, info);
  await sees(page, 1);
  await sees(noor.page, 1);
  await post(noor.page, '/logout', {});
  await sees(page, 0);
  await sees(noor.page, 0);
  await expect.poll(() => watching(noor.page)).toEqual([]);
  expect(await lit(noor.page)).toBe(false);
  await expect(noor.page.locator('.call-tile, video')).toHaveCount(0);
  // Still listening.
  await hears(noor.page, 1);
  await noor.ctx.close();
});

test('the preview: off at first, mirrored, and joining takes it along; a reload doesn’t', async ({ page, browser }, info) => {
  await noteCameras(page);
  const code = await host(page);
  const theo = await other(browser, page, code, 'Theo', { phone: isPhone(info) });
  await joinCall(theo.page);
  await joinButton(page).click();
  const panel = page.getByRole('complementary', { name: 'Join the call' });
  await expect(panel.getByText('Your camera is off')).toBeVisible();
  expect(await lit(page)).toBe(false);
  await panel.getByRole('button', { name: 'Turn camera on' }).click();
  await expect(panel.locator('.call-video.on.mirrored')).toBeVisible();
  // Closing the panel turns it off, and opening it again doesn't turn it on.
  await panel.getByRole('button', { name: 'Close' }).click();
  await expect.poll(() => lit(page)).toBe(false);
  await joinButton(page).click();
  await expect(panel.getByText('Your camera is off')).toBeVisible();
  await panel.getByRole('button', { name: 'Turn camera on' }).click();
  await expect(panel.locator('.call-video.on')).toBeVisible();
  await panel.getByRole('button', { name: /^Join 1/ }).click();
  await openTray(theo.page, info);
  await sees(theo.page, 1);

  await page.reload();
  await expect(page.getByRole('button', { name: 'Leave call' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('button', { name: 'Turn camera on' })).toBeVisible();
  await expect(theo.page.locator('.call-tile')).toHaveCount(0);
  await sees(theo.page, 0);
  expect(await page.evaluate(() => (window as any).cameras.length)).toBe(0);
  await hears(theo.page, 1);
  await theo.ctx.close();
});

test('a host turns a camera off, also while its page reloads; its owner can turn it on again', async ({ page, browser }, info) => {
  const code = await host(page);
  const theo = await other(browser, page, code, 'Theo', { phone: isPhone(info) });
  await noteCameras(theo.page);
  await theo.page.reload();
  await joinCall(page);
  await joinCall(theo.page);
  await turnOn(theo.page);
  await openTray(page, info);
  await sees(page, 1);
  await people(page, info);
  await personMenu(page, 'Theo', 'Turn camera off');
  await expect(theo.page.getByText('A host turned your camera off')).toBeVisible();
  await sees(page, 0);
  expect(await lit(theo.page)).toBe(false);
  await page.getByRole('button', { name: 'Options for Theo', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Turn camera off' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await hears(page, 1);

  await turnOn(theo.page);
  // Behind the drawer nothing is received.
  await expect(page.getByRole('img', { name: 'Camera on' })).toBeVisible();
  const [before] = await Promise.all([state(page), theo.page.evaluate(() => void setTimeout(() => location.reload(), 0))]);
  await expect(theo.page.getByRole('button', { name: 'Turn camera on' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('img', { name: 'Camera on' })).toHaveCount(0);
  expect(before.publishing.length).toBeGreaterThan(0);
  await theo.ctx.close();
});

test('what isn’t on show isn’t received', async ({ page, browser }, info) => {
  const code = await host(page);
  const theo = await other(browser, page, code, 'Theo');
  await joinCall(page);
  await joinCall(theo.page);
  await turnOn(theo.page);
  const phone = isPhone(info);
  const stops = () => expect.poll(() => watching(page), { timeout: 10_000 }).toEqual([]);
  if (phone) {
    await expect(page.getByRole('button', { name: 'Show 1 camera' })).toBeVisible();
    await sees(page, 0);
    expect(await watching(page)).toEqual([]);
    await page.getByRole('button', { name: 'Show 1 camera' }).click();
    await sees(page, 1);
    // The drawer covers it.
    await page.getByRole('button', { name: /players and chat/ }).click();
    await stops();
    await page.getByRole('button', { name: 'Close' }).click();
    await sees(page, 1);
    await page.getByRole('button', { name: 'Hide 1 camera' }).click();
    await stops();
    await page.getByRole('button', { name: 'Show 1 camera' }).click();
  } else {
    await sees(page, 1);
    await page.getByRole('button', { name: 'Hide cameras' }).click();
    await stops();
    await sees(page, 0);
    await page.getByRole('button', { name: 'Show cameras' }).click();
    await sees(page, 1);
    // Collapsed, they're in the rail, without a new connection.
    const connections = (await ufrags(page)).length;
    await page.getByRole('button', { name: /Hide players and chat/ }).click();
    await expect(page.locator('.call-rail .call-video.on')).toBeVisible();
    await sees(page, 1);
    await page.getByRole('button', { name: /Show players and chat/ }).click();
    expect((await ufrags(page)).length).toBe(connections);
  }
  await sees(page, 1);

  // A page in the background.
  const background = (hidden: boolean) =>
    page.evaluate((hidden) => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
  await background(true);
  await stops();
  await hears(page, 1);
  await background(false);
  await sees(page, 1);

  // Full screen is for the game alone.
  await page.getByRole('button', { name: /^Tic-tac-toe/ }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await sees(page, 1);
  await page.getByRole('button', { name: 'Full screen' }).click();
  await stops();
  await expect(page.locator('.call-video')).toHaveCount(0);
  await hears(page, 1);
  await theo.ctx.close();
});

test('small tiles get the low quality, big ones the high, on the same connection', async ({ page, browser }, info) => {
  test.skip(isPhone(info), 'phones only have small tiles');
  await page.setViewportSize({ width: 1600, height: 1000 });
  const code = await host(page);
  const theo = await other(browser, page, code, 'Theo');
  await joinCall(page);
  await joinCall(theo.page);
  await turnOn(theo.page);
  await sees(page, 1);
  expect(await watching(page)).toEqual(['l']);
  const [small] = await widths(page);
  expect(small).toBeGreaterThan(0);
  const connections = (await ufrags(page)).length;
  await page.getByRole('button', { name: 'Large grid' }).click();
  await expect.poll(() => watching(page)).toEqual(['h']);
  await expect.poll(() => widths(page), { timeout: 15_000 }).toEqual([small * 2]);
  await page.getByRole('button', { name: 'Games', exact: true }).click();
  await expect.poll(() => watching(page)).toEqual(['l']);
  await expect.poll(() => widths(page), { timeout: 15_000 }).toEqual([small]);
  expect((await ufrags(page)).length).toBe(connections);
  await theo.ctx.close();
});

test('the seventh camera has to wait for a place', async ({ page, context }) => {
  const code = await host(page);
  const cookies = (await context.cookies()).map((c) => `${c.name}=${c.value}`).join('; ');
  const session = 'b'.repeat(32);
  const bots: Socket[] = [];
  let taken = 0;
  for (let i = 0; i < 6; i++) {
    const s = io(CALLS_URL, { forceNew: true, transports: ['websocket'], extraHeaders: { Cookie: cookies } });
    expect(await s.emitWithAck('room:join', { code, name: `Cam ${i + 1}`, token: unique(`cam-token-${i}`) })).toMatchObject({ ok: true });
    expect(await s.emitWithAck('call:join', { session, muted: true, talk: false })).toMatchObject({ ok: true });
    s.on('call:state', (v) => (taken = v.cameras));
    bots.push(s);
  }
  await joinCall(page);
  const offers = await page.evaluate(() =>
    Promise.all(
      Array.from({ length: 6 }, async () => {
        const pc = new RTCPeerConnection();
        pc.addTransceiver('video', { direction: 'sendonly' });
        await pc.setLocalDescription();
        return pc.localDescription!.sdp;
      }),
    ),
  );
  // A place is taken from the moment it's asked for, and kept for as long as a browser may take to connect.
  const published = await Promise.all(bots.map((s, i) => s.emitWithAck('call:cam-publish', { session, sdp: offers[i], mid: '0', offs: 0 })));
  expect(published.map((r) => r.ok)).toEqual(Array(6).fill(true));
  const button = page.getByRole('button', { name: 'Turn camera on' });
  await expect(button).toBeDisabled();
  await button.hover();
  await expect(page.getByRole('tooltip', { name: '6 cameras are already on' })).toBeVisible();
  await page.locator('body').press('v');
  await expect(page.locator('.call-btn.live')).toHaveCount(0);
  bots[2].emit('call:cam-unpublish', { session });
  await expect(button).toBeEnabled();
  await page.locator('body').press('v');
  await expect(page.getByRole('button', { name: 'Turn camera off' })).toBeVisible();
  await expect.poll(() => taken).toBe(6);
  expect(await bots[2].emitWithAck('call:cam-publish', { session, sdp: offers[2], mid: '0', offs: 0 })).toMatchObject({ ok: false, reason: 'cameras' });
  bots.forEach((s) => s.disconnect());
});

test('a camera that isn’t allowed is explained, and talking works all the same', async ({ page, browser }) => {
  const code = await host(page);
  const theo = await other(browser, page, code, 'Theo');
  await joinCall(page);
  await theo.page.evaluate(() => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (c) => (c?.video ? Promise.reject(new DOMException('no', 'NotAllowedError')) : real(c));
  });
  await joinButton(theo.page).click();
  const panel = theo.page.getByRole('complementary', { name: 'Join the call' });
  await panel.getByRole('button', { name: 'Turn camera on' }).click();
  await expect(panel.getByRole('alert').filter({ hasText: 'The camera is blocked' })).toBeVisible();
  await panel.getByRole('button', { name: /^Join 1/ }).click();
  await hears(theo.page, 1);
  await hears(page, 1);
  await turnOn(theo.page);
  await expect(theo.page.getByText('The camera is blocked')).toBeVisible();
  await expect(theo.page.getByRole('button', { name: 'Turn camera on' })).toBeEnabled();
  await hears(page, 1);
  await theo.ctx.close();
});

test('cameras never cover the game, and nothing overlaps', async ({ page, browser }, info) => {
  const code = await host(page);
  const theo = await other(browser, page, code, 'Theo');
  await joinCall(page);
  await joinCall(theo.page);
  await page.getByRole('button', { name: /^Tic-tac-toe/ }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.locator('.game-stage')).toBeVisible();
  const box = (s: string) => page.locator(s).evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect);
  const [slot, main] = [isPhone(info) ? '.call-bar-row' : '.topbar .call-slot', '.room-main'];
  const before = [await box(slot), await box(main)];
  await turnOn(page);
  await turnOn(theo.page);
  await openTray(page, info);
  await sees(page, 1);
  await expect(shown(page)).toHaveCount(2);
  expect(await box(slot)).toEqual(before[0]);
  const tiles = await box('.call-tiles');
  const game = await box(main);
  if (isPhone(info)) expect(tiles.bottom).toBeLessThan(game.top);
  else {
    expect(game).toEqual(before[1]);
    expect(tiles.left).toBeGreaterThan(game.right);
    // The section keeps its height whatever the number of cameras.
    await turnOff(theo.page);
    await expect(shown(page)).toHaveCount(1);
    expect(await box('.call-tiles')).toEqual(tiles);
  }
  await expectNoHorizontalScroll(page);
  await theo.ctx.close();
});
