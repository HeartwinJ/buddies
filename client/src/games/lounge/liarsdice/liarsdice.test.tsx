import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { MotionGlobalConfig } from 'motion/react';

vi.mock('../../../net.ts', async () => (await import('../../../test/fakeNet.ts')).fakeNetModule);

import { clock, liarsdice as G, revealShowMs, type LiarsState } from '../../../../../shared/games/liarsdice.ts';
import { isError } from '../../../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../../../test/fakeNet.ts';
import { renderWithTheme } from '../../../test/render.tsx';
import LiarsDiceGame, { byRound } from './LiarsDiceGame.tsx';
import { clusterAt, ldLayout } from './layout.ts';

MotionGlobalConfig.skipAnimations = true;

const P = ['p1', 'p2', 'p3'];
const NAMES: Record<string, string> = { p1: 'Alice', p2: 'Bob', p3: 'Cara' };
const nameOf = (id: string) => NAMES[id] ?? '?';
let now = Date.now();
clock.now = () => now;

function newGame(dice: number[][], players = P.slice(0, dice.length)) {
  const s = G.setup({ players, options: {}, random: () => 0.3 });
  s.dice = dice.map((d) => [...d]);
  return s;
}
function act_(s: LiarsState, seat: number, a: object) {
  const r = G.action(s, s.players[seat], a as never, () => 0.3, { hostId: 'p1' } as never);
  if (isError(r)) throw new Error(r.error);
  return r.state;
}

function mount(s: LiarsState, me = 'p1') {
  const players = s.players;
  const ps = players.map((_, i) => makePlayer(i + 1));
  const room = (st: LiarsState) => makeRoom({ you: me, players: ps, status: 'playing', selectedGame: 'liarsdice', game: { id: 'liarsdice', seats: players, view: G.view(st, me), result: null } });
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: LiarsState) => <LiarsDiceGame view={G.view(st, me)} room={room(st)} seats={players} me={me} send={send} nameOf={nameOf} />;
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: LiarsState) => utils.rerender(ui(st)), ...utils };
}

const wait = (ms: number) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
const faces = () => screen.queryAllByRole('img', { name: /^a (one|two|three|four|five|six)$/ });

describe('liar’s dice layout', () => {
  it('puts you at the bottom and keeps 2–6 plates and cups apart', () => {
    for (const portrait of [false, true]) {
      for (let n = 2; n <= 6; n++) {
        for (let me = 0; me < n; me++) {
          const L = ldLayout(n, me, portrait);
          const ys = L.seats.map((s) => s.plate.y);
          expect(L.seats[me].plate.y).toBe(Math.max(...ys));
          for (let a = 0; a < n; a++) {
            for (let b = a + 1; b < n; b++) {
              const p = L.seats[a].plate,
                q = L.seats[b].plate;
              expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThan(portrait ? 100 : 120);
              if (a !== me && b !== me) expect(Math.hypot(L.seats[a].cup.x - L.seats[b].cup.x, L.seats[a].cup.y - L.seats[b].cup.y), `cups ${a},${b}/${n}`).toBeGreaterThan(L.cupW);
            }
            if (a === me) continue;
            const c = L.seats[a].cup;
            expect(Math.abs(c.x - L.plaque.x) > (portrait ? 80 : 100) + L.cupW / 2 || Math.abs(c.y - L.plaque.y) > 55 + L.cupW / 2, `cup ${a}/${n} on the plaque`).toBe(true);
            // Dice under a cup stay on the felt and clear of the plaque.
            for (let k = 0; k < 5; k++) {
              const d = clusterAt(L, a, k, 5);
              expect(d.x).toBeGreaterThan(L.table.left + 20);
              expect(d.x).toBeLessThan(L.table.left + L.table.width - 20);
              expect(Math.abs(d.x - L.plaque.x) > 95 || Math.abs(d.y - L.plaque.y) > 60, `die ${k} of seat ${a}/${n} on the plaque`).toBe(true);
            }
          }
        }
      }
    }
  });
});

describe('byRound', () => {
  it('tags entries with their round, including a cut-off start', () => {
    const log = [
      { seq: 5, kind: 'bid', by: 0, qty: 2, face: 3 },
      { seq: 6, kind: 'call', by: 1, spot: false },
      { seq: 7, kind: 'round', round: 4, opener: 1 },
      { seq: 8, kind: 'bid', by: 1, qty: 1, face: 2 },
    ] as never;
    expect(byRound(log, 4).map((x) => x.round)).toEqual([3, 3, 4, 4]);
  });
});

describe('LiarsDiceGame', () => {
  it('shows your dice, hides theirs, and bids from the picker', async () => {
    const s = newGame([
      [2, 2, 3, 5, 6],
      [1, 1, 1, 1, 1],
    ]);
    const { send } = mount(s, 'p1');
    await wait(1300); // the opening shake
    expect(faces().length).toBe(5);
    fireEvent.click(screen.getByRole('radio', { name: 'Bid on fives' }));
    fireEvent.click(screen.getByRole('button', { name: 'More dice' }));
    fireEvent.click(screen.getByRole('button', { name: 'Bid 2 fives' }));
    expect(send).toHaveBeenCalledWith({ type: 'bid', qty: 2, face: 5 });
    expect(screen.queryByRole('button', { name: 'Liar!' })).toBeNull();
  });

  it('holds your move until a fresh bid has landed, then offers Liar!', async () => {
    let s = newGame([
      [2, 2, 3, 5, 6],
      [4, 4, 4, 1, 1],
    ]);
    const { send, update } = mount(s, 'p2');
    await act(async () => {});
    s = act_(s, 0, { type: 'bid', qty: 3, face: 4 });
    update(s);
    const liar = screen.getByRole('button', { name: 'Liar!' });
    expect(liar).toBeDisabled();
    await wait(2000); // the opening shake, then the bid
    expect(liar).toBeEnabled();
    expect(screen.getByLabelText('Current bid: 3 fours by Alice')).toBeInTheDocument();
    fireEvent.click(liar);
    expect(send).toHaveBeenCalledWith({ type: 'liar' });
  });

  it('a call lifts the cups one by one and tallies the count', async () => {
    let s = newGame([
      [2, 2, 3, 5, 6],
      [4, 4, 4, 1, 1],
    ]);
    const { update } = mount(s, 'p1');
    await wait(1300);
    s = act_(s, 0, { type: 'bid', qty: 6, face: 4 });
    s = act_(s, 1, { type: 'liar' });
    update(s);
    // Before any cup comes up, only your own dice are visible.
    expect(faces().length).toBe(5);
    await wait(revealShowMs(s.reveal!) + 1500); // the bid, then the reveal
    expect(faces().length).toBe(9); // the loser (you: 5 counted, not 6) lost a die
    expect(screen.getByLabelText('Bid 6 fours, counted 5')).toBeInTheDocument();
    expect(screen.getByText('Next round coming up')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next round' })).toBeEnabled();
  }, 15_000);

  it('joining mid-reveal shows every cup up at once', async () => {
    let s = newGame([
      [2, 2, 3, 5, 6],
      [4, 4, 4, 1, 1],
      [6, 6],
    ]);
    s = act_(s, 0, { type: 'bid', qty: 2, face: 6 });
    s = act_(s, 1, { type: 'liar' });
    mount(s, 'zz');
    await act(async () => {});
    expect(faces().length).toBe(11); // 12 at the call; the loser's die is already gone
    expect(screen.queryByRole('button', { name: 'Next round' })).toBeNull();
  });

  it('spectators see no dice while bidding', async () => {
    const s = newGame([
      [2, 2, 3, 5, 6],
      [4, 4, 4, 1, 1],
    ]);
    mount(s, 'zz');
    await wait(1300);
    expect(faces().length).toBe(0);
    expect(screen.queryByRole('radio', { name: 'Bid on fives' })).toBeNull();
  });
});

async function until(done: () => boolean, tries = 30) {
  for (let k = 0; k < tries && !done(); k++) {
    const b = screen.queryByRole('button', { name: /Tap to skip/ });
    if (b) fireEvent.click(b);
    await wait(300);
  }
}
const spotGame = (dice: number[][]) => {
  const s = G.setup({ players: P.slice(0, dice.length), options: { spotOn: 'on' }, random: () => 0.3 });
  s.dice = dice.map((d) => [...d]);
  return s;
};

describe('LiarsDiceGame — calls, spot on and the end', () => {
  it('steps the quantity down and up, and calls Spot on (earlier bids listed)', async () => {
    let s = spotGame([
      [2, 2, 3, 5, 6],
      [4, 4, 4, 1, 1],
    ]);
    const { send, update } = mount(s, 'p2');
    await wait(1300);
    s = act_(s, 0, { type: 'bid', qty: 1, face: 2 });
    s = act_(s, 1, { type: 'bid', qty: 2, face: 3 });
    s = act_(s, 0, { type: 'bid', qty: 3, face: 3 });
    update(s);
    await until(() => !!screen.queryByRole('button', { name: 'Spot on' }) && screen.getByRole('button', { name: 'Spot on' }).hasAttribute('disabled') === false);
    expect(screen.getByRole('list', { name: 'Earlier bids this round' }).querySelectorAll('li')).toHaveLength(2);
    fireEvent.click(screen.getByRole('radio', { name: 'Bid on fours' }));
    const label = () => (screen.getByRole('button', { name: /^Bid \d/ }).textContent ?? '');
    const start = label();
    fireEvent.click(screen.getByRole('button', { name: 'More dice' }));
    fireEvent.click(screen.getByRole('button', { name: 'More dice' }));
    fireEvent.click(screen.getByRole('button', { name: 'Fewer dice' }));
    expect(label()).not.toBe(start);
    fireEvent.click(screen.getByRole('button', { name: 'Spot on' }));
    expect(send).toHaveBeenLastCalledWith({ type: 'spot' });
  }, 15_000);

  it('spot on, exactly right: the caller wins a die back', async () => {
    let s = spotGame([
      [2, 2, 3, 5],
      [4, 4, 4, 1, 1],
    ]);
    const { update } = mount(s, 'p1');
    await wait(1300);
    s = act_(s, 0, { type: 'bid', qty: 5, face: 4 });
    s = act_(s, 1, { type: 'spot' });
    update(s);
    expect(await screen.findByRole('button', { name: /^Spot on!\. Exactly 5 fours/ }, { timeout: 8000 })).toBeInTheDocument();
  }, 15_000);

  it('spot on, wrong: “Not quite”', async () => {
    let s = spotGame([
      [2, 2, 3, 5, 6],
      [4, 4, 4, 1, 1],
    ]);
    const { update } = mount(s, 'p1');
    await wait(1300);
    s = act_(s, 0, { type: 'bid', qty: 4, face: 4 });
    s = act_(s, 1, { type: 'spot' });
    update(s);
    expect(await screen.findByRole('button', { name: /^Not quite\. 5, not 4 — Bob loses a die/ }, { timeout: 8000 })).toBeInTheDocument();
  }, 15_000);

  it('a bid that holds: “It’s true”, and you press Next round', async () => {
    let s = newGame([
      [2, 2, 3, 5, 6],
      [4, 4, 4, 1, 1],
    ]);
    const { send, update } = mount(s, 'p1');
    await wait(1300);
    s = act_(s, 0, { type: 'bid', qty: 4, face: 4 });
    s = act_(s, 1, { type: 'liar' });
    update(s);
    expect(await screen.findByRole('button', { name: /^It’s true\. 5 counted — Bob loses a die/ }, { timeout: 8000 })).toBeInTheDocument();
    await until(() => !!screen.queryByRole('button', { name: 'Next round' }) && !screen.getByRole('button', { name: 'Next round' }).hasAttribute('disabled'));
    fireEvent.click(screen.getByRole('button', { name: 'Next round' }));
    expect(send).toHaveBeenLastCalledWith({ type: 'ready' });
    s = act_(s, 0, { type: 'ready' });
    update(s);
    expect(screen.getByRole('button', { name: 'Waiting for others…' })).toBeDisabled();
  }, 15_000);

  it('losing the last die knocks you out and ends the game', async () => {
    let s = newGame([[2, 2, 3], [4]]);
    const { update } = mount(s, 'p1');
    await wait(1300);
    s = act_(s, 0, { type: 'bid', qty: 2, face: 2 });
    s = act_(s, 1, { type: 'liar' });
    expect(s.phase).toBe('over');
    update(s);
    expect(await screen.findByRole('button', { name: /^Bob is out\. Finished 2nd/ }, { timeout: 10000 })).toBeInTheDocument();
    await until(() => !!screen.queryByRole('heading', { name: 'Final standings' }));
    expect(screen.getByRole('heading', { name: 'Final standings' })).toBeInTheDocument();
    expect(screen.getByText('3 dice left')).toBeInTheDocument();
  }, 20_000);
});

