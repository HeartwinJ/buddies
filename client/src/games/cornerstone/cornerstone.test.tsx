import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';

vi.mock('../../net.ts', async () => (await import('../../test/fakeNet.ts')).fakeNetModule);

import { cornerstone as C, placementError, transform, type CornerstoneState } from '../../../../shared/games/cornerstone.ts';
import { isError } from '../../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../../test/fakeNet.ts';
import { renderWithTheme } from '../../test/render.tsx';
import CornerstoneGame, { anchorAt, grip } from './CornerstoneGame.tsx';

const P = ['p1', 'p2', 'p3', 'p4'];
const NAMES: Record<string, string> = { p1: 'Alice', p2: 'Bob', p3: 'Cara', p4: 'Dan' };
const nameOf = (id: string) => NAMES[id] ?? '?';

const fresh = (players = P, options: Record<string, string> = {}) => C.setup({ players, options, random: Math.random });
function play(s: CornerstoneState, who: string, a: { piece: number; rot?: number; flip?: boolean; row: number; col: number }) {
  const r = C.action(s, who, { type: 'place', rot: 0, flip: false, ...a }, Math.random);
  if (isError(r)) throw new Error(r.error);
  return r.state;
}

function mount(s: CornerstoneState, me = 'p1') {
  const ps = s.players.map((_, i) => makePlayer(i + 1));
  const ui = (st: CornerstoneState) => {
    const view = C.view(st, me);
    const room = makeRoom({
      you: me,
      players: ps,
      status: st.over ? 'ended' : 'playing',
      selectedGame: 'cornerstone',
      game: { id: 'cornerstone', seats: st.players, view, result: C.result(st) },
    });
    return <CornerstoneGame view={view} room={room} seats={st.players} me={me} send={send} nameOf={nameOf} />;
  };
  const send = vi.fn().mockResolvedValue({ ok: true });
  const utils = renderWithTheme(ui(s));
  const board = screen.getByRole('group', { name: /^Board/ });
  // happy-dom lays nothing out: give the board a 400px box (20px squares on the big board).
  board.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 400, right: 400, bottom: 400, x: 0, y: 0, toJSON() {} });
  return { send, board, update: (st: CornerstoneState) => utils.rerender(ui(st)), ...utils };
}

const tray = () => screen.getByRole('group', { name: /pieces$/ });
const trayPiece = (id: number) => tray().querySelectorAll('button')[id] as HTMLButtonElement;
/** Picks a tray piece the way a mouse or a finger would. */
function pick(id: number, pointerType = 'mouse') {
  fireEvent.pointerDown(trayPiece(id), { pointerType });
  fireEvent.click(trayPiece(id));
}
/** The squares of a tray piece's drawing (the held piece is drawn as it is turned). */
const held = (id: number) =>
  [...trayPiece(id).querySelectorAll('rect')]
    .map((r) => [Math.round(Number(r.getAttribute('y')) / 10), Math.round(Number(r.getAttribute('x')) / 10)])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
const at = (row: number, col: number, size = 20) => ({ clientX: (col + 0.5) * (400 / size), clientY: (row + 0.5) * (400 / size) });

describe('grip and anchor', () => {
  it('holds a piece by the square nearest its middle and keeps it on the board', () => {
    expect(grip(transform(0, 0, false))).toEqual([0, 0]);
    expect(grip(transform(10, 0, false))).toEqual([0, 2]); // straight five: the middle square
    expect(grip(transform(18, 0, false))).toEqual([1, 1]); // plus: the centre
    expect(anchorAt(20, transform(10, 0, false), 5, 5)).toEqual([5, 3]);
    expect(anchorAt(20, transform(10, 0, false), 0, 0)).toEqual([0, 0]);
    expect(anchorAt(20, transform(10, 0, false), 19, 19)).toEqual([19, 15]);
  });
});

describe('CornerstoneGame', () => {
  it('mouse: pick a piece, the ghost follows the pointer, a click places it', () => {
    const { send, board } = mount(fresh());
    expect(screen.getByText('Your turn — place a Teal piece')).toBeInTheDocument();
    // The plus sign can't cover a corner, so it is dimmed on the first move.
    expect(trayPiece(18)).toBeDisabled();
    pick(10);
    expect(trayPiece(10)).toHaveAttribute('aria-pressed', 'true');
    fireEvent.pointerMove(board, { pointerType: 'mouse', ...at(5, 5) });
    expect(board.querySelectorAll('.cs-ghost.bad span')).toHaveLength(5);
    expect(screen.getByText('Your first piece must cover your start square')).toBeInTheDocument();
    fireEvent.pointerUp(board, { pointerType: 'mouse', button: 0, ...at(5, 5) });
    expect(send).not.toHaveBeenCalled();
    fireEvent.pointerMove(board, { pointerType: 'mouse', ...at(0, 1) });
    expect(board.querySelectorAll('.cs-ghost.ok span')).toHaveLength(5);
    fireEvent.pointerUp(board, { pointerType: 'mouse', button: 0, ...at(0, 1) });
    expect(send).toHaveBeenCalledWith({ type: 'place', piece: 10, rot: 0, flip: false, row: 0, col: 0 });
  });

  it('the ghost goes when the mouse leaves the board, but not when a finger does', () => {
    const { board } = mount(fresh());
    pick(10);
    fireEvent.pointerMove(board, { pointerType: 'mouse', ...at(0, 1) });
    expect(board.querySelector('.cs-ghost')).not.toBeNull();
    fireEvent.pointerOut(board, { pointerType: 'touch', relatedTarget: document.body });
    expect(board.querySelector('.cs-ghost')).not.toBeNull();
    fireEvent.pointerOut(board, { pointerType: 'mouse', relatedTarget: document.body });
    expect(board.querySelector('.cs-ghost')).toBeNull();
    // A piece pinned by a tap stays put even if a mouse wanders off.
    fireEvent.pointerDown(board, { pointerType: 'touch', ...at(0, 1) });
    expect(board.querySelector('.cs-ghost')).not.toBeNull();
    fireEvent.pointerOut(board, { pointerType: 'mouse', relatedTarget: document.body });
    expect(board.querySelector('.cs-ghost')).not.toBeNull();
  });

  it('keys turn and flip the held piece; right-click turns; Esc puts it back', () => {
    const { board } = mount(fresh());
    pick(7); // X.. / XXX
    expect(held(7)).toEqual(transform(7, 0, false));
    fireEvent.keyDown(window, { key: 'r' });
    expect(held(7)).toEqual(transform(7, 1, false));
    // F mirrors left–right as the piece looks now.
    fireEvent.keyDown(window, { key: 'f' });
    expect(held(7)).toEqual(transform(7, 3, true));
    expect(held(7)).toEqual(transform(7, 1, false).map(([r, c]) => [r, 1 - c]).sort((a, b) => a[0] - b[0] || a[1] - b[1]));
    fireEvent.contextMenu(board);
    expect(held(7)).toEqual(transform(7, 0, true));
    fireEvent.keyDown(window, { key: 'R', shiftKey: true });
    fireEvent.keyDown(window, { key: 'e' });
    expect(held(7)).toEqual(transform(7, 2, true));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(trayPiece(7)).toHaveAttribute('aria-pressed', 'false');
  });

  it('typing in a text box doesn’t turn the piece', () => {
    mount(fresh());
    const input = document.createElement('input');
    document.body.appendChild(input);
    pick(7);
    fireEvent.keyDown(input, { key: 'r' });
    expect(held(7)).toEqual(transform(7, 0, false));
    input.remove();
  });

  it('touch: the piece starts where it fits; drag to move it, then Place', () => {
    const { send, board } = mount(fresh());
    pick(4, 'touch'); // straight four
    const place = screen.getByRole('button', { name: /Place/ });
    expect(place).toBeEnabled();
    expect(board.querySelectorAll('.cs-ghost.ok span')).toHaveLength(4);
    // Drag it somewhere it doesn't fit: Place is disabled and the reason shows.
    fireEvent.pointerDown(board, { pointerType: 'touch', ...at(9, 9) });
    fireEvent.pointerMove(board, { pointerType: 'touch', buttons: 1, ...at(10, 10) });
    fireEvent.pointerUp(board, { pointerType: 'touch', ...at(10, 10) });
    expect(screen.getByRole('button', { name: /Place/ })).toBeDisabled();
    expect(send).not.toHaveBeenCalled();
    // Back to the corner.
    fireEvent.pointerDown(board, { pointerType: 'touch', ...at(0, 0) });
    fireEvent.click(screen.getByRole('button', { name: /Place/ }));
    const a = send.mock.calls[0][0];
    const s = fresh();
    expect(placementError(s, 0, transform(4, a.rot, a.flip).map(([r, c]) => (a.row + r) * 20 + a.col + c))).toBeNull();
  });

  it('buttons turn, flip and put back; tapping the held piece again puts it back', () => {
    mount(fresh());
    pick(7, 'touch');
    fireEvent.click(screen.getByRole('button', { name: 'Turn right' }));
    fireEvent.click(screen.getByRole('button', { name: 'Turn left' }));
    fireEvent.click(screen.getByRole('button', { name: 'Flip' }));
    fireEvent.click(screen.getByRole('button', { name: 'Put the piece back' }));
    expect(screen.queryByRole('button', { name: 'Flip' })).toBeNull();
    pick(7);
    pick(7);
    expect(trayPiece(7)).toHaveAttribute('aria-pressed', 'false');
  });

  it('arrow keys move the held piece and Enter places it', () => {
    const { send, board } = mount(fresh());
    pick(0);
    for (let k = 0; k < 10; k++) fireEvent.keyDown(board, { key: 'ArrowUp' });
    for (let k = 0; k < 10; k++) fireEvent.keyDown(board, { key: 'ArrowLeft' });
    fireEvent.keyDown(board, { key: 'Enter' });
    expect(send).toHaveBeenCalledWith({ type: 'place', piece: 0, rot: 0, flip: false, row: 0, col: 0 });
  });

  it('while someone else places, the tray is browse-only and the tabs show every colour', () => {
    const s = fresh();
    play(s, 'p1', { piece: 10, row: 0, col: 0 });
    mount(s);
    expect(screen.getByText('Bob is placing Amber')).toBeInTheDocument();
    expect(trayPiece(0)).toBeDisabled();
    expect(trayPiece(10)).toHaveClass('used');
    expect(screen.queryByRole('button', { name: 'Flip' })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: /Rose/ }));
    expect(screen.getByRole('group', { name: 'Rose pieces' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Teal/ })).toHaveTextContent('84');
  });

  it('a placed piece drops in; the board joins its squares; players show squares left and scores', () => {
    const s = fresh();
    const { update, board } = mount(s, 'p2');
    play(s, 'p1', { piece: 10, row: 0, col: 0 });
    update(s);
    const tiles = board.querySelectorAll('.cs-tile.last');
    expect(tiles).toHaveLength(5);
    expect((tiles[1] as HTMLElement).style.inset).toBe('1px -1px 1px -1px');
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('Alice84 left−84');
    expect(screen.getAllByRole('listitem')[1]).toHaveClass('active');
  });

  it('shows a banner when a colour runs out of moves', async () => {
    const s = fresh(['p1', 'p2'], { duo: 'small' });
    const { update } = mount(s, 'p2');
    // Box everyone in: the board is full apart from colour 0's start square and one square beside it.
    s.board = s.board.map(() => 1);
    s.board[4 * 14 + 4] = -1;
    s.board[4 * 14 + 5] = -1;
    s.hands[1] = [0, 1];
    play(s, 'p1', { piece: 0, row: 4, col: 4 });
    await act(async () => update(s));
    expect(screen.getByText('Teal and Amber are out of moves')).toBeInTheDocument();
    expect(screen.getByText('Game over — nobody can place another piece')).toBeInTheDocument();
  });

  it('three players: the shared colour row says whose go it is', () => {
    const s = fresh(['p1', 'p2', 'p3']);
    play(s, 'p1', { piece: 0, row: 0, col: 0 });
    play(s, 'p2', { piece: 0, row: 0, col: 19 });
    play(s, 'p3', { piece: 0, row: 19, col: 19 });
    mount(s);
    expect(screen.getByText('Your turn — place a Violet piece (the shared colour)')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')[3]).toHaveTextContent('Shared · your go');
  });

  it('game over: the winner gets a trophy', () => {
    const s = fresh(['p1', 'p2'], { duo: 'small' });
    s.hands[0] = [];
    s.lastPiece[0] = 0;
    s.over = true;
    mount(s);
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('🏆');
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('+20');
  });
});
