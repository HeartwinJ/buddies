// Screenshots Ludo mid-game (4 and 2 players) at phone portrait/landscape and desktop sizes.
// Bots play random moves over sockets until it's the first bot's turn to pick a token; the browser
// joins as that bot (same token). Also reports horizontal overflow and a game stage that needs scrolling.
// Usage: URL=http://localhost:3112 [VP=p390,desk] node scripts/screens-ludo.mjs [outDir]
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { io } from 'socket.io-client';

const URL = process.env.URL ?? 'http://localhost:3000';
const out = process.argv[2] ?? 'screens';
mkdirSync(out, { recursive: true });

const ack = (s, ev, ...args) => new Promise((r) => s.emit(ev, ...args, r));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = (c) => c + Math.random().toString(36).slice(2).padEnd(32, c);

const VIEWPORTS = [
  { name: 'p390', mobile: true, width: 390, height: 844 },
  { name: 'p360', mobile: true, width: 360, height: 740 },
  { name: 'land', mobile: true, width: 844, height: 390 },
  { name: 'desk', mobile: false, width: 1280, height: 800 },
].filter((vp) => !process.env.VP || process.env.VP.split(',').includes(vp.name));
const NAMES = ['Alice', 'Bob', 'Carol', 'Dave'];

const browser = await chromium.launch();
const problems = [];

for (const n of [4, 2]) {
  const tokens = NAMES.slice(0, n).map((x) => rnd(x[0].toLowerCase()));
  const socks = tokens.map(() => io(URL, { transports: ['websocket'], forceNew: true }));
  const states = [];
  socks.forEach((s, i) => s.on('room:state', (st) => (states[i] = st)));
  const c = await ack(socks[0], 'room:create', { name: NAMES[0], token: tokens[0] });
  for (let i = 1; i < n; i++) await ack(socks[i], 'room:join', { code: c.code, name: NAMES[i], token: tokens[i] });
  await ack(socks[0], 'room:select', { gameId: 'ludo', options: {} });
  const st = await ack(socks[0], 'room:start');
  if (!st.ok) throw new Error(st.error);
  await wait(150);
  for (let k = 0; k < 400; k++) {
    const g = states[0].game;
    const i = states.findIndex((s) => s.you === g.seats[g.view.turn]);
    if (k > 120 && i === 0 && g.view.phase === 'move') break;
    const v = states[i].game.view;
    const a = v.phase === 'roll' ? { type: 'roll' } : { type: 'move', token: v.movable[Math.floor(Math.random() * v.movable.length)] };
    await ack(socks[i], 'game:action', a);
    await wait(15);
  }
  await wait(200);
  for (const vp of VIEWPORTS) {
    const ctx = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      isMobile: vp.mobile,
      hasTouch: vp.mobile,
      deviceScaleFactor: vp.mobile ? 2 : 1,
    });
    await ctx.addInitScript(
      ([t]) => {
        localStorage.setItem('buddies.token', t);
        localStorage.setItem('buddies.name', 'Alice');
      },
      [tokens[0]],
    );
    const page = await ctx.newPage();
    await page.goto(`${URL}/r/${c.code}`);
    await page.waitForSelector('.game-stage');
    await page.waitForTimeout(800);
    const file = `${out}/ludo${n}-${vp.name}.png`;
    await page.screenshot({ path: file });
    const m = await page.evaluate(() => {
      const st = document.querySelector('.game-stage');
      return {
        hscroll: document.documentElement.scrollWidth > innerWidth + 1,
        stageOverflowY: st ? st.scrollHeight - st.clientHeight : 0,
        stageOverflowX: st ? st.scrollWidth - st.clientWidth : 0,
      };
    });
    if (m.hscroll || m.stageOverflowY > 1 || m.stageOverflowX > 1) problems.push(`${file}: ${JSON.stringify(m)}`);
    await ctx.close();
  }
  socks.forEach((s) => s.close());
  console.log('shot ludo', n);
}
await browser.close();
console.log(problems.length ? `\nLayout problems:\n${problems.join('\n')}` : '\nNo overflow detected');
process.exit(0);
