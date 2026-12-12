import { describe, it, expect, beforeEach } from 'vitest';
import {
  nightfall as G,
  clock,
  composition,
  shadeTarget,
  shuffle,
  specialsFrom,
  tallyVotes,
  NONE,
  ROLES_MS,
  SCENE_MS,
  VERDICT_MS,
  WHISPER_KEEP,
  WHISPER_MAX,
  type NfState,
  type Role,
} from './nightfall.ts';
import { isError, type ActionReturn } from './types.ts';

let seed = 11;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;

let T = 1_000_000;
clock.now = () => T;

const P = ['ann', 'ben', 'cat', 'dan', 'eve', 'fay', 'gus', 'hal'];
const HOST = { hostId: 'ann' };
const mk = (n = 6, o: Record<string, string | number> = {}) =>
  G.setup({ players: P.slice(0, n), options: { stargazer: 'on', warden: 'on', trickster: 'off', reveal: 'on', nightSecs: 45, discussSecs: 120, voteSecs: 45, ...o }, random: rnd });
const act = (s: NfState, p: string, a: unknown, ctx: { hostId: string } | undefined = HOST) => G.action(s, p, a as any, rnd, ctx);
const errOf = (r: ActionReturn<NfState>) => (isError(r) ? r.error : null);
const good = (r: ActionReturn<NfState>) => expect(errOf(r)).toBeNull();
const bad = (r: ActionReturn<NfState>, msg?: string) => {
  expect(isError(r)).toBe(true);
  if (msg) expect(errOf(r)).toBe(msg);
};
const fire = (s: NfState) => {
  const at = G.nextTick!(s);
  if (at == null) throw new Error('no timer');
  T = Math.max(T, at);
  const r = G.tick!(s, T, rnd);
  if (isError(r)) throw new Error(r.error);
};

/** Force a known deal: players in order get these roles. */
function deal(s: NfState, roles: Role[]) {
  s.players.forEach((p, i) => (s.roles[p] = roles[i]));
}
const who = (s: NfState, r: Role) => s.players.filter((p) => s.roles[p] === r);

/** 6 players: ann shade, ben stargazer, cat warden, dan/eve/fay villagers. Skips to night 1. */
function std(o: Record<string, string | number> = {}) {
  const s = mk(6, o);
  deal(s, ['shade', 'stargazer', 'warden', 'villager', 'villager', 'villager']);
  good(act(s, 'ann', { type: 'skip' }));
  expect(s.phase).toBe('night');
  return s;
}

beforeEach(() => {
  T = 1_000_000;
});

describe('composition', () => {
  it('scales shades with players', () => {
    const sp = { stargazer: true, warden: true, trickster: true };
    expect(composition(5, sp)).toEqual({ shade: 1, stargazer: 1, warden: 1, trickster: 0, villager: 2 });
    expect(composition(6, sp)).toEqual({ shade: 1, stargazer: 1, warden: 1, trickster: 1, villager: 2 });
    expect(composition(7, sp).shade).toBe(2);
    expect(composition(9, sp).shade).toBe(2);
    expect(composition(10, sp).shade).toBe(3);
    expect(composition(12, { stargazer: false, warden: false, trickster: false })).toEqual({ shade: 3, stargazer: 0, warden: 0, trickster: 0, villager: 9 });
  });
  it('reads specials from options', () => {
    expect(specialsFrom({})).toEqual({ stargazer: true, warden: true, trickster: false });
    expect(specialsFrom({ stargazer: 'off', warden: 'off', trickster: 'on' })).toEqual({ stargazer: false, warden: false, trickster: true });
  });
  it('shuffle keeps elements', () => {
    expect(shuffle([1, 2, 3, 4], rnd).sort()).toEqual([1, 2, 3, 4]);
  });
});

describe('setup', () => {
  it('deals exactly the composition', () => {
    for (const n of [5, 6, 7, 10, 12]) {
      const players = Array.from({ length: n }, (_, i) => `p${i}`);
      const s = G.setup({ players, options: { trickster: 'on' }, random: rnd });
      const counts: Record<string, number> = {};
      for (const p of players) counts[s.roles[p]] = (counts[s.roles[p]] ?? 0) + 1;
      for (const [r, c] of Object.entries(s.comp)) expect(counts[r] ?? 0).toBe(c);
      expect(s.phase).toBe('roles');
      expect(s.deadline).toBe(T + SCENE_MS.roles + ROLES_MS);
      expect(s.sceneMs).toBe(SCENE_MS.roles);
    }
  });
  it('applies option values with fallbacks', () => {
    const s = G.setup({ players: P.slice(0, 5), options: { nightSecs: 90, discussSecs: 999, voteSecs: 30, reveal: 'off' }, random: rnd });
    expect(s.nightMs).toBe(90_000);
    expect(s.discussMs).toBe(120_000);
    expect(s.voteMs).toBe(30_000);
    expect(s.revealRoles).toBe(false);
  });
  it('meta', () => {
    expect(G.meta).toMatchObject({ id: 'nightfall', minPlayers: 5, maxPlayers: 12, joinMidGame: true, lateJoiners: 'watch' });
  });
});

describe('role reveal phase', () => {
  it('everyone ready starts the night; ready toggles', () => {
    const s = mk(5);
    good(act(s, 'ann', { type: 'ready' }));
    expect(s.ready).toEqual(['ann']);
    good(act(s, 'ann', { type: 'ready' }));
    expect(s.ready).toEqual([]);
    for (const p of P.slice(0, 5)) good(act(s, p, { type: 'ready', ready: true }));
    expect(s.phase).toBe('night');
    expect(s.day).toBe(1);
  });
  it('timer starts the night', () => {
    const s = mk(5);
    fire(s);
    expect(s.phase).toBe('night');
  });
  it('only host skips; spectators cannot ready', () => {
    const s = mk(5);
    bad(act(s, 'ben', { type: 'skip' }), 'Only the host can skip');
    bad(act(s, 'ann', { type: 'skip' }, { hostId: 'zz' }), 'Only the host can skip');
    bad(act(s, 'zed', { type: 'ready' }));
    bad(act(s, 'ann', { type: 'nope' }), 'Unknown action');
    bad(act(s, 'ann', { type: 'vote', target: 'ben' }), 'Not voting yet');
  });
});

describe('night', () => {
  it('shade kill happens when everyone acted', () => {
    const s = std();
    good(act(s, 'ann', { type: 'target', target: 'dan' }));
    good(act(s, 'ben', { type: 'peek', target: 'ann' }));
    expect(s.phase).toBe('night');
    good(act(s, 'cat', { type: 'shield', target: 'eve' }));
    expect(s.phase).toBe('day');
    expect(s.alive).not.toContain('dan');
    expect(s.dawn).toEqual({ night: 1, taken: 'dan' });
    expect(s.visions).toEqual([{ night: 1, target: 'ann', shade: true }]);
    expect(s.wardLast).toBe('eve');
    expect(s.log.at(-1)).toEqual({ day: 1, kind: 'taken', who: 'dan' });
  });
  it('warden shield saves the target', () => {
    const s = std();
    good(act(s, 'ann', { type: 'target', target: 'dan' }));
    good(act(s, 'ben', { type: 'peek', target: 'cat' }));
    good(act(s, 'cat', { type: 'shield', target: 'dan' }));
    expect(s.phase).toBe('day');
    expect(s.alive).toContain('dan');
    expect(s.dawn?.taken).toBeNull();
    expect(s.log.at(-1)?.kind).toBe('quiet');
  });
  it('validates night actions', () => {
    const s = std();
    bad(act(s, 'dan', { type: 'target', target: 'eve' }), 'Only living Shades choose a target');
    bad(act(s, 'ann', { type: 'target', target: 'ann' }), 'You can’t take a fellow Shade');
    bad(act(s, 'ann', { type: 'target', target: 'zed' }), 'Pick a living player');
    bad(act(s, 'dan', { type: 'peek', target: 'eve' }), 'Only the living Stargazer can do that');
    bad(act(s, 'ben', { type: 'peek', target: 'ben' }), 'You already know yourself');
    bad(act(s, 'ben', { type: 'peek', target: 'zed' }), 'Pick a living player');
    good(act(s, 'ben', { type: 'peek', target: 'eve' }));
    bad(act(s, 'ben', { type: 'peek', target: 'fay' }), 'You’ve already read the stars tonight');
    bad(act(s, 'dan', { type: 'shield', target: 'eve' }), 'Only the living Warden can do that');
    bad(act(s, 'cat', { type: 'shield', target: 'zed' }), 'Pick a living player');
    good(act(s, 'cat', { type: 'shield', target: 'cat' }));
    good(act(s, 'cat', { type: 'shield', target: 'dan' }));
    expect(s.wardPick).toBe('dan');
    bad(act(s, 'ann', { type: 'ready' }), 'Nothing to get ready for');
    bad(act(s, 'ann', { type: 'skip' }), 'Can’t skip now');
  });
  it('warden cannot repeat last night’s shield; day actions rejected at night', () => {
    const s = std();
    s.wardLast = 'eve';
    bad(act(s, 'cat', { type: 'shield', target: 'eve' }), 'You shielded them last night');
    s.phase = 'day';
    bad(act(s, 'ann', { type: 'target', target: 'dan' }), 'Shades only hunt at night');
    bad(act(s, 'ben', { type: 'peek', target: 'dan' }), 'The stars only show at night');
    bad(act(s, 'cat', { type: 'shield', target: 'dan' }), 'You can only shield at night');
    bad(act(s, 'ann', { type: 'whisper', text: 'hi' }), 'Shades can only whisper at night');
  });
  it('timer resolves the night with whatever was chosen', () => {
    const s = std();
    good(act(s, 'ann', { type: 'target', target: 'fay' }));
    fire(s);
    expect(s.phase).toBe('day');
    expect(s.alive).not.toContain('fay');
    expect(s.wardLast).toBeNull();
  });
  it('no majority among shades = nobody taken', () => {
    const s = mk(8, { stargazer: 'off', warden: 'off' });
    deal(s, ['shade', 'shade', 'villager', 'villager', 'villager', 'villager', 'villager', 'villager']);
    good(act(s, 'ann', { type: 'skip' }));
    good(act(s, 'ann', { type: 'target', target: 'cat' }));
    good(act(s, 'ben', { type: 'target', target: 'dan' }));
    expect(shadeTarget(s)).toBeNull();
    expect(s.phase).toBe('night');
    fire(s);
    expect(s.dawn?.taken).toBeNull();
    expect(s.alive).toHaveLength(8);
  });
  it('shades agreeing ends the night early (no specials)', () => {
    const s = mk(8, { stargazer: 'off', warden: 'off' });
    deal(s, ['shade', 'shade', 'villager', 'villager', 'villager', 'villager', 'villager', 'villager']);
    good(act(s, 'ann', { type: 'skip' }));
    good(act(s, 'ann', { type: 'target', target: 'cat' }));
    good(act(s, 'ben', { type: 'target', target: 'dan' }));
    good(act(s, 'ben', { type: 'target', target: 'cat' }));
    expect(s.phase).toBe('day');
    expect(s.alive).not.toContain('cat');
  });
  it('whispers: only living shades, length checks, capped history', () => {
    const s = std();
    bad(act(s, 'dan', { type: 'whisper', text: 'hi' }), 'Only living Shades can whisper');
    bad(act(s, 'ann', { type: 'whisper', text: '   ' }), 'Type something');
    bad(act(s, 'ann', { type: 'whisper', text: 'x'.repeat(WHISPER_MAX + 1) }));
    for (let i = 0; i < WHISPER_KEEP + 5; i++) good(act(s, 'ann', { type: 'whisper', text: `m${i}` }));
    expect(s.whispers).toHaveLength(WHISPER_KEEP);
    expect(s.whispers.at(-1)?.text).toBe(`m${WHISPER_KEEP + 4}`);
  });
});

describe('cutscenes', () => {
  it('every phase adds its opening cutscene to the deadline, also when everyone readies up early', () => {
    const s = mk(6);
    deal(s, ['shade', 'stargazer', 'warden', 'villager', 'villager', 'villager']);
    T += 3_000;
    for (const p of s.players) good(act(s, p, { type: 'ready', ready: true }));
    expect(s.phase).toBe('night');
    expect(s.deadline).toBe(T + SCENE_MS.night + 45_000);
    good(act(s, 'ann', { type: 'target', target: 'dan' }));
    good(act(s, 'ben', { type: 'peek', target: 'eve' }));
    good(act(s, 'cat', { type: 'shield', target: 'eve' }));
    expect(s.phase).toBe('day');
    expect(s.deadline).toBe(T + SCENE_MS.day + 120_000);
    for (const p of s.alive) good(act(s, p, { type: 'ready', ready: true }));
    expect(s.phase).toBe('vote');
    expect(s.deadline).toBe(T + SCENE_MS.vote + 45_000);
    for (const p of s.alive) good(act(s, p, { type: 'vote', target: NONE }));
    expect(s.phase).toBe('verdict');
    expect(s.deadline).toBe(T + SCENE_MS.verdict + VERDICT_MS);
  });

  it('the view reports the timer and the cutscene separately', () => {
    const s = std();
    const v = G.view(s, 'dan');
    expect(v.phaseMs).toBe(45_000);
    expect(v.sceneMs).toBe(SCENE_MS.night);
    expect(v.deadline).toBe(T + SCENE_MS.night + 45_000);
  });

  it('game over has no cutscene time or deadline', () => {
    const s = std();
    good(act(s, 'ann', { type: 'target', target: 'dan' }));
    good(act(s, 'ben', { type: 'peek', target: 'eve' }));
    good(act(s, 'cat', { type: 'shield', target: 'eve' }));
    good(act(s, 'ann', { type: 'skip' }));
    for (const p of ['ben', 'cat', 'eve', 'fay']) good(act(s, p, { type: 'vote', target: 'ann' }));
    good(act(s, 'ann', { type: 'vote', target: 'ben' }));
    expect(s.phase).toBe('over');
    expect(G.view(s, 'ann')).toMatchObject({ sceneMs: 0, deadline: null });
  });
});

describe('day and vote', () => {
  function toDay() {
    const s = std();
    good(act(s, 'ann', { type: 'target', target: 'dan' }));
    good(act(s, 'ben', { type: 'peek', target: 'eve' }));
    good(act(s, 'cat', { type: 'shield', target: 'eve' }));
    expect(s.phase).toBe('day');
    return s;
  }
  it('all living ready starts the vote; dead cannot ready', () => {
    const s = toDay();
    bad(act(s, 'dan', { type: 'ready' }), 'Only living players can do that');
    for (const p of s.alive) good(act(s, p, { type: 'ready', ready: true }));
    expect(s.phase).toBe('vote');
  });
  it('host skip and timer start the vote', () => {
    const s = toDay();
    good(act(s, 'ann', { type: 'skip' }));
    expect(s.phase).toBe('vote');
    const s2 = toDay();
    fire(s2);
    expect(s2.phase).toBe('vote');
  });
  it('banishing the last shade wins for the village', () => {
    const s = toDay();
    good(act(s, 'ann', { type: 'skip' }));
    bad(act(s, 'dan', { type: 'vote', target: 'ann' }), 'Only living players vote');
    bad(act(s, 'ben', { type: 'vote', target: 'ben' }), 'You can’t vote for yourself');
    bad(act(s, 'ben', { type: 'vote', target: 'dan' }), 'Pick a living player');
    for (const p of ['ben', 'cat', 'eve', 'fay']) good(act(s, p, { type: 'vote', target: 'ann' }));
    expect(s.phase).toBe('vote');
    good(act(s, 'ann', { type: 'vote', target: NONE }));
    expect(s.phase).toBe('over');
    expect(s.winner).toBe('village');
    expect(s.verdict?.banished).toBe('ann');
    const r = G.result(s)!;
    expect(r.winners.sort()).toEqual(['ben', 'cat', 'dan', 'eve', 'fay']);
    expect(G.nextTick!(s)).toBeNull();
    bad(act(s, 'ann', { type: 'ready' }), 'The game is over');
    bad(G.tick!(s, T, rnd));
  });
  it('tie means nobody banished; verdict then night 2', () => {
    const s = toDay();
    good(act(s, 'ann', { type: 'skip' }));
    good(act(s, 'ann', { type: 'vote', target: 'ben' }));
    good(act(s, 'ben', { type: 'vote', target: 'ann' }));
    fire(s);
    expect(s.phase).toBe('verdict');
    expect(s.verdict?.banished).toBeNull();
    expect(s.deadline).toBe(T + SCENE_MS.verdict + VERDICT_MS);
    fire(s);
    expect(s.phase).toBe('night');
    expect(s.day).toBe(2);
  });
  it('banishing a villager continues; host can skip verdict', () => {
    const s = toDay();
    good(act(s, 'ann', { type: 'skip' }));
    for (const p of ['ann', 'ben', 'cat']) good(act(s, p, { type: 'vote', target: 'fay' }));
    fire(s);
    expect(s.phase).toBe('verdict');
    expect(s.alive).not.toContain('fay');
    expect(s.deaths.fay).toEqual({ day: 1, cause: 'banished' });
    good(act(s, 'ann', { type: 'skip' }));
    expect(s.phase).toBe('night');
  });
  it('shades win at parity', () => {
    const s = mk(5, { stargazer: 'off', warden: 'off' });
    deal(s, ['shade', 'villager', 'villager', 'villager', 'villager']);
    good(act(s, 'ann', { type: 'skip' }));
    good(act(s, 'ann', { type: 'target', target: 'ben' }));
    good(act(s, 'ann', { type: 'skip' }));
    for (const p of ['ann', 'cat', 'dan']) good(act(s, p, { type: 'vote', target: 'eve' }));
    fire(s);
    expect(s.phase).toBe('verdict');
    fire(s);
    good(act(s, 'ann', { type: 'target', target: 'cat' }));
    expect(s.winner).toBe('shades');
    expect(G.result(s)).toMatchObject({ winners: ['ann'] });
  });
  it('trickster wins when banished', () => {
    const s = mk(6, { trickster: 'on' });
    deal(s, ['shade', 'stargazer', 'warden', 'trickster', 'villager', 'villager']);
    good(act(s, 'ann', { type: 'skip' }));
    good(act(s, 'ben', { type: 'peek', target: 'dan' }));
    expect(s.visions[0].shade).toBe(false);
    fire(s);
    good(act(s, 'ann', { type: 'skip' }));
    for (const p of ['ann', 'ben', 'cat']) good(act(s, p, { type: 'vote', target: 'dan' }));
    fire(s);
    expect(s.winner).toBe('trickster');
    expect(G.result(s)).toMatchObject({ winners: ['dan'] });
  });
  it('tallyVotes', () => {
    expect(tallyVotes({}, ['a'])).toBeNull();
    expect(tallyVotes({ a: 'b', b: NONE, c: NONE }, ['a', 'b', 'c'])).toBeNull();
    expect(tallyVotes({ a: 'b', c: 'b', b: 'a' }, ['a', 'b', 'c'])).toBe('b');
    expect(tallyVotes({ a: 'b', z: 'a', y: 'a' }, ['a', 'b'])).toBe('b');
  });
});

describe('view hides secrets', () => {
  it('roles, mates, night info', () => {
    const s = mk(8, { trickster: 'on' });
    deal(s, ['shade', 'shade', 'stargazer', 'warden', 'trickster', 'villager', 'villager', 'villager']);
    good(act(s, 'ann', { type: 'skip' }));
    good(act(s, 'ann', { type: 'whisper', text: 'take fay' }));
    good(act(s, 'ann', { type: 'target', target: 'fay' }));
    good(act(s, 'cat', { type: 'peek', target: 'ben' }));
    good(act(s, 'dan', { type: 'shield', target: 'gus' }));

    const shade = G.view(s, 'ann');
    expect(shade.myRole).toBe('shade');
    expect(shade.mates).toEqual(['ben']);
    expect(shade.players.find((p) => p.id === 'ben')?.role).toBe('shade');
    expect(shade.players.find((p) => p.id === 'cat')?.role).toBeNull();
    expect(shade.shadeVotes).toEqual({ ann: 'fay' });
    expect(shade.whispers).toHaveLength(1);
    expect(shade.myPick).toBe('fay');
    expect(shade.visions).toBeNull();

    const villager = G.view(s, 'fay');
    expect(villager.myRole).toBe('villager');
    expect(villager.mates).toEqual([]);
    expect(villager.shadeVotes).toBeNull();
    expect(villager.whispers).toBeNull();
    expect(villager.players.filter((p) => p.role).map((p) => p.id)).toEqual(['fay']);
    const json = JSON.stringify(villager);
    expect(json).not.toContain('take fay');
    expect(json).not.toContain('"role":"shade"');
    expect(json).not.toContain('"myPick":"');

    const star = G.view(s, 'cat');
    expect(star.visions).toEqual([{ night: 1, target: 'ben', shade: true }]);
    expect(star.myPick).toBe('ben');
    const ward = G.view(s, 'dan');
    expect(ward.myPick).toBe('gus');
    expect(ward.wardLast).toBeNull();

    const spec = G.view(s, null);
    expect(spec.seated).toBe(false);
    expect(spec.myRole).toBeNull();
    expect(spec.players.every((p) => p.role === null)).toBe(true);
    expect(JSON.stringify(spec)).not.toContain('"role":"shade"');
  });
  it('dead players see nothing new; fallen roles follow the option', () => {
    const s = std({ reveal: 'off' });
    good(act(s, 'ann', { type: 'whisper', text: 'secret plan' }));
    good(act(s, 'ann', { type: 'target', target: 'dan' }));
    fire(s);
    const dead = G.view(s, 'dan');
    expect(dead.alive).toBe(false);
    expect(dead.players.find((p) => p.id === 'ann')?.role).toBeNull();
    const other = G.view(s, 'eve');
    expect(other.players.find((p) => p.id === 'dan')?.role).toBeNull();
    expect(other.players.find((p) => p.id === 'dan')?.cause).toBe('night');

    const s2 = std({ reveal: 'on' });
    good(act(s2, 'ann', { type: 'target', target: 'ben' }));
    fire(s2);
    expect(G.view(s2, 'eve').players.find((p) => p.id === 'ben')?.role).toBe('stargazer');
    // A dead stargazer keeps their past visions but a dead shade loses whispers.
    expect(G.view(s2, 'ben').visions).toEqual([]);
  });
  it('dead shade loses access to whispers and night votes', () => {
    const s = mk(8, { stargazer: 'off', warden: 'off' });
    deal(s, ['shade', 'shade', 'villager', 'villager', 'villager', 'villager', 'villager', 'villager']);
    good(act(s, 'ann', { type: 'skip' }));
    good(act(s, 'ann', { type: 'whisper', text: 'psst' }));
    s.alive = s.alive.filter((p) => p !== 'ben');
    s.deaths.ben = { day: 1, cause: 'banished' };
    const v = G.view(s, 'ben');
    expect(v.whispers).toBeNull();
    expect(v.shadeVotes).toBeNull();
    expect(v.mates).toEqual(['ann']);
  });
  it('votes hidden during voting, public after; everything public at the end', () => {
    const s = std();
    fire(s);
    good(act(s, 'ann', { type: 'skip' }));
    good(act(s, 'ben', { type: 'vote', target: 'ann' }));
    const v = G.view(s, 'cat');
    expect(v.voted).toEqual(['ben']);
    expect(v.myVote).toBeNull();
    expect(G.view(s, 'ben').myVote).toBe('ann');
    expect(JSON.stringify(v.verdict)).toBe('null');
    for (const p of ['ann', 'cat', 'dan', 'eve', 'fay']) good(act(s, p, { type: 'vote', target: p === 'ann' ? 'ben' : 'ann' }));
    expect(s.phase).toBe('over');
    const end = G.view(s, null);
    expect(end.players.every((p) => p.role)).toBe(true);
    expect(end.verdict?.votes.ben).toBe('ann');
  });
});

describe('leavers', () => {
  it('a leaving shade ends the game for the village', () => {
    const s = std();
    good(G.playerLeft!(s, 'ann'));
    expect(s.winner).toBe('village');
    expect(s.winNote).toBe('after players left');
    expect(G.result(s)?.summary).toContain('after players left');
    expect(G.result(s)?.winners).not.toContain('ann');
  });
  it('leaver mid-night unblocks the night; votes for them dropped', () => {
    const s = std();
    good(act(s, 'ann', { type: 'target', target: 'dan' }));
    good(act(s, 'ben', { type: 'peek', target: 'ann' }));
    good(G.playerLeft!(s, 'cat'));
    expect(s.phase).toBe('day');
    expect(s.alive).not.toContain('dan');
    expect(s.log.some((l) => l.kind === 'left' && l.who === 'cat')).toBe(true);
    good(act(s, 'ann', { type: 'skip' }));
    good(act(s, 'ben', { type: 'vote', target: 'eve' }));
    good(G.playerLeft!(s, 'eve'));
    expect(s.votes.ben).toBeUndefined();
    // leaving twice / unknown / over is harmless
    good(G.playerLeft!(s, 'eve'));
    good(G.playerLeft!(s, 'zed'));
  });
  it('leaver in vote completes it; dead leaver changes nothing', () => {
    const s = std();
    good(act(s, 'ann', { type: 'target', target: 'dan' }));
    fire(s);
    good(G.playerLeft!(s, 'dan'));
    expect(s.phase).toBe('day');
    good(act(s, 'ann', { type: 'skip' }));
    for (const p of ['ann', 'ben', 'cat', 'eve']) good(act(s, p, { type: 'vote', target: p === 'eve' ? 'ben' : 'eve' }));
    expect(s.phase).toBe('vote');
    good(G.playerLeft!(s, 'fay'));
    expect(s.phase).toBe('verdict');
    expect(s.verdict?.banished).toBe('eve');
  });
  it('leaver during the role reveal; parity via leaving', () => {
    const s = mk(5, { stargazer: 'off', warden: 'off' });
    deal(s, ['shade', 'villager', 'villager', 'villager', 'villager']);
    for (const p of ['ann', 'ben', 'cat', 'dan']) good(act(s, p, { type: 'ready', ready: true }));
    good(G.playerLeft!(s, 'eve'));
    expect(s.phase).toBe('night');
    good(G.playerLeft!(s, 'dan'));
    good(G.playerLeft!(s, 'cat'));
    expect(s.winner).toBe('shades');
    good(G.playerLeft!(s, 'ben'));
  });
  it('result before the end and with no winner', () => {
    const s = std();
    expect(G.result(s)).toBeNull();
    s.phase = 'over';
    expect(G.result(s)).toMatchObject({ draw: true });
  });
  it('tick errors when not due', () => {
    const s = std();
    bad(G.tick!(s, T, rnd), 'Not yet');
  });
});
