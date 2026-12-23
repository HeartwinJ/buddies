import type { ActionContext, ActionReturn, GameModule, GameResult, PlayerId } from './types.ts';
import { canManage } from '../roles.ts';

/**
 * Nightfall: a hidden-role village game (the traditional "mafia" genre) for 5–12 players.
 * A few Shades hunt the village of Hollowmere by night; everyone else tries to find and banish them by day.
 * Optional specials: the Stargazer (reads one player's nature each night), the Warden (shields one player
 * per night, never the same one twice running) and the Trickster (wins alone if the village banishes them).
 *
 * Hidden information: view() only reveals a player's role to themself, Shades to each other, the fallen
 * (when the "reveal roles" option is on) and everyone once the game is over. Night choices, the Shades'
 * whispers and the Stargazer's visions are only sent to the player(s) entitled to them, and only while
 * they are alive (the dead see nothing they didn't already know).
 */

export const ROLES_MS = 20_000;
export const VERDICT_MS = 8_000;
export const WHISPER_MAX = 140;

/**
 * Every phase opens with a short cutscene on the clients (it bridges the phases, however the last one ended).
 * Its length is added to the phase's deadline so nobody loses time to it.
 */
export const SCENE_MS: Record<Exclude<Phase, 'over'>, number> = {
  roles: 5_000, // "Welcome to Hollowmere"
  night: 4_500, // "Night falls"
  day: 5_000, // dawn: someone taken / nobody taken
  vote: 4_000, // "The village gathers"
  verdict: 5_000, // banishment / nobody banished
};
export const WHISPER_KEEP = 60;

/** Deadlines need wall-clock time in setup/action/leave hooks; tests may replace `clock.now`. */
export const clock = { now: () => Date.now() };

export type Role = 'shade' | 'villager' | 'stargazer' | 'warden' | 'trickster';
export type Team = 'shades' | 'village' | 'trickster';
export type Phase = 'roles' | 'night' | 'day' | 'vote' | 'verdict' | 'over';
export type Cause = 'night' | 'banished' | 'left';
/** A day vote: a player id, or NONE to spare everyone. */
export const NONE = '__none__';

export const ROLE_INFO: Record<Role, { name: string; team: Team; icon: string; blurb: string }> = {
  shade: {
    name: 'Shade',
    team: 'shades',
    icon: '🌑',
    blurb: 'You hunt by night. Agree with your fellow Shades on one villager to take each night, and keep your nature hidden by day.',
  },
  villager: {
    name: 'Villager',
    team: 'village',
    icon: '🏮',
    blurb: 'You have no powers, only your wits. Listen closely by day and banish the Shades before they take the village.',
  },
  stargazer: {
    name: 'Stargazer',
    team: 'village',
    icon: '🔭',
    blurb: 'Each night, read the stars over one player to learn whether they are a Shade. Share what you learn carefully.',
  },
  warden: {
    name: 'Warden',
    team: 'village',
    icon: '🛡️',
    blurb: 'Each night, shield one player (yourself included) from the Shades. You can’t shield the same player two nights running.',
  },
  trickster: {
    name: 'Trickster',
    team: 'trickster',
    icon: '🃏',
    blurb: 'You win alone if the village banishes you by vote. Act just suspicious enough. The Stargazer sees you as harmless.',
  },
};

export interface Composition {
  shade: number;
  villager: number;
  stargazer: number;
  warden: number;
  trickster: number;
}

/** Role counts for `n` players (auto-scaling Shades; the Trickster needs 6+ players). */
export function composition(n: number, specials: { stargazer: boolean; warden: boolean; trickster: boolean }): Composition {
  const shade = n >= 10 ? 3 : n >= 7 ? 2 : 1;
  const stargazer = specials.stargazer ? 1 : 0;
  const warden = specials.warden ? 1 : 0;
  const trickster = specials.trickster && n >= 6 ? 1 : 0;
  return { shade, stargazer, warden, trickster, villager: Math.max(0, n - shade - stargazer - warden - trickster) };
}

export function specialsFrom(options: Record<string, string | number>) {
  return { stargazer: options.stargazer !== 'off', warden: options.warden !== 'off', trickster: options.trickster === 'on' };
}

export interface Vision {
  night: number;
  target: PlayerId;
  shade: boolean;
}

export interface Whisper {
  from: PlayerId;
  text: string;
  night: number;
}

export interface LogEntry {
  day: number;
  kind: 'taken' | 'quiet' | 'banished' | 'spared' | 'left';
  who: PlayerId | null;
}

export interface Verdict {
  day: number;
  banished: PlayerId | null;
  /** voter → target (or NONE). Public once resolved. */
  votes: Record<PlayerId, string>;
}

export interface NfState {
  players: PlayerId[];
  roles: Record<PlayerId, Role>;
  alive: PlayerId[];
  deaths: Record<PlayerId, { day: number; cause: Cause }>;
  comp: Composition;
  nightMs: number;
  discussMs: number;
  voteMs: number;
  revealRoles: boolean;
  phase: Phase;
  /** Night n is followed by day n. 0 during the role reveal. */
  day: number;
  deadline: number | null;
  /** Length of the cutscene that opened this phase (included in `deadline`). */
  sceneMs: number;
  ready: PlayerId[];
  shadeVotes: Record<PlayerId, PlayerId>;
  whispers: Whisper[];
  starPick: PlayerId | null;
  visions: Vision[];
  wardPick: PlayerId | null;
  wardLast: PlayerId | null;
  votes: Record<PlayerId, string>;
  dawn: { night: number; taken: PlayerId | null } | null;
  verdict: Verdict | null;
  log: LogEntry[];
  winner: Team | null;
  /** Set when the game ends because of leavers rather than play. */
  winNote: string | null;
}

export type NfAction =
  | { type: 'ready'; ready?: boolean }
  | { type: 'skip' }
  | { type: 'target'; target: PlayerId }
  | { type: 'whisper'; text: string }
  | { type: 'peek'; target: PlayerId }
  | { type: 'shield'; target: PlayerId }
  | { type: 'vote'; target: string };

export interface NfPlayerView {
  id: PlayerId;
  alive: boolean;
  /** Only when you're entitled to know it. */
  role: Role | null;
  cause: Cause | null;
  /** Day (or night) on which they fell. */
  fellOn: number | null;
}

export interface NfView {
  phase: Phase;
  day: number;
  deadline: number | null;
  /** Playable length of the phase (the timer), not counting its opening cutscene. */
  phaseMs: number;
  /** Length of the phase's opening cutscene; the phase started at deadline - phaseMs - sceneMs. */
  sceneMs: number;
  revealRoles: boolean;
  comp: Composition;
  /** Your own role (null for spectators). */
  myRole: Role | null;
  alive: boolean;
  seated: boolean;
  players: NfPlayerView[];
  ready: PlayerId[];
  /** Your fellow Shades (Shades only). */
  mates: PlayerId[];
  /** Living Shades during the night: who each Shade wants to take. */
  shadeVotes: Record<PlayerId, PlayerId> | null;
  whispers: Whisper[] | null;
  /** Your choice tonight (Shade target, Stargazer reading or Warden shield). */
  myPick: PlayerId | null;
  /** Stargazer only. */
  visions: Vision[] | null;
  /** Warden only: who you shielded last night (can't repeat). */
  wardLast: PlayerId | null;
  dawn: { night: number; taken: PlayerId | null } | null;
  /** Vote phase: who has voted (not for whom). */
  voted: PlayerId[];
  myVote: string | null;
  verdict: Verdict | null;
  log: LogEntry[];
  winner: Team | null;
  winNote: string | null;
}

// ---------- helpers ----------

const num = (v: unknown, choices: number[], d: number) => (choices.includes(Number(v)) ? Number(v) : d);
const isShade = (s: NfState, p: PlayerId) => s.roles[p] === 'shade';
const living = (s: NfState, role: Role) => s.alive.filter((p) => s.roles[p] === role);
const allIn = (list: PlayerId[], everyone: PlayerId[]) => everyone.length > 0 && everyone.every((p) => list.includes(p));

export function shuffle<T>(arr: T[], random: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(random() * (i + 1)));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** The Shades' target: the player picked by a strict majority of the living Shades, or null. */
export function shadeTarget(s: NfState): PlayerId | null {
  const shades = living(s, 'shade');
  const tally: Record<PlayerId, number> = {};
  for (const sh of shades) {
    const t = s.shadeVotes[sh];
    if (t && s.alive.includes(t) && !isShade(s, t)) tally[t] = (tally[t] ?? 0) + 1;
  }
  return Object.keys(tally).find((t) => tally[t] * 2 > shades.length) ?? null;
}

function phaseLength(s: NfState): number {
  const lengths: Record<Phase, number> = { roles: ROLES_MS, night: s.nightMs, day: s.discussMs, vote: s.voteMs, verdict: VERDICT_MS, over: 0 };
  return lengths[s.phase];
}

function checkWin(s: NfState): boolean {
  if (s.winner) return true;
  const shades = living(s, 'shade').length;
  const others = s.alive.length - shades;
  if (shades === 0) s.winner = 'village';
  else if (shades >= others) s.winner = 'shades';
  if (!s.winner) return false;
  end(s);
  return true;
}

/** Enter a timed phase: its timer starts once the opening cutscene is over. */
function enter(s: NfState, phase: Exclude<Phase, 'over'>, now: number) {
  s.phase = phase;
  s.sceneMs = SCENE_MS[phase];
  s.deadline = now + s.sceneMs + phaseLength(s);
}

function end(s: NfState) {
  s.phase = 'over';
  s.sceneMs = 0;
  s.deadline = null;
  s.ready = [];
}

function kill(s: NfState, p: PlayerId, cause: Cause) {
  s.alive = s.alive.filter((x) => x !== p);
  s.deaths[p] = { day: s.day, cause };
}

function startNight(s: NfState, now: number) {
  s.day++;
  s.ready = [];
  s.shadeVotes = {};
  s.starPick = null;
  s.wardPick = null;
  s.votes = {};
  enter(s, 'night', now);
}

function nightDone(s: NfState): boolean {
  const shades = living(s, 'shade');
  if (!shades.every((p) => s.shadeVotes[p]) || !shadeTarget(s)) return false;
  if (living(s, 'stargazer').length && !s.starPick) return false;
  if (living(s, 'warden').length && !s.wardPick) return false;
  return true;
}

function resolveNight(s: NfState, now: number) {
  const target = shadeTarget(s);
  const shielded = living(s, 'warden').length ? s.wardPick : null;
  const taken = target && target !== shielded ? target : null;
  s.wardLast = shielded;
  s.dawn = { night: s.day, taken };
  if (taken) kill(s, taken, 'night');
  s.log.push({ day: s.day, kind: taken ? 'taken' : 'quiet', who: taken });
  s.shadeVotes = {};
  s.starPick = null;
  s.wardPick = null;
  s.verdict = null;
  if (checkWin(s)) return;
  s.ready = [];
  enter(s, 'day', now);
}

function startVote(s: NfState, now: number) {
  s.ready = [];
  s.votes = {};
  enter(s, 'vote', now);
}

/** Tally the day vote: the unique top choice is banished, unless it's "spare everyone" or a tie. */
export function tallyVotes(votes: Record<PlayerId, string>, voters: PlayerId[]): PlayerId | null {
  const tally: Record<string, number> = {};
  for (const v of voters) if (votes[v]) tally[votes[v]] = (tally[votes[v]] ?? 0) + 1;
  const max = Math.max(0, ...Object.values(tally));
  const top = Object.keys(tally).filter((k) => tally[k] === max);
  if (max === 0 || top.length !== 1 || top[0] === NONE) return null;
  return top[0];
}

function resolveVote(s: NfState, now: number) {
  const votes: Record<PlayerId, string> = {};
  for (const v of s.alive) if (s.votes[v]) votes[v] = s.votes[v];
  const banished = tallyVotes(votes, s.alive);
  s.verdict = { day: s.day, banished, votes };
  s.log.push({ day: s.day, kind: banished ? 'banished' : 'spared', who: banished });
  s.votes = {};
  if (banished) {
    kill(s, banished, 'banished');
    if (s.roles[banished] === 'trickster') {
      s.winner = 'trickster';
      end(s);
      return;
    }
  }
  if (checkWin(s)) return;
  enter(s, 'verdict', now);
}

function advanceEarly(s: NfState, now: number) {
  if (s.phase === 'roles' || s.phase === 'verdict') startNight(s, now);
  else if (s.phase === 'day') startVote(s, now);
}

/** After someone's choice changed (or someone left): move on if everyone needed is done. */
function settle(s: NfState, now: number) {
  if (s.phase === 'roles' && allIn(s.ready, s.players.filter((p) => !s.deaths[p]))) startNight(s, now);
  else if (s.phase === 'night' && nightDone(s)) resolveNight(s, now);
  else if (s.phase === 'day' && allIn(s.ready, s.alive)) startVote(s, now);
  else if (s.phase === 'vote' && allIn(Object.keys(s.votes), s.alive)) resolveVote(s, now);
}

// ---------- module ----------

const onOff = (key: string, label: string, def: 'on' | 'off') => ({
  key,
  label,
  type: 'select' as const,
  choices: [
    { value: 'on', label: 'On' },
    { value: 'off', label: 'Off' },
  ],
  default: def,
});

export const nightfall: GameModule<NfState, NfAction, NfView> = {
  meta: {
    id: 'nightfall',
    name: 'Nightfall',
    description: 'Shades hunt the village by night. By day, talk it out and banish who you suspect.',
    icon: '🌘',
    minPlayers: 5,
    maxPlayers: 12,
    joinMidGame: true,
    lateJoiners: 'watch',
    options: [
      onOff('stargazer', 'Stargazer (reads a player each night)', 'on'),
      onOff('warden', 'Warden (shields a player each night)', 'on'),
      onOff('trickster', 'Trickster (wins if banished, 6+ players)', 'off'),
      onOff('reveal', 'Reveal roles of the fallen', 'on'),
      {
        key: 'nightSecs',
        label: 'Night timer',
        type: 'select',
        choices: [
          { value: 30, label: '30s' },
          { value: 45, label: '45s' },
          { value: 60, label: '60s' },
          { value: 90, label: '90s' },
        ],
        default: 45,
      },
      {
        key: 'discussSecs',
        label: 'Discussion',
        type: 'select',
        choices: [
          { value: 60, label: '1 min' },
          { value: 120, label: '2 min' },
          { value: 180, label: '3 min' },
          { value: 300, label: '5 min' },
        ],
        default: 120,
      },
      {
        key: 'voteSecs',
        label: 'Vote timer',
        type: 'select',
        choices: [
          { value: 30, label: '30s' },
          { value: 45, label: '45s' },
          { value: 60, label: '60s' },
        ],
        default: 45,
      },
    ],
  },

  setup({ players, options, random }) {
    const comp = composition(players.length, specialsFrom(options));
    const deck: Role[] = [];
    (Object.keys(comp) as Role[]).forEach((r) => {
      for (let i = 0; i < comp[r]; i++) deck.push(r);
    });
    const dealt = shuffle(deck, random);
    const s: NfState = {
      players: [...players],
      roles: Object.fromEntries(players.map((p, i) => [p, dealt[i]])),
      alive: [...players],
      deaths: {},
      comp,
      nightMs: num(options.nightSecs, [30, 45, 60, 90], 45) * 1000,
      discussMs: num(options.discussSecs, [60, 120, 180, 300], 120) * 1000,
      voteMs: num(options.voteSecs, [30, 45, 60], 45) * 1000,
      revealRoles: options.reveal !== 'off',
      phase: 'roles',
      day: 0,
      deadline: clock.now() + SCENE_MS.roles + ROLES_MS,
      sceneMs: SCENE_MS.roles,
      ready: [],
      shadeVotes: {},
      whispers: [],
      starPick: null,
      visions: [],
      wardPick: null,
      wardLast: null,
      votes: {},
      dawn: null,
      verdict: null,
      log: [],
      winner: null,
      winNote: null,
    };
    return s;
  },

  action(s, pid, a, _random, ctx?: ActionContext): ActionReturn<NfState> {
    if (s.phase === 'over') return { error: 'The game is over' };
    const now = clock.now();
    const seated = s.players.includes(pid) && s.deaths[pid]?.cause !== 'left';
    const alive = s.alive.includes(pid);
    const role = s.roles[pid];
    const target = String((a as { target?: unknown })?.target ?? '');
    switch (a?.type) {
      case 'ready': {
        if (s.phase !== 'roles' && s.phase !== 'day') return { error: 'Nothing to get ready for' };
        if (!seated || (s.phase === 'day' && !alive)) return { error: 'Only living players can do that' };
        const want = a.ready ?? !s.ready.includes(pid);
        s.ready = s.ready.filter((p) => p !== pid);
        if (want) s.ready.push(pid);
        settle(s, now);
        return { state: s };
      }
      case 'skip': {
        if (!canManage(ctx, pid)) return { error: 'Only the host can skip' };
        if (s.phase !== 'roles' && s.phase !== 'day' && s.phase !== 'verdict') return { error: 'Can’t skip now' };
        advanceEarly(s, now);
        return { state: s };
      }
      case 'target': {
        if (s.phase !== 'night') return { error: 'Shades only hunt at night' };
        if (!alive || role !== 'shade') return { error: 'Only living Shades choose a target' };
        if (!s.alive.includes(target)) return { error: 'Pick a living player' };
        if (isShade(s, target)) return { error: 'You can’t take a fellow Shade' };
        s.shadeVotes[pid] = target;
        settle(s, now);
        return { state: s };
      }
      case 'whisper': {
        if (s.phase !== 'night' && s.phase !== 'roles') return { error: 'Shades can only whisper at night' };
        if (!alive || role !== 'shade') return { error: 'Only living Shades can whisper' };
        const text = String(a.text ?? '').replace(/\s+/g, ' ').trim();
        if (!text) return { error: 'Type something' };
        if (text.length > WHISPER_MAX) return { error: `Keep it short (${WHISPER_MAX} characters max)` };
        s.whispers.push({ from: pid, text, night: s.day });
        if (s.whispers.length > WHISPER_KEEP) s.whispers = s.whispers.slice(-WHISPER_KEEP);
        return { state: s };
      }
      case 'peek': {
        if (s.phase !== 'night') return { error: 'The stars only show at night' };
        if (!alive || role !== 'stargazer') return { error: 'Only the living Stargazer can do that' };
        if (s.starPick) return { error: 'You’ve already read the stars tonight' };
        if (target === pid) return { error: 'You already know yourself' };
        if (!s.alive.includes(target)) return { error: 'Pick a living player' };
        s.starPick = target;
        s.visions.push({ night: s.day, target, shade: isShade(s, target) });
        settle(s, now);
        return { state: s };
      }
      case 'shield': {
        if (s.phase !== 'night') return { error: 'You can only shield at night' };
        if (!alive || role !== 'warden') return { error: 'Only the living Warden can do that' };
        if (!s.alive.includes(target)) return { error: 'Pick a living player' };
        if (target === s.wardLast) return { error: 'You shielded them last night' };
        s.wardPick = target;
        settle(s, now);
        return { state: s };
      }
      case 'vote': {
        if (s.phase !== 'vote') return { error: 'Not voting yet' };
        if (!alive) return { error: 'Only living players vote' };
        if (target === pid) return { error: 'You can’t vote for yourself' };
        if (target !== NONE && !s.alive.includes(target)) return { error: 'Pick a living player' };
        s.votes[pid] = target;
        settle(s, now);
        return { state: s };
      }
      default:
        return { error: 'Unknown action' };
    }
  },

  view(s, pid): NfView {
    const seated = !!pid && s.players.includes(pid);
    const myRole = seated ? s.roles[pid!] : null;
    const alive = seated && s.alive.includes(pid!);
    const over = s.phase === 'over';
    const shadeMe = myRole === 'shade';
    const livingShadeMe = shadeMe && alive;
    const night = s.phase === 'night';
    const roleFor = (p: PlayerId): Role | null => {
      if (over || p === pid) return s.roles[p];
      if (shadeMe && isShade(s, p)) return s.roles[p];
      if (s.deaths[p] && s.revealRoles) return s.roles[p];
      return null;
    };
    let myPick: PlayerId | null = null;
    if (night && alive) {
      if (myRole === 'shade') myPick = s.shadeVotes[pid!] ?? null;
      else if (myRole === 'stargazer') myPick = s.starPick;
      else if (myRole === 'warden') myPick = s.wardPick;
    }
    return {
      phase: s.phase,
      day: s.day,
      deadline: s.deadline,
      phaseMs: phaseLength(s),
      sceneMs: s.sceneMs ?? 0,
      revealRoles: s.revealRoles,
      comp: { ...s.comp },
      myRole,
      alive,
      seated,
      players: s.players.map((p) => ({
        id: p,
        alive: s.alive.includes(p),
        role: roleFor(p),
        cause: s.deaths[p]?.cause ?? null,
        fellOn: s.deaths[p]?.day ?? null,
      })),
      ready: [...s.ready],
      mates: shadeMe ? s.players.filter((p) => p !== pid && isShade(s, p)) : [],
      shadeVotes: livingShadeMe && night ? { ...s.shadeVotes } : null,
      whispers: livingShadeMe ? s.whispers.map((w) => ({ ...w })) : null,
      myPick,
      visions: myRole === 'stargazer' ? s.visions.map((v) => ({ ...v })) : null,
      wardLast: myRole === 'warden' ? s.wardLast : null,
      dawn: s.dawn ? { ...s.dawn } : null,
      voted: s.phase === 'vote' ? Object.keys(s.votes) : [],
      myVote: s.phase === 'vote' && pid ? (s.votes[pid] ?? null) : null,
      verdict: s.verdict ? { ...s.verdict, votes: { ...s.verdict.votes } } : null,
      log: s.log.map((l) => ({ ...l })),
      winner: s.winner,
      winNote: s.winNote,
    };
  },

  result(s): GameResult | null {
    if (s.phase !== 'over') return null;
    const present = s.players.filter((p) => s.deaths[p]?.cause !== 'left');
    const note = s.winNote ? ` (${s.winNote})` : '';
    if (s.winner === 'trickster') {
      return { winners: present.filter((p) => s.roles[p] === 'trickster'), summary: 'The Trickster fooled the village into banishing them!' };
    }
    if (s.winner === 'shades') {
      return { winners: present.filter((p) => s.roles[p] === 'shade'), summary: `The Shades have overrun Hollowmere${note}` };
    }
    if (s.winner === 'village') {
      return {
        winners: present.filter((p) => ROLE_INFO[s.roles[p]].team === 'village'),
        summary: `Dawn breaks: every Shade is gone${note}`,
      };
    }
    return { winners: [], draw: true, summary: 'The game ended early' };
  },

  playerLeft(s, pid) {
    if (s.phase === 'over' || !s.players.includes(pid) || s.deaths[pid]?.cause === 'left') return { state: s };
    const now = clock.now();
    const wasAlive = s.alive.includes(pid);
    s.alive = s.alive.filter((p) => p !== pid);
    s.deaths[pid] = { day: s.day, cause: 'left' };
    if (wasAlive) s.log.push({ day: s.day, kind: 'left', who: pid });
    s.ready = s.ready.filter((p) => p !== pid);
    delete s.shadeVotes[pid];
    for (const [k, t] of Object.entries(s.shadeVotes)) if (t === pid) delete s.shadeVotes[k];
    delete s.votes[pid];
    for (const [k, t] of Object.entries(s.votes)) if (t === pid) delete s.votes[k];
    if (s.wardPick === pid) s.wardPick = null;
    if (!wasAlive) return { state: s };
    if (checkWin(s)) {
      s.winNote = 'after players left';
      return { state: s };
    }
    settle(s, now);
    return { state: s };
  },

  nextTick(s) {
    return s.phase === 'over' ? null : s.deadline;
  },

  tick(s, now) {
    if (s.phase === 'over' || s.deadline == null) return { error: 'No timer' };
    if (now < s.deadline) return { error: 'Not yet' };
    switch (s.phase) {
      case 'roles':
      case 'verdict':
        startNight(s, now);
        break;
      case 'night':
        resolveNight(s, now);
        break;
      case 'day':
        startVote(s, now);
        break;
      case 'vote':
        resolveVote(s, now);
        break;
    }
    return { state: s };
  },
};
