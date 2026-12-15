import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, screen, fireEvent } from '@testing-library/react';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);

import { memory as M, type MemoryState } from '../../../shared/games/memory.ts';
import { isError } from '../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../test/fakeNet.ts';
import { renderWithTheme } from '../test/render.tsx';
import { Memory } from './Memory.tsx';

const nameOf = (id: string) => ({ p1: 'Alice', p2: 'Bob', p3: 'Cara' })[id] ?? '?';
function lcg(seed: number) {
  let x = seed >>> 0;
  return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
const fresh = (size = '4x4') => M.setup({ players: ['p1', 'p2'], options: { size, icons: 'animals' }, random: lcg(3) });

function flip(s: MemoryState, who: string, index: number) {
  const r = M.action(s, who, { type: 'flip', index }, Math.random, { hostId: 'p1' });
  if (isError(r)) throw new Error(r.error);
  return r.state;
}
/** Two cards with the same face, and one with another face. */
function pairOf(s: MemoryState, skip: number[] = []) {
  const a = s.faces.findIndex((_, i) => !skip.includes(i) && s.matchedBy[i] === null);
  const b = s.faces.findIndex((f, i) => i !== a && f === s.faces[a]);
  const c = s.faces.findIndex((f, i) => s.matchedBy[i] === null && f !== s.faces[a]);
  return { a, b, c };
}

function mount(s: MemoryState, me = 'p1') {
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: MemoryState) => {
    const view = M.view(st, me);
    const room = makeRoom({
      you: me,
      players: [makePlayer(1), makePlayer(3)],
      status: M.result(st) ? 'ended' : 'playing',
      game: { id: 'memory', seats: st.seats, view, result: M.result(st) },
    });
    return <Memory view={view} room={room} seats={st.seats} me={me} send={send} nameOf={nameOf} />;
  };
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: MemoryState) => utils.rerender(ui(st)), ...utils };
}
const card = (i: number) => screen.getAllByRole('button')[i];
const hint = (c: HTMLElement) => c.querySelector('.mem-hint')!;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Memory', () => {
  it('you flip one card, then another', () => {
    const s = fresh();
    const { send, update, container } = mount(s);
    expect(hint(container)).toHaveTextContent('Your turn: flip a card · 8 pairs left');
    expect(screen.getByRole('list')).toHaveTextContent('Alice(you)0');
    fireEvent.click(card(5));
    expect(send).toHaveBeenCalledWith({ type: 'flip', index: 5 });
    flip(s, 'p1', 5);
    update(s);
    expect(hint(container)).toHaveTextContent('Flip another card');
    expect(card(5)).toBeDisabled();
    expect(card(5)).toHaveAccessibleName(s.faces[5]);
    send.mockClear();
    fireEvent.click(card(5));
    expect(send).not.toHaveBeenCalled();
  });

  it('a pair is kept and its finder goes again', () => {
    const s = fresh();
    const { a, b } = pairOf(s);
    flip(s, 'p1', a);
    flip(s, 'p1', b);
    const { container, unmount } = mount(s, 'p1');
    expect(hint(container)).toHaveTextContent('A pair! Go again · 7 pairs left');
    expect(card(a)).toHaveClass('matched', 'fresh');
    expect(card(a)).toHaveAccessibleName(`${s.faces[a]}, found by Alice`);
    expect(screen.getByTitle('1 pair')).toBeInTheDocument();
    unmount();
    const other = mount(s, 'p2');
    expect(hint(other.container)).toHaveTextContent('Alice found a pair and goes again');
    expect(screen.getByTitle('0 pairs')).toBeInTheDocument();
  });

  it('a miss shows both cards, the next player may carry on, and the faces linger as they flip back', () => {
    vi.useFakeTimers();
    const s = fresh();
    const { a, c } = pairOf(s);
    flip(s, 'p1', a);
    flip(s, 'p1', c);
    const { container, update, send } = mount(s, 'p2');
    expect(hint(container)).toHaveTextContent('No match. Your turn: tap a card to carry on');
    expect(card(a)).toHaveClass('miss', 'flippable');
    fireEvent.click(card(a));
    expect(send).toHaveBeenCalledWith({ type: 'flip', index: a });

    const r = M.tick!(s, s.deadline! + 1, Math.random);
    if (isError(r)) throw new Error(r.error);
    update(s);
    expect(hint(container)).toHaveTextContent('Your turn: flip a card');
    expect(card(a)).toHaveAccessibleName(`Card ${a + 1}, face down`);
    expect(card(a).querySelector('.mem-front')).toHaveTextContent(s.faces[a]);
    act(() => void vi.advanceTimersByTime(700));
    expect(card(a).querySelector('.mem-front')).toBeEmptyDOMElement();
  });

  it('the player who missed waits for the next one', () => {
    const s = fresh();
    const { a, c } = pairOf(s);
    flip(s, 'p1', a);
    flip(s, 'p1', c);
    const { container } = mount(s, 'p1');
    expect(hint(container)).toHaveTextContent('No match. Bob is next');
    expect(card(0)).toBeDisabled();
  });

  it('spectators see who is choosing; one pair left is singular', () => {
    const s = fresh();
    for (let k = 0; k < 7; k++) {
      const { a, b } = pairOf(s);
      flip(s, 'p1', a);
      flip(s, 'p1', b);
    }
    s.streak = 0;
    s.turn = 1;
    const { container } = mount(s, 'p3');
    expect(hint(container)).toHaveTextContent('Bob is choosing… · 1 pair left');
  });

  it('a finished game has no hint', () => {
    const s = fresh();
    for (let k = 0; k < 8; k++) {
      const { a, b } = pairOf(s);
      flip(s, 'p1', a);
      flip(s, 'p1', b);
    }
    const { container } = mount(s, 'p1');
    expect(hint(container).textContent!.trim()).toBe('');
    expect(container.querySelector('.mem-player.active')).toBeNull();
  });

  it('fits the grid to the space: a tall area turns a wide grid on its side', () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(900);
    mount(fresh('4x6'));
    expect(screen.getByRole('grid').style.gridTemplateColumns).toMatch(/^repeat\(4, /);
  });

  it('a wide area keeps the long side across', () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1200);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
    mount(fresh('4x6'));
    expect(screen.getByRole('grid').style.gridTemplateColumns).toBe('repeat(6, 128px)');
  });
});
