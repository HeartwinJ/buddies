import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);
vi.mock('../sound.ts', () => ({ play: vi.fn() }));

import { onascale as O, type ScaleAction, type ScaleState, type ScaleView } from '../../../shared/games/onascale.ts';
import { isError } from '../../../shared/games/types.ts';
import { play } from '../sound.ts';
import { makePlayer, makeRoom } from '../test/fakeNet.ts';
import { renderWithTheme } from '../test/render.tsx';
import { OnAScale } from './OnAScale.tsx';

const NAMES: Record<string, string> = { p1: 'Alice Smith', p2: 'Bob', p3: 'Cara', p4: 'Dan' };
const nameOf = (id: string) => NAMES[id] ?? '';

function lcg(seed: number) {
  let x = seed >>> 0;
  return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
beforeEach(() => vi.mocked(play).mockClear());

function fresh(players = ['p1', 'p2', 'p3'], laps = 1): ScaleState {
  return O.setup({ players, options: { laps, clueSecs: 45, guessSecs: 20 }, random: lcg(5) });
}
function act_(s: ScaleState, who: string, a: ScaleAction) {
  const r = O.action(s, who, a, lcg(9), { hostId: 'p1' });
  if (isError(r)) throw new Error(r.error);
}
function tick(s: ScaleState) {
  const r = O.tick!(s, s.deadline!, lcg(2));
  if (isError(r)) throw new Error(r.error);
}

function mount(s: ScaleState, me = 'p1', patch?: (v: ScaleView) => ScaleView) {
  const ps = [1, 2, 3, 4].map((i) => makePlayer(i));
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: ScaleState) => {
    const raw = O.view(st, me);
    const view = patch ? patch(raw) : raw;
    const room = makeRoom({ you: me, hostId: 'p1', players: ps, status: 'playing', selectedGame: 'onascale', game: { id: 'onascale', seats: st.players, view, result: O.result(st) } });
    return <OnAScale view={view} room={room} seats={st.players} me={me} send={send} nameOf={nameOf} />;
  };
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: ScaleState) => utils.rerender(ui(st)), ...utils };
}

describe('OnAScale: clue phase', () => {
  it('the giver sees the target and gives a clue', async () => {
    const s = fresh();
    expect(s.t.giver).toBe('p1');
    const { send } = mount(s, 'p1');
    expect(screen.getByText('Give a clue')).toBeInTheDocument();
    expect(screen.getByText('Only you can see the target')).toBeInTheDocument();
    expect(screen.getByLabelText(`Target ${s.t.target}`)).toBeInTheDocument();
    expect(screen.getByText('Your clue')).toBeInTheDocument();
    expect(screen.getByLabelText('45 seconds left')).not.toHaveClass('urgent');
    expect(screen.getByText(/glowing spot is your target/)).toBeInTheDocument();
    const input = screen.getByRole('textbox', { name: 'Your clue' });
    const btn = screen.getByRole('button', { name: 'Give clue' });
    expect(btn).toBeDisabled();
    fireEvent.submit(input.closest('form')!);
    expect(send).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'a cup of tea' } });
    send.mockResolvedValueOnce({ ok: false });
    await act(async () => {
      fireEvent.click(btn);
    });
    expect(send).toHaveBeenCalledWith({ type: 'clue', text: 'a cup of tea' });
    expect(input).toHaveValue('a cup of tea');
    await act(async () => {
      fireEvent.click(btn);
    });
    expect(input).toHaveValue('');
  });

  it('guessers wait for the clue; the clock turns urgent near the end', () => {
    const s = fresh();
    mount(s, 'p2', (v) => ({ ...v, deadline: Date.now() + 3000 }));
    expect(screen.getByText('Alice Smith is thinking…')).toBeInTheDocument();
    expect(screen.getByText('Waiting for the clue')).toBeInTheDocument();
    expect(screen.getByText('Alice Smith’s clue')).toBeInTheDocument();
    expect(screen.getByText('Thinking…')).toBeInTheDocument();
    expect(screen.getByText('Get ready to slide your guess.')).toBeInTheDocument();
    expect(screen.getByLabelText('3 seconds left')).toHaveClass('urgent');
    expect(screen.queryByLabelText(/^Target/)).toBeNull();
  });

  it('a late joiner waits for the next turn', () => {
    const s = fresh();
    O.playerJoined!(s, 'p4');
    mount(s, 'p4');
    expect(screen.getByText('You join in from the next turn.')).toBeInTheDocument();
    expect(screen.getByText('next turn')).toBeInTheDocument();
  });
});

describe('OnAScale: guess phase', () => {
  it('guessers pick a spot, lock it in, and can change it', async () => {
    const s = fresh();
    act_(s, 'p1', { type: 'clue', text: 'warm' });
    const { send, update } = mount(s, 'p2');
    expect(screen.getByText('Place your guess')).toBeInTheDocument();
    expect(screen.getByText('0 of 2 locked in')).toBeInTheDocument();
    expect(screen.getByText('“warm”')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pick a spot' })).toBeDisabled();
    expect(screen.getByRole('slider', { name: 'Guess slider' })).toHaveValue('6');
    fireEvent.click(screen.getByRole('radio', { name: 'Guess 7' }));
    expect(play).toHaveBeenCalledWith('click');
    expect(screen.getByRole('radio', { name: 'Guess 7' })).toHaveAttribute('aria-checked', 'true');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Lock in 7' }));
    });
    expect(send).toHaveBeenCalledWith({ type: 'guess', value: 7 });
    act_(s, 'p2', { type: 'guess', value: 7 });
    update(s);
    expect(play).toHaveBeenCalledWith('move');
    expect(screen.getByRole('button', { name: 'Locked in: 7' })).toBeDisabled();
    expect(screen.getByText('You can change it until everyone is in.')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Guess 7' })).toHaveClass('locked');
    fireEvent.change(screen.getByRole('slider'), { target: { value: '4' } });
    expect(screen.getByRole('button', { name: 'Change to 4' })).toBeEnabled();
    const who = screen.getByLabelText('Who has locked in');
    expect(within(who).getByText('You')).toBeInTheDocument();
    expect(who.querySelectorAll('.os-chip.done')).toHaveLength(1);
  });

  it('the giver and spectators just see who has locked in', () => {
    const s = fresh();
    act_(s, 'p1', { type: 'clue', text: 'warm' });
    const a = mount(s, 'p1');
    expect(screen.getByText('Guessing')).toBeInTheDocument();
    expect(screen.getByText('Your clue')).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.getByLabelText('Who has locked in')).toHaveTextContent('Bob');
    a.unmount();
    mount(s, 'p9');
    expect(screen.queryByRole('button', { name: /Lock in|Pick a spot/ })).toBeNull();
  });
});

describe('OnAScale: reveal and end', () => {
  it('shows pins, bullseyes, gains; ready and skip; history', () => {
    const s = fresh();
    act_(s, 'p1', { type: 'clue', text: 'warm' });
    act_(s, 'p2', { type: 'guess', value: s.t.target });
    const { update, send, container } = mount(s, 'p1');
    act_(s, 'p3', { type: 'guess', value: s.t.target });
    update(s);
    expect(play).toHaveBeenCalledWith('capture');
    expect(screen.getByText('Reveal')).toBeInTheDocument();
    expect(screen.getByText('Next turn soon')).toBeInTheDocument();
    expect(screen.getByText('2 bullseyes!')).toBeInTheDocument();
    expect(container.querySelectorAll('.os-pin')).toHaveLength(2);
    expect(container.querySelector('.os-pin')).toHaveTextContent(/^(B|C)$/);
    const gains = container.querySelector('.os-gains')!;
    expect(gains).toHaveTextContent('You +3');
    expect(gains.querySelector('.os-tag')).toHaveTextContent('clue');
    expect(container.querySelectorAll('.os-delta').length).toBe(3);
    expect(screen.getByText('Past turns (1)')).toBeInTheDocument();
    expect(screen.getByText('“warm”', { selector: 'span' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next turn' }));
    expect(send).toHaveBeenCalledWith({ type: 'ready', ready: true });
    fireEvent.click(screen.getByRole('button', { name: 'Start now' }));
    expect(send).toHaveBeenCalledWith({ type: 'skip' });
    act_(s, 'p1', { type: 'ready', ready: true });
    update(s);
    expect(screen.getByRole('button', { name: '✓ Ready' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('1/3 ready')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '✓ Ready' }));
    expect(send).toHaveBeenLastCalledWith({ type: 'ready', ready: false });
  });

  it('one bullseye, close enough, and nobody close', () => {
    const s = fresh();
    act_(s, 'p1', { type: 'clue', text: 'warm' });
    const t = s.t.target;
    const far = t <= 5 ? 10 : 1;
    act_(s, 'p2', { type: 'guess', value: t });
    act_(s, 'p3', { type: 'guess', value: far });
    const a = mount(s, 'p2');
    expect(screen.getByText('1 bullseye!')).toBeInTheDocument();
    a.unmount();
    const s2 = fresh();
    act_(s2, 'p1', { type: 'clue', text: 'warm' });
    const t2 = s2.t.target;
    act_(s2, 'p2', { type: 'guess', value: t2 === 10 ? 9 : t2 + 1 });
    act_(s2, 'p3', { type: 'guess', value: t2 <= 5 ? 10 : 1 });
    const b = mount(s2, 'p3');
    expect(screen.getByText('Close enough…')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start now' })).toBeNull();
    b.unmount();
    const s3 = fresh();
    act_(s3, 'p1', { type: 'clue', text: 'warm' });
    const t3 = s3.t.target;
    act_(s3, 'p2', { type: 'guess', value: t3 <= 5 ? 10 : 1 });
    act_(s3, 'p3', { type: 'guess', value: t3 <= 5 ? 10 : 1 });
    mount(s3, 'p9');
    expect(screen.getByText('Nobody got close!')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next turn' })).toBeNull();
  });

  it('no clue in time, and a giver who left', () => {
    const s = fresh();
    tick(s);
    const a = mount(s, 'p2');
    expect(screen.getByText('Alice Smith ran out of time — no points this turn.')).toBeInTheDocument();
    expect(screen.getByText('No clue this time')).toBeInTheDocument();
    expect(screen.getByText('no clue')).toBeInTheDocument();
    a.unmount();
    const s2 = fresh(['p1', 'p2', 'p3', 'p4']);
    O.playerLeft!(s2, 'p1');
    mount(s2, 'p2');
    expect(screen.getByText('Alice Smith left — no points this turn.')).toBeInTheDocument();
  });

  it('the last reveal says final scores next; then the final table', () => {
    const s = fresh();
    for (let i = 0; i < 2; i++) {
      tick(s); // clue timeout -> reveal
      tick(s); // next turn
    }
    act_(s, s.t.giver, { type: 'clue', text: 'warm' });
    for (const g of s.t.guessers) act_(s, g, { type: 'guess', value: s.t.target });
    expect(s.phase).toBe('reveal');
    const { update } = mount(s, 'p1');
    expect(screen.getByText('Final scores next')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Final scores' })).toBeInTheDocument();
    tick(s);
    expect(s.phase).toBe('over');
    update(s);
    expect(screen.getAllByText('Final scores').length).toBeGreaterThan(0);
    expect(screen.getAllByLabelText('Winner').length).toBeGreaterThan(0);
    expect(screen.queryByText(/seconds left/)).toBeNull();
    expect(document.querySelector('details.os-history')).toHaveAttribute('open');
  });

  it('players without a room entry get a neutral colour and "?" initials', () => {
    const s = fresh();
    act_(s, 'p1', { type: 'clue', text: 'warm' });
    act_(s, 'p2', { type: 'guess', value: 3 });
    act_(s, 'p3', { type: 'guess', value: 3 });
    mount(s, 'p1', (v) => ({ ...v, guesses: { ...v.guesses, p7: 4 }, scores: { ...v.scores, p1: undefined as unknown as number } }));
    expect(document.querySelector('.os-pin[title=""]')).toHaveTextContent('?');
  });
});
