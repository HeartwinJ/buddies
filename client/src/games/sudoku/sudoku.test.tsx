import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';

vi.mock('../../net.ts', async () => (await import('../../test/fakeNet.ts')).fakeNetModule);

import { sudoku as S, SHARED, type SudokuAction, type SudokuState } from '../../../../shared/games/sudoku.ts';
import { PEERS, seeded } from '../../../../shared/games/sudoku-gen.ts';
import { isError } from '../../../../shared/games/types.ts';
import { fakeNet, makePlayer, makeRoom, resetFakeNet } from '../../test/fakeNet.ts';
import { renderWithTheme } from '../../test/render.tsx';
import SudokuGame, { completedUnits } from './SudokuGame.tsx';

const NAMES: Record<string, string> = { p1: 'Alice', p2: 'Bob', p3: 'Cara' };
const nameOf = (id: string) => NAMES[id] ?? '?';
const fresh = (players = ['p1', 'p2'], options: Record<string, string> = {}) => S.setup({ players, options, random: seeded(5) });
function play(s: SudokuState, who: string, a: SudokuAction) {
  const r = S.action(s, who, a, Math.random);
  if (isError(r)) throw new Error(r.error);
}
const openCells = (s: SudokuState) => s.puzzle.flatMap((v, i) => (v ? [] : [i]));
const wrongDigit = (s: SudokuState, cell: number) => (s.solution[cell] % 9) + 1;

let emit: (ev: unknown) => void;
beforeEach(() => {
  resetFakeNet();
  fakeNet.onGameEvent.mockImplementation((fn: (d: unknown) => void) => {
    emit = (ev) => act(() => fn(ev));
    return () => {};
  });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
});
afterEach(() => vi.useRealTimers());

function mount(s: SudokuState, me = 'p1', status?: 'playing' | 'ended') {
  const ps = ['p1', 'p2', 'p3'].map((_, i) => makePlayer(i + 1));
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: SudokuState) => {
    const view = S.view(st, me);
    const room = makeRoom({
      you: me,
      players: ps,
      status: status ?? (st.over ? 'ended' : 'playing'),
      selectedGame: 'sudoku',
      game: { id: 'sudoku', seats: st.players, view, result: S.result(st) },
    });
    return <SudokuGame view={view} room={room} seats={st.players} me={me} send={send} nameOf={nameOf} />;
  };
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: SudokuState) => utils.rerender(ui(st)), ...utils };
}

const grid = () => screen.getByRole('grid', { name: 'Sudoku grid' });
const cell = (i: number) => grid().querySelector(`[data-i="${i}"]`) as HTMLElement;
const tapCell = (i: number) => fireEvent.pointerDown(cell(i));

describe('completedUnits', () => {
  it('finds full, clash-free units through a cell', () => {
    const v = Array(81).fill(0);
    for (let c = 0; c < 9; c++) v[c] = c + 1;
    expect(completedUnits(v, 0)).toHaveLength(1);
    v[1] = 1;
    expect(completedUnits(v, 0)).toHaveLength(0);
  });
});

describe('SudokuGame', () => {
  it('co-op: pick a cell, then a digit from the pad or the keyboard', () => {
    const s = fresh();
    const { send } = mount(s);
    expect(screen.getByText('Pick a cell')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '5' })).toBeDisabled();
    const [a, b] = openCells(s);
    tapCell(a);
    expect(send).toHaveBeenCalledWith({ type: 'cursor', cell: a });
    expect(cell(a)).toHaveClass('sel');
    expect(screen.getByText('Pick a digit')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '5' }));
    expect(send).toHaveBeenCalledWith({ type: 'set', cell: a, value: 5 });
    tapCell(b);
    fireEvent.keyDown(grid(), { key: '7', code: 'Digit7' });
    expect(send).toHaveBeenCalledWith({ type: 'set', cell: b, value: 7 });
    // Shift+digit makes a note (the code still says which digit).
    fireEvent.keyDown(grid(), { key: '&', code: 'Digit7', shiftKey: true });
    expect(send).toHaveBeenCalledWith({ type: 'note', cell: b, value: 7 });
    // Tapping the selected cell again deselects it.
    tapCell(b);
    expect(send).toHaveBeenLastCalledWith({ type: 'cursor', cell: null });
  });

  it('given cells can’t be changed; notes mode; clearing', () => {
    const s = fresh();
    const given = s.puzzle.findIndex(Boolean);
    const [a] = openCells(s);
    play(s, 'p1', { type: 'set', cell: a, value: s.solution[a] });
    const { send } = mount(s);
    tapCell(given);
    fireEvent.keyDown(grid(), { key: '3' });
    fireEvent.keyDown(grid(), { key: 'Backspace' });
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'set' }));
    tapCell(a);
    // A note can't go in a cell with a digit.
    fireEvent.keyDown(grid(), { key: 'n' });
    expect(screen.getByRole('button', { name: /Notes/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Notes: digits go in small')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Note 4' }));
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'note' }));
    fireEvent.click(screen.getByRole('button', { name: /Notes/ }));
    // The same digit again does nothing; Clear sends a 0.
    fireEvent.keyDown(grid(), { key: String(s.solution[a]) });
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'set', value: s.solution[a] }));
    fireEvent.click(screen.getByRole('button', { name: /Clear/ }));
    expect(send).toHaveBeenCalledWith({ type: 'set', cell: a, value: 0 });
    fireEvent.keyDown(grid(), { key: 'Escape' });
    expect(cell(a)).not.toHaveClass('sel');
    // Keys that mean nothing, or with modifiers, are ignored.
    fireEvent.keyDown(grid(), { key: 'q' });
    fireEvent.keyDown(grid(), { key: '1', ctrlKey: true });
  });

  it('arrows move the selection and wrap around', () => {
    const { send } = mount(fresh());
    fireEvent.keyDown(grid(), { key: 'ArrowUp' });
    expect(send).toHaveBeenLastCalledWith({ type: 'cursor', cell: 40 });
    fireEvent.keyDown(grid(), { key: 'ArrowUp' });
    expect(send).toHaveBeenLastCalledWith({ type: 'cursor', cell: 31 });
    for (let k = 0; k < 5; k++) fireEvent.keyDown(grid(), { key: 'ArrowRight' });
    expect(send).toHaveBeenLastCalledWith({ type: 'cursor', cell: 27 });
    fireEvent.keyDown(grid(), { key: 'ArrowLeft' });
    fireEvent.keyDown(grid(), { key: 'ArrowDown' });
    expect(send).toHaveBeenLastCalledWith({ type: 'cursor', cell: 44 });
  });

  it('notes show small, with the selected digit highlighted; clashes turn red', () => {
    const s = fresh();
    const [a] = openCells(s);
    const peer = PEERS[a].find((j) => !s.puzzle[j])!;
    // Put a digit that clashes with a given in the same row.
    const givenPeer = PEERS[a].find((j) => s.puzzle[j])!;
    const [n1, n2] = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((d) => d !== s.puzzle[givenPeer]);
    play(s, 'p2', { type: 'note', cell: peer, value: n1 });
    play(s, 'p2', { type: 'note', cell: peer, value: n2 });
    play(s, 'p2', { type: 'set', cell: a, value: s.puzzle[givenPeer] });
    mount(s);
    expect(cell(peer).querySelector('.sd-notes')).toHaveTextContent(`${n1}${n2}`);
    expect(cell(a)).toHaveClass('bad');
    expect(cell(givenPeer)).not.toHaveClass('bad');
    tapCell(a);
    expect(screen.getByText('That digit clashes')).toBeInTheDocument();
    expect(cell(givenPeer)).toHaveClass('same');
    // Digits placed by others take their colour.
    expect(cell(a).style.getPropertyValue('--pc')).toBe(makePlayer(2).color);
  });

  it('shows the other players’ selected cells in their colour', () => {
    const s = fresh(['p1', 'p2', 'p3']);
    play(s, 'p2', { type: 'cursor', cell: 0 });
    play(s, 'p3', { type: 'cursor', cell: 0 });
    mount(s);
    expect(cell(0)).toHaveClass('cursor');
    expect(cell(0).querySelectorAll('.sd-tag')).toHaveLength(2);
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
  });

  it('a hint, a mistake and a finished racer get their moments', () => {
    const s = fresh(['p1', 'p2'], { mode: 'race' });
    const { send } = mount(s);
    const [a] = openCells(s);
    tapCell(a);
    fireEvent.click(screen.getByRole('button', { name: /Hint/ }));
    expect(send).toHaveBeenCalledWith({ type: 'hint', cell: a });
    emit({ t: 'hint', p: 'p1', cell: a });
    expect(cell(a)).toHaveClass('sparkle');
    emit({ t: 'mistake', p: 'p1', cell: a });
    expect(cell(a)).toHaveClass('shake');
    emit({ t: 'finished', p: 'p2', place: 1 });
    expect(screen.getByText('Bob finished 1st')).toBeInTheDocument();
    emit({ t: 'finished', p: 'p1', place: 2 });
    act(() => vi.advanceTimersByTime(3300));
    expect(cell(a)).not.toHaveClass('sparkle');
    expect(cell(a)).not.toHaveClass('shake');
    expect(screen.queryByText(/finished/)).toBeNull();
  });

  it('completing a row flashes it; solving plays the wave', () => {
    const s = fresh(['p1']);
    const { update } = mount(s);
    const row = Array.from({ length: 9 }, (_, c) => c).filter((i) => !s.puzzle[i]);
    for (const i of row) play(s, 'p1', { type: 'set', cell: i, value: s.solution[i] });
    update(s);
    expect(cell(row[0])).toHaveClass('flash');
    act(() => vi.advanceTimersByTime(800));
    expect(cell(row[0])).not.toHaveClass('flash');
    for (const i of openCells(s)) if (s.boards[SHARED].values[i] !== s.solution[i]) play(s, 'p1', { type: 'set', cell: i, value: s.solution[i] });
    update(s);
    expect(cell(0)).toHaveClass('won');
    expect(screen.getByText('Solved!')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Digits' })).toBeNull();
  });

  it('strict checking: a wrong digit says so; mistakes and hints are counted', () => {
    const s = fresh(['p1'], { checking: 'strict' });
    const [a, b] = openCells(s);
    play(s, 'p1', { type: 'set', cell: a, value: wrongDigit(s, a) });
    play(s, 'p1', { type: 'set', cell: b, value: s.solution[b] });
    play(s, 'p1', { type: 'hint' });
    const { send } = mount(s);
    tapCell(a);
    expect(screen.getByText('That digit is wrong')).toBeInTheDocument();
    expect(screen.getByText('1 mistake · 1 hint')).toBeInTheDocument();
    // A right digit is locked.
    tapCell(b);
    fireEvent.keyDown(grid(), { key: 'Delete' });
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'set' }));
    s.boards[SHARED].mistakes = 2;
    s.boards[SHARED].hints = 0;
    mount(s);
    expect(screen.getByText('2 mistakes')).toBeInTheDocument();
  });

  it('race: progress for everyone, give up asks first, the timer counts penalties', () => {
    const s = fresh(['p1', 'p2'], { mode: 'race', checking: 'strict' });
    const [a] = openCells(s);
    play(s, 'p2', { type: 'set', cell: a, value: s.solution[a] });
    play(s, 'p1', { type: 'hint' });
    const { send } = mount(s);
    expect(screen.getByRole('list', { name: 'Racers' })).toHaveTextContent(/Bob\d+%/);
    expect(screen.getByLabelText('Time')).toHaveTextContent('0:30');
    act(() => vi.advanceTimersByTime(2000));
    expect(screen.getByLabelText('Time')).toHaveTextContent('0:32');
    fireEvent.click(screen.getByRole('button', { name: /Give up/ }));
    fireEvent.click(screen.getByRole('button', { name: /Sure/ }));
    expect(send).toHaveBeenCalledWith({ type: 'giveup' });
    // Cursors aren't sent in a race.
    tapCell(a);
    expect(send).not.toHaveBeenCalledWith({ type: 'cursor', cell: a });
  });

  it('race results: places and times, then the solution for those who didn’t finish', () => {
    const s = fresh(['p1', 'p2', 'p3'], { mode: 'race' });
    for (const i of openCells(s)) play(s, 'p2', { type: 'set', cell: i, value: s.solution[i] });
    play(s, 'p1', { type: 'giveup' });
    const { update } = mount(s);
    expect(screen.getByText('You gave up — waiting for the others')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Racers' })).toHaveTextContent('gave up');
    expect(screen.getByRole('list', { name: 'Racers' })).toHaveTextContent(/1st · \d+:\d\d/);
    play(s, 'p3', { type: 'giveup' });
    update(s);
    expect(screen.getByText('You gave up — here’s the solution')).toBeInTheDocument();
    expect(grid().querySelectorAll('.reveal').length).toBeGreaterThan(0);
    mount(s, 'p2');
    expect(screen.getAllByText(/Solved — 1st/).length).toBeGreaterThan(0);
  });

  it('race penalty shows in the solved line', () => {
    const s = fresh(['p1'], { mode: 'race' });
    play(s, 'p1', { type: 'hint' });
    for (const i of openCells(s)) if (s.boards.p1.values[i] !== s.solution[i]) play(s, 'p1', { type: 'set', cell: i, value: s.solution[i] });
    mount(s);
    expect(screen.getByText('Solved — 1st (+0:30 penalty)')).toBeInTheDocument();
  });

  it('spectators of a race see only progress; of co-op, the grid', () => {
    const s = fresh(['p1', 'p2'], { mode: 'race' });
    mount(s, 'p3');
    expect(screen.getByText('Watching the race')).toBeInTheDocument();
    expect(screen.queryByRole('grid')).toBeNull();
    const c = fresh(['p1', 'p2'], { puzzle: 'daily', hints: 'off' });
    const { send } = mount(c, 'p3');
    expect(screen.getAllByText('Watching').length).toBeGreaterThan(0);
    expect(screen.getByText(/^Daily /)).toBeInTheDocument();
    tapCell(0);
    expect(send).not.toHaveBeenCalled();
  });

  it('game over by the host: the solution shows', () => {
    const s = fresh();
    mount(s, 'p1', 'ended');
    expect(screen.getByText('Game over — here’s the solution')).toBeInTheDocument();
  });

  it('a digit placed nine times dims on the pad', () => {
    const s = fresh(['p1']);
    for (const i of openCells(s)) if (s.solution[i] === 1) play(s, 'p1', { type: 'set', cell: i, value: 1 });
    mount(s);
    expect(screen.getByRole('button', { name: '1' })).toHaveClass('full');
    expect(screen.getByRole('button', { name: '2' })).not.toHaveClass('full');
  });
});
