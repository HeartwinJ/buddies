import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);
vi.mock('../sound.ts', () => ({ play: vi.fn() }));

import { mindmeld as M, type MeldAction, type MeldState, type MeldView } from '../../../shared/games/mindmeld.ts';
import { isError } from '../../../shared/games/types.ts';
import { play } from '../sound.ts';
import { makePlayer, makeRoom } from '../test/fakeNet.ts';
import { renderWithTheme } from '../test/render.tsx';
import { MindMeld } from './MindMeld.tsx';

const NAMES: Record<string, string> = { p1: 'Alice', p2: 'Bob', p3: 'Cara', p4: 'Dan', p5: 'Eve' };
const nameOf = (id: string) => NAMES[id] ?? '?';

function lcg(seed: number) {
  let x = seed >>> 0;
  return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
beforeEach(() => vi.mocked(play).mockClear());

function fresh(players = ['p1', 'p2', 'p3'], options: Record<string, string | number> = {}): MeldState {
  return M.setup({ players, options: { secs: 20, ...options }, random: lcg(5) });
}
function act_(s: MeldState, who: string, a: MeldAction) {
  const r = M.action(s, who, a, lcg(9), { hostId: 'p1' });
  if (isError(r)) throw new Error(r.error);
}
function tick(s: MeldState) {
  const r = M.tick!(s, s.deadline!, lcg(2));
  if (isError(r)) throw new Error(r.error);
}
const word = (s: MeldState, who: string, text: string) => act_(s, who, { type: 'word', text });

function mount(s: MeldState, me = 'p1', patch?: (v: MeldView) => MeldView) {
  const ps = [1, 2, 3, 4].map((i) => makePlayer(i));
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: MeldState) => {
    const raw = M.view(st, me);
    const view = patch ? patch(raw) : raw;
    const room = makeRoom({ you: me, hostId: 'p1', players: ps, status: 'playing', selectedGame: 'mindmeld', game: { id: 'mindmeld', seats: st.players, view, result: M.result(st) } });
    return <MindMeld view={view} room={room} seats={st.players} me={me} send={send} nameOf={nameOf} />;
  };
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: MeldState) => utils.rerender(ui(st)), ...utils };
}

describe('MindMeld: thinking', () => {
  it('round one: type any word, lock it in, see who has typed', async () => {
    const s = fresh();
    const { send, update, container } = mount(s, 'p1');
    expect(screen.getByText('Any word!')).toBeInTheDocument();
    expect(screen.getByText('0 of 3 typed')).toBeInTheDocument();
    expect(screen.getByLabelText('5 of 5 lives left')).toBeInTheDocument();
    expect(screen.getByLabelText('20 seconds left')).not.toHaveClass('urgent');
    expect(screen.getByText(/Type the first word/)).toBeInTheDocument();
    expect(container.querySelector('.mm-step.pending')).toHaveTextContent('…');
    const input = screen.getByRole('textbox', { name: 'Your word' });
    fireEvent.submit(input.closest('form')!);
    expect(send).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'apple' } });
    send.mockResolvedValueOnce({ ok: false });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Lock in' }));
    });
    expect(send).toHaveBeenCalledWith({ type: 'word', text: 'apple' });
    expect(input).toHaveValue('apple');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Lock in' }));
    });
    expect(input).toHaveValue('');
    word(s, 'p1', 'apple');
    word(s, 'p2', 'pear');
    update(s);
    expect(play).toHaveBeenCalledWith('move');
    expect(screen.getByText('apple', { selector: 'strong' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change' })).toBeInTheDocument();
    expect(input).toHaveAttribute('placeholder', 'Change your word');
    expect(container.querySelectorAll('.mm-word.hidden.in')).toHaveLength(2);
    const status = screen.getByLabelText('Who has typed');
    expect(within(status).getByText('You')).toBeInTheDocument();
    expect(within(status).getAllByLabelText('has typed')).toHaveLength(2);
    expect(within(status).getAllByLabelText('typing')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Give up' })).toBeInTheDocument();
  });

  it('spectators and late joiners watch; the clock goes urgent; unlimited lives', () => {
    const s = fresh(['p1', 'p2', 'p3'], { lives: 0 });
    M.playerJoined!(s, 'p5');
    const a = mount(s, 'p9', (v) => ({ ...v, deadline: Date.now() + 2000 }));
    expect(screen.getByText('Players are typing their words…')).toBeInTheDocument();
    expect(screen.getByLabelText('Unlimited lives')).toHaveTextContent('∞');
    expect(screen.getByLabelText('2 seconds left')).toHaveClass('urgent');
    expect(screen.getByText('Joining next round: Eve')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Give up' })).toBeNull();
    a.unmount();
    mount(s, 'p5');
    expect(screen.getByText(/You join the chain from the next round/)).toBeInTheDocument();
  });

  it('host gives up', () => {
    const s = fresh();
    const { send } = mount(s, 'p1');
    fireEvent.click(screen.getByRole('button', { name: 'Give up' }));
    expect(send).toHaveBeenCalledWith({ type: 'giveup' });
  });
});

describe('MindMeld: reveal', () => {
  it('a miss costs a life and shows the words to link; ready, skip and next round', () => {
    const s = fresh();
    word(s, 'p1', 'apple');
    word(s, 'p2', 'pear');
    const { send, update, container } = mount(s, 'p1');
    tick(s); // p3 typed nothing
    update(s);
    expect(play).toHaveBeenCalledWith('capture');
    expect(screen.getByText('So close…')).toBeInTheDocument();
    expect(screen.getByText('No meld — 4 lives left.')).toBeInTheDocument();
    expect(screen.getByText('Next round: find a word that links “apple” and “pear”.')).toBeInTheDocument();
    const step = container.querySelector('.mm-step.fresh')!;
    expect(step).toHaveTextContent('no word');
    expect(within(step as HTMLElement).getByLabelText('3 different words')).toBeInTheDocument();
    expect(container.querySelector('.mm-word.none')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next round' }));
    expect(send).toHaveBeenCalledWith({ type: 'ready', ready: true });
    fireEvent.click(screen.getByRole('button', { name: 'Start now' }));
    expect(send).toHaveBeenCalledWith({ type: 'skip' });
    act_(s, 'p1', { type: 'ready' });
    update(s);
    expect(screen.getByRole('button', { name: '✓ Ready' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('1 ready')).toBeInTheDocument();
    // Next round: connect the last words.
    tick(s);
    update(s);
    expect(screen.getByText('Find the link')).toBeInTheDocument();
    const link = container.querySelector('.mm-link')!;
    expect(link).toHaveTextContent('apple');
    expect(link).toHaveTextContent('pear');
    expect(link).toHaveTextContent('—');
  });

  it('one life left, no lives limit, nobody typed', () => {
    const s = fresh();
    s.lives = 2;
    word(s, 'p1', 'apple');
    word(s, 'p2', 'pear');
    word(s, 'p3', 'plum');
    const a = mount(s, 'p2');
    expect(screen.getByText('No meld — 1 life left.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start now' })).toBeNull();
    a.unmount();
    const u = fresh(['p1', 'p2'], { lives: 0 });
    tick(u);
    const b = mount(u, 'p1');
    expect(screen.getByText('No meld — try again.')).toBeInTheDocument();
    expect(screen.getByText('Next round: find a word that links the last words.')).toBeInTheDocument();
    b.unmount();
    mount(u, 'p9');
    expect(screen.getByText('No meld this round.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next round' })).toBeNull();
  });
});

describe('MindMeld: endings', () => {
  it('everyone types the same word: mind meld', () => {
    const s = fresh(['p1', 'p2']);
    word(s, 'p1', 'Apples');
    const { update, container } = mount(s, 'p2');
    word(s, 'p2', 'apple');
    update(s);
    expect(play).toHaveBeenCalledWith('snap');
    expect(screen.getAllByText('Mind meld!').length).toBe(2);
    expect(screen.getByText('You all thought the same word in round 1.')).toBeInTheDocument();
    expect(container.querySelector('.mm-step.synced .mm-meld-word')).toHaveTextContent('Apples');
    expect(screen.getByText('Melded in 1')).toBeInTheDocument();
    expect(screen.queryByText(/seconds left/)).toBeNull();
  });

  it('out of lives, gave up, not enough players', () => {
    const s = fresh(['p1', 'p2']);
    s.lives = 1;
    tick(s);
    const a = mount(s);
    expect(screen.getByText('Game over')).toBeInTheDocument();
    expect(screen.getByText('Out of lives.')).toBeInTheDocument();
    a.unmount();
    const g = fresh(['p1', 'p2']);
    act_(g, 'p1', { type: 'giveup' });
    const b = mount(g);
    expect(screen.getByText('The host called it a day.')).toBeInTheDocument();
    expect(screen.getByText('No words yet.')).toBeInTheDocument();
    b.unmount();
    const l = fresh(['p1', 'p2']);
    M.playerLeft!(l, 'p2');
    mount(l);
    expect(screen.getByText('Not enough players left to keep going.')).toBeInTheDocument();
  });
});

describe('MindMeld: pairs', () => {
  function pairs() {
    const s = fresh(['p1', 'p2', 'p3', 'p4'], { mode: 'pairs' });
    const mine = s.chains.find((c) => c.members.includes('p1'))!;
    const other = s.chains.find((c) => c !== mine)!;
    return { s, mine, other };
  }

  it('pairs are labelled; your pair melds while the other misses', () => {
    const { s, mine, other } = pairs();
    const { update, container } = mount(s, 'p1');
    expect(screen.getByRole('region', { name: `Pair ${s.chains.indexOf(mine) + 1}` })).toHaveClass('mine');
    expect(container.querySelector('.mm-chains')).toHaveClass('multi');
    for (const p of mine.members) word(s, p, 'sun');
    word(s, other.members[0], 'cat');
    word(s, other.members[1], 'dog');
    update(s);
    expect(screen.getByText('Melded!')).toBeInTheDocument();
    expect(screen.getByText('You melded! 🎉')).toBeInTheDocument();
    tick(s);
    update(s);
    expect(screen.getByText('Your pair melded — watch the others finish.')).toBeInTheDocument();
  });

  it('a spectator sees "A chain melded!"; the game ends when every pair melds', () => {
    const { s, mine, other } = pairs();
    for (const p of mine.members) word(s, p, 'sun');
    word(s, other.members[0], 'cat');
    word(s, other.members[1], 'dog');
    const a = mount(s, 'p9');
    expect(screen.getByText('A chain melded!')).toBeInTheDocument();
    a.unmount();
    tick(s);
    for (const p of other.members) word(s, p, 'pet');
    mount(s, 'p9');
    expect(screen.getByText(`Every pair melded by round ${s.round}.`)).toBeInTheDocument();
  });

  it('a pairs game that ends early counts the melded pairs', () => {
    const { s, mine, other } = pairs();
    for (const p of mine.members) word(s, p, 'sun');
    word(s, other.members[0], 'cat');
    word(s, other.members[1], 'dog');
    act_(s, 'p1', { type: 'giveup' });
    mount(s, other.members[0]);
    expect(screen.getByText('The host called it a day. 1 of 2 pairs melded.')).toBeInTheDocument();
  });

  it('a player missing from the room gets a neutral colour', () => {
    const s = fresh(['p1', 'p5']);
    const { container } = mount(s, 'p1');
    expect(container.querySelectorAll('.mm-member')).toHaveLength(2);
  });
});
