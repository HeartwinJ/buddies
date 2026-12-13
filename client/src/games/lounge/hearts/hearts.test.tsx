import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { MotionGlobalConfig } from 'motion/react';

vi.mock('../../../net.ts', async () => (await import('../../../test/fakeNet.ts')).fakeNetModule);

import { TRICK_MS, clock, hearts as G, type HeartsState } from '../../../../../shared/games/hearts.ts';
import { isError } from '../../../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../../../test/fakeNet.ts';
import { renderWithTheme } from '../../../test/render.tsx';
import HeartsGame from './HeartsGame.tsx';
import { ringLayout } from '../cardroom/ring.ts';

MotionGlobalConfig.skipAnimations = true;

const P = ['p1', 'p2', 'p3', 'p4'];
const NAMES: Record<string, string> = { p1: 'Alice', p2: 'Bob', p3: 'Cara', p4: 'Dan' };
const nameOf = (id: string) => NAMES[id] ?? '?';
let now = 1_000_000;
clock.now = () => now;

const newGame = () => G.setup({ players: P, options: {}, random: () => 0.3 });
/** A hand in play with the given hands; seat 0 leads unless `turn`. */
function inPlay(hands: string[][], turn = 0): HeartsState {
  const s = newGame();
  Object.assign(s, { phase: 'play', hands: hands.map((h) => [...h]), turn, trick: [], tricksPlayed: 1, passes: hands.map(() => []) });
  return s;
}
function act_(s: HeartsState, seat: number, a: object) {
  const r = G.action(s, s.players[seat], a as never, () => 0.3, { hostId: 'p1' } as never);
  if (isError(r)) throw new Error(r.error);
  return r.state;
}

function mount(s: HeartsState, me = 'p1') {
  const ps = P.map((_, i) => makePlayer(i + 1));
  const room = (st: HeartsState) => makeRoom({ you: me, players: ps, status: 'playing', selectedGame: 'hearts', game: { id: 'hearts', seats: P, view: G.view(st, me), result: null } });
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: HeartsState) => <HeartsGame view={G.view(st, me)} room={room(st)} seats={P} me={me} send={send} nameOf={nameOf} />;
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: HeartsState) => utils.rerender(ui(st)), ...utils };
}
const wait = (ms: number) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
const cardBtn = (name: string) => screen.getByRole('button', { name });

describe('card room ring', () => {
  it('puts you at the bottom and keeps 2–8 plates and play spots apart', () => {
    for (const portrait of [false, true]) {
      for (let n = 2; n <= 8; n++) {
        for (let me = 0; me < n; me++) {
          const L = ringLayout(n, me, portrait);
          expect(L.seats[me].plate.y).toBe(Math.max(...L.seats.map((s) => s.plate.y)));
          for (let a = 0; a < n; a++)
            for (let b = a + 1; b < n; b++) {
              const p = L.seats[a].plate,
                q = L.seats[b].plate;
              expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThan(portrait ? 100 : 120);
              if (n <= 4) expect(Math.hypot(L.seats[a].play.x - L.seats[b].play.x, L.seats[a].play.y - L.seats[b].play.y)).toBeGreaterThan(L.cardW);
            }
        }
      }
    }
  });
});

describe('HeartsGame', () => {
  it('passes three cards', async () => {
    const s = newGame();
    const { send } = mount(s);
    await wait(1500); // the deal
    const hand = screen.getByRole('group', { name: 'Your hand' });
    for (const b of [...hand.querySelectorAll('button')].slice(0, 3)) fireEvent.click(b);
    const pass = screen.getByRole('button', { name: /^Pass / });
    expect(pass).toBeEnabled();
    fireEvent.click(pass);
    expect(send).toHaveBeenCalledWith({ type: 'pass', cards: expect.any(Array) });
  });

  it('plays a card with two taps, held until the last card has landed', async () => {
    let s = inPlay([['2c', '3s'], ['Kc', '4s'], ['5c', '5s'], ['6c', '6s']], 3);
    const { send, update } = mount(s);
    await act(async () => {});
    s = act_(s, 3, { type: 'play', card: '6c' });
    update(s);
    // Dan's card is still landing: taps do nothing yet.
    fireEvent.click(cardBtn('two of clubs'));
    fireEvent.click(cardBtn('two of clubs'));
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /^Play/ })).toBeDisabled();
    await wait(900);
    fireEvent.click(cardBtn('two of clubs'));
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(cardBtn('two of clubs'));
    expect(send).toHaveBeenCalledWith({ type: 'play', card: '2c' });
  });

  it('a finished trick is swept to the winner’s pile, with its points', async () => {
    let s = inPlay([['2c', '3s'], ['Kc', '4s'], ['5h', '5s'], ['6c', '6s']]);
    s.heartsBroken = false;
    const { update } = mount(s, 'p2');
    await act(async () => {});
    for (const [seat, card] of [[0, '2c'], [1, 'Kc'], [2, '5h'], [3, '6c']] as const) s = act_(s, seat, { type: 'play', card });
    now += TRICK_MS;
    G.tick!(s, now, () => 0.3);
    update(s); // the whole trick and its clearing arrive at once
    expect(screen.queryByRole('img', { name: 'king of clubs' })).toBeNull();
    await wait(4500);
    expect(screen.getByText('♥ 1')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'king of clubs' })).toBeNull(); // swept
  }, 10_000);

  it('spectators see the others’ hands as backs, and no hand of their own', async () => {
    mount(newGame(), 'zz');
    await wait(1500);
    expect(screen.getAllByRole('img', { name: '13 cards' })).toHaveLength(4);
    expect(screen.queryByRole('group', { name: 'Your hand' })).toBeNull();
  });
});
