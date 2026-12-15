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

async function until(done: () => boolean, tries = 16) {
  for (let k = 0; k < tries && !done(); k++) {
    const b = screen.queryByRole('button', { name: /Tap to skip/ });
    if (b) fireEvent.click(b);
    await wait(400);
  }
}
/** The last trick of a hand: Alice leads the Q♠, Bob sloughs the A♥ (breaking hearts). */
function lastTrick(points = [0, 0, 0, 0], scores = [0, 0, 0, 0]) {
  const s = inPlay([['Qs'], ['Ah'], ['2s'], ['3s']]);
  Object.assign(s, { tricksPlayed: 12, heartsBroken: false, points: [...points], scores: [...scores] });
  return s;
}
function finishTrick(s: HeartsState) {
  for (const [seat, card] of [[0, 'Qs'], [1, 'Ah'], [2, '2s'], [3, '3s']] as const) s = act_(s, seat, { type: 'play', card });
  return s;
}

describe('HeartsGame — passing and the end of a hand', () => {
  it('the opening deal flies four backs to each seat, then clears', async () => {
    mount(newGame());
    expect(screen.getByText('Dealing…')).toBeInTheDocument();
    await wait(400);
    expect(document.querySelectorAll('.cr-fly')).toHaveLength(16);
    await wait(1300);
    expect(document.querySelectorAll('.cr-fly')).toHaveLength(0);
  });

  it('the pass: pick three (a fourth replaces the oldest), wait for the others, then the swap plays out', async () => {
    let s = newGame();
    const { send, update } = mount(s);
    await wait(1500);
    expect(screen.getByText(/pass left/)).toBeInTheDocument();
    expect(screen.getByText('Pick 3 more')).toBeInTheDocument();
    s = act_(s, 1, { type: 'pass', cards: s.hands[1].slice(0, 3) });
    update(s);
    expect(screen.getByText('1 of 4 ready')).toBeInTheDocument();
    expect(screen.getByText('passed ✓')).toBeInTheDocument();
    const btns = () => [...screen.getByRole('group', { name: 'Your hand' }).querySelectorAll('button')];
    fireEvent.click(btns()[0]);
    fireEvent.click(btns()[0]); // tap again: dropped
    expect(screen.getByText('Pick 3 more')).toBeInTheDocument();
    for (const k of [0, 1, 2, 3]) fireEvent.click(btns()[k]);
    const passBtn = screen.getByRole('button', { name: /^Pass .* to Bob$/ });
    fireEvent.click(passBtn);
    const sent = send.mock.calls.at(-1)![0] as { cards: string[] };
    expect(sent.cards).toHaveLength(3);
    s = act_(s, 0, { type: 'pass', cards: sent.cards });
    update(s);
    expect(screen.getByText('Waiting for the others to pass…')).toBeInTheDocument();
    s = act_(s, 2, { type: 'pass', cards: s.hands[2].slice(0, 3) });
    s = act_(s, 3, { type: 'pass', cards: s.hands[3].slice(0, 3) });
    update(s);
    expect(s.phase).toBe('play');
    await until(() => !!screen.queryByText(/to play|Your lead/));
    const lead = s.turn;
    expect(screen.getByText(lead === 0 ? 'Your lead — the 2♣' : `${NAMES[P[lead]]} to play`)).toBeInTheDocument();
  }, 15_000);

  it('a spectator sees players choosing', async () => {
    mount(newGame(), 'zz');
    await wait(1500);
    expect(screen.getByText('Players are choosing cards to pass')).toBeInTheDocument();
    expect(screen.getAllByText('choosing…')).toHaveLength(4);
  });

  it('the last trick: hearts break, you take the Queen, the hand ends clean for the others', async () => {
    let s = lastTrick();
    const { send, update } = mount(s);
    await act(async () => {});
    expect(screen.getByText('Your lead — hearts aren’t broken yet')).toBeInTheDocument();
    s = finishTrick(s);
    update(s);
    expect(await screen.findByRole('button', { name: /^Hearts broken\. Bob plays the first heart/ }, { timeout: 3000 })).toBeInTheDocument();
    expect(await screen.findByText('Q♠!', {}, { timeout: 3000 })).toBeInTheDocument();
    await until(() => !!screen.queryByText('You take the trick'));
    expect(screen.getByText('You take the trick')).toBeInTheDocument();
    now += TRICK_MS;
    G.tick!(s, now, () => 0.3);
    expect(s.phase).toBe('handEnd');
    update(s);
    expect(await screen.findByRole('button', { name: /^You take the Queen/ }, { timeout: 3000 })).toBeInTheDocument();
    await until(() => !!screen.queryByRole('heading', { name: 'After hand 1' }));
    expect(screen.getByRole('heading', { name: 'After hand 1' })).toBeInTheDocument();
    expect(screen.getByText('+14')).toBeInTheDocument();
    expect(screen.getByText('Hand 1 done')).toBeInTheDocument();
    expect(screen.getByText('0s')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next hand' }));
    expect(send).toHaveBeenLastCalledWith({ type: 'ready' });
    s = act_(s, 0, { type: 'ready' });
    update(s);
    expect(screen.getByRole('button', { name: 'Waiting for others…' })).toBeDisabled();
  }, 20_000);

  it('shooting the moon', async () => {
    let s = lastTrick([12, 0, 0, 0]);
    const { update } = mount(s, 'p3');
    await act(async () => {});
    s = finishTrick(s);
    now += TRICK_MS;
    G.tick!(s, now, () => 0.3);
    update(s);
    expect(await screen.findByRole('button', { name: /^Shot the moon!\. Alice takes all 26/ }, { timeout: 8000 })).toBeInTheDocument();
    await until(() => !!screen.queryByRole('heading', { name: 'After hand 1' }));
    expect(screen.getByText('🌙 0')).toBeInTheDocument();
    expect(screen.getAllByText('+26')).toHaveLength(3);
  }, 20_000);

  it('reaching the target ends the game; lowest score wins', async () => {
    let s = lastTrick([0, 0, 0, 0], [90, 0, 5, 5]);
    const { update } = mount(s, 'p2');
    await act(async () => {});
    s = finishTrick(s);
    now += TRICK_MS;
    G.tick!(s, now, () => 0.3);
    expect(s.phase).toBe('over');
    update(s);
    await until(() => !!screen.queryByText('You win — lowest score!'), 30);
    expect(screen.getByRole('heading', { name: 'Final scores' })).toBeInTheDocument();
    expect(screen.getAllByText(/2nd/).length).toBeGreaterThan(0);
  }, 20_000);

  it('a lost game, from Alice’s seat', async () => {
    let s = lastTrick([0, 0, 0, 0], [90, 0, 0, 0]);
    const { update } = mount(s);
    await act(async () => {});
    s = finishTrick(s);
    now += TRICK_MS;
    G.tick!(s, now, () => 0.3);
    update(s);
    await until(() => !!screen.queryByText('Game over'), 30);
    expect(screen.getByText('Game over')).toBeInTheDocument();
  }, 20_000);

  it('following suit, and selecting then pressing Play', async () => {
    let s = inPlay([['Kc', '3s', '4h'], ['6c', '4s', '5h'], ['5c', '5s', '6h'], ['2c', '6s', '7h']], 3);
    s.tricksPlayed = 1;
    const { send, update } = mount(s);
    await act(async () => {});
    s = act_(s, 3, { type: 'play', card: '2c' });
    update(s);
    await until(() => !!screen.queryByText('Follow suit'));
    expect(screen.getByText('Follow suit')).toBeInTheDocument();
    fireEvent.click(cardBtn('king of clubs'));
    expect(screen.getByText(/again, or press Play/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Play K/ }));
    expect(send).toHaveBeenLastCalledWith({ type: 'play', card: 'Kc' });
  });

  it('can’t follow: anything allowed', async () => {
    let s = inPlay([['3s', '4h'], ['6c', '4s'], ['5c', '5s'], ['2c', '6s']], 3);
    s.heartsBroken = true;
    const { update } = mount(s);
    await act(async () => {});
    s = act_(s, 3, { type: 'play', card: '2c' });
    update(s);
    expect(await screen.findByText('You can’t follow — play anything allowed', {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByText('♥ broken')).toBeInTheDocument();
  });
});

