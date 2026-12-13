import { beforeAll, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';

vi.mock('../../net.ts', async () => (await import('../../test/fakeNet.ts')).fakeNetModule);

import { boomtown as G, clock, type BState } from '../../../../shared/games/boomtown.ts';
import { isError } from '../../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../../test/fakeNet.ts';
import { renderWithTheme } from '../../test/render.tsx';
import BoomtownGame from './BoomtownGame.tsx';
import { fxConfig } from './fx.ts';

fxConfig.instant = true;
clock.now = () => 1_000_000;

beforeAll(() => {
  // happy-dom: <dialog> may lack showModal.
  const D = HTMLDialogElement.prototype as any;
  if (!D.showModal) D.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
});

const P = ['p1', 'p2', 'p3'];
let queue: number[] = [];
const rnd = () => {
  const v = queue.shift();
  return v != null ? (v - 1) / 6 + 0.01 : 0.42;
};

function newGame(): BState {
  return G.setup({ players: P, options: { cash: 1500, limit: 'none', auctions: 'on' }, random: rnd });
}
function act_(s: BState, p: string, a: object) {
  const r = G.action(s, p, a as never, rnd);
  if (isError(r)) throw new Error(r.error);
  return r.state;
}

function mount(s: BState, me = 'p1') {
  const ps = P.map((_, i) => makePlayer(i + 1));
  const room = (st: BState) => makeRoom({ you: me, players: ps, status: 'playing', selectedGame: 'boomtown', game: { id: 'boomtown', seats: P, view: G.view(st, me), result: null } });
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: BState) => <BoomtownGame view={G.view(st, me)} room={room(st)} seats={P} me={me} send={send} nameOf={(id) => id} />;
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: BState) => utils.rerender(ui(st)), ...utils };
}

const settle = () =>
  act(async () => {
    for (let k = 0; k < 20; k++) await new Promise((r) => setTimeout(r, 0));
  });
const nameOfSeat = (k: number) => makePlayer(k + 1).name;

describe('boomtown table', () => {
  it('draws the 40-space board with owner chips', () => {
    const s = newGame();
    s.props[1] = { owner: 'p2', level: 0, mortgaged: false };
    const { container } = mount(s);
    expect(container.querySelectorAll('.bt-sp')).toHaveLength(40);
    const sp = container.querySelector('[data-i="1"]')!;
    expect(sp.getAttribute('aria-label')).toContain(`owned by ${nameOfSeat(1)}`);
    expect(sp.querySelector('.bt-own i')!.textContent).toBe(nameOfSeat(1)[0].toUpperCase());
  });

  it('plays a roll back, then shows the buy prompt', async () => {
    const s = newGame();
    const { update, send } = mount(s);
    expect(screen.getByRole('button', { name: /Roll/ })).toBeTruthy();
    queue = [1, 2];
    update(act_(s, 'p1', { type: 'roll' }));
    await settle();
    expect(screen.getByRole('heading', { name: /Buy Cobbler’s Row\?/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Buy · \$60/ }));
    expect(send).toHaveBeenCalledWith({ type: 'buy' });
  });

  it('everyone sees every open offer; only the two players involved can act', async () => {
    const s = newGame();
    s.props[1] = { owner: 'p2', level: 0, mortgaged: false };
    act_(s, 'p2', { type: 'propose', to: 'p3', give: { spaces: [1], cash: 0, cards: 0 }, get: { spaces: [], cash: 100, cards: 0 } });
    mount(s, 'p1');
    fireEvent.click(screen.getByRole('button', { name: /Trades/ }));
    const panel = screen.getByRole('dialog', { name: 'Trades' });
    expect(within(panel).getByText(/Between other players/)).toBeTruthy();
    expect(within(panel).getByText('Mudlark Lane')).toBeTruthy();
    expect(within(panel).queryByRole('button', { name: 'Accept' })).toBeNull();
    expect(within(panel).queryByRole('button', { name: 'Withdraw' })).toBeNull();
  });

  it('an offer that can’t be accepted right now says why; counter sends a replacing offer', async () => {
    const s = newGame();
    s.props[1] = { owner: 'p1', level: 0, mortgaged: false };
    act_(s, 'p2', { type: 'propose', to: 'p1', give: { spaces: [], cash: 900, cards: 0 }, get: { spaces: [1], cash: 0, cards: 0 } });
    s.players[1].cash = 760;
    const { send } = mount(s, 'p1');
    fireEvent.click(screen.getByRole('button', { name: /Trades/ }));
    const panel = screen.getByRole('dialog', { name: 'Trades' });
    expect(within(panel).getByText(/Can’t be accepted right now: .* is \$140 short\. It stays open\./)).toBeTruthy();
    expect((within(panel).getByRole('button', { name: 'Accept' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(panel).getByRole('button', { name: 'Counter' }));
    const dlg = screen.getByRole('dialog', { name: /Trade with/ });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Send counter-offer' }));
    expect(send).toHaveBeenCalledWith({ type: 'propose', to: 'p2', give: { spaces: [1], cash: 0, cards: 0 }, get: { spaces: [], cash: 900, cards: 0 }, replaces: s.trades[0].id });
  });

  it('in debt: your row turns red and the spaces you can raise cash on light up', async () => {
    const s = newGame();
    s.props[6] = { owner: 'p1', level: 0, mortgaged: false };
    s.props[39] = { owner: 'p2', level: 5, mortgaged: false };
    s.players[0].pos = 36;
    const { update, send, container } = mount(s);
    queue = [1, 2];
    update(act_(s, 'p1', { type: 'roll' }));
    await settle();
    expect(screen.getByText(/You owe \$2,000 to/)).toBeTruthy();
    expect(container.querySelector('.bt-pl.owes')).toBeTruthy();
    expect(container.querySelector('.bt-owe')!.textContent).toContain('owes $2,000');
    const lit = container.querySelector('.bt-sp.lit') as HTMLElement;
    expect(lit.dataset.i).toBe('6');
    fireEvent.click(lit);
    expect(send).toHaveBeenCalledWith({ type: 'mortgage', space: 6 });
  });

  it('a new offer for you pops a toast that opens the trades', async () => {
    const s = newGame();
    const { update } = mount(s, 'p1');
    update(act_(s, 'p2', { type: 'propose', to: 'p1', give: { spaces: [], cash: 50, cards: 0 }, get: { spaces: [], cash: 0, cards: 0 } }));
    await settle();
    expect(screen.getByText(/sent you an offer/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'View' }));
    expect(screen.getByRole('dialog', { name: 'Trades' })).toBeTruthy();
  });

  it('the end of the game shows the standings', async () => {
    const s = G.setup({ players: ['p1', 'p2'], options: {}, random: rnd });
    const ps = [makePlayer(1), makePlayer(2)];
    const ui = (st: BState) => (
      <BoomtownGame
        view={G.view(st, 'p1')}
        room={makeRoom({ you: 'p1', players: ps, status: 'playing', selectedGame: 'boomtown', game: { id: 'boomtown', seats: ['p1', 'p2'], view: G.view(st, 'p1'), result: null } })}
        seats={['p1', 'p2']}
        me="p1"
        send={vi.fn()}
        nameOf={(id) => id}
      />
    );
    const r = renderWithTheme(ui(s));
    r.rerender(ui(act_(s, 'p2', { type: 'bankrupt' })));
    await settle();
    expect(screen.getByRole('dialog', { name: 'Final standings' })).toBeTruthy();
    expect(screen.getByText('🏆 You win')).toBeTruthy();
  });
});
