import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { MotionGlobalConfig } from 'motion/react';

vi.mock('../../../net.ts', async () => (await import('../../../test/fakeNet.ts')).fakeNetModule);

import { SETS, literature as L, type LiteratureState } from '../../../../../shared/games/literature.ts';
import { isError } from '../../../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../../../test/fakeNet.ts';
import { renderWithTheme } from '../../../test/render.tsx';
import LiteratureGame from './LiteratureGame.tsx';

MotionGlobalConfig.skipAnimations = true;

// Seats 0 and 2 (Alice, Cara) are Team Gold; 1 and 3 (Bob, Dan) are Team Teal.
const P = ['p1', 'p2', 'p3', 'p4'];
const NAMES: Record<string, string> = { p1: 'Alice', p2: 'Bob', p3: 'Cara', p4: 'Dan' };
const nameOf = (id: string) => NAMES[id] ?? '?';

function game(hands: string[][]): LiteratureState {
  return { players: P, hands: hands.map((h) => [...h]), claimed: SETS.map(() => null), misclaim: 'other', turn: 0, phase: { kind: 'play' }, log: [], seq: 0, over: false };
}
function act_(s: LiteratureState, seat: number, a: object) {
  const r = L.action(s, s.players[seat], a as never, () => 0.3);
  if (isError(r)) throw new Error(r.error);
  return r.state;
}
function mount(s: LiteratureState, me = 'p1') {
  const ps = P.map((_, i) => makePlayer(i + 1));
  const room = (st: LiteratureState) => makeRoom({ you: me, players: ps, status: 'playing', selectedGame: 'literature', game: { id: 'literature', seats: P, view: L.view(st, me), result: null } });
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: LiteratureState) => <LiteratureGame view={L.view(st, me)} room={room(st)} seats={P} me={me} send={send} nameOf={nameOf} />;
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: LiteratureState) => utils.rerender(ui(st)), ...utils };
}
const wait = (ms: number) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });

const HANDS = [
  ['2h', '3h', '4h', 'Xr'],
  ['5h', '8c', 'Tc'],
  ['6h', '7h', '9s'],
  ['Js', 'Qs', '8d'],
];

describe('LiteratureGame', () => {
  it('pick a card from a set you hold, pick an opponent, and ask', async () => {
    const { send } = mount(game(HANDS));
    await wait(200);
    expect(screen.getByRole('button', { name: 'Ask' })).toBeDisabled();
    // Tap a card in your hand to pick its set: the cards of it you don't hold come up.
    expect(screen.queryByRole('group', { name: 'Cards you can ask for' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'two of hearts' }));
    const group = screen.getByRole('group', { name: 'Cards you can ask for' });
    expect([...group.querySelectorAll('.pc')].map((e) => e.getAttribute('aria-label'))).toEqual(['five of hearts', 'six of hearts', 'seven of hearts']);
    fireEvent.click(screen.getByRole('button', { name: 'red joker' }));
    expect(screen.getByRole('group', { name: 'Cards you can ask for' }).querySelectorAll('.pc')).toHaveLength(5);
    fireEvent.click(screen.getByRole('button', { name: 'three of hearts' }));
    fireEvent.click(screen.getByRole('button', { name: 'five of hearts' }));
    fireEvent.click(screen.getByRole('button', { name: /^Bob/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Ask Bob for the 5♥' }));
    expect(send).toHaveBeenCalledWith({ type: 'ask', target: 'p2', card: '5h' });
  });

  it('an ask plays out: the question, then the answer', async () => {
    let s = game(HANDS);
    const { update } = mount(s, 'p2');
    await wait(200);
    s = act_(s, 0, { type: 'ask', target: 'p2', card: '5h' });
    update(s);
    await wait(500);
    expect(screen.getByText('Got the 5♥?')).toBeInTheDocument();
    await wait(1100);
    expect(screen.getByText('Here you go')).toBeInTheDocument();
  });

  it('claim a set: name who holds each card, and the set lights up for your team', async () => {
    let s = game([['2h', '3h', '4h', '5h', 'Xr'], ['8c', 'Tc'], ['6h', '7h', '9s'], ['Js', 'Qs', '8d']]);
    const { send, update } = mount(s);
    await wait(200);
    fireEvent.click(screen.getByRole('button', { name: 'Claim a set' }));
    fireEvent.click(screen.getByRole('button', { name: 'Low ♥' }));
    expect(screen.getByRole('button', { name: 'Claim Low ♥' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '6♥: Cara' }));
    fireEvent.click(screen.getByRole('button', { name: '7♥: Cara' }));
    fireEvent.click(screen.getByRole('button', { name: 'Claim Low ♥' }));
    const holders = { '2h': 'p1', '3h': 'p1', '4h': 'p1', '5h': 'p1', '6h': 'p3', '7h': 'p3' };
    expect(send).toHaveBeenCalledWith({ type: 'claim', set: 'loh', holders });

    s = act_(s, 0, { type: 'claim', set: 'loh', holders });
    update(s);
    expect(await screen.findByText('Right! Your team wins the set', undefined, { timeout: 2000 })).toBeInTheDocument();
    await wait(1900);
    expect(screen.getByRole('img', { name: 'Low ♥ (2–7): won by Team Gold' })).toBeInTheDocument();
    // Your team picks who goes next.
    expect(screen.getByText('Your team won the set: pick who goes next')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Cara/ }));
    expect(send).toHaveBeenLastCalledWith({ type: 'next', player: 'p3' });
  });

  it('a misclaim gives the set to the other team', async () => {
    let s = game(HANDS);
    const { update } = mount(s, 'p2');
    await wait(200);
    s = act_(s, 0, { type: 'claim', set: 'loh', holders: { '2h': 'p1', '3h': 'p1', '4h': 'p1', '5h': 'p3', '6h': 'p3', '7h': 'p3' } });
    update(s);
    expect(await screen.findByText('Misclaim — Your team gets it', undefined, { timeout: 2000 })).toBeInTheDocument();
    await wait(1900);
    expect(screen.getByRole('img', { name: 'Low ♥ (2–7): won by Team Teal' })).toBeInTheDocument();
  });

  it('under the null-set rule a misclaim gives the set to nobody', async () => {
    let s = game(HANDS);
    s.misclaim = 'null';
    const { update } = mount(s, 'p2');
    await wait(200);
    s = act_(s, 0, { type: 'claim', set: 'loh', holders: { '2h': 'p1', '3h': 'p1', '4h': 'p1', '5h': 'p3', '6h': 'p3', '7h': 'p3' } });
    update(s);
    expect(await screen.findByText('Misclaim — null set, nobody gets it', undefined, { timeout: 2000 })).toBeInTheDocument();
    await wait(1900);
    expect(screen.getByRole('img', { name: 'Low ♥ (2–7): null set, nobody’s' })).toBeInTheDocument();
    expect(screen.getByText(/1 null ·/)).toBeInTheDocument();
  });

  it('spectators see the hands as backs', async () => {
    mount(game(HANDS), 'zz');
    await wait(200);
    expect(screen.getAllByRole('img', { name: '3 cards' })).toHaveLength(3);
    expect(screen.getByRole('img', { name: '4 cards' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Your hand' })).toBeNull();
  });
});
