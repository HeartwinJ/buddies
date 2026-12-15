import { describe, expect, it } from 'vitest';
import { nightfall as G, NONE, SCENE_MS, type NfView } from '../../../../shared/games/nightfall.ts';
import { ENDING_MS, openingScene, scenesFor } from './scenes.ts';

const P = ['p1', 'p2', 'p3', 'p4', 'p5'];
const nameOf = (id: string) => ({ p1: 'Alice', p2: 'Bob', p3: 'Cara', p4: 'Dan', p5: 'Eve' })[id] ?? '?';

function view(patch: Partial<NfView> = {}): NfView {
  const s = G.setup({ players: P, options: {}, random: () => 0.42 });
  return { ...G.view(s, 'p1'), ...patch };
}
const withRole = (id: string, role: NfView['players'][number]['role']) => view().players.map((p) => (p.id === id ? { ...p, role, alive: false } : p));

describe('openingScene', () => {
  it('welcomes everyone to Hollowmere during the role reveal', () => {
    expect(openingScene(view(), nameOf)).toMatchObject({ id: 'intro', ms: SCENE_MS.roles, title: 'Welcome to Hollowmere' });
  });

  it('wakes untouched when nobody was taken', () => {
    const sc = openingScene(view({ phase: 'day', day: 2, dawn: { night: 2, taken: null } }), nameOf);
    expect(sc).toMatchObject({ id: 'safe', kicker: 'Day 2', title: 'The village wakes untouched' });
  });

  it('names the role of the taken when it is known', () => {
    const sc = openingScene(view({ phase: 'day', day: 1, dawn: { night: 1, taken: 'p3' }, players: withRole('p3', 'warden') }), nameOf);
    expect(sc).toMatchObject({ id: 'taken', title: 'Cara was taken in the night', sub: 'They were the Warden.', who: 'p3' });
  });

  it('badges a banished Shade, a banished special, and leaves an unknown role unbadged', () => {
    const verdict = { day: 1, banished: 'p5', votes: { p1: 'p5' } };
    expect(openingScene(view({ phase: 'verdict', verdict, players: withRole('p5', 'shade') }), nameOf)).toMatchObject({
      id: 'banished',
      ms: SCENE_MS.verdict,
      title: 'Eve is banished',
      badge: 'They were a Shade',
      who: 'p5',
    });
    expect(openingScene(view({ phase: 'verdict', verdict, players: withRole('p5', 'stargazer') }), nameOf)?.badge).toBe('They were the Stargazer');
    expect(openingScene(view({ phase: 'verdict', verdict }), nameOf)?.badge).toBeUndefined();
  });

  it.each([
    ['nobody voted', {}, 'Nobody cast a vote.'],
    ['mercy', { p1: NONE, p2: NONE, p3: 'p4' }, 'The village chose mercy.'],
    ['a tie', { p1: 'p4', p2: 'p5' }, 'The vote was tied.'],
    ['an even spare split', { p1: NONE, p2: 'p5' }, 'The vote was tied.'],
  ])('explains why nobody was banished: %s', (_n, votes, sub) => {
    const sc = openingScene(view({ phase: 'verdict', verdict: { day: 1, banished: null, votes } }), nameOf);
    expect(sc).toMatchObject({ id: 'spared', title: 'Nobody is banished', sub });
  });

  it('handles a verdict phase with no verdict, and has nothing for the end', () => {
    expect(openingScene(view({ phase: 'verdict', verdict: null }), nameOf)?.sub).toBe('Nobody cast a vote.');
    expect(openingScene(view({ phase: 'over' }), nameOf)).toBeNull();
  });
});

describe('scenesFor at the end of the game', () => {
  it('plays the dawn, then the Shades’ victory, after a deadly last night', () => {
    const v = view({ phase: 'over', day: 3, deadline: null, winner: 'shades', dawn: { night: 3, taken: 'p2' } });
    const scenes = scenesFor({ phase: 'night', day: 3 }, v, nameOf, Date.now());
    expect(scenes.map((s) => s.id)).toEqual(['taken', 'shades']);
    expect(scenes[1].ms).toBe(ENDING_MS);
  });

  it('plays only the Trickster’s ending when the verdict is from another day', () => {
    const v = view({ phase: 'over', day: 2, deadline: null, winner: 'trickster', verdict: { day: 1, banished: null, votes: {} } });
    expect(scenesFor({ phase: 'vote', day: 2 }, v, nameOf, Date.now()).map((s) => s.id)).toEqual(['trickster']);
  });

  it('plays nothing for a game that ended without a winner, from another phase', () => {
    const v = view({ phase: 'over', day: 1, deadline: null, winner: null });
    expect(scenesFor({ phase: 'day', day: 1 }, v, nameOf, Date.now())).toEqual([]);
  });

  it('plays no scene on joining a phase without a timer', () => {
    expect(scenesFor(null, view({ deadline: null }), nameOf, Date.now())).toEqual([]);
  });
});
