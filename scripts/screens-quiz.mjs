// Screenshots a 3-player Quick Quiz: get ready, question, answered, reveal + leaderboard, final podium.
// Players are socket bots; browser pages join as those players (same token) at desktop and phone sizes,
// light and dark. Alice answers by clicking in her desktop page. Reports horizontal overflow / stage scrolling.
// Usage: URL=http://localhost:3143 node scripts/screens-quiz.mjs [outDir]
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
const until = async (pred, ms = 30000) => {
  const end = Date.now() + ms;
  while (!pred()) {
    if (Date.now() > end) throw new Error('timeout waiting for game state');
    await wait(50);
  }
};

const c = await ack(bots[0].sock, 'room:create', { name: NAMES[0], token: bots[0].token });
for (const b of bots.slice(1)) await ack(b.sock, 'room:join', { code: c.code, name: b.name, token: b.token });
await ack(bots[0].sock, 'room:select', { gameId: 'quiz', options: { count: 10, time: 20, category: 'mixed', difficulty: 'mixed' } });

const browser = await chromium.launch();
// [player index, viewport name, width, height, mobile, theme ('light' | 'dark' = explicit | 'system-dark')]
const PAGES = [
  [0, 'desk', 1280, 800, false, 'light'],
  [0, 'desk', 1280, 800, false, 'dark'],
  [1, 'p390', 390, 844, true, 'light'],
  [1, 'p390', 390, 844, true, 'system-dark'],
  [2, 'land', 844, 390, true, 'light'],
  [2, 'land', 844, 390, true, 'system-dark'],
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
      const file = `${out}/quiz-${phase}-${name}.png`;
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

/** Plays one question: Alice clicks in the browser (or answers via socket), others answer via socket. */
async function round(k, { shots = false } = {}) {
  await until(() => view()?.phase === 'question' && view()?.index === k);
  await wait(500);
  if (shots) await shootAll('question');
  const n = view().question.options.length;
  if (shots) {
    await pages[0].page.click(`.qz-tile >> nth=${k % n}`);
    await ack(bots[1].sock, 'game:action', { type: 'answer', choice: (k + 1) % n });
    await wait(400);
    await shootAll('answered');
  } else {
    await ack(bots[0].sock, 'game:action', { type: 'answer', choice: k % n });
    await ack(bots[1].sock, 'game:action', { type: 'answer', choice: (k + 1) % n });
  }
  await wait(300);
  await ack(bots[2].sock, 'game:action', { type: 'answer', choice: (k * 3) % n });
  await until(() => view()?.phase === 'reveal');
  if (shots) {
    await wait(1700); // let the leaderboard reorder
    await shootAll('reveal');
  }
  for (const b of bots) await ack(b.sock, 'game:action', { type: 'next' });
}

await round(0);
await round(1);
await round(2, { shots: true });
for (let k = 3; k < 10; k++) await round(k);
await until(() => bots[0].state?.status === 'ended');
await wait(1500);
await shootAll('final');

for (const b of bots) b.sock.close();
await browser.close();
console.log(problems.length ? `\nLayout problems:\n${problems.join('\n')}` : '\nNo overflow detected');
process.exit(0);
