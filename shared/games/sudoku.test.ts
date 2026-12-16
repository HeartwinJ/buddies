import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DIFFICULTIES,
  PEERS,
  UNITS,
  clashes,
  countSolutions,
  generate,
  grade,
  hashString,
  logicSolves,
  randomSolution,
  seeded,
} from './sudoku-gen.ts';
import { PENALTY_S, SHARED, clock, fmtTime, locked, raceTime, sudoku as S, today, type SudokuAction, type SudokuState } from './sudoku.ts';
import { isError } from './types.ts';

const rnd = seeded(42);
const fresh = (players = ['a', 'b'], options: Record<string, string> = {}) => S.setup({ players, options, random: seeded(7) });
function act(s: SudokuState, who: string, a: SudokuAction) {
  const r = S.action(s, who, a, rnd);
  if (isError(r)) throw new Error(r.error);
  return r;
}
const err = (s: SudokuState, who: string, a: unknown) => {
  const r = S.action(s, who, a as SudokuAction, rnd);
  return isError(r) ? r.error : null;
};
/** Fill every open cell of a board with the solution (optionally leaving one out). */
function fillAll(s: SudokuState, who: string, leave: number[] = []) {
  const b = s.boards[s.mode === 'coop' ? SHARED : who];
  for (let i = 0; i < 81; i++)
    if (!s.puzzle[i] && !leave.includes(i) && b.values[i] !== s.solution[i]) act(s, who, { type: 'set', cell: i, value: s.solution[i] });
}
const firstOpen = (s: SudokuState) => s.puzzle.findIndex((v) => !v);
const wrongDigit = (s: SudokuState, cell: number) => (s.solution[cell] % 9) + 1;

afterEach(() => vi.restoreAllMocks());

// A known puzzle (grade 1) and its solution.
const KNOWN = '530070000600195000098000060800060003400803001700020006060000280000419005000080079'.split('').map(Number);

describe('sudoku-gen', () => {
  it('units and peers have the right shape', () => {
    expect(UNITS).toHaveLength(27);
    for (const u of UNITS) expect(new Set(u).size).toBe(9);
    for (const p of PEERS) expect(p).toHaveLength(20);
  });

  it('a random solution is a valid full grid', () => {
    const g = randomSolution(seeded(1));
    expect(g.every((v) => v >= 1 && v <= 9)).toBe(true);
    expect(clashes(g).size).toBe(0);
  });

  it('counts solutions and spots broken puzzles', () => {
    expect(countSolutions(KNOWN)).toBe(1);
    expect(countSolutions(Array(81).fill(0), 3)).toBe(3);
    const broken = KNOWN.slice();
    broken[2] = 5; // two 5s in the top row
    expect(countSolutions(broken)).toBe(0);
    expect(logicSolves(broken, 1)).toBe(false);
  });

  it('grades by technique', () => {
    expect(grade(KNOWN)).toBe(1);
    expect(logicSolves(Array(81).fill(0), 2)).toBe(false);
    expect(grade(Array(81).fill(0))).toBe(3);
  });

  it('an empty cell with no candidates fails logic straight away', () => {
    // Row 0 holds 1–8 and column 8 holds a 9: cell 8 has nothing left.
    const g = Array(81).fill(0);
    for (let c = 0; c < 8; c++) g[c] = c + 1;
    g[17] = 9;
    expect(logicSolves(g, 1)).toBe(false);
  });

  it('tier 2 solves a puzzle that singles alone cannot', () => {
    // Find a hard puzzle that genuinely needs tier 2.
    const { puzzle } = generate('hard', seeded(3));
    expect(countSolutions(puzzle)).toBe(1);
    expect(logicSolves(puzzle, 1)).toBe(false);
    expect(logicSolves(puzzle, 2)).toBe(true);
  });

  it.each(DIFFICULTIES)('%s puzzles are unique, consistent and roughly graded', (d) => {
    const { puzzle, solution } = generate(d, seeded(11));
    expect(countSolutions(puzzle)).toBe(1);
    puzzle.forEach((v, i) => v && expect(v).toBe(solution[i]));
    const clues = puzzle.filter(Boolean).length;
    if (d === 'easy') expect(clues).toBeGreaterThanOrEqual(38);
    if (d === 'expert') expect(grade(puzzle)).toBe(3);
    // Symmetric under a half turn.
    puzzle.forEach((v, i) => expect(!!v).toBe(!!puzzle[80 - i]));
  });

  it('seeded and hashString are deterministic', () => {
    expect(generate('easy', seeded(hashString('x'))).puzzle).toEqual(generate('easy', seeded(hashString('x'))).puzzle);
    expect(hashString('a')).not.toBe(hashString('b'));
  });
});

describe('sudoku helpers', () => {
  it('formats times', () => {
    expect(fmtTime(0)).toBe('0:00');
    expect(fmtTime(65_400)).toBe('1:05');
    expect(fmtTime(3_725_000)).toBe('1:02:05');
    expect(fmtTime(-5)).toBe('0:00');
  });
  it('today is a local date', () => {
    expect(today(new Date(2026, 0, 5, 12).getTime())).toBe('2026-01-05');
    expect(today()).toMatch(/^\d{4}-\d\d-\d\d$/);
  });
});

describe('sudoku setup', () => {
  it('defaults: co-op, medium, one shared board', () => {
    const s = fresh();
    expect(s.mode).toBe('coop');
    expect(s.difficulty).toBe('medium');
    expect(s.checking).toBe('clash');
    expect(s.hintsOn).toBe(true);
    expect(s.daily).toBeNull();
    expect(Object.keys(s.boards)).toEqual([SHARED]);
  });
  it('race: a board each; unknown difficulty falls back to medium', () => {
    const s = fresh(['a', 'b'], { mode: 'race', difficulty: 'nope', checking: 'strict', hints: 'off' });
    expect(Object.keys(s.boards)).toEqual(['a', 'b']);
    expect(s.difficulty).toBe('medium');
    expect(s.checking).toBe('strict');
    expect(s.hintsOn).toBe(false);
  });
  it('the daily puzzle is the same for everyone that day', () => {
    vi.spyOn(clock, 'now').mockReturnValue(new Date(2026, 11, 17, 9).getTime());
    const a = S.setup({ players: ['a'], options: { puzzle: 'daily', difficulty: 'easy' }, random: seeded(1) });
    const b = S.setup({ players: ['b'], options: { puzzle: 'daily', difficulty: 'easy' }, random: seeded(2) });
    expect(a.daily).toBe('2026-12-17');
    expect(a.puzzle).toEqual(b.puzzle);
  });
});

describe('sudoku co-op', () => {
  it('validates actions', () => {
    const s = fresh();
    const given = s.puzzle.findIndex(Boolean);
    expect(err(s, 'zed', { type: 'set', cell: 0, value: 1 })).toBe('You are not playing');
    expect(err(s, 'a', { type: 'set', cell: 81, value: 1 })).toBe('Invalid move');
    expect(err(s, 'a', { type: 'set', cell: 0, value: 10 })).toBe('Invalid move');
    expect(err(s, 'a', { type: 'set', cell: given, value: 1 })).toBe('That cell is fixed');
    expect(err(s, 'a', { type: 'note', cell: given, value: 1 })).toBe('That cell has a digit');
    expect(err(s, 'a', { type: 'note', cell: 0, value: 0 })).toBe('Invalid note');
    expect(err(s, 'a', { type: 'cursor', cell: -1 })).toBe('Invalid cell');
    expect(err(s, 'a', { type: 'giveup' })).toBe('Only in a race');
    expect(err(s, 'a', { type: 'dance' })).toBe('Unknown action');
    expect(err(s, 'a', null)).toBe('Unknown action');
  });

  it('digits, notes and erasing; placing a digit clears it from nearby notes', () => {
    const s = fresh();
    const cell = firstOpen(s);
    const d = s.solution[cell];
    const peer = PEERS[cell].find((j) => !s.puzzle[j])!;
    act(s, 'b', { type: 'note', cell: peer, value: d });
    act(s, 'b', { type: 'note', cell, value: 3 });
    expect(s.boards[SHARED].notes[peer]).toBe(1 << d);
    act(s, 'a', { type: 'set', cell, value: d });
    expect(s.boards[SHARED].values[cell]).toBe(d);
    expect(s.boards[SHARED].by[cell]).toBe('a');
    expect(s.boards[SHARED].notes[cell]).toBe(0);
    expect(s.boards[SHARED].notes[peer]).toBe(0);
    // The same digit again changes nothing.
    expect(act(s, 'a', { type: 'set', cell, value: d }).skipView).toBe(true);
    act(s, 'b', { type: 'set', cell, value: 0 });
    expect(s.boards[SHARED].values[cell]).toBe(0);
    expect(s.boards[SHARED].by[cell]).toBeNull();
  });

  it('wrong digits are allowed with clash checking, and never counted', () => {
    const s = fresh();
    const cell = firstOpen(s);
    const r = act(s, 'a', { type: 'set', cell, value: wrongDigit(s, cell) });
    expect(r.events).toEqual([]);
    expect(s.boards[SHARED].mistakes).toBe(0);
    expect(S.view(s, 'a').board!.wrong).toEqual([]);
  });

  it('cursors are shared; disconnecting clears yours', () => {
    const s = fresh();
    act(s, 'a', { type: 'cursor', cell: 10 });
    expect(S.view(s, 'b').cursors).toEqual({ a: 10, b: null });
    expect(S.playerDisconnected!(s, 'b')).toMatchObject({ skipView: true });
    expect(S.playerDisconnected!(s, 'a')).not.toHaveProperty('skipView');
    expect(s.cursors.a).toBeNull();
    act(s, 'a', { type: 'cursor', cell: null });
  });

  it('solving together ends the game, with the time and hint count', () => {
    vi.spyOn(clock, 'now').mockReturnValue(1000);
    const s = fresh();
    vi.spyOn(clock, 'now').mockReturnValue(1000 + 125_000);
    const last = firstOpen(s);
    fillAll(s, 'a', [last]);
    expect(S.result(s)).toBeNull();
    act(s, 'b', { type: 'hint' });
    expect(s.over).toBe(true);
    expect(S.result(s)).toEqual({ winners: ['a', 'b'], summary: 'Solved in 2:05 (1 hint)' });
    expect(S.view(s, 'a').solution).toEqual(s.solution);
    expect(err(s, 'a', { type: 'cursor', cell: 1 })).toBe('Game is over');
  });

  it('summary without extras, and with several', () => {
    const s = fresh();
    fillAll(s, 'a');
    expect(S.result(s)!.summary).toMatch(/^Solved in \d+:\d\d$/);
    const t = fresh(['a'], { checking: 'strict' });
    const [c1, c2] = t.puzzle.flatMap((v, i) => (v ? [] : [i]));
    act(t, 'a', { type: 'set', cell: c1, value: wrongDigit(t, c1) });
    act(t, 'a', { type: 'set', cell: c2, value: wrongDigit(t, c2) });
    act(t, 'a', { type: 'hint', cell: c1 });
    act(t, 'a', { type: 'hint', cell: c2 });
    fillAll(t, 'a', [c1, c2]);
    expect(S.result(t)!.summary).toMatch(/\(2 hints, 2 mistakes\)$/);
  });

  it('late joiners play straight away; leavers drop out', () => {
    const s = fresh();
    S.playerJoined!(s, 'c');
    S.playerJoined!(s, 'c');
    expect(s.players).toEqual(['a', 'b', 'c']);
    act(s, 'c', { type: 'set', cell: firstOpen(s), value: 1 });
    S.playerLeft!(s, 'c');
    expect(s.players).toEqual(['a', 'b']);
    expect(s.cursors).not.toHaveProperty('c');
    expect(Object.keys(s.boards)).toEqual([SHARED]);
  });

  it('a spectator sees the shared board', () => {
    const s = fresh();
    expect(S.view(s, null).board).not.toBeNull();
    expect(S.view(s, 'zed').board!.values).toEqual(s.puzzle);
  });
});

describe('sudoku strict checking', () => {
  it('a wrong digit counts as a mistake and shows; right ones lock', () => {
    const s = fresh(['a'], { checking: 'strict' });
    const cell = firstOpen(s);
    const peer = PEERS[cell].find((j) => !s.puzzle[j])!;
    const w = wrongDigit(s, cell);
    act(s, 'a', { type: 'note', cell: peer, value: w });
    const r = act(s, 'a', { type: 'set', cell, value: w });
    expect(r.events?.[0]).toEqual({ to: 'all', data: { t: 'mistake', p: 'a', cell } });
    expect(s.boards[SHARED].mistakes).toBe(1);
    // A wrong digit leaves the notes nearby alone.
    expect(s.boards[SHARED].notes[peer]).toBe(1 << w);
    expect(S.view(s, 'a').board!.wrong).toEqual([cell]);
    act(s, 'a', { type: 'set', cell, value: s.solution[cell] });
    expect(locked(s, s.boards[SHARED], cell)).toBe(true);
    expect(err(s, 'a', { type: 'set', cell, value: 0 })).toBe('That cell is fixed');
  });
});

describe('sudoku hints', () => {
  it('fills the chosen cell, or the easiest open one; hinted cells lock', () => {
    const s = fresh(['a']);
    const cell = firstOpen(s);
    const r = act(s, 'a', { type: 'hint', cell });
    expect(r.events?.[0]).toEqual({ to: 'all', data: { t: 'hint', p: 'a', cell } });
    expect(s.boards[SHARED].values[cell]).toBe(s.solution[cell]);
    expect(err(s, 'a', { type: 'set', cell, value: 0 })).toBe('That cell is fixed');
    // Asking for a cell that's already right picks another.
    act(s, 'a', { type: 'hint', cell });
    expect(s.boards[SHARED].hinted).toHaveLength(2);
    // A wrong digit is fixed by a hint on it.
    const other = s.puzzle.findIndex((v, i) => !v && !s.boards[SHARED].values[i]);
    act(s, 'a', { type: 'set', cell: other, value: wrongDigit(s, other) });
    act(s, 'a', { type: 'hint', cell: other });
    expect(s.boards[SHARED].values[other]).toBe(s.solution[other]);
    expect(s.boards[SHARED].hints).toBe(3);
  });
  it('can be switched off', () => {
    const s = fresh(['a'], { hints: 'off' });
    expect(err(s, 'a', { type: 'hint' })).toBe('Hints are off');
  });
});

describe('sudoku race', () => {
  const race = (opts: Record<string, string> = {}) => fresh(['a', 'b', 'c'], { mode: 'race', ...opts });

  it('boards are private; others see progress only', () => {
    const s = race();
    const cell = firstOpen(s);
    act(s, 'a', { type: 'set', cell, value: s.solution[cell] });
    expect(S.view(s, 'a').board!.values[cell]).toBe(s.solution[cell]);
    expect(S.view(s, 'b').board!.values[cell]).toBe(0);
    expect(S.view(s, null).board).toBeNull();
    const v = S.view(s, 'b');
    expect(v.racers[0].progress).toBeGreaterThan(0);
    expect(v.racers[1].progress).toBe(0);
    expect(v.cursors).toEqual({});
    expect(act(s, 'a', { type: 'cursor', cell: 3 }).skipView).toBe(true);
  });

  it('finishers are ranked by time with penalties; the game ends when everyone is done', () => {
    vi.spyOn(clock, 'now').mockReturnValue(0);
    const s = race({ checking: 'strict' });
    // a: 100s with one hint (+30s) = 130s. b: 120s clean. c gives up.
    vi.spyOn(clock, 'now').mockReturnValue(100_000);
    act(s, 'a', { type: 'hint' });
    fillAll(s, 'a');
    vi.spyOn(clock, 'now').mockReturnValue(120_000);
    const last = firstOpen(s);
    fillAll(s, 'b', [last]);
    const r = act(s, 'b', { type: 'set', cell: last, value: s.solution[last] });
    expect(r.events).toContainEqual({ to: 'all', data: { t: 'finished', p: 'b', place: 2 } });
    expect(s.finishOrder).toEqual(['a', 'b']);
    expect(raceTime(s, s.boards.a)).toBe(100_000 + PENALTY_S * 1000);
    expect(err(s, 'a', { type: 'set', cell: 0, value: 1 })).toBe('You’re done with this puzzle');
    expect(s.over).toBe(false);
    act(s, 'c', { type: 'giveup' });
    expect(s.over).toBe(true);
    expect(S.result(s)).toEqual({ winners: ['b'], summary: 'Best time 2:00 · 2:10' });
    const v = S.view(s, 'c');
    expect(v.racers.map((x) => x.time)).toEqual([130_000, 120_000, null]);
    expect(v.racers[2].gaveUp).toBe(true);
  });

  it('mistakes only cost time with strict checking', () => {
    const s = race();
    s.boards.a.mistakes = 3;
    s.boards.a.finishedAt = s.boards.a.startedAt + 1000;
    expect(raceTime(s, s.boards.a)).toBe(1000);
    expect(raceTime(s, s.boards.b)).toBeNull();
  });

  it('mistake and hint events go to the racer only', () => {
    const s = race({ checking: 'strict' });
    const cell = firstOpen(s);
    expect(act(s, 'a', { type: 'set', cell, value: wrongDigit(s, cell) }).events?.[0].to).toBe('a');
    expect(act(s, 'a', { type: 'hint' }).events?.[0].to).toBe('a');
  });

  it('a lone finisher wins; nobody finishing means no winner', () => {
    const s = race();
    fillAll(s, 'a');
    act(s, 'b', { type: 'giveup' });
    act(s, 'c', { type: 'giveup' });
    expect(S.result(s)!.winners).toEqual(['a']);
    expect(S.result(s)!.summary).toMatch(/^Best time \d+:\d\d$/);
    const t = race();
    for (const p of ['a', 'b', 'c']) act(t, p, { type: 'giveup' });
    expect(S.result(t)).toEqual({ winners: [], summary: 'Nobody finished' });
  });

  it('late joiners get their own board and clock; leavers are dropped', () => {
    vi.spyOn(clock, 'now').mockReturnValue(0);
    const s = race();
    vi.spyOn(clock, 'now').mockReturnValue(50_000);
    S.playerJoined!(s, 'd');
    expect(s.boards.d.startedAt).toBe(50_000);
    fillAll(s, 'a');
    S.playerLeft!(s, 'a');
    expect(s.boards).not.toHaveProperty('a');
    expect(s.finishOrder).toEqual([]);
    for (const p of ['b', 'c']) act(s, p, { type: 'giveup' });
    expect(s.over).toBe(false);
    S.playerLeft!(s, 'd');
    expect(s.over).toBe(true);
    // Once over, joins and leaves don't reopen it.
    S.playerJoined!(s, 'e');
    S.playerLeft!(s, 'b');
    expect(s.over).toBe(true);
  });

  it('nobody left is not a finished race', () => {
    const s = fresh(['a'], { mode: 'race' });
    S.playerLeft!(s, 'a');
    expect(s.over).toBe(false);
  });
});
