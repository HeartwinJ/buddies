import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, screen, fireEvent, within } from '@testing-library/react';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);

import { chess as C, sqIndex, stateFromFen, type ChessAction, type ChessState } from '../../../shared/games/chess.ts';
import { isError } from '../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../test/fakeNet.ts';
import { renderWithTheme } from '../test/render.tsx';
import { Chess } from './Chess.tsx';

const nameOf = (id: string) => ({ p1: 'Alice', p2: 'Bob', p3: 'Cara' })[id] ?? '?';
const fresh = (fen?: string) => stateFromFen(['p1', 'p2'], fen);

function act_(s: ChessState, who: string, a: ChessAction) {
  const r = C.action(s, who, a, Math.random, { hostId: 'p1' });
  if (isError(r)) throw new Error(r.error);
  return r.state;
}
/** Plays moves given as "e2e4" alternately (white = p1, black = p2). */
function moves(s: ChessState, ...list: string[]) {
  for (const m of list) {
    const who = s.pos.turn === 'w' ? 'p1' : 'p2';
    act_(s, who, { type: 'move', from: sqIndex(m.slice(0, 2)), to: sqIndex(m.slice(2, 4)), ...(m[4] ? { promo: m[4] as 'q' } : {}) });
  }
  return s;
}

function mount(s: ChessState, me = 'p1', players = [makePlayer(1), makePlayer(2), makePlayer(3)]) {
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: ChessState) => {
    const view = C.view(st, me);
    const room = makeRoom({
      you: me,
      players,
      status: C.result(st) ? 'ended' : 'playing',
      game: { id: 'chess', seats: st.seats, view, result: C.result(st) },
    });
    return <Chess view={view} room={room} seats={st.seats} me={me} send={send} nameOf={nameOf} />;
  };
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: ChessState) => utils.rerender(ui(structuredClone(st))), ...utils };
}
const sq = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}(,|$)`) });
const status = () => screen.getByRole('status');
const pointer = (type: string, x: number, y: number) =>
  act(() => void window.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, button: 0, pointerType: 'mouse' })));

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Chess: clicking', () => {
  it('select a piece, see its moves, deselect, then move', async () => {
    const { send } = mount(fresh());
    expect(status()).toHaveTextContent('Your move — you play White');
    expect(screen.getByText('No moves yet')).toBeInTheDocument();
    fireEvent.click(sq('e2'));
    expect(sq('e2')).toHaveClass('sel');
    expect(sq('e4')).toHaveAccessibleName('e4, move here');
    fireEvent.click(sq('e2'));
    expect(sq('e2')).not.toHaveClass('sel');
    fireEvent.click(sq('g1'));
    let resolve!: (v: unknown) => void;
    send.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    await act(async () => {
      fireEvent.click(sq('f3'));
    });
    expect(send).toHaveBeenCalledWith({ type: 'move', from: sqIndex('g1'), to: sqIndex('f3') });
    // Busy: further clicks do nothing until the server answers.
    fireEvent.click(sq('e2'));
    expect(sq('e2')).not.toHaveClass('sel');
    await act(async () => resolve({ ok: true }));
  });

  it('the waiting player sees the board flipped; spectators see whose move it is', () => {
    const s = fresh();
    const { container, unmount } = mount(s, 'p2');
    expect(status()).toHaveTextContent('Alice is thinking…');
    expect(container.querySelector('.ch-sq')).toHaveAccessibleName(/^h1/);
    unmount();
    mount(s, 'p3', []);
    expect(status()).toHaveTextContent('White to move');
    expect(screen.queryByRole('button', { name: 'Offer draw' })).toBeNull();
  });

  it('shows captures, material lead, the move list and the last move', () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900);
    const s = moves(fresh(), 'e2e4', 'd7d5', 'e4d5');
    const { container } = mount(s, 'p2');
    expect(status()).toHaveTextContent('Your move — you play Black');
    expect(screen.getByLabelText('White has captured pawn')).toHaveTextContent('+1');
    expect(screen.getByLabelText('Black has captured nothing')).toBeInTheDocument();
    expect(container.querySelector('.ch')).toHaveClass('ch-wide');
    const list = screen.getByRole('list', { name: 'Moves' });
    expect(list).toHaveTextContent('1.e4d5');
    expect(within(list).getByText('exd5')).toHaveClass('cur');
    expect(sq('d5')).toHaveClass('last');
    expect(container.querySelector('.ch-piece.moved')).not.toBeNull();
  });

  it('black leads in material on the other side', () => {
    const s = moves(fresh(), 'e2e4', 'd7d5', 'a2a3', 'd5e4');
    mount(s, 'p1');
    expect(screen.getByLabelText('Black has captured pawn')).toHaveTextContent('+1');
    expect(within(screen.getByRole('list', { name: 'Moves' })).getByText('dxe4')).toHaveClass('cur');
  });

  it('narrow layout folds the move list into a toggle', () => {
    const s = moves(fresh(), 'e2e4');
    const { container } = mount(s, 'p1');
    expect(container.querySelector('.ch')).toHaveClass('ch-narrow');
    const details = container.querySelector('details')!;
    expect(details.querySelector('summary')).toHaveTextContent('Moves (1) · last e4');
    details.open = true;
    fireEvent(details, new Event('toggle'));
    expect(details).toHaveAttribute('open');
  });

  it('marks en-passant targets as captures', () => {
    const s = moves(fresh(), 'e2e4', 'a7a6', 'e4e5', 'd7d5');
    mount(s);
    fireEvent.click(sq('e5'));
    expect(sq('d6')).toHaveClass('target', 'cap');
  });

  it('check: for the side to move and for spectators', () => {
    const s = moves(fresh(), 'e2e4', 'f7f6', 'd1h5');
    const { unmount } = mount(s, 'p2');
    expect(status()).toHaveTextContent('Check! Your move');
    expect(sq('e8')).toHaveClass('check');
    unmount();
    mount(s, 'p3');
    expect(status()).toHaveTextContent('Black to move — check');
    expect(status().querySelector('.check')).not.toBeNull();
  });
});

describe('Chess: promotion', () => {
  const FEN = '4k3/P7/8/8/8/8/8/4K3 w - - 0 1';

  it('asks which piece to promote to, and can be cancelled', async () => {
    const { send } = mount(fresh(FEN));
    fireEvent.click(sq('a7'));
    fireEvent.click(sq('a8'));
    expect(status()).toHaveTextContent('Choose a piece to promote to');
    const dialog = screen.getByRole('dialog', { name: 'Promote pawn' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(sq('a7'));
    fireEvent.click(sq('a8'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Promote to knight' }));
    });
    expect(send).toHaveBeenCalledWith({ type: 'move', from: sqIndex('a7'), to: sqIndex('a8'), promo: 'n' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('black promotes with black pieces', () => {
    const s = fresh('4k3/8/8/8/8/8/p7/4K3 b - - 0 1');
    mount(s, 'p2');
    fireEvent.click(sq('a2'));
    fireEvent.click(sq('a1'));
    expect(screen.getByRole('button', { name: 'Promote to queen' }).querySelector('.ch-piece.b')).not.toBeNull();
  });
});

describe('Chess: drag and drop', () => {
  it('dragging a piece onto a target square moves it, and the click after the drop is ignored', async () => {
    vi.useFakeTimers();
    const { send, container } = mount(fresh());
    // Right button does nothing.
    fireEvent.pointerDown(sq('e2'), { button: 2, clientX: 0, clientY: 0 });
    fireEvent.pointerDown(sq('e2'), { button: 0, clientX: 10, clientY: 10 });
    pointer('pointermove', 12, 11); // under the drag threshold
    expect(container.querySelector('.ch-ghost')).toBeNull();
    pointer('pointermove', 40, 40);
    pointer('pointermove', 50, 50);
    expect(container.querySelector('.ch-ghost')).not.toBeNull();
    expect(screen.getByRole('grid')).toHaveClass('dragging');
    expect(sq('e2')).toHaveClass('from', 'sel');
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(sq('e4'));
    await act(async () => {
      window.dispatchEvent(new PointerEvent('pointerup', { clientX: 50, clientY: 50 }));
    });
    expect(send).toHaveBeenCalledWith({ type: 'move', from: sqIndex('e2'), to: sqIndex('e4') });
    // The click that follows a drop is swallowed.
    fireEvent.click(sq('e2'));
    expect(sq('e2')).toHaveClass('sel');
    act(() => void vi.advanceTimersByTime(1));
  });

  it('dropping on an illegal square, on itself or off the board does nothing', async () => {
    const { send, container } = mount(fresh());
    const drag = async (target: Element | null) => {
      fireEvent.pointerDown(sq('e2'), { button: 0, clientX: 10, clientY: 10 });
      pointer('pointermove', 60, 60);
      vi.spyOn(document, 'elementFromPoint').mockReturnValue(target);
      await act(async () => {
        window.dispatchEvent(new PointerEvent('pointerup', { clientX: 60, clientY: 60 }));
      });
    };
    await drag(sq('e5'));
    expect(sq('e2')).not.toHaveClass('sel');
    await drag(sq('e2'));
    await drag(null);
    expect(send).not.toHaveBeenCalled();
    // A pointer cancel just drops the drag.
    fireEvent.pointerDown(sq('e2'), { button: 0, clientX: 10, clientY: 10 });
    pointer('pointermove', 60, 60);
    act(() => void window.dispatchEvent(new PointerEvent('pointercancel')));
    expect(container.querySelector('.ch-ghost')).toBeNull();
    // A press without a drag is a plain click.
    fireEvent.pointerDown(sq('e2'), { button: 0, clientX: 10, clientY: 10 });
    pointer('pointerup', 10, 10);
    expect(send).not.toHaveBeenCalled();
  });

  it('dragging a pawn to the last rank opens the promotion picker', async () => {
    mount(fresh('4k3/P7/8/8/8/8/8/4K3 w - - 0 1'));
    fireEvent.pointerDown(sq('a7'), { button: 0, clientX: 10, clientY: 10 });
    pointer('pointermove', 10, 60);
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(sq('a8'));
    await act(async () => {
      window.dispatchEvent(new PointerEvent('pointerup', { clientX: 10, clientY: 60 }));
    });
    expect(screen.getByRole('dialog', { name: 'Promote pawn' })).toBeInTheDocument();
    // While choosing, pressing a piece does not start a drag.
    fireEvent.pointerDown(sq('e1'), { button: 0, clientX: 10, clientY: 10 });
  });
});

describe('Chess: draws and endings', () => {
  it('offering, answering and waiting on a draw', () => {
    const s = fresh();
    const { send, unmount } = mount(s, 'p1');
    fireEvent.click(screen.getByRole('button', { name: 'Offer draw' }));
    expect(send).toHaveBeenCalledWith({ type: 'offerDraw' });
    unmount();
    act_(s, 'p1', { type: 'offerDraw' });
    const mine = mount(s, 'p1');
    expect(screen.getByText('Draw offered…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Draw offered' })).toBeDisabled();
    mine.unmount();
    const theirs = mount(s, 'p2');
    expect(screen.getByText('Alice offers a draw')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Accept draw' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    expect(theirs.send).toHaveBeenCalledWith({ type: 'acceptDraw' });
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    expect(theirs.send).toHaveBeenCalledWith({ type: 'declineDraw' });
  });

  it('checkmate, resignation, other endings', () => {
    const s = moves(fresh(), 'f2f3', 'e7e5', 'g2g4', 'd8h4');
    const { update } = mount(s, 'p1');
    expect(status()).toHaveTextContent('Checkmate — Black wins');
    expect(screen.queryByRole('button', { name: 'Offer draw' })).toBeNull();
    const r = fresh();
    act_(r, 'p2', { type: 'resign' });
    update(r);
    expect(status()).toHaveTextContent('Black resigned — White wins');
    const d = fresh();
    act_(d, 'p1', { type: 'offerDraw' });
    act_(d, 'p2', { type: 'acceptDraw' });
    update(d);
    expect(status()).toHaveTextContent('Draw agreed');
    d.endReason = null;
    update(d);
    expect(status()).toHaveTextContent('Game over');
  });
});
