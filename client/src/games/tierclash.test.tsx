import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);

import { tierclash as T, ITEMS_PER_ROUND, type TierAction, type TierState } from '../../../shared/games/tierclash.ts';
import { isError } from '../../../shared/games/types.ts';
import { makePlayer, makeRoom } from '../test/fakeNet.ts';
import { renderWithTheme } from '../test/render.tsx';
import { TierClash } from './TierClash.tsx';

const NAMES: Record<string, string> = { p1: 'Alice', p2: 'Bob', p3: 'Cara', p4: 'Dan' };
const nameOf = (id: string) => NAMES[id] ?? '?';

function lcg(seed: number) {
  let x = seed >>> 0;
  return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
function fresh(players = ['p1', 'p2', 'p3'], options: Record<string, string | number> = {}): TierState {
  return T.setup({ players, options, random: lcg(4) });
}
function act_(s: TierState, who: string, a: TierAction) {
  const r = T.action(s, who, a, lcg(9), { hostId: 'p1' });
  if (isError(r)) throw new Error(r.error);
  return r.state;
}
function rankAll(s: TierState, who: string, tiers: number[]) {
  tiers.forEach((tier, item) => act_(s, who, { type: 'place', item, tier }));
}
/** Everyone ranks; p3 disagrees wildly on item 0. Returns the state in reveal. */
function revealed(players = ['p1', 'p2', 'p3'], options?: Record<string, string | number>) {
  const s = fresh(players, options);
  for (const p of players) {
    const tiers = Array(ITEMS_PER_ROUND).fill(1);
    if (p === 'p3') tiers[0] = 4;
    rankAll(s, p, tiers);
    act_(s, p, { type: 'lock', locked: true });
  }
  return s;
}

function mount(s: TierState, me = 'p1', hostId = 'p1') {
  const ps = ['p1', 'p2', 'p3', 'p4'].map((_, i) => makePlayer(i + 1));
  const send = vi.fn().mockResolvedValue({ ok: true });
  const ui = (st: TierState) => {
    const view = T.view(st, me);
    const room = makeRoom({
      you: me,
      hostId,
      players: ps,
      status: st.phase === 'over' ? 'ended' : 'playing',
      selectedGame: 'tierclash',
      game: { id: 'tierclash', seats: st.players, view, result: T.result(st) },
    });
    return <TierClash view={view} room={room} seats={st.players} me={me} send={send} nameOf={nameOf} />;
  };
  const utils = renderWithTheme(ui(s));
  return { send, update: (st: TierState) => utils.rerender(ui(st)), ...utils };
}
const items = (s: TierState) => T.view(s, 'p1').items;
const board = () => screen.getByRole('group', { name: 'Your tier list' });
const dt = (data: string) => ({ getData: () => data, setData: vi.fn(), effectAllowed: '' });

afterEach(() => vi.useRealTimers());

describe('TierClash: ranking', () => {
  it('tap an item then a tier to place it; the host can reveal early', () => {
    const s = fresh();
    s.deadline = Date.now() + 90_000;
    const { send, update } = mount(s);
    const its = items(s);
    expect(screen.getByText('Rank it')).toBeInTheDocument();
    expect(screen.getByText('0 of 3 locked in')).toBeInTheDocument();
    expect(screen.getByLabelText('90 seconds left')).not.toHaveClass('urgent');
    expect(screen.getByText('Tap an item, then a tier')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tier S (the best)' })).toBeDisabled();
    expect(screen.getByText(`To place (${ITEMS_PER_ROUND})`)).toBeInTheDocument();
    const item0 = screen.getByRole('button', { name: `${its[0]}, not placed` });
    fireEvent.click(item0);
    expect(item0).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/Now tap a tier for/)).toHaveTextContent(its[0]);
    // Tap again deselects.
    fireEvent.click(item0);
    expect(item0).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(item0);
    fireEvent.click(screen.getByRole('button', { name: `Put ${its[0]} in tier S` }));
    expect(send).toHaveBeenCalledWith({ type: 'place', item: 0, tier: 0 });
    // Optimistic: it moved into the S row already.
    expect(screen.getByRole('button', { name: `${its[0]}, in tier S` })).toBeInTheDocument();
    // Clicking a row (not its label) places too.
    fireEvent.click(screen.getByRole('button', { name: `${its[1]}, not placed` }));
    const rowA = screen.getAllByRole('button', { name: /^Put .* in tier A$/ })[0].parentElement!;
    fireEvent.click(rowA);
    expect(send).toHaveBeenLastCalledWith({ type: 'place', item: 1, tier: 1 });
    // Clicking a row with nothing selected does nothing.
    send.mockClear();
    fireEvent.click(rowA);
    fireEvent.click(screen.getByText(/To place/).parentElement!);
    expect(send).not.toHaveBeenCalled();
    // Select a placed item and tap the tray to unplace it.
    fireEvent.click(screen.getByRole('button', { name: `${its[0]}, in tier S` }));
    fireEvent.click(screen.getByText(/To place/).parentElement!);
    expect(send).toHaveBeenLastCalledWith({ type: 'place', item: 0, tier: null });
    // Server state wins once it changes.
    act_(s, 'p1', { type: 'place', item: 2, tier: 4 });
    update(s);
    expect(screen.getByRole('button', { name: `${its[2]}, in tier D` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${its[0]}, not placed` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `Place all ${ITEMS_PER_ROUND} to lock in` })).toBeDisabled();
    expect(screen.getByRole('complementary', { name: 'Scores' })).toHaveTextContent(`1/${ITEMS_PER_ROUND}`);
    fireEvent.click(screen.getByRole('button', { name: 'Reveal now' }));
    expect(send).toHaveBeenLastCalledWith({ type: 'skip' });
  });

  it('drag and drop onto a tier or back to the tray', () => {
    const s = fresh();
    const { send, container } = mount(s);
    const its = items(s);
    const item0 = screen.getByRole('button', { name: `${its[0]}, not placed` });
    const setData = vi.fn();
    fireEvent.dragStart(item0, { dataTransfer: { setData, effectAllowed: '' } });
    expect(setData).toHaveBeenCalledWith('text/plain', '0');
    const rowB = container.querySelectorAll('.tc-row')[2];
    fireEvent.dragOver(rowB, { dataTransfer: dt('0') });
    expect(rowB).toHaveClass('over');
    fireEvent.dragLeave(rowB);
    expect(rowB).not.toHaveClass('over');
    // Leaving a different target keeps the highlight.
    fireEvent.dragOver(rowB, { dataTransfer: dt('0') });
    fireEvent.dragLeave(container.querySelector('.tc-tray')!);
    expect(rowB).toHaveClass('over');
    fireEvent.drop(rowB, { dataTransfer: dt('0') });
    expect(rowB).not.toHaveClass('over');
    expect(send).toHaveBeenCalledWith({ type: 'place', item: 0, tier: 2 });
    fireEvent.drop(container.querySelector('.tc-tray')!, { dataTransfer: dt('0') });
    expect(send).toHaveBeenLastCalledWith({ type: 'place', item: 0, tier: null });
    send.mockClear();
    fireEvent.drop(rowB, { dataTransfer: dt('junk') });
    expect(send).not.toHaveBeenCalled();
  });

  it('lock in when everything is placed; then nothing moves until you unlock', () => {
    const s = fresh();
    rankAll(s, 'p1', Array(ITEMS_PER_ROUND).fill(1));
    const { send, update, container } = mount(s, 'p1', 'p2');
    expect(screen.getByText('All placed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reveal now' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Lock in' }));
    expect(send).toHaveBeenCalledWith({ type: 'lock', locked: true });
    act_(s, 'p1', { type: 'lock', locked: true });
    update(s);
    expect(screen.getByText('Locked in! Waiting for the others…')).toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'Scores' })).toHaveTextContent('✓ locked');
    // Dropping while locked is ignored, and drag-over doesn't highlight.
    send.mockClear();
    const row = container.querySelectorAll('.tc-row')[0];
    fireEvent.dragOver(row, { dataTransfer: dt('0') });
    expect(row).not.toHaveClass('over');
    fireEvent.drop(row, { dataTransfer: dt('0') });
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    expect(send).toHaveBeenCalledWith({ type: 'lock', locked: false });
  });

  it('spectators and late joiners watch; the host can reveal from there', () => {
    vi.useFakeTimers();
    const s = fresh();
    s.deadline = Date.now() + 5_000;
    T.playerJoined!(s, 'p4');
    const { send } = mount(s, 'p4');
    expect(screen.getByText(/You’re in from the next round\. Everyone is ranking in secret…/)).toBeInTheDocument();
    expect(screen.getAllByRole('listitem').length).toBeGreaterThan(ITEMS_PER_ROUND);
    expect(screen.getByLabelText('5 seconds left')).toHaveClass('urgent');
    expect(screen.getByRole('complementary', { name: 'Scores' })).toHaveTextContent('next round');
    expect(screen.queryByRole('button', { name: 'Reveal now' })).toBeNull();
    act(() => vi.advanceTimersByTime(6000));
    expect(screen.getByLabelText('0 seconds left')).toBeInTheDocument();
    send.mockClear();

    const host = fresh();
    const h = mount(host, 'p4', 'p4');
    expect(screen.getAllByText(/^Everyone is ranking in secret/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Reveal now' }));
    expect(h.send).toHaveBeenCalledWith({ type: 'skip' });
  });

  it('with no deadline there is no clock or bar', () => {
    const s = fresh();
    s.deadline = null;
    const { container } = mount(s);
    expect(container.querySelector('.tc-clock')).toBeNull();
    expect(container.querySelector('.tc-bar')).toBeNull();
  });
});

describe('TierClash: reveal', () => {
  it('shows the group list, the hottest take, everyone’s lists and the ready button', () => {
    const s = revealed();
    expect(s.phase).toBe('reveal');
    const { send, update, container } = mount(s);
    const its = items(s);
    expect(screen.getByText('The verdict')).toBeInTheDocument();
    expect(screen.getByText('Next round soon')).toBeInTheDocument();
    expect(container.querySelector('.tc-hot')).toHaveTextContent(`Cara put ${its[0]} in`);
    const table = screen.getByRole('table');
    expect(within(table).getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Item', 'Group', 'You', 'Bob', 'Cara']);
    expect(within(table).getByLabelText('hottest take')).toBeInTheDocument();
    expect(container.querySelectorAll('td.off').length).toBeGreaterThan(0);
    expect(screen.getByRole('complementary', { name: 'Scores' }).querySelector('.tc-badges')).toHaveTextContent(/^🔥$/);
    expect(container.querySelectorAll('.tc-delta').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(send).toHaveBeenCalledWith({ type: 'ready', ready: true });
    act_(s, 'p1', { type: 'ready', ready: true });
    update(s);
    const r = screen.getByRole('button', { name: '✓ Ready' });
    expect(r).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('1/3 ready')).toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'Scores' })).toHaveTextContent('ready');
    fireEvent.click(r);
    expect(send).toHaveBeenLastCalledWith({ type: 'ready', ready: false });
    fireEvent.click(screen.getByRole('button', { name: 'Next round now' }));
    expect(send).toHaveBeenLastCalledWith({ type: 'skip' });
  });

  it('no hot takes when everyone agrees; the last round offers final scores', () => {
    const s = fresh(['p1', 'p2'], { rounds: 3 });
    s.round = 3;
    for (const p of ['p1', 'p2']) {
      rankAll(s, p, Array(ITEMS_PER_ROUND).fill(0));
      act_(s, p, { type: 'lock' });
    }
    mount(s, 'p4');
    expect(screen.getByText(/No hot takes this round/)).toBeInTheDocument();
    expect(screen.getByText('Final scores next')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    expect(screen.getByRole('table')).toHaveTextContent('Alice');
  });

  it('the host sees “Show final scores” on the last round', () => {
    const s = revealed(['p1', 'p2', 'p3'], { rounds: 3 });
    s.round = 3;
    mount(s);
    expect(screen.getByRole('button', { name: 'Show final scores' })).toBeInTheDocument();
  });

  it('nobody ranked: an empty reveal, and the host can move on', () => {
    const s = fresh();
    act_(s, 'p1', { type: 'skip' });
    const { send } = mount(s);
    expect(screen.getByText('Nobody ranked anything this round.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Next round now' }));
    expect(send).toHaveBeenCalledWith({ type: 'skip' });
    mount(s, 'p2');
    expect(screen.getAllByRole('button', { name: 'Next round now' })).toHaveLength(1);
  });

  it('one ranked list: no hot-takes note', () => {
    const s = fresh();
    act_(s, 'p2', { type: 'place', item: 0, tier: 0 });
    act_(s, 'p1', { type: 'skip' });
    mount(s, 'p2');
    expect(screen.queryByText(/No hot takes/)).toBeNull();
    expect(screen.getByRole('table')).toBeInTheDocument();
  });
});

describe('TierClash: game over', () => {
  function finished(rounds = 3) {
    const s = fresh(['p1', 'p2', 'p3'], { rounds });
    for (let r = 0; r < rounds; r++) {
      for (const p of s.r.order) {
        const tiers = Array(ITEMS_PER_ROUND).fill(1);
        if (p === 'p3') tiers[0] = 4;
        if (p === 'p2' && r === 1) tiers[1] = 4;
        rankAll(s, p, tiers);
        act_(s, p, { type: 'lock', locked: true });
      }
      act_(s, 'p1', { type: 'skip' });
    }
    return s;
  }

  it('podium, spiciest opinions and the hot-take history', () => {
    const s = finished();
    expect(s.phase).toBe('over');
    const { container } = mount(s);
    expect(screen.getByText('Final scores')).toBeInTheDocument();
    expect(screen.getByText('Most in tune with the group')).toBeInTheDocument();
    expect(screen.queryByText(/Category/)).toBeNull();
    expect(container.querySelectorAll('.tc-step').length).toBeGreaterThanOrEqual(2);
    expect(container.querySelector('.tc-step-name.me')).toBeInTheDocument();
    expect(screen.getByText(/Spiciest opinions/)).toHaveTextContent('Cara (2 hot takes)');
    expect(screen.getByRole('complementary', { name: 'Scores' })).toHaveTextContent('🔥×2');
    expect(screen.getByText('Hot takes by round').closest('details')!.querySelectorAll('li')).toHaveLength(3);
    expect(container.querySelector('.tc-clock')).toBeNull();
    expect(screen.getByText('Round 3/3')).toBeInTheDocument();
  });

  it('ended early, a tied podium, one hot take and a quiet round', () => {
    const s = fresh(['p1', 'p2', 'p3']);
    rankAll(s, 'p1', [4, 0, 0, 0, 0, 0, 0, 0]);
    rankAll(s, 'p2', Array(ITEMS_PER_ROUND).fill(0));
    rankAll(s, 'p3', Array(ITEMS_PER_ROUND).fill(0));
    act_(s, 'p1', { type: 'skip' });
    act_(s, 'p1', { type: 'skip' });
    act_(s, 'p1', { type: 'skip' }); // nobody ranked round 2
    T.playerLeft!(s, 'p3');
    T.playerLeft!(s, 'p2');
    expect(s.phase).toBe('over');
    s.scores = { p1: 5, p2: 5, p3: 5 };
    const { container } = mount(s);
    expect(screen.getByText('Game ended early')).toBeInTheDocument();
    expect(container.querySelectorAll('.tc-step')).toHaveLength(1);
    expect(screen.getByText(/Spiciest opinions/)).toHaveTextContent('(1 hot take)');
    expect(screen.getByText(/no hot takes/)).toBeInTheDocument();
  });

  it('no history and no badges: no history panel or spicy line', () => {
    const s = fresh(['p1', 'p2']);
    T.playerLeft!(s, 'p2');
    const { container } = mount(s);
    expect(container.querySelector('.tc-history')).toBeNull();
    expect(screen.queryByText(/Spiciest/)).toBeNull();
  });

  it('three or more score levels get bronze too', () => {
    const s = finished();
    s.waiting = ['p4'];
    s.scores = { p1: 30, p2: 20, p3: 10, p4: 0 };
    const { container } = mount(s, 'p4');
    expect(container.querySelectorAll('.tc-step')).toHaveLength(3);
    expect(container.querySelector('.tc-step.s3')).toHaveTextContent('🥉');
    expect(screen.getByRole('complementary', { name: 'Scores' })).toHaveTextContent('next round');
  });
});

describe('TierClash: colours', () => {
  it('falls back for players not in the room', () => {
    const s = fresh(['p1', 'p9']);
    const { container } = mount(s);
    const li = [...container.querySelectorAll('.tc-score li')].find((l) => l.textContent?.includes('?')) as HTMLElement;
    expect(li.style.getPropertyValue('--pc')).toBe('var(--text-3)');
  });
});
