import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, screen, fireEvent } from '@testing-library/react';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);
vi.mock('../sound.ts', async (orig) => ({ ...(await orig<typeof import('../sound.ts')>()), play: vi.fn() }));

import { ludo as L, BASE, HOME, type LudoAction, type LudoState } from '../../../shared/games/ludo.ts';
import { isError } from '../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../test/fakeNet.ts';
import { renderWithTheme } from '../test/render.tsx';
import { play } from '../sound.ts';
import { Ludo } from './Ludo.tsx';

const nameOf = (id: string) => ({ p1: 'Alice', p2: 'Bob', p3: 'Cara' })[id] ?? '?';
const die = (...vals: number[]) => {
  let i = 0;
  return () => (vals[i++ % vals.length] - 0.5) / 6;
};
const fresh = (players = ['p1', 'p2'], tokens = 4) => L.setup({ players, options: { tokens }, random: Math.random });

function act_(s: LudoState, who: string, a: LudoAction, random: () => number = Math.random) {
  const r = L.action(s, who, a, random, { hostId: 'p1' });
  if (isError(r)) throw new Error(r.error);
  return r.state;
}
const roll = (s: LudoState, who: string, v: number) => act_(s, who, { type: 'roll' }, die(v));
const clone = (s: LudoState): LudoState => structuredClone(s);

function mount(s: LudoState, me = 'p1', opts: { status?: 'playing' | 'ended'; scores?: Record<string, Record<string, number>> } = {}) {
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: LudoState) => {
    const view = L.view(st, me);
    const room = makeRoom({
      you: me,
      players: [makePlayer(1), makePlayer(2), makePlayer(3)],
      status: opts.status ?? 'playing',
      scores: opts.scores ?? {},
      game: { id: 'ludo', seats: st.seats, view, result: L.result(st) },
    });
    return <Ludo view={view} room={room} seats={st.seats} me={me} send={send} nameOf={nameOf} />;
  };
  const utils = renderWithTheme(ui(clone(s)));
  return { send, update: (st: LudoState) => utils.rerender(ui(clone(st))), ...utils };
}
const note = () => screen.getByRole('status');
const token = (re: RegExp | string) => screen.getByRole('button', { name: re });
const run = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const key = (k: string, target: EventTarget = window) => act(() => void target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })));
const reduced = (hover = false) =>
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (q: string) => ({ matches: q.includes('reduce') || (hover && q.includes('hover')), media: q, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList,
  );

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.mocked(play).mockClear();
});

describe('Ludo: rolling', () => {
  it('roll with the die, Space or Enter (not while typing or on a button)', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList,
    );
    const { send } = mount(fresh());
    expect(note()).toHaveTextContent('Your turn — roll the die');
    expect(screen.getByText('Tap the die')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(token('Roll the die'));
    });
    expect(send).toHaveBeenCalledWith({ type: 'roll' });
    await key(' ');
    await key('Enter');
    await key('a');
    await key(' ', token('Roll the die'));
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('mentions Space when there is a keyboard-ish pointer', () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (q: string) => ({ matches: q.includes('hover'), media: q, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList,
    );
    mount(fresh());
    expect(screen.getByText('Tap the die or press Space')).toBeInTheDocument();
  });

  it('a roll with no move tumbles the die and passes the turn', () => {
    vi.useFakeTimers();
    const s = fresh();
    const { update, container } = mount(s, 'p2');
    expect(note()).toHaveTextContent('Waiting for Alice to roll…');
    roll(s, 'p1', 3);
    update(s);
    expect(note()).toHaveTextContent('Alice rolls…');
    expect(container.querySelector('.lu-die.rolling')).not.toBeNull();
    run(100);
    expect(play).toHaveBeenCalledWith('click');
    run(1000);
    expect(note()).toHaveTextContent('Alice rolled 3 — no move');
    expect(token('Roll the die')).toBeEnabled();
  });

  it('a 6 with nothing to move rolls again; three 6s lose the turn', () => {
    const s = fresh();
    roll(s, 'p1', 6);
    s.tokens[0] = [HOME, HOME, HOME, 54];
    s.last = { ...s.last!, roll: 6 };
    const { unmount } = mount(s, 'p1');
    expect(note()).toHaveTextContent('You rolled a 6 — roll again');
    expect(note()).toHaveClass('hi');
    unmount();
    s.sixes = 2;
    roll(s, 'p1', 6);
    const mine = mount(s, 'p1');
    expect(note()).toHaveTextContent('Three 6s in a row — You lose the turn');
    mine.unmount();
    mount(s, 'p2');
    expect(note()).toHaveTextContent('Three 6s in a row — Alice loses the turn');
  });

  it('spectators see who is to roll', () => {
    mount(fresh(), 'p3');
    expect(note()).toHaveTextContent('Alice to roll');
    expect(screen.getByText('Spectating')).toBeInTheDocument();
  });

  it('the die keeps tumbling faces while it rolls', () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0.99);
    const s = fresh();
    const { update } = mount(s, 'p2');
    roll(s, 'p1', 2);
    update(s);
    run(140);
    expect(screen.getByRole('button', { name: 'Die shows 6' })).toBeInTheDocument();
  });
});

describe('Ludo: moving', () => {
  /** Alice has tokens out at 5 and 10 and rolled a 6: four choices. */
  function choosing() {
    const s = fresh();
    s.tokens[0] = [BASE, 5, 10, BASE];
    roll(s, 'p1', 6);
    expect(s.phase).toBe('move');
    return s;
  }

  it('pick a glowing token; hovering shows where it lands', async () => {
    const s = choosing();
    const { send, container } = mount(s, 'p1');
    expect(note()).toHaveTextContent('You rolled 6 — pick a glowing token');
    expect(screen.getByRole('button', { name: 'Die shows 6' })).toBeDisabled();
    const t2 = token('Your red token 2, 5 squares from start — move it');
    fireEvent.pointerEnter(t2);
    expect(container.querySelector('.lu-target')).not.toBeNull();
    // Leaving another token keeps it.
    fireEvent.pointerLeave(token(/^Your red token 3/));
    expect(container.querySelector('.lu-target')).not.toBeNull();
    fireEvent.pointerLeave(t2);
    expect(container.querySelector('.lu-target')).toBeNull();
    fireEvent.focus(t2);
    expect(container.querySelector('.lu-target')).not.toBeNull();
    fireEvent.blur(t2);
    expect(container.querySelector('.lu-target')).toBeNull();
    // Hovering a token that can't move does nothing.
    fireEvent.pointerEnter(token(/^Bob’s yellow token 1/));
    fireEvent.focus(token(/^Bob’s yellow token 1/));
    expect(container.querySelector('.lu-target')).toBeNull();
    let resolve!: (v: unknown) => void;
    send.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    await act(async () => {
      fireEvent.click(t2);
    });
    expect(send).toHaveBeenCalledWith({ type: 'move', token: 1 });
    expect(t2).toBeDisabled();
    await act(async () => resolve({ ok: true }));
  });

  it('the others see the choice being made, then the token hopping', () => {
    vi.useFakeTimers();
    const s = choosing();
    const { update, container } = mount(s, 'p2');
    expect(note()).toHaveTextContent('Alice rolled 6 and is choosing…');
    act_(s, 'p1', { type: 'move', token: 0 });
    update(s);
    expect(note()).toHaveTextContent('Alice moves…');
    expect(container.querySelector('.lu-token.hot')).not.toBeNull();
    run(2000);
    expect(play).toHaveBeenCalledWith('move');
    expect(container.querySelector('.lu-token.last')).not.toBeNull();
  });

  it('your own move: a 6 earns another roll', () => {
    vi.useFakeTimers();
    const s = choosing();
    const { update } = mount(s, 'p1');
    act_(s, 'p1', { type: 'move', token: 1 });
    update(s);
    expect(note()).toHaveTextContent('You move…');
    run(3000);
    expect(note()).toHaveTextContent('You rolled a 6 — roll again');
  });

  it('a capture sends the victim flying home, then earns a roll', () => {
    vi.useFakeTimers();
    const s = fresh();
    // Alice (red) at 3; Bob (yellow) sits on the loop square red reaches at 5 (yellow progress 31).
    s.tokens[0] = [3, BASE, BASE, BASE];
    s.tokens[1] = [31, BASE, BASE, BASE];
    const { update, container } = mount(s, 'p2');
    roll(s, 'p1', 2); // only one token can move: played automatically
    expect(s.last!.captures).toHaveLength(1);
    update(s);
    expect(note()).toHaveTextContent('Alice rolls…');
    run(1200);
    expect(container.querySelector('.lu-token.flying')).not.toBeNull();
    expect(note()).toHaveTextContent('Alice sent you back to the yard!');
    expect(play).toHaveBeenCalledWith('capture');
    run(2000);
    const mine = mount(s, 'p1');
    expect(mine.getAllByRole('status')[1]).toHaveTextContent('Capture! Roll again');
  });

  it('names the victims when watching someone else capture', () => {
    vi.useFakeTimers();
    const s = fresh(['p1', 'p2', 'p3']);
    s.tokens[0] = [3, BASE, BASE, BASE];
    s.tokens[2] = [31, BASE, BASE, BASE];
    s.tokens[1] = [44, BASE, BASE, BASE]; // green at 44 is also on that square
    const { update } = mount(s, 'p3');
    roll(s, 'p1', 2);
    update(s);
    run(1200);
    // Note: "You" stays capitalised mid-sentence when you are one of several victims.
    expect(note()).toHaveTextContent('Alice sent Bob & you back to the yard!');
  });

  it('bringing a token home snaps and earns a roll', () => {
    vi.useFakeTimers();
    const s = fresh();
    s.tokens[0] = [53, BASE, BASE, BASE];
    const { update } = mount(s, 'p1');
    roll(s, 'p1', 3);
    update(s);
    run(3000);
    expect(play).toHaveBeenCalledWith('snap');
    expect(note()).toHaveTextContent('Token home! Roll again');
    expect(screen.getByTitle('1 of 4 tokens home')).toBeInTheDocument();
  });

  it('stacked tokens fan out', () => {
    const s = fresh();
    s.tokens[0] = [5, 5, 52, BASE];
    const { container } = mount(s, 'p1');
    const stacked = [...container.querySelectorAll<HTMLElement>('.lu-token')].filter((t) => t.style.getPropertyValue('--sc') === '0.72');
    expect(stacked).toHaveLength(2);
    expect(token(/^Your red token 3, in the home column/)).toBeInTheDocument();
  });

  it('with reduced motion the result sounds right away', () => {
    reduced();
    const s = fresh();
    const { update } = mount(s, 'p1');
    roll(s, 'p1', 3);
    update(s);
    expect(play).toHaveBeenLastCalledWith('click');
    s.tokens[0] = [5, 9, BASE, BASE];
    s.turn = 0;
    roll(s, 'p1', 4);
    act_(s, 'p1', { type: 'move', token: 0 });
    update(s);
    expect(play).toHaveBeenLastCalledWith('move');
    s.turn = 0;
    s.tokens[0] = [53, BASE, BASE, BASE];
    roll(s, 'p1', 3);
    update(s);
    expect(play).toHaveBeenLastCalledWith('snap');
    s.turn = 0;
    s.tokens[0] = [3, BASE, BASE, BASE];
    s.tokens[1] = [31, BASE, BASE, BASE];
    roll(s, 'p1', 2);
    update(s);
    expect(play).toHaveBeenLastCalledWith('capture');
  });
});

describe('Ludo: the end and other tables', () => {
  it('announces the winner with room scores', () => {
    const s = fresh(['p1', 'p2'], 2);
    s.tokens[0] = [HOME, 55];
    roll(s, 'p1', 1);
    expect(s.winner).toBe(0);
    mount(s, 'p2', { scores: { ludo: { p1: 1 } } });
    expect(note()).toHaveTextContent('Alice got every token home!');
    expect(screen.getByTitle('Alice has won 1 in this room')).toHaveTextContent('🏆1');
    expect(screen.getByTitle('Bob has won 0 in this room')).toHaveTextContent('🏆0');
  });

  it('a game that ended early says so', () => {
    mount(fresh(['p1', 'p2', 'p3']), 'p2', { status: 'ended' });
    expect(note()).toHaveTextContent('Game over');
  });
});
