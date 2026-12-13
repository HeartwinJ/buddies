import { describe, it, expect } from 'vitest';
import {
  codewords as C,
  COOP_AGENTS,
  COOP_TURNS,
  GRID,
  agentsLeft,
  guessersNow,
  giverNow,
  notReady,
  type CodewordsAction,
  type CodewordsState,
  type CoopState,
  type TeamsState,
} from './codewords.ts';
import { WORDS } from './codewords-words.ts';
import { isError } from './types.ts';

function lcg(seed: number) {
  let x = seed >>> 0;
  return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
const P4 = ['a', 'b', 'c', 'd'];
const HOST = { hostId: 'a' };
const setup = (players = P4, mode = 'teams', previous?: unknown) => C.setup({ players, options: { mode }, random: lcg(1), previous });
function act(s: CodewordsState, who: string, a: CodewordsAction, ctx = HOST) {
  const r = C.action(s, who, a, lcg(2), ctx);
  if (isError(r)) throw new Error(r.error);
  return r.state;
}
const err = (s: CodewordsState, who: string, a: CodewordsAction, ctx = HOST) => {
  const r = C.action(s, who, a, lcg(2), ctx);
  return isError(r) ? r.error : null;
};

/** Teams game with fixed teams: a (giver) + b on Copper, c (giver) + d on Teal; started. */
function teamsGame(): TeamsState {
  const s = setup() as TeamsState;
  s.team = { a: 0, b: 0, c: 1, d: 1 };
  s.givers = ['a', 'c'];
  act(s, 'a', { type: 'start' });
  return s;
}
const cellsOf = (s: TeamsState, k: TeamsState['key'][number]) => s.key.flatMap((x, i) => (x === k && !s.revealed[i] ? [i] : []));

describe('word bank', () => {
  it('has plenty of distinct single words', () => {
    expect(WORDS.length).toBeGreaterThan(400);
    expect(new Set(WORDS.map((w) => w.toLowerCase())).size).toBe(WORDS.length);
    for (const w of WORDS) expect(w).toMatch(/^[A-Z][a-z]+$/);
  });
});

describe('setup', () => {
  it('spreads players evenly at random, with a clue-giver on each team', () => {
    const s = setup(['a', 'b', 'c', 'd', 'e']);
    const sizes = [0, 1].map((t) => Object.values(s.team).filter((x) => x === t).length);
    expect(sizes.sort()).toEqual([2, 3]);
    expect(s.team[s.givers[0]!]).toBe(0);
    expect(s.team[s.givers[1]!]).toBe(1);
    expect(s.phase).toBe('setup');
    expect(s.words).toEqual([]);
  });

  it('players switch team and take the clue-giver role', () => {
    const s = setup(['a', 'b', 'c', 'd', 'e']);
    const p = s.players.find((x) => s.givers.includes(x))!;
    const from = s.team[p];
    act(s, p, { type: 'join', team: (1 - from) as 0 | 1 });
    expect(s.team[p]).toBe(1 - from);
    expect(s.givers[from]).not.toBe(p);
    expect(s.givers[from] === null || s.team[s.givers[from]!] === from).toBe(true);
    act(s, p, { type: 'giver' });
    expect(s.givers[1 - from]).toBe(p);
    expect(err(s, p, { type: 'join', team: 2 as never })).toBe('Unknown team');
    expect(act(s, p, { type: 'join', team: s.team[p] })).toBe(s);
  });

  it('only the host starts, and only when teams are ready', () => {
    const s = setup(['a', 'b', 'c']);
    expect(notReady(s)).toBe('Each team needs at least 2 players');
    expect(err(s, 'a', { type: 'start' })).toBe('Each team needs at least 2 players');
    const t = setup();
    expect(err(t, 'b', { type: 'start' })).toBe('Only the host can start');
    t.givers[1] = null;
    expect(err(t, 'a', { type: 'start' })).toBe('Each team needs a clue-giver');
    expect(notReady(setup(['a', 'b'], 'coop'))).toBeNull();
    const lone = setup(['a', 'b'], 'coop');
    lone.team = { a: 0, b: 0 };
    expect(notReady(lone)).toBe('Each side needs at least 1 player');
  });

  it('a rematch keeps the teams and passes the clue-giver role on', () => {
    const s = teamsGame();
    s.team = { a: 0, b: 0, c: 1, d: 1 };
    const next = setup(P4, 'teams', s);
    expect(next.team).toEqual({ a: 0, b: 0, c: 1, d: 1 });
    expect(next.givers).toEqual(['b', 'd']);
    // Someone new: fresh random teams.
    expect(setup([...P4, 'e'], 'teams', s).team).toHaveProperty('e');
  });
});

describe('teams mode', () => {
  it('deals 25 words and a 9/8/7/1 key; the 9-agent team starts', () => {
    const s = teamsGame();
    expect(s.words).toHaveLength(GRID);
    expect(new Set(s.words).size).toBe(GRID);
    const count = (k: unknown) => s.key.filter((x) => x === k).length;
    expect(count(s.first)).toBe(9);
    expect(count(1 - s.first)).toBe(8);
    expect(count('n')).toBe(7);
    expect(count('x')).toBe(1);
    expect(s.turn).toBe(s.first);
    expect(s.phase).toBe('clue');
    expect(agentsLeft(s)[s.first]).toBe(9);
  });

  it('only the clue-giver of the team to play gives a clue, one word, not on the board', () => {
    const s = teamsGame();
    const g = giverNow(s)!;
    const other = g === 'a' ? 'c' : 'a';
    expect(err(s, other, { type: 'clue', word: 'Sea', count: 2 })).toMatch(/not your turn/);
    expect(err(s, g, { type: 'clue', word: 'two words', count: 2 })).toBe('A clue is one word');
    expect(err(s, g, { type: 'clue', word: '', count: 2 })).toBe('A clue is one word');
    expect(err(s, g, { type: 'clue', word: s.words[3].toUpperCase(), count: 2 })).toBe('You can’t use a word on the board');
    expect(err(s, g, { type: 'clue', word: 'Sea', count: 10 })).toBe('Pick a number from 0 to 9');
    expect(err(s, g, { type: 'clue', word: 'Sea', count: 1.5 })).toBe('Pick a number from 0 to 9');
    expect(err(s, g, { type: 'guess', cell: 0 })).toBe('Not the time to guess');
    act(s, g, { type: 'clue', word: ' Sea ', count: 2 });
    expect(s.clues).toEqual([{ word: 'Sea', count: 2, team: s.turn, by: g, guesses: [] }]);
    expect(s.guessesLeft).toBe(3);
    expect(s.phase).toBe('guess');
    expect(err(s, g, { type: 'clue', word: 'Sky', count: 1 })).toBe('Not the time for a clue');
  });

  it('guessers: marks, a right guess goes on, a miss ends the turn', () => {
    const s = teamsGame();
    const t = s.turn;
    const g = giverNow(s)!;
    const guesser = guessersNow(s)[0];
    expect(guessersNow(s)).not.toContain(g);
    act(s, g, { type: 'clue', word: 'Sea', count: 1 });
    expect(err(s, g, { type: 'guess', cell: 0 })).toBe('You’re not guessing this turn');
    expect(err(s, guesser, { type: 'pass' })).toBe('Make at least one guess first');
    const own = cellsOf(s, t);
    act(s, guesser, { type: 'mark', cell: own[0] });
    expect(s.marks).toEqual({ [guesser]: own[0] });
    expect(err(s, guesser, { type: 'mark', cell: 99 })).toBe('Unknown card');
    act(s, guesser, { type: 'mark', cell: null });
    expect(s.marks).toEqual({});
    act(s, guesser, { type: 'mark', cell: own[0] });
    act(s, guesser, { type: 'guess', cell: own[0] });
    expect(s.marks).toEqual({});
    expect(s.revealed[own[0]]).toBe(guesser);
    expect(s.turn).toBe(t);
    expect(err(s, guesser, { type: 'guess', cell: own[0] })).toBe('That card is already turned');
    // A bystander ends the turn.
    act(s, guesser, { type: 'guess', cell: cellsOf(s, 'n')[0] });
    expect(s.turn).toBe(1 - t);
    expect(s.phase).toBe('clue');
    expect(s.clues[0].end).toBe('miss');
    expect(s.clues[0].guesses.map((x) => x.result)).toEqual(['own', 'n']);
  });

  it('the guess limit is the number + 1; 0 means no limit; passing ends the turn', () => {
    const s = teamsGame();
    const t = s.turn;
    const guesser = guessersNow(s)[0];
    act(s, giverNow(s)!, { type: 'clue', word: 'Sea', count: 1 });
    act(s, guesser, { type: 'guess', cell: cellsOf(s, t)[0] });
    act(s, guesser, { type: 'guess', cell: cellsOf(s, t)[0] });
    expect(s.turn).toBe(1 - t);
    expect(s.clues[0].end).toBe('limit');
    const g2 = guessersNow(s)[0];
    act(s, giverNow(s)!, { type: 'clue', word: 'Sky', count: 0 });
    expect(s.guessesLeft).toBe(GRID);
    act(s, g2, { type: 'guess', cell: cellsOf(s, (1 - t) as 0 | 1)[0] });
    act(s, g2, { type: 'pass' });
    expect(s.turn).toBe(t);
    expect(s.clues[1].end).toBe('pass');
  });

  it('turning the other team’s card ends the turn; their last one wins it for them', () => {
    const s = teamsGame();
    const t = s.turn;
    const o = (1 - t) as 0 | 1;
    const guesser = guessersNow(s)[0];
    act(s, giverNow(s)!, { type: 'clue', word: 'Sea', count: 0 });
    act(s, guesser, { type: 'guess', cell: cellsOf(s, o)[0] });
    expect(s.turn).toBe(o);
    expect(s.clues[0].guesses[0].result).toBe('other');
    // Leave the other team one agent, then hand it to them.
    const rest = cellsOf(s, o);
    for (const c of rest.slice(1)) s.revealed[c] = 'x';
    s.turn = t;
    s.phase = 'clue';
    act(s, giverNow(s)!, { type: 'clue', word: 'Sky', count: 0 });
    act(s, guessersNow(s)[0], { type: 'guess', cell: rest[0] });
    expect(s.over).toBe(true);
    expect(s.winner).toBe(o);
    expect(C.result(s)).toEqual({ winners: P4.filter((p) => s.team[p] === o), summary: `${o === 0 ? 'Copper' : 'Teal'} found all their agents` });
  });

  it('finding all your agents wins; the assassin loses', () => {
    const s = teamsGame();
    const t = s.turn;
    const guesser = guessersNow(s)[0];
    act(s, giverNow(s)!, { type: 'clue', word: 'Sea', count: 0 });
    for (const c of cellsOf(s, t)) act(s, guesser, { type: 'guess', cell: c });
    expect(s.winner).toBe(t);
    expect(s.reason).toBe('agents');
    expect(err(s, guesser, { type: 'pass' })).toBe('Game is over');

    const x = teamsGame();
    act(x, giverNow(x)!, { type: 'clue', word: 'Sea', count: 0 });
    act(x, guessersNow(x)[0], { type: 'guess', cell: cellsOf(x, 'x')[0] });
    expect(x.winner).toBe(1 - x.turn);
    expect(x.reason).toBe('assassin');
    expect(C.result(x)!.summary).toMatch(/assassin/);
    expect(x.clues[0].end).toBe('over');
  });

  it('views: the key only for clue-givers, everyone at the end', () => {
    const s = teamsGame();
    const giver = C.view(s, 'a');
    const guesser = C.view(s, 'b');
    const watcher = C.view(s, null);
    expect(giver.cards.every((c) => c.key !== undefined)).toBe(true);
    expect(guesser.cards.every((c) => c.key === undefined)).toBe(true);
    expect(watcher.cards.every((c) => c.key === undefined)).toBe(true);
    expect(JSON.stringify(guesser)).not.toContain('"key"');
    expect(giver.you.giver).toBe(true);
    expect(guesser.you).toMatchObject({ team: 0, giver: false });
    expect(giver.first).toBe(s.first);
    expect(giver.notReady).toBeNull();
    s.over = true;
    expect(C.view(s, 'b').cards.every((c) => c.key !== undefined)).toBe(true);
  });

  it('setup view says why it can’t start', () => {
    expect(C.view(setup(['a', 'b', 'c']), 'a').notReady).toBe('Each team needs at least 2 players');
    expect(C.view(setup(['a', 'b', 'c']), 'a').left).toEqual([0, 0]);
  });

  it('canClue / canGuess follow the turn', () => {
    const s = teamsGame();
    const g = giverNow(s)!;
    expect(C.view(s, g).you.canClue).toBe(true);
    act(s, g, { type: 'clue', word: 'Sea', count: 1 });
    expect(C.view(s, guessersNow(s)[0]).you.canGuess).toBe(true);
    expect(C.view(s, g).you.canGuess).toBe(false);
  });
});

describe('co-op mode', () => {
  function coop(players = ['a', 'b']): CoopState {
    const s = setup(players, 'coop') as CoopState;
    s.team = Object.fromEntries(players.map((p, i) => [p, (i % 2) as 0 | 1]));
    s.givers = [null, null];
    act(s, 'a', { type: 'start' });
    return s;
  }
  const keyCells = (s: CoopState, side: 0 | 1, k: string) => s.keys[side].flatMap((x, i) => (x === k && !s.found[i] && !s.bystander[side][i] ? [i] : []));

  it('deals two keys: 9 agents and 3 assassins each, 15 agents in all', () => {
    const s = coop();
    for (const k of s.keys) {
      expect(k.filter((x) => x === 'a')).toHaveLength(9);
      expect(k.filter((x) => x === 'x')).toHaveLength(3);
    }
    expect(s.keys[0].filter((x, i) => x === 'a' || s.keys[1][i] === 'a')).toHaveLength(COOP_AGENTS);
    expect(s.keys[0].filter((x, i) => x === 'a' && s.keys[1][i] === 'a')).toHaveLength(3);
    expect(s.keys[0].filter((x, i) => x === 'x' && s.keys[1][i] === 'x')).toHaveLength(1);
    expect(s.turnsLeft).toBe(COOP_TURNS);
    expect(agentsLeft(s)).toEqual([15, 15]);
    expect(s.givers).toEqual(['a', 'b']);
  });

  it('one side clues, the other guesses until a miss; a bystander stays guessable for the other key', () => {
    const s = coop();
    const side = s.turn;
    const giver = giverNow(s)!;
    const guesser = guessersNow(s)[0];
    expect(s.team[guesser]).toBe(1 - side);
    act(s, giver, { type: 'clue', word: 'Sea', count: 2 });
    const agents = keyCells(s, side, 'a');
    act(s, guesser, { type: 'guess', cell: agents[0] });
    act(s, guesser, { type: 'guess', cell: agents[1] });
    act(s, guesser, { type: 'guess', cell: agents[2] }); // no limit in co-op
    expect(s.found.filter(Boolean)).toHaveLength(3);
    expect(s.phase).toBe('guess');
    expect(err(s, guesser, { type: 'guess', cell: agents[0] })).toBe('That card is already found');
    const by = keyCells(s, side, 'n')[0];
    act(s, guesser, { type: 'guess', cell: by });
    expect(s.bystander[side][by]).toBe(true);
    expect(s.turn).toBe(1 - side);
    expect(s.turnsLeft).toBe(COOP_TURNS - 1);
    // The other side may clue towards that card (it's only a bystander on the first key).
    act(s, giverNow(s)!, { type: 'clue', word: 'Sky', count: 1 });
    s.turn = side;
    expect(err(s, guessersNow(s)[0], { type: 'guess', cell: by })).toBe('That’s a bystander for this clue’s key');
  });

  it('passing ends the turn after at least one guess', () => {
    const s = coop();
    const side = s.turn;
    act(s, giverNow(s)!, { type: 'clue', word: 'Sea', count: 1 });
    const g = guessersNow(s)[0];
    expect(err(s, g, { type: 'pass' })).toBe('Make at least one guess first');
    act(s, g, { type: 'guess', cell: keyCells(s, side, 'a')[0] });
    act(s, g, { type: 'pass' });
    expect(s.turn).toBe(1 - side);
  });

  it('an assassin loses for everyone; running out of clues loses too', () => {
    const s = coop();
    act(s, giverNow(s)!, { type: 'clue', word: 'Sea', count: 1 });
    act(s, guessersNow(s)[0], { type: 'guess', cell: keyCells(s, s.turn, 'x')[0] });
    expect(s.won).toBe(false);
    expect(C.result(s)).toEqual({ winners: [], summary: 'You found an assassin' });

    const t = coop();
    t.turnsLeft = 1;
    act(t, giverNow(t)!, { type: 'clue', word: 'Sea', count: 1 });
    act(t, guessersNow(t)[0], { type: 'guess', cell: keyCells(t, t.turn, 'n')[0] });
    expect(t.won).toBe(false);
    expect(t.reason).toBe('turns');
    expect(C.result(t)!.summary).toBe('Out of clues with 15 agents left');
  });

  it('finding all 15 wins; a side with nothing left to clue hands clues to the other', () => {
    const s = coop();
    const side = s.turn;
    const other = (1 - side) as 0 | 1;
    act(s, giverNow(s)!, { type: 'clue', word: 'Sea', count: 9 });
    for (const c of keyCells(s, side, 'a')) act(s, guessersNow(s)[0], { type: 'guess', cell: c });
    // The giving side's agents are all found: the turn ends and the other side clues from now on.
    expect(s.turn).toBe(other);
    expect(s.clues[0].end).toBe('limit');
    act(s, giverNow(s)!, { type: 'clue', word: 'Sky', count: 1 });
    act(s, guessersNow(s)[0], { type: 'guess', cell: keyCells(s, other, 'n')[0] });
    expect(s.turn).toBe(other);
    act(s, giverNow(s)!, { type: 'clue', word: 'Sun', count: 9 });
    for (const c of keyCells(s, other, 'a')) act(s, guessersNow(s)[0], { type: 'guess', cell: c });
    expect(s.won).toBe(true);
    expect(C.result(s)).toEqual({ winners: ['a', 'b'], summary: `All 15 agents found with ${s.turnsLeft} clues to spare` });
  });

  it('clue-givers rotate within a side', () => {
    const s = coop(['a', 'b', 'c', 'd']);
    const side = s.turn;
    const first = giverNow(s)!;
    act(s, first, { type: 'clue', word: 'Sea', count: 1 });
    act(s, guessersNow(s)[0], { type: 'guess', cell: keyCells(s, side, 'n')[0] });
    expect(s.givers[side]).not.toBe(first);
    expect(s.team[s.givers[side]!]).toBe(side);
  });

  it('views: your own side’s key; both keys at the end', () => {
    const s = coop();
    const va = C.view(s, 'a');
    expect(va.cards.map((c) => c.key)).toEqual(s.keys[0]);
    expect(C.view(s, 'b').cards.map((c) => c.key)).toEqual(s.keys[1]);
    expect(C.view(s, null).cards.every((c) => c.key === undefined)).toBe(true);
    expect(va.turnsLeft).toBe(COOP_TURNS);
    expect(va.cards.every((c) => c.key2 === undefined)).toBe(true);
    s.over = true;
    expect(C.view(s, 'a').cards.map((c) => c.key2)).toEqual(s.keys[1]);
    expect(C.view(s, null).cards.map((c) => c.key2)).toEqual(s.keys[1]);
  });
});

describe('joining and leaving', () => {
  it('a newcomer joins the smaller team', () => {
    const s = setup(['a', 'b', 'c']);
    C.playerJoined!(s, 'e');
    expect(Object.values(s.team).filter((t) => t === 0)).toHaveLength(2);
    expect(Object.values(s.team).filter((t) => t === 1)).toHaveLength(2);
    expect(C.playerJoined!(s, 'e')).toEqual({ state: s });
  });

  it('a leaving clue-giver is replaced; a team too small to go on ends the game', () => {
    const s = setup(['a', 'b', 'c', 'd', 'e', 'f']) as TeamsState;
    s.team = { a: 0, b: 0, c: 0, d: 1, e: 1, f: 1 };
    s.givers = ['a', 'd'];
    act(s, 'a', { type: 'start' });
    C.playerLeft!(s, 'a');
    expect(s.givers[0]).toBe('b');
    expect(s.over).toBe(false);
    C.playerLeft!(s, 'b');
    expect(s.over).toBe(true);
    expect(C.result(s)).toEqual({ winners: [], summary: 'Not enough players left to go on' });
    expect(C.playerLeft!(s, 'zz')).toEqual({ state: s });
  });

  it('in setup, leaving just updates the teams', () => {
    const s = setup();
    C.playerLeft!(s, 'a');
    expect(s.players).toEqual(['b', 'c', 'd']);
    expect(s.over).toBe(false);
  });
});

describe('misc', () => {
  it('rejects outsiders and unknown actions; roles are fixed once started', () => {
    const s = teamsGame();
    expect(err(s, 'zz', { type: 'pass' })).toBe('You are not playing');
    expect(err(s, 'a', { type: 'nope' } as never)).toBe('Unknown action');
    expect(err(s, 'a', { type: 'join', team: 1 })).toBe('Teams are set for this game');
    expect(err(s, 'a', { type: 'giver' })).toBe('Roles are set for this game');
    expect(err(s, 'a', { type: 'start' })).toBe('Already started');
    expect(err(s, 'b', { type: 'mark', cell: 1 })).toBe('Not the time to guess');
  });

  it('random full games always end', () => {
    for (const mode of ['teams', 'coop']) {
      for (let seed = 1; seed <= 20; seed++) {
        const rnd = lcg(seed);
        const s = C.setup({ players: P4, options: { mode }, random: rnd });
        act(s, 'a', { type: 'start' });
        let n = 0;
        while (!s.over && n++ < 300) {
          if (s.phase === 'clue') act(s, giverNow(s)!, { type: 'clue', word: `Zz${'q'.repeat(n % 5)}`, count: 1 + Math.floor(rnd() * 3) });
          else {
            const g = guessersNow(s)[Math.floor(rnd() * guessersNow(s).length)];
            const open = [...Array(GRID).keys()].filter((i) =>
              s.mode === 'teams' ? !s.revealed[i] : !s.found[i] && !s.bystander[s.turn][i],
            );
            act(s, g, { type: 'guess', cell: open[Math.floor(rnd() * open.length)] });
          }
        }
        expect(s.over).toBe(true);
        expect(C.result(s)).not.toBeNull();
      }
    }
  });
});
