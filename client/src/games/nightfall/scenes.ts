/**
 * Which cutscene(s) bridge one Nightfall view to the next. Pure, so it's easy to test: the component feeds it the
 * previous and the new view and plays whatever comes back.
 */
import { NONE, ROLE_INFO, SCENE_MS, type NfView } from '../../../../shared/games/nightfall.ts';

export type SceneId = 'intro' | 'nightfall' | 'taken' | 'safe' | 'gather' | 'banished' | 'spared' | 'village' | 'shades' | 'trickster';

/** Endings aren't timed by the server (the game is over), so they get their own length. */
export const ENDING_MS = 5_500;
/** Joining or reconnecting later than this into a phase skips its cutscene. */
export const LATE_JOIN_MS = 1_500;

export interface Scene {
  id: SceneId;
  ms: number;
  kicker: string;
  title: string;
  sub?: string;
  /** Player id shown with a colour dot in the title (taken / banished). */
  who?: string;
  /** Role badge (banishment with role reveal on). */
  badge?: string;
}

type NameOf = (id: string) => string;

function dawnScene(v: NfView, nameOf: NameOf, ms: number): Scene {
  const taken = v.dawn?.taken;
  if (!taken) return { id: 'safe', ms, kicker: `Day ${v.day}`, title: 'The village wakes untouched', sub: 'No one was taken in the night.' };
  const role = v.players.find((p) => p.id === taken)?.role;
  return {
    id: 'taken',
    ms,
    kicker: `Day ${v.day}`,
    title: `${nameOf(taken)} was taken in the night`,
    sub: role ? `They were the ${ROLE_INFO[role].name}.` : 'Their lantern has gone out.',
    who: taken,
  };
}

function verdictScene(v: NfView, nameOf: NameOf, ms: number): Scene {
  const vd = v.verdict;
  const banished = vd?.banished;
  if (banished) {
    const role = v.players.find((p) => p.id === banished)?.role;
    return {
      id: 'banished',
      ms,
      kicker: 'The village has spoken',
      title: `${nameOf(banished)} is banished`,
      badge: role ? `They were ${role === 'shade' ? 'a Shade' : `the ${ROLE_INFO[role].name}`}` : undefined,
      who: banished,
    };
  }
  const votes = Object.values(vd?.votes ?? {});
  const sub = !votes.length
    ? 'Nobody cast a vote.'
    : votes.filter((t) => t === NONE).length * 2 > votes.length
      ? 'The village chose mercy.'
      : 'The vote was tied.';
  return { id: 'spared', ms, kicker: 'The village has spoken', title: 'Nobody is banished', sub };
}

function endingScene(v: NfView): Scene | null {
  if (v.winner === 'village') return { id: 'village', ms: ENDING_MS, kicker: 'Game over', title: 'The village prevails', sub: 'The last Shade has been driven out.' };
  if (v.winner === 'shades') return { id: 'shades', ms: ENDING_MS, kicker: 'Game over', title: 'Hollowmere falls', sub: 'The Shades take the village.' };
  if (v.winner === 'trickster') return { id: 'trickster', ms: ENDING_MS, kicker: 'Game over', title: 'The Trickster wins', sub: 'Banished, exactly as planned.' };
  return null;
}

/** The cutscene that opens the view's current phase. */
export function openingScene(v: NfView, nameOf: NameOf): Scene | null {
  switch (v.phase) {
    case 'roles':
      return { id: 'intro', ms: SCENE_MS.roles, kicker: 'A game of Nightfall', title: 'Welcome to Hollowmere', sub: 'Somewhere among you, the Shades are waiting.' };
    case 'night':
      return { id: 'nightfall', ms: SCENE_MS.night, kicker: `Night ${v.day}`, title: 'Night falls on Hollowmere', sub: 'Shades, choose your prey.' };
    case 'day':
      return dawnScene(v, nameOf, SCENE_MS.day);
    case 'vote':
      return { id: 'gather', ms: SCENE_MS.vote, kicker: `Day ${v.day}`, title: 'The village gathers', sub: 'The vote begins.' };
    case 'verdict':
      return verdictScene(v, nameOf, SCENE_MS.verdict);
    default:
      return null;
  }
}

export interface PhaseKey {
  phase: NfView['phase'];
  day: number;
}

/**
 * Scenes to play when the view moves from `prev` to `v`. `prev` is null on mount (joining or reconnecting): then
 * only a phase that began less than LATE_JOIN_MS ago gets its scene, and a finished game gets none.
 */
export function scenesFor(prev: PhaseKey | null, v: NfView, nameOf: NameOf, now: number): Scene[] {
  if (prev && prev.phase === v.phase && prev.day === v.day) return [];
  if (!prev) {
    if (v.phase === 'over' || v.deadline == null) return [];
    const started = v.deadline - v.phaseMs - v.sceneMs;
    if (now - started > LATE_JOIN_MS) return [];
  }
  if (v.phase !== 'over') {
    const s = openingScene(v, nameOf);
    return s ? [s] : [];
  }
  // Game over: first the scene for what just happened (a death at night or a banishment), then the ending.
  const out: Scene[] = [];
  if (prev?.phase === 'night' && v.dawn?.night === v.day) out.push(dawnScene(v, nameOf, SCENE_MS.day));
  else if (prev?.phase === 'vote' && v.verdict?.day === v.day) out.push(verdictScene(v, nameOf, SCENE_MS.verdict));
  const end = endingScene(v);
  if (end) out.push(end);
  return out;
}
