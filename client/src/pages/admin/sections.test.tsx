// The Rooms, Usage and Server sections.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { notifications } from '@mantine/notifications';

vi.mock('../../net.ts', async () => (await import('../../test/fakeNet.ts')).fakeNetModule);

import type { AdminRoom, AdminRoomPerson, ServerInfo, UsageDay, UsageDetail, UsageOverview, UsageTotals } from '../../../../shared/admin.ts';
import { fail, fakeApi } from '../../test/fakeApi.ts';
import { renderWithTheme } from '../../test/render.tsx';
import { ConfirmHost } from '../../components/Confirm.tsx';
import Admin from './Admin.tsx';
import { barsOf, ticksFor } from './charts.tsx';
import { searchRooms } from './RoomsTab.tsx';
import { formatAge, formatBytes, formatDuration } from './shared.tsx';
import { formatChange } from './UsageTab.tsx';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const u = userEvent.setup();
let api: ReturnType<typeof fakeApi>;

beforeEach(() => {
  api = fakeApi({ 'GET /session': { accounts: true, user: null } });
  window.scrollTo = vi.fn() as any;
});
afterEach(() => {
  act(() => notifications.clean());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
function open(section: string) {
  history.replaceState(null, '', `/admin#${section}`);
  return renderWithTheme(
    <>
      <Admin />
      <ConfirmHost />
    </>,
  );
}
const pane = (name: string) => within(screen.getByRole('region', { name }));

describe('rooms', () => {
  const person = (name: string, patch: Partial<AdminRoomPerson> = {}): AdminRoomPerson => ({ id: `id-${name}`, name, color: '#123456', online: true, role: null, account: null, playing: false, call: null, camera: false, ...patch });
  const room = (code: string, patch: Partial<AdminRoom> = {}): AdminRoom => ({ code, openedAt: Date.now() - 5 * MIN, status: 'lobby', game: null, locked: false, saved: false, people: [], ...patch });
  let rooms: AdminRoom[];
  beforeEach(() => {
    rooms = [
      room('AAAA', {
        status: 'playing',
        game: 'nightfall',
        locked: true,
        people: [person('Ann', { role: 'host', account: 'ann_a', playing: true, call: 'on', camera: true }), person('Bo', { role: 'cohost', call: 'muted', playing: true }), person('Cy', { call: 'listening' }), person('Di', { online: false })],
      }),
      room('BBBB', { status: 'ended', game: 'chess', people: [person('Ed', { account: 'eddy' })] }),
      room('CCCC', { status: 'playing', game: 'jigsaw', saved: true, openedAt: Date.now() - 5 * DAY }),
      room('DDDD'),
      room('EEEE', { status: 'playing', game: 'a-game-of-tomorrow', people: [person('Fay', { playing: true })] }),
    ];
    api.routes['GET /admin/rooms'] = () => rooms;
  });
  const rows = () => within(screen.getByRole('list', { name: 'Rooms' })).getAllByRole('button').map((b) => b.querySelector('.room-code')!.textContent);
  const pick = (code: string) => u.click(within(screen.getByRole('list', { name: 'Rooms' })).getByRole('button', { name: new RegExp(code) }));
  const say = async (title: string, button: string) => u.click(within(await screen.findByRole('dialog', { name: title })).getByRole('button', { name: button }));

  it('lists them, with the first one next to the list', async () => {
    open('rooms');
    const list = within(await screen.findByRole('list', { name: 'Rooms' }));
    expect(rows()).toEqual(['AAAA', 'BBBB', 'CCCC', 'DDDD', 'EEEE']);
    for (const text of ['Nightfall · 3 here', 'Chess, finished · 1 here', 'Jigsaw · Empty, saved', 'In the lobby · Nobody here now', 'A game · 1 here', '5 days']) expect(list.getByText(text)).toBeInTheDocument();
    expect(list.getAllByLabelText('Locked')).toHaveLength(1);
    const first = pane('Room AAAA');
    const people = within(first.getByRole('list', { name: 'People in room AAAA' })).getAllByRole('listitem');
    expect(people.map((li) => li.querySelector('.admin-meta')!.textContent)).toEqual(['Signed in as ann_a', 'Guest', 'Guest', 'Away · Guest']);
    expect(people.map((li) => li.querySelector('.call-mark')?.textContent)).toEqual(['Can talk', 'Muted', 'Listening', undefined]);
    expect(people.map((li) => !!within(li).queryByRole('img', { name: 'Camera on' }))).toEqual([true, false, false, false]);
    expect(first.getByText('3, 1 camera on')).toBeInTheDocument();
    expect(first.getByText('Host')).toBeInTheDocument();
    expect(first.getByText('Co-host')).toBeInTheDocument();
    expect(first.getByText('Locked out')).toBeInTheDocument();
    await pick('CCCC');
    expect(pane('Room CCCC').getByText(/The game is saved/)).toBeInTheDocument();
    expect(pane('Room CCCC').queryByRole('button', { name: 'End call' })).toBeNull();
    await pick('DDDD');
    expect(pane('Room DDDD').getByText(/closes by itself/)).toBeInTheDocument();
  });

  it('finds them by code, nickname or username', async () => {
    expect(searchRooms(rooms, ' bbb').map((r) => r.code)).toEqual(['BBBB']);
    expect(searchRooms(rooms, 'cy').map((r) => r.code)).toEqual(['AAAA']);
    expect(searchRooms(rooms, 'EDDY').map((r) => r.code)).toEqual(['BBBB']);
    open('rooms');
    await screen.findByRole('list', { name: 'Rooms' });
    await u.type(screen.getByLabelText('Search rooms'), 'eddy');
    expect(rows()).toEqual(['BBBB']);
    await u.type(screen.getByLabelText('Search rooms'), 'x');
    expect(screen.getByText('No room matches.')).toBeInTheDocument();
  });

  it('removes and blocks after asking, warning about the game', async () => {
    api.routes['POST /admin/rooms/AAAA/remove'] = { ok: true };
    api.routes['POST /admin/rooms/EEEE/remove'] = fail(404, 'not_found');
    open('rooms');
    await screen.findByRole('list', { name: 'Rooms' });
    const act = async (name: string, action: string) => {
      await u.click(screen.getByRole('button', { name: `Options for ${name}` }));
      await u.click(await screen.findByRole('menuitem', { name: action }));
    };
    await act('Bo', 'Remove');
    expect(await screen.findByText(/^This may end the current game. They can rejoin with the link. People in the room see that an admin did it.$/)).toBeInTheDocument();
    await say('Remove Bo from room AAAA?', 'Cancel');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.last('POST /admin/rooms/AAAA/remove')).toBeUndefined();
    await act('Bo', 'Remove');
    await say('Remove Bo from room AAAA?', 'Remove');
    expect(await screen.findByText('Bo is out of room AAAA')).toBeInTheDocument();
    expect(api.last('POST /admin/rooms/AAAA/remove')!.body).toEqual({ playerId: 'id-Bo', block: false });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await act('Cy', 'Remove and block');
    expect(await screen.findByText(/^They can’t come back/)).toBeInTheDocument();
    await say('Remove and block Cy from room AAAA?', 'Remove and block');
    await waitFor(() => expect(api.last('POST /admin/rooms/AAAA/remove')!.body).toEqual({ playerId: 'id-Cy', block: true }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await pick('EEEE');
    await act('Fay', 'Remove');
    await say('Remove Fay from room EEEE?', 'Remove');
    expect(await screen.findByText('That isn’t there any more.')).toBeInTheDocument();
  });

  it.each([
    ['chess', 'They’re playing, so this ends the current game.'],
    ['draw', 'This may end the current game.'],
  ])('says what removing a player does to a game of %s', async (game, warning) => {
    rooms = [room('GGGG', { status: 'playing', game, people: [person('Pat', { playing: true })] })];
    open('rooms');
    await u.click(await screen.findByRole('button', { name: 'Options for Pat' }));
    await u.click(await screen.findByRole('menuitem', { name: 'Remove' }));
    expect(await screen.findByText(new RegExp(`^${warning}`))).toBeInTheDocument();
    await say('Remove Pat from room GGGG?', 'Cancel');
  });

  it('a game that waits for its players doesn’t end', async () => {
    rooms = [room('GGGG', { status: 'playing', game: 'jigsaw', people: [person('Pat', { playing: true })] })];
    open('rooms');
    await u.click(await screen.findByRole('button', { name: 'Options for Pat' }));
    await u.click(await screen.findByRole('menuitem', { name: 'Remove' }));
    expect(await screen.findByText(/^They can rejoin/)).toBeInTheDocument();
    await say('Remove Pat from room GGGG?', 'Cancel');
  });

  it('ends calls and closes rooms after asking', async () => {
    api.routes['DELETE /admin/rooms/AAAA/call'] = { ok: true };
    api.routes['DELETE /admin/rooms/AAAA'] = () => ((rooms = rooms.slice(1)), { ok: true });
    open('rooms');
    await screen.findByRole('list', { name: 'Rooms' });
    for (const [button, title] of [['End call', 'End the call in room AAAA?'], ['Close room', 'Close room AAAA?']]) {
      await u.click(screen.getByRole('button', { name: button }));
      await say(title, 'Cancel');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    }
    expect(api.calls.some((c) => c.route.startsWith('DELETE'))).toBe(false);
    await u.click(screen.getByRole('button', { name: 'End call' }));
    await say('End the call in room AAAA?', 'End call');
    expect(await screen.findByText('The call in room AAAA is over')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await u.click(screen.getByRole('button', { name: 'Close room' }));
    expect(await screen.findByText(/, and its game is gone\./)).toBeInTheDocument();
    await say('Close room AAAA?', 'Close room');
    expect(await screen.findByText('Room AAAA is closed')).toBeInTheDocument();
    await waitFor(() => expect(rows()[0]).toBe('BBBB'));
    expect(pane('Room AAAA').getByText('This room has closed.')).toBeInTheDocument();
    await pick('DDDD');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await u.click(screen.getByRole('button', { name: 'Close room' }));
    expect(await screen.findByText(/^The room ends for everyone in it\. They/)).toBeInTheDocument();
    await say('Close room DDDD?', 'Cancel');
  });

  it('refreshes without closing a menu; long lists come in parts', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const us = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    rooms = [...rooms, ...Array.from({ length: 120 }, (_, i) => room(`X${i}`))];
    open('rooms');
    await screen.findByRole('list', { name: 'Rooms' });
    expect(rows()).toHaveLength(100);
    await us.click(screen.getByRole('button', { name: 'Show 25 more' }));
    expect(rows()).toHaveLength(125);
    await us.click(screen.getByRole('button', { name: 'Options for Bo' }));
    await screen.findByRole('menuitem', { name: 'Remove' });
    rooms = rooms.map((r) => ({ ...r, locked: true }));
    await act(async () => void (await vi.advanceTimersByTimeAsync(5000)));
    expect(screen.getAllByLabelText('Locked')).toHaveLength(125);
    expect(screen.getByRole('menuitem', { name: 'Remove' })).toBeInTheDocument();
  });

  it('keeps showing the same room when the list changes, and says when it has closed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const us = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const refresh = () => act(async () => void (await vi.advanceTimersByTimeAsync(5000)));
    const { container } = open('rooms');
    await screen.findByRole('list', { name: 'Rooms' });
    // Not even picked: it's there because it was the first.
    await us.click(screen.getByRole('button', { name: 'Options for Bo' }));
    await screen.findByRole('menuitem', { name: 'Remove' });
    rooms = [...rooms].reverse();
    await refresh();
    expect(rows()[0]).toBe('EEEE');
    expect(screen.getByRole('region', { name: 'Room AAAA' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Remove' })).toBeInTheDocument();
    await us.keyboard('{Escape}');
    // Searching for others doesn't change it either.
    await us.type(screen.getByLabelText('Search rooms'), 'bbbb');
    expect(screen.getByRole('region', { name: 'Room AAAA' })).toBeInTheDocument();
    // It closes; even another room with its code isn't it.
    rooms = rooms.map((r) => (r.code === 'AAAA' ? { ...r, openedAt: r.openedAt + 1 } : r));
    await refresh();
    expect(pane('Room AAAA').getByText('This room has closed.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close room' })).toBeNull();
    // On phones that stays open too, until they go back to their place in the list.
    await us.clear(screen.getByLabelText('Search rooms'));
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 340 });
    await us.click(within(screen.getByRole('list', { name: 'Rooms' })).getByRole('button', { name: /BBBB/ }));
    rooms = [];
    await refresh();
    expect(pane('Room BBBB').getByText('This room has closed.')).toBeInTheDocument();
    expect(container.querySelector('.admin-split')).toHaveClass('opened');
    await us.click(screen.getByRole('button', { name: 'Back to the list' }));
    expect(container.querySelector('.admin-split')).not.toHaveClass('opened');
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 340);
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 });
  });

  it('takes turns with the list on phones, and goes back to where it was', async () => {
    const { container } = open('rooms');
    await screen.findByRole('list', { name: 'Rooms' });
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 340 });
    await pick('BBBB');
    expect(container.querySelector('.admin-split')).toHaveClass('opened');
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 0);
    await u.click(screen.getByRole('button', { name: 'Back to the list' }));
    expect(container.querySelector('.admin-split')).not.toHaveClass('opened');
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 340);
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 });
  });

  it('none, or no answer', async () => {
    delete api.routes['GET /admin/rooms'];
    open('rooms');
    await screen.findByRole('button', { name: 'Try again' });
    api.routes['GET /admin/rooms'] = [];
    await u.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('There are no rooms right now.')).toBeInTheDocument();
  });
});

describe('usage', () => {
  const totals = (patch: Partial<UsageTotals> = {}): UsageTotals => ({ roomMs: 10 * HOUR, gameMs: 5 * HOUR, callMs: 2 * HOUR, started: 12, finished: 9, ...patch });
  const none = totals({ roomMs: 0, gameMs: 0, callMs: 0, started: 0, finished: 0 });
  const week = Array.from({ length: 7 }, (_, i): UsageDay => ({ day: `2026-12-${14 + i}`, roomMs: i * HOUR, gameMs: i * MIN, callMs: 0 }));
  const hours = () => Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  const report = { zone: 'America/New_York', keepDays: 365, totals: totals(), previous: totals({ roomMs: 5 * HOUR, callMs: 4 * HOUR, finished: 0 }), days: week, games: [{ id: 'chess', started: 1200, finished: 3, ms: 2 * HOUR }, { id: 'gone', started: 1, finished: 0, ms: 0 }] };
  let overview: UsageOverview;
  let detail: UsageDetail;
  const zone = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone);
  beforeEach(() => {
    const busy = hours();
    busy[4][21] = 3 * HOUR;
    busy[0][9] = HOUR;
    overview = { ...report, hours: busy, guests: totals({ callMs: 0 }), people: [{ id: 'id/sam', username: 'sam', ...totals() }, { id: 'kim', username: 'kim', ...none, roomMs: MIN }] };
    detail = { ...report, games: [], id: 'id/sam', username: 'sam', totals: totals({ started: 3 }) };
    api.routes['GET /admin/usage'] = () => overview;
    api.routes['GET /admin/usage/id%2Fsam'] = () => detail;
  });

  it('everyone: totals against the time before, days, hours and games', async () => {
    open('usage');
    await screen.findByRole('list', { name: 'People' });
    expect(api.calls.at(-1)!.route).toBe(`GET /admin/usage?range=7d&zone=${zone}`);
    const all = pane('Everyone');
    expect([...document.querySelectorAll('.stats > div')].map((d) => [...d.children].map((c) => c.textContent))).toEqual([
      ['Time in rooms', '10 h', '+100%'],
      ['Time in games', '5 h', 'Same'],
      ['Time in calls', '2 h', '−50%'],
      ['Games started', '12', 'Same'],
      ['Games finished', '9', 'Nothing before'],
    ]);
    expect(all.getByText('Compared with the 7 days before, up to this time of day.')).toBeInTheDocument();
    expect(all.getByText('Time zone: America/New York')).toBeInTheDocument();
    expect(all.getByRole('list', { name: 'Most played games' })).toHaveTextContent(/Chess2 h1,200×.*A game that’s gone0 min1×/);
    const list = within(screen.getByRole('list', { name: 'People' }));
    expect(list.getAllByRole('button')).toHaveLength(3);
    expect(list.getByText('Guests, all together')).toBeInTheDocument();
    expect(list.getByText('Nobody without an account is told apart')).toBeInTheDocument();
    expect(list.getByText('No games')).toBeInTheDocument();
    expect(screen.getByText(/Kept for 365 days\./)).toBeInTheDocument();
  });

  it('the charts have tables, and tell a bar’s numbers when pointed at or with the arrow keys', async () => {
    open('usage');
    const plot = await screen.findByRole('img', { name: 'Time in rooms per day, 7 days' });
    const readout = plot.closest('figure')!.querySelector('.chart-readout')!;
    expect(readout).toHaveTextContent('Most: 6 h, Sun, Dec 20');
    const table = screen.getByRole('table', { name: 'Time in rooms per day' });
    expect(within(table).getAllByRole('row')[2]).toHaveTextContent('Tue, Dec 151 h1 min0 min');
    const cols = plot.querySelectorAll('.chart-col');
    fireEvent.pointerEnter(cols[2]);
    expect(readout).toHaveTextContent('Wed, Dec 16: 2 h, 2 min in games, 0 min in calls');
    fireEvent.pointerLeave(plot);
    expect(readout).toHaveTextContent('Most');
    fireEvent.pointerDown(cols[1]);
    expect(readout).toHaveTextContent('Tue, Dec 15');
    fireEvent.keyDown(plot, { key: 'ArrowRight' });
    expect(readout).toHaveTextContent('Wed, Dec 16');
    fireEvent.keyDown(plot, { key: 'Tab' });
    fireEvent.blur(plot);
    fireEvent.keyDown(plot, { key: 'ArrowRight' });
    expect(readout).toHaveTextContent('Mon, Dec 14');
    fireEvent.keyDown(plot, { key: 'ArrowLeft' });
    expect(readout).toHaveTextContent('Mon, Dec 14');
    fireEvent.blur(plot);
    fireEvent.keyDown(plot, { key: 'ArrowLeft' });
    expect(readout).toHaveTextContent('Sun, Dec 20');

    const heat = screen.getByRole('img', { name: 'Busy hours, by weekday and hour' });
    const busy = heat.closest('figure')!.querySelector('.chart-readout')!;
    expect(busy).toHaveTextContent('Busiest: Fri 21:00, 3 h');
    const cells = heat.querySelectorAll('.heat-cell');
    // The mark's size says as much as its colour.
    expect([...cells].filter((c) => c.firstChild).map((c) => (c.firstChild as HTMLElement).style.getPropertyValue('--v'))).toEqual([String(1 / 3), '1']);
    fireEvent.pointerEnter(cells[9]);
    expect(busy.textContent).toBe('Mon 09:00, 1 h');
    fireEvent.pointerDown(cells[10]);
    expect(busy.textContent).toBe('Mon 10:00, 0 min');
    fireEvent.pointerLeave(heat);
    expect(busy).toHaveTextContent('Busiest');
    expect(within(screen.getByRole('table', { name: 'Time in rooms by weekday and hour' })).getAllByRole('row')).toHaveLength(25);
  });

  it('one person, over other ranges, and back', async () => {
    open('usage');
    await u.click(await screen.findByRole('button', { name: /^sam/ }));
    expect(await pane('sam').findByText('No games.')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /Busy hours/ })).toBeNull();
    detail = { ...detail, previous: null };
    overview = { ...overview, people: [], keepDays: 0 };
    await u.click(screen.getByText('All time'));
    await waitFor(() => expect(api.last(`GET /admin/usage/id%2Fsam?range=all&zone=${zone}`)).toBeTruthy());
    await waitFor(() => expect(screen.queryByText(/Compared with/)).toBeNull());
    // Still named, though the list doesn't have them now.
    expect(await pane('sam').findByText('Games started')).toBeInTheDocument();
    expect(screen.getByText('Nobody with an account was in a room in this time.')).toBeInTheDocument();
    expect(screen.getByText(/Kept without an age limit/)).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Back to the list' }));
    expect(screen.getByRole('region', { name: 'Everyone' })).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: /^Everyone/ }));
  });

  it('nothing yet, and no answer', async () => {
    overview = { ...overview, totals: none, guests: none, people: [], hours: hours() };
    open('usage');
    expect(await screen.findByText('Nothing in the last 7 days.')).toBeInTheDocument();
    expect(screen.queryByText('Guests, all together')).toBeNull();
    // A game that has only just begun.
    overview = { ...overview, totals: { ...none, started: 1 }, guests: totals(), days: week.map((d) => ({ ...d, roomMs: 0 })) };
    await u.click(screen.getByText('30 days'));
    expect(await screen.findByRole('img', { name: /Time in rooms/ })).toBeInTheDocument();
    expect([...document.querySelectorAll('.chart-readout')].map((r) => r.textContent)).toEqual(['', '']);
    expect(screen.getAllByText('2 h in calls').length).toBeGreaterThan(0);
    overview = { ...overview, totals: none };
    await u.click(screen.getByText('All time'));
    expect(await screen.findByText('Nothing has been counted yet.')).toBeInTheDocument();
    delete api.routes['GET /admin/usage'];
    await u.click(screen.getByText('7 days'));
    for (const b of await screen.findAllByRole('button', { name: 'Try again' })) await u.click(b);
    expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(2);
  });

  it('someone who is gone', async () => {
    open('usage');
    await u.click(await screen.findByRole('button', { name: /^sam/ }));
    await pane('sam').findByText('Games started');
    // Only trouble: what's there stays.
    api.routes['GET /admin/usage/id%2Fsam'] = fail(500, 'server_error');
    const refresh = () => act(async () => void document.dispatchEvent(new Event('visibilitychange')));
    await refresh();
    expect(pane('sam').getByText('Games started')).toBeInTheDocument();
    api.routes['GET /admin/usage/id%2Fsam'] = fail(404, 'not_found');
    await refresh();
    expect(await screen.findByText('This account has been deleted.')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'sam' })).toBeNull();
    expect(screen.queryByText('Games started')).toBeNull();
  });

  it('many days become weeks or months', () => {
    const days = (count: number) => Array.from({ length: count }, (_, i): UsageDay => ({ day: new Date(Date.UTC(2026, 0, 1) + i * DAY).toISOString().slice(0, 10), roomMs: 1, gameMs: 2, callMs: 3 }));
    expect(barsOf(days(30))).toMatchObject({ unit: 'day', bars: { length: 30 } });
    expect(barsOf(days(30)).bars[1]).toMatchObject({ label: 'Fri, Jan 2', short: 'Jan 2' });
    const weeks = barsOf(days(100));
    expect(weeks.unit).toBe('week');
    // 1 January was a Thursday.
    expect(weeks.bars.slice(0, 2)).toEqual([{ label: 'Week of Dec 29, 2025', short: 'Dec 29', roomMs: 4, gameMs: 8, callMs: 12 }, { label: 'Week of Jan 5, 2026', short: 'Jan 5', roomMs: 7, gameMs: 14, callMs: 21 }]);
    const months = barsOf(days(500));
    expect(months).toMatchObject({ unit: 'month', bars: { length: 17 } });
    expect(months.bars[1]).toMatchObject({ label: 'February 2026', roomMs: 28 });
  });

  it('every other date can go on narrow screens, except of a week', async () => {
    const names = () => [...document.querySelectorAll('.chart-col em')].map((e) => e.className);
    open('usage');
    await screen.findByRole('img', { name: /Time in rooms/ });
    expect(names()).toEqual(Array(7).fill(''));
    overview = { ...overview, days: Array.from({ length: 30 }, (_, i): UsageDay => ({ day: `2026-11-${String(i + 1).padStart(2, '0')}`, roomMs: 1, gameMs: 0, callMs: 0 })) };
    await u.click(screen.getByText('30 days'));
    await waitFor(() => expect(names()).toEqual(['', 'spare', '', 'spare', '', 'spare']));
  });

  it('round lines, and changes in words', () => {
    expect(ticksFor(0)).toEqual([0, MIN]);
    expect(ticksFor(50 * MIN).map((t) => t / MIN)).toEqual([0, 15, 30, 45, 60]);
    expect(ticksFor(65 * HOUR).map((t) => t / HOUR)).toEqual([0, 20, 40, 60, 80]);
    expect(ticksFor(1234 * HOUR).map((t) => t / HOUR)).toEqual([0, 500, 1000, 1500]);
    expect([formatChange(3, 0), formatChange(3, 2), formatChange(1, 2), formatChange(2, 2)]).toEqual([null, '+50%', '−50%', 'Same']);
  });
});

describe('server', () => {
  const GB = 1024 ** 3;
  let info: ServerInfo;
  beforeEach(() => {
    info = {
      version: '1.2.3',
      node: 'v24.1.0',
      startedAt: Date.now() - 3 * DAY,
      uptimeMs: 3 * DAY,
      memory: { used: GB / 4, limit: GB, total: 16 * GB },
      connections: 1234,
      rooms: { open: 5, live: 3, saved: 1 },
      calls: { count: 2, people: 7 },
      disk: { data: 5 * GB, database: 300_000, free: 20 * GB },
      cloudflare: { calls: true, turn: false },
    };
    api.routes['GET /admin/server'] = () => info;
  });
  const row = (card: string, label: string) => pane(card).getByText(label).nextSibling!.textContent;

  it('shows its numbers', async () => {
    open('server');
    await screen.findByRole('region', { name: 'Memory' });
    expect([row('Buddies', 'Version'), row('Buddies', 'Node.js'), row('Buddies', 'Running for')]).toEqual(['1.2.3', '24.1.0', '3 days']);
    expect([row('Right now', 'Open connections'), row('Right now', 'Rooms with people'), row('Right now', 'Calls')]).toEqual(['1,234', '3 of 5', '2, with 7 people']);
    expect([row('Storage', 'Data folder'), row('Storage', 'Accounts and usage'), row('Storage', 'Free on this disk')]).toEqual(['5.0 GB', '293 KB', '20 GB']);
    expect([row('Voice and video calls', 'Cloudflare’s keys for calls'), row('Voice and video calls', 'TURN, for strict networks')]).toEqual(['Set', 'Not set']);
    expect(screen.getByRole('meter', { name: 'Memory in use' })).toHaveAttribute('aria-valuenow', '25');
    expect(screen.getByText('25% of its limit')).toBeInTheDocument();
  });

  it('warns when memory or the disk is nearly full', async () => {
    info = { ...info, memory: { ...info.memory, used: 0.9 * GB }, disk: { ...info.disk, free: GB / 2 } };
    open('server');
    expect(await screen.findByText('Nearly full: 90% in use.')).toBeInTheDocument();
    expect(screen.getByText(/The disk is nearly full/)).toBeInTheDocument();
  });

  it('knows little, and has no calls', async () => {
    info = { ...info, version: null, memory: { ...info.memory, limit: null }, calls: { count: 0, people: 0 }, disk: { data: null, database: null, free: null }, cloudflare: { calls: false, turn: false } };
    delete api.routes['GET /admin/server'];
    open('server');
    const again = await screen.findByRole('button', { name: 'Try again' });
    api.routes['GET /admin/server'] = () => info;
    await u.click(again);
    await screen.findByRole('region', { name: 'Memory' });
    expect([row('Buddies', 'Version'), row('Memory', 'This machine has'), row('Right now', 'Calls'), row('Storage', 'Data folder')]).toEqual(['Unknown', '16 GB', 'None', 'Unknown']);
    expect(screen.queryByRole('button', { name: 'Test connection' })).toBeNull();
    expect(screen.getByText(/Calls are off/)).toBeInTheDocument();
  });

  it('tests the connection, and says how it went', async () => {
    open('server');
    const button = await screen.findByRole('button', { name: 'Test connection' });
    for (const [answer, text] of [
      [{ result: 'ok', ms: 80 }, /It works.*\(80 ms\)/],
      [{ result: 'refused', ms: 80 }, /didn’t accept the keys/],
      [{ result: 'timeout', ms: 80 }, /didn’t answer in time/],
      [{ result: 'unreachable', ms: 80 }, /couldn’t reach Cloudflare/],
      [{ result: 'failed', ms: 80 }, /answered with an error/],
      [fail(429, 'rate_limited', { retryAfter: 300 }), /Too many tries. Wait 5 min/],
    ] as const) {
      api.routes['POST /admin/server/test'] = answer;
      await u.click(button);
      expect(await screen.findByText(text)).toBeInTheDocument();
    }
  });
});

it('amounts', () => {
  expect([0, 10_000, 45 * MIN, HOUR, 200 * MIN, 25 * HOUR + 20 * MIN].map(formatDuration)).toEqual(['0 min', 'under 1 min', '45 min', '1 h', '3 h 20 min', '25 h']);
  expect([-5, 47 * HOUR, 3 * DAY].map(formatAge)).toEqual(['0 min', '47 h', '3 days']);
  expect([null, 12, 5000, 5e7].map(formatBytes)).toEqual(['Unknown', '12 B', '4.9 KB', '48 MB']);
});
