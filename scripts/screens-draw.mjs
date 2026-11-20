// Draw & Guess end-to-end screenshots: 3 browser players (desktop drawer, phone portrait, phone landscape)
// play a 1-round game: drawing, wrong / close / right guesses, the reveal, and the final podium.
// Also reports horizontal overflow and checks the canvas reached the other players.
// Usage: URL=http://localhost:3141 THEME=dark node scripts/screens-draw.mjs [outDir]
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const URL = process.env.URL ?? 'http://localhost:3000';
const theme = process.env.THEME === 'dark' ? 'dark' : 'light';
const out = process.argv[2] ?? 'screens';
mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
const mk = async (opts) => (await browser.newContext({ colorScheme: theme, ...opts })).newPage();
const desk = await mk({ viewport: { width: 1280, height: 800 } });
const phone = await mk({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
const land = await mk({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
const pages = { desk, phone, land };
const names = { desk: 'Alice', phone: 'Bob', land: 'Carol' };
let problems = 0;
const shot = async (label) => {
  for (const [k, p] of Object.entries(pages)) {
    await p.screenshot({ path: `${out}/draw-${theme}-${label}-${k}.png` });
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    if (overflow) {
      problems++;
      console.log(`! horizontal overflow: ${label} ${k}`);
    }
  }
};

await desk.goto(URL);
await desk.fill('input >> nth=0', names.desk);
await desk.click('text=Create a room');
await desk.waitForURL(/\/r\//);
const room = desk.url();
for (const k of ['phone', 'land']) {
  await pages[k].goto(room);
  await pages[k].fill('input', names[k]);
  await pages[k].click('button[type=submit]');
  await pages[k].waitForSelector('.lobby');
}
await desk.click('.game-card:has-text("Draw & Guess")');
await desk.selectOption('label:has-text("Rounds") select', '1');
await desk.waitForTimeout(300);
await desk.screenshot({ path: `${out}/draw-${theme}-lobby-desk.png` });
await desk.click('.lobby-footer button.btn-primary');
for (const p of Object.values(pages)) await p.waitForSelector('.dg');
await desk.waitForTimeout(400);
await shot('1-choose');

/** Who is drawing now, as a key of `pages`. */
const drawerKey = async () => {
  for (const [k, p] of Object.entries(pages)) if (await p.$('.dg-choices, .dg-tools')) return k;
  return null;
};

async function drawSomething(p) {
  const box = await (await p.$('.dg-canvas')).boundingBox();
  const at = (fx, fy) => [box.x + box.width * fx, box.y + box.height * fy];
  const line = async (pts) => {
    await p.mouse.move(...at(...pts[0]));
    await p.mouse.down();
    for (const pt of pts.slice(1)) await p.mouse.move(...at(...pt), { steps: 8 });
    await p.mouse.up();
  };
  // a house: walls, roof, door, sun
  await line([[0.3, 0.45], [0.3, 0.85], [0.7, 0.85], [0.7, 0.45], [0.3, 0.45]]);
  await line([[0.26, 0.47], [0.5, 0.2], [0.74, 0.47]]);
  await p.click('.dg-swatch >> nth=2');
  await p.click('.dg-size >> nth=2');
  await line([[0.45, 0.85], [0.45, 0.65], [0.55, 0.65], [0.55, 0.85]]);
  await p.click('.dg-swatch >> nth=4');
  await p.click('.dg-size >> nth=3');
  const sun = [];
  for (let i = 0; i <= 24; i++) sun.push([0.85 + 0.06 * Math.cos((i / 24) * 2 * Math.PI), 0.18 + 0.08 * Math.sin((i / 24) * 2 * Math.PI)]);
  await line(sun);
  // a stray stroke, then undo it
  await p.click('.dg-swatch >> nth=0');
  await line([[0.1, 0.9], [0.2, 0.95]]);
  await p.click('button[aria-label=Undo]');
}

const guess = async (p, text) => {
  await p.fill('.dg-guess input', text);
  await p.press('.dg-guess input', 'Enter');
  await p.waitForTimeout(350);
};

// ---- turn 1: desktop draws, phones guess ----
let turn = 0;
while (turn < 3) {
  const dk = await drawerKey();
  if (!dk) break;
  const dp = pages[dk];
  // Pick the longest word (so a "close" guess is possible).
  const choices = await dp.$$eval('.dg-choices .btn', (bs) => bs.map((b) => b.textContent.trim()));
  const longest = choices.reduce((a, b) => (b.replace(/[ -]/g, '').length > a.replace(/[ -]/g, '').length ? b : a));
  await dp.click(`.dg-choices .btn >> nth=${choices.indexOf(longest)}`);
  await dp.waitForSelector('.dg-tools');
  const word = (await dp.textContent('.dg-head .dg-answer')).trim();
  console.log(`turn ${turn + 1}: ${names[dk]} draws "${word}"`);
  await drawSomething(dp);
  await dp.waitForTimeout(500);
  const others = Object.keys(pages).filter((k) => k !== dk);
  // The drawing must have reached the others (count non-white pixels on their canvas).
  for (const k of others) {
    const ink = await pages[k].evaluate(() => {
      const c = document.querySelector('.dg-canvas');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 16) if (d[i] < 200 || d[i + 1] < 200 || d[i + 2] < 200) n++;
      return n;
    });
    if (ink < 50) {
      problems++;
      console.log(`! drawing did not reach ${k} (ink ${ink})`);
    }
  }
  if (turn === 0) {
    // Wrong, close and right guesses from the first guesser; the second one only guesses wrong for now.
    await guess(pages[others[0]], 'pineapple');
    await guess(pages[others[1]], 'zebra crossing');
    const close = word.length >= 5 ? word.slice(0, -1) + (word.endsWith('x') ? 'y' : 'x') : null;
    if (close) await guess(pages[others[0]], close);
    await shot('2-drawing');
    await guess(pages[others[0]], word.toUpperCase());
    // Guessers must never have the word in their DOM before guessing it.
    const leaked = await pages[others[1]].evaluate((w) => document.body.innerText.toLowerCase().includes(w), word);
    if (leaked) {
      problems++;
      console.log('! word visible to a guesser who has not guessed it');
    }
    await shot('3-guessed');
    await guess(pages[others[1]], word);
    await desk.waitForTimeout(400);
    await shot('4-reveal');
  } else {
    await shot(`6-drawer-${dk}`);
    for (const k of others) await guess(pages[k], word);
  }
  // reveal → next turn (5 s)
  await desk.waitForTimeout(5600);
  turn++;
}
await desk.waitForSelector('.dg-podium', { timeout: 10_000 });
await desk.waitForTimeout(800);
await shot('5-podium');
console.log(problems ? `${problems} problem(s)` : 'no problems found');
await browser.close();
process.exit(problems ? 1 : 0);
