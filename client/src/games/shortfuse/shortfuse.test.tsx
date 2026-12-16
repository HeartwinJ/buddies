import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';

vi.mock('../../net.ts', async () => (await import('../../test/fakeNet.ts')).fakeNetModule);
vi.mock('../../../../shared/games/shortfuse-categories.ts', async (orig) => {
  const real = (await orig()) as typeof import('../../../../shared/games/shortfuse-categories.ts');
  const { compile } = await import('../../../../shared/games/shortfuse-match.ts');
  const test = compile({
    id: 'test',
    name: 'Fruits',
    common: 'apple|banana|cherry',
    uncommon: 'eggplant/aubergine|grapefruit',
    rare: 'mangosteen|rambutan|durian',
    gem: 'mangosteen',
  });
  return { ...real, category: (id: string) => (id === 'test' ? test : real.category(id)) };
});

import { clock, shortfuse as F, type FuseAction, type FuseState } from '../../../../shared/games/shortfuse.ts';
import { isError } from '../../../../shared/games/types.ts';
import { fakeNet, makePlayer, makeRoom, resetFakeNet } from '../../test/fakeNet.ts';
import { renderWithTheme } from '../../test/render.tsx';
import ShortFuseGame, { heatAt, pulseAt } from './ShortFuseGame.tsx';

const NAMES: Record<string, string> = { p1: 'Alice', p2: 'Bob', p3: 'Cara' };
const nameOf = (id: string) => NAMES[id] ?? '?';
const rnd = () => 0.5;

let emit: (ev: unknown) => void;
beforeEach(() => {
  resetFakeNet();
  fakeNet.onGameEvent.mockImplementation((fn: (d: unknown) => void) => {
    emit = (ev) => act(() => fn(ev));
    return () => {};
  });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.setSystemTime(0);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function fresh(players = ['p1', 'p2', 'p3'], options: Record<string, string | number> = {}) {
  vi.spyOn(clock, 'now').mockImplementation(() => Date.now());
  const s = F.setup({ players, options, random: rnd });
  s.cat = 'test';
  return s;
}
function step(s: FuseState) {
  const now = s.phase === 'play' && s.mode === 'fuse' ? s.fuseEnd : s.deadline!;
  vi.setSystemTime(now);
  const r = F.tick!(s, now, rnd);
  if (isError(r)) throw new Error(r.error);
  if (s.phase === 'intro') s.cat = 'test';
}
function play(s: FuseState, who: string, a: FuseAction) {
  const r = F.action(s, who, a, rnd);
  if (isError(r)) throw new Error(r.error);
}

function mount(s: FuseState, me = 'p1', status?: 'playing' | 'ended') {
  const ps = ['p1', 'p2', 'p3'].map((_, i) => makePlayer(i + 1));
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: FuseState) => {
    const view = F.view(st, me);
    const room = makeRoom({
      you: me,
      players: ps,
      status: status ?? (st.phase === 'over' ? 'ended' : 'playing'),
      selectedGame: 'shortfuse',
      game: { id: 'shortfuse', seats: st.players, view, result: F.result(st) },
    });
    return <ShortFuseGame view={view} room={room} seats={st.players} me={me} send={send} nameOf={nameOf} />;
  };
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: FuseState) => utils.rerender(ui(st)), ...utils };
}

const box = () => screen.getByRole('textbox', { name: 'Your answer' }) as HTMLInputElement;

describe('heat', () => {
  it('rises with time and quickens the pulse', () => {
    expect(heatAt(0)).toBe(0);
    expect(heatAt(11_000)).toBe(0.5);
    expect(heatAt(99_000)).toBe(1);
    expect(heatAt(-5)).toBe(0);
    expect(pulseAt(0)).toBeCloseTo(1.1);
    expect(pulseAt(1)).toBeCloseTo(0.3);
  });
});

describe('ShortFuseGame · fuse', () => {
  it('intro shows the category; then the holder types and passes', () => {
    const s = fresh();
    const { send, update } = mount(s);
    expect(screen.getByText('Fruits')).toBeInTheDocument();
    expect(box()).toBeDisabled();
    step(s);
    update(s);
    expect(box()).toBeEnabled();
    expect(box()).toHaveFocus();
    fireEvent.change(box(), { target: { value: 'appel' } });
    expect(fakeNet.actVolatile).toHaveBeenCalledWith({ type: 'typing', text: 'appel' });
    fireEvent.submit(box().closest('form')!);
    expect(send).toHaveBeenCalledWith({ type: 'answer', text: 'appel' });
    // A miss shakes the box and says why.
    emit({ t: 'miss', p: 'p1', text: 'kiwi', why: 'unknown' });
    expect(screen.getByText('Not on the list')).toBeInTheDocument();
    expect(box()).toHaveClass('shake');
    act(() => vi.advanceTimersByTime(2000));
    expect(box()).not.toHaveClass('shake');
    expect(screen.queryByText('Not on the list')).toBeNull();
    // A hit clears the box and flashes the answer.
    emit({ t: 'hit', p: 'p1', text: 'apple', tier: 1, gem: false });
    expect(box().value).toBe('');
    play(s, 'p1', { type: 'answer', text: 'apple' });
    update(s);
    expect(screen.getByLabelText('Said this round')).toHaveTextContent('apple');
    expect(screen.getByLabelText('Bob, holding the fuse')).toBeInTheDocument();
    expect(box()).toBeDisabled();
    expect(box()).toHaveAttribute('placeholder', 'Waiting for Bob');
    // An empty box doesn't send.
    fireEvent.submit(box().closest('form')!);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('shows what the holder is typing, and their misses', () => {
    const s = fresh();
    step(s);
    mount(s, 'p2');
    emit({ t: 'typing', p: 'p1', text: 'ban' });
    expect(within(screen.getByLabelText('Alice, holding the fuse')).getByText('ban')).toBeInTheDocument();
    emit({ t: 'miss', p: 'p1', text: 'bananna', why: 'used' });
    expect(screen.getByText('bananna')).toBeInTheDocument();
    emit({ t: 'hit', p: 'p1', text: 'mangosteen', tier: 3, gem: true });
    emit({ t: 'pop', p: 'p1', out: false });
    emit({ t: 'whatever' });
  });

  it('my gem says +1 life', () => {
    const s = fresh();
    step(s);
    mount(s);
    emit({ t: 'hit', p: 'p1', text: 'mangosteen', tier: 3, gem: true });
    expect(screen.getByText('The gem! +1 life')).toBeInTheDocument();
  });

  it('the fuse ticks faster as it burns', () => {
    const s = fresh();
    step(s);
    mount(s);
    act(() => vi.advanceTimersByTime(3000));
    const bomb = document.querySelector('.sf-bomb') as HTMLElement;
    expect(bomb.style.getPropertyValue('--heat')).not.toBe('0');
  });

  it('a pop shows who, whether they’re out, and the gem', () => {
    const s = fresh(['p1', 'p2'], { lives: 1 });
    step(s);
    step(s); // p1 pops
    const { update } = mount(s);
    expect(screen.getByText('You popped!')).toBeInTheDocument();
    expect(screen.getByText('You’re out')).toBeInTheDocument();
    expect(screen.getByText('mangosteen')).toBeInTheDocument();
    step(s);
    update(s);
    // Only Bob is left: game over, no box.
    expect(s.phase).toBe('over');
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('someone else popping, and the end screen', () => {
    const s = fresh(['p1', 'p2', 'p3'], { lives: 1 });
    step(s);
    play(s, 'p1', { type: 'answer', text: 'apple' });
    step(s); // p2 pops
    const first = mount(s);
    expect(screen.getByText('Bob popped!')).toBeInTheDocument();
    expect(screen.getByText('They’re out')).toBeInTheDocument();
    first.unmount();
    step(s);
    s.lives.p3 = 0;
    s.phase = 'over';
    mount(s);
    expect(screen.getByText('Alice · 1 answer')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('spectators watch without a box', () => {
    const s = fresh(['p1', 'p2']);
    step(s);
    mount(s, 'p3');
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});

describe('ShortFuseGame · deep dive', () => {
  const dive = (players = ['p1', 'p2']) => {
    const s = fresh(players, { mode: 'dive', rounds: 3 });
    step(s);
    return s;
  };

  it('intro, then add answers with a timer; unlisted ones can be removed', () => {
    const s = fresh(['p1', 'p2'], { mode: 'dive' });
    const { update, send } = mount(s);
    expect(screen.getByText('Get ready…')).toBeInTheDocument();
    expect(screen.getByText('Round 1 of 5')).toBeInTheDocument();
    step(s);
    update(s);
    expect(screen.getByRole('timer')).toHaveTextContent('60');
    fireEvent.change(box(), { target: { value: 'apple' } });
    expect(fakeNet.actVolatile).not.toHaveBeenCalled();
    fireEvent.submit(box().closest('form')!);
    expect(send).toHaveBeenCalledWith({ type: 'answer', text: 'apple' });
    emit({ t: 'hit', p: 'p1', text: 'apple', tier: 1, gem: false });
    expect(screen.getByText('apple · +1')).toBeInTheDocument();
    emit({ t: 'hit', p: 'p1', text: 'mangosteen', tier: 3, gem: true });
    expect(screen.getByText('The gem! +13')).toBeInTheDocument();
    emit({ t: 'unlisted', text: 'kiwi' });
    expect(screen.getByText('Not on the list — it goes to a vote')).toBeInTheDocument();
    emit({ t: 'dup', text: 'apple' });
    expect(screen.getByText('You already have that')).toBeInTheDocument();
    play(s, 'p1', { type: 'answer', text: 'apple' });
    play(s, 'p1', { type: 'answer', text: 'kiwi' });
    play(s, 'p2', { type: 'answer', text: 'banana' });
    update(s);
    expect(screen.getByLabelText('Your answers')).toHaveTextContent('apple');
    expect(screen.getByLabelText('Your answers')).not.toHaveTextContent('banana');
    expect(screen.getByRole('list', { name: 'Scores' })).toHaveTextContent('Bob0' + '1 found');
    fireEvent.click(screen.getByRole('button', { name: 'Remove kiwi' }));
    expect(send).toHaveBeenCalledWith({ type: 'withdraw', text: 'kiwi' });
    fireEvent.click(screen.getByRole('button', { name: 'I’m done' }));
    expect(send).toHaveBeenCalledWith({ type: 'ready' });
    play(s, 'p1', { type: 'ready' });
    update(s);
    expect(screen.getByText('Waiting for the others…')).toBeInTheDocument();
    expect(box()).toBeDisabled();
    act(() => vi.advanceTimersByTime(55_000));
    expect(screen.getByRole('timer')).toHaveClass('urgent');
  });

  it('vote on unlisted answers', () => {
    const s = dive(['p1', 'p2', 'p3']);
    play(s, 'p2', { type: 'answer', text: 'kiwi' });
    play(s, 'p1', { type: 'answer', text: 'pinecone' });
    step(s);
    const { send, update } = mount(s);
    expect(screen.getByText(/Should these count/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Accept/ }));
    expect(send).toHaveBeenCalledWith({ type: 'vote', owner: 'p2', text: 'kiwi', yes: true });
    expect(screen.getByText('yours')).toBeInTheDocument();
    play(s, 'p1', { type: 'vote', owner: 'p2', text: 'kiwi', yes: true });
    update(s);
    expect(screen.getByRole('button', { name: /Accept/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: /Accept/ }));
    expect(send).toHaveBeenLastCalledWith({ type: 'vote', owner: 'p2', text: 'kiwi', yes: false });
    fireEvent.click(screen.getByRole('button', { name: 'Done voting' }));
    expect(send).toHaveBeenLastCalledWith({ type: 'ready' });
  });

  it('results: everyone’s finds, unique stars, the gem and missed rare ones', () => {
    const s = dive();
    play(s, 'p1', { type: 'answer', text: 'apple' });
    play(s, 'p1', { type: 'answer', text: 'mangosteen' });
    play(s, 'p2', { type: 'answer', text: 'apple' });
    step(s);
    mount(s);
    expect(screen.getByText('rambutan, durian', { exact: false })).toBeInTheDocument();
    expect(document.querySelectorAll('.sf-star')).toHaveLength(1);
    expect(screen.getByText(/Next round in/)).toBeInTheDocument();
    expect(screen.getAllByText(/\+15/).length).toBeGreaterThan(0);
    s.found.p2 = [];
    cleanup();
    mount(s);
    expect(screen.getByText('nothing this round')).toBeInTheDocument();
  });
});
