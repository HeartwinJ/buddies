import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);
vi.mock('../sound.ts', async (orig) => ({ ...(await orig<typeof import('../sound.ts')>()), play: vi.fn() }));

import { blastzone as B, BZ_W, type BzState, type BzView } from '../../../shared/games/blastzone.ts';
import { isError } from '../../../shared/games/types.ts';
import type { PlayerPublic } from '../../../shared/protocol.ts';
import { play } from '../sound.ts';
import { makePlayer, makeRoom } from '../test/fakeNet.ts';
import { renderWithTheme } from '../test/render.tsx';
import { BlastZone } from './BlastZone.tsx';

// ---------- canvas / layout / frame fakes ----------

interface Call {
  m: string;
  args: unknown[];
  canvas: HTMLCanvasElement;
}
let calls: Call[] = [];
let noContext: (c: HTMLCanvasElement) => boolean = () => false;
function fakeContext(canvas: HTMLCanvasElement): unknown {
  const store: Record<string | symbol, unknown> = { canvas };
  return new Proxy(store, {
    get(t, k) {
      if (k in t) return t[k];
      if (k === 'createRadialGradient' || k === 'createLinearGradient') return () => ({ addColorStop() {} });
      return (...args: unknown[]) => void calls.push({ m: String(k), args, canvas });
    },
    set(t, k, v) {
      t[k] = v;
      return true;
    },
  });
}
const drawn = (m: string, onScreen?: boolean) =>
  calls.filter((c) => c.m === m && (onScreen === undefined || c.canvas.isConnected === onScreen));

let stage = { width: 900, height: 700 };
let clock = 10_000;
let rafs = new Map<number, FrameRequestCallback>();
let rafId = 1;
const frame = (dt = 16) => {
  clock += dt;
  act(() => {
    const due = [...rafs.values()];
    rafs.clear();
    for (const cb of due) cb(clock);
  });
};
const origMatchMedia = window.matchMedia;
const setCoarse = (coarse: boolean) => {
  window.matchMedia = ((q: string) => ({ matches: coarse && q === '(pointer: coarse)', media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
};

beforeEach(() => {
  calls = [];
  noContext = () => false;
  stage = { width: 900, height: 700 };
  clock = 10_000;
  rafs = new Map();
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    rafs.set(rafId, cb);
    return rafId++;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => rafs.delete(id));
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ ...stage, left: 0, top: 0 }) as DOMRect);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return (noContext(this) ? null : fakeContext(this)) as RenderingContext;
  });
  setCoarse(false);
  vi.mocked(play).mockClear();
});
afterEach(() => {
  window.matchMedia = origMatchMedia;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// ---------- game state ----------

function lcg(seed: number) {
  let x = seed >>> 0;
  return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
const rnd = lcg(7);
const idx = (x: number, y: number) => y * BZ_W + x;

/** A match in its first countdown. */
function countdown(players = ['p1', 'p2'], options: Record<string, string | number> = {}): BzState {
  const s = B.setup({ players, options, random: rnd });
  B.tick!(s, Date.now(), rnd);
  return s;
}
function playing(players?: string[], options?: Record<string, string | number>): BzState {
  const s = countdown(players, options);
  B.tick!(s, s.deadline!, rnd);
  expect(s.phase).toBe('play');
  return s;
}
function act_(s: BzState, who: string, a: Parameters<typeof B.action>[2]) {
  const r = B.action(s, who, a, rnd);
  if (isError(r)) throw new Error(r.error);
}

const NAMES: Record<string, string> = { p1: 'Alice', p2: 'Bob', p3: 'Cara' };
function mount(s: BzState, me = 'p1', players: PlayerPublic[] = [makePlayer(1), makePlayer(2), makePlayer(3)]) {
  const send = vi.fn().mockResolvedValue({ ok: true });
  const room = makeRoom({ you: me, players, status: 'playing', selectedGame: 'blastzone' });
  const ui = (v: BzView) => <BlastZone view={v} room={room} seats={[]} me={me} send={send} nameOf={(id) => NAMES[id] ?? '?'} />;
  const utils = renderWithTheme(ui(B.view(s, me)));
  return { send, update: (st: BzState) => utils.rerender(ui(B.view(st, me))), ...utils };
}
const key = (k: string, init: KeyboardEventInit = {}, target: Element | Window = window) =>
  fireEvent.keyDown(target, { key: k, ...init });
const keyUp = (k: string, init: KeyboardEventInit = {}) => fireEvent.keyUp(window, { key: k, ...init });

describe('BlastZone: countdown', () => {
  it('shows the round, the seconds left and your colour; you can line up a move but not bomb yet', () => {
    const s = countdown();
    const { send } = mount(s);
    expect(screen.getByText('Round 1')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('this colour')).toHaveStyle({ color: makePlayer(1).color });
    expect(screen.getByRole('status')).toHaveTextContent('Arrows / WASD to move · Space to drop a bomb');
    expect(screen.getByLabelText('Bombs 1, blast 2, speed 1')).toBeInTheDocument();
    expect(screen.getByRole('timer')).toHaveTextContent('');
    expect(screen.getByRole('img', { name: 'Arena, 2 players standing' })).toBeInTheDocument();

    key('ArrowUp');
    expect(send).toHaveBeenLastCalledWith({ type: 'move', dir: 0 });
    keyUp('ArrowUp');
    expect(send).toHaveBeenLastCalledWith({ type: 'move', dir: -1 });
    key(' ', { code: 'Space' });
    expect(send).toHaveBeenCalledTimes(2);
    expect(play).not.toHaveBeenCalledWith('click');
  });

  it('ticks the countdown with a click each second', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const s = countdown();
    mount(s);
    expect(screen.getByText('3')).toBeInTheDocument();
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(play).toHaveBeenCalledWith('click');
    vi.useRealTimers();
  });

  it('shows a placeholder before the first round is dealt', () => {
    const s = B.setup({ players: ['p1', 'p2'], options: {}, random: rnd });
    mount(s);
    expect(screen.getByText('Round 1')).toBeInTheDocument();
    expect(screen.getByText('…')).toBeInTheDocument();
    // Not seated yet in the intro: no "your colour".
    expect(screen.queryByText('this colour')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('You joined mid-match');
  });
});

describe('BlastZone: keyboard play', () => {
  it('moves while keys are held, falling back to the other held key, and drops bombs', () => {
    const s = countdown();
    const { send, update } = mount(s);
    B.tick!(s, s.deadline!, rnd);
    update(s);
    expect(play).toHaveBeenCalledWith('turn'); // the round starts
    expect(screen.getByRole('timer')).toHaveTextContent('Closes in 1:30');

    key('ArrowUp');
    key('d', { code: 'KeyD' });
    expect(send).toHaveBeenLastCalledWith({ type: 'move', dir: 1 });
    key('d', { code: 'KeyD', repeat: true });
    expect(send).toHaveBeenCalledTimes(2);
    keyUp('d', { code: 'KeyD' });
    expect(send).toHaveBeenLastCalledWith({ type: 'move', dir: 0 });
    keyUp('ArrowLeft'); // not held: nothing
    keyUp('q'); // not a direction
    expect(send).toHaveBeenCalledTimes(3);
    keyUp('ArrowUp');
    expect(send).toHaveBeenLastCalledWith({ type: 'move', dir: -1 });

    key(' ', { code: 'Space' });
    expect(send).toHaveBeenLastCalledWith({ type: 'bomb' });
    expect(play).toHaveBeenCalledWith('click');
    key('Enter');
    key('x', { code: 'KeyX' });
    key('e', { code: 'KeyE' });
    expect(send.mock.calls.filter(([a]) => a.type === 'bomb')).toHaveLength(4);
    key(' ', { code: 'Space', repeat: true });
    key('q', { code: 'KeyQ' });
    expect(send).toHaveBeenCalledTimes(8);
  });

  it('ignores keys typed in text fields or with modifiers', () => {
    const s = playing();
    const { send } = mount(s);
    const input = document.createElement('input');
    document.body.appendChild(input);
    key('ArrowUp', {}, input);
    key('ArrowUp', { ctrlKey: true });
    key('ArrowUp', { metaKey: true });
    key(' ', { code: 'Space', altKey: true });
    expect(send).not.toHaveBeenCalled();
    input.remove();
  });

  it('lets go of everything when the window loses focus', () => {
    const s = playing();
    const { send } = mount(s);
    act(() => void window.dispatchEvent(new Event('blur'))); // nothing held: nothing sent
    expect(send).not.toHaveBeenCalled();
    key('ArrowDown');
    act(() => void window.dispatchEvent(new Event('blur')));
    expect(send).toHaveBeenLastCalledWith({ type: 'move', dir: -1 });
    keyUp('ArrowDown'); // already forgotten
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('forgets held keys when a new round starts', () => {
    const s = playing();
    const { send, update } = mount(s);
    key('ArrowDown');
    // End the round with Bob out, then start the next.
    s.players.p2.alive = false;
    B.tick!(s, s.nextAt, rnd);
    expect(s.phase).toBe('roundover');
    B.tick!(s, s.deadline!, rnd);
    expect(s.round).toBe(1);
    update(s);
    keyUp('ArrowDown');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('sends nothing once you are out, and says so', () => {
    const s = playing(['p1', 'p2', 'p3']);
    const { send, update } = mount(s);
    s.players.p1.alive = false;
    update(s);
    expect(play).toHaveBeenCalledWith('lose');
    expect(screen.getByRole('status')).toHaveTextContent('You’re out — watching the rest of the round');
    key('ArrowUp');
    key(' ', { code: 'Space' });
    act(() => void window.dispatchEvent(new Event('blur')));
    expect(send).not.toHaveBeenCalled();
  });

  it('warns when the arena starts closing in', () => {
    const s = playing(undefined, { limit: 60 });
    s.t = s.shrinkAt - 13; // ≈1 s left
    const { update } = mount(s);
    expect(screen.getByRole('timer')).toHaveTextContent('Closes in 0:02');
    expect(screen.getByRole('timer')).toHaveAccessibleName('Arena closes in 0:02');
    s.t = s.shrinkAt;
    update(s);
    expect(screen.getByRole('timer')).toHaveTextContent('Arena closing!');
    expect(screen.getByRole('timer')).toHaveClass('closing');
    expect(screen.getByRole('timer')).toHaveAccessibleName('The arena is closing in');
  });
});

describe('BlastZone: round results and status', () => {
  function roundOver(winner: string | null, target = 3) {
    const s = playing(['p1', 'p2'], { target });
    for (const id of ['p1', 'p2']) s.players[id].alive = id === winner;
    B.tick!(s, s.nextAt, rnd);
    expect(s.phase).toBe('roundover');
    return s;
  }
  /** Mounted mid-round, then the round ends (round sounds play on the change). */
  function endRound(winner: string | null, target = 3) {
    const s = playing(['p1', 'p2'], { target });
    const m = mount(s);
    for (const id of ['p1', 'p2']) s.players[id].alive = id === winner;
    B.tick!(s, s.nextAt, rnd);
    m.update(s);
    return m;
  }

  it('celebrates your round win', () => {
    endRound('p1');
    expect(screen.getByText('You win the round!')).toBeInTheDocument();
    expect(screen.getByText('First to 3 takes the match')).toBeInTheDocument();
    expect(play).toHaveBeenCalledWith('win');
  });

  it('names another winner in their colour', () => {
    endRound('p2');
    expect(screen.getByText('Bob wins the round')).toHaveStyle({ color: makePlayer(2).color });
    expect(play).toHaveBeenCalledWith('move');
  });

  it('handles nobody surviving, in a single-round match', () => {
    endRound(null, 1);
    expect(screen.getByText('Nobody survived')).toBeInTheDocument();
    expect(screen.queryByText(/takes the match/)).toBeNull();
    expect(play).toHaveBeenCalledWith('draw');
  });

  it('falls back for players missing from the room', () => {
    const s = roundOver('p2');
    mount(s, 'p1', [makePlayer(1)]);
    expect(screen.getByText('? wins the round')).toBeInTheDocument();
  });

  it('tells spectators, late joiners and everyone at the end what is going on', () => {
    const s = playing();
    const { unmount } = mount(s, 'p9');
    expect(screen.getByRole('status')).toHaveTextContent('You’re watching');
    unmount();

    B.playerJoined!(s, 'p3');
    const late = mount(s, 'p3');
    expect(screen.getByRole('status')).toHaveTextContent('You joined mid-match — you’ll play from the next round');
    late.unmount();

    const done = roundOver('p1', 1);
    B.tick!(done, done.deadline!, rnd);
    expect(done.phase).toBe('done');
    const m = mount(done);
    expect(screen.getByRole('status')).toHaveTextContent('Match over');
    m.unmount();
    done.players.p3 = { ...done.players.p1, id: 'p3', slot: -1, seq: 5 };
    mount(done, 'p3');
    expect(screen.getByRole('status')).toHaveTextContent('Match over');
  });
});

describe('BlastZone: touch controls', () => {
  it('shows a d-pad and a bomb button on touch screens', () => {
    setCoarse(true);
    const s = playing();
    const { send, container } = mount(s);
    expect(container.querySelector('.bz')).toHaveClass('bz-touch');
    expect(screen.queryByRole('status')).toBeNull(); // no keyboard hint
    const up = screen.getByRole('button', { name: 'Up' });
    fireEvent.pointerDown(up);
    expect(send).toHaveBeenLastCalledWith({ type: 'move', dir: 0 });
    fireEvent.pointerUp(up);
    expect(send).toHaveBeenLastCalledWith({ type: 'move', dir: -1 });
    const bomb = screen.getByRole('button', { name: 'Drop a bomb' });
    fireEvent.pointerDown(bomb);
    expect(send).toHaveBeenLastCalledWith({ type: 'bomb' });
    const bombs = () => send.mock.calls.filter(([a]) => a.type === 'bomb').length;
    fireEvent.keyDown(bomb, { key: ' ' });
    expect(bombs()).toBe(2);
    fireEvent.keyDown(bomb, { key: 'b' });
    expect(bombs()).toBe(2);
    // Enter on the button drops exactly one bomb: the window's Enter = bomb shortcut leaves it alone.
    fireEvent.keyDown(bomb, { key: 'Enter' });
    expect(bombs()).toBe(3);
    // Space on a d-pad button moves, and drops no bomb.
    fireEvent.keyDown(up, { key: ' ', code: 'Space' });
    expect(send).toHaveBeenLastCalledWith({ type: 'move', dir: 0 });
    expect(bombs()).toBe(3);
    expect(fireEvent.contextMenu(bomb)).toBe(false);
  });

  it('shows the pad on narrow stages too, disabled during the countdown for bombs', () => {
    stage = { width: 400, height: 500 };
    const s = countdown();
    mount(s);
    expect(screen.getByRole('button', { name: 'Up' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Drop a bomb' })).toBeDisabled();
  });

  it('hides the controls when the match is over', () => {
    setCoarse(true);
    const s = playing(['p1', 'p2'], { target: 1 });
    s.players.p2.alive = false;
    B.tick!(s, s.nextAt, rnd);
    B.tick!(s, s.deadline!, rnd);
    expect(s.phase).toBe('done');
    mount(s);
    expect(screen.queryByRole('group', { name: 'Direction pad' })).toBeNull();
  });
});

describe('BlastZone: drawing', () => {
  it('draws nothing until the stage has a size', () => {
    stage = { width: 0, height: 0 };
    mount(playing());
    frame();
    expect(calls).toHaveLength(0);
  });

  it('copes without a 2D context', () => {
    noContext = () => true;
    mount(playing());
    frame();
    expect(calls).toHaveLength(0);
  });

  it('copes when the off-screen layer has no 2D context', () => {
    noContext = (c) => !c.isConnected;
    mount(playing());
    frame();
    expect(drawn('drawImage', true)).toHaveLength(1);
    expect(drawn('fillRect', false)).toHaveLength(0);
  });

  it('paints the arena layer once per grid (pillars, walls, crates, power-ups) and the players every frame', () => {
    const s = playing();
    s.cells[idx(2, 1)] = 'W';
    s.items[idx(3, 1)] = 'b';
    s.items[idx(5, 1)] = 'r';
    s.items[idx(7, 1)] = 's';
    s.cells[idx(7, 1)] = '.';
    s.cells[idx(5, 1)] = '.';
    s.cells[idx(3, 1)] = '.';
    const { update } = mount(s);
    frame();
    const layerText = drawn('fillText', false).map((c) => c.args[0]);
    expect(layerText).toEqual(expect.arrayContaining(['💣', '🔥', '👟']));
    expect(drawn('drawImage', true)).toHaveLength(1);
    // Two players, each with a body + 2 eyes × (white + pupil).
    expect(drawn('arc', true).length).toBeGreaterThanOrEqual(10);
    const painted = drawn('fillRect', false).length;
    frame();
    expect(drawn('fillRect', false).length).toBe(painted); // layer reused

    s.items[idx(3, 1)] = undefined as never;
    delete s.items[idx(3, 1)];
    update(s);
    frame();
    expect(drawn('fillRect', false).length).toBeGreaterThan(painted); // repainted for the new grid
  });

  it('rings you during the countdown', () => {
    mount(countdown());
    frame();
    // Ring: one stroked arc beyond the body arcs of both players.
    const strokes = drawn('stroke', true).length;
    expect(strokes).toBeGreaterThanOrEqual(3);
  });

  it('draws bombs, explosions and power-up pick-ups with sounds', () => {
    const s = playing();
    const p1 = s.players.p1;
    act_(s, 'p1', { type: 'bomb' });
    s.bombs.push({ x: 3, y: 3, owner: 'ghost', fuse: 2, range: 1 }); // unknown owner, nearly lit
    const { update } = mount(s);
    frame();
    expect(drawn('quadraticCurveTo', true)).toHaveLength(2); // two fuses

    // The first bomb goes off: a cross of flames.
    const c = idx(p1.x, p1.y);
    const bombsBefore = s.bombs;
    s.bombs = bombsBefore.slice(1);
    s.flames = { [c]: 6, [c + 1]: 6, [c + BZ_W]: 6, [idx(9, 9)]: 6 };
    calls = [];
    update(s);
    expect(play).toHaveBeenCalledWith('capture');
    frame();
    expect(drawn('save', true).length).toBeGreaterThanOrEqual(4 + 2); // flames + players

    // Old flames burning on (not fresh): drawn with a default age.
    s.t++;
    update(s);
    frame(800); // explosions older than 700ms are forgotten
    frame();

    // Picking up a power-up.
    vi.mocked(play).mockClear();
    p1.cap++;
    update(s);
    expect(play).toHaveBeenCalledWith('snap');
  });

  it('flames die down after the round ends', () => {
    const s = playing();
    s.flames = { [idx(1, 2)]: 6 };
    s.players.p2.alive = false;
    const { update } = mount(s);
    frame();
    B.tick!(s, s.nextAt, rnd);
    expect(s.phase).toBe('roundover');
    update(s);
    calls = [];
    frame(100);
    const early = drawn('save', true).length;
    calls = [];
    frame(1000);
    expect(drawn('save', true).length).toBeLessThan(early);
  });

  it('tweens one-step moves, snaps jumps, and fades out players who die', () => {
    const s = playing(['p1', 'p2', 'p3']);
    s.players.p3.alive = false; // already out when we arrive: not drawn
    const { update } = mount(s);
    frame();
    const p1 = s.players.p1;
    p1.x += p1.x < 5 ? 1 : -1;
    update(s);
    frame(20);
    p1.y += p1.y < 5 ? 4 : -4; // too far to tween
    update(s);
    frame();

    s.players.p2.alive = false;
    update(s);
    calls = [];
    frame(100);
    const fading = drawn('save', true).length;
    expect(fading).toBe(2); // you + Bob fading
    calls = [];
    frame(1000);
    expect(drawn('save', true)).toHaveLength(1);
  });

  it('starts fresh tracks on a new round', () => {
    const s = playing();
    const { update } = mount(s);
    frame();
    s.players.p2.alive = false;
    B.tick!(s, s.nextAt, rnd);
    B.tick!(s, s.deadline!, rnd);
    expect(s.round).toBe(1);
    update(s);
    calls = [];
    frame();
    expect(drawn('save', true)).toHaveLength(2);
  });

  it('skips players waiting for the next round and turns eyes the way players face', () => {
    const s = playing();
    B.playerJoined!(s, 'p3');
    s.players.p1.face = 1;
    s.players.p2.face = 3;
    const { update } = mount(s);
    frame();
    calls = [];
    frame();
    expect(drawn('save', true)).toHaveLength(2); // p3 sits this round out
    // A speed beyond the table still tweens (at base speed).
    s.players.p1.speed = 99;
    s.players.p1.x += s.players.p1.x < 5 ? 1 : -1;
    update(s);
    frame(20);
    expect(drawn('arc', true).length).toBeGreaterThan(0);
  });

  it('draws players who have no colour in the room', () => {
    const s = playing();
    mount(s, 'p1', [makePlayer(1)]);
    frame();
    expect(calls.some((c) => c.m === 'arc')).toBe(true);
  });
});
