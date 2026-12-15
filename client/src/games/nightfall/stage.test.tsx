import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { MotionGlobalConfig } from 'motion/react';

vi.mock('../../net.ts', async () => (await import('../../test/fakeNet.ts')).fakeNetModule);

import { nightfall as G, type NfView } from '../../../../shared/games/nightfall.ts';
import { makePlayer, makeRoom } from '../../test/fakeNet.ts';
import { renderWithTheme } from '../../test/render.tsx';
import { Nightfall } from '../Nightfall.tsx';
import type { Scene, SceneId } from './scenes.ts';
import { lookOf, Stage, type StageProps } from './Stage.tsx';
import { seat, Square, RING } from './Square.tsx';

MotionGlobalConfig.skipAnimations = true;

const P = ['p1', 'p2', 'p3', 'p4', 'p5'];
const baseView = (patch: Partial<NfView> = {}): NfView => ({ ...G.view(G.setup({ players: P, options: {}, random: () => 0.42 }), 'p1'), ...patch });

function stage(patch: Partial<StageProps> = {}, opts?: Parameters<typeof renderWithTheme>[1]) {
  const props: StageProps = {
    v: baseView(),
    scene: null,
    sceneKey: 0,
    onSkip: vi.fn(),
    colorOf: () => '#f00',
    kicker: 'Prologue',
    title: 'Your role',
    remaining: null,
    progress: 0,
    urgent: false,
    ambience: true,
    onAmbience: vi.fn(),
    ...patch,
  };
  return { props, ...renderWithTheme(<Stage {...props} />, opts) };
}
const scene = (id: SceneId, patch: Partial<Scene> = {}): Scene => ({ id, ms: 1000, kicker: 'K', title: `Scene ${id}`, ...patch });

afterEach(() => {
  vi.restoreAllMocks();
});

describe('lookOf', () => {
  it('maps each phase and ending to a sky', () => {
    expect(lookOf(baseView({ phase: 'roles' }))).toBe('dusk');
    expect(lookOf(baseView({ phase: 'night' }))).toBe('night');
    expect(lookOf(baseView({ phase: 'day' }))).toBe('day');
    expect(lookOf(baseView({ phase: 'vote' }))).toBe('sunset');
    expect(lookOf(baseView({ phase: 'verdict' }))).toBe('crimson');
    expect(lookOf(baseView({ phase: 'over', winner: 'village' }))).toBe('day');
    expect(lookOf(baseView({ phase: 'over', winner: 'shades' }))).toBe('blood');
    expect(lookOf(baseView({ phase: 'over', winner: 'trickster' }))).toBe('violet');
    expect(lookOf(baseView({ phase: 'over', winner: null }))).toBe('dusk');
  });
});

describe('Stage', () => {
  it('shows the banner with no orb in a crimson sky, and the ambience button does not skip', () => {
    const { props, container } = stage({ v: baseView({ phase: 'verdict' }), kicker: 'Day 1', title: 'The village has spoken' });
    expect(screen.getByRole('region', { name: 'Day 1: The village has spoken' })).toBeInTheDocument();
    expect(container.querySelector('.nf-orb')).toBeNull();
    expect(container.querySelector('.nf-stars')).toBeNull();
    expect(screen.queryByRole('timer')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Ambience on' }));
    expect(props.onAmbience).toHaveBeenCalled();
    expect(props.onSkip).not.toHaveBeenCalled();
  });

  it('draws the elapsed part of the arc and the sun along it during the day', () => {
    const { container } = stage({ v: baseView({ phase: 'day' }), remaining: 30_000, progress: 0.5 });
    expect(container.querySelector('.nf-arc path.done')).toHaveStyle({ strokeDasharray: '0.5 1' });
    expect(container.querySelector('.nf-orb.sun')).not.toBeNull();
    expect(screen.getByRole('timer')).toHaveTextContent('0:30');
  });

  it.each([
    ['intro', ['.nf-fog', '.nf-orb.moon']],
    ['nightfall', ['.nf-orb.moon']],
    ['taken', ['.nf-flash', '.nf-orb.sun', '.nf-cdot']],
    ['safe', ['.nf-orb.sun']],
    ['gather', ['.nf-torch', '.nf-orb.sun']],
    ['banished', ['.nf-torch', '.nf-badge']],
    ['spared', ['.nf-torch']],
    ['village', ['.nf-rays', '.nf-lantern']],
    ['shades', ['.nf-redfog', '.nf-eye', '.nf-orb.moon.blood']],
    ['trickster', ['.nf-card', '.nf-suit.red']],
  ] as const)('plays the %s cutscene with its own layers', (id, selectors) => {
    const sc = scene(id, { sub: 'sub text', who: id === 'taken' ? 'p2' : undefined, badge: id === 'banished' ? 'They were a Shade' : undefined });
    const { props, container } = stage({ scene: sc });
    for (const sel of selectors) expect(container.querySelector(sel), sel).not.toBeNull();
    expect(screen.getByText('sub text')).toBeInTheDocument();
    const btn = screen.getByRole('button', { name: `Scene ${id}. Tap to skip.` });
    fireEvent.keyDown(btn, { key: ' ' });
    expect(props.onSkip).toHaveBeenCalledTimes(1);
    fireEvent.click(btn);
    expect(props.onSkip).toHaveBeenCalledTimes(2);
  });

  it('scrolls the game area back to the top when a cutscene starts', async () => {
    const main = document.createElement('div');
    main.className = 'room-main';
    document.body.appendChild(main);
    Object.defineProperty(main, 'scrollTop', { value: 120, configurable: true });
    const scrollTo = vi.fn();
    main.scrollTo = scrollTo as never;
    stage({ scene: scene('nightfall') }, { container: main });
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' }));
    main.remove();
  });

  it('measures its width: a phone-sized stage uses the flatter arc', () => {
    const w = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
    const { container, unmount } = stage({ v: baseView({ phase: 'night' }), remaining: 10_000, progress: 0.2 });
    expect(container.querySelector('.nf-arc')).toHaveAttribute('viewBox', '0 0 400 108');
    unmount();
    w.mockReturnValue(900);
    const ro = window.ResizeObserver;
    // Without ResizeObserver the width is measured once.
    delete (window as { ResizeObserver?: unknown }).ResizeObserver;
    try {
      const r = stage({ v: baseView({ phase: 'night' }) });
      expect(r.container.querySelector('.nf-arc')).toHaveAttribute('viewBox', '0 0 900 141');
    } finally {
      window.ResizeObserver = ro;
    }
  });
});

describe('Square', () => {
  it('starts the circle from the first seat when the bottom player is not seated, and draws lines from unknown voters at the centre', () => {
    const tokens = P.map((id) => ({ id, name: id, color: '#fff', alive: true, me: false, label: id }));
    const { container } = renderWithTheme(
      <Square title="Ring" tokens={[...tokens, ...['p6', 'p7', 'p8', 'p9'].map((id) => ({ ...tokens[0], id, label: id }))]} bottom="nobody" lines={[{ from: 'ghost', to: 'gone', color: '#0f0' }]} />,
    );
    expect(container.querySelector('.nf-ring')).toHaveClass('size-s');
    const first = container.querySelector<HTMLElement>('[aria-label="p1"]')!;
    const [x, y] = seat(0, 9);
    expect(first.style.left).toBe(`${x}%`);
    expect(first.style.top).toBe(`${y}%`);
    expect(container.querySelectorAll('.nf-lines path')).toHaveLength(1);
    expect(RING.cx).toBe(50);
  });

  it('uses the smallest avatars for crowded circles and shows short tags there', () => {
    const tokens = Array.from({ length: 11 }, (_, i) => ({ id: `q${i}`, name: `Q${i}`, color: '#fff', alive: false, me: false, label: `Q${i}`, tag: { text: 'taken · night 1', kind: 'dead' as const, short: '🌙 night 1' } }));
    const { container } = renderWithTheme(<Square title="Ring" tokens={tokens} />);
    expect(container.querySelector('.nf-ring')).toHaveClass('size-xs');
    expect(container.querySelectorAll('.nf-tag .short')).toHaveLength(11);
  });
});

describe('Nightfall (lazy entry)', () => {
  it('loads the game for a seated player', async () => {
    const v = baseView();
    const room = makeRoom({ players: P.map((_, i) => makePlayer(i + 1)), status: 'playing', selectedGame: 'nightfall', game: { id: 'nightfall', seats: P, view: v, result: null } });
    const { container } = renderWithTheme(<Nightfall view={v} room={room} seats={P} me="p1" send={vi.fn()} nameOf={(id) => id} />);
    expect(container.querySelector('.nf-loading')).not.toBeNull();
    expect(await screen.findByRole('button', { name: 'Peek at your role' }, { timeout: 15_000 })).toBeInTheDocument();
  }, 20_000);

  it('previews the roles in the lobby, at the five-player minimum and beyond', () => {
    const Lobby = Nightfall.LobbyExtras!;
    const { unmount } = renderWithTheme(<Lobby room={makeRoom({ players: [makePlayer(1), makePlayer(2)], options: {} })} isHost setOptions={vi.fn()} />);
    expect(screen.getByText(/With 5 players \(minimum\)/)).toBeInTheDocument();
    expect(screen.getByLabelText('Roles in this game')).toHaveTextContent('1 Shade');
    unmount();
    const players = Array.from({ length: 7 }, (_, i) => makePlayer(i + 1));
    renderWithTheme(<Lobby room={makeRoom({ players, options: { stargazer: 'off', warden: 'off' } })} isHost={false} setOptions={vi.fn()} />);
    expect(screen.getByText('With 7 players')).toBeInTheDocument();
    expect(screen.getByLabelText('Roles in this game')).toHaveTextContent('2 Shades');
    expect(screen.getByLabelText('Roles in this game')).toHaveTextContent('5 Villagers');
  });
});
