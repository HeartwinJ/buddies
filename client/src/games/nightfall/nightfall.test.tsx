import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { MotionGlobalConfig } from 'motion/react';

vi.mock('../../net.ts', async () => (await import('../../test/fakeNet.ts')).fakeNetModule);

import { nightfall as G, clock, NONE, SCENE_MS, type NfState } from '../../../../shared/games/nightfall.ts';
import { isError } from '../../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../../test/fakeNet.ts';
import { renderWithTheme } from '../../test/render.tsx';
import { LATE_JOIN_MS, scenesFor } from './scenes.ts';
import NightfallGame from './NightfallGame.tsx';

const P = ['p1', 'p2', 'p3', 'p4', 'p5'];
const NAMES: Record<string, string> = { p1: 'Alice', p2: 'Bob', p3: 'Cara', p4: 'Dan', p5: 'Eve' };
const nameOf = (id: string) => NAMES[id] ?? '?';
const HOST = { hostId: 'p1' };
const rnd = () => 0.42;

// happy-dom's Web Animations stub rejects when Motion cancels an animation; tests don't need them.
MotionGlobalConfig.skipAnimations = true;

let T = Date.now();
clock.now = () => T;
afterEach(() => {
  T = Date.now();
});

function ok<S>(r: unknown, s: S) {
  if (isError(r as never)) throw new Error((r as { error: string }).error);
  return s;
}

/** Five players: Eve is the only Shade, everyone else a villager. */
function newGame(): NfState {
  const s = G.setup({ players: P, options: { stargazer: 'off', warden: 'off', trickster: 'off', reveal: 'on', nightSecs: 45, discussSecs: 120, voteSecs: 45 }, random: rnd });
  P.forEach((p) => (s.roles[p] = p === 'p5' ? 'shade' : 'villager'));
  return s;
}
const act_ = (s: NfState, p: string, a: object) => ok(G.action(s, p, a as never, rnd, HOST), s);

/** Plays to the given phase; the last transition happens at `startAt`. */
function playTo(phase: 'night' | 'day' | 'vote' | 'verdict', startAt: number) {
  const s = newGame();
  T = phase === 'night' ? startAt : startAt - 60_000;
  act_(s, 'p1', { type: 'skip' }); // roles -> night
  if (phase === 'night') return s;
  T = phase === 'day' ? startAt : startAt - 50_000;
  act_(s, 'p5', { type: 'target', target: 'p2' }); // the lone Shade decides -> dawn
  expect(s.phase).toBe('day');
  if (phase === 'day') return s;
  T = phase === 'vote' ? startAt : startAt - 30_000;
  act_(s, 'p1', { type: 'skip' }); // day -> vote
  expect(s.phase).toBe('vote');
  if (phase === 'vote') return s;
  T = startAt;
  for (const p of ['p1', 'p3', 'p4']) act_(s, p, { type: 'vote', target: 'p5' });
  act_(s, 'p5', { type: 'vote', target: 'p1' });
  return s;
}

describe('scenesFor', () => {
  it('plays the opening scene on every phase change, even after an early ready-up', () => {
    const s = playTo('vote', Date.now());
    const v = G.view(s, 'p1');
    const scenes = scenesFor({ phase: 'day', day: 1 }, v, nameOf, Date.now());
    expect(scenes.map((x) => x.id)).toEqual(['gather']);
    expect(scenes[0].ms).toBe(SCENE_MS.vote);
  });

  it('plays nothing when the phase has not changed', () => {
    const s = playTo('vote', Date.now());
    expect(scenesFor({ phase: 'vote', day: 1 }, G.view(s, 'p1'), nameOf, Date.now())).toEqual([]);
  });

  it('names who was taken at dawn', () => {
    const s = playTo('day', Date.now());
    const [scene] = scenesFor({ phase: 'night', day: 1 }, G.view(s, 'p3'), nameOf, Date.now());
    expect(scene.id).toBe('taken');
    expect(scene.title).toContain('Bob');
    expect(scene.who).toBe('p2');
  });

  it('on joining, replays only a phase that began within the late-join window', () => {
    const now = Date.now();
    const fresh = G.view(playTo('night', now - 500), 'p1');
    expect(scenesFor(null, fresh, nameOf, now).map((x) => x.id)).toEqual(['nightfall']);
    const late = G.view(playTo('night', now - LATE_JOIN_MS - 500), 'p1');
    expect(scenesFor(null, late, nameOf, now)).toEqual([]);
  });

  it('at game over plays the banishment first, then the ending', () => {
    const s = playTo('verdict', Date.now());
    expect(s.phase).toBe('over');
    const ids = scenesFor({ phase: 'vote', day: 1 }, G.view(s, 'p1'), nameOf, Date.now()).map((x) => x.id);
    expect(ids).toEqual(['banished', 'village']);
  });

  it('never replays a finished game to someone who joins late', () => {
    const s = playTo('verdict', Date.now());
    expect(scenesFor(null, G.view(s, 'p1'), nameOf, Date.now())).toEqual([]);
  });
});

function mount(s: NfState, me = 'p1') {
  const view = G.view(s, me);
  const players = P.map((_, i) => makePlayer(i + 1));
  const room = makeRoom({ you: me, players, status: 'playing', selectedGame: 'nightfall', game: { id: 'nightfall', seats: P, view, result: null } });
  const send = vi.fn().mockResolvedValue({ ok: true });
  const utils = renderWithTheme(<NightfallGame view={view} room={room} seats={P} me={me} send={send} nameOf={nameOf} />);
  return { send, ...utils };
}

describe('NightfallGame', () => {
  it('votes by tapping a player in the square, and spares from the campfire', async () => {
    const s = playTo('vote', Date.now() - 10_000); // began a while ago: no cutscene
    const { send } = mount(s);
    await act(async () => {});
    fireEvent.click(await screen.findByRole('button', { name: 'Vote to banish Eve' }));
    expect(send).toHaveBeenCalledWith({ type: 'vote', target: 'p5' });
    fireEvent.click(screen.getByRole('button', { name: 'Spare everyone' }));
    expect(send).toHaveBeenCalledWith({ type: 'vote', target: NONE });
    // You can't vote for yourself.
    expect(screen.queryByRole('button', { name: 'Vote to banish Alice' })).toBeNull();
  });

  it('plays the cutscene for a phase that just began, and a tap skips it', async () => {
    const s = playTo('night', Date.now());
    mount(s, 'p5');
    const scene = await screen.findByRole('button', { name: /Night falls on Hollowmere\. Tap to skip\./ });
    expect(screen.queryByRole('button', { name: 'Take Bob tonight' })).toBeNull();
    fireEvent.click(scene);
    expect(await screen.findByRole('button', { name: 'Take Bob tonight' }, { timeout: 3000 })).toBeInTheDocument();
  });

  it('lets the Shade pick prey in the square', async () => {
    const s = playTo('night', Date.now() - 10_000);
    const { send } = mount(s, 'p5');
    fireEvent.click(await screen.findByRole('button', { name: 'Take Cara tonight' }));
    expect(send).toHaveBeenCalledWith({ type: 'target', target: 'p3' });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Take Eve tonight' })).toBeNull());
  });
});
