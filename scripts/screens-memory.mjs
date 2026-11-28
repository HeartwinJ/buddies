// Screenshots Memory mid-game (one card up), during a mismatch reveal, and at the end, at phone and desktop sizes.
// Four socket bots play (they remember every card they've seen); the browser joins as the first bot (same token).
// Also reports horizontal overflow and a game stage that needs scrolling.
// Usage: URL=http://localhost:3304 [VP=p390,desk] node scripts/screens-memory.mjs [outDir] [size ...]   (sizes: 4x4 4x6 6x6 6x8)
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { io } from 'socket.io-client';

const URL = process.env.URL ?? 'http://localhost:3000';
const out = process.argv[2] ?? 'screens';
const sizes = process.argv.slice(3).length ? process.argv.slice(3) : ['4x6', '6x8'];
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
const NAMES = ['Alice', 'Bob', 'Cara', 'Dmitri'];

const browser = await chromium.launch();
const problems = [];

/** `prepare` (optional) runs after the page has loaded, e.g. to start a short-lived reveal. */
async function shoot(tag, token, code, prepare) {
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
      [token],
    );
    const page = await ctx.newPage();
    await page.goto(`${URL}/r/${code}`);
    await page.waitForSelector('.game-stage');
    await page.waitForTimeout(700);
    if (prepare) {
      await prepare();
      await page.waitForTimeout(600);
    }
    const file = `${out}/memory-${tag}-${vp.name}.png`;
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

for (const size of sizes) {
  const tokens = NAMES.map((n) => rnd(n[0].toLowerCase()));
  const socks = NAMES.map(() => io(URL, { transports: ['websocket'], forceNew: true }));
  const states = [];
  socks.forEach((s, i) => s.on('room:state', (st) => (states[i] = st)));
  const c = await ack(socks[0], 'room:create', { name: NAMES[0], token: tokens[0] });
  for (let i = 1; i < socks.length; i++) await ack(socks[i], 'room:join', { code: c.code, name: NAMES[i], token: tokens[i] });
  await ack(socks[0], 'room:select', { gameId: 'memory', options: { size, icons: size === '6x8' ? 'mixed' : 'animals' } });
  const st = await ack(socks[0], 'room:start');
  if (!st.ok) throw new Error(st.error);
  await wait(150);

  // Shared memory of seen faces: index → face.
  const known = new Map();
  const view = () => states[0].game.view;
  const learn = () => view().cards.forEach((card, i) => card.face && known.set(i, card.face));
  const sockFor = (seat) => socks[states.findIndex((s) => s.you === states[0].game.seats[seat])];
  const flip = async (index) => {
    const v = view();
    const r = await ack(sockFor(v.next), 'game:action', { type: 'flip', index });
    if (!r.ok) console.warn('flip', index, r.error);
    await wait(40);
    learn();
  };
  /** One turn: take a known pair if any, else flip an unknown card and its partner if known, else another unknown. */
  const turn = async (forceMiss = false) => {
    const v = view();
    const open = v.cards.map((_, i) => i).filter((i) => v.cards[i].by === null);
    const unknown = open.filter((i) => !known.has(i));
    const byFace = new Map();
    for (const i of open) if (known.has(i)) (byFace.get(known.get(i)) ?? byFace.set(known.get(i), []).get(known.get(i))).push(i);
    // A card may already be up (turn started earlier): only the second one is left to flip.
    const half = v.phase === 'pick' && v.up.length === 1;
    const pair = forceMiss || half ? null : [...byFace.values()].find((l) => l.length === 2);
    if (pair) return (await flip(pair[0]), await flip(pair[1]));
    const first = half ? v.up[0] : (unknown[0] ?? open[0]);
    if (!half) await flip(first);
    const f = known.get(first);
    const partner = forceMiss ? null : open.find((i) => i !== first && known.get(i) === f);
    const second =
      partner ??
      (forceMiss ? open.find((i) => i !== first && known.has(i) && known.get(i) !== f) : undefined) ??
      unknown.find((i) => i !== first) ??
      open.find((i) => i !== first);
    await flip(second);
  };

  for (let k = 0; k < 7; k++) {
    await turn();
    if (view().phase === 'reveal') await wait(1600);
  }
  // Mid: Alice's turn with one card up, if we can get there.
  for (let g = 0; g < 20 && view().next !== 0; g++) {
    await turn();
    if (view().phase === 'reveal') await wait(1600);
  }
  if (view().next === 0) {
    const v = view();
    const i = v.cards.findIndex((card, j) => card.by === null && !known.has(j));
    await flip(i);
  }
  await wait(200);
  await shoot(`${size}-mid`, tokens[0], c.code);
  // Reveal: a fresh mismatch for each viewport (it only lasts 1.5 s).
  await shoot(`${size}-reveal`, tokens[0], c.code, async () => {
    if (view().phase === 'reveal') await wait(1600);
    await turn(true);
  });
  // Play to the end.
  for (let g = 0; g < 400 && states[0].status === 'playing'; g++) {
    if (view().phase === 'reveal') await wait(1600);
    await turn();
  }
  await wait(300);
  await shoot(`${size}-end`, tokens[0], c.code);
  socks.forEach((s) => s.close());
  console.log('shot', size, states[0].status);
}
await browser.close();
console.log(problems.length ? `\nLayout problems:\n${problems.join('\n')}` : '\nNo overflow detected');
process.exit(0);
