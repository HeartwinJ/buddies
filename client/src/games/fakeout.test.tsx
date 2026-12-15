import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);

import { fakeout as F, type FakeAction, type FakeState } from '../../../shared/games/fakeout.ts';
import { PROMPTS } from '../../../shared/games/fakeout-prompts.ts';
import { isError } from '../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../test/fakeNet.ts';
import { renderWithTheme } from '../test/render.tsx';
import { FakeOut } from './FakeOut.tsx';

const P = ['p1', 'p2', 'p3'];
const NAMES: Record<string, string> = { p1: 'Alice', p2: 'Bob', p3: 'Cara', p4: 'Dan', p5: 'Eve' };
const nameOf = (id: string) => NAMES[id] ?? '?';
const FAKES: Record<string, string> = { p1: 'zebra quokka', p2: 'xylophone wombat', p3: 'jelly kazoo' };

function lcg(seed: number) {
  let x = seed >>> 0;
  return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
function fresh(opts: Record<string, string | number> = {}, players = P): FakeState {
  return F.setup({ players, options: { rounds: 5, ...opts }, random: lcg(2) });
}
function act_(s: FakeState, who: string, a: FakeAction) {
  const r = F.action(s, who, a, lcg(9), { hostId: 'p1' });
  if (isError(r)) throw new Error(r.error);
  return r.state;
}
function writeAll(s: FakeState, who = s.r.order) {
  for (const p of who) act_(s, p, { type: 'fake', text: FAKES[p] });
  return s;
}
const truthId = (s: FakeState) => s.r.choices.find((c) => c.truth)!.id;
const fakeOf = (s: FakeState, p: string) => s.r.choices.find((c) => c.authors.includes(p))!.id;
/** p1 finds the truth; p2 and p3 both fall for p1's fake. */
function revealed(s = writeAll(fresh())) {
  act_(s, 'p1', { type: 'pick', choice: truthId(s) });
  act_(s, 'p2', { type: 'pick', choice: fakeOf(s, 'p1') });
  act_(s, 'p3', { type: 'pick', choice: fakeOf(s, 'p1') });
  return s;
}
/** Jump the reveal clock to its end (all cards and scores shown). */
const late = (s: FakeState) => ((s.deadline = Date.now() + 1000), s);

function mount(s: FakeState, me = 'p1', extra: string[] = []) {
  const ps = [...P, ...extra].map((_, i) => makePlayer(i + 1));
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: FakeState) => {
    const view = F.view(st, me);
    const room = makeRoom({
      you: me,
      hostId: 'p1',
      players: ps,
      status: st.phase === 'over' ? 'ended' : 'playing',
      selectedGame: 'fakeout',
      game: { id: 'fakeout', seats: st.players, view, result: F.result(st) },
    });
    return <FakeOut view={view} room={room} seats={st.players} me={me} send={send} nameOf={nameOf} />;
  };
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: FakeState) => utils.rerender(ui(st)), ...utils };
}

const origMatch = window.matchMedia;
afterEach(() => {
  window.matchMedia = origMatch;
});

describe('FakeOut: write', () => {
  it('shows the prompt with a blank; a player writes a fake (errors keep the form)', async () => {
    window.matchMedia = vi.fn((q: string) => ({ matches: q === '(hover: hover)', media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    const s = fresh();
    const { send, container } = mount(s, 'p2');
    expect(screen.getByText('Write a fake')).toBeInTheDocument();
    expect(screen.getByText('0 of 3 written')).toBeInTheDocument();
    expect(screen.getByLabelText('blank')).toHaveTextContent('???');
    const [before] = PROMPTS[s.r.prompt].q.split('___');
    expect(container.querySelector('.fo-q')).toHaveTextContent(before.trim());
    const input = screen.getByPlaceholderText('Your fake answer');
    expect(document.activeElement).toBe(input);
    fireEvent.submit(input.closest('form')!);
    expect(send).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'a wombat' } });
    send.mockResolvedValueOnce({ ok: false, error: 'too close' });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    });
    expect(send).toHaveBeenCalledWith({ type: 'fake', text: 'a wombat' });
    expect(input).toHaveValue('a wombat');
    expect(screen.queryByRole('button', { name: 'Stop writing now' })).toBeNull();
  });

  it('after writing you can change or cancel; the scoreboard shows who wrote', async () => {
    const s = fresh();
    act_(s, 'p1', { type: 'fake', text: FAKES.p1 });
    const { send, container } = mount(s, 'p1');
    expect(screen.getByText(`“${FAKES.p1}”`)).toBeInTheDocument();
    expect(screen.getByText('Waiting for the others…')).toBeInTheDocument();
    expect(screen.getByText('✓ written')).toHaveClass('done');
    expect(screen.getAllByText('writing…')).toHaveLength(2);
    expect(container.querySelector('.fo-score li.me')).toHaveTextContent('(you)');
    fireEvent.click(screen.getByRole('button', { name: 'Change it' }));
    const input = screen.getByPlaceholderText('Your fake answer');
    expect(input).toHaveValue(FAKES.p1);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByPlaceholderText('Your fake answer')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Change it' }));
    fireEvent.change(screen.getByPlaceholderText('Your fake answer'), { target: { value: 'a new fib' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Update' }));
    });
    expect(send).toHaveBeenCalledWith({ type: 'fake', text: 'a new fib' });
    expect(screen.queryByPlaceholderText('Your fake answer')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Stop writing now' }));
    expect(send).toHaveBeenCalledWith({ type: 'skip' });
  });

  it('waiting players and spectators watch; the clock goes urgent near the end', () => {
    const s = fresh();
    F.playerJoined!(s, 'p4');
    const { update, container } = mount(s, 'p4', ['p4']);
    expect(screen.getByText(/You’re in from the next round\. Players are writing their fakes…/)).toBeInTheDocument();
    expect(screen.getByText('next round')).toBeInTheDocument();
    update({ ...s, deadline: Date.now() + 2000 });
    expect(container.querySelector('.fo-clock')).toHaveClass('urgent');
    mount(s, 'p5', ['p4', 'p5']);
    expect(screen.getByText(/^Players are writing their fakes…/)).toBeInTheDocument();
  });
});

describe('FakeOut: pick', () => {
  it('players pick (not their own fake, not twice); the host can reveal', () => {
    const s = writeAll(fresh());
    expect(s.phase).toBe('pick');
    act_(s, 'p1', { type: 'pick', choice: truthId(s) });
    const { send } = mount(s, 'p1');
    expect(screen.getByText('1 of 3 picked')).toBeInTheDocument();
    expect(screen.getByText('✓ picked')).toBeInTheDocument();
    const group = screen.getByRole('group', { name: 'Answers' });
    expect(within(group).getAllByRole('button')).toHaveLength(4);
    const mine = within(group).getByRole('button', { name: new RegExp(FAKES.p1) });
    expect(mine).toBeDisabled();
    expect(within(mine).getByText('your fake')).toBeInTheDocument();
    const truth = within(group).getByRole('button', { pressed: true });
    expect(within(truth).getByText('your pick')).toBeInTheDocument();
    fireEvent.click(truth);
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(within(group).getByRole('button', { name: new RegExp(FAKES.p2) }));
    expect(send).toHaveBeenCalledWith({ type: 'pick', choice: fakeOf(s, 'p2') });
    fireEvent.click(screen.getByRole('button', { name: 'Reveal now' }));
    expect(send).toHaveBeenCalledWith({ type: 'skip' });
  });

  it('spectators see disabled answers', () => {
    const s = writeAll(fresh());
    mount(s, 'p5', ['p4', 'p5']);
    expect(screen.getByText('Players are hunting for the truth…')).toBeInTheDocument();
    for (const b of within(screen.getByRole('group', { name: 'Answers' })).getAllByRole('button')) expect(b).toBeDisabled();
  });
});

describe('FakeOut: reveal', () => {
  it('cards come in one by one, then the scores land', () => {
    vi.useFakeTimers({ now: Date.now(), toFake: ['setInterval', 'clearInterval', 'Date'] });
    try {
      const s = revealed();
      expect(s.phase).toBe('reveal');
      const { container } = mount(s, 'p1');
      expect(screen.getByText('The reveal')).toBeInTheDocument();
      expect(container.querySelectorAll('.fo-card')).toHaveLength(0);
      // Scores held back until the end: p1 has 2 + 2 points pending.
      expect(container.querySelector('.fo-score li.me .fo-pts')).toHaveTextContent(/^0$/);
      act(() => vi.advanceTimersByTime(1600));
      expect(container.querySelectorAll('.fo-card')).toHaveLength(1);
      act(() => vi.advanceTimersByTime(2400 * 3));
      expect(container.querySelectorAll('.fo-card')).toHaveLength(4);
      expect(container.querySelector('.fo-blank-a')).toBeNull();
      act(() => vi.advanceTimersByTime(1300));
      expect(container.querySelector('.fo-gains')).toBeNull();
      expect(screen.getByText(PROMPTS[s.r.prompt].a, { selector: '.fo-blank-a' })).toBeInTheDocument();
      act(() => vi.advanceTimersByTime(1300));
      expect(container.querySelector('.fo-score li.me .fo-pts')).toHaveTextContent('4+4');
    } finally {
      vi.useRealTimers();
    }
  });

  it('at the end: truth and fakes with pickers and authors, gains, ready and skip', () => {
    const s = late(revealed());
    const { send, container } = mount(s, 'p1');
    expect(screen.getByText('Next round soon')).toBeInTheDocument();
    const truth = container.querySelector('.fo-card.truth')!;
    expect(truth).toHaveTextContent('The truth!');
    expect(truth).toHaveTextContent('+2 each');
    expect(within(truth as HTMLElement).getByText('Alice')).toHaveClass('me');
    const fooled = screen.getByText(FAKES.p1).closest('li')!;
    expect(fooled).toHaveTextContent('Picked by');
    expect(fooled).toHaveTextContent('Written by');
    expect(fooled.querySelector('.fo-pill.author')).toHaveTextContent('Alice +2');
    expect(screen.getAllByText('Nobody picked this')).toHaveLength(2);
    expect(container.querySelector('.fo-gain-me')).toHaveTextContent('Alice +4');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(send).toHaveBeenCalledWith({ type: 'ready', ready: true });
    fireEvent.click(screen.getByRole('button', { name: 'Next round now' }));
    expect(send).toHaveBeenCalledWith({ type: 'skip' });
  });

  it('ready players are marked; the last round offers final scores', () => {
    const s = fresh({ rounds: 5 });
    while (s.round < 5) act_(s, 'p1', { type: 'skip' });
    expect(s.round).toBe(5);
    revealed(writeAll(s));
    act_(s, 'p2', { type: 'ready' });
    mount(late(s), 'p2');
    expect(screen.getByText('Final scores next')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '✓ Ready' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('ready', { selector: '.fo-status' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show final scores' })).toBeNull();
    mount(late(s), 'p1');
    expect(screen.getByRole('button', { name: 'Show final scores' })).toBeInTheDocument();
  });

  it('several gains are listed biggest first', () => {
    const s = writeAll(fresh());
    act_(s, 'p2', { type: 'pick', choice: truthId(s) });
    act_(s, 'p1', { type: 'pick', choice: fakeOf(s, 'p3') });
    act_(s, 'p3', { type: 'pick', choice: fakeOf(s, 'p1') });
    const { container } = mount(late(s), 'p3');
    expect([...container.querySelectorAll('.fo-gains .chip')].map((e) => e.textContent)).toEqual(['Bob +2', 'Alice +1', 'Cara +1']);
  });

  it('nobody wrote a fake: nothing to pick, no points', () => {
    const s = fresh();
    act_(s, 'p1', { type: 'skip' });
    expect(s.phase).toBe('reveal');
    mount(late(s), 'p5', ['p4', 'p5']);
    expect(screen.getByText('Nobody wrote a fake this round, so there was nothing to pick.')).toBeInTheDocument();
    expect(screen.getByText('No points this round.')).toBeInTheDocument();
    expect(screen.getByText('Nobody picked this')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
  });
});

describe('FakeOut: game over', () => {
  it('podium (2nd, 1st, 3rd) and the facts you saw', () => {
    const s = fresh({ rounds: 5 });
    // Round 1: p1 4 pts, p2/p3 0. Round 2: p2 finds the truth.
    revealed(writeAll(s));
    act_(s, 'p1', { type: 'skip' });
    writeAll(s);
    act_(s, 'p2', { type: 'pick', choice: truthId(s) });
    act_(s, 'p1', { type: 'pick', choice: fakeOf(s, 'p3') });
    act_(s, 'p3', { type: 'pick', choice: fakeOf(s, 'p1') });
    act_(s, 'p1', { type: 'skip' });
    while (s.phase !== 'over') act_(s, 'p1', { type: 'skip' });
    expect(s.phase).toBe('over');
    const { container } = mount(s, 'p1');
    expect(screen.getByText('Final scores')).toBeInTheDocument();
    expect(screen.getByText('Biggest fibbers')).toBeInTheDocument();
    const steps = [...container.querySelectorAll('.fo-step')].map((e) => e.className);
    expect(steps).toEqual(['fo-step s2', 'fo-step s1', 'fo-step s3']);
    expect(screen.getByText('The facts you saw')).toBeInTheDocument();
    expect(container.querySelectorAll('.fo-history li')).toHaveLength(5);
    expect(container.querySelector('.fo-prompt')).toBeNull();
    expect(container.querySelector('.fo-clock')).toBeNull();
  });

  it('ends early when players leave', () => {
    const s = fresh();
    F.playerLeft!(s, 'p3');
    F.playerLeft!(s, 'p2');
    expect(s.phase).toBe('over');
    const { container } = mount(s, 'p1');
    expect(screen.getByText('Game ended early')).toBeInTheDocument();
    expect(container.querySelectorAll('.fo-step')).toHaveLength(1);
    expect(container.querySelector('.fo-history')).toBeNull();
  });

  it('a waiting player left alone still shows on the podium', () => {
    const s = fresh();
    F.playerJoined!(s, 'p4');
    for (const p of ['p2', 'p3', 'p1']) F.playerLeft!(s, p);
    expect(s.phase).toBe('over');
    const { container } = mount(s, 'p4', ['p4']);
    expect(container.querySelector('.fo-step-name.me')).toHaveTextContent('Dan');
  });
});
