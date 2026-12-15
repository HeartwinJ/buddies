import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, screen, fireEvent } from '@testing-library/react';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);
vi.mock('../sound.ts', async (orig) => ({ ...(await orig<typeof import('../sound.ts')>()), play: vi.fn() }));

import { mancala as M, type MancalaState } from '../../../shared/games/mancala.ts';
import { isError } from '../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../test/fakeNet.ts';
import { renderWithTheme } from '../test/render.tsx';
import { play } from '../sound.ts';
import { Mancala } from './Mancala.tsx';

const nameOf = (id: string) => ({ p1: 'Alice', p2: 'Bob', p3: 'Cara' })[id] ?? '?';
const fresh = () => M.setup({ players: ['p1', 'p2'], options: { seeds: 4 }, random: Math.random });

function sow(s: MancalaState, who: string, pit: number) {
  const r = M.action(s, who, { type: 'sow', pit }, Math.random, { hostId: 'p1' });
  if (isError(r)) throw new Error(r.error);
  return r.state;
}
const clone = (s: MancalaState): MancalaState => structuredClone(s);

function mount(s: MancalaState, me = 'p1') {
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: MancalaState) => {
    const view = M.view(st, me);
    const room = makeRoom({
      you: me,
      players: [makePlayer(1), makePlayer(2), makePlayer(3)],
      status: 'playing',
      game: { id: 'mancala', seats: st.seats, view, result: M.result(st) },
    });
    return <Mancala view={view} room={room} seats={st.seats} me={me} send={send} nameOf={nameOf} />;
  };
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: MancalaState) => utils.rerender(ui(st)), ...utils };
}
const note = () => screen.getByRole('status');
const run = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Mancala', () => {
  it('your own pits on the bottom row are playable', () => {
    const { send, container } = mount(fresh());
    expect(note()).toHaveTextContent('Your move — pick one of your pits');
    expect(container.querySelectorAll('.mc-pit.playable')).toHaveLength(6);
    fireEvent.click(screen.getByRole('button', { name: 'Your pit 3: 4 seeds' }));
    expect(send).toHaveBeenCalledWith({ type: 'sow', pit: 2 });
    expect(screen.getByLabelText('Bob store: 0 seeds')).toBeInTheDocument();
  });

  it('replays a move seed by seed, then offers an extra turn', () => {
    vi.useFakeTimers();
    const s = fresh();
    const { update, container } = mount(clone(s));
    sow(s, 'p1', 2); // 4 seeds: 3, 4, 5, store → extra turn
    update(clone(s));
    expect(note()).toHaveTextContent('You sow…');
    expect(container.querySelector('.mc-pit.hot.sow')).not.toBeNull();
    expect(container.querySelectorAll('.mc-pit.playable')).toHaveLength(0);
    run(5000);
    expect(note()).toHaveTextContent('Last seed in the store — You go again!');
    expect(note()).toHaveClass('mc-note-hi');
    expect(container.querySelector('.mc-pit.picked')).toHaveAccessibleName('Your pit 3: 0 seeds');
  });

  it('the opponent watches the replay and sees who goes again', () => {
    vi.useFakeTimers();
    const s = fresh();
    const { update } = mount(clone(s), 'p2');
    expect(note()).toHaveTextContent('Alice is thinking…');
    sow(s, 'p1', 2);
    update(clone(s));
    expect(note()).toHaveTextContent('Alice sows…');
    run(5000);
    expect(note()).toHaveTextContent('Last seed in the store — Alice goes again!');
  });

  it('animates captures with a sound, then reports them', () => {
    vi.useFakeTimers();
    const s = fresh();
    s.pits = [2, 0, 1, 0, 0, 0, 0, 3, 3, 3, 3, 3, 3, 0];
    const { update, container } = mount(clone(s));
    sow(s, 'p1', 2);
    update(clone(s));
    run(700);
    expect(container.querySelector('.hot.capture')).not.toBeNull();
    expect(play).toHaveBeenCalledWith('capture');
    run(5000);
    expect(note()).toHaveTextContent('You captured 4!');
    expect(note()).not.toHaveTextContent('Your move');
  });

  it('the captured player is told it is their move', () => {
    const s = fresh();
    s.pits = [2, 0, 1, 0, 0, 0, 0, 3, 3, 3, 3, 3, 3, 0];
    sow(s, 'p1', 2);
    mount(s, 'p2');
    expect(note()).toHaveTextContent('Alice captured 4! Your move');
    expect(screen.getAllByRole('button', { name: /^Your pit/ })).toHaveLength(6);
  });

  it('sweeps the leftovers at the end of the game', () => {
    vi.useFakeTimers();
    const s = fresh();
    s.pits = [0, 0, 0, 0, 0, 1, 10, 1, 0, 0, 0, 0, 0, 12];
    const { update, container } = mount(clone(s), 'p3');
    expect(screen.getByText('Spectating')).toBeInTheDocument();
    sow(s, 'p1', 5);
    update(clone(s));
    run(700);
    expect(container.querySelectorAll('.mc-store.hot.sweep')).toHaveLength(2);
    run(5000);
    expect(note()).toHaveTextContent('One side is empty — leftover seeds go to their owner’s store. Final 13–11');
  });

  it('a finished game without a sweep shows the plain final score', () => {
    const s = fresh();
    s.over = true;
    s.pits = [0, 0, 0, 0, 0, 0, 20, 0, 0, 0, 0, 0, 0, 28];
    mount(s);
    expect(note()).toHaveTextContent('Final 20–28');
  });

  it('skips the replay with reduced motion and plays the capture sound right away', () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
    const s = fresh();
    s.pits = [2, 0, 1, 0, 0, 0, 0, 3, 3, 3, 3, 3, 3, 0];
    const { update } = mount(clone(s));
    vi.mocked(play).mockClear();
    sow(s, 'p1', 2);
    update(clone(s));
    expect(note()).toHaveTextContent('You captured 4!');
    expect(play).toHaveBeenCalledWith('capture');
  });
});
