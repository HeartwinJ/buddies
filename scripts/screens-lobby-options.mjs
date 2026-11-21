// Screenshots the lobby footer with a game selected (desktop, phones, landscape; light and dark) and prints which
// option controls the lobby shows, e.g. to check conditional (showIf) options.
// Usage: URL=http://localhost:3321 node scripts/screens-lobby-options.mjs [outDir] [gameId] [options-json]
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { io } from 'socket.io-client';

const URL = process.env.URL ?? 'http://localhost:3000';
const out = process.argv[2] ?? 'screens';
const gameId = process.argv[3] ?? 'snakes';
const options = JSON.parse(process.argv[4] ?? '{}');
mkdirSync(out, { recursive: true });

const ack = (s, ev, ...args) => new Promise((r) => s.emit(ev, ...args, r));
const rnd = (c) => c + Math.random().toString(36).slice(2).padEnd(32, c);
const host = { token: rnd('h'), sock: io(URL, { transports: ['websocket'], forceNew: true }) };
const guest = { token: rnd('g'), sock: io(URL, { transports: ['websocket'], forceNew: true }) };
const c = await ack(host.sock, 'room:create', { name: 'Host', token: host.token });
await ack(guest.sock, 'room:join', { code: c.code, name: 'Guest', token: guest.token });
const sel = await ack(host.sock, 'room:select', { gameId, options });
if (!sel.ok) throw new Error(sel.error);

const browser = await chromium.launch();
const VIEWPORTS = [
  ['desk', 1280, 800, false],
  ['p390', 390, 844, true],
  ['p360', 360, 740, true],
  ['land', 844, 390, true],
];
const tag = Object.values(options).join('-') || 'default';
await Promise.all(
  VIEWPORTS.flatMap(([name, width, height, mobile]) =>
    ['light', 'dark'].map(async (theme) => {
      const ctx = await browser.newContext({
        viewport: { width, height },
        isMobile: mobile,
        hasTouch: mobile,
        deviceScaleFactor: mobile ? 2 : 1,
        colorScheme: theme,
      });
      await ctx.addInitScript(
        ([t]) => {
          localStorage.setItem('buddies.token', t);
          localStorage.setItem('buddies.name', 'Host');
        },
        [host.token],
      );
      const page = await ctx.newPage();
      page.on('pageerror', (e) => console.error('page error', name, e.message));
      await page.goto(`${URL}/r/${c.code}`);
      await page.waitForSelector('.lobby-footer');
      await page.waitForTimeout(500);
      const labels = await page.$$eval('.lobby-options label > span:first-child', (els) => els.map((e) => e.textContent));
      await page.locator('.lobby-footer').screenshot({ path: `${out}/lobby-${gameId}-${tag}-${name}-${theme}.png` });
      if (name === 'desk' && theme === 'light') console.log('options shown:', labels.join(' | '));
      await ctx.close();
    }),
  ),
);
host.sock.close();
guest.sock.close();
await browser.close();
process.exit(0);
