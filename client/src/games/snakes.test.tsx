import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);
vi.mock('../sound.ts', async (orig) => ({ ...(await orig<typeof import('../sound.ts')>()), play: vi.fn() }));

import { snakes as S, type SnakesState } from '../../../shared/games/snakes.ts';
import { isError } from '../../../shared/games/types.ts';
import type { Ack, PlayerPublic } from '../../../shared/protocol.ts';
import { play } from '../sound.ts';
import { makePlayer, makeRoom } from '../test/fakeNet.ts';
import { renderWithTheme } from '../test/render.tsx';
import { Snakes } from './Snakes.tsx';

const NAMES: Record<string, string> = { p1: 'Alice', p2: 'Bob', p3: 'Cara' };
const origMatchMedia = window.matchMedia;
const setReduced = (reduced: boolean) => {
  window.matchMedia = ((q: string) => ({ matches: reduced && q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
};

beforeEach(() => {
  vi.useFakeTimers();
  setReduced(false);
  vi.mocked(play).mockClear();
});
afterEach(() => {
  window.matchMedia = origMatchMedia;
  vi.useRealTimers();
});

function fresh(options: Record<string, string> = {}, players = ['p1', 'p2']): SnakesState {
  return S.setup({ players, options, random: () => 0.5 });
}
/** Roll exactly `n` for whoever's turn it is. */
function roll(s: SnakesState, n: number) {
  const r = S.action(s, s.seats[s.turn], { type: 'roll' }, () => (n - 1) / 6 + 0.01);
  if (isError(r)) throw new Error(r.error);
}

function mount(
  s: SnakesState,
  { me = 'p1', players = [makePlayer(1), makePlayer(2), makePlayer(3)], send = vi.fn((): Promise<Ack> => Promise.resolve({ ok: true })), nameOf = (id: string) => NAMES[id] ?? '?' } = {} as {
    me?: string;
    players?: PlayerPublic[];
    send?: (a: unknown) => Promise<Ack>;
    nameOf?: (id: string) => string;
  },
) {
  const ui = (st: SnakesState) => {
    const view = S.view(st, me);
    const room = makeRoom({ you: me, players, status: st.winner !== null ? 'ended' : 'playing', selectedGame: 'snakes' });
    return <Snakes view={structuredClone(view)} room={room} seats={st.seats} me={me} send={send} nameOf={nameOf} />;
  };
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: SnakesState) => utils.rerender(ui(st)), ...utils };
}
const note = () => screen.getByRole('status');
const rollBtn = () => screen.getByRole('button', { name: /🎲/ });
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const settle = () => wait(30_000);

describe('Snakes: rolling', () => {
  it('lets you roll on your turn by button or Space, showing a busy state while it is sent', async () => {
    const s = fresh();
    let resolve!: (a: Ack) => void;
    const send = vi.fn(() => new Promise<Ack>((r) => (resolve = r)));
    mount(s, { send });
    expect(note()).toHaveTextContent('Your turn — roll the die');
    expect(rollBtn()).toHaveTextContent('Roll');
    expect(rollBtn()).toHaveClass('ready');
    fireEvent.click(rollBtn());
    expect(send).toHaveBeenCalledWith({ type: 'roll' });
    expect(rollBtn()).toHaveTextContent('Rolling…');
    expect(rollBtn()).toBeDisabled();
    fireEvent.keyDown(window, { key: ' ' }); // already sending
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => resolve({ ok: true }));
    expect(rollBtn()).toHaveTextContent('Roll');

    fireEvent.keyDown(window, { key: ' ' });
    expect(send).toHaveBeenCalledTimes(2);
    await act(async () => resolve({ ok: true }));
  });

  it('ignores Space when typing, on buttons, held down, for other keys, or when it is not your turn', async () => {
    const s = fresh();
    const { send, update } = mount(s);
    const input = document.createElement('input');
    const div = document.createElement('div');
    Object.defineProperty(div, 'isContentEditable', { value: true });
    document.body.append(input, div);
    fireEvent.keyDown(input, { key: ' ' });
    fireEvent.keyDown(div, { key: ' ' });
    fireEvent.keyDown(rollBtn(), { key: ' ' });
    const ta = document.createElement('textarea');
    document.body.append(ta);
    fireEvent.keyDown(ta, { key: ' ' });
    fireEvent.keyDown(window, { key: ' ', repeat: true });
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(send).not.toHaveBeenCalled();
    roll(s, 2);
    update(s);
    await settle();
    fireEvent.keyDown(window, { key: ' ' });
    expect(send).not.toHaveBeenCalled();
    expect(note()).toHaveTextContent('Bob’s turn');
    expect(rollBtn()).toHaveTextContent('Bob’s turn');
    input.remove();
    div.remove();
    ta.remove();
  });

  it('shows spectators the game without a roll button', () => {
    mount(fresh(), { me: 'p3' });
    expect(screen.getByText('Spectating')).toBeInTheDocument();
    expect(note()).toHaveTextContent('Alice’s turn');
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('Snakes: move replay', () => {
  it('tumbles the die, walks square by square, then hands over (with a roll-again on a six)', async () => {
    const s = fresh();
    const { update } = mount(s);
    roll(s, 6); // 0 → 6, rolls again
    update(s);
    expect(note()).toHaveTextContent('You roll…');
    expect(screen.getByLabelText('Rolling')).toBeInTheDocument();
    expect(rollBtn()).toHaveTextContent('Wait…');
    expect(rollBtn()).toBeDisabled();
    await wait(500);
    expect(play).toHaveBeenCalledWith('click');
    expect(screen.getByLabelText('Rolled 6')).toBeInTheDocument();
    await wait(400);
    expect(note()).toHaveTextContent('You rolled 6');
    // The moving token hops, drawn last (on top).
    const tokens = document.querySelectorAll('.sl-token');
    expect(tokens[tokens.length - 1].querySelector('.sl-hop')).not.toBeNull();
    await settle();
    expect(play).toHaveBeenCalledWith('move');
    expect(note()).toHaveTextContent('You rolled a 6 — roll again!');
    expect(rollBtn()).toHaveTextContent('Roll');
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('6');
  });

  it('climbs ladders', async () => {
    const s = fresh();
    const { update, container } = mount(s);
    roll(s, 4); // 0 → 4, ladder to 14
    update(s);
    await wait(900 + 4 * 200 + 220);
    expect(note()).toHaveTextContent('A ladder! You climb to 14');
    expect(note()).toHaveClass('good');
    expect(play).toHaveBeenCalledWith('snap');
    await settle();
    expect(note()).toHaveTextContent('Bob’s turn');
    expect(container.querySelector('.sl-players li')).toHaveTextContent('14');
  });

  it('slides other players down snakes', async () => {
    const s = fresh();
    s.pos[1] = 12;
    s.turn = 1;
    const { update } = mount(s);
    roll(s, 4); // Bob 12 → 16, snake to 6
    update(s);
    expect(note()).toHaveTextContent('Bob rolls…');
    await wait(900);
    expect(note()).toHaveTextContent('Bob rolled 4');
    await wait(4 * 200 + 220);
    expect(note()).toHaveTextContent('Snake! Bob slides down to 6');
    expect(note()).toHaveClass('bad');
    expect(play).toHaveBeenCalledWith('capture');
    await settle();
    expect(note()).toHaveTextContent('Your turn — roll the die');
  });

  it('you slide too; others climb', async () => {
    const s = fresh({ six: 'no' });
    s.pos[0] = 12;
    const { update } = mount(s);
    roll(s, 4);
    update(s);
    await wait(900 + 800 + 220);
    expect(note()).toHaveTextContent('Snake! You slide down to 6');
    await settle();
    roll(s, 4); // Bob 0 → 4, ladder
    update(s);
    await wait(900 + 800 + 220);
    expect(note()).toHaveTextContent('A ladder! Bob climbs to 14');
    await settle();
  });

  it('explains blocked rolls with the exact-finish rule', async () => {
    const s = fresh({ finish: 'exact' });
    s.pos[0] = 97;
    const { update } = mount(s);
    roll(s, 5);
    update(s);
    await wait(900);
    expect(note()).toHaveTextContent('You rolled 5 — too far, need an exact roll');
    await settle();
    expect(note()).toHaveTextContent('You needed an exact roll. Bob’s turn');
    expect(screen.getByText(/Exact roll to finish/)).toBeInTheDocument();
  });

  it('explains bounces', async () => {
    const s = fresh({ finish: 'bounce' });
    s.pos[1] = 97;
    s.turn = 1;
    const { update } = mount(s);
    roll(s, 4); // 98, 99, 100, 99
    update(s);
    await settle();
    expect(note()).toHaveTextContent('Bob bounced back to 99. Your turn — roll the die');
    expect(screen.getByText(/Exact roll, bounce back/)).toBeInTheDocument();
  });

  it('announces the winner', async () => {
    const s = fresh();
    s.pos[0] = 97;
    const { update } = mount(s);
    roll(s, 3);
    update(s);
    await settle();
    expect(note()).toHaveTextContent('You reached 100! 🎉');
    expect(rollBtn()).toHaveTextContent('Game over');
    expect(document.querySelector('.sl')).toHaveClass('over');
    expect(document.querySelector('.sl-players li.won')).toHaveTextContent('Alice');
  });

  it('says when someone else rolled a six', async () => {
    const s = fresh();
    s.turn = 1;
    const { update } = mount(s);
    roll(s, 6);
    update(s);
    await settle();
    expect(note()).toHaveTextContent('Bob rolled a 6 and goes again');
  });

  it('skips the animation with reduced motion', async () => {
    setReduced(true);
    const s = fresh();
    s.pos[0] = 12;
    const { update } = mount(s);
    roll(s, 4); // snake
    update(s);
    expect(note()).toHaveTextContent('Bob’s turn');
    expect(play).toHaveBeenCalledWith('capture');
    await settle();
    roll(s, 4); // Bob: ladder
    update(s);
    expect(play).toHaveBeenCalledWith('snap');
    await settle();
    s.pos[0] = 20;
    roll(s, 2); // me: plain move
    update(s);
    expect(play).toHaveBeenCalledWith('move');
    await settle();
  });

  it('plays queued moves faster, and jumps straight to the present when too far behind', async () => {
    const s = fresh({ six: 'no' });
    const { update } = mount(s);
    roll(s, 2);
    roll(s, 3);
    roll(s, 2);
    update(s);
    await settle();
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('4');
    roll(s, 2);
    roll(s, 2);
    update(s);
    await settle();
    expect(screen.getAllByRole('listitem')[1]).toHaveTextContent('5');

    for (let i = 0; i < 30 && s.winner === null; i++) roll(s, 1);
    update(s);
    expect(screen.getByLabelText(`Rolled 1`)).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent(String(s.pos[0]));
  });

  it('starts over cleanly when the seats change (a new game)', async () => {
    const s = fresh({}, ['p1', 'p2', 'p3']);
    const { update } = mount(s);
    const next = fresh();
    roll(next, 2);
    update(next);
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('2');
    expect(note()).toHaveTextContent('Bob’s turn');
    await settle();
  });

  it('picks up a move that arrives mid-replay', async () => {
    const s = fresh({ six: 'no' });
    const { update } = mount(s);
    roll(s, 2);
    update(s);
    await wait(300);
    roll(s, 3);
    update(s);
    await settle();
    expect(screen.getAllByRole('listitem')[1]).toHaveTextContent('3');
  });

  it('stops replaying when unmounted', async () => {
    const s = fresh();
    s.pos[0] = 12;
    const a = mount(s);
    roll(s, 4);
    a.update(s);
    await wait(900 + 800 + 300); // mid-slide
    a.unmount();
    await settle();
    const b = fresh();
    const c = mount(b);
    roll(b, 4);
    c.update(b);
    await wait(100); // mid-tumble
    c.unmount();
    await settle();
    const d = fresh();
    const e = mount(d);
    roll(d, 6);
    e.update(d);
    await wait(900 + 300); // mid-walk
    e.unmount();
    await settle();
    expect(document.querySelector('.sl')).toBeNull();
  });
});

describe('Snakes: board and players', () => {
  it('shows a game in progress: last roll, fanned tokens on shared squares, away players and the board code', () => {
    const s = fresh({ board: 'random', seed: 'abc', six: 'no' }, ['p1', 'p2', 'p3']);
    s.pos = [10, 10, 10];
    roll(s, 1); // everyone else still on 10
    s.away = ['p2'];
    mount(s, { players: [makePlayer(1), makePlayer(2)] });
    expect(screen.getByLabelText('Rolled 1')).toBeInTheDocument();
    expect(screen.getByText(/Board code/)).toHaveTextContent('Board code abc');
    expect(screen.getByText(/Any roll reaches 100/)).not.toHaveTextContent('6 rolls again');
    expect(screen.getByText('Away players are rolled for automatically.')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')[1]).toHaveTextContent('Bob · away');
    expect(document.querySelectorAll('.sl-token.small')).toHaveLength(2);
    expect(screen.getAllByRole('listitem')[2].style.getPropertyValue('--pc')).toBe('var(--muted)');
  });

  it('fans three tokens on one square and hides tokens not on the board yet', () => {
    const s = fresh({}, ['p1', 'p2', 'p3']);
    s.pos = [5, 5, 5];
    mount(s);
    expect(document.querySelectorAll('.sl-token.small')).toHaveLength(3);
    expect(screen.getByText(/Classic board/)).toHaveTextContent('6 rolls again');
    const t = fresh();
    mount(t);
    expect(document.querySelectorAll('.sl-token.hidden').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('Start').length).toBeGreaterThanOrEqual(2);
  });

  it('uses "?" for initials of nameless players', () => {
    const s = fresh();
    mount(s, { nameOf: (id) => (id === 'p2' ? '' : ' ') });
    expect([...document.querySelectorAll('.sl-chip')].map((c) => c.textContent)).toEqual(['?', '?']);
  });
});
