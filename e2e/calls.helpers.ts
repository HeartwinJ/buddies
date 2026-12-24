// What the browser tests of calls share: people with accounts, getting into a call, and what really arrives.
import { expect, type Browser, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import { CALLS_URL, FAKE_SFU, OWNER, createRoom, joinRoom, openPanel } from './helpers';
import { LOCAL_RTC_ARGS } from './sfu/chromium';

/** Browsers with a microphone that beeps once a second, and a camera with a moving picture. */
export const withDevices = {
  baseURL: CALLS_URL,
  permissions: ['microphone', 'camera'],
  launchOptions: { args: [...LOCAL_RTC_ARGS, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] },
};

/** Which of a page's connections the SFU has a microphone from. Other tests use the same SFU at the same time. */
export async function publishing(page: Page): Promise<string[]> {
  const all = (await (await page.request.get(`${FAKE_SFU.url}/state`)).json()).publishing as string[];
  const mine = await page.evaluate(() => (window as any).pcs.map((pc: RTCPeerConnection) => /a=ice-ufrag:(\S+)/.exec(pc.localDescription?.sdp ?? '')?.[1]));
  return all.filter((u) => mine.includes(u));
}
export const PASSWORD = 'a-good-password';
export const unique = (name: string) => `${name}-${Date.now().toString(36)}${Math.floor(Math.random() * 46656).toString(36)}`;

export const post = (page: Page, path: string, body: object) =>
  page.evaluate(
    async ([path, body]) => (await fetch(`/api${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json(),
    [path, body] as const,
  );

/** Notes a page's connections, so a test can check what is really heard. */
export async function noteConnections(page: Page) {
  await page.context().addInitScript(() => {
    const w = window as any;
    w.pcs = [];
    const Real = w.RTCPeerConnection;
    w.RTCPeerConnection = class extends Real {
      constructor(c: unknown) {
        super(c);
        w.pcs.push(this);
      }
      setRemoteDescription(d: RTCSessionDescriptionInit) {
        const self = this as any;
        self.offers = (self.offers ?? 0) + (d.type === 'offer' ? 1 : 0);
        return super.setRemoteDescription(d);
      }
    };
  });
}
/** How many people's sound arrives here right now. */
export const heard = (page: Page) =>
  page.evaluate(async () => {
    const energy = async () => {
      const all = new Map<string, number>();
      for (const [i, pc] of (window as any).pcs.entries()) {
        if (pc.connectionState !== 'connected') continue;
        for (const s of (await pc.getStats()).values()) if (s.type === 'inbound-rtp' && s.kind === 'audio') all.set(`${i} ${s.id}`, s.totalAudioEnergy);
      }
      return all;
    };
    const before = await energy();
    await new Promise((r) => setTimeout(r, 1500));
    return [...(await energy())].filter(([k, v]) => v - (before.get(k) ?? 0) > 0.001).length;
  });
export const hears = (page: Page, n: number) => expect.poll(() => heard(page), { timeout: 20_000 }).toBe(n);

/** The owner's cookies, kept between tests: they may only sign in so often. */
let owner: Awaited<ReturnType<BrowserContext['cookies']>> = [];
/** Sign this page's browser in as the owner. */
export const accountOwner = async (page: Page) => {
  await page.context().addCookies(owner);
  await page.goto('/');
  // Signed out by the last test, or not signed in yet.
  const { user } = await page.evaluate(async () => (await fetch('/api/session')).json());
  if (user) return;
  await post(page, '/login', OWNER);
  owner = await page.context().cookies();
};
/** Sign this page's browser in to a new account. */
export async function newAccount(ownerPage: Page, page: Page) {
  const username = unique('caller');
  const { token } = await post(ownerPage, '/admin/invites', {});
  // From an address of its own, as with real people. From one address, only so many can sign up.
  const byte = () => Math.floor(Math.random() * 256);
  await page.context().setExtraHTTPHeaders({ 'X-Forwarded-For': `10.${byte()}.${byte()}.${byte()}` });
  const { user } = await post(page, '/invites/accept', { token, username, password: PASSWORD });
  expect(user).toBeTruthy();
  await page.context().setExtraHTTPHeaders({});
  return username;
}

/** Sam hosts a room, signed in. */
export async function host(page: Page) {
  await noteConnections(page);
  await accountOwner(page);
  return createRoom(page, 'Sam');
}
/** Someone else in the room, in their own browser; with an account unless `guest`. */
export async function other(browser: Browser, hostPage: Page, code: string, name: string, { guest = false, phone = false } = {}) {
  const r = await joinRoom(browser, code, name, phone, CALLS_URL);
  await noteConnections(r.page);
  await r.ctx.grantPermissions(['microphone', 'camera']);
  if (!guest) await newAccount(hostPage, r.page);
  await r.page.reload();
  await expect(r.page.getByRole('heading', { name: /Pick a game/ })).toBeVisible();
  return r;
}
export const joinButton = (page: Page) => page.getByRole('button', { name: /^(Join call|Start call)/ }).first();
/** Through the panel with the microphone check, and into the call. */
export async function joinCall(page: Page, { muted = false } = {}) {
  await joinButton(page).click();
  const panel = page.getByRole('complementary', { name: /Join the call|Start a call/ });
  await expect(panel.getByRole('combobox', { name: 'Microphone' })).toBeEnabled();
  if (muted) await panel.getByLabel('Join muted').check({ force: true });
  await panel.getByRole('button', { name: /^(Join \d+|Start call)/ }).click();
  await expect(page.getByRole('button', { name: 'Leave call' })).toBeVisible();
  await expect(page.getByRole('button', { name: muted ? 'Unmute' : 'Mute', exact: true })).toBeVisible();
}
export const leaveCall = (page: Page) => page.getByRole('button', { name: 'Leave call' }).click();
export const speakingMarks = (page: Page) => page.locator('.topbar-avatars .voice-ring, .call-bar .voice-ring').count();

export async function people(page: Page, info: TestInfo) {
  await openPanel(page, info);
  await page.getByRole('tab', { name: /People/ }).click();
}
/** Send an event as this page's own session would, from a socket of its own; for what the UI doesn't offer. */
export const emitAs = (page: Page, code: string, event: string, payload: object) =>
  page.evaluate(
    async ([code, event, payload]) => {
      const load = document.createElement('script');
      load.src = '/socket.io/socket.io.js';
      document.head.append(load);
      await new Promise((r) => (load.onload = r));
      const s = (window as any).io({ forceNew: true });
      await s.emitWithAck('room:join', { code, name: 'x', token: localStorage.getItem('buddies.token') });
      const session = 'a'.repeat(32);
      const joined = event === 'call:publish' ? await s.emitWithAck('call:join', { session, muted: false, talk: true }) : null;
      const r = await s.emitWithAck(event, { session, ...(payload as object) });
      s.disconnect();
      return { joined: joined?.ok, r };
    },
    [code, event, payload] as const,
  );
