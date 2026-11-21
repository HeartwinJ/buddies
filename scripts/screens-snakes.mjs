// Screenshots a 4-player Snakes and Ladders game mid-game (incl. mid-animation) and after a win, at desktop,
// phone portrait and phone landscape, light and dark. Players are socket bots; browser pages join as those
// players (same token). Reports horizontal overflow / stage scrolling.
// Usage: URL=http://localhost:3308 node scripts/screens-snakes.mjs [outDir] [board=classic|random]
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { io } from 'socket.io-client';

const URL = process.env.URL ?? 'http://localhost:3000';
const out = process.argv[2] ?? 'screens';
const boardOpt = process.argv[3] ?? 'classic';
mkdirSync(out, { recursive: true });

const ack = (s, ev, ...args) => new Promise((r) => s.emit(ev, ...args, r));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = (c) => c + Math.random().toString(36).slice(2).padEnd(32, c);

const NAMES = ['Alice', 'Bongani', 'Chloé', 'Dmitri'];
const bots = NAMES.map((name) => ({
  name,
  token: rnd(name[0].toLowerCase()),
  sock: io(URL, { transports: ['websocket'], forceNew: true }),
  state: null,
}));
for (const b of bots) b.sock.on('room:state', (s) => (b.state = s));
const view = () => bots[0].state?.game?.view;

const c = await ack(bots[0].sock, 'room:create', { name: NAMES[0], token: bots[0].token });
for (const b of bots.slice(1)) await ack(b.sock, 'room:join', { code: c.code, name: b.name, token: b.token });
await ack(bots[0].sock, 'room:select', { gameId: 'snakes', options: { finish: 'bounce', board: boardOpt, seed: '', six: 'again', turnTimer: Number(process.env.TURN_TIMER ?? 30) } });

const browser = await chromium.launch();
// [player index, viewport name, width, height, mobile, theme]
const PAGES = [
  [0, 'desk', 1280, 800, false, 'light'],
  [0, 'desk', 1280, 800, false, 'dark'],
  [1, 'p390', 390, 844, true, 'light'],
  [1, 'p390', 390, 844, true, 'dark'],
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
    colorScheme: theme,
  });
  await ctx.addInitScript(
    ([t, n, th]) => {
      localStorage.setItem('buddies.token', t);
      localStorage.setItem('buddies.name', n);
      localStorage.setItem('buddies.theme', th);
    },
    [bots[pi].token, NAMES[pi], theme],
  );
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.error('page error', vp, e.message));
  await page.goto(`${URL}/r/${c.code}`);
  await page.waitForSelector('.lobby');
  pages.push({ page, name: `${vp}-${theme}` });
}

const problems = [];
async function shootAll(phase) {
  await Promise.all(
    pages.map(async ({ page, name }) => {
      const file = `${out}/snakes-${phase}-${name}.png`;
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
await wait(800);
await shootAll('start');

// Play some rolls via sockets, then one by clicking in Alice's desktop page and shoot mid-animation.
for (let k = 0; k < 14; k++) {
  const v = view();
  await ack(bots[v.turn].sock, 'game:action', { type: 'roll' });
}
await wait(200);
while (view().turn !== 0) await ack(bots[view().turn].sock, 'game:action', { type: 'roll' });
await wait(12000); // let the queued replays finish
await shootAll('mid');
await pages[0].page.click('.sl-roll');
await wait(900);
await shootAll('moving');

// Play to the end.
while (bots[0].state?.status !== 'ended') {
  const v = view();
  if (!v || v.winner !== null) break;
  await ack(bots[v.turn].sock, 'game:action', { type: 'roll' });
}
await wait(6000);
await shootAll('end');

for (const b of bots) b.sock.close();
await browser.close();
console.log(problems.length ? `\nLayout problems:\n${problems.join('\n')}` : '\nNo overflow detected');
process.exit(0);
