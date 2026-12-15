import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, screen, fireEvent, within } from '@testing-library/react';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);
vi.mock('../ui.ts', async (orig) => ({ ...(await orig<typeof import('../ui.ts')>()), toast: vi.fn() }));

import { seabattle as S, FLEET, type Fleet, type SeaBattleAction, type SeaBattleState } from '../../../shared/games/seabattle.ts';
import { isError } from '../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../test/fakeNet.ts';
import { renderWithTheme } from '../test/render.tsx';
import { toast } from '../ui.ts';
import { SeaBattle } from './SeaBattle.tsx';

const nameOf = (id: string) => ({ p1: 'Alice', p2: 'Bob', p3: 'Cara' })[id] ?? '?';
const fresh = (extraShot = 'off') => S.setup({ players: ['p1', 'p2'], options: { extraShot }, random: Math.random });
/** Ships along the left edge on every other row: Carrier A1–E1, Battleship A3–D3, … Destroyer A9–B9. */
const ROWS: Fleet = FLEET.map((_, i) => ({ r: i * 2, c: 0, v: false }));

function act_(s: SeaBattleState, who: string, a: SeaBattleAction) {
  const r = S.action(s, who, a, Math.random, { hostId: 'p1' });
  if (isError(r)) throw new Error(r.error);
  return r.state;
}
function battle(extraShot = 'off') {
  const s = fresh(extraShot);
  for (const p of ['p1', 'p2']) {
    act_(s, p, { type: 'fleet', fleet: ROWS });
    act_(s, p, { type: 'ready', ready: true });
  }
  return s;
}
const clone = (s: SeaBattleState): SeaBattleState => structuredClone(s);

function mount(s: SeaBattleState, me = 'p1', status: 'playing' | 'ended' = 'playing') {
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: SeaBattleState) => {
    const view = S.view(st, me);
    const room = makeRoom({
      you: me,
      players: [makePlayer(1), makePlayer(2), makePlayer(3)],
      status,
      game: { id: 'seabattle', seats: st.seats, view, result: S.result(st) },
    });
    return <SeaBattle view={view} room={room} seats={st.seats} me={me} send={send} nameOf={nameOf} />;
  };
  const utils = renderWithTheme(ui(clone(s)));
  return { send, update: (st: SeaBattleState) => utils.rerender(ui(clone(st))), ...utils };
}
const grid = (name: string) => screen.getByRole('grid', { name });
const cell = (g: string, name: string) => within(grid(g)).getByRole('button', { name: new RegExp(`^${name}( |$)`) });
const dock = (name: string) => screen.getByRole('button', { name: new RegExp(name) });
const key = (k: string, target: EventTarget = window) => act(() => void target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })));

afterEach(() => vi.clearAllMocks());

describe('SeaBattle: placing the fleet', () => {
  it('starts with the Carrier picked; hovering shows a ghost, a bad spot shows red', () => {
    const { container } = mount(fresh());
    expect(screen.getByText(/Pick a ship, then tap the grid/)).toBeInTheDocument();
    expect(dock('Carrier')).toHaveClass('sel');
    expect(screen.getByRole('button', { name: 'Place all ships' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Clear' })).toBeDisabled();
    fireEvent.pointerEnter(cell('Your waters', 'C3'), { pointerType: 'touch' });
    expect(container.querySelector('.sb-ship.ghost')).toBeNull();
    fireEvent.pointerEnter(cell('Your waters', 'C3'), { pointerType: 'mouse' });
    expect(container.querySelector('.sb-ship.ghost')).not.toBeNull();
    fireEvent.pointerEnter(cell('Your waters', 'H3'), { pointerType: 'mouse' });
    expect(container.querySelector('.sb-ship.bad')).not.toBeNull();
    fireEvent.pointerLeave(grid('Your waters'));
    expect(container.querySelector('.sb-ship.bad, .sb-ship.ghost')).toBeNull();
  });

  it('tapping the grid places the picked ship and picks the next one; bad spots are refused', () => {
    const { send } = mount(fresh());
    fireEvent.click(cell('Your waters', 'A1'));
    expect(send).toHaveBeenLastCalledWith({ type: 'fleet', fleet: [{ r: 0, c: 0, v: false }, null, null, null, null] });
    expect(dock('Battleship')).toHaveClass('sel');
    fireEvent.click(cell('Your waters', 'J1'));
    expect(toast).toHaveBeenCalledWith('That ship doesn’t fit there');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('placed ships can be picked, deselected, moved and rotated (button or R)', () => {
    const s = fresh();
    act_(s, 'p1', { type: 'fleet', fleet: [ROWS[0], ROWS[1], null, null, null] });
    const { send, container } = mount(s);
    expect(dock('Cruiser')).toHaveClass('sel');
    // Tap a placed ship: it gets picked.
    fireEvent.click(cell('Your waters', 'B3'));
    expect(dock('Battleship')).toHaveClass('sel');
    expect(container.querySelector('.sb-ship.own.sel')).not.toBeNull();
    // Tap it again: deselected.
    fireEvent.click(cell('Your waters', 'C3'));
    expect(container.querySelector('.sb-dock-ship.sel')).toBeNull();
    // Nothing picked: tapping water does nothing.
    fireEvent.click(cell('Your waters', 'F6'));
    expect(send).not.toHaveBeenCalled();
    // Rotate the Battleship in place.
    fireEvent.click(dock('Battleship'));
    fireEvent.click(screen.getByRole('button', { name: /Rotate/ }));
    expect(send).toHaveBeenLastCalledWith({ type: 'fleet', fleet: [ROWS[0], { r: 2, c: 0, v: true }, null, null, null] });
    // The Carrier can't turn: the Battleship is in the way.
    fireEvent.click(dock('Carrier'));
    send.mockClear();
    void key('r');
    expect(toast).toHaveBeenCalledWith('No room to rotate here');
    expect(send).not.toHaveBeenCalled();
    // Typing an R in a field does not rotate.
    const input = document.createElement('input');
    document.body.appendChild(input);
    void key('R', input);
    input.remove();
    expect(toast).toHaveBeenCalledTimes(1);
    // The failed rotation still flipped the orientation: the Carrier moves somewhere free, standing up.
    fireEvent.click(cell('Your waters', 'A6'));
    expect(send).toHaveBeenLastCalledWith({ type: 'fleet', fleet: [{ r: 5, c: 0, v: true }, ROWS[1], null, null, null] });
  });

  it('rotating an unplaced ship turns the ghost', () => {
    const { container } = mount(fresh());
    void key('R');
    fireEvent.pointerEnter(cell('Your waters', 'A1'), { pointerType: 'mouse' });
    expect(container.querySelector('.sb-ship.ghost.v')).not.toBeNull();
    fireEvent.click(dock('Destroyer'));
    fireEvent.click(cell('Your waters', 'A1'));
  });

  it('randomize, clear and ready', async () => {
    const s = fresh();
    act_(s, 'p1', { type: 'fleet', fleet: ROWS });
    const { send } = mount(s);
    expect(screen.getAllByText('✓')).toHaveLength(5);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Randomize/ }));
    });
    expect(send).toHaveBeenLastCalledWith({ type: 'randomize' });
    expect(screen.getByRole('grid', { name: 'Your waters' }).parentElement!.parentElement!.parentElement!.querySelector('.sb-dock-ship.sel')).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    });
    expect(send).toHaveBeenLastCalledWith({ type: 'fleet', fleet: [null, null, null, null, null] });
    expect(dock('Carrier')).toHaveClass('sel');
    fireEvent.click(screen.getByRole('button', { name: 'Ready' }));
    expect(send).toHaveBeenLastCalledWith({ type: 'ready', ready: true });
  });

  it('once ready the fleet is locked until you edit it', () => {
    const s = fresh();
    act_(s, 'p1', { type: 'fleet', fleet: ROWS });
    act_(s, 'p1', { type: 'ready', ready: true });
    const { send, update } = mount(s);
    expect(screen.getByText('Waiting for your opponent to finish placing…')).toBeInTheDocument();
    expect(cell('Your waters', 'A1')).toBeDisabled();
    expect(screen.getByRole('button', { name: /Rotate/ })).toBeDisabled();
    void key('r');
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Edit fleet' }));
    expect(send).toHaveBeenCalledWith({ type: 'ready', ready: false });
    s.ready[1] = true; // both ready but the phase hasn't flipped yet
    update(s);
    expect(screen.getByText('Both ready!')).toBeInTheDocument();
  });

  it('spectators see who is still placing', () => {
    const s = fresh();
    act_(s, 'p2', { type: 'fleet', fleet: ROWS });
    act_(s, 'p2', { type: 'ready', ready: true });
    mount(s, 'p3');
    expect(screen.getByText(/Players are positioning their fleets… Alice: placing · Bob: ready/)).toBeInTheDocument();
    expect(screen.queryByRole('grid')).toBeNull();
  });
});

describe('SeaBattle: battle', () => {
  it('fire at the enemy waters; one shot at a time', async () => {
    const s = battle();
    const { send, container } = mount(s);
    expect(container.querySelector('.sb')).toHaveClass('sb-duel');
    expect(screen.getByRole('status')).toHaveTextContent('Your turn — fire at the enemy waters.');
    expect(container.querySelectorAll('.sb-ship.own')).toHaveLength(5);
    let resolve!: (v: unknown) => void;
    send.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    await act(async () => {
      fireEvent.click(cell('Enemy waters', 'J10'));
    });
    expect(send).toHaveBeenCalledWith({ type: 'fire', cell: 99 });
    expect(cell('Enemy waters', 'J9')).toBeDisabled();
    await act(async () => resolve({ ok: true }));
    expect(cell('Enemy waters', 'J9')).toBeEnabled();
    expect(cell('Your fleet', 'J9')).toBeDisabled();
  });

  it('misses, hits and sinks are reported to both players', () => {
    const s = battle();
    act_(s, 'p1', { type: 'fire', cell: 99 });
    const p1 = mount(s, 'p1');
    expect(screen.getByRole('status')).toHaveTextContent('You fired at J10 — miss.');
    expect(screen.getByRole('status')).toHaveTextContent('Waiting for Bob to fire…');
    expect(cell('Enemy waters', 'J10 miss').querySelector('.sb-splash.ripple')).not.toBeNull();
    p1.unmount();
    const p2 = mount(s, 'p2');
    expect(screen.getByRole('status')).toHaveTextContent('Alice fired at J10 — miss.');
    expect(cell('Your fleet', 'J10 miss').querySelector('.sb-splash')).not.toBeNull();
    act_(s, 'p2', { type: 'fire', cell: 80 }); // A9: Alice's destroyer
    p2.update(s);
    expect(screen.getByRole('status')).toHaveTextContent('You fired at A9 — hit!');
    expect(cell('Enemy waters', 'A9 hit').querySelector('.sb-splash.boom')).not.toBeNull();
    act_(s, 'p1', { type: 'fire', cell: 98 });
    act_(s, 'p2', { type: 'fire', cell: 81 });
    p2.update(s);
    expect(screen.getByRole('status')).toHaveTextContent('You sank their Destroyer!');
    expect(p2.container.querySelector('.sb-ship.sunk')).not.toBeNull();
    p2.unmount();
    mount(s, 'p1');
    expect(screen.getByRole('status')).toHaveTextContent('Bob sank your Destroyer!');
  });

  it('spectators watch both seas', () => {
    const s = battle();
    act_(s, 'p1', { type: 'fire', cell: 80 });
    const { container } = mount(s, 'p3');
    expect(screen.getByRole('grid', { name: 'Bob’s waters' })).toBeInTheDocument();
    expect(screen.getByRole('grid', { name: 'Alice’s waters' })).toBeInTheDocument();
    expect(container.querySelector('.sb-seas')).toHaveClass('spectate');
    expect(screen.getByRole('status')).toHaveTextContent('Alice fired at A9 — hit!');
    expect(screen.getByRole('status')).toHaveTextContent('Bob is aiming…');
    s.lastShot = { by: 0, cell: 81, result: 'sunk', slot: 4 };
    s.shotsOn[1][81] = 2;
    const other = mount(s, 'p3');
    expect(other.getAllByRole('status')[1]).toHaveTextContent('Alice sank Bob’s Destroyer!');
  });

  it('with extra shots a hit lets you fire again', () => {
    const s = battle('on');
    act_(s, 'p1', { type: 'fire', cell: 0 });
    mount(s, 'p1');
    expect(screen.getByRole('status')).toHaveTextContent('You fired at A1 — hit!');
    expect(screen.getByRole('status')).toHaveTextContent('Extra shot — fire again!');
  });

  it('a sinking without a known ship name says "ship"', () => {
    const s = battle();
    s.lastShot = { by: 1, cell: 0, result: 'sunk' };
    mount(s, 'p1');
    expect(screen.getByRole('status')).toHaveTextContent('Bob sank your ship!');
  });

  it('at the end every fleet is revealed and nobody is prompted', () => {
    const s = battle();
    const targets = ROWS.flatMap((p, i) => Array.from({ length: FLEET[i] }, (_, k) => p!.r * 10 + p!.c + k));
    for (const c of targets) {
      act_(s, 'p1', { type: 'fire', cell: c });
      if (s.phase === 'over') break;
      act_(s, 'p2', { type: 'fire', cell: 99 - targets.indexOf(c) });
    }
    expect(s.winner).toBe(0);
    const { container } = mount(s, 'p2', 'ended');
    expect(container.querySelector('.sb-prompt')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('Alice sank your Destroyer!');
    expect(container.querySelectorAll('.sb-ship.sunk').length).toBe(5);
  });

  it('a game ended by the room during placement shows the seas', () => {
    const s = fresh();
    mount(s, 'p1', 'ended');
    expect(screen.getByRole('grid', { name: 'Enemy waters' })).toBeInTheDocument();
    expect(screen.getByRole('status').textContent).toBe('');
  });

  it('the enemy fleet is revealed (not sunk) once the game is over', () => {
    const s = battle();
    s.phase = 'over';
    s.winner = 1;
    const { container } = mount(s, 'p1', 'ended');
    expect(container.querySelectorAll('.sb-ship.revealed')).toHaveLength(5);
  });
});
