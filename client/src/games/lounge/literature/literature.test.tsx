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

const LOH = SETS.findIndex((x) => x.id === 'loh');
const HOLDERS = { '2h': 'p1', '3h': 'p1', '4h': 'p1', '5h': 'p3', '6h': 'p3', '7h': 'p3' };
/** Everything claimed but Low ♥ (Alice holds 2–4♥, Cara 5–7♥); `owners` for the other eight sets. */
function endgame(owners: (0 | 1 | 'null')[]): LiteratureState {
  const s = game([['2h', '3h', '4h'], [], ['5h', '6h', '7h'], []]);
  let j = 0;
  s.claimed = SETS.map((_, k) => (k === LOH ? null : owners[j++])) as never;
  return s;
}
async function until(done: () => boolean, tries = 16) {
  for (let k = 0; k < tries && !done(); k++) {
    const b = screen.queryByRole('button', { name: /Tap to skip/ });
    if (b) fireEvent.click(b);
    await wait(400);
  }
}

describe('LiteratureGame — turns, picks and the end', () => {
  it('walks the ask prompts: set, card, person; switches to claiming and back', async () => {
    const { send } = mount(game(HANDS));
    await wait(200);
    expect(screen.getByText('Your turn — tap a card in your hand to pick its set')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'two of hearts' }));
    expect(screen.getByText('Which card of Low ♥ do you want?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'six of hearts' }));
    expect(screen.getByText('Who do you want to ask for the 6♥?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'six of hearts' })); // tap again: dropped
    expect(screen.getByText('Which card of Low ♥ do you want?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'three of hearts' })); // same set again: unpicked
    expect(screen.getByText('Your turn — tap a card in your hand to pick its set')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Claim a set' }));
    expect(screen.getByText('Pick a set to claim')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ask for a card' }));
    expect(screen.getByRole('button', { name: 'Ask' })).toBeDisabled();
    expect(send).not.toHaveBeenCalled();
  });

  it('a failed ask: “No”, and the turn passes', async () => {
    let s = game(HANDS);
    const { update } = mount(s, 'p3');
    await wait(200);
    expect(screen.getByText('Alice is asking…')).toBeInTheDocument();
    s = act_(s, 0, { type: 'ask', target: 'p4', card: '5h' });
    update(s);
    expect(await screen.findByText('Dan, got the 5♥?', {}, { timeout: 2000 })).toBeInTheDocument();
    expect(await screen.findByText('No', {}, { timeout: 2000 })).toBeInTheDocument();
  });

  it('after a good ask you go again', async () => {
    let s = game([['2h', '9s', 'Xr'], ['5h', '8c'], ['6h', '7h'], ['Js', 'Qs']]);
    s = act_(s, 0, { type: 'ask', target: 'p2', card: '5h' });
    mount(s);
    await wait(200);
    expect(screen.getByText('Got it! Ask again — tap a card in your hand to pick its set')).toBeInTheDocument();
  });

  it('after a claim the team picks; picking yourself says “I’ll go”', async () => {
    let s = game([['2h', '3h', '4h', '5h', '9s'], ['8c', 'Tc'], ['6h', '7h', 'Ts'], ['Js', 'Qs', '8d']]);
    s = act_(s, 0, { type: 'claim', set: 'loh', holders: { '2h': 'p1', '3h': 'p1', '4h': 'p1', '5h': 'p1', '6h': 'p3', '7h': 'p3' } });
    const { send, update } = mount(s, 'p2');
    await wait(200);
    expect(screen.getByText('Team Gold is picking who goes next…')).toBeInTheDocument();
    s = act_(s, 0, { type: 'next', player: 'p1' });
    update(s);
    expect(await screen.findByText('I’ll go', {}, { timeout: 2000 })).toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();
  });

  it('the other team picks after a misclaim', async () => {
    let s = game(HANDS);
    s = act_(s, 0, { type: 'claim', set: 'loh', holders: { '2h': 'p1', '3h': 'p1', '4h': 'p1', '5h': 'p3', '6h': 'p3', '7h': 'p3' } });
    const { send } = mount(s, 'p2');
    await wait(200);
    expect(screen.getByText('Your team won the set: pick who goes next')).toBeInTheDocument();
    const group = screen.getByRole('group', { name: 'Who goes next' });
    fireEvent.click(group.querySelector('button')!);
    expect(send).toHaveBeenCalledWith({ type: 'next', player: expect.stringMatching(/^p[24]$/) });
  });

  it('turns handed on: “Over to …” and “Out of cards”', async () => {
    let s = game(HANDS);
    const { update } = mount(s, 'p4');
    await wait(200);
    s = structuredClone(s);
    s.log.push({ seq: 1, kind: 'next', by: 2, to: 0, reason: 'claim' }, { seq: 2, kind: 'next', by: null, to: 2, reason: 'empty' }, { seq: 3, kind: 'next', by: null, to: 1, reason: 'claim' });
    s.seq = 3;
    s.turn = 2;
    update(s);
    expect(await screen.findByText('Over to Alice', {}, { timeout: 2000 })).toBeInTheDocument();
    expect(await screen.findByText('Out of cards — over to Cara', {}, { timeout: 2000 })).toBeInTheDocument();
  });

  it('nobody to ask: claim the last set, win the game', async () => {
    let s = endgame([0, 0, 0, 0, 1, 1, 1, 1]);
    const { send, update } = mount(s);
    await wait(200);
    expect(screen.getByText('Nobody to ask: claim a set')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ask for a card' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Low ♥' }));
    expect(screen.getByText('Nobody to ask: claim a set')).toBeInTheDocument(); // still: there's no asking to go back to
    for (const c of ['5♥', '6♥', '7♥']) fireEvent.click(screen.getByRole('button', { name: `${c}: Cara` }));
    fireEvent.click(screen.getByRole('button', { name: 'Claim Low ♥' }));
    expect(send).toHaveBeenCalledWith({ type: 'claim', set: 'loh', holders: HOLDERS });
    s = act_(s, 0, { type: 'claim', set: 'loh', holders: HOLDERS });
    update(s);
    expect(s.over).toBe(true);
    expect(await screen.findByRole('button', { name: /^Your team wins!\. 5 sets to 4/ }, { timeout: 4000 })).toBeInTheDocument();
    await until(() => !!screen.queryByRole('heading', { name: 'Sets won' }));
    expect(screen.getByText('Your team wins!')).toBeInTheDocument();
  }, 15_000);

  it('the final sheet: a loss, a spectator’s view, and a tie with null sets', async () => {
    const won = (owners: (0 | 1 | 'null')[], last: 0 | 1 | 'null') => {
      const s = endgame(owners);
      s.claimed[LOH] = last as never;
      s.over = true;
      s.hands = [[], [], [], []];
      return s;
    };
    const a = mount(won([1, 1, 1, 1, 0, 0, 0, 0], 1), 'p1');
    await wait(100);
    expect(screen.getByText('Your team lost this one')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Sets won' })).toBeInTheDocument();
    a.unmount();
    const b = mount(won([1, 1, 1, 1, 0, 0, 0, 0], 1), 'zz');
    await wait(100);
    expect(screen.getByText('Team Teal wins')).toBeInTheDocument();
    b.unmount();
    mount(won([1, 1, 1, 1, 0, 0, 0, 0], 'null'), 'p1');
    await wait(100);
    expect(screen.getByText('It’s a tie!')).toBeInTheDocument();
    expect(screen.getByText('Null sets')).toBeInTheDocument();
  });

  it('on a phone the tiles shorten their names', async () => {
    const d = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 400 });
    try {
      const s = game(HANDS);
      s.claimed[0] = 0;
      mount(s);
      await wait(100);
        expect(screen.getByText('8s ★')).toBeInTheDocument();
      expect(screen.getByText('+ ★★')).toBeInTheDocument();
      expect(screen.getByText('Lo ♥')).toBeInTheDocument();
    } finally {
      if (d) Object.defineProperty(HTMLElement.prototype, 'clientWidth', d);
    }
  });
});

