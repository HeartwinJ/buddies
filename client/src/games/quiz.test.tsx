import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);
vi.mock('../sound.ts', () => ({ play: vi.fn() }));

import { quiz as Q, quizBank, setQuizBank, type QuizQuestion, type QuizState, type QuizView } from '../../../shared/games/quiz.ts';
import { isError } from '../../../shared/games/types.ts';
import { play } from '../sound.ts';
import { makePlayer, makeRoom } from '../test/fakeNet.ts';
import { renderWithTheme } from '../test/render.tsx';
import { Quiz } from './Quiz.tsx';
import type { PlayerPublic } from '../../../shared/protocol.ts';

const BANK: QuizQuestion[] = [
  { id: 'q1', category: 'science', difficulty: 'hard', text: 'Which is first?', options: ['Alpha', 'Beta', 'Gamma', 'Delta'], answer: 0 },
  { id: 'q2', category: 'science', difficulty: 'easy', text: 'The sky is blue?', options: ['True', 'False'], answer: 0 },
  { id: 'q3', category: 'science', difficulty: 'easy', text: 'Pick Z', options: ['X', 'Y', 'Z'], answer: 2 },
];
let saved: QuizQuestion[];
beforeAll(() => {
  saved = quizBank();
  setQuizBank(BANK);
});
afterAll(() => setQuizBank(saved));
beforeEach(() => vi.mocked(play).mockClear());

function lcg(seed: number) {
  let x = seed >>> 0;
  return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
const ids = (n: number) => Array.from({ length: n }, (_, i) => `p${i + 1}`);
function fresh(n = 3, options: Record<string, string | number> = {}): QuizState {
  return Q.setup({ players: ids(n), options: { time: 10, ...options }, random: lcg(3) });
}
function tick(s: QuizState) {
  const r = Q.tick!(s, Math.max(Date.now(), s.deadline ?? 0), lcg(1));
  if (isError(r)) throw new Error(r.error);
}
function act_(s: QuizState, who: string, a: Parameters<typeof Q.action>[2]) {
  const r = Q.action(s, who, a, lcg(9), { hostId: 'p1' });
  if (isError(r)) throw new Error(r.error);
}
/** intro → ready → question */
function toQuestion(s: QuizState) {
  while (s.phase !== 'question') tick(s);
  return s;
}
const answerOf = (s: QuizState) => s.questions[s.index].answer;
const wrongOf = (s: QuizState) => (answerOf(s) + 1) % s.questions[s.index].options.length;

function mount(s: QuizState, me = 'p1', opts: { players?: PlayerPublic[]; patch?: (v: QuizView) => QuizView } = {}) {
  const n = Object.keys(s.players).length;
  const ps = opts.players ?? Array.from({ length: n + 1 }, (_, i) => makePlayer(i + 1));
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: QuizState) => {
    const raw = Q.view(st, me);
    const view = opts.patch ? opts.patch(raw) : raw;
    const room = makeRoom({ you: me, hostId: 'p1', players: ps, status: 'playing', selectedGame: 'quiz', game: { id: 'quiz', seats: Object.keys(st.players), view, result: Q.result(st) } });
    return <Quiz view={view} room={room} seats={Object.keys(st.players)} me={me} send={send} nameOf={(id) => id} />;
  };
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: QuizState) => utils.rerender(ui(st)), ...utils };
}
const tile = (letter: string) => within(screen.getByRole('group', { name: 'Answers' })).getByRole('button', { name: new RegExp(`^${letter}:`) });

describe('Quiz: get ready', () => {
  it('intro shows get ready, the topped-up notice, and spectators are told they are watching', () => {
    const s = fresh(2, { category: 'film' });
    expect(s.notice).toBeTruthy();
    mount(s, 'p9');
    expect(screen.getByText('Get ready…')).toBeInTheDocument();
    expect(screen.getByText(s.notice!)).toBeInTheDocument();
    expect(screen.getByText('You’re watching this game.')).toBeInTheDocument();
  });

  it('ready shows the category, difficulty and a countdown', () => {
    const s = fresh(2);
    tick(s);
    expect(s.phase).toBe('ready');
    const { container } = mount(s);
    expect(container.querySelector('.qz-ready-count')).toHaveTextContent('3');
    expect(container.querySelector('.qz-chip')).toHaveTextContent('Science & nature');
    expect(container.querySelector('.qz-diff')).toHaveTextContent(s.questions[0].difficulty === 'hard' ? 'Hard' : 'Easy');
    expect(screen.queryByText('You’re watching this game.')).toBeNull();
  });

  it('later rounds remind you of your score and streak', () => {
    const s = toQuestion(fresh(2));
    act_(s, 'p1', { type: 'answer', choice: answerOf(s) });
    s.players.p1.streak = 1;
    tick(s); // reveal
    tick(s); // ready for q2
    expect(s.phase).toBe('ready');
    mount(s);
    expect(screen.getByText(/You have/)).toHaveTextContent(`You have ${s.players.p1.score.toLocaleString('en-US')} points · 🔥 2 in a row`);
  });

  it('unknown categories fall back to the id', () => {
    const s = fresh(2);
    tick(s);
    mount(s, 'p1', { patch: (v) => ({ ...v, question: { ...v.question!, category: 'weird' as never, difficulty: undefined as never } }) });
    expect(document.querySelector('.qz-chip')).toHaveTextContent('weird');
    expect(document.querySelector('.qz-diff')).toBeNull();
  });
});

describe('Quiz: question', () => {
  it('plays a chime, shows the timer, picks an answer optimistically', async () => {
    const s = fresh(2);
    tick(s);
    const { send, update } = mount(s);
    toQuestion(s);
    update(s);
    expect(play).toHaveBeenCalledWith('turn');
    expect(screen.getByText(s.questions[0].text)).toBeInTheDocument();
    expect(screen.getByRole('timer')).toHaveAccessibleName('13 seconds left');
    expect(screen.getByText('Pick an answer')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(tile('B'));
    });
    expect(play).toHaveBeenCalledWith('click');
    expect(send).toHaveBeenCalledWith({ type: 'answer', choice: 1 });
    expect(tile('B')).toHaveAttribute('aria-pressed', 'true');
    expect(tile('A')).toHaveClass('dim');
    expect(tile('A')).toBeDisabled();
    expect(screen.getByText('Answer locked in. Waiting for 2 more…')).toBeInTheDocument();
    fireEvent.click(tile('A'));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('a rejected answer unlocks the tiles again', async () => {
    const s = toQuestion(fresh(2));
    const { send } = mount(s);
    send.mockResolvedValueOnce({ ok: false });
    await act(async () => {
      fireEvent.click(tile('A'));
    });
    expect(tile('A')).not.toBeDisabled();
    expect(screen.getByText('Pick an answer')).toBeInTheDocument();
  });

  it('once everyone answered, the status says so and avatars are ticked', () => {
    const s = toQuestion(fresh(2));
    act_(s, 'p1', { type: 'answer', choice: 0 });
    act_(s, 'p2', { type: 'answer', choice: 0 });
    const { container } = mount(s);
    expect(screen.getByText('Answer locked in!')).toBeInTheDocument();
    expect(container.querySelectorAll('.qz-av-done')).toHaveLength(2);
    expect(screen.getByTitle('Bob has answered')).toBeInTheDocument();
  });

  it('spectators watch, late joiners wait for the next question, low timers glow', () => {
    const s = toQuestion(fresh(2));
    const spec = mount(s, 'p9', { patch: (v) => ({ ...v, deadline: Date.now() + 3000 }) });
    expect(screen.getByText('You’re watching')).toBeInTheDocument();
    expect(screen.getByRole('timer')).toHaveClass('low');
    expect(tile('A')).toBeDisabled();
    spec.unmount();
    Q.playerJoined!(s, 'p3');
    mount(s, 'p3');
    expect(screen.getByText('You joined mid-question: you can answer from the next one')).toBeInTheDocument();
    fireEvent.click(tile('A'));
  });

  it('players missing from the room show as "?"', () => {
    const s = toQuestion(fresh(2));
    mount(s, 'p1', { players: [makePlayer(1)] });
    expect(screen.getByLabelText('?')).toHaveClass('away');
  });
});

describe('Quiz: reveal', () => {
  it('a right answer cheers, shows streak and bonus; the leaderboard moves', () => {
    const s = toQuestion(fresh(3));
    const { update, container, send } = mount(s);
    act_(s, 'p1', { type: 'answer', choice: answerOf(s) });
    act_(s, 'p2', { type: 'answer', choice: wrongOf(s) });
    s.players.p2.score = 600;
    s.players.p1.streak = 2;
    tick(s);
    expect(s.phase).toBe('reveal');
    update(s);
    expect(play).toHaveBeenCalledWith('capture');
    const pts = s.last!.points.p1;
    expect(screen.getByRole('status')).toHaveTextContent(`Correct! +${pts}`);
    expect(screen.getByRole('status')).toHaveTextContent('🔥 3 in a row');
    expect(screen.getByRole('status')).toHaveTextContent('(+100 streak bonus)');
    expect(screen.getByText(/^Answer:/)).toHaveTextContent(s.questions[0].options[answerOf(s)]);
    const lb = screen.getByRole('list', { name: 'Leaderboard' });
    expect(within(lb).getByLabelText('up 1')).toHaveTextContent('▲1');
    expect(within(lb).getAllByLabelText('down 1')).toHaveLength(2);
    expect(lb.querySelectorAll('.moved').length).toBeGreaterThan(0);
    expect(lb.querySelector('.qz-streak')).toHaveTextContent('🔥3');
    expect(lb.querySelector('.qz-gain.zero')).toBeTruthy();
    expect(lb).toHaveTextContent('(you)');
    const correct = container.querySelector('.qz-tile.correct')!;
    expect(correct).toHaveAccessibleName(/\(correct answer\), 1 picked$/);
    expect(container.querySelectorAll('.qz-tile.wrong').length).toBeGreaterThan(0);
    // Host skips.
    const next = screen.getByRole('button', { name: /Next/ });
    expect(next).toHaveAttribute('title', 'Skip to the next question');
    fireEvent.click(next);
    expect(send).toHaveBeenCalledWith({ type: 'next' });
  });

  it('wrong and missed answers; non-hosts see the vote count; the last one says Results', () => {
    const s = toQuestion(fresh(3));
    act_(s, 'p2', { type: 'answer', choice: wrongOf(s) });
    tick(s);
    const a = mount(s, 'p2');
    expect(play).not.toHaveBeenCalledWith('capture');
    expect(screen.getByRole('status')).toHaveTextContent('Not quite');
    expect(a.container.querySelector('.qz-tile.chosen .qz-tile-result')).toHaveTextContent('✗');
    act_(s, 'p3', { type: 'next' });
    a.update(s);
    const btn = screen.getByRole('button', { name: /Next/ });
    expect(btn).toHaveAttribute('title', 'Vote to move on (the host can skip right away)');
    expect(btn.querySelector('.qz-votes')).toHaveTextContent('1/3');
    a.unmount();
    mount(s, 'p3');
    expect(screen.getByRole('status')).toHaveTextContent('Time’s up!');
    expect(screen.getByRole('button', { name: /Next/ })).toBeDisabled();
  });

  it('the last question offers Results; spectators get no banner nor button', () => {
    const s = toQuestion(fresh(2));
    while (s.index < s.questions.length - 1) {
      tick(s); // reveal
      tick(s); // ready
      toQuestion(s);
    }
    tick(s);
    const a = mount(s);
    expect(screen.getByRole('button', { name: /Results/ })).toBeInTheDocument();
    a.unmount();
    mount(s, 'p9');
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('button', { name: /Results|Next/ })).toBeNull();
  });

  it('crowded answers show the first six pickers and a +N', () => {
    const s = toQuestion(fresh(8));
    for (const p of ids(8)) act_(s, p, { type: 'answer', choice: answerOf(s) });
    tick(s);
    const { container } = mount(s);
    const c = container.querySelector('.qz-tile.correct')!;
    expect(c.querySelectorAll('.qz-pickers .qz-av')).toHaveLength(6);
    expect(c.querySelector('.qz-more')).toHaveTextContent('+2');
  });
});

describe('Quiz: final', () => {
  it('podium with medals, the rest list and your tally', () => {
    const s = toQuestion(fresh(4));
    act_(s, 'p4', { type: 'answer', choice: answerOf(s) });
    act_(s, 'p1', { type: 'answer', choice: wrongOf(s) });
    while (s.phase !== 'done') tick(s);
    const { container } = mount(s, 'p1');
    expect(screen.getByText('Final scores')).toBeInTheDocument();
    expect(container.querySelectorAll('.qz-pod')).toHaveLength(3);
    expect(container.querySelector('.qz-pod.p1')).toHaveTextContent('Dan');
    expect(container.querySelector('.qz-pod-medal')).toBeTruthy();
    const rest = screen.getByRole('list', { name: 'Other players' });
    expect(rest.querySelectorAll('li')).toHaveLength(1);
    expect(screen.getByText(`You got 0 of ${s.questions.length} right.`)).toBeInTheDocument();
  });

  it('a small game has no rest list, and medals stop at third', () => {
    const s = fresh(1);
    while (s.phase !== 'done') tick(s);
    const { container } = mount(s, 'p1', {
      patch: (v) => ({ ...v, standings: [{ ...v.standings[0], rank: 4 }] }),
    });
    expect(container.querySelectorAll('.qz-pod')).toHaveLength(1);
    expect(container.querySelector('.qz-pod-medal')).toHaveTextContent('');
    expect(container.querySelector('.qz-pod.me')).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Other players' })).toBeNull();
  });

  it('second and third get silver and bronze', () => {
    const s = fresh(3);
    while (s.phase !== 'done') tick(s);
    s.players.p2.score = 500;
    s.players.p3.score = 100;
    const { container } = mount(s, 'p1');
    expect(container.querySelector('.qz-pod.p1 .qz-pod-medal')).toHaveTextContent('🥇');
    expect(container.querySelector('.qz-pod.p2 .qz-pod-medal')).toHaveTextContent('🥈');
    expect(container.querySelector('.qz-pod.p3 .qz-pod-medal')).toHaveTextContent('🥉');
  });
});
