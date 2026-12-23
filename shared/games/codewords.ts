import type { ActionContext, ActionReturn, GameModule, PlayerId } from './types.ts';
import { canManage } from '../roles.ts';
import { WORDS } from './codewords-words.ts';

/**
 * Codewords: a word-association game on a 5×5 grid of words.
 *
 * Teams mode (4+ players): two teams, Copper (0) and Teal (1), each with one clue-giver who sees the secret
 * key. The starting team has 9 agents, the other 8, plus 7 bystanders and 1 assassin. The clue-giver gives one
 * word and a number; their teammates guess up to number + 1 cards (0 = no limit), stopping at the first card
 * that isn't theirs. Find all your agents to win; touch the assassin and you lose.
 *
 * Co-op mode (2+ players): two sides, each with its own key (9 agents, 3 assassins; 15 agents in all, some
 * shared). The sides take turns: one side gives a clue from its key and the other side guesses, as long as
 * they keep hitting agents. Find all 15 within 9 clues; touch an assassin and everyone loses.
 *
 * Every game starts with a short team setup: players are spread over the teams at random and can switch
 * team or take the clue-giver role; the host starts the game.
 */

export const GRID = 25;
export const COOP_TURNS = 9;

export type Mode = 'teams' | 'coop';
/** Teams mode key: team 0 / team 1 agent, bystander, assassin. */
export type TeamCard = 0 | 1 | 'n' | 'x';
/** Co-op key (one per side): agent, bystander, assassin. */
export type CoopCard = 'a' | 'n' | 'x';

export interface Clue {
  word: string;
  /** 0 = no limit. */
  count: number;
  /** Team (teams mode) or the clue-giving side (co-op). */
  team: 0 | 1;
  by: PlayerId;
  /** Cards guessed on this clue, in order, with what they turned out to be for the guessers. */
  guesses: { cell: number; by: PlayerId; result: 'own' | 'other' | 'n' | 'x' }[];
  /** How the turn ended. */
  end?: 'pass' | 'miss' | 'limit' | 'over';
}

interface Base {
  mode: Mode;
  players: PlayerId[];
  /** Team / side per player. */
  team: Record<PlayerId, 0 | 1>;
  /** Clue-giver per team (teams mode). In co-op, the next clue-giver of each side. */
  givers: [PlayerId | null, PlayerId | null];
  phase: 'setup' | 'clue' | 'guess' | 'over';
  words: string[];
  /** Whose turn: the team giving and guessing (teams), or the side giving the clue (co-op). */
  turn: 0 | 1;
  clues: Clue[];
  /** Guessers' marks on cards they're thinking about. */
  marks: Record<PlayerId, number>;
  /** Bumps on every change the table should animate (reveals, clues, turn changes). */
  seq: number;
  over: boolean;
}

export interface TeamsState extends Base {
  mode: 'teams';
  key: TeamCard[];
  /** Who revealed each card (null = still hidden). */
  revealed: (PlayerId | null)[];
  /** The team with 9 agents, who went first. */
  first: 0 | 1;
  guessesLeft: number;
  winner: 0 | 1 | null;
  reason: 'agents' | 'assassin' | 'left' | null;
}

export interface CoopState extends Base {
  mode: 'coop';
  keys: [CoopCard[], CoopCard[]];
  /** Cards found as agents (by anyone). */
  found: boolean[];
  /** Cards shown to be a bystander for a side's key: they can't be guessed on that side's clues again. */
  bystander: [boolean[], boolean[]];
  turnsLeft: number;
  /** Did the co-op team win; null while playing. */
  won: boolean | null;
  reason: 'agents' | 'assassin' | 'turns' | 'left' | null;
}

export type CodewordsState = TeamsState | CoopState;

export type CodewordsAction =
  | { type: 'join'; team: 0 | 1 }
  | { type: 'giver' }
  | { type: 'start' }
  | { type: 'clue'; word: string; count: number }
  | { type: 'mark'; cell: number | null }
  | { type: 'guess'; cell: number }
  | { type: 'pass' };

/** What a card looks like to a viewer: its word plus whatever they may know about it. */
export interface CardView {
  word: string;
  /** Teams: what it was, once revealed. Co-op: 'a' once found. */
  shown: TeamCard | 'a' | null;
  /** Co-op: sides it was shown to be a bystander for. */
  bystander?: [boolean, boolean];
  /** The secret key for this viewer (clue-givers in teams mode, your own side in co-op; everyone at the end). */
  key?: TeamCard | CoopCard;
  /** Co-op, game over: the other side's key too. */
  key2?: CoopCard;
  revealedBy?: PlayerId | null;
}

export interface CodewordsView {
  mode: Mode;
  phase: CodewordsState['phase'];
  players: PlayerId[];
  team: Record<PlayerId, 0 | 1>;
  givers: [PlayerId | null, PlayerId | null];
  turn: 0 | 1;
  cards: CardView[];
  clues: Clue[];
  marks: Record<PlayerId, number>;
  seq: number;
  over: boolean;
  /** Agents still to find per team (teams); [left to find in all, 15] in co-op. */
  left: [number, number];
  /** Teams mode. */
  first?: 0 | 1;
  guessesLeft?: number;
  winner?: 0 | 1 | null;
  /** Co-op. */
  turnsLeft?: number;
  won?: boolean | null;
  reason: TeamsState['reason'] | CoopState['reason'];
  /** Why the host can't start yet (setup), or null. */
  notReady: string | null;
  /** Who the viewer is: a clue-giver this turn, a guesser this turn, or neither. */
  you: { team: 0 | 1 | null; giver: boolean; canClue: boolean; canGuess: boolean };
}

const shuffle = <T>(a: T[], random: () => number) => {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

const members = (s: Base, t: 0 | 1) => s.players.filter((p) => s.team[p] === t);

/** Why the game can't start yet, or null. */
export function notReady(s: CodewordsState): string | null {
  const a = members(s, 0).length;
  const b = members(s, 1).length;
  if (s.mode === 'teams') {
    if (a < 2 || b < 2) return 'Each team needs at least 2 players';
    if (!s.givers[0] || !s.givers[1]) return 'Each team needs a clue-giver';
    return null;
  }
  if (!a || !b) return 'Each side needs at least 1 player';
  return null;
}

/** Co-op key pairs: [side 0, side 1] for the 25 cards, in the classic two-sided spread. */
const COOP_SPREAD: [CoopCard, CoopCard, number][] = [
  ['a', 'a', 3],
  ['a', 'n', 5],
  ['n', 'a', 5],
  ['a', 'x', 1],
  ['x', 'a', 1],
  ['x', 'x', 1],
  ['x', 'n', 1],
  ['n', 'x', 1],
  ['n', 'n', 7],
];
export const COOP_AGENTS = 15;

function deal(s: CodewordsState, random: () => number) {
  s.words = shuffle([...WORDS], random).slice(0, GRID);
  s.clues = [];
  s.marks = {};
  if (s.mode === 'teams') {
    s.first = random() < 0.5 ? 0 : 1;
    const key: TeamCard[] = [...Array(9).fill(s.first), ...Array(8).fill(1 - s.first), ...Array(7).fill('n'), 'x'];
    s.key = shuffle(key, random);
    s.revealed = Array(GRID).fill(null);
    s.turn = s.first;
    s.guessesLeft = 0;
  } else {
    const pairs = shuffle(COOP_SPREAD.flatMap(([a, b, n]) => Array.from({ length: n }, () => [a, b] as const)), random);
    s.keys = [pairs.map((p) => p[0]), pairs.map((p) => p[1])];
    s.found = Array(GRID).fill(false);
    s.bystander = [Array(GRID).fill(false), Array(GRID).fill(false)];
    s.turnsLeft = COOP_TURNS;
    s.turn = random() < 0.5 ? 0 : 1;
    // Co-op givers: the first player of each side starts, then it rotates within the side.
    s.givers = [s.givers[0] ?? members(s, 0)[0] ?? null, s.givers[1] ?? members(s, 1)[0] ?? null];
  }
}

/** Balanced random teams; the first player of each team gives clues. */
function spread(players: PlayerId[], random: () => number) {
  const order = shuffle([...players], random);
  const team: Record<PlayerId, 0 | 1> = {};
  order.forEach((p, i) => (team[p] = (i % 2) as 0 | 1));
  const givers: [PlayerId | null, PlayerId | null] = [order[0] ?? null, order[1] ?? null];
  return { team, givers };
}

/** Agents still hidden: per team (teams), or [left in all, total] (co-op). */
export function agentsLeft(s: CodewordsState): [number, number] {
  if (s.mode === 'teams') {
    const n = (t: 0 | 1) => s.key.filter((k, i) => k === t && !s.revealed[i]).length;
    return [n(0), n(1)];
  }
  return [s.found.filter((f, i) => !f && (s.keys[0][i] === 'a' || s.keys[1][i] === 'a')).length, COOP_AGENTS];
}

/** Co-op: does `side` still have agents on its key for the others to find? */
const coopHasAgents = (s: CoopState, side: 0 | 1) => s.keys[side].some((k, i) => k === 'a' && !s.found[i]);

/** Who gives the clue this turn. */
export function giverNow(s: CodewordsState): PlayerId | null {
  return s.givers[s.turn];
}

/** Who may guess this turn: the giver's teammates (teams), or the other side (co-op). */
export function guessersNow(s: CodewordsState): PlayerId[] {
  if (s.mode === 'teams') return members(s, s.turn).filter((p) => p !== s.givers[s.turn]);
  return members(s, (1 - s.turn) as 0 | 1);
}

function endTurn(s: CodewordsState, end: Clue['end']) {
  const clue = s.clues[s.clues.length - 1];
  if (clue) clue.end = end;
  s.marks = {};
  s.seq++;
  if (s.mode === 'teams') {
    s.turn = (1 - s.turn) as 0 | 1;
    s.phase = 'clue';
    return;
  }
  s.turnsLeft--;
  // The giver of the side that just went rotates to their next teammate.
  const side = s.turn;
  const team = members(s, side);
  const at = team.indexOf(s.givers[side] ?? '');
  s.givers[side] = team[(at + 1) % team.length] ?? null;
  if (s.turnsLeft <= 0) return finish(s, false, 'turns');
  const other = (1 - side) as 0 | 1;
  // A side whose agents are all found has nothing to clue: the other side keeps giving.
  s.turn = coopHasAgents(s, other) ? other : side;
  s.phase = 'clue';
}

function finish(s: CodewordsState, win: boolean | 0 | 1 | null, reason: 'agents' | 'assassin' | 'turns' | 'left') {
  const clue = s.clues[s.clues.length - 1];
  if (clue && !clue.end) clue.end = 'over';
  s.phase = 'over';
  s.over = true;
  s.marks = {};
  s.seq++;
  if (s.mode === 'teams') {
    s.winner = win as 0 | 1 | null;
    s.reason = reason as TeamsState['reason'];
  } else {
    s.won = win as boolean;
    s.reason = reason;
  }
}

const WORD_RE = /^[\p{L}][\p{L}'’-]*$/u;

export const codewords: GameModule<CodewordsState, CodewordsAction, CodewordsView> = {
  meta: {
    id: 'codewords',
    name: 'Codewords',
    description: 'Give one-word clues so your team finds its agents on the grid — and never the assassin.',
    icon: '🕵️',
    minPlayers: 2,
    maxPlayers: 12,
    // Party game: people can join a team mid-game, and someone leaving doesn't stop it.
    joinMidGame: true,
    options: [
      {
        key: 'mode',
        label: 'Mode',
        type: 'select',
        choices: [
          { value: 'teams', label: 'Two teams (4+ players)' },
          { value: 'coop', label: 'Co-op (2+ players)' },
        ],
        default: 'teams',
      },
    ],
  },

  setup({ players, options, random, previous }) {
    const mode: Mode = options.mode === 'coop' ? 'coop' : 'teams';
    const prev = previous as CodewordsState | undefined;
    let { team, givers } = spread(players, random);
    // A rematch keeps the teams of everyone still here; the clue-giver role moves to the next teammate.
    if (prev && prev.mode === mode && players.every((p) => p in prev.team)) {
      team = { ...prev.team };
      givers = [0, 1].map((t) => {
        const m = players.filter((p) => team[p] === t);
        const at = m.indexOf(prev.givers[t] ?? '');
        return m.length ? m[(at + 1) % m.length] : null;
      }) as [PlayerId | null, PlayerId | null];
    }
    const base: Base = { mode, players: [...players], team, givers, phase: 'setup', words: [], turn: 0, clues: [], marks: {}, seq: 0, over: false };
    if (mode === 'teams') return { ...base, mode, key: [], revealed: [], first: 0, guessesLeft: 0, winner: null, reason: null };
    return { ...base, mode, keys: [[], []], found: [], bystander: [[], []], turnsLeft: COOP_TURNS, won: null, reason: null };
  },

  action(s, pid, a, random, ctx?: ActionContext): ActionReturn<CodewordsState> {
    if (!s.players.includes(pid)) return { error: 'You are not playing' };
    if (s.over) return { error: 'Game is over' };
    switch (a?.type) {
      case 'join': {
        if (s.phase !== 'setup') return { error: 'Teams are set for this game' };
        if (a.team !== 0 && a.team !== 1) return { error: 'Unknown team' };
        const was = s.team[pid];
        if (was === a.team) return { state: s };
        s.team[pid] = a.team;
        if (s.givers[was] === pid) s.givers[was] = members(s, was)[0] ?? null;
        if (!s.givers[a.team]) s.givers[a.team] = pid;
        s.seq++;
        return { state: s };
      }
      case 'giver': {
        if (s.phase !== 'setup') return { error: 'Roles are set for this game' };
        s.givers[s.team[pid]] = pid;
        s.seq++;
        return { state: s };
      }
      case 'start': {
        if (s.phase !== 'setup') return { error: 'Already started' };
        if (ctx && !canManage(ctx, pid)) return { error: 'Only the host can start' };
        const why = notReady(s);
        if (why) return { error: why };
        deal(s, random);
        s.phase = 'clue';
        s.seq++;
        return { state: s };
      }
      case 'clue': {
        if (s.phase !== 'clue') return { error: 'Not the time for a clue' };
        if (giverNow(s) !== pid) return { error: 'It’s not your turn to give a clue' };
        const word = typeof a.word === 'string' ? a.word.trim() : '';
        if (!word || word.length > 24 || !WORD_RE.test(word)) return { error: 'A clue is one word' };
        const lower = word.toLowerCase();
        const hidden = s.words.filter((_, i) => (s.mode === 'teams' ? !s.revealed[i] : !s.found[i]));
        if (hidden.some((w) => w.toLowerCase() === lower)) return { error: 'You can’t use a word on the board' };
        const count = a.count;
        if (!Number.isInteger(count) || count < 0 || count > 9) return { error: 'Pick a number from 0 to 9' };
        s.clues.push({ word, count, team: s.turn, by: pid, guesses: [] });
        if (s.mode === 'teams') s.guessesLeft = count === 0 ? GRID : count + 1;
        s.phase = 'guess';
        s.seq++;
        return { state: s };
      }
      case 'mark': {
        if (s.phase !== 'guess') return { error: 'Not the time to guess' };
        if (!guessersNow(s).includes(pid)) return { error: 'You’re not guessing this turn' };
        if (a.cell === null) delete s.marks[pid];
        else if (Number.isInteger(a.cell) && a.cell >= 0 && a.cell < GRID) s.marks[pid] = a.cell;
        else return { error: 'Unknown card' };
        return { state: s };
      }
      case 'guess': {
        if (s.phase !== 'guess') return { error: 'Not the time to guess' };
        if (!guessersNow(s).includes(pid)) return { error: 'You’re not guessing this turn' };
        const cell = a.cell;
        if (!Number.isInteger(cell) || cell < 0 || cell >= GRID) return { error: 'Unknown card' };
        const clue = s.clues[s.clues.length - 1];
        delete s.marks[pid];
        for (const [p, c] of Object.entries(s.marks)) if (c === cell) delete s.marks[p];
        s.seq++;
        if (s.mode === 'teams') {
          if (s.revealed[cell]) return { error: 'That card is already turned' };
          s.revealed[cell] = pid;
          const k = s.key[cell];
          const result = k === s.turn ? 'own' : k === 'n' || k === 'x' ? k : 'other';
          clue.guesses.push({ cell, by: pid, result });
          const [l0, l1] = agentsLeft(s);
          if (k === 'x') finish(s, (1 - s.turn) as 0 | 1, 'assassin');
          else if (l0 === 0) finish(s, 0, 'agents');
          else if (l1 === 0) finish(s, 1, 'agents');
          else if (result !== 'own') endTurn(s, 'miss');
          else if (--s.guessesLeft <= 0) endTurn(s, 'limit');
          return { state: s };
        }
        const side = s.turn;
        if (s.found[cell]) return { error: 'That card is already found' };
        if (s.bystander[side][cell]) return { error: 'That’s a bystander for this clue’s key' };
        const k = s.keys[side][cell];
        clue.guesses.push({ cell, by: pid, result: k === 'a' ? 'own' : k });
        if (k === 'x') finish(s, false, 'assassin');
        else if (k === 'n') {
          s.bystander[side][cell] = true;
          endTurn(s, 'miss');
        } else {
          s.found[cell] = true;
          if (agentsLeft(s)[0] === 0) finish(s, true, 'agents');
          else if (!coopHasAgents(s, side)) endTurn(s, 'limit');
        }
        return { state: s };
      }
      case 'pass': {
        if (s.phase !== 'guess') return { error: 'Not the time to guess' };
        if (!guessersNow(s).includes(pid)) return { error: 'You’re not guessing this turn' };
        if (!s.clues[s.clues.length - 1].guesses.length) return { error: 'Make at least one guess first' };
        endTurn(s, 'pass');
        return { state: s };
      }
      default:
        return { error: 'Unknown action' };
    }
  },

  view(s, pid) {
    const myTeam = pid && pid in s.team ? s.team[pid] : null;
    const giver = !!pid && s.givers.includes(pid) && s.mode === 'teams';
    const cards: CardView[] = s.words.map((word, i) => {
      if (s.mode === 'teams') {
        const c: CardView = { word, shown: s.revealed[i] !== null ? s.key[i] : null, revealedBy: s.revealed[i] };
        if (giver || s.over) c.key = s.key[i];
        return c;
      }
      const c: CardView = { word, shown: s.found[i] ? 'a' : null, bystander: [s.bystander[0][i], s.bystander[1][i]] };
      if (myTeam !== null) c.key = s.keys[myTeam][i];
      if (s.over) {
        c.key = s.keys[myTeam ?? 0][i];
        c.key2 = s.keys[myTeam === null ? 1 : 1 - myTeam][i];
      }
      return c;
    });
    const playing = !s.over && s.phase !== 'setup';
    const v: CodewordsView = {
      mode: s.mode,
      phase: s.phase,
      players: s.players,
      team: s.team,
      givers: s.givers,
      turn: s.turn,
      cards,
      clues: s.clues,
      marks: s.marks,
      seq: s.seq,
      over: s.over,
      left: s.phase === 'setup' ? [0, 0] : agentsLeft(s),
      reason: s.reason,
      notReady: s.phase === 'setup' ? notReady(s) : null,
      you: {
        team: myTeam,
        giver: s.mode === 'teams' ? giver : !!pid && giverNow(s) === pid,
        canClue: playing && s.phase === 'clue' && giverNow(s) === pid,
        canGuess: playing && s.phase === 'guess' && !!pid && guessersNow(s).includes(pid),
      },
    };
    if (s.mode === 'teams') Object.assign(v, { first: s.first, guessesLeft: s.guessesLeft, winner: s.winner });
    else Object.assign(v, { turnsLeft: s.turnsLeft, won: s.won });
    return v;
  },

  result(s) {
    if (!s.over) return null;
    if (s.reason === 'left') return { winners: [], summary: 'Not enough players left to go on' };
    if (s.mode === 'teams') {
      const winners = members(s, s.winner!);
      const name = s.winner === 0 ? 'Copper' : 'Teal';
      return { winners, summary: s.reason === 'assassin' ? `The other team found the assassin — ${name} wins` : `${name} found all their agents` };
    }
    if (s.won) return { winners: [...s.players], summary: `All ${COOP_AGENTS} agents found with ${s.turnsLeft} clue${s.turnsLeft === 1 ? '' : 's'} to spare` };
    return { winners: [], summary: s.reason === 'assassin' ? 'You found an assassin' : `Out of clues with ${agentsLeft(s)[0]} agents left` };
  },

  playerLeft(s, pid) {
    if (!s.players.includes(pid)) return { state: s };
    const t = s.team[pid];
    s.players = s.players.filter((p) => p !== pid);
    delete s.team[pid];
    delete s.marks[pid];
    if (s.givers[t] === pid) s.givers[t] = members(s, t)[0] ?? null;
    s.seq++;
    if (s.phase === 'setup' || s.over) return { state: s };
    // A team without a clue-giver or without anyone left to guess can't go on.
    const empty = s.mode === 'teams' ? members(s, t).length < 2 : members(s, t).length < 1;
    if (empty) finish(s, s.mode === 'teams' ? null : false, 'left');
    else if (s.mode === 'coop' && s.turn === t && !s.givers[t]) s.givers[t] = members(s, t)[0];
    return { state: s };
  },

  playerJoined(s, pid) {
    if (s.players.includes(pid)) return { state: s };
    // Late arrivals join the smaller team as a guesser (or its clue-giver if it has none yet).
    const t: 0 | 1 = members(s, 0).length <= members(s, 1).length ? 0 : 1;
    s.players.push(pid);
    s.team[pid] = t;
    if (!s.givers[t]) s.givers[t] = pid;
    s.seq++;
    return { state: s };
  },
};
