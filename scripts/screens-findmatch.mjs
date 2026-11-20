// Screenshots a 3-player Find Match: get ready, play, a wrong tap (lockout), reveal, final scores.
// Players are socket bots; browser pages join as those players (same token) at desktop and phone sizes,
// light and dark. Reports horizontal overflow / stage scrolling.
// Usage: URL=http://localhost:3303 node scripts/screens-findmatch.mjs [outDir]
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
const viewOf = (i) => bots[i].state?.game?.view;
const view = () => viewOf(0);
const until = async (pred, ms = 30000) => {
  const end = Date.now() + ms;
  while (!pred()) {
    if (Date.now() > end) throw new Error('timeout waiting for game state');
    await wait(50);
  }
};
/** Bot i's match with the centre card (bots only see their own card). */
const matchOf = (i) => {
  const v = viewOf(i);
  return v.mine.symbols.find((s) => v.centre.symbols.includes(s));
};

const c = await ack(bots[0].sock, 'room:create', { name: NAMES[0], token: bots[0].token });
for (const b of bots.slice(1)) await ack(b.sock, 'room:join', { code: c.code, name: b.name, token: b.token });
await ack(bots[0].sock, 'room:select', { gameId: 'findmatch', options: { rounds: 5 } });

const browser = await chromium.launch();
// [player index, viewport name, width, height, mobile, theme ('light' | 'dark' = explicit | 'system-dark')]
const PAGES = [
  [0, 'desk', 1280, 800, false, 'light'],
  [0, 'desk', 1280, 800, false, 'dark'],
  [1, 'p390', 390, 844, true, 'light'],
  [1, 'p390', 390, 844, true, 'system-dark'],
  [1, 'p360', 360, 740, true, 'light'],
  [1, 'p360', 360, 740, true, 'dark'],
  [2, 'land', 844, 390, true, 'light'],
  [2, 'land', 844, 390, true, 'dark'],
];
const pages = [];
for (const [pi, vp, width, height, mobile, theme] of PAGES) {
  const ctx = await browser.newContext({
    viewport: { width, height },
    isMobile: mobile,
    hasTouch: mobile,
    deviceScaleFactor: mobile ? 2 : 1,
    colorScheme: theme === 'light' ? 'light' : 'dark',
  });
  await ctx.addInitScript(
    ([t, n, th]) => {
      localStorage.setItem('buddies.token', t);
      localStorage.setItem('buddies.name', n);
      localStorage.setItem('buddies.theme', th === 'system-dark' ? 'system' : th);
    },
    [bots[pi].token, NAMES[pi], theme],
  );
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.error('page error', vp, e.message));
  await page.goto(`${URL}/r/${c.code}`);
  await page.waitForSelector('.lobby');
  pages.push({ page, name: `${vp}-${theme === 'light' ? 'light' : 'dark'}`, pi });
}

const problems = [];
async function shootAll(phase) {
  await Promise.all(
    pages.map(async ({ page, name }) => {
      const file = `${out}/findmatch-${phase}-${name}.png`;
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
    }),
  );
  console.log('shot', phase);
}

const st = await ack(bots[0].sock, 'room:start');
if (!st.ok) throw new Error(st.error);
await until(() => view()?.phase === 'ready');
await wait(400);
await shootAll('ready');

for (let k = 0; k < 5; k++) {
  await until(() => view()?.phase === 'play' && view()?.round === k);
  await wait(600);
  if (k === 1) {
    await shootAll('play');
    // Alice taps a wrong symbol in her desktop page.
    const v = viewOf(0);
    const idx = v.mine.symbols.findIndex((s) => s !== matchOf(0));
    await pages[0].page.dispatchEvent(`.fm-card.mine .fm-sym >> nth=${idx}`, 'pointerdown', { button: 0 });
    await wait(400);
    await shootAll('wrong');
    await wait(1300);
  }
  const w = k % 3;
  await ack(bots[w].sock, 'game:action', { type: 'tap', round: k, symbol: matchOf(w) });
  await until(() => view()?.phase === 'reveal');
  if (k === 1 || k === 2) {
    await wait(500);
    await shootAll(`reveal${k}`);
  }
}
await until(() => view()?.phase === 'done');
await wait(800);
await shootAll('done');

console.log(problems.length ? `layout problems:\n${problems.join('\n')}` : 'no layout overflow');
await browser.close();
for (const b of bots) b.sock.close();
