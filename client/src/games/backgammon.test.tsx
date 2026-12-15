import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, screen, fireEvent } from '@testing-library/react';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);
vi.mock('../sound.ts', async (orig) => ({ ...(await orig<typeof import('../sound.ts')>()), play: vi.fn() }));

import { backgammon as B, BAR, idx, type BgAction, type BgState } from '../../../shared/games/backgammon.ts';
import { isError } from '../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../test/fakeNet.ts';
import { renderWithTheme } from '../test/render.tsx';
import { play } from '../sound.ts';
import { Backgammon } from './Backgammon.tsx';

const nameOf = (id: string) => ({ p1: 'Alice', p2: 'Bob', p3: 'Cara' })[id] ?? '?';
/** A PRNG that rolls the given die values in order. */
const dice = (...vals: number[]) => {
  let i = 0;
  return () => (vals[i++ % vals.length] - 0.5) / 6;
};
const fresh = () => B.setup({ players: ['p1', 'p2'], options: {}, random: Math.random });

function act_(s: BgState, who: string, a: BgAction, random: () => number = Math.random) {
  const r = B.action(s, who, a, random, { hostId: 'p1' });
  if (isError(r)) throw new Error(r.error);
  return r.state;
}
/** Opening roll a (Alice) vs b (Bob): the higher starts and plays both. */
function opened(a: number, b: number) {
  const s = fresh();
  act_(s, 'p1', { type: 'roll' }, dice(a));
  act_(s, 'p2', { type: 'roll' }, dice(b));
  return s;
}
/** Sets seat 0's checkers on its own points (and seat 1's), clearing the rest. */
function position(s: BgState, mine: Record<number, number>, theirs: Record<number, number> = {}) {
  s.points = Array(24).fill(0);
  for (const [p, n] of Object.entries(mine)) s.points[idx(0, +p)] += n;
  for (const [p, n] of Object.entries(theirs)) s.points[idx(1, +p)] -= n;
  return s;
}
const clone = (s: BgState): BgState => structuredClone(s);

function mount(s: BgState, me = 'p1', players = [makePlayer(1), makePlayer(2), makePlayer(3)]) {
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: BgState) => {
    const view = B.view(st, me);
    const room = makeRoom({
      you: me,
      players,
      status: 'playing',
      game: { id: 'backgammon', seats: st.seats, view, result: B.result(st) },
    });
    return <Backgammon view={view} room={room} seats={st.seats} me={me} send={send} nameOf={nameOf} />;
  };
  const utils = renderWithTheme(ui(clone(s)));
  return { send, update: (st: BgState) => utils.rerender(ui(clone(st))), ...utils };
}
const point = (p: number) => screen.getByRole('button', { name: new RegExp(`^Point ${p}:`) });
const note = (c: HTMLElement) => c.querySelector('.bg-note')!;

afterEach(() => vi.clearAllMocks());

describe('Backgammon: opening', () => {
  it('each player rolls one die to start', () => {
    const s = fresh();
    const { send, container, update } = mount(s);
    expect(note(container)).toHaveTextContent('Opening roll: the higher die goes first.');
    expect(screen.getAllByRole('img', { name: 'Die not rolled' })).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Roll to start' }));
    expect(send).toHaveBeenCalledWith({ type: 'roll' });
    act_(s, 'p1', { type: 'roll' }, dice(3));
    update(s);
    expect(note(container)).toHaveTextContent('Waiting for Bob to roll…');
    expect(screen.queryByRole('button', { name: 'Roll to start' })).toBeNull();
    expect(screen.getByRole('img', { name: 'Die 3' })).toHaveClass('roll');
  });

  it('a tie is shown and both roll again; spectators see the opening too', () => {
    const s = fresh();
    act_(s, 'p1', { type: 'roll' }, dice(4));
    act_(s, 'p2', { type: 'roll' }, dice(4));
    const { container } = mount(s, 'p3');
    expect(note(container)).toHaveTextContent('Tie on 4s — roll again. Opening roll: the higher die goes first.');
    expect(screen.getAllByRole('img', { name: 'Die 4' })).toHaveLength(2);
    expect(screen.getByLabelText('Pip counts')).toHaveTextContent('Alice: 167 pips');
    expect(screen.queryByRole('button', { name: /^Roll/ })).toBeNull();
  });
});

describe('Backgammon: moving', () => {
  it('pick a checker, see its targets, move it; Undo and Done', async () => {
    const s = opened(5, 3);
    const { send, container, update } = mount(clone(fresh()));
    update(s);
    expect(play).toHaveBeenCalledWith('click');
    expect(note(container)).toHaveTextContent('Pick a checker to move.');
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled();
    expect(point(13)).toHaveAccessibleName('Point 13: 5 your checkers — tap to move');
    fireEvent.click(point(13));
    expect(point(13)).toHaveClass('sel');
    expect(note(container)).toHaveTextContent('Tap a highlighted point.');
    expect(point(8)).toHaveAccessibleName(/move here with 5$/);
    fireEvent.click(point(13));
    expect(point(13)).not.toHaveClass('sel');
    // Moving a checker keeps it selected (here it has no further move in the old view).
    fireEvent.click(point(24));
    await act(async () => {
      fireEvent.click(point(21));
    });
    expect(send).toHaveBeenLastCalledWith({ type: 'move', from: 24, die: 3 });
    expect(point(21)).toHaveClass('sel');
    expect(note(container)).toHaveTextContent('That checker can’t move.');

    act_(s, 'p1', { type: 'move', from: 24, die: 3 });
    update(s);
    expect(play).toHaveBeenCalledWith('move');
    expect(point(21)).toHaveClass('last-to');
    expect(point(24)).toHaveClass('last-from');
    expect(screen.getByRole('img', { name: 'Die 3 (used)' })).toBeInTheDocument();
    act_(s, 'p1', { type: 'move', from: 13, die: 5 });
    update(s);
    expect(note(container)).toHaveTextContent('All dice played — press Done (or undo).');
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(send).toHaveBeenLastCalledWith({ type: 'undo' });
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(send).toHaveBeenLastCalledWith({ type: 'done' });
    await act(async () => {});
    act_(s, 'p1', { type: 'undo' });
    update(s);
    expect(play).toHaveBeenLastCalledWith('click');
  });

  it('a refused move drops the selection; buttons wait for the server', async () => {
    const s = opened(5, 3);
    const { send } = mount(s);
    let resolve!: (v: unknown) => void;
    send.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    fireEvent.click(point(13));
    await act(async () => {
      fireEvent.click(point(8));
    });
    // While pending, clicks are ignored.
    fireEvent.click(point(24));
    expect(point(24)).not.toHaveClass('sel');
    await act(async () => resolve({ ok: false, error: 'nope' }));
    expect(point(13)).not.toHaveClass('sel');
    expect(point(8)).not.toHaveClass('sel');
  });

  it('the opponent watches the move; a hit plays a louder sound', () => {
    const s = opened(6, 2);
    // Bob leaves a blot on Alice's 18 point (his 7) for Alice's 24 → 18 with the 6.
    position(s, { 24: 2, 13: 5, 8: 3, 6: 5 }, { 7: 1, 24: 2, 13: 4, 8: 3, 6: 5 });
    const { container, update } = mount(s, 'p2');
    expect(note(container)).toHaveTextContent('Alice is moving…');
    act_(s, 'p1', { type: 'move', from: 24, die: 6 });
    update(s);
    expect(play).toHaveBeenCalledWith('capture');
    expect(screen.getByRole('button', { name: 'You on the bar: 1' })).toHaveTextContent('');
    expect(container.querySelector('.bg-checker.pop')).not.toBeNull();
  });

  it('doubles show four dice, used ones dimmed', () => {
    const s = opened(5, 3);
    s.dice = [2, 2];
    s.left = [2, 2];
    s.played = [
      { from: 13, to: 11, die: 2, hit: false },
      { from: 11, to: 9, die: 2, hit: false },
    ];
    const { container } = mount(s);
    expect(container.querySelector('.bg-dice.quad')).not.toBeNull();
    expect(screen.getAllByRole('img', { name: 'Die 2 (used)' })).toHaveLength(2);
  });

  it('when fewer dice can be used it says so', () => {
    const s = opened(5, 3);
    s.need = 1;
    const { container } = mount(s);
    expect(note(container)).toHaveTextContent('Only 1 die can be played. Pick a checker.');
    s.need = 0;
    s.left = [];
    const other = mount(s);
    expect(note(other.container)).toHaveTextContent('No legal move.');
  });

  it('only 2 dice of a double can be played', () => {
    const s = opened(5, 3);
    s.dice = [4, 4];
    s.left = [4, 4, 4, 4];
    s.need = 2;
    const { container } = mount(s);
    expect(note(container)).toHaveTextContent('Only 2 dice can be played. Pick a checker.');
  });

  it('enter from the bar first', () => {
    const s = opened(5, 3);
    s.bar = [2, 0];
    s.points[idx(0, 24)] = 0;
    s.start = { points: s.points.slice(), bar: [2, 0], off: [0, 0] };
    const { container } = mount(s);
    expect(note(container)).toHaveTextContent('Enter from the bar first.');
    const bar = screen.getByRole('button', { name: 'You on the bar: 2 — tap to enter' });
    expect(bar).toHaveClass('src', 'sel');
    expect(bar).toHaveTextContent('2');
    fireEvent.click(bar);
    expect(point(20)).toHaveAccessibleName(/move here with 5$/);
  });

  it('bearing off goes to the tray and plays a snap', async () => {
    const s = opened(5, 3);
    position(s, { 5: 7, 3: 2 }, { 24: 2 });
    s.off = [6, 13];
    s.start = { points: s.points.slice(), bar: [0, 0], off: [6, 13] };
    const { send, update, container } = mount(s);
    expect(point(5)).toHaveTextContent('7');
    fireEvent.click(point(5));
    const tray = screen.getByRole('button', { name: 'You borne off: 6 — bear off with 5' });
    expect(tray).toHaveClass('tgt');
    await act(async () => {
      fireEvent.click(tray);
    });
    expect(send).toHaveBeenCalledWith({ type: 'move', from: 5, die: 5 });
    expect(container.querySelector('.bg-point.sel')).toBeNull();
    act_(s, 'p1', { type: 'move', from: 5, die: 5 });
    update(s);
    expect(play).toHaveBeenCalledWith('snap');
    expect(screen.getByRole('button', { name: /^Bob borne off: 13/ })).toHaveTextContent('13');
  });
});

describe('Backgammon: rolling and the end', () => {
  it('after a turn: last dice faded, your roll; a pass is explained', () => {
    const s = opened(5, 3);
    act_(s, 'p1', { type: 'move', from: 24, die: 3 });
    act_(s, 'p1', { type: 'move', from: 13, die: 5 });
    act_(s, 'p1', { type: 'done' });
    const { send, container, unmount } = mount(s, 'p2');
    expect(note(container)).toHaveTextContent('Your roll.');
    expect(container.querySelector('.bg-dice.faded')).not.toBeNull();
    // Alice's last move is shown on Bob's board (in his numbering).
    expect(point(1)).toHaveClass('last-from');
    fireEvent.click(screen.getByRole('button', { name: 'Roll' }));
    expect(send).toHaveBeenCalledWith({ type: 'roll' });
    unmount();
    s.last = { seat: 1, kind: 'pass', dice: [6, 6], moves: [] };
    s.turn = 0;
    const other = mount(s, 'p1');
    expect(note(other.container)).toHaveTextContent('Bob rolled 6–6: no legal move. Your roll.');
    other.unmount();
    mount(s, 'p3');
    expect(screen.getAllByText('Bob rolled 6–6: no legal move. Alice to roll…')).toHaveLength(1);
  });

  it('announces wins by stake', () => {
    const s = opened(5, 3);
    s.phase = 'over';
    s.winner = 0;
    s.stake = 1;
    const { container, update } = mount(s);
    expect(note(container)).toHaveTextContent('You win the game (1 pt)');
    s.winner = 1;
    s.stake = 2;
    update(s);
    expect(note(container)).toHaveTextContent('Bob wins a gammon (2 pts)');
    s.stake = 3;
    update(s);
    expect(note(container)).toHaveTextContent('Bob wins a backgammon (3 pts)');
    s.winner = null;
    update(s);
    expect(note(container)).toHaveTextContent('Game over');
  });

  it('falls back to a default colour for players who left', () => {
    const s = opened(5, 3);
    mount(s, 'p1', []);
    expect(point(13)).toBeEnabled();
    expect(BAR).toBe(25);
  });
});
