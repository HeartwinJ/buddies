// The README screenshot: a room lobby with a few friends in it, seen by the host on a laptop.
// Usage: URL=http://localhost:3000 node scripts/screens-readme.mjs [outFile]
import { chromium } from 'playwright';
import { io } from 'socket.io-client';

const URL = process.env.URL ?? 'http://localhost:3000';
const out = process.argv[2] ?? 'docs/lobby.png';

const ack = (s, ev, ...args) => new Promise((r) => s.emit(ev, ...args, r));
const rnd = (c) => c + Math.random().toString(36).slice(2).padEnd(32, c);
const join = (name) => ({ name, token: rnd(name[0].toLowerCase()), sock: io(URL, { transports: ['websocket'], forceNew: true }) });

const host = join('Maya');
const guests = ['Theo', 'Priya', 'Sam'].map(join);
const c = await ack(host.sock, 'room:create', { name: host.name, token: host.token });
for (const g of guests) await ack(g.sock, 'room:join', { code: c.code, name: g.name, token: g.token });
const sel = await ack(host.sock, 'room:select', { gameId: 'codewords', options: {} });
if (!sel.ok) throw new Error(sel.error);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
await ctx.addInitScript(
  ([t, n]) => {
    localStorage.setItem('buddies.token', t);
    localStorage.setItem('buddies.name', n);
  },
  [host.token, host.name],
);
const page = await ctx.newPage();
page.on('pageerror', (e) => console.error('page error', e.message));
await page.goto(`${URL}/r/${c.code}`);
await page.waitForSelector('.lobby-footer');
await page.waitForTimeout(800);
await page.screenshot({ path: out });
console.log('wrote', out);
for (const p of [host, ...guests]) p.sock.close();
await browser.close();
process.exit(0);
