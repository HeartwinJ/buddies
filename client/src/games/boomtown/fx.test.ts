import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./sfx.ts', () => ({
  bsfx: { step: vi.fn(), coin: vi.fn(), dice: vi.fn(), fanfare: vi.fn(), paper: vi.fn(), gavel: vi.fn() },
}));

import { bsfx } from './sfx.ts';
import {
  at,
  bump,
  cellOf,
  centerOf,
  coins,
  confetti,
  cubeRest,
  flipCard,
  floatText,
  fxConfig,
  glide,
  live,
  PIPS,
  rollDice,
  shimmer,
  spotFor,
  stamp,
  sting,
  unit,
  wait,
  walk,
  type Stage,
} from './fx.ts';

// ---------- helpers ----------

/** Every call to el.animate(): which element, its keyframes and options; `finished` resolves (or rejects) at once. */
let animations: { el: Element; kf: Keyframe[]; opts: KeyframeAnimationOptions }[] = [];
let rejectAnimations = false;

function rect(el: Element, left: number, top: number, width: number, height: number) {
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} } as DOMRect);
}
function sized(el: HTMLElement, w: number, h: number) {
  Object.defineProperty(el, 'clientWidth', { value: w, configurable: true });
  Object.defineProperty(el, 'clientHeight', { value: h, configurable: true });
  return el;
}

function makeStage(opts: { tray?: boolean; deck?: boolean } = {}) {
  const board = sized(document.createElement('div'), 1000, 800);
  rect(board, 100, 50, 1000, 800);
  const layer = document.createElement('div');
  board.appendChild(layer);
  document.body.appendChild(board);
  const tok = document.createElement('div');
  tok.dataset.id = 'p1';
  layer.appendChild(tok);
  const spaces = Array.from({ length: 40 }, (_, i) => {
    const sp = document.createElement('div');
    sp.dataset.i = String(i);
    board.appendChild(sp);
    return sp;
  });
  let tray: HTMLElement | null = null;
  if (opts.tray) {
    tray = sized(document.createElement('div'), 200, 100);
    tray.innerHTML = '<div class="bt-die"><div class="bt-cube"></div></div><div class="bt-die"><div class="bt-cube"></div></div>';
    board.appendChild(tray);
  }
  let deck: HTMLElement | null = null;
  if (opts.deck) {
    deck = sized(document.createElement('div'), 76, 84);
    rect(deck, 300, 250, 76, 84);
    board.appendChild(deck);
  }
  const spot = vi.fn((_id: string, i: number) => ({ x: i * 10, y: i * 5 }));
  const stage: Stage = {
    board,
    layer,
    tok: (id) => (id === 'p1' ? tok : null),
    space: (i) => spaces[i] ?? null,
    tray: () => tray,
    deck: () => deck,
    spot,
  };
  return { stage, board, layer, tok, spaces, tray, deck, spot };
}

/** Let pending timers and promise chains run (fake timers). */
const run = async (ms = 10_000) => {
  await vi.advanceTimersByTimeAsync(ms);
};

beforeEach(() => {
  fxConfig.instant = false;
  animations = [];
  rejectAnimations = false;
  vi.spyOn(Element.prototype, 'animate').mockImplementation(function (this: Element, kf, opts) {
    animations.push({ el: this, kf: kf as Keyframe[], opts: opts as KeyframeAnimationOptions });
    return { finished: rejectAnimations ? Promise.reject(new Error('cancelled')) : Promise.resolve() } as unknown as Animation;
  });
  vi.useFakeTimers();
  vi.clearAllMocks();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
  fxConfig.instant = true;
});

// ---------- motion switch ----------

describe('live()', () => {
  it('is on by default in a visible, animating, motion-friendly page', () => {
    expect(live()).toBe(true);
  });

  it('is off when instant, when the tab is hidden, without WAAPI and with reduced motion', () => {
    fxConfig.instant = true;
    expect(live()).toBe(false);
    fxConfig.instant = false;

    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    expect(live()).toBe(false);
    hidden.mockRestore();

    const orig = document.body.animate;
    (document.body as { animate: unknown }).animate = undefined;
    expect(live()).toBe(false);
    (document.body as { animate: unknown }).animate = orig;

    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
    expect(live()).toBe(false);
  });

  it('assumes motion is fine when matchMedia throws or is missing', () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(() => {
      throw new Error('nope');
    });
    expect(live()).toBe(true);
    vi.restoreAllMocks();
    const mm = window.matchMedia;
    (window as { matchMedia?: unknown }).matchMedia = undefined;
    expect(live()).toBe(true);
    window.matchMedia = mm;
  });
});

describe('wait', () => {
  it('waits for real when live and resolves at once when not', async () => {
    let done = false;
    void wait(500).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(499);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);

    fxConfig.instant = true;
    let instant = false;
    void wait(500).then(() => (instant = true));
    await Promise.resolve();
    expect(instant).toBe(true);
  });
});

// ---------- geometry ----------

describe('board geometry', () => {
  it('cellOf maps each side of the 11×11 ring, clockwise from Payday at bottom-right', () => {
    expect(cellOf(0)).toEqual({ row: 11, col: 11, side: 'b' });
    expect(cellOf(10)).toEqual({ row: 11, col: 1, side: 'b' });
    expect(cellOf(15)).toEqual({ row: 6, col: 1, side: 'l' });
    expect(cellOf(20)).toEqual({ row: 1, col: 1, side: 'l' });
    expect(cellOf(25)).toEqual({ row: 1, col: 6, side: 't' });
    expect(cellOf(35)).toEqual({ row: 6, col: 11, side: 'r' });
  });

  it('unit, centerOf and at work in board pixels', () => {
    const { stage, deck } = makeStage({ deck: true });
    expect(unit(stage)).toBe(10);
    expect(centerOf(stage, null)).toEqual({ x: 500, y: 400 });
    expect(centerOf(stage, deck)).toEqual({ x: 300 - 100 + 38, y: 250 - 50 + 42 });
    expect(at({ x: 3, y: 9 })).toBe('translate(3px, 9px) translate(-50%, -50%)');
    expect(at({ x: 3, y: 9 }, 4)).toBe('translate(3px, 5px) translate(-50%, -50%)');
  });

  it('spotFor places tokens on the outer edge of each side, clear of the owner chip', () => {
    const board = sized(document.createElement('div'), 1000, 1000);
    rect(board, 0, 0, 1000, 1000);
    const sp = document.createElement('div');
    rect(sp, 100, 200, 80, 120);
    expect(spotFor(board, null, 3, 0, 1, false, false)).toEqual({ x: 0, y: 0 });
    // A corner: tokens spread fully (3.5u apart, 4.8u on a phone).
    expect(spotFor(board, sp, 0, 0, 2, false, false)).toEqual({ x: 140 - 17.5, y: 320 - 28 });
    expect(spotFor(board, sp, 20, 1, 2, true, true)).toEqual({ x: 140 + 24, y: 320 - 28 });
    // Bottom: near the bottom edge, raised by the chip tab when owned (3u, 3.8u on phones).
    expect(spotFor(board, sp, 3, 0, 1, false, false)).toEqual({ x: 140, y: 320 - 24 });
    expect(spotFor(board, sp, 3, 0, 1, true, false)).toEqual({ x: 140, y: 320 - 30 - 24 });
    expect(spotFor(board, sp, 3, 0, 1, true, true).y).toBeCloseTo(320 - 38 - 24);
    expect(spotFor(board, sp, 3, 1, 2, false, false).x).toBeCloseTo(140 + 11 * 0.8);
    // Top.
    expect(spotFor(board, sp, 25, 0, 1, true, false)).toEqual({ x: 140, y: 200 + 30 + 24 });
    // Left: only spreads inward.
    expect(spotFor(board, sp, 15, 0, 2, false, false)).toEqual({ x: 100 + 23, y: 320 - 21 });
    expect(spotFor(board, sp, 15, 1, 2, false, false).x).toBeCloseTo(100 + 23 + 11 * 0.8);
    // Right: only spreads inward (leftwards).
    expect(spotFor(board, sp, 35, 1, 2, false, false)).toEqual({ x: 180 - 23, y: 320 - 21 });
    expect(spotFor(board, sp, 35, 0, 2, true, false).x).toBeCloseTo(180 - 30 - 23 - 11 * 0.8);
  });

  it('cubeRest shows each face on top and falls back for an unknown value', () => {
    expect(cubeRest(1)).toBe('rotateX(-18deg) rotateY(24deg)');
    expect(cubeRest(6)).toBe('rotateX(-18deg) rotateY(204deg)');
    expect(cubeRest(5)).toBe('rotateX(-108deg) rotateY(24deg)');
    expect(cubeRest(9)).toBe(cubeRest(1));
    expect(Object.keys(PIPS).map((k) => PIPS[+k].length)).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

// ---------- tokens ----------

describe('token moves', () => {
  it('walk hops one space at a time with rising steps, wrapping past Payday', async () => {
    const { stage, tok, spot } = makeStage();
    const p = walk(stage, 'p1', 38, 3);
    await run();
    await p;
    expect(bsfx.step).toHaveBeenCalledTimes(3);
    expect(vi.mocked(bsfx.step).mock.calls.map((c) => c[0])).toEqual([0, 1, 2]);
    expect(animations.map((a) => a.opts.duration)).toEqual([160, 160, 240]);
    // 38 → 39 → 0 → 1
    expect(spot.mock.calls.filter((_, k) => k % 2 === 1).map((c) => c[1])).toEqual([39, 0, 1]);
    expect(tok.style.transform).toBe(at({ x: 10, y: 5 }));
    expect(tok.dataset.moving).toBeUndefined();
  });

  it('walk backwards wraps the other way; a missing token is skipped', async () => {
    const { stage, tok } = makeStage();
    const p = walk(stage, 'p1', 1, -2);
    await run();
    await p;
    expect(tok.style.transform).toBe(at({ x: 390, y: 195 }));
    await walk(stage, 'ghost', 0, 2);
    expect(animations).toHaveLength(2);
  });

  it('walk without motion jumps straight there silently', async () => {
    fxConfig.instant = true;
    const { stage, tok } = makeStage();
    await walk(stage, 'p1', 5, 2);
    expect(bsfx.step).not.toHaveBeenCalled();
    expect(animations).toHaveLength(0);
    expect(tok.style.transform).toBe(at({ x: 70, y: 35 }));
  });

  it('glide flies in one arc, even if the animation is cancelled', async () => {
    const { stage, tok } = makeStage();
    rejectAnimations = true;
    await glide(stage, 'p1', 2, 30);
    expect(animations).toHaveLength(1);
    expect(animations[0].opts.duration).toBe(900);
    expect(String(animations[0].kf[1].transform)).toContain('scale(1.4)');
    expect(tok.style.transform).toBe(at({ x: 300, y: 150 }));
    expect(tok.dataset.moving).toBeUndefined();
    await glide(stage, 'ghost', 2, 30);
    expect(animations).toHaveLength(1);
  });
});

// ---------- money ----------

describe('coins and floating text', () => {
  it('without motion, coins land at once', async () => {
    fxConfig.instant = true;
    const { stage, layer } = makeStage();
    const onLand = vi.fn();
    await coins(stage, { x: 0, y: 0 }, { x: 10, y: 10 }, 100, onLand);
    expect(onLand).toHaveBeenCalled();
    expect(layer.querySelectorAll('.bt-coin')).toHaveLength(0);
    await expect(coins(stage, { x: 0, y: 0 }, { x: 1, y: 1 }, 5)).resolves.toBeUndefined();
  });

  it('a shower scales with the amount, clinks as coins land, and cleans up', async () => {
    const { stage, layer } = makeStage();
    const onLand = vi.fn();
    let resolveAll!: () => void;
    const gate = new Promise<void>((r) => (resolveAll = r));
    vi.mocked(Element.prototype.animate).mockImplementation(function (this: Element, kf, opts) {
      animations.push({ el: this, kf: kf as Keyframe[], opts: opts as KeyframeAnimationOptions });
      return { finished: animations.length % 2 ? gate : gate.then(() => Promise.reject(new Error('x'))) } as unknown as Animation;
    });
    const p = coins(stage, { x: 0, y: 100 }, { x: 200, y: 100 }, 175, onLand);
    // 3 + round(log2(1 + 7)) = 6 coins
    expect(layer.querySelectorAll('.bt-coin')).toHaveLength(6);
    expect(onLand).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(690);
    expect(onLand).toHaveBeenCalledTimes(1);
    expect(bsfx.coin).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(300);
    expect(bsfx.coin).toHaveBeenCalledTimes(6);
    resolveAll();
    await p;
    expect(layer.querySelectorAll('.bt-coin')).toHaveLength(0);
  });

  it('caps the shower at 14 coins and works without onLand', async () => {
    const { stage, layer } = makeStage();
    const p = coins(stage, { x: 0, y: 0 }, { x: 1, y: 1 }, 10_000_000);
    expect(layer.querySelectorAll('.bt-coin')).toHaveLength(14);
    await run();
    await p;
  });

  it('floatText floats a +/- amount that removes itself', async () => {
    const { stage, layer } = makeStage();
    floatText(stage, { x: 5, y: 5 }, '+$200', 'plus');
    floatText(stage, { x: 5, y: 5 }, '-$2,000', 'minus', true);
    const els = layer.querySelectorAll('.bt-float');
    expect([...els].map((e) => [e.className, e.textContent])).toEqual([
      ['bt-float plus', '+$200'],
      ['bt-float minus huge', '-$2,000'],
    ]);
    expect(animations.map((a) => a.opts.duration)).toEqual([1500, 2000]);
    await run();
    expect(layer.querySelectorAll('.bt-float')).toHaveLength(0);

    rejectAnimations = true;
    floatText(stage, { x: 5, y: 5 }, '+$1', 'plus');
    await run();
    expect(layer.querySelectorAll('.bt-float')).toHaveLength(0);

    fxConfig.instant = true;
    floatText(stage, { x: 5, y: 5 }, '+$1', 'plus');
    expect(layer.querySelectorAll('.bt-float')).toHaveLength(0);
  });
});

// ---------- dice ----------

describe('rollDice', () => {
  it('rattles and tumbles both dice onto their faces', async () => {
    const { stage, tray } = makeStage({ tray: true });
    const p = rollDice(stage, [3, 5]);
    await run();
    await p;
    expect(bsfx.dice).toHaveBeenCalled();
    const cubes = tray!.querySelectorAll<HTMLElement>('.bt-cube');
    expect(cubes[0].style.transform).toBe(cubeRest(3));
    expect(cubes[1].style.transform).toBe(cubeRest(5));
    expect(animations).toHaveLength(4);
    expect(animations.map((a) => a.opts.duration)).toEqual([760, 760, 850, 850]);
  });

  it('still rattles with no tray, no motion or a missing die', async () => {
    const { stage } = makeStage();
    await rollDice(stage, [1, 2]);
    expect(bsfx.dice).toHaveBeenCalledTimes(1);

    const withTray = makeStage({ tray: true });
    withTray.tray!.querySelector('.bt-die:last-child')!.remove();
    const p = rollDice(withTray.stage, [1, 2]);
    await run();
    await p;
    expect(animations).toHaveLength(2);

    fxConfig.instant = true;
    await rollDice(withTray.stage, [4, 4]);
    expect(bsfx.dice).toHaveBeenCalledTimes(3);
    expect(animations).toHaveLength(2);
  });
});

// ---------- stings, cards, stamps ----------

describe('sting', () => {
  it('shows a titled band with sparks, then fades out after its time', async () => {
    const { stage, board } = makeStage();
    const sound = vi.fn();
    const p = sting(stage, { title: 'District!', sub: 'Pay double', icon: '🏘️', color: 'red', ms: 1000, sound });
    expect(sound).toHaveBeenCalled();
    const el = board.querySelector<HTMLElement>('.bt-sting')!;
    expect(el.getAttribute('role')).toBe('status');
    expect(el.style.getPropertyValue('--sc')).toBe('red');
    expect(el.querySelector('h2')!.textContent).toBe('District!');
    expect(el.querySelector('p')!.textContent).toBe('Pay double');
    expect(el.querySelector('.ico')!.textContent).toBe('🏘️');
    expect(el.querySelectorAll('.bt-spark')).toHaveLength(12);
    await vi.advanceTimersByTimeAsync(1000);
    expect(el.classList.contains('out')).toBe(true);
    await vi.advanceTimersByTimeAsync(300);
    await p;
    expect(board.querySelector('.bt-sting')).toBeNull();
  });

  it('a siren sting has no sparks, defaults to a fanfare and is dismissed by a tap', async () => {
    const { stage, board } = makeStage();
    const p = sting(stage, { title: 'Busted', siren: true });
    expect(bsfx.fanfare).toHaveBeenCalled();
    const el = board.querySelector<HTMLElement>('.bt-sting.siren')!;
    expect(el.querySelectorAll('.bt-spark')).toHaveLength(0);
    expect(el.querySelector('p')).toBeNull();
    expect(el.querySelector('.ico')).toBeNull();
    el.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(el.classList.contains('out')).toBe(true);
    await vi.advanceTimersByTimeAsync(300);
    await p;
    expect(board.querySelector('.bt-sting')).toBeNull();
  });

  it('without motion only the sound plays', async () => {
    fxConfig.instant = true;
    const { stage, board } = makeStage();
    const sound = vi.fn();
    await sting(stage, { title: 'x', sound });
    expect(sound).toHaveBeenCalled();
    expect(board.querySelector('.bt-sting')).toBeNull();
  });
});

describe('space effects', () => {
  it('shimmer brightens a run of spaces one after another; bump pulses one', () => {
    const { stage, spaces } = makeStage();
    shimmer(stage, [1, 3, 99]);
    expect(animations.map((a) => [a.el, a.opts.delay])).toEqual([
      [spaces[1], 0],
      [spaces[3], 150],
    ]);
    bump(stage, 5);
    bump(stage, 99);
    expect(animations[2].el).toBe(spaces[5]);
    expect(animations).toHaveLength(3);
    fxConfig.instant = true;
    shimmer(stage, [1]);
    bump(stage, 1);
    expect(animations).toHaveLength(3);
  });
});

describe('flipCard', () => {
  it('lifts a card off its deck, turns it, waits, then lets it go', async () => {
    const { stage, board } = makeStage({ deck: true });
    const p = flipCard(stage, 'news', 'Headlines', 'Bank error in your favour', 'Alice');
    expect(bsfx.paper).toHaveBeenCalled();
    const f = board.querySelector<HTMLElement>('.bt-flip.news')!;
    expect(f.querySelector('.bc')!.textContent).toBe('📰');
    expect(f.querySelector('.bt-kick')!.textContent).toBe('📰 Headlines');
    expect(f.querySelector('.txt p')!.textContent).toBe('Bank error in your favour');
    expect(f.querySelector('.by')!.textContent).toBe('Drawn by Alice');
    expect(f.style.width).toBe('380px');
    await vi.advanceTimersByTimeAsync(2599);
    expect(board.querySelector('.bt-flip')).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    await p;
    expect(board.querySelector('.bt-flip')).toBeNull();
    expect(animations).toHaveLength(3);
  });

  it('a tap skips the wait; Town Hall cards get their own icon', async () => {
    const { stage, board } = makeStage({ deck: true });
    const p = flipCard(stage, 'hall', 'Town Hall', 'Go to Lock-up', 'Bob');
    const f = board.querySelector<HTMLElement>('.bt-flip.hall')!;
    expect(f.querySelector('.bc')!.textContent).toBe('🏛️');
    await vi.advanceTimersByTimeAsync(0);
    f.click();
    await vi.advanceTimersByTimeAsync(0);
    await p;
    expect(board.querySelector('.bt-flip')).toBeNull();
  });

  it('if motion switches off mid-card (tab hidden), it does not wait for a tap', async () => {
    const { stage, board } = makeStage({ deck: true });
    vi.mocked(Element.prototype.animate).mockImplementation(function () {
      fxConfig.instant = true;
      return { finished: Promise.resolve() } as unknown as Animation;
    });
    await flipCard(stage, 'news', 'k', 't', 'b');
    expect(board.querySelector('.bt-flip')).toBeNull();
  });

  it('only rustles without motion or without a deck', async () => {
    const { stage, board } = makeStage();
    await flipCard(stage, 'news', 'k', 't', 'b');
    fxConfig.instant = true;
    const withDeck = makeStage({ deck: true });
    await flipCard(withDeck.stage, 'hall', 'k', 't', 'b');
    expect(bsfx.paper).toHaveBeenCalledTimes(2);
    expect(board.querySelector('.bt-flip')).toBeNull();
    expect(withDeck.board.querySelector('.bt-flip')).toBeNull();
  });
});

describe('stamp', () => {
  it('bangs the gavel twice and shows SOLD for a second', async () => {
    const { stage } = makeStage();
    const center = document.createElement('div');
    const p = stamp(stage, center);
    expect(bsfx.gavel).toHaveBeenCalledTimes(1);
    expect(center.querySelector('.bt-sold')!.textContent).toBe('SOLD');
    await vi.advanceTimersByTimeAsync(160);
    expect(bsfx.gavel).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(840);
    await p;
    expect(center.querySelector('.bt-sold')).toBeNull();
  });

  it('just the gavel without a centre or without motion', async () => {
    const { stage } = makeStage();
    await stamp(stage, null);
    fxConfig.instant = true;
    const center = document.createElement('div');
    await stamp(stage, center);
    expect(center.children).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(200);
    expect(bsfx.gavel).toHaveBeenCalledTimes(4);
  });
});

describe('confetti', () => {
  it('drops 60 pieces in the given colours, which clean themselves up', async () => {
    const host = sized(document.createElement('div'), 300, 400);
    confetti(host, ['red', 'blue']);
    const bits = host.querySelectorAll<HTMLElement>('.bt-confetti');
    expect(bits).toHaveLength(60);
    expect(bits[0].style.background).toBe('red');
    expect(bits[1].style.background).toBe('blue');
    await run();
    expect(host.children).toHaveLength(0);

    rejectAnimations = true;
    confetti(host, ['red']);
    await run();
    expect(host.children).toHaveLength(0);

    fxConfig.instant = true;
    confetti(host, ['red']);
    expect(host.children).toHaveLength(0);
  });
});
