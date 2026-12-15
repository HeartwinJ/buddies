import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);

import { findmatch as F, FM_SYMBOLS, FM_TIMING, matchOf, type FmState } from '../../../shared/games/findmatch.ts';
import { isError } from '../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../test/fakeNet.ts';
import { renderWithTheme } from '../test/render.tsx';
import { FindMatch } from './FindMatch.tsx';

const NAMES: Record<string, string> = { p1: 'Alice', p2: 'Bob', p3: 'Cara', p4: 'Dan' };
const nameOf = (id: string) => NAMES[id] ?? '?';

function lcg(seed: number) {
  let x = seed >>> 0;
  return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
function fresh(players = ['p1', 'p2', 'p3'], rounds = 5): FmState {
  return F.setup({ players, options: { rounds }, random: lcg(4) });
}
function tick(s: FmState) {
  const r = F.tick!(s, s.phase === 'intro' ? Date.now() : s.deadline!, lcg(5));
  if (isError(r)) throw new Error(r.error);
  // Rounds start at the (future) deadline we jumped to; re-anchor to now so reaction times are real.
  if (s.phase === 'play') s.roundStart = Date.now();
  return s;
}
function playing(players?: string[], rounds?: number) {
  return tick(tick(fresh(players, rounds)));
}
function tap(s: FmState, who: string, symbol: number) {
  const r = F.action(s, who, { type: 'tap', round: s.round, symbol }, lcg(1), { hostId: 'p1' });
  if (isError(r)) throw new Error(r.error);
  return s;
}
const match = (s: FmState, who: string) => matchOf(s.cards[who].symbols, s.centre!.symbols);
const miss = (s: FmState, who: string) => s.cards[who].symbols.find((x) => x !== match(s, who))!;

function mount(s: FmState, me = 'p1', players = ['p1', 'p2', 'p3', 'p4'].map((_, i) => makePlayer(i + 1))) {
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: FmState) => {
    const view = F.view(st, me);
    const room = makeRoom({
      you: me,
      players,
      status: st.phase === 'done' ? 'ended' : 'playing',
      selectedGame: 'findmatch',
      game: { id: 'findmatch', seats: Object.keys(st.players), view, result: F.result(st) },
    });
    return <FindMatch view={view} room={room} seats={Object.keys(st.players)} me={me} send={send} nameOf={nameOf} />;
  };
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: FmState) => utils.rerender(ui(st)), ...utils };
}
const middle = () => screen.getByRole('group', { name: 'Middle' });
const mine = () => screen.getByRole('group', { name: 'Your card' });
const sym = (group: HTMLElement, s: number) => within(group).getByRole('button', { name: `Symbol ${FM_SYMBOLS[s]}` });

afterEach(() => vi.useRealTimers());

describe('FindMatch: get ready', () => {
  it('intro has no count; ready counts down; spectators are told', () => {
    const s = fresh();
    const { update, container } = mount(s, 'p4');
    expect(screen.getByText('Get ready…')).toBeInTheDocument();
    expect(screen.getByText('5 rounds')).toBeInTheDocument();
    expect(container.querySelector('.fm-ready-count')).toHaveTextContent(/^$/);
    expect(screen.getByText('You’re watching this game.')).toBeInTheDocument();
    tick(s);
    update(s);
    expect(container.querySelector('.fm-ready-count')).toHaveTextContent('3');
  });

  it('seated players are not told they are watching', () => {
    mount(fresh());
    expect(screen.queryByText('You’re watching this game.')).toBeNull();
  });
});

describe('FindMatch: play', () => {
  it('tapping a symbol (pointer or keyboard) sends a tap, one at a time', async () => {
    const s = playing();
    let resolve!: (v: unknown) => void;
    const { send } = mount(s);
    send.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    expect(screen.getByText('Tap the symbol your card shares with the middle card')).toBeInTheDocument();
    expect(screen.getByText(/Round/)).toHaveTextContent('Round 1 of 5');
    const m = match(s, 'p1');
    // Right-clicks are ignored.
    fireEvent.pointerDown(sym(mine(), m), { button: 2 });
    expect(send).not.toHaveBeenCalled();
    fireEvent.pointerDown(sym(mine(), m), { button: 0 });
    expect(send).toHaveBeenCalledWith({ type: 'tap', round: 0, symbol: m });
    // A second tap while the first is in flight is dropped.
    fireEvent.pointerDown(sym(middle(), m), { button: 0 });
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => resolve({ ok: true }));
    fireEvent.keyDown(sym(middle(), m), { key: 'Enter' });
    expect(send).toHaveBeenCalledTimes(2);
    await act(async () => {});
    fireEvent.keyDown(sym(middle(), m), { key: ' ' });
    expect(send).toHaveBeenCalledTimes(3);
    await act(async () => {});
    fireEvent.keyDown(sym(middle(), m), { key: 'a' });
    expect(send).toHaveBeenCalledTimes(3);
    expect(sym(middle(), m)).toHaveAttribute('tabindex', '0');
  });

  it('a wrong tap locks you out and marks the symbol', async () => {
    const s = playing();
    const { send, update } = mount(s);
    const wrong = miss(s, 'p1');
    await act(async () => {
      fireEvent.pointerDown(sym(mine(), wrong), { button: 0 });
    });
    tap(s, 'p1', wrong);
    update(s);
    expect(screen.getByText('Not that one! Wait a moment…')).toBeInTheDocument();
    expect(screen.getByText('Wrong!')).toBeInTheDocument();
    expect(mine()).toHaveClass('locked');
    expect(sym(mine(), wrong)).toHaveClass('wrong');
    if (s.centre!.symbols.includes(wrong)) expect(sym(middle(), wrong)).toHaveClass('wrong');
    // Locked: taps do nothing.
    send.mockClear();
    fireEvent.pointerDown(sym(mine(), match(s, 'p1')), { button: 0 });
    fireEvent.keyDown(sym(mine(), match(s, 'p1')), { key: 'Enter' });
    expect(send).not.toHaveBeenCalled();
  });

  it('a wrong tap on a symbol only on your card marks just your card', async () => {
    const s = playing();
    const wrong = s.cards.p1.symbols.find((x) => !s.centre!.symbols.includes(x))!;
    const { update } = mount(s);
    await act(async () => {
      fireEvent.pointerDown(sym(mine(), wrong), { button: 0 });
    });
    tap(s, 'p1', wrong);
    update(s);
    expect(sym(mine(), wrong)).toHaveClass('wrong');
    expect(middle().querySelectorAll('.wrong')).toHaveLength(0);
  });

  it('a lockout without a tap of yours marks nothing', () => {
    const s = playing();
    const { update } = mount(s);
    tap(s, 'p1', miss(s, 'p1'));
    update(s);
    expect(screen.getByText('Wrong!')).toBeInTheDocument();
    expect(mine().querySelectorAll('.wrong')).toHaveLength(0);
  });

  it('spectators watch the middle card; late joiners wait', () => {
    const s = playing();
    mount(s, 'p4');
    expect(screen.getByText('You’re watching')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Your card' })).toBeNull();
    expect(sym(middle(), s.centre!.symbols[0])).toHaveAttribute('aria-disabled', 'true');
    expect(sym(middle(), s.centre!.symbols[0])).toHaveAttribute('tabindex', '-1');
    F.playerJoined!(s, 'p4');
    const { send } = mount(s, 'p4');
    expect(screen.getByText('You joined mid-round: you’ll get a card next round')).toBeInTheDocument();
    fireEvent.pointerDown(sym(screen.getAllByRole('group', { name: 'Middle' })[1], s.centre!.symbols[0]), { button: 0 });
    expect(send).not.toHaveBeenCalled();
  });

  it('an away player is dimmed in the scores; unknown players fall back', () => {
    const s = playing(['p1', 'p2', 'p9']);
    F.playerDisconnected!(s, 'p2');
    const { container } = mount(s);
    const scores = screen.getByRole('list', { name: 'Scores' });
    expect(container.querySelector('.fm-score.away')).toHaveTextContent('Bob');
    expect(within(scores).getByTitle('?: 0 points')).toBeInTheDocument();
    expect(container.querySelector('.fm-score.me')).toHaveTextContent('Alice');
  });

  it('a nameless player shows a ? initial', () => {
    const s = playing(['p1', 'p2']);
    mount(s, 'p1', [makePlayer(1), makePlayer(2, { name: '   ' })]);
    expect(screen.getByRole('list', { name: 'Scores' }).querySelectorAll('.fm-dot')[1]).toHaveTextContent('?');
  });
});

describe('FindMatch: reveal', () => {
  it('you found it', () => {
    vi.useFakeTimers();
    const s = playing();
    vi.advanceTimersByTime(1234);
    tap(s, 'p1', match(s, 'p1'));
    const { container } = mount(s);
    expect(screen.getByRole('status')).toHaveTextContent(`You found it! ${FM_SYMBOLS[match(s, 'p1')]} in 1.2s`);
    expect(sym(mine(), match(s, 'p1'))).toHaveClass('win');
    expect(sym(middle(), match(s, 'p1'))).toHaveClass('win');
    expect(container.querySelector('.fm-score.flash')).toHaveTextContent('Alice');
    expect(screen.getByTitle('Alice: 1 point')).toBeInTheDocument();
    expect((container.querySelector('.fm-next-bar span') as HTMLElement).style.width).toBe('100%');
  });

  it('someone else found it: your own match is shown too', () => {
    const s = playing();
    tap(s, 'p2', match(s, 'p2'));
    mount(s);
    expect(screen.getByRole('status')).toHaveTextContent(`Bob found ${FM_SYMBOLS[match(s, 'p2')]}`);
    expect(screen.getByRole('status')).toHaveTextContent(`yours was ${FM_SYMBOLS[match(s, 'p1')]}`);
    if (match(s, 'p1') !== match(s, 'p2')) {
      expect(sym(middle(), match(s, 'p1'))).toHaveClass('mine');
      expect(sym(middle(), match(s, 'p2'))).toHaveClass('win');
    }
    expect(sym(mine(), match(s, 'p1'))).toHaveClass('mine');
  });

  it('spectators see the winner’s card', () => {
    const s = playing();
    tap(s, 'p2', match(s, 'p2'));
    mount(s, 'p4');
    expect(screen.getByRole('status')).not.toHaveTextContent('yours was');
    expect(sym(screen.getByRole('group', { name: 'Bob’s card' }), match(s, 'p2'))).toHaveClass('win');
  });

  it('nobody found it (with and without your own card)', () => {
    const s = playing();
    tick(s);
    mount(s);
    expect(screen.getByRole('status')).toHaveTextContent(`Nobody found it · yours was ${FM_SYMBOLS[match(s, 'p1')]}`);
    mount(s, 'p4');
    expect(screen.getAllByRole('status')[1]).toHaveTextContent(/^Nobody found it$/);
    expect(screen.getAllByRole('group').map((g) => g.getAttribute('aria-label'))).not.toContain('');
  });

  it('the winner card can be missing (winner left before the reveal finished)', () => {
    const s = playing();
    tap(s, 'p2', match(s, 'p2'));
    s.winMs = null;
    delete s.cards.p2;
    mount(s, 'p4');
    expect(screen.getByRole('status')).toHaveTextContent('Bob found');
    expect(screen.getByRole('status')).toHaveTextContent('in 0.0s');
    expect(screen.getAllByRole('group')).toHaveLength(1);
  });

  it('reveal with no symbol shows no marks', () => {
    const s = playing();
    tap(s, 'p2', match(s, 'p2'));
    s.winSymbol = null;
    mount(s, 'p4');
    expect(screen.getByRole('group', { name: 'Bob’s card' }).querySelectorAll('.win')).toHaveLength(0);
  });

  it('a new round clears the lockout', async () => {
    vi.useFakeTimers();
    const s = playing();
    const { update } = mount(s);
    await act(async () => {
      fireEvent.pointerDown(sym(mine(), miss(s, 'p1')), { button: 0 });
    });
    tap(s, 'p1', miss(s, 'p1'));
    update(s);
    expect(screen.getByText('Wrong!')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(FM_TIMING.lockout + 300));
    expect(screen.queryByText('Wrong!')).toBeNull();
    expect(screen.getByText('Tap the symbol your card shares with the middle card')).toBeInTheDocument();
  });
});

describe('FindMatch: final scores', () => {
  it('medals, ranks, fastest times and misses', () => {
    const s = playing(['p1', 'p2', 'p3', 'p4'], 5);
    tap(s, 'p1', miss(s, 'p1'));
    s.players.p1.lockedUntil = 0;
    tap(s, 'p1', match(s, 'p1'));
    tick(s);
    tap(s, 'p2', match(s, 'p2'));
    tick(s);
    tap(s, 'p2', match(s, 'p2'));
    tick(s);
    tap(s, 'p3', miss(s, 'p3'));
    s.players.p3.lockedUntil = 0;
    tap(s, 'p3', s.cards.p3.symbols.find((x) => x !== match(s, 'p3') && x !== miss(s, 'p3'))!);
    tap(s, 'p4', miss(s, 'p4'));
    tick(s);
    tick(s);
    tick(s);
    tick(s);
    expect(s.phase).toBe('done');
    // Give p4 a lower score than p3 so a 4th place shows.
    s.players.p3.score = 0;
    s.players.p4.score = -1;
    const { container } = mount(s);
    expect(screen.getByText('Final scores')).toBeInTheDocument();
    const rows = container.querySelectorAll('.fm-final-row');
    expect(rows).toHaveLength(4);
    expect(rows[0]).toHaveTextContent(/^🥇BBobfastest \d+\.\ds2$/);
    expect(rows[1]).toHaveTextContent('🥈');
    expect(rows[1]).toHaveTextContent('Alice (you)');
    expect(rows[1]).toHaveTextContent(/fastest \d+\.\ds · 1 miss/);
    expect(rows[2]).toHaveTextContent('🥉');
    expect(rows[2]).toHaveTextContent(/^🥉.*2 misses/);
    expect(rows[2]).not.toHaveTextContent('fastest');
    expect(rows[3]).toHaveTextContent(/^4/);
    expect(rows[3]).toHaveTextContent('1 miss');
  });
});
