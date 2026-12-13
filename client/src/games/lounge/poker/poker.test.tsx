import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { MotionGlobalConfig } from 'motion/react';

vi.mock('../../../net.ts', async () => (await import('../../../test/fakeNet.ts')).fakeNetModule);

import { clock, poker as G, type PokerState } from '../../../../../shared/games/poker.ts';
import { isError } from '../../../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../../../test/fakeNet.ts';
import { renderWithTheme } from '../../../test/render.tsx';
import PokerGame, { handEntries } from './PokerGame.tsx';
import { holeAt, pkLayout } from './layout.ts';

MotionGlobalConfig.skipAnimations = true;

const P = ['p1', 'p2', 'p3'];
const NAMES: Record<string, string> = { p1: 'Alice', p2: 'Bob', p3: 'Cara' };
const nameOf = (id: string) => NAMES[id] ?? '?';
let now = Date.now();
clock.now = () => now;

const newGame = (players = P) => G.setup({ players, options: {}, random: () => 0.3 });
function act_(s: PokerState, seat: number, a: object) {
  const r = G.action(s, s.seats[seat].id, a as never, () => 0.3, { hostId: 'p1' } as never);
  if (isError(r)) throw new Error(r.error);
  return r.state;
}

function mount(s: PokerState, me = 'p1', players = P) {
  const ps = players.map((_, i) => makePlayer(i + 1));
  const room = (st: PokerState) => makeRoom({ you: me, players: ps, status: 'playing', selectedGame: 'poker', game: { id: 'poker', seats: players, view: G.view(st, me), result: null } });
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: PokerState) => <PokerGame view={G.view(st, me)} room={room(st)} seats={players} me={me} send={send} nameOf={nameOf} />;
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: PokerState) => utils.rerender(ui(st)), ...utils };
}

describe('poker layout', () => {
  it('puts you at the bottom and spreads 2–8 seats round the rail without touching', () => {
    for (const portrait of [false, true]) {
      for (let n = 2; n <= 8; n++) {
        for (let me = 0; me < n; me++) {
          const L = pkLayout(n, me, portrait);
          const ys = L.seats.map((s) => s.plate.y);
          expect(L.seats[me].plate.y, `${n}/${me}`).toBe(Math.max(...ys));
          for (let a = 0; a < n; a++) {
            const p = L.seats[a].plate;
            expect(p.x).toBeGreaterThanOrEqual(70);
            expect(p.x).toBeLessThanOrEqual(L.w - 70);
            for (let b = a + 1; b < n; b++) {
              const q = L.seats[b].plate;
              expect(Math.hypot(p.x - q.x, p.y - q.y), `plates ${a},${b} of ${n} (${portrait ? 'phone' : 'wide'})`).toBeGreaterThan(portrait ? 100 : 120);
            }
          }
          // Others' hole cards stay on the table.
          for (let a = 0; a < n; a++) if (a !== me) expect(holeAt(L, a, 0).x).toBeGreaterThan(L.table.left);
        }
      }
    }
  });
});

describe('handEntries', () => {
  it('starts at the current hand’s blinds (with its blinds-up note)', () => {
    const log = [
      { seq: 1, kind: 'blind', by: 0, amount: 10, big: false },
      { seq: 2, kind: 'blind', by: 1, amount: 20, big: true },
      { seq: 3, kind: 'fold', by: 0 },
      { seq: 4, kind: 'blinds', sb: 20, bb: 40 },
      { seq: 5, kind: 'blind', by: 1, amount: 20, big: false },
      { seq: 6, kind: 'blind', by: 0, amount: 40, big: true },
    ] as never;
    const r = handEntries(log);
    expect(r.whole).toBe(true);
    expect(r.entries.map((e) => e.seq)).toEqual([4, 5, 6]);
  });
});

describe('PokerGame', () => {
  it('on your turn (joined mid-hand) check/call, raise presets and the slider work', async () => {
    const s = newGame();
    const me = s.seats[s.turn].id;
    const { send } = mount(s, me);
    await act(async () => {});
    const call = screen.getByRole('button', { name: /^Call 20$/ });
    expect(call).toBeEnabled();
    fireEvent.click(call);
    expect(send).toHaveBeenCalledWith({ type: 'call' });
    fireEvent.click(screen.getByRole('button', { name: 'Pot' }));
    const raise = screen.getByRole('button', { name: /^Raise to / });
    fireEvent.click(raise);
    expect(send).toHaveBeenLastCalledWith({ type: 'raise', to: 70 });
    fireEvent.change(screen.getByLabelText('Raise amount'), { target: { value: '200' } });
    fireEvent.click(screen.getByRole('button', { name: 'Raise to 200' }));
    expect(send).toHaveBeenLastCalledWith({ type: 'raise', to: 200 });
  });

  it('holds your moves until a fresh action has played out', async () => {
    let s = newGame();
    const first = s.turn;
    const next = (first + 1) % 3;
    const me = s.seats[next].id;
    const { update } = mount(s, me);
    await act(async () => {});
    s = act_(s, first, { type: 'call' });
    update(s);
    expect(screen.getByRole('button', { name: 'Fold' })).toBeDisabled();
    expect(screen.getByText('Dealing…')).toBeInTheDocument();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 2200));
    });
    expect(screen.getByRole('button', { name: 'Fold' })).toBeEnabled();
  });

  it('an all-in runout shows the other hands face up', async () => {
    let s = newGame(['p1', 'p2']);
    s = act_(s, s.turn, { type: 'allin' });
    s = act_(s, s.turn, { type: 'call' });
    expect(s.runout).toBe(true);
    const other = s.seats.find((p) => p.id !== 'p1')!;
    mount(s, 'p1', ['p1', 'p2']);
    await act(async () => {});
    expect(screen.getByText('All in — running out the board')).toBeInTheDocument();
    for (const c of other.hole) expect(screen.getAllByRole('img', { name: new RegExp(`^${c[0] === 'T' ? '10' : ''}`) }).length).toBeGreaterThan(0);
    expect(screen.queryAllByRole('img', { name: 'face-down card' })).toHaveLength(0);
  });

  it('spectators see only card backs and no controls', async () => {
    const s = newGame();
    mount(s, 'zz');
    await act(async () => {});
    expect(screen.queryByRole('button', { name: 'Fold' })).toBeNull();
    expect(screen.getAllByRole('img', { name: 'face-down card' })).toHaveLength(6);
  });
});
