import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);

import { clock, emojiriddle as E, ER_MAX_CLUE, type EmojiRiddleAction, type EmojiRiddleState } from '../../../shared/games/emojiriddle.ts';
import { GAP, PALETTE } from '../../../shared/games/emojiriddle-content.ts';
import { isError } from '../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../test/fakeNet.ts';
import { renderWithTheme } from '../test/render.tsx';
import { EmojiRiddle } from './EmojiRiddle.tsx';

const NAMES: Record<string, string> = { p1: 'Alice', p2: 'Bob', p3: 'Cara', p4: 'Dan' };
const nameOf = (id: string) => NAMES[id] ?? '?';

function lcg(seed: number) {
  let x = seed >>> 0;
  return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

let T = Date.now();
const realNow = clock.now;
clock.now = () => T;
afterAll(() => {
  clock.now = realNow;
});
beforeEach(() => {
  T = Date.now();
});

function fresh(players = ['p1', 'p2', 'p3'], options: Record<string, string | number> = {}): EmojiRiddleState {
  return E.setup({ players, options: { time: 60, ...options }, random: lcg(4) });
}
function act_(s: EmojiRiddleState, who: string, a: EmojiRiddleAction) {
  T += 1000;
  const r = E.action(s, who, a, lcg(9));
  if (isError(r)) throw new Error(r.error);
  return r.state;
}
/** Advance the clock to the next scheduled tick and run it. */
function tick(s: EmojiRiddleState) {
  const at = E.nextTick!(s);
  if (at == null) throw new Error('no timer');
  T = Math.max(T, at);
  const r = E.tick!(s, T, lcg(5));
  if (isError(r)) throw new Error(r.error);
  return r.state;
}
function toClue(s: EmojiRiddleState) {
  while (s.phase !== 'clue') tick(s);
  return s;
}

function mount(s: EmojiRiddleState, me = 'p1', roomPlayers = 4) {
  const ps = Array.from({ length: roomPlayers }, (_, i) => makePlayer(i + 1));
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: EmojiRiddleState) => {
    const view = structuredClone(E.view(st, me));
    const room = makeRoom({
      you: me,
      players: ps,
      status: st.phase === 'over' ? 'ended' : 'playing',
      selectedGame: 'emojiriddle',
      game: { id: 'emojiriddle', seats: st.order, view, result: E.result(st) },
    });
    return <EmojiRiddle view={view} room={room} seats={st.order} me={me} send={send} nameOf={nameOf} />;
  };
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: EmojiRiddleState) => utils.rerender(ui(st)), ...utils };
}

describe('EmojiRiddle: ready', () => {
  it('the describer sees the phrase and builds a clue from the palette', () => {
    const s = fresh();
    expect(s.describer).toBe('p1');
    const { send, update, container } = mount(s, 'p1');
    expect(screen.getByText('You’re describing')).toBeInTheDocument();
    expect(screen.getByText('Your phrase')).toBeInTheDocument();
    expect(screen.getByText(s.phrase)).toBeInTheDocument();
    expect(screen.getByText(/guessing opens in \d/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove last emoji' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Clear' })).toBeDisabled();

    const first = PALETTE[0].emojis[0];
    fireEvent.click(screen.getByRole('button', { name: `Add ${first}` }));
    expect(send).toHaveBeenLastCalledWith({ t: 'clue', clue: [first] });
    expect(screen.getByText(`1/${ER_MAX_CLUE}`)).toBeInTheDocument();

    // Another tab, including the word gap.
    const symbols = PALETTE.find((t) => t.emojis.includes(GAP))!;
    fireEvent.click(screen.getByRole('tab', { name: symbols.label }));
    expect(screen.getByRole('tab', { name: symbols.label })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel', { name: symbols.label })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Word gap' }));
    expect(send).toHaveBeenLastCalledWith({ t: 'clue', clue: [first, GAP] });

    fireEvent.click(screen.getByRole('button', { name: 'Remove last emoji' }));
    expect(send).toHaveBeenLastCalledWith({ t: 'clue', clue: [first] });
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(send).toHaveBeenLastCalledWith({ t: 'clue', clue: [] });

    fireEvent.click(screen.getByRole('button', { name: 'New phrase' }));
    expect(send).toHaveBeenLastCalledWith({ t: 'skip' });

    // The server's clue shows in the ready card; a new phrase (skip) clears the builder.
    act_(s, 'p1', { t: 'clue', clue: [first, GAP, first] });
    update(s);
    fireEvent.click(screen.getByRole('tab', { name: PALETTE[0].label }));
    expect(container.querySelector('.er-ready .er-clue')).toHaveAttribute('aria-label', `Clue: ${first} ${first}`);
    fireEvent.click(screen.getByRole('button', { name: `Add ${first}` }));
    expect(screen.getByText(`1/${ER_MAX_CLUE}`)).toBeInTheDocument();
    act_(s, 'p1', { t: 'skip' });
    update(s);
    expect(screen.getByText(`0/${ER_MAX_CLUE}`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New phrase' })).toBeDisabled();
  });

  it('a full clue disables the palette', () => {
    const s = fresh();
    const { send } = mount(s, 'p1');
    const first = PALETTE[0].emojis[0];
    const add = screen.getByRole('button', { name: `Add ${first}` });
    for (let i = 0; i < ER_MAX_CLUE; i++) fireEvent.click(add);
    expect(send).toHaveBeenCalledTimes(ER_MAX_CLUE);
    expect(screen.getByText(`${ER_MAX_CLUE}/${ER_MAX_CLUE}`)).toBeInTheDocument();
    expect(add).toBeDisabled();
  });

  it('guessers see who is up and wait', () => {
    const s = fresh();
    const { send } = mount(s, 'p2');
    expect(screen.getByText('Alice is describing')).toBeInTheDocument();
    expect(screen.getByText(`Next up · ${s.phraseCategory}`)).toBeInTheDocument();
    expect(screen.getByText(/is getting a phrase/)).toBeInTheDocument();
    expect(screen.queryByText(s.phrase)).toBeNull();
    const input = screen.getByRole('textbox', { name: 'Your guess' });
    expect(input).toBeDisabled();
    expect(input).toHaveAttribute('placeholder', 'Get ready…');
    expect(screen.queryByRole('tablist')).toBeNull();
    // The guesses feed shows the turn line.
    expect(within(screen.getByRole('list', { name: 'Guesses' })).getByText(/is describing/)).toHaveTextContent('Alice is describing');
    void send;
  });
});

describe('EmojiRiddle: clue', () => {
  it('guessers type guesses; near misses only to them; a correct guess shows the phrase', async () => {
    const s = toClue(fresh());
    const { send, update, container } = mount(s, 'p2');
    expect(screen.getByRole('timer').getAttribute('aria-label')).toMatch(/^6\d seconds left$/);
    expect(screen.getByRole('timer')).not.toHaveClass('urgent');
    expect(screen.getByText('Hints appear as time runs down')).toBeInTheDocument();
    expect(container.querySelector('.er-clue.empty')).toHaveTextContent('…');
    const input = screen.getByRole('textbox', { name: 'Your guess' });
    expect(input).toHaveAttribute('placeholder', 'Type your guess…');
    // Blank guesses aren't sent.
    fireEvent.submit(input.closest('form')!);
    expect(send).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '  pizza ' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Guess' }));
    });
    expect(send).toHaveBeenCalledWith({ t: 'guess', text: 'pizza' });
    expect(input).toHaveValue('');

    s.phrase = 'Robot';
    act_(s, 'p1', { t: 'clue', clue: [PALETTE[0].emojis[0]] });
    act_(s, 'p2', { t: 'guess', text: 'zzzz' });
    act_(s, 'p2', { t: 'guess', text: 'rubbot' });
    act_(s, 'p3', { t: 'guess', text: 'wrongo' });
    update(s);
    const feed = screen.getByRole('list', { name: 'Guesses' });
    expect(within(feed).getByText('zzzz')).toBeInTheDocument();
    expect(within(feed).getByText(/is close!/)).toBeInTheDocument();
    expect(within(feed).getAllByText('You').length).toBeGreaterThan(0);
    expect(within(feed).getByText('Cara')).toBeInTheDocument();

    act_(s, 'p2', { t: 'guess', text: s.phrase });
    update(s);
    expect(screen.getByText('You got it:')).toBeInTheDocument();
    expect(within(feed).getByText(/got it! \+10/)).toBeInTheDocument();
    expect(input).toBeDisabled();
    expect(input).toHaveAttribute('placeholder', 'You got it! 🎉');
    expect(screen.getByRole('list', { name: 'Scores' }).querySelector('.er-check')).toBeInTheDocument();
  });

  it('hints show word lengths, then first letters; the clock turns urgent', () => {
    const s = toClue(fresh(['p1', 'p2', 'p3'], { category: 'movies' }));
    s.phrase = 'Jaws';
    const { update, container } = mount(s, 'p3');
    tick(s);
    expect(s.hints).toBe(1);
    update(s);
    expect(screen.getByLabelText('Hint: 1 word, 4 letters')).toBeInTheDocument();
    expect(screen.getByText(/word lengths revealed/)).toBeInTheDocument();
    tick(s);
    s.phrase = 'Star Wars';
    update(s);
    expect(screen.getByLabelText('Hint: 2 words, 4, 4 letters')).toBeInTheDocument();
    expect(container.querySelectorAll('.er-hletter')).toHaveLength(2);
    expect(screen.getByText(/first letters revealed/)).toBeInTheDocument();
    s.deadline = Date.now() + 5000;
    update(s);
    expect(screen.getByRole('timer')).toHaveClass('urgent');
  });

  it('the describer sees their phrase, the guesses in the main column and the side', () => {
    const s = toClue(fresh());
    act_(s, 'p1', { t: 'clue', clue: [PALETTE[0].emojis[0], PALETTE[0].emojis[1]] });
    act_(s, 'p2', { t: 'guess', text: 'nope' });
    const { container } = mount(s, 'p1');
    expect(screen.getByText('Your phrase:')).toBeInTheDocument();
    expect(container.querySelector('.er-clue.big')).toHaveAttribute('aria-label', `Clue: ${PALETTE[0].emojis[0]} ${PALETTE[0].emojis[1]}`);
    expect(screen.getAllByRole('list', { name: 'Guesses' })).toHaveLength(2);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getAllByRole('list', { name: 'Guesses' })[0]).toHaveTextContent('🎬 You are describing');
    expect(screen.getByLabelText('describing')).toBeInTheDocument();
  });
});

describe('EmojiRiddle: reveal and end', () => {
  it('everyone got it: the phrase and the points earned', () => {
    const s = toClue(fresh());
    act_(s, 'p2', { t: 'guess', text: s.phrase });
    act_(s, 'p3', { t: 'guess', text: s.phrase });
    expect(s.phase).toBe('reveal');
    mount(s, 'p3');
    expect(screen.getByText('Everyone got it!')).toBeInTheDocument();
    expect(document.querySelector('.er-answer-line')).toHaveTextContent(`It was ${s.phrase}`);
    const earned = document.querySelector('.er-earned')!;
    expect(earned).toHaveTextContent('Bob +10');
    expect(earned).toHaveTextContent('Cara +7');
    expect(earned).toHaveTextContent('Alice +7');
    expect(screen.getByRole('list', { name: 'Scores' })).toHaveTextContent('+10');
    expect(screen.getByRole('textbox', { name: 'Your guess' })).toHaveAttribute('placeholder', 'Get ready…');
  });

  it('time ran out, with and without a correct guess', () => {
    const s = toClue(fresh());
    act_(s, 'p2', { t: 'guess', text: s.phrase });
    T = s.deadline!;
    tick(s);
    const { update } = mount(s, 'p2');
    expect(screen.getByText('Time’s up!')).toBeInTheDocument();
    const s2 = toClue(fresh());
    T = s2.deadline!;
    tick(s2);
    update(s2);
    expect(screen.getByText('Time’s up — nobody got it')).toBeInTheDocument();
    expect(document.querySelector('.er-earned')).toBeNull();
  });

  it('the describer leaving ends the turn', () => {
    const s = toClue(fresh(['p1', 'p2', 'p3']));
    E.playerLeft!(s, 'p1');
    mount(s, 'p2');
    expect(screen.getByText('Alice left the game')).toBeInTheDocument();
  });

  it('game over: final scores with the winner and the last phrase', () => {
    let s = toClue(fresh(['p1', 'p2']));
    act_(s, 'p2', { t: 'guess', text: s.phrase });
    while (s.phase !== 'over') s = tick(s);
    mount(s, 'p2');
    expect(screen.getByText('Game over')).toBeInTheDocument();
    expect(screen.getByText('Final scores')).toBeInTheDocument();
    const list = document.querySelector('.er-final-list')!;
    expect(list.querySelector('li.top')).toHaveTextContent('🏆 Bob (you)');
    expect(list).toHaveTextContent('Alice');
    expect(screen.getByText('Last phrase:')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(document.querySelector('.er.over')).toBeInTheDocument();
  });

  it('game over without a phrase leaves out the last-phrase line (missing scores count as 0)', () => {
    const s = fresh(['p1', 'p2']);
    s.phase = 'over';
    s.phrase = '';
    s.describer = null;
    s.scores = {};
    mount(s, 'p1');
    expect(screen.queryByText('Last phrase:')).toBeNull();
    expect(document.querySelectorAll('.er-final-list li.top')).toHaveLength(2);
    expect(screen.getByRole('list', { name: 'Scores' })).toHaveTextContent('Alice (you)0Bob0');
  });
});

describe('EmojiRiddle: spectators and latecomers', () => {
  it('a spectator watches with a disabled guess box', () => {
    const s = toClue(fresh(['p1', 'p2']));
    mount(s, 'p3');
    expect(screen.getByText('You’re watching this game.')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Your guess' })).toHaveAttribute('placeholder', 'Watching');
  });

  it('someone who joins mid-turn waits for the next turn', () => {
    const s = toClue(fresh(['p1', 'p2']));
    E.playerJoined!(s, 'p4');
    mount(s, 'p4', 3);
    expect(screen.getByText('You joined mid-turn — you’ll play from the next turn.')).toBeInTheDocument();
    const me = within(screen.getByRole('list', { name: 'Scores' })).getByText('Dan').closest('li')!;
    expect(me).toHaveTextContent('next turn');
    expect(me).toHaveStyle({ '--pc': 'var(--text-3)' });
  });
});
