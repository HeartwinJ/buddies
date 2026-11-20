// Renders the PWA / touch icons in client/public from favicon.svg. Usage: node scripts/make-icons.mjs
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';

const dir = 'client/public';
const svg = readFileSync(`${dir}/favicon.svg`, 'utf8');
// Full-bleed square for maskable / apple-touch (the platform applies its own mask/rounding):
// solid background with the face scaled into the ~60% safe zone.
const face = svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').replace(/<rect[^>]*\/>/, '');
const square = (scale) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#7c5cff"/>` +
  `<g transform="translate(32 33) scale(${scale}) translate(-32 -33)">${face}</g></svg>`;

const jobs = [
  ['icon-192.png', 192, svg],
  ['icon-512.png', 512, svg],
  ['icon-maskable-512.png', 512, square(0.8)],
  ['apple-touch-icon.png', 180, square(1)],
];

const browser = await chromium.launch();
for (const [file, size, markup] of jobs) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  const html = `<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${markup}`;
  await page.setContent(html);
  await page.screenshot({ path: `${dir}/${file}`, omitBackground: true });
  await page.close();
  console.log('wrote', file);
}
await browser.close();
