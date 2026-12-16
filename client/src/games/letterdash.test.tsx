import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);

import { letterdash as L, LD_CATS, clock, type LetterDashAction, type LetterDashState } from '../../../shared/games/letterdash.ts';
import { isError } from '../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../test/fakeNet.ts';
import { renderWithTheme } from '../test/render.tsx';
import { LetterDash } from './LetterDash.tsx';

const NAMES: Record<string, string> = { p1: 'Alice', p2: 'Bob', p3: 'Cara', p4: 'Dan' };
const nameOf = (id: string) => NAMES[id] ?? '?';

function lcg(seed: number) {
  let x = seed >>> 0;
  return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
function fresh(players = ['p1', 'p2', 'p3'], options: Record<string, string | number> = {}): LetterDashState {
  return L.setup({ players, options, random: lcg(4) });
}
function act_(s: LetterDashState, who: string, a: LetterDashAction) {
  const r = L.action(s, who, a, lcg(9), { hostId: 'p1' });
  if (isError(r)) throw new Error(r.error);
  return r.state;
}
/** Advance past the current deadline. */
function tick(s: LetterDashState) {
  L.tick!(s, s.deadline!, lcg(3));
  return s;
}
function filling(players?: string[], options?: Record<string, string | number>) {
  return tick(fresh(players, options));
}
const word = (s: LetterDashState, w: string) => `${s.letter}${w}`;

function mount(s: LetterDashState, me = 'p1') {
  const ps = ['p1', 'p2', 'p3', 'p4'].map((_, i) => makePlayer(i + 1));
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: LetterDashState) => {
    const view = L.view(st, me);
    const room = makeRoom({
      you: me,
      players: ps,
      status: st.phase === 'over' ? 'ended' : 'playing',
      selectedGame: 'letterdash',
      game: { id: 'letterdash', seats: st.players, view, result: L.result(st) },
    });
    return <LetterDash view={view} room={room} seats={st.players} me={me} send={send} nameOf={nameOf} />;
  };
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: LetterDashState) => utils.rerender(ui(st)), ...utils };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('LetterDash: intro', () => {
  it('hides the letter and counts down while shuffling', () => {
    vi.useFakeTimers();
    const s = fresh();
    const { container } = mount(s);
    expect(screen.getByText('Drawing a letter…')).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Letter /)).toBeNull();
    expect(container.querySelector('.ld-intro')).toHaveTextContent(/Get ready… \d/);
    const shuffle = container.querySelector('.shuffling')!;
    act(() => vi.advanceTimersByTime(900));
    expect(shuffle.textContent).toMatch(/^[A-Z]$/);
    expect(screen.getByRole('list', { name: 'Scores' })).toHaveTextContent('Alice (you)');
  });

  it('with no deadline the countdown is blank', () => {
    const s = fresh();
    s.deadline = null;
    const { container } = mount(s);
    expect(container.querySelector('.ld-intro')).toHaveTextContent(/Get ready…\s*$/);
  });
});

describe('LetterDash: fill', () => {
  it('typing sends a debounced answer; blur flushes; warns about the wrong letter', () => {
    vi.useFakeTimers();
    const s = filling();
    s.deadline = Date.now() + 90_000;
    const { send } = mount(s);
    expect(screen.getByLabelText(`Letter ${s.letter}`)).toBeInTheDocument();
    expect(screen.getByText(`Everything starts with ${s.letter}`)).toBeInTheDocument();
    expect(screen.getByRole('timer', { name: /Writing time: 90 seconds left/ })).toHaveTextContent('1:30');
    const inputs = screen.getAllByRole('textbox');
    expect(inputs).toHaveLength(LD_CATS);
    fireEvent.change(inputs[0], { target: { value: word(s, 'ox') } });
    expect(send).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(400));
    expect(send).toHaveBeenCalledWith({ t: 'answer', i: 0, text: word(s, 'ox') });
    expect(inputs[0].closest('label')).toHaveClass('good');
    // Blur on an untouched field, or on one whose answer has already gone, does nothing.
    send.mockClear();
    fireEvent.blur(inputs[5]);
    fireEvent.blur(inputs[0]);
    expect(send).not.toHaveBeenCalled();
    // A wrong letter warns; blur flushes immediately.
    const other = s.letter === 'Q' ? 'B' : 'Q';
    fireEvent.change(inputs[1], { target: { value: `${other}uail` } });
    expect(screen.getByText(`Must start with ${s.letter}`)).toBeInTheDocument();
    expect(inputs[1]).toHaveAttribute('aria-invalid', 'true');
    fireEvent.blur(inputs[1]);
    expect(send).toHaveBeenCalledWith({ t: 'answer', i: 1, text: `${other}uail` });
    expect(screen.getByText(/2\/8 filled · 0\/2 others done/)).toBeInTheDocument();
  });

  it('Enter moves to the next field, and blurs on the last; other keys do nothing', () => {
    const s = filling();
    mount(s);
    const inputs = screen.getAllByRole('textbox');
    inputs[0].focus();
    fireEvent.keyDown(inputs[0], { key: 'a' });
    expect(document.activeElement).toBe(inputs[0]);
    fireEvent.keyDown(inputs[0], { key: 'Enter' });
    expect(document.activeElement).toBe(inputs[1]);
    inputs[LD_CATS - 1].focus();
    fireEvent.keyDown(inputs[LD_CATS - 1], { key: 'Enter' });
    expect(document.activeElement).not.toBe(inputs[LD_CATS - 1]);
  });

  it('Done submits every answer; then you can keep editing', async () => {
    vi.useFakeTimers();
    const s = filling();
    const { send, update } = mount(s);
    const inputs = screen.getAllByRole('textbox');
    fireEvent.change(inputs[2], { target: { value: word(s, 'ig') } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    });
    const answers = Array(LD_CATS).fill('');
    answers[2] = word(s, 'ig');
    expect(send).toHaveBeenCalledWith({ t: 'done', answers });
    // The pending debounce was cancelled.
    send.mockClear();
    act(() => vi.advanceTimersByTime(1000));
    expect(send).not.toHaveBeenCalled();
    act_(s, 'p1', { t: 'done', answers });
    update(s);
    expect(screen.getByText(/Locked in/)).toBeInTheDocument();
    expect(screen.getAllByRole('textbox')[0]).toBeDisabled();
    expect(screen.getByRole('list', { name: 'Scores' })).toHaveTextContent('✓ done');
    expect(screen.getByRole('list', { name: 'Scores' })).toHaveTextContent('writing');
    // Submitting the (disabled) form again does nothing.
    fireEvent.submit(container(screen.getByRole('button', { name: 'Keep editing' })));
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(send).toHaveBeenCalledWith({ t: 'edit' });
  });

  it('remembers your answers from the view and unmount clears pending timers', () => {
    vi.useFakeTimers();
    const s = filling();
    act_(s, 'p1', { t: 'answer', i: 0, text: word(s, 'og') });
    const { send, unmount } = mount(s);
    expect(screen.getAllByRole('textbox')[0]).toHaveValue(word(s, 'og'));
    fireEvent.change(screen.getAllByRole('textbox')[1], { target: { value: 'x' } });
    unmount();
    act(() => vi.advanceTimersByTime(1000));
    expect(send).not.toHaveBeenCalled();
  });

  it('spectators see the letter and categories but no fields', () => {
    const s = filling();
    const { container } = mount(s, 'p4');
    expect(screen.getByText('Players are writing…')).toBeInTheDocument();
    expect(screen.getByText('You’re watching this game.')).toBeInTheDocument();
    expect(container.querySelectorAll('.ld-catlist li')).toHaveLength(LD_CATS);
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('late joiners wait for the next round', () => {
    const s = filling();
    L.playerJoined!(s, 'p4');
    mount(s, 'p4');
    expect(screen.getByText(/You joined mid-round/)).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Scores' })).toHaveTextContent('next round');
  });

  it('the clock goes urgent under ten seconds and shows plain seconds', () => {
    const s = filling();
    s.deadline = Date.now() + 5000;
    mount(s);
    const timer = screen.getByRole('timer');
    expect(timer).toHaveClass('urgent');
    expect(timer).toHaveTextContent(/^5$/);
  });

  it('with no deadline there is no clock', () => {
    const s = filling();
    s.deadline = null;
    mount(s);
    expect(screen.queryByRole('timer')).toBeNull();
  });
});

function container(el: HTMLElement) {
  return el.closest('form')!;
}

function reviewing(options?: Record<string, string | number>) {
  const s = filling(['p1', 'p2', 'p3'], options);
  const other = s.letter === 'Q' ? 'B' : 'Q';
  const a = (xs: string[]) => [...xs, ...Array(LD_CATS - xs.length).fill('')];
  act_(s, 'p1', { t: 'done', answers: a([word(s, 'ox'), word(s, 'at'), `${other}uail`, `${s.letter}ig ${s.letter}ear`]) });
  act_(s, 'p2', { t: 'done', answers: a([word(s, 'ox').toUpperCase(), word(s, 'og'), '', word(s, 'ee')]) });
  act_(s, 'p3', { t: 'done', answers: a([word(s, 'ish'), word(s, 'rog')]) });
  return s;
}

describe('LetterDash: review', () => {
  it('shows every answer with verdicts; you can vote against others', () => {
    const s = reviewing({ bonus: 'on' });
    expect(s.phase).toBe('review');
    const { send, update } = mount(s);
    expect(screen.getByText('Review the answers')).toBeInTheDocument();
    expect(screen.getByText(/2 votes throw one out/)).toHaveTextContent('Every word starting with the letter = 2 points.');
    expect(screen.getByRole('timer', { name: /Review time/ })).toBeInTheDocument();
    const cat0 = screen.getByRole('region', { name: s.categories[0] });
    expect(within(cat0).getAllByText('Same answer')).toHaveLength(2);
    const cat2 = screen.getByRole('region', { name: s.categories[2] });
    expect(within(cat2).getByText('Wrong letter')).toBeInTheDocument();
    expect(within(cat2).getAllByText('—')).toHaveLength(2);
    expect(within(screen.getByRole('region', { name: s.categories[3] })).getByText('Bonus')).toBeInTheDocument();
    expect(within(cat0).getByText('You')).toBeInTheDocument();
    // Can't vote on your own answer or on blanks.
    expect(within(cat2).queryAllByRole('button')).toHaveLength(0);
    const btn = within(screen.getByRole('region', { name: s.categories[1] })).getByRole('button', { name: `Vote to reject “${word(s, 'og')}” by Bob` });
    fireEvent.click(btn);
    expect(send).toHaveBeenCalledWith({ t: 'vote', c: 1, target: 'p2', reject: true });
    act_(s, 'p1', { t: 'vote', c: 1, target: 'p2', reject: true });
    update(s);
    const on = screen.getByRole('button', { name: `Take back your vote against “${word(s, 'og')}” by Bob` });
    expect(on).toHaveAttribute('aria-pressed', 'true');
    expect(on).toHaveTextContent('1');
    fireEvent.click(on);
    expect(send).toHaveBeenLastCalledWith({ t: 'vote', c: 1, target: 'p2', reject: false });
    fireEvent.click(screen.getByRole('button', { name: 'Looks good' }));
    expect(send).toHaveBeenLastCalledWith({ t: 'ready' });
    act_(s, 'p1', { t: 'ready' });
    update(s);
    expect(screen.getByRole('button', { name: 'Waiting for others…' })).toBeDisabled();
    expect(screen.getByText('1/3 ready')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Scores' })).toHaveTextContent('✓ ready');
  });

  it('a rejected answer is marked and spectators only see the vote counts', () => {
    const s = reviewing();
    act_(s, 'p1', { t: 'vote', c: 1, target: 'p2', reject: true });
    act_(s, 'p3', { t: 'vote', c: 1, target: 'p2', reject: true });
    const { container } = mount(s, 'p4');
    expect(screen.getByText(/2 votes throw one out\. Matching answers score nothing\.$/)).toBeInTheDocument();
    expect(screen.getByText('Rejected')).toBeInTheDocument();
    expect(container.querySelector('.ld-vote-count')).toHaveTextContent('👎2');
    expect(screen.queryByRole('button', { name: 'Looks good' })).toBeNull();
  });

  it('two players need one vote', () => {
    const s = filling(['p1', 'p2']);
    act_(s, 'p1', { t: 'done' });
    act_(s, 'p2', { t: 'done' });
    mount(s);
    expect(screen.getByText(/1 vote throws one out/)).toBeInTheDocument();
  });
});

describe('LetterDash: results and game over', () => {
  it('round scores show the points gained and a next-round button', () => {
    const s = reviewing();
    for (const p of s.players) act_(s, p, { t: 'ready' });
    expect(s.phase).toBe('results');
    const { send } = mount(s);
    expect(screen.getByText('Round scores')).toBeInTheDocument();
    expect(screen.getByRole('timer', { name: /Next round/ })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Scores' }).querySelectorAll('.ld-plus')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'Next round' }));
    expect(send).toHaveBeenCalledWith({ t: 'ready' });
  });

  it('the last round ends the game with final scores', () => {
    const s = reviewing({ rounds: 2 });
    s.round = 2;
    for (const p of s.players) act_(s, p, { t: 'ready' });
    expect(s.phase).toBe('over');
    const { container } = mount(s);
    expect(screen.getByText('Final scores')).toBeInTheDocument();
    expect(container.querySelector('.ld')).toHaveClass('over');
    expect(screen.queryByRole('button', { name: /Next round|Looks good/ })).toBeNull();
    expect(screen.queryByText('You’re watching this game.')).toBeNull();
    expect(screen.queryByRole('timer')).toBeNull();
  });

  it('game over before any round is revealed shows only scores', () => {
    const s = fresh(['p1', 'p2']);
    s.phase = 'over';
    s.categories = [];
    const { container } = mount(s, 'p3');
    expect(container.querySelector('.ld-review')).toBeNull();
  });
});

describe('LetterDash: colours', () => {
  it('falls back for players not in the room', () => {
    const s = filling(['p1', 'p5']);
    act_(s, 'p1', { t: 'done' });
    act_(s, 'p5', { t: 'done' });
    const { container } = mount(s);
    expect((container.querySelectorAll('.ld-score')[1] as HTMLElement).style.getPropertyValue('--pc')).toBe('var(--text-3)');
    expect(clock).toBeDefined();
  });
});
