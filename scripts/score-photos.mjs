// Rates every Picsum photo as a jigsaw picture and writes server/src/jigsaw-photos.json, which the server picks from.
// Only needed when Picsum's collection changes or the rating does. Needs ImageMagick (`magick`) and a network.
// Usage: node scripts/score-photos.mjs [cache dir for the downloaded small copies]
//
// Each row is [id, width, height, blank, look]:
//   blank  % of piece-sized tiles (about 1000 per photo) with next to nothing in them: sky, fog, blur, black.
//   look   0–100: colourful, well lit, and with regions that differ, so pieces can be told apart.
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const OUT = new URL('../server/src/jigsaw-photos.json', import.meta.url);
const CACHE = process.argv[2] ?? path.join(tmpdir(), 'buddies-photo-scores');
const LONG = 480;
const PIECES = 1000;
/** A tile whose strongest colour channel varies less than this (standard deviation, 0–255) is blank. */
const FLAT = 5;
/** Rated well but dull to puzzle: the same planks, water, asphalt or paper all over. Picked out by eye. */
const SKIP = new Set([22, 32, 126, 143, 253, 295, 307, 325, 384, 680, 912, 1041, 1053, 1073]);
const exec = promisify(execFile);
mkdirSync(CACHE, { recursive: true });

async function get(url) {
  for (let tries = 1; ; tries++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      if (tries === 3) throw new Error(`${url}: ${err.message}`);
    }
  }
}

/** Runs `job` over `items`, `n` at a time. */
async function each(items, n, job) {
  const queue = [...items];
  await Promise.all(Array.from({ length: n }, async () => {
    while (queue.length) await job(queue.shift());
  }));
}

const clamp = (x) => Math.max(0, Math.min(1, x));
const sd = (n, sum, sq) => Math.sqrt(Math.max(0, sq / n - (sum / n) ** 2));

async function score(p) {
  const k = LONG / Math.max(p.width, p.height);
  const w = Math.round(p.width * k);
  const h = Math.round(p.height * k);
  const file = path.join(CACHE, `${p.id}.jpg`);
  if (!existsSync(file)) writeFileSync(file, await get(`https://picsum.photos/id/${p.id}/${w}/${h}.jpg`));
  const { stdout: px } = await exec('magick', [file, '-resize', `${w}x${h}!`, '-colorspace', 'sRGB', '-type', 'TrueColor', '-depth', '8', 'rgb:-'], { encoding: 'buffer', maxBuffer: 1e7 });
  const t = Math.round(Math.sqrt((w * h) / PIECES));
  let blank = 0;
  let tiles = 0;
  const means = [];
  for (let ty = 0; ty + t <= h; ty += t) {
    for (let tx = 0; tx + t <= w; tx += t) {
      const sum = [0, 0, 0];
      const sq = [0, 0, 0];
      for (let y = ty; y < ty + t; y++) {
        for (let x = tx; x < tx + t; x++) {
          for (let c = 0; c < 3; c++) {
            const v = px[(y * w + x) * 3 + c];
            sum[c] += v;
            sq[c] += v * v;
          }
        }
      }
      const n = t * t;
      if (Math.max(...sum.map((s, c) => sd(n, s, sq[c]))) < FLAT) blank++;
      tiles++;
      means.push(sum.map((s) => s / n));
    }
  }
  // Spread of a value over the tiles, and its mean.
  const stat = (f) => {
    const v = means.map(f);
    const sum = v.reduce((a, b) => a + b, 0);
    return { mean: sum / v.length, sd: sd(v.length, sum, v.reduce((a, b) => a + b * b, 0)) };
  };
  const light = stat(([r, g, b]) => 0.3 * r + 0.59 * g + 0.11 * b);
  const rg = stat(([r, g]) => r - g);
  const yb = stat(([r, g, b]) => (r + g) / 2 - b);
  const colour = Math.hypot(rg.sd, yb.sd) + 0.3 * Math.hypot(rg.mean, yb.mean);
  const look = 100 * (0.45 * clamp(colour / 50) + 0.3 * clamp(light.sd / 55) + 0.25 * clamp((light.mean - 25) / 65));
  return [Number(p.id), p.width, p.height, Math.round((100 * blank) / tiles), Math.round(look)];
}

const pages = [];
await each(Array.from({ length: 40 }, (_, i) => i + 1), 8, async (page) => {
  pages.push(...JSON.parse(await get(`https://picsum.photos/v2/list?page=${page}&limit=30`)));
});
const rows = [];
let failed = 0;
await each(pages.filter((p) => /^\d+$/.test(p.id) && !SKIP.has(Number(p.id))), 10, async (p) => {
  try {
    rows.push(await score(p));
  } catch (err) {
    failed++;
    console.error('skipped:', err.message);
  }
});
if (!rows.length || failed > pages.length / 20) {
  console.error(`${failed} of ${pages.length} photos failed: keeping the old list`);
  process.exit(1);
}
rows.sort((a, b) => a[0] - b[0]);
writeFileSync(OUT, `[\n${rows.map((r) => `  ${JSON.stringify(r)}`).join(',\n')}\n]\n`);
console.log(`${rows.length} photos rated, ${failed} skipped`);
