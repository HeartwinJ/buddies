// Screenshots the card games mid-game at phone portrait/landscape and desktop sizes (the app is dark-only).
// Bots play via sockets; the browser joins as the first bot (same token). Reports horizontal overflow and a
// game stage that needs scrolling.
// Usage: URL=http://localhost:3112 [VP=p390,desk] node scripts/screens-cards.mjs [outDir] [game ...]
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
const ORDER = '3456789TJQKA2';

/** One bot action for the player to move (null = nothing to do). */
const BOT = {
  gofish: (v) => {
    const me = v.players.indexOf(v.me);
    const t = v.players.findIndex((_, i) => i !== me && v.handCounts[i] > 0);
    return { type: 'ask', target: v.players[t], rank: v.hand[0][0] };
  },
  rummy: (v) => (v.phase === 'draw' ? { type: 'draw', from: 'stock' } : { type: 'discard', card: v.hand.find((c) => c !== v.tookDiscard) }),
  president: (v) => {
    if (v.phase !== 'play') return null;
    const top = v.pile[v.pile.length - 1];
    const need = top ? top.cards.length : 1;
    const sorted = [...v.hand].sort((a, b) => ORDER.indexOf(a[0]) - ORDER.indexOf(b[0]));
    for (const c of sorted) {
      const same = sorted.filter((x) => x[0] === c[0]);
      if (same.length >= need && (!top || ORDER.indexOf(c[0]) > ORDER.indexOf(top.cards[0][0]))) return { type: 'play', cards: same.slice(0, need) };
    }
    return { type: 'pass' };
  },
  poker: (v) => (v.options ? { type: v.options.canCheck ? 'check' : 'call' } : null),
};
const PLAYERS = { gofish: 3, rummy: 3, president: 4, poker: 5 };
const MOVES = { gofish: 6, rummy: 7, president: 7, poker: 6 };
const idsOf = (v) => v.players ?? v.seats.map((x) => x.id);

const browser = await chromium.launch();
const problems = [];

async function shoot(game, token, code, phase, extra) {
  // All viewports at once, so timed phases (e.g. the poker showdown) are still on screen for every shot.
  await Promise.all(
    VIEWPORTS.map(async (vp) => {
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
        [token],
      );
      const page = await ctx.newPage();
      await page.goto(`${URL}/r/${code}`);
      await page.waitForSelector('.game-stage');
      await page.waitForTimeout(600);
      if (extra) await extra(page);
      const file = `${out}/${game}-${phase}-${vp.name}.png`;
      await page.screenshot({ path: file });
      const m = await page.evaluate(() => {
        const st = document.querySelector('.game-stage');
        return {
          hscroll: document.documentElement.scrollWidth > innerWidth + 1,
          stageOverflowY: st ? st.scrollHeight - st.clientHeight : 0,
          stageOverflowX: st ? st.scrollWidth - st.clientWidth : 0,
          // Elements whose bottom edge sticks out below the stage's visible area (to find what causes a scroll).
          below: st
            ? [...st.querySelectorAll('*')]
                .filter((el) => el.getBoundingClientRect().bottom > st.getBoundingClientRect().bottom + 1)
                .slice(0, 4)
                .map((el) => `${el.tagName.toLowerCase()}.${[...el.classList].join('.')}`)
            : [],
        };
      });
      if (m.hscroll || m.stageOverflowY > 1 || m.stageOverflowX > 1) problems.push(`${file}: ${JSON.stringify(m)}`);
      await ctx.close();
    }),
  );
}

for (const game of Object.keys(BOT)) {
  if (only.length && !only.includes(game)) continue;
  const names = ['Alice', 'Bob', 'Carol', 'Dan', 'Eve'].slice(0, PLAYERS[game]);
  const tokens = names.map((n) => rnd(n[0].toLowerCase()));
  const socks = names.map(() => io(URL, { transports: ['websocket'], forceNew: true }));
  const states = [];
  socks.forEach((s, i) => s.on('room:state', (st) => (states[i] = st)));
  const c = await ack(socks[0], 'room:create', { name: names[0], token: tokens[0] });
  for (let i = 1; i < socks.length; i++) await ack(socks[i], 'room:join', { code: c.code, name: names[i], token: tokens[i] });
  // Turn timer on by default so the game bar shows its pill (TURN_TIMER=0 to turn it off).
  await ack(socks[0], 'room:select', { gameId: game, options: { turnTimer: Number(process.env.TURN_TIMER ?? 30) } });
  const st = await ack(socks[0], 'room:start');
  if (!st.ok) throw new Error(`${game}: ${st.error}`);
  await wait(200);
  const viewOf = (i) => ({ ...states[i].game.view, me: states[i].you });
  const seatToBot = (seat) => states.findIndex((s) => s.you === idsOf(states[0].game.view)[seat]);
  // Play until enough moves were made and it's Alice's turn.
  for (let k = 0; k < 200; k++) {
    const v0 = states[0].game.view;
    const turn = v0.turn;
    const aliceTurn = idsOf(v0)[turn] === states[0].you;
    if (k >= MOVES[game] && aliceTurn) break;
    const b = seatToBot(turn);
    const a = BOT[game](viewOf(b));
    if (!a) break;
    const r = await ack(socks[b], 'game:action', a);
    if (!r.ok) console.warn(game, 'move', k, r.error);
    await wait(40);
    if (game === 'rummy' && aliceTurn && states[0].game.view.phase === 'play' && k >= MOVES[game]) break;
  }
  await wait(200);
  // Select a card in Alice's hand so the selection UI shows.
  await shoot(game, tokens[0], c.code, 'mid', async (page) => {
    const btn = page.locator('.pc-hand button.pc:not(:disabled)').first();
    if (await btn.count()) await btn.click({ position: { x: 8, y: 30 }, timeout: 3000 }).catch(() => btn.click({ force: true, position: { x: 8, y: 30 } }));
    await page.waitForTimeout(250);
  });
  if (game === 'poker') {
    // Check/call the hand down to the showdown.
    for (let k = 0; k < 60 && states[0].game.view.street !== 'handEnd'; k++) {
      const b = seatToBot(states[0].game.view.turn);
      await ack(socks[b], 'game:action', BOT.poker(viewOf(b)));
      await wait(40);
    }
    await wait(200);
    await shoot(game, tokens[0], c.code, 'showdown');
  }
  socks.forEach((s) => s.close());
  console.log('shot', game);
}
await browser.close();
console.log(problems.length ? `\nLayout problems:\n${problems.join('\n')}` : '\nNo overflow detected');
process.exit(0);
