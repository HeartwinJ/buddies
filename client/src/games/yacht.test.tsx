import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, screen, fireEvent } from '@testing-library/react';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);
vi.mock('../sound.ts', async (orig) => ({ ...(await orig<typeof import('../sound.ts')>()), play: vi.fn() }));

import { yacht as Y, CATEGORIES, type YachtAction, type YachtState } from '../../../shared/games/yacht.ts';
import { isError } from '../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../test/fakeNet.ts';
import { renderWithTheme } from '../test/render.tsx';
import { play } from '../sound.ts';
import { Yacht } from './Yacht.tsx';

const nameOf = (id: string) => ({ p1: 'Alice', p2: 'Bob', p3: 'Cara' })[id] ?? '?';
function lcg(seed: number) {
  let x = seed >>> 0;
  return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
const rng = lcg(11);
const fresh = (players = ['p1', 'p2']) => Y.setup({ players, options: {}, random: rng });

function act_(s: YachtState, who: string, a: YachtAction) {
  const r = Y.action(s, who, a, rng, { hostId: 'p1' });
  if (isError(r)) throw new Error(r.error);
  return r.state;
}
const clone = (s: YachtState): YachtState => structuredClone(s);

function mount(s: YachtState, me = 'p1', players = [makePlayer(1), makePlayer(2), makePlayer(3)]) {
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: YachtState) => {
    const view = Y.view(st, me);
    const room = makeRoom({
      you: me,
      players,
      status: 'playing',
      game: { id: 'yacht', seats: st.seats, view, result: Y.result(st) },
    });
    return <Yacht view={view} room={room} seats={st.seats} me={me} send={send} nameOf={nameOf} />;
  };
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: YachtState) => utils.rerender(ui(clone(st))), ...utils };
}
const die = (n: number) => screen.getByRole('button', { name: new RegExp(`^Die ${n}:`) });
const note = (c: HTMLElement) => c.querySelector('.ya-note')!;
const key = (k: string, target: EventTarget = window) => act(() => void target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })));

afterEach(() => vi.clearAllMocks());

describe('Yacht', () => {
  it('your turn starts with a roll (button, Space or Enter)', async () => {
    const { send, container } = mount(fresh());
    expect(note(container)).toHaveTextContent('Your turn — roll the dice.');
    expect(screen.getByText('Round 1 / 13')).toBeInTheDocument();
    expect(die(1)).toHaveAccessibleName('Die 1: not rolled');
    expect(die(1)).toBeDisabled();
    expect(container.querySelectorAll('.ya-pick, .ya-preview')).toHaveLength(0);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Roll' }));
    });
    expect(send).toHaveBeenLastCalledWith({ type: 'roll' });
    await key(' ');
    await key('Enter');
    expect(send).toHaveBeenCalledTimes(3);
    // Other keys, and keys typed on a button or in a field, do nothing.
    await key('x');
    await key(' ', screen.getByRole('button', { name: 'Roll' }));
    const input = document.createElement('input');
    document.body.appendChild(input);
    await key('Enter', input);
    input.remove();
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('ignores another roll while one is in flight', async () => {
    const { send } = mount(fresh());
    let resolve!: (v: unknown) => void;
    send.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    await key(' ');
    expect(screen.getByRole('button', { name: 'Roll' })).toBeDisabled();
    await key(' ');
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => resolve({ ok: true }));
    expect(screen.getByRole('button', { name: 'Roll' })).not.toBeDisabled();
  });

  it('after a roll: hold dice, roll again, or score a box', async () => {
    const s = fresh();
    const { send, update, container } = mount(s);
    act_(s, 'p1', { type: 'roll' });
    update(s);
    expect(play).toHaveBeenCalledWith('click');
    expect(container.querySelectorAll('.ya-die.roll')).toHaveLength(5);
    expect(note(container)).toHaveTextContent('Tap dice to hold them, roll again, or pick a box to score.');
    expect(screen.getByRole('button', { name: 'Roll again (2 left)' })).toBeEnabled();
    expect(die(1)).toHaveAccessibleName(`Die 1: ${s.dice[0]} — tap to hold`);
    await act(async () => {
      fireEvent.click(die(1));
    });
    expect(send).toHaveBeenLastCalledWith({ type: 'hold', index: 0 });
    act_(s, 'p1', { type: 'hold', index: 0 });
    update(s);
    expect(die(1)).toHaveAccessibleName(`Die 1: ${s.dice[0]}, held — tap to release`);
    expect(die(1)).toHaveTextContent('Held');
    act_(s, 'p1', { type: 'roll' });
    update(s);
    expect(die(1)).not.toHaveClass('roll');
    const pick = screen.getAllByRole('button', { name: /^Score \d+ in Chance$/ })[0];
    await act(async () => {
      fireEvent.click(pick);
    });
    expect(send).toHaveBeenLastCalledWith({ type: 'score', category: 'chance' });
  });

  it('with no rolls left the dice are locked and you must score', () => {
    const s = fresh();
    for (let i = 0; i < 3; i++) act_(s, 'p1', { type: 'roll' });
    const { container } = mount(s);
    expect(note(container)).toHaveTextContent('No rolls left — pick a box to score.');
    expect(die(1)).toBeDisabled();
    expect(screen.getByRole('button', { name: /^Roll again \(0 left\)/ })).toBeDisabled();
  });

  it('the others watch the roll and the score', () => {
    const s = fresh();
    const { container, update } = mount(s, 'p2');
    expect(note(container)).toHaveTextContent('Alice is up next…');
    expect(screen.queryByRole('button', { name: /^Roll/ })).toBeNull();
    act_(s, 'p1', { type: 'roll' });
    update(s);
    expect(note(container)).toHaveTextContent('Alice is rolling…');
    expect(container.querySelectorAll('.ya-preview').length).toBeGreaterThan(0);
    s.dice = [1, 1, 2, 3, 3];
    act_(s, 'p1', { type: 'score', category: 'sixes' });
    update(s);
    expect(play).toHaveBeenCalledWith('snap');
    expect(container.querySelector('.ya-last')).toHaveTextContent('Alice scored 0 in Sixes');
    expect(container.querySelector('.ya-val.fresh.zero')).toHaveTextContent('0');
    expect(container.querySelector('.ya-lastrow')).not.toBeNull();
    expect(screen.getByText('Your turn')).toBeInTheDocument();
  });

  it('says when time ran out and a box was filled for you', () => {
    const s = fresh();
    const r = Y.turnTimer!.timeout(s, 'p1', rng);
    if (isError(r)) throw new Error(r.error);
    const { container } = mount(s, 'p1', []);
    expect(container.querySelector('.ya-last')).toHaveTextContent(/^You scored \d+ in .+ \(time ran out\)$/);
    expect(screen.getByText('Bob’s turn')).toBeInTheDocument();
  });

  it('shows the final scores, the winner, the bonus and players who left', () => {
    const s = fresh(['p1', 'p2', 'p3']);
    s.cards[0] = Object.fromEntries(CATEGORIES.map((k) => [k, 10]));
    s.cards[0].ones = 3;
    s.cards[0].twos = 6;
    s.cards[0].threes = 9;
    s.cards[0].fours = 12;
    s.cards[0].fives = 15;
    s.cards[0].sixes = 18;
    s.cards[1] = Object.fromEntries(CATEGORIES.map((k) => [k, 1]));
    s.gone[2] = true;
    s.over = true;
    const { container } = mount(s, 'p3');
    expect(note(container)).toHaveTextContent('Final scores');
    expect(container.querySelector('.ya-player.winner')).toHaveTextContent('Alice');
    expect(container.querySelector('.ya-player.gone')).toHaveTextContent('You');
    expect(container.querySelector('.ya-bonus.got')).toHaveTextContent('+35');
    expect(container.querySelector('.ya-rolls')).toHaveClass('ya-hide');
    expect(container.querySelector('.ya-turn')).toBeNull();
  });
});
