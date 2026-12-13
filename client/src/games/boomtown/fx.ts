/**
 * Boomtown's board animation (Web Animations API on plain DOM nodes): token walks and flights, coin arcs, floating
 * amounts, the dice, card flips, stings and the SOLD stamp. Everything here resolves at once when motion is off
 * (tests, a hidden tab, prefers-reduced-motion), so the game never waits on an animation it can't show.
 */
import { BOARD_SIZE, type Deck } from '../../../../shared/games/boomtown.ts';
import { bsfx } from './sfx.ts';

export const fxConfig = { instant: false };

export function live(): boolean {
  if (fxConfig.instant || typeof document === 'undefined' || document.hidden) return false;
  if (typeof document.body?.animate !== 'function') return false;
  try {
    return !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return true;
  }
}

export const wait = (ms: number) => (live() ? new Promise<void>((r) => setTimeout(r, ms)) : Promise.resolve());

async function anim(el: Element, kf: Keyframe[], opts: KeyframeAnimationOptions) {
  if (!live()) return;
  try {
    await el.animate(kf, opts).finished;
  } catch {
    /* cancelled */
  }
}

/** Resolves after `ms`, or earlier when `el` is clicked. */
const waitOrClick = (el: HTMLElement, ms: number) =>
  live() ? Promise.race([wait(ms), new Promise<void>((r) => el.addEventListener('click', () => r(), { once: true }))]) : Promise.resolve();

export interface Pt {
  x: number;
  y: number;
}

/** Grid cell (1-based) of space i on the 11×11 board. Payday is bottom-right; play runs clockwise. */
export function cellOf(i: number): { row: number; col: number; side: 'b' | 'l' | 't' | 'r' } {
  if (i <= 10) return { row: 11, col: 11 - i, side: 'b' };
  if (i <= 20) return { row: 11 - (i - 10), col: 1, side: 'l' };
  if (i <= 30) return { row: 1, col: 1 + (i - 20), side: 't' };
  return { row: 1 + (i - 30), col: 11, side: 'r' };
}

/** The DOM the animations work on (the board component provides it). */
export interface Stage {
  board: HTMLElement;
  layer: HTMLElement;
  tok(id: string): HTMLElement | null;
  space(i: number): HTMLElement | null;
  tray(): HTMLElement | null;
  deck(d: Deck): HTMLElement | null;
  /** Where a token stands on space i, given who else is there and whether the space shows an owner chip. */
  spot(id: string, i: number, alone?: boolean): Pt;
}

export const unit = (s: Stage) => s.board.clientWidth / 100;

export function centerOf(s: Stage, el: Element | null): Pt {
  if (!el) return { x: s.board.clientWidth / 2, y: s.board.clientHeight / 2 };
  const b = s.board.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  return { x: r.left - b.left + r.width / 2, y: r.top - b.top + r.height / 2 };
}

export const at = (p: Pt, lift = 0) => `translate(${p.x}px, ${p.y - lift}px) translate(-50%, -50%)`;

/** A token's place within space i: tokens sit at the outer edge, side by side; clear of the owner chip. */
export function spotFor(board: HTMLElement, space: HTMLElement | null, i: number, k: number, n: number, owned: boolean, phone: boolean): Pt {
  if (!space) return { x: 0, y: 0 };
  const b = board.getBoundingClientRect();
  const r = space.getBoundingClientRect();
  const u = board.clientWidth / 100;
  const spread = (k - (n - 1) / 2) * 2.2 * u;
  const L = r.left - b.left;
  const T = r.top - b.top;
  const W = r.width;
  const H = r.height;
  const side = cellOf(i).side;
  const tab = owned ? (phone ? 3.8 : 3) * u : 0;
  // Corners are wide: spread tokens out fully (a token is ~3.3u, or 4.6u on a compact board).
  if (i % 10 === 0) return { x: L + W / 2 + (k - (n - 1) / 2) * (phone ? 4.8 : 3.5) * u, y: T + H - 2.8 * u };
  if (side === 'b') return { x: L + W / 2 + spread * 0.8, y: T + H - tab - 2.4 * u };
  if (side === 't') return { x: L + W / 2 + spread * 0.8, y: T + tab + 2.4 * u };
  if (side === 'l') return { x: L + tab + 2.3 * u + Math.max(0, spread * 0.8), y: T + H - 2.1 * u };
  return { x: L + W - tab - 2.3 * u + Math.min(0, spread * 0.8), y: T + H - 2.1 * u };
}

async function hop(s: Stage, id: string, from: number, to: number, ms: number) {
  const el = s.tok(id);
  if (!el) return;
  const a = s.spot(id, from, true);
  const b = s.spot(id, to, true);
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  el.dataset.moving = '1';
  await anim(el, [{ transform: at(a) }, { transform: at(mid, 2.4 * unit(s)), offset: 0.5 }, { transform: at(b) }], { duration: ms, easing: 'ease-in-out' });
  el.style.transform = at(b);
}

/** Step `by` spaces (negative = backwards) from `from`, one hop per space. */
export async function walk(s: Stage, id: string, from: number, by: number) {
  const dir = by < 0 ? -1 : 1;
  let pos = from;
  const n = Math.abs(by);
  for (let k = 0; k < n; k++) {
    const to = (((pos + dir) % BOARD_SIZE) + BOARD_SIZE) % BOARD_SIZE;
    if (live()) bsfx.step(k);
    await hop(s, id, pos, to, k === n - 1 ? 240 : 160);
    pos = to;
  }
  delete s.tok(id)?.dataset.moving;
}

/** Fly straight to a space (a card sends you there, or the Lock-up). */
export async function glide(s: Stage, id: string, from: number, to: number) {
  const el = s.tok(id);
  if (!el) return;
  const a = s.spot(id, from, true);
  const b = s.spot(id, to, true);
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  el.dataset.moving = '1';
  await anim(el, [{ transform: at(a) }, { transform: `${at(mid, 12 * unit(s))} scale(1.4)`, offset: 0.5 }, { transform: at(b) }], { duration: 900, easing: 'cubic-bezier(.4,0,.2,1)' });
  el.style.transform = at(b);
  delete el.dataset.moving;
}

/** A shower of coins from one point to another; `onLand` fires as the first ones arrive. */
export async function coins(s: Stage, from: Pt, to: Pt, amount: number, onLand?: () => void) {
  if (!live()) {
    onLand?.();
    return;
  }
  const n = Math.min(14, 3 + Math.round(Math.log2(1 + amount / 25)));
  const u = unit(s);
  const all: Promise<void>[] = [];
  for (let k = 0; k < n; k++) {
    const c = document.createElement('div');
    c.className = 'bt-coin';
    c.textContent = '$';
    s.layer.appendChild(c);
    const lift = (9 + Math.random() * 7) * u;
    const mid = { x: (from.x + to.x) / 2 + (Math.random() - 0.5) * 3 * u, y: Math.min(from.y, to.y) - lift };
    const a = c.animate(
      [
        { transform: `translate(${from.x}px,${from.y}px) scale(.5)`, opacity: 0 },
        { transform: `translate(${from.x}px,${from.y - 2 * u}px) scale(1)`, opacity: 1, offset: 0.12 },
        { transform: `translate(${mid.x}px,${mid.y}px) scale(1.1) rotateY(540deg)`, offset: 0.55 },
        { transform: `translate(${to.x}px,${to.y}px) scale(.8) rotateY(900deg)`, opacity: 1, offset: 0.95 },
        { transform: `translate(${to.x}px,${to.y}px) scale(.4)`, opacity: 0 },
      ],
      { duration: 760, delay: k * 50, easing: 'cubic-bezier(.45,0,.3,1)', fill: 'both' },
    );
    setTimeout(bsfx.coin, 690 + k * 50);
    all.push(a.finished.then(() => c.remove(), () => c.remove()));
  }
  setTimeout(() => onLand?.(), 690);
  await Promise.all(all);
}

export function floatText(s: Stage, p: Pt, text: string, kind: 'plus' | 'minus', huge = false) {
  if (!live()) return;
  const f = document.createElement('div');
  f.className = `bt-float ${kind}${huge ? ' huge' : ''}`;
  f.textContent = text;
  s.layer.appendChild(f);
  const u = unit(s);
  const T = (dy: number, k: number) => `translate(${p.x}px,${p.y - dy * u}px) translate(-50%,-50%) scale(${k})`;
  f.animate(
    [
      { transform: T(0, 0.4), opacity: 0 },
      { transform: T(4, 1.1), opacity: 1, offset: 0.2 },
      { transform: T(6, 1), opacity: 1, offset: 0.75 },
      { transform: T(8, 0.9), opacity: 0 },
    ],
    { duration: huge ? 2000 : 1500, easing: 'ease-out', fill: 'both' },
  ).finished.then(
    () => f.remove(),
    () => f.remove(),
  );
}

export const PIPS: Record<number, number[]> = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
const FACE_ROT: Record<number, [number, number]> = { 1: [0, 0], 6: [0, 180], 3: [0, -90], 4: [0, 90], 5: [-90, 0], 2: [90, 0] };
/** The resting transform that shows face `v` on top. */
export const cubeRest = (v: number) => {
  const [rx, ry] = FACE_ROT[v] ?? [0, 0];
  return `rotateX(${-18 + rx}deg) rotateY(${24 + ry}deg)`;
};

/** Tumble the two dice in the tray onto these faces. */
export async function rollDice(s: Stage, dice: [number, number]) {
  bsfx.dice();
  const tray = s.tray();
  if (!tray || !live()) return;
  const w = tray.clientWidth;
  await Promise.all(
    dice.map((v, k) => {
      const die = tray.querySelectorAll<HTMLElement>('.bt-die')[k];
      const cube = die?.querySelector<HTMLElement>('.bt-cube');
      if (!die || !cube) return Promise.resolve();
      const [rx, ry] = FACE_ROT[v];
      const ms = 760 + k * 90;
      const end = cubeRest(v);
      const r = anim(cube, [{ transform: `rotateX(${-18 + rx + 720 + 360 * k}deg) rotateY(${24 + ry + 720}deg) rotateZ(90deg)` }, { transform: end }], { duration: ms, easing: 'cubic-bezier(.15,.7,.3,1)' });
      const t = anim(
        die,
        [
          { transform: `translate(${-w * 0.55}px, ${-w * 0.08}px) scale(.8)` },
          { transform: `translate(${w * 0.06}px,0) scale(1.05)`, offset: 0.45 },
          { transform: `translate(${-w * 0.02}px, ${-w * 0.03}px)`, offset: 0.7 },
          { transform: 'translate(0,0)' },
        ],
        { duration: ms, easing: 'cubic-bezier(.2,.8,.3,1)' },
      );
      cube.style.transform = end;
      return Promise.all([r, t]);
    }),
  );
  await wait(120);
}

export interface StingOpts {
  title: string;
  sub?: string;
  color?: string;
  icon?: string;
  siren?: boolean;
  ms?: number;
  sound?: () => void;
}

/** A dark glass band across the board with a coloured title (tap to dismiss). */
export async function sting(s: Stage, { title, sub, color = 'var(--accent-text)', icon = '', siren, ms = 2000, sound = bsfx.fanfare }: StingOpts) {
  sound();
  if (!live()) return;
  const el = document.createElement('div');
  el.className = `bt-sting${siren ? ' siren' : ''}`;
  el.style.setProperty('--sc', color);
  el.setAttribute('role', 'status');
  const band = document.createElement('div');
  band.className = 'bt-sting-band';
  if (icon) band.insertAdjacentHTML('beforeend', `<div class="ico" aria-hidden="true"></div>`);
  band.insertAdjacentHTML('beforeend', '<h2></h2>');
  if (sub) band.insertAdjacentHTML('beforeend', '<p></p>');
  if (icon) band.querySelector('.ico')!.textContent = icon;
  band.querySelector('h2')!.textContent = title;
  if (sub) band.querySelector('p')!.textContent = sub;
  el.appendChild(band);
  s.board.appendChild(el);
  if (!siren) {
    for (let k = 0; k < 12; k++) {
      const sp = document.createElement('i');
      sp.className = 'bt-spark';
      el.appendChild(sp);
      sp.style.left = `${50 + (Math.random() - 0.5) * 80}%`;
      sp.style.top = `${50 + (Math.random() - 0.5) * 40}%`;
      sp.animate(
        [
          { transform: 'scale(0)', opacity: 1 },
          { transform: `scale(${1 + Math.random() * 1.4}) rotate(180deg)`, opacity: 1, offset: 0.5 },
          { transform: 'scale(0) rotate(360deg)', opacity: 0 },
        ],
        { duration: 900, delay: 200 + Math.random() * 700, fill: 'both' },
      );
    }
  }
  await waitOrClick(el, ms);
  el.classList.add('out');
  await wait(300);
  el.remove();
}

/** Brighten a run of spaces one after another (a district coming together). */
export function shimmer(s: Stage, spaces: number[]) {
  spaces.forEach((i, k) => {
    const el = s.space(i);
    if (el && live()) el.animate([{ filter: 'brightness(1)' }, { filter: 'brightness(1.8)' }, { filter: 'brightness(1)' }], { duration: 600, delay: k * 150 });
  });
}

/** Bump a space (rent being paid on it). */
export function bump(s: Stage, i: number) {
  const el = s.space(i);
  if (el && live()) el.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.12)' }, { transform: 'scale(1)' }], { duration: 400 });
}

/** A card comes off its deck to the middle of the board, turns over, waits (or a tap), then goes. */
export async function flipCard(s: Stage, deck: Deck, kicker: string, text: string, by: string) {
  bsfx.paper();
  const d = s.deck(deck);
  if (!live() || !d) return;
  const u = unit(s);
  const c0 = centerOf(s, d);
  const W = 38 * u;
  const H = 42 * u;
  const f = document.createElement('div');
  f.className = `bt-flip ${deck}`;
  f.style.cssText = `left:${c0.x - W / 2}px;top:${c0.y - H / 2}px;width:${W}px;height:${H}px`;
  f.innerHTML = `<div class="inner"><div class="bc"></div><div class="fc"><div class="bt-kick"></div><div class="txt"><p></p></div><div class="by"></div></div></div>`;
  const icon = deck === 'news' ? '📰' : '🏛️';
  f.querySelector('.bc')!.textContent = icon;
  f.querySelector('.bt-kick')!.textContent = `${icon} ${kicker}`;
  f.querySelector('.txt p')!.textContent = text;
  f.querySelector('.by')!.textContent = `Drawn by ${by}`;
  f.setAttribute('role', 'status');
  s.board.appendChild(f);
  const cx = s.board.clientWidth / 2 - c0.x;
  const cy = s.board.clientHeight / 2 - c0.y;
  await anim(f, [{ transform: `translate(0,0) scale(${d.clientWidth / W}, ${d.clientHeight / H})` }, { transform: `translate(${cx}px,${cy}px) scale(1)` }], {
    duration: 520,
    easing: 'cubic-bezier(.2,.9,.3,1.1)',
    fill: 'forwards',
  });
  await anim(f.querySelector('.inner')!, [{ transform: 'rotateY(0)' }, { transform: 'rotateY(180deg)' }], { duration: 560, easing: 'cubic-bezier(.3,1.3,.5,1)', fill: 'forwards' });
  await waitOrClick(f, 2600);
  await anim(f, [{ transform: `translate(${cx}px,${cy}px) scale(1)`, opacity: 1 }, { transform: `translate(${cx}px,${cy - 5 * u}px) scale(.5)`, opacity: 0 }], { duration: 320, fill: 'forwards' });
  f.remove();
}

/** The SOLD stamp at the end of an auction. */
export async function stamp(s: Stage, center: HTMLElement | null) {
  bsfx.gavel();
  setTimeout(bsfx.gavel, 160);
  if (!live() || !center) return;
  const el = document.createElement('div');
  el.className = 'bt-sold';
  el.textContent = 'SOLD';
  center.appendChild(el);
  await wait(1000);
  el.remove();
}

/** Confetti over the final standings. */
export function confetti(host: HTMLElement, colors: string[]) {
  if (!live()) return;
  for (let k = 0; k < 60; k++) {
    const c = document.createElement('i');
    c.className = 'bt-confetti';
    c.style.left = `${Math.random() * 100}%`;
    c.style.background = colors[k % colors.length];
    host.appendChild(c);
    c.animate(
      [{ transform: 'translateY(0) rotate(0)' }, { transform: `translateY(${host.clientHeight * 1.1}px) translateX(${(Math.random() - 0.5) * 120}px) rotate(${Math.random() * 900}deg)` }],
      { duration: 2200 + Math.random() * 1800, delay: Math.random() * 1500, easing: 'cubic-bezier(.2,.5,.6,1)', fill: 'both' },
    ).finished.then(
      () => c.remove(),
      () => c.remove(),
    );
  }
}
