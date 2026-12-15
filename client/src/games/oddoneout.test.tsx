import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);

import { oddoneout as O, PASSED, type OddAction, type OddState, type Phase } from '../../../shared/games/oddoneout.ts';
import { isError } from '../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../test/fakeNet.ts';
import { renderWithTheme } from '../test/render.tsx';
import { OddOneOut } from './OddOneOut.tsx';

const P = ['p1', 'p2', 'p3', 'p4'];
const NAMES: Record<string, string> = { p1: 'Alice', p2: 'Bob', p3: 'Cara', p4: 'Dan', p5: 'Eve', p6: 'Finn' };
const nameOf = (id: string) => NAMES[id] ?? '?';

function lcg(seed: number) {
  let x = seed >>> 0;
  return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
function fresh(opts: Record<string, string | number> = {}, players = P): OddState {
  return O.setup({ players, options: { laps: 1, rounds: 3, ...opts }, random: lcg(3) });
}
function act_(s: OddState, who: string, a: OddAction) {
  const r = O.action(s, who, a, lcg(9), { hostId: 'p1' });
  if (isError(r)) throw new Error(r.error);
  return r.state;
}
function tick(s: OddState) {
  const r = O.tick!(s, s.deadline!, lcg(5));
  if (isError(r)) throw new Error(r.error);
  return r.state;
}
/** Advance to the given phase by skipping (host) / ticking. */
function to(s: OddState, phase: Phase) {
  for (let i = 0; i < 30 && s.phase !== phase; i++) {
    if (s.phase === 'deal' || s.phase === 'discuss') act_(s, 'p1', { type: 'skip' });
    else if (s.phase === 'clues') act_(s, s.r.queue[0].p, { type: 'clue', text: `hint${i}` });
    else tick(s);
  }
  return s;
}
const odd = (s: OddState) => s.r.odd;
const notOdd = (s: OddState) => s.r.order.filter((p) => p !== s.r.odd);

function mount(s: OddState, me = 'p1', extra: string[] = []) {
  const ps = [...P, ...extra].map((_, i) => makePlayer(i + 1));
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: OddState) => {
    const view = O.view(st, me);
    const room = makeRoom({
      you: me,
      hostId: 'p1',
      players: ps,
      status: st.phase === 'over' ? 'ended' : 'playing',
      selectedGame: 'oddoneout',
      game: { id: 'oddoneout', seats: st.players, view, result: O.result(st) },
    });
    return <OddOneOut view={view} room={room} seats={st.players} me={me} send={send} nameOf={nameOf} />;
  };
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: OddState) => utils.rerender(ui(st)), ...utils };
}

const origMatch = window.matchMedia;
afterEach(() => {
  window.matchMedia = origMatch;
  vi.useRealTimers();
});

describe('OddOneOut: deal', () => {
  it('a player sees the word, can hide the card, get ready; the host can skip', () => {
    const s = fresh();
    const me = notOdd(s).includes('p1') ? 'p1' : notOdd(s)[0];
    const { send, container } = mount(s, me);
    expect(screen.getByText('Check your card')).toBeInTheDocument();
    expect(screen.getByText('Clues start soon')).toBeInTheDocument();
    expect(screen.getByText(s.r.word)).toBeInTheDocument();
    expect(screen.getByText(s.r.category)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hide card' }));
    expect(screen.queryByText(s.r.word)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Show my card/ }));
    expect(screen.getByText(s.r.word)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'I’m ready' }));
    expect(send).toHaveBeenCalledWith({ type: 'ready', ready: true });
    expect(container.querySelector('.oo-count')).toHaveTextContent('0/4 ready');
    if (me === 'p1') {
      fireEvent.click(screen.getByRole('button', { name: 'Start clues' }));
      expect(send).toHaveBeenCalledWith({ type: 'skip' });
    }
  });

  it('ready players are tagged and the button toggles off', () => {
    const s = fresh();
    act_(s, 'p2', { type: 'ready' });
    const { send } = mount(s, 'p2');
    expect(screen.getByRole('button', { name: '✓ Ready' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: '✓ Ready' }));
    expect(send).toHaveBeenCalledWith({ type: 'ready', ready: false });
    expect(screen.getByText('ready', { selector: '.oo-tag' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start clues' })).toBeNull();
  });

  it('the odd one is told (no decoy); spectators and waiting players see placeholders', () => {
    const s = fresh();
    mount(s, odd(s));
    expect(screen.getByText(/You’re the odd one out!/)).toBeInTheDocument();
    expect(screen.getByText('You don’t know the word. Blend in!')).toBeInTheDocument();

    O.playerJoined!(s, 'p5');
    mount(s, 'p5', ['p5']);
    expect(screen.getByText('You’re in next round')).toBeInTheDocument();
    expect(screen.getByText('Joining next round: Eve')).toBeInTheDocument();
    expect(screen.getByText('Players are checking their cards.')).toBeInTheDocument();

    mount(s, 'p6', ['p5', 'p6']);
    expect(screen.getByText('Spectating')).toBeInTheDocument();
  });

  it('with a decoy the odd one sees a normal-looking word', () => {
    const s = fresh({ decoy: 'on' });
    mount(s, odd(s));
    expect(screen.getByText('Your secret word')).toBeInTheDocument();
    expect(screen.getByText(s.r.decoy!)).toBeInTheDocument();
  });

  it('on touch devices the card is covered and peeks briefly', () => {
    vi.useFakeTimers();
    let changeListener: (() => void) | null = null;
    const mq = (q: string) => ({
      matches: q.includes('coarse'),
      media: q,
      addEventListener: (_: string, fn: () => void) => (changeListener = fn),
      removeEventListener: vi.fn(),
    });
    window.matchMedia = vi.fn(mq) as unknown as typeof window.matchMedia;
    const s = fresh();
    const me = notOdd(s)[0];
    const { unmount } = mount(s, me);
    expect(screen.queryByText(s.r.word)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Tap to reveal/ }));
    expect(screen.getByText(s.r.word)).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(4000));
    expect(screen.queryByText(s.r.word)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Tap to reveal/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
    expect(screen.queryByText(s.r.word)).toBeNull();
    act(() => changeListener?.());
    unmount();
  });
});

describe('OddOneOut: clues', () => {
  it('the clue-giver types and sends; the box clears on success but not on error', async () => {
    const s = to(fresh({ laps: 2 }), 'clues');
    const me = s.r.queue[0].p;
    const { send, container } = mount(s, me);
    expect(screen.getByText('Lap 1 of 2')).toBeInTheDocument();
    expect(screen.getByText('Clue 1')).toBeInTheDocument();
    expect(container.querySelector('.oo-typing')).toHaveTextContent('your turn');
    const input = screen.getByPlaceholderText('Your clue');
    const btn = screen.getByRole('button', { name: 'Give clue' });
    expect(btn).toBeDisabled();
    fireEvent.submit(input.closest('form')!);
    expect(send).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'fluffy' } });
    send.mockResolvedValueOnce({ ok: false, error: 'nope' });
    await act(async () => {
      fireEvent.click(btn);
    });
    expect(send).toHaveBeenCalledWith({ type: 'clue', text: 'fluffy' });
    expect(input).toHaveValue('fluffy');
    await act(async () => {
      fireEvent.click(btn);
    });
    expect(input).toHaveValue('');
  });

  it('others wait; given and passed clues show in the table', () => {
    const s = to(fresh(), 'clues');
    const first = s.r.queue[0].p;
    act_(s, first, { type: 'clue', text: 'Furry' });
    tick(s); // second player passes
    const turn = s.r.queue[0].p;
    const me = P.find((p) => p !== turn)!;
    const { container, update } = mount(s, me);
    expect(screen.getByText(`${nameOf(turn)}`, { selector: 'strong' })).toBeInTheDocument();
    expect(screen.getByText(/’s clue…/)).toBeInTheDocument();
    expect(screen.getByText('Furry')).toBeInTheDocument();
    expect(screen.getByText(PASSED).closest('td')).toHaveClass('passed');
    expect(container.querySelector('.oo-typing')).toHaveTextContent('thinking');
    // A clock under 5 seconds is urgent.
    const soon = { ...s, deadline: Date.now() + 3000 };
    update(soon);
    expect(container.querySelector('.oo-clock')).toHaveClass('urgent');
  });
});

describe('OddOneOut: discuss and vote', () => {
  it('discussion has a ready-to-vote row', () => {
    const s = to(fresh(), 'discuss');
    const { send } = mount(s, 'p1');
    expect(screen.getByText('Who doesn’t know the word?', { selector: '.oo-phase span' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ready to vote' }));
    expect(send).toHaveBeenCalledWith({ type: 'ready', ready: true });
    fireEvent.click(screen.getByRole('button', { name: 'Start voting' }));
    expect(send).toHaveBeenCalledWith({ type: 'skip' });
  });

  it('players vote for others (not again for the same one); spectators wait', () => {
    const s = to(fresh(), 'vote');
    act_(s, 'p2', { type: 'vote', target: 'p3' });
    act_(s, 'p1', { type: 'vote', target: 'p2' });
    const { send, container } = mount(s, 'p1');
    expect(screen.getByText('2 of 4 voted')).toBeInTheDocument();
    const group = screen.getByRole('group', { name: 'Vote for a player' });
    expect(within(group).queryByRole('button', { name: /Alice/ })).toBeNull();
    const bob = within(group).getByRole('button', { name: /Bob/ });
    expect(bob).toHaveAttribute('aria-pressed', 'true');
    expect(within(bob).getByTitle('Has voted')).toBeInTheDocument();
    fireEvent.click(bob);
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(within(group).getByRole('button', { name: /Cara/ }));
    expect(send).toHaveBeenCalledWith({ type: 'vote', target: 'p3' });
    expect(container.querySelectorAll('.oo-tag')).toHaveLength(2);

    mount(s, 'p5', ['p5']);
    expect(screen.getByText('Players are voting…')).toBeInTheDocument();
  });
});

function catchOdd(s: OddState) {
  to(s, 'vote');
  const o = odd(s);
  const others = notOdd(s);
  for (const p of others) act_(s, p, { type: 'vote', target: o });
  act_(s, o, { type: 'vote', target: others[0] });
  return s;
}

describe('OddOneOut: guess', () => {
  it('the caught odd one guesses; others and spectators watch', async () => {
    const s = catchOdd(fresh());
    expect(s.phase).toBe('guess');
    const o = odd(s);
    const { send } = mount(s, o);
    expect(screen.getByText('Last chance')).toBeInTheDocument();
    expect(screen.getByText('…who WAS the odd one!')).toBeInTheDocument();
    expect(screen.getByText('Guess the word to steal the round.')).toBeInTheDocument();
    const input = screen.getByPlaceholderText('The word is…');
    fireEvent.submit(input.closest('form')!);
    expect(send).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'cat' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Guess' }));
    });
    expect(send).toHaveBeenCalledWith({ type: 'guess', text: 'cat' });

    mount(s, notOdd(s)[0]);
    expect(screen.getByText(`${nameOf(o)} gets one guess at the word. If they get it, they steal the round!`)).toBeInTheDocument();
    mount(s, 'p5', ['p5']);
    expect(screen.getByText(`${nameOf(o)} is guessing…`)).toBeInTheDocument();
  });

  it('a decoy odd one learns their word was a decoy', () => {
    const s = catchOdd(fresh({ decoy: 'on' }));
    mount(s, odd(s));
    expect(screen.getByText(`Your word “${s.r.decoy}” was a decoy.`)).toBeInTheDocument();
  });
});

describe('OddOneOut: reveal', () => {
  it('caught and guessed right: steals the round', () => {
    const s = catchOdd(fresh());
    act_(s, odd(s), { type: 'guess', text: s.r.word });
    const { container, send } = mount(s, odd(s));
    expect(screen.getByText('The word was')).toBeInTheDocument();
    expect(screen.getByText(/correct! They steal the round: \+2/)).toBeInTheDocument();
    expect(container.querySelector('.chip.mine')).toHaveTextContent('+2');
    expect(container.querySelector('.oo-delta')).toHaveTextContent('+2');
    expect(screen.getByText('Rounds so far')).toBeInTheDocument();
    expect(screen.getByText('Caught, guessed it')).toBeInTheDocument();
    expect(screen.getByText('Next round soon')).toBeInTheDocument();
    expect(container.querySelector('.oo-tag.votes')).toHaveTextContent('3 votes');
    expect(container.querySelectorAll('.oo-tag.faint')).toHaveLength(4);
    fireEvent.click(screen.getByRole('button', { name: 'I’m ready' }));
    expect(send).toHaveBeenCalledWith({ type: 'ready', ready: true });
  });

  it('caught with a wrong guess, or no guess', () => {
    const s = catchOdd(fresh());
    act_(s, odd(s), { type: 'guess', text: 'zzzzqq' });
    mount(s, 'p1');
    expect(screen.getByText(/guessed “zzzzqq” — wrong!/)).toBeInTheDocument();
    expect(screen.getByText('Caught')).toBeInTheDocument();

    const t = catchOdd(fresh());
    tick(t);
    mount(t, 'p1');
    expect(screen.getByText(/didn’t guess\. Everyone else \+1/)).toBeInTheDocument();
  });

  it('the wrong person is accused: the odd one escapes (decoy shown)', () => {
    const s = to(fresh({ decoy: 'on' }), 'vote');
    const [t, ...rest] = notOdd(s);
    for (const p of [...rest, odd(s)]) act_(s, p, { type: 'vote', target: t });
    act_(s, t, { type: 'vote', target: odd(s) });
    mount(s, 'p1');
    expect(screen.getByText('…who was NOT the odd one')).toBeInTheDocument();
    expect(screen.getByText(nameOf(odd(s)), { selector: 'b' })).toBeInTheDocument();
    expect(screen.getByText(`Decoy: ${s.r.decoy}`)).toBeInTheDocument();
    expect(screen.getByText(/got away with it: \+2/)).toBeInTheDocument();
    expect(screen.getByText('Got away')).toBeInTheDocument();
  });

  it('a tie vote: nobody caught', () => {
    const s = to(fresh(), 'vote');
    tick(s);
    mount(s, 'p1');
    expect(screen.getByText('It’s a tie — nobody was caught')).toBeInTheDocument();
    expect(screen.getByText('Tie vote')).toBeInTheDocument();
  });

  it('the odd one leaving, or too few players, ends the round', () => {
    const s = to(fresh({}, ['p1', 'p2', 'p3', 'p4', 'p5']), 'clues');
    O.playerLeft!(s, odd(s));
    mount(s, s.players[0], ['p5']);
    expect(screen.getByText(/The odd one out \(.+\) left/)).toBeInTheDocument();
    expect(screen.getByText('No points this round.')).toBeInTheDocument();
    expect(screen.getByText('Left')).toBeInTheDocument();

    const t = to(fresh({}, ['p1', 'p2', 'p3', 'p4']), 'clues');
    O.playerJoined!(t, 'p5');
    const [a, b] = notOdd(t);
    O.playerLeft!(t, a);
    O.playerLeft!(t, b);
    mount(t, t.players[0], ['p5']);
    expect(screen.getByText('Too few players left — round skipped')).toBeInTheDocument();
    expect(screen.getByText('Skipped')).toBeInTheDocument();
  });

  it('the last round offers final scores', () => {
    const s = fresh({ rounds: 3 });
    for (let i = 0; i < 2; i++) {
      to(s, 'reveal');
      act_(s, 'p1', { type: 'skip' });
    }
    to(s, 'reveal');
    mount(s, 'p1');
    expect(screen.getByText('Final scores next')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show final scores' })).toBeInTheDocument();
  });
});

describe('OddOneOut: game over', () => {
  it('a podium with ranks and the full history', () => {
    const s = fresh({ rounds: 3 });
    // Round 1: caught (others score); round 2: escaped; round 3: tie.
    catchOdd(s);
    tick(s);
    act_(s, 'p1', { type: 'skip' });
    to(s, 'vote');
    tick(s);
    act_(s, 'p1', { type: 'skip' });
    to(s, 'vote');
    tick(s);
    act_(s, 'p1', { type: 'skip' });
    expect(s.phase).toBe('over');
    const { container } = mount(s, 'p1');
    expect(screen.getByText('Final scores')).toBeInTheDocument();
    expect(screen.getByText('Final standings')).toBeInTheDocument();
    expect(container.querySelector('.oo-history')).toHaveAttribute('open');
    expect(container.querySelector('.oo-secret')).toBeNull();
    expect(container.querySelectorAll('.oo-step').length).toBeGreaterThanOrEqual(2);
    expect(container.querySelector('.oo-clock')).toBeNull();
  });

  it('ends early with one score block when everyone ties', () => {
    const s = fresh({}, ['p1', 'p2', 'p3']);
    O.playerLeft!(s, 'p3');
    expect(s.phase).toBe('over');
    const { container } = mount(s, 'p1');
    expect(screen.getByText('Game ended early')).toBeInTheDocument();
    expect(container.querySelectorAll('.oo-step')).toHaveLength(1);
  });
});
