// Screenshots every 2-player game mid-game and after a win, at phone portrait/landscape and desktop sizes.
// Moves are played by two socket bots; the browser joins as the first bot's player (same token).
// Also reports horizontal overflow and a game stage that needs scrolling.
// Usage: URL=http://localhost:3112 [VP=p390,desk] node scripts/screens-games.mjs [outDir] [game ...]
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { io } from 'socket.io-client';

const URL = process.env.URL ?? 'http://localhost:3000';
const out = process.argv[2] ?? 'screens';
const only = process.argv.slice(3);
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

// One action for the player to move, given their view.
const STEPS = {
  tictactoe: (v, k) => ({ type: 'place', cell: [0, 4, 1, 7, 6][k] }),
  fourinarow: (v, k) => ({ type: 'drop', col: [3, 3, 4, 2, 4, 5, 2][k] }),
  gomoku: (v, k) => {
    const c = Math.floor(v.size / 2);
    const p = [[0, 0], [1, 0], [0, 1], [1, 1], [-1, -1], [2, 2], [0, -1]][k];
    return { type: 'place', x: c + p[0], y: c + p[1] };
  },
  dots: (v, k) =>
    [
      { dir: 'h', r: 0, c: 0 },
      { dir: 'v', r: 0, c: 0 },
      { dir: 'h', r: 1, c: 0 },
      { dir: 'v', r: 0, c: 1 },
      { dir: 'h', r: 2, c: 2 },
      { dir: 'v', r: 1, c: 3 },
    ].map((l) => ({ type: 'line', ...l }))[k],
  reversi: (v) => ({ type: 'place', cell: v.valid[0] }),
  mancala: (v) => {
    const base = v.turn * 7;
    const pit = [2, 3, 1, 4, 0, 5].map((x) => base + x).find((i) => v.pits[i] > 0);
    return { type: 'sow', pit };
  },
  checkers: (v) => {
    const m = v.moves.find((x) => x.cap !== undefined) ?? v.moves[Math.min(1, v.moves.length - 1)];
    return { type: 'move', from: m.from, to: m.to };
  },
  seabattle: (v, k) => ({ type: 'fire', cell: (k * 23 + 11) % 100 }),
};
const MOVES = { tictactoe: 3, fourinarow: 6, gomoku: 6, dots: 5, reversi: 8, mancala: 4, checkers: 8, seabattle: 7 };

const browser = await chromium.launch();
const problems = [];

async function shoot(game, tokenA, code, phase) {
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
      [tokenA],
    );
    const page = await ctx.newPage();
    await page.goto(`${URL}/r/${code}`);
    await page.waitForSelector('.game-stage');
    await page.waitForTimeout(phase === 'end' ? 450 : 700);
    const file = `${out}/${game}-${phase}-${vp.name}.png`;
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
}

for (const game of Object.keys(STEPS)) {
  if (only.length && !only.includes(game)) continue;
  const tA = rnd('a');
  const tB = rnd('b');
  const a = io(URL, { transports: ['websocket'], forceNew: true });
  const b = io(URL, { transports: ['websocket'], forceNew: true });
  let sA, sB;
  a.on('room:state', (s) => (sA = s));
  b.on('room:state', (s) => (sB = s));
  const c = await ack(a, 'room:create', { name: 'Alice', token: tA });
  await ack(b, 'room:join', { code: c.code, name: 'Bob', token: tB });
  await ack(a, 'room:select', { gameId: game, options: {} });
  const st = await ack(a, 'room:start');
  if (!st.ok) throw new Error(`${game}: ${st.error}`);
  await wait(150);
  const bySeat = (i) => (sA.game.seats[i] === sA.you ? [a, () => sA] : [b, () => sB]);
  if (game === 'seabattle') {
    await ack(b, 'game:action', { type: 'randomize' });
    await ack(b, 'game:action', { type: 'ready', ready: true });
    await ack(a, 'game:action', { type: 'randomize' });
    await shoot(game, tA, c.code, 'place');
    await ack(a, 'game:action', { type: 'ready', ready: true });
    await wait(100);
  }
  for (let k = 0; k < MOVES[game]; k++) {
    const turn = sA.game.view.turn;
    const [sock, view] = bySeat(turn);
    const r = await ack(sock, 'game:action', STEPS[game](view().game.view, k));
    if (!r.ok) console.warn(game, 'move', k, r.error);
    await wait(game === 'mancala' ? 60 : 40);
  }
  await wait(200);
  await shoot(game, tA, c.code, 'mid');
  // Bob resigns so Alice (the viewer) sees the winner celebration.
  await ack(b, 'room:resign');
  await wait(150);
  await shoot(game, tA, c.code, 'end');
  a.close();
  b.close();
  console.log('shot', game);
}
await browser.close();
console.log(problems.length ? `\nLayout problems:\n${problems.join('\n')}` : '\nNo overflow detected');
process.exit(0);
