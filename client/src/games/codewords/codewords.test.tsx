import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';

vi.mock('../../net.ts', async () => (await import('../../test/fakeNet.ts')).fakeNetModule);

import { codewords as C, giverNow, guessersNow, type CodewordsAction, type CodewordsState, type CoopState, type TeamsState } from '../../../../shared/games/codewords.ts';
import { isError } from '../../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../../test/fakeNet.ts';
import { renderWithTheme } from '../../test/render.tsx';
import CodewordsGame from './CodewordsGame.tsx';

const P = ['p1', 'p2', 'p3', 'p4'];
const NAMES: Record<string, string> = { p1: 'Alice', p2: 'Bob', p3: 'Cara', p4: 'Dan' };
const nameOf = (id: string) => NAMES[id] ?? '?';

function lcg(seed: number) {
  let x = seed >>> 0;
  return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
function fresh(mode = 'teams', players = P): CodewordsState {
  const s = C.setup({ players, options: { mode }, random: lcg(4) });
  // Copper: Alice (clues) + Bob; Teal: Cara (clues) + Dan. Co-op: Alice / Bob sides.
  s.team = Object.fromEntries(players.map((p, i) => [p, (mode === 'coop' ? i % 2 : i < 2 ? 0 : 1) as 0 | 1]));
  s.givers = mode === 'coop' ? [null, null] : ['p1', 'p3'];
  return s;
}
function act_(s: CodewordsState, who: string, a: CodewordsAction) {
  const r = C.action(s, who, a, lcg(9), { hostId: 'p1' });
  if (isError(r)) throw new Error(r.error);
  return r.state;
}
function started(mode = 'teams', players = P) {
  const s = fresh(mode, players);
  act_(s, 'p1', { type: 'start' });
  return s;
}

function mount(s: CodewordsState, me = 'p1') {
  const ps = s.players.map((_, i) => makePlayer(i + 1));
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: CodewordsState) => {
    const view = C.view(st, me);
    const room = makeRoom({
      you: me,
      hostId: 'p1',
      players: ps,
      status: st.over ? 'ended' : 'playing',
      selectedGame: 'codewords',
      game: { id: 'codewords', seats: st.players, view, result: C.result(st) },
    });
    return <CodewordsGame view={view} room={room} seats={st.players} me={me} send={send} nameOf={nameOf} />;
  };
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: CodewordsState) => utils.rerender(ui(st)), ...utils };
}
const card = (word: string) => within(screen.getByRole('group', { name: 'Cards' })).getByRole('button', { name: new RegExp(`^${word}`) });

describe('CodewordsGame: setup', () => {
  it('shows the teams; you can switch or take the clues; the host deals', () => {
    const { send } = mount(fresh(), 'p2');
    expect(screen.getByRole('list', { name: 'Copper' })).toHaveTextContent('Alice');
    expect(screen.getByRole('list', { name: 'Copper' })).toHaveTextContent('clues');
    expect(screen.getByText('Waiting for the host to deal the words…')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Switch to Teal' }));
    expect(send).toHaveBeenCalledWith({ type: 'join', team: 1 });
    fireEvent.click(screen.getByRole('button', { name: 'Give the clues for Copper' }));
    expect(send).toHaveBeenCalledWith({ type: 'giver' });
  });

  it('the host deals once teams are ready; otherwise says why', () => {
    const { send } = mount(fresh(), 'p1');
    fireEvent.click(screen.getByRole('button', { name: 'Deal the words' }));
    expect(send).toHaveBeenCalledWith({ type: 'start' });
    const small = fresh('teams', ['p1', 'p2', 'p3']);
    small.team = { p1: 0, p2: 0, p3: 1 };
    mount(small, 'p1');
    expect(screen.getAllByRole('button', { name: 'Deal the words' })[1]).toBeDisabled();
    expect(screen.getByText('Each team needs at least 2 players')).toBeInTheDocument();
  });

  it('co-op setup explains the sides and has no clue-giver button', () => {
    mount(fresh('coop', ['p1', 'p2']), 'p2');
    expect(screen.getByText('Pick your sides')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Give the clues/ })).toBeNull();
  });
});

describe('CodewordsGame: teams', () => {
  it('the clue-giver sees the key and gives a clue', async () => {
    const s = started() as TeamsState;
    const g = giverNow(s)!;
    const { send, container } = mount(s, g);
    expect(container.querySelectorAll('.cw-card.keyed')).toHaveLength(25);
    expect(container.querySelectorAll('.cw-card.keyed.t-x')).toHaveLength(1);
    expect(screen.getByText(/^Your turn to give a clue/)).toBeInTheDocument();
    const input = screen.getByRole('textbox', { name: 'Clue word' });
    fireEvent.change(input, { target: { value: 'Sea side' } });
    expect(input).toHaveValue('Seaside');
    fireEvent.click(screen.getByRole('radio', { name: '3' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Give clue' }));
    });
    expect(send).toHaveBeenCalledWith({ type: 'clue', word: 'Seaside', count: 3 });
    expect(input).toHaveValue('');
  });

  it('guessers see no key; a tap marks, a second tap turns the card over', () => {
    const s = started() as TeamsState;
    act_(s, giverNow(s)!, { type: 'clue', word: 'Sea', count: 2 });
    const guesser = guessersNow(s)[0];
    const { send, container, update } = mount(s, guesser);
    expect(container.querySelectorAll('.cw-card.keyed')).toHaveLength(0);
    expect(screen.getByText('Sea', { selector: '.cw-clue-word' })).toBeInTheDocument();
    expect(screen.getByText(/3 guesses left/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'End guessing' })).toBeDisabled();
    fireEvent.click(card(s.words[0]));
    expect(send).toHaveBeenCalledWith({ type: 'mark', cell: 0 });
    act_(s, guesser, { type: 'mark', cell: 0 });
    update(s);
    expect(card(s.words[0])).toHaveClass('marked');
    expect(within(card(s.words[0])).getByTitle(nameOf(guesser))).toBeInTheDocument();
    fireEvent.click(card(s.words[0]));
    expect(send).toHaveBeenLastCalledWith({ type: 'guess', cell: 0 });
    fireEvent.click(screen.getByRole('button', { name: `Turn over “${s.words[0]}”` }));
    expect(send).toHaveBeenLastCalledWith({ type: 'guess', cell: 0 });
  });

  it('after a right guess, guessers can end guessing', async () => {
    const s = started() as TeamsState;
    act_(s, giverNow(s)!, { type: 'clue', word: 'Sea', count: 2 });
    const guesser = guessersNow(s)[0];
    act_(s, guesser, { type: 'guess', cell: s.key.indexOf(s.turn) });
    const { send } = mount(s, guesser);
    const end = screen.getByRole('button', { name: 'End guessing' });
    expect(end).toBeEnabled();
    fireEvent.click(end);
    expect(send).toHaveBeenCalledWith({ type: 'pass' });
  });

  it('a wrong card flips with a sting and goes in the clue log', async () => {
    const s = started() as TeamsState;
    act_(s, giverNow(s)!, { type: 'clue', word: 'Sea', count: 2 });
    const guesser = guessersNow(s)[0];
    const { update, container } = mount(s, 'p4');
    const by = s.key.indexOf('n');
    act_(s, guesser, { type: 'guess', cell: by });
    await act(async () => update(s));
    expect(screen.getByText('A bystander')).toBeInTheDocument();
    expect(card(s.words[by])).toHaveClass('shown', 't-n');
    const log = container.querySelector('.cw-log')!;
    expect(log).toHaveTextContent('Sea');
    expect(log).toHaveTextContent(s.words[by]);
  });

  it('the assassin stings; at the end everyone sees the key', async () => {
    const s = started() as TeamsState;
    act_(s, giverNow(s)!, { type: 'clue', word: 'Sea', count: 2 });
    const guesser = guessersNow(s)[0];
    const { update, container } = mount(s, guesser);
    act_(s, guesser, { type: 'guess', cell: s.key.indexOf('x') });
    await act(async () => update(s));
    expect(screen.getByText('Assassin!')).toBeInTheDocument();
    expect(container.querySelectorAll('.cw-card.keyed.late')).toHaveLength(24);
  });

  it('others see who is thinking or guessing', () => {
    const s = started() as TeamsState;
    const g = giverNow(s)!;
    const other = P.find((p) => s.team[p] !== s.turn)!;
    mount(s, other);
    expect(screen.getByText(`${nameOf(g)} is thinking of a clue for ${s.turn === 0 ? 'Copper' : 'Teal'}…`)).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});

describe('CodewordsGame: co-op', () => {
  it('you see your own key, the agents left and clues left; bystander marks show', async () => {
    const s = started('coop', ['p1', 'p2']) as CoopState;
    const giver = giverNow(s)!;
    const guesser = guessersNow(s)[0];
    const { update, container } = mount(s, guesser);
    expect(container.querySelectorAll('.cw-card.keyed.t-a')).toHaveLength(9);
    expect(screen.getByText(/agents to find/)).toHaveTextContent('15 of 15 agents to find');
    expect(screen.getByText(/clues left/)).toHaveTextContent('9 clues left');
    act_(s, giver, { type: 'clue', word: 'Sea', count: 2 });
    await act(async () => update(s));
    expect(screen.getByText(/Keep going/)).toBeInTheDocument();
    const by = s.keys[s.turn].findIndex((k, i) => k === 'n' && s.keys[1 - s.turn][i] !== 'x');
    act_(s, guesser, { type: 'guess', cell: by });
    await act(async () => update(s));
    expect(card(s.words[by]).querySelector('.cw-by span')).toBeTruthy();
    expect(screen.getByText(/clues left/)).toHaveTextContent('8 clues left');
  });
});
