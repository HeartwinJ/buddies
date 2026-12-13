// Screenshots a 3-player Boomtown game after some bot turns: board + side panel at desktop and phone sizes,
// an open deed, the trades / districts panels, the trade dialog and an auction. Reports horizontal overflow.
// Usage: URL=http://localhost:3302 node scripts/screens-boomtown.mjs [outDir]
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { io } from 'socket.io-client';

const URL = process.env.URL ?? 'http://localhost:3000';
const out = process.argv[2] ?? 'screens';
mkdirSync(out, { recursive: true });

const ack = (s, ev, ...args) => new Promise((r) => s.emit(ev, ...args, r));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = (c) => c + Math.random().toString(36).slice(2).padEnd(32, c);

const NAMES = ['Alice', 'Bongani', 'Chloé'];
const bots = NAMES.map((name) => ({ name, token: rnd(name[0].toLowerCase()), sock: io(URL, { transports: ['websocket'], forceNew: true }), state: null }));
for (const b of bots) b.sock.on('room:state', (s) => (b.state = s));
const view = () => bots[0].state?.game?.view;
const botOf = (id) => bots.find((b) => b.state?.you === id);

const c = await ack(bots[0].sock, 'room:create', { name: NAMES[0], token: bots[0].token });
for (const b of bots.slice(1)) await ack(b.sock, 'room:join', { code: c.code, name: b.name, token: b.token });
await ack(bots[0].sock, 'room:select', { gameId: 'boomtown', options: { cash: 1500, limit: 't60', auctions: 'on', buildings: 'limited', turnTimer: Number(process.env.TURN_TIMER ?? 30) } });
await ack(bots[0].sock, 'room:start');
await wait(300);

/** Bots play: buy everything they land on, end turns. Stops when it's Alice's turn after `turns` turns. */
async function play(turns, { stopOnAuction = false } = {}) {
  for (let k = 0; k < 400 && turns > 0; k++) {
    const v = view();
    if (!v || v.phase === 'over') return;
    if (v.phase === 'auction') {
      if (stopOnAuction) return;
      for (const b of bots) await ack(b.sock, 'game:action', { type: 'pass' });
      await wait(30);
      continue;
    }
    const d = v.debts[0];
    if (d) {
      await ack(botOf(d.from).sock, 'game:action', { type: 'bankrupt' });
      await wait(30);
      continue;
    }
    const cur = v.players[v.turn].id;
    const b = botOf(cur);
    if (v.phase === 'roll') await ack(b.sock, 'game:action', { type: 'roll' });
    else if (v.phase === 'buy') {
      const r = await ack(b.sock, 'game:action', { type: 'buy' });
      if (!r.ok) await ack(b.sock, 'game:action', { type: 'decline' });
    } else if (v.phase === 'done') {
      await ack(b.sock, 'game:action', { type: 'end' });
      turns--;
    }
    await wait(30);
  }
}
await play(12);

const browser = await chromium.launch();
const PAGES = [
  [0, 'desk', 1280, 800, false],
  [1, 'p390', 390, 844, true],
  [1, 'p360', 360, 740, true],
  [2, 'land', 844, 390, true],
];
const pages = [];
for (const [pi, vp, width, height, mobile] of PAGES) {
  const ctx = await browser.newContext({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1 });
  await ctx.addInitScript(
    ([t, n]) => {
      localStorage.setItem('buddies.token', t);
      localStorage.setItem('buddies.name', n);
    },
    [bots[pi].token, NAMES[pi]],
  );
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.error('page error', vp, e.message));
  await page.goto(`${URL}/r/${c.code}`);
  await page.waitForSelector('.bt-board');
  pages.push({ page, name: vp });
}

const problems = [];
/** Waits until the board has finished playing back what happened. */
const settled = (page) => page.waitForFunction(() => !document.querySelector('.bt[data-playing]'), null, { timeout: 30000 }).catch(() => {});
async function shootAll(phase) {
  await wait(700);
  for (const { page, name } of pages) {
    await settled(page);
    await page.screenshot({ path: `${out}/boomtown-${phase}-${name}.png` });
    const h = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
    if (h) problems.push(`${phase} ${name}: horizontal scroll`);
  }
}
await shootAll('board');

// Full-page phone shot (side panel below the board).
await pages[2].page.screenshot({ path: `${out}/boomtown-full-p390.png`, fullPage: true });
await pages[2].page.evaluate(() => document.querySelector('.game-stage')?.scrollTo(0, 99999));
await pages[2].page.screenshot({ path: `${out}/boomtown-scrolled-p390.png` });

// A deed on desktop and phone.
for (const i of [0, 2]) {
  const { page, name } = pages[i];
  await page.locator('.bt-sp').nth(11).click();
  await wait(300);
  await page.screenshot({ path: `${out}/boomtown-deed-${name}.png` });
  await page.keyboard.press('Escape');
}
// Trades and Districts panels on desktop and phone.
for (const i of [0, 2]) {
  const { page, name } = pages[i];
  for (const panel of ['Trades', 'Districts']) {
    await page.locator('.bt-sidebtn', { hasText: panel }).click();
    await wait(400);
    await page.screenshot({ path: `${out}/boomtown-${panel.toLowerCase()}-${name}.png` });
    await page.keyboard.press('Escape');
    await wait(200);
  }
}
// Trade dialog: from a player's ⇄ button on desktop, from the player strip on phone.
{
  const { page, name } = pages[0];
  await page.locator('.bt-tradebtn').first().click();
  await wait(300);
  await page.screenshot({ path: `${out}/boomtown-trade-${name}.png` });
  await page.keyboard.press('Escape');
}
{
  const { page, name } = pages[2];
  await page.locator('.bt-chipp').nth(0).click();
  await wait(300);
  await page.screenshot({ path: `${out}/boomtown-player-${name}.png` });
  await page.locator('.bt-acts .btn', { hasText: 'Trade with' }).click();
  await wait(300);
  await page.screenshot({ path: `${out}/boomtown-trade-${name}.png` });
  await page.keyboard.press('Escape');
}

// Play on until an auction starts (decline instead of buying), then shoot it.
for (let k = 0; k < 200; k++) {
  const v = view();
  if (v.phase === 'auction' || v.phase === 'over') break;
  const b = botOf(v.players[v.turn].id);
  if (v.debts[0]) await ack(botOf(v.debts[0].from).sock, 'game:action', { type: 'bankrupt' });
  else if (v.phase === 'roll') await ack(b.sock, 'game:action', { type: 'roll' });
  else if (v.phase === 'buy') await ack(b.sock, 'game:action', { type: 'decline' });
  else if (v.phase === 'done') await ack(b.sock, 'game:action', { type: 'end' });
  await wait(30);
}
if (view().phase === 'auction') {
  await ack(bots[1].sock, 'game:action', { type: 'bid', amount: 40 });
  await shootAll('auction');
}

// Someone who joins mid-game watches: the game bar shows the standard Spectating chip.
for (const [vp, width, height, mobile] of [
  ['desk', 1280, 800, false],
  ['p360', 360, 740, true],
  ['land', 844, 390, true],
]) {
  const ctx = await browser.newContext({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1 });
  await ctx.addInitScript(
    ([t]) => {
      localStorage.setItem('buddies.token', t);
      localStorage.setItem('buddies.name', 'Dev');
    },
    [rnd('d')],
  );
  const page = await ctx.newPage();
  await page.goto(`${URL}/r/${c.code}`);
  await page.waitForSelector('.bt-board');
  await wait(500);
  await page.screenshot({ path: `${out}/boomtown-spectator-${vp}.png` });
  if (!(await page.locator('.game-bar .chip', { hasText: 'Spectating' }).count())) problems.push(`spectator ${vp}: no Spectating chip`);
  await ctx.close();
}

console.log(problems.length ? problems.join('\n') : 'no overflow problems');
await browser.close();
for (const b of bots) b.sock.close();
