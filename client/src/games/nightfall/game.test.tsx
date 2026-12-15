import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { MotionGlobalConfig } from 'motion/react';

vi.mock('../../net.ts', async () => (await import('../../test/fakeNet.ts')).fakeNetModule);
vi.mock('./sfx.ts', () => ({
  sfx: { scene: vi.fn(), heartbeat: vi.fn(), ready: vi.fn(), vote: vi.fn(), tally: vi.fn() },
  setAmbience: vi.fn(),
}));

import { nightfall as G, clock, NONE, type NfState, type NfView, type Role } from '../../../../shared/games/nightfall.ts';
import { makePlayer, makeRoom } from '../../test/fakeNet.ts';
import { renderWithTheme } from '../../test/render.tsx';
import { setAmbience, sfx } from './sfx.ts';
import NightfallGame from './NightfallGame.tsx';

MotionGlobalConfig.skipAnimations = true;

const P = ['p1', 'p2', 'p3', 'p4', 'p5'];
const NAMES: Record<string, string> = { p1: 'Alice', p2: 'Bob', p3: 'Cara', p4: 'Dan', p5: 'Eve' };
const nameOf = (id: string) => NAMES[id] ?? '?';
const rnd = () => 0.42;

let T = Date.now();
clock.now = () => T;
beforeEach(() => {
  T = Date.now() - 10_000; // phases began a while ago: no cutscene on mount
  vi.clearAllMocks();
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Five players with the given roles (default: Eve the lone Shade). */
function newGame(roles: Partial<Record<string, Role>> = {}, reveal = 'on'): NfState {
  const s = G.setup({ players: P, options: { stargazer: 'on', warden: 'on', trickster: 'off', reveal, nightSecs: 45, discussSecs: 120, voteSecs: 45 }, random: rnd });
  P.forEach((p) => (s.roles[p] = roles[p] ?? (p === 'p5' ? 'shade' : 'villager')));
  return s;
}
function act_(s: NfState, p: string, a: object) {
  const r = G.action(s, p, a as never, rnd, { hostId: 'p1' });
  if ('error' in r) throw new Error(r.error);
  return s;
}

function mount(v: NfView, me = 'p1', hostId = 'p1') {
  const players = P.map((_, i) => makePlayer(i + 1));
  const room = makeRoom({ you: me, hostId, players, status: 'playing', selectedGame: 'nightfall', game: { id: 'nightfall', seats: P, view: v, result: null } });
  const send = vi.fn().mockResolvedValue({ ok: true });
  const utils = renderWithTheme(<NightfallGame view={v} room={room} seats={P} me={me} send={send} nameOf={nameOf} />);
  const rerender = (nv: NfView) =>
    utils.rerender(<NightfallGame view={nv} room={{ ...room, game: { ...room.game!, view: nv } }} seats={P} me={me} send={send} nameOf={nameOf} />);
  return { send, ...utils, rerender };
}

/** A night with the given roles (state after the role reveal). */
function night(roles: Partial<Record<string, Role>> = {}, reveal = 'on') {
  const s = newGame(roles, reveal);
  act_(s, 'p1', { type: 'skip' });
  expect(s.phase).toBe('night');
  return s;
}

describe('NightfallGame: roles', () => {
  it('peeks at the role card, readies up and lets the host begin the night', async () => {
    const s = newGame();
    s.ready = ['p2'];
    const { send } = mount(G.view(s, 'p1'));
    expect(screen.getByRole('region', { name: /Prologue: Your role/ })).toBeInTheDocument();
    // Bob is ready: his token says so.
    expect(screen.getByRole('img', { name: 'Bob' })).toHaveTextContent('ready');
    expect(screen.getByText('1/5 ready')).toBeInTheDocument();

    const peek = screen.getByRole('button', { name: 'Peek at your role' });
    fireEvent.click(peek);
    expect(screen.getByRole('button', { name: 'Hide your role' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Hide your role' }));
    expect(screen.getByRole('button', { name: 'Peek at your role' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'I’m ready' }));
    expect(send).toHaveBeenCalledWith({ type: 'ready', ready: true });
    fireEvent.click(screen.getByRole('button', { name: 'Begin the night' }));
    expect(send).toHaveBeenCalledWith({ type: 'skip' });
  });

  it('closes the peeked card by itself after a few seconds', () => {
    vi.useFakeTimers();
    mount(G.view(newGame(), 'p1'));
    fireEvent.click(screen.getByRole('button', { name: 'Peek at your role' }));
    expect(screen.getByRole('button', { name: 'Hide your role' })).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(4100));
    expect(screen.getByRole('button', { name: 'Peek at your role' })).toBeInTheDocument();
  });

  it('shows a ready player a toggle back and no skip button to non-hosts', () => {
    const s = newGame();
    s.ready = ['p2'];
    const { send } = mount(G.view(s, 'p2'), 'p2');
    fireEvent.click(screen.getByRole('button', { name: '✓ Ready' }));
    expect(send).toHaveBeenCalledWith({ type: 'ready', ready: false });
    expect(screen.queryByRole('button', { name: 'Begin the night' })).toBeNull();
  });

  it('tells a spectator they are watching, with no ready button', () => {
    const s = newGame();
    mount(G.view(s, 'p9'), 'p9');
    expect(screen.getByText(/You’re watching/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'I’m ready' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Peek/ })).toBeNull();
  });

  it('shows a Shade their fellow Shades on the card and in the square', () => {
    const s = newGame({ p4: 'shade', p5: 'shade' });
    mount(G.view(s, 'p5'), 'p5');
    expect(screen.getByText('Fellow Shades:')).toBeInTheDocument();
    expect(screen.getByText('Dan', { selector: 'b' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Dan' })).toHaveTextContent('🌑');
  });
});

describe('NightfallGame: night', () => {
  it('a villager sleeps through it, and the fallen are told the night passes over them', () => {
    const s = night();
    const { unmount } = mount(G.view(s, 'p2'), 'p2');
    expect(screen.getByText(/Hollowmere sleeps/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /tonight/ })).toBeNull();
    unmount();
    s.alive = s.alive.filter((p) => p !== 'p2');
    s.deaths.p2 = { day: 0, cause: 'left' };
    mount(G.view(s, 'p2'), 'p2');
    expect(screen.getByText('The night passes over you.')).toBeInTheDocument();
    expect(screen.getByText(/You have fallen/)).toBeInTheDocument();
  });

  it('Shades see each other’s picks, whisper, and re-tapping their prey does nothing', async () => {
    const s = night({ p4: 'shade', p5: 'shade' });
    act_(s, 'p4', { type: 'target', target: 'p2' });
    act_(s, 'p5', { type: 'target', target: 'p3' });
    act_(s, 'p4', { type: 'whisper', text: 'Bob is sus' });
    const { send } = mount(G.view(s, 'p5'), 'p5');
    expect(screen.getByText(/You chose Cara\. Tap someone else to change\./)).toBeInTheDocument();
    expect(screen.getByText(/A majority of living Shades must agree\./)).toBeInTheDocument();
    // Dan's pick shows on Bob's token; Eve's own pick is marked as her prey.
    expect(screen.getByRole('button', { name: 'Take Bob tonight' })).toHaveTextContent('🌑 Dan');
    const cara = screen.getByRole('button', { name: 'Take Cara tonight' });
    expect(cara).toHaveTextContent('your prey');
    fireEvent.click(cara);
    expect(send).not.toHaveBeenCalled();
    // Fellow Shades can't be picked.
    expect(screen.queryByRole('button', { name: 'Take Dan tonight' })).toBeNull();

    expect(screen.getByText('Bob is sus')).toBeInTheDocument();
    const input = screen.getByRole('textbox', { name: 'Whisper to your fellow Shades' });
    const btn = screen.getByRole('button', { name: 'Send' });
    expect(btn).toBeDisabled();
    fireEvent.submit(input.closest('form')!);
    expect(send).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'agreed' } });
    fireEvent.click(btn);
    expect(send).toHaveBeenCalledWith({ type: 'whisper', text: 'agreed' });
    await waitFor(() => expect(input).toHaveValue(''));
  });

  it('keeps a whisper that failed to send', async () => {
    const s = night({ p4: 'shade', p5: 'shade' });
    const { send } = mount(G.view(s, 'p5'), 'p5');
    expect(screen.getByText('No whispers yet.')).toBeInTheDocument();
    expect(screen.getByText(/Tap a villager in the square\./)).toBeInTheDocument();
    send.mockResolvedValueOnce({ ok: false, error: 'nope' });
    const input = screen.getByRole('textbox', { name: 'Whisper to your fellow Shades' });
    fireEvent.change(input, { target: { value: 'hi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await act(async () => {});
    expect(send).toHaveBeenCalledWith({ type: 'whisper', text: 'hi' });
    expect(input).toHaveValue('hi');
  });

  it('a lone Shade whose mate has fallen hunts alone', () => {
    const s = night({ p4: 'shade', p5: 'shade' });
    s.alive = s.alive.filter((p) => p !== 'p4');
    s.deaths.p4 = { day: 0, cause: 'left' };
    mount(G.view(s, 'p5'), 'p5');
    expect(screen.getByText(/You hunt alone\./)).toBeInTheDocument();
  });

  it('the Stargazer reads a player, then sees the vision and earlier ones', () => {
    const s = night({ p1: 'stargazer' });
    const { send, unmount } = mount(G.view(s, 'p1'));
    expect(screen.getByRole('heading', { name: 'Read the stars' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Read the stars over Eve' }));
    expect(send).toHaveBeenCalledWith({ type: 'peek', target: 'p5' });
    expect(screen.queryByRole('button', { name: 'Read the stars over Alice' })).toBeNull();
    unmount();

    s.visions.push({ night: 0, target: 'p2', shade: false });
    act_(s, 'p1', { type: 'peek', target: 'p5' });
    mount(G.view(s, 'p1'));
    expect(screen.getByText(/Eve is a Shade! 🌑/)).toBeInTheDocument();
    const list = screen.getByRole('list');
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Night 0: Bob — not a Shade', 'Night 1: Eve — Shade']);
    // Tokens carry what the stars said; nothing more can be read tonight.
    expect(screen.getByRole('img', { name: 'Bob' })).toHaveTextContent('not a Shade');
    expect(screen.queryByRole('button', { name: /Read the stars over/ })).toBeNull();
  });

  it('shows a calm vision when the read player is not a Shade', () => {
    const s = night({ p1: 'stargazer' });
    act_(s, 'p1', { type: 'peek', target: 'p3' });
    mount(G.view(s, 'p1'));
    expect(screen.getByText(/Cara is not a Shade ✨/)).toBeInTheDocument();
  });

  it('the Warden shields anyone but last night’s pick, themself included', () => {
    const s = night({ p1: 'warden' });
    s.wardLast = 'p3';
    const { send, unmount } = mount(G.view(s, 'p1'));
    expect(screen.getByText(/Tap anyone in the square/)).toBeInTheDocument();
    const cara = screen.getByRole('button', { name: 'Cara' });
    expect(cara).toBeDisabled();
    expect(cara).toHaveTextContent('shielded last night');
    fireEvent.click(screen.getByRole('button', { name: 'Shield yourself tonight' }));
    expect(send).toHaveBeenCalledWith({ type: 'shield', target: 'p1' });
    fireEvent.click(screen.getByRole('button', { name: 'Shield Bob tonight' }));
    expect(send).toHaveBeenCalledWith({ type: 'shield', target: 'p2' });
    unmount();

    act_(s, 'p1', { type: 'shield', target: 'p1' });
    const m = mount(G.view(s, 'p1'));
    expect(screen.getByText(/You’re guarding yourself/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Shield yourself tonight' })).toHaveTextContent('shielded');
    m.unmount();
    act_(s, 'p1', { type: 'shield', target: 'p2' });
    mount(G.view(s, 'p1'));
    expect(screen.getByText(/You’re guarding Bob/)).toBeInTheDocument();
  });

  it('marks the Stargazer’s pick as read', () => {
    const v = G.view(night({ p1: 'stargazer' }), 'p1');
    // Hand-built: a pick without a vision (in-flight), to show the selected tag.
    mount({ ...v, myPick: 'p2' });
    expect(screen.getByRole('button', { name: 'Read the stars over Bob' })).toHaveTextContent('read');
  });
});

describe('NightfallGame: day and vote', () => {
  function day(roles: Partial<Record<string, Role>> = {}, reveal = 'on', prey = 'p2') {
    const s = night(roles, reveal);
    act_(s, 'p5', { type: 'target', target: prey });
    return s;
  }

  it('announces who was taken (with their role when roles are revealed) and offers the vote', () => {
    const s = day({ p1: 'stargazer', p2: 'warden', p5: 'shade' }, 'on', 'p3');
    // Not finished: Stargazer and Warden still to act. Finish the night.
    act_(s, 'p1', { type: 'peek', target: 'p4' });
    act_(s, 'p2', { type: 'shield', target: 'p4' });
    expect(s.phase).toBe('day');
    s.ready = ['p2'];
    const { send } = mount(G.view(s, 'p1'));
    expect(screen.getByText('Cara was taken in the night')).toBeInTheDocument();
    expect(screen.getByText('They were the Villager.')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Cara, taken · night 1, the Villager' })).toHaveTextContent('🏮');
    expect(screen.getByRole('img', { name: 'Bob' })).toHaveTextContent('ready');
    expect(screen.getByText('Hollowmere · 4 of 5 standing')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ready to vote' }));
    expect(send).toHaveBeenCalledWith({ type: 'ready', ready: true });
    fireEvent.click(screen.getByRole('button', { name: 'Start the vote' }));
    expect(send).toHaveBeenCalledWith({ type: 'skip' });
    // The chronicle records the night.
    expect(within(screen.getByRole('region', { name: 'Chronicle' })).getByText(/was taken\./)).toHaveTextContent('Night 1: Cara was taken.');
  });

  it('keeps the role of the taken secret when roles are not revealed', () => {
    const s = day({ p1: 'villager', p2: 'villager', p3: 'villager', p4: 'villager' }, 'off');
    mount(G.view(s, 'p1'));
    expect(screen.getByText('Their lantern has gone out.')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Bob, taken · night 1' })).toHaveTextContent('B');
  });

  it('wakes untouched when the Warden saved the prey', () => {
    const s = night({ p1: 'warden', p2: 'villager', p3: 'villager', p4: 'villager' });
    act_(s, 'p1', { type: 'shield', target: 'p2' });
    act_(s, 'p5', { type: 'target', target: 'p2' });
    expect(s.phase).toBe('day');
    mount(G.view(s, 'p1'));
    expect(screen.getByText('The village wakes untouched')).toBeInTheDocument();
    expect(screen.getByText('No one was taken in the night.')).toBeInTheDocument();
    expect(screen.getByText('Night 1: a quiet night.')).toBeInTheDocument();
  });

  it('the fallen watch the vote; voters see and can change their own vote', () => {
    const s = day();
    act_(s, 'p1', { type: 'skip' });
    expect(s.phase).toBe('vote');
    const dead = mount(G.view(s, 'p2'), 'p2');
    expect(screen.getByText('The living are voting…')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Spare everyone' })).toBeNull();
    dead.unmount();

    act_(s, 'p1', { type: 'vote', target: 'p5' });
    act_(s, 'p3', { type: 'vote', target: NONE });
    const { send, unmount } = mount(G.view(s, 'p1'));
    expect(screen.getByText('You voted to banish Eve')).toBeInTheDocument();
    expect(screen.getByText('2/4 voted')).toBeInTheDocument();
    const eve = screen.getByRole('button', { name: 'Vote to banish Eve' });
    expect(eve).toHaveTextContent('your vote');
    fireEvent.click(eve);
    expect(send).not.toHaveBeenCalled();
    expect(sfx.vote).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Vote to banish Dan' }));
    expect(sfx.vote).toHaveBeenCalled();
    expect(send).toHaveBeenCalledWith({ type: 'vote', target: 'p4' });
    unmount();

    mount(G.view(s, 'p3'), 'p3');
    expect(screen.getByText('You voted to spare everyone')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Spare everyone' })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('NightfallGame: verdict and ending', () => {
  /** Day 1 vote with Bob taken; votes as given (voter → target). */
  function vote(votes: Record<string, string>, roles: Partial<Record<string, Role>> = {}, opts: { reveal?: string } = {}) {
    const s = night(roles, opts.reveal);
    act_(s, 'p5', { type: 'target', target: 'p2' });
    act_(s, 'p1', { type: 'skip' });
    for (const [from, to] of Object.entries(votes)) act_(s, from, { type: 'vote', target: to });
    return s;
  }

  it('shows the tally with arrows and the banished player’s role, and the host brings on the night', () => {
    const s = night({ p4: 'shade', p5: 'shade' });
    s.players.push('p6');
    s.roles.p6 = 'villager';
    s.alive.push('p6');
    NAMES.p6 = 'Finn';
    act_(s, 'p4', { type: 'target', target: 'p2' });
    act_(s, 'p5', { type: 'target', target: 'p2' });
    act_(s, 'p1', { type: 'skip' });
    // Alice, Cara, Finn → Dan; Dan → Alice; Eve spares.
    for (const p of ['p1', 'p3', 'p6']) act_(s, p, { type: 'vote', target: 'p4' });
    act_(s, 'p4', { type: 'vote', target: 'p1' });
    act_(s, 'p5', { type: 'vote', target: NONE });
    expect(s.phase).toBe('verdict');
    const { send, container } = mount(G.view(s, 'p1'));
    expect(screen.getByRole('heading', { name: 'Dan is banished' })).toBeInTheDocument();
    expect(screen.getByText('🌑 They were a Shade')).toBeInTheDocument();
    const rows = container.querySelectorAll('.nf-tally-row');
    expect([...rows].map((r) => r.querySelector('.nf-tally-name')!.textContent)).toEqual(['Dan', 'Alice', 'Spare']);
    expect(rows[0]).toHaveClass('top');
    expect(screen.getByRole('img', { name: 'Dan, banished · day 1, the Shade' })).toHaveTextContent('⚖️ day 1');
    // One arrow per vote; the spare vote points at the fire.
    expect(container.querySelectorAll('.nf-lines path')).toHaveLength(5);
    expect(sfx.tally).toHaveBeenCalledWith(3, 0.9, 0.3);
    fireEvent.click(screen.getByRole('button', { name: 'Bring on the night' }));
    expect(send).toHaveBeenCalledWith({ type: 'skip' });
    expect(screen.getByRole('region', { name: 'Chronicle' })).toHaveTextContent('Day 1: Dan was banished.');
    delete NAMES.p6;
  });

  it('names the banished villager’s role and marks the token', () => {
    const s = vote({ p1: 'p3', p3: 'p1', p4: 'p3', p5: 'p3' });
    expect(s.phase).toBe('verdict');
    mount(G.view(s, 'p4'), 'p4');
    expect(screen.getByText('🏮 They were the Villager')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Bring on the night' })).toBeNull();
  });

  it.each([
    ['mercy', { p1: NONE, p3: NONE, p4: NONE, p5: 'p1' }, 'The village chose mercy: nobody is banished.'],
    ['all spare', { p1: NONE, p3: NONE, p4: NONE, p5: NONE }, 'The village chose mercy: nobody is banished.'],
    ['tie', { p1: 'p5', p3: 'p5', p4: 'p1', p5: 'p1' }, 'A tie: nobody is banished.'],
  ])('headlines a %s', (_n, votes, headline) => {
    const s = vote(votes);
    expect(s.phase).toBe('verdict');
    mount(G.view(s, 'p1'));
    expect(screen.getByRole('heading', { name: headline })).toBeInTheDocument();
    expect(screen.getByText('Day 1: nobody was banished.')).toBeInTheDocument();
  });

  it('headlines a vote nobody cast', () => {
    const s = vote({});
    G.tick!(s, s.deadline!, rnd);
    expect(s.phase).toBe('verdict');
    s.deadline = Date.now() + 1_000; // the verdict began a while ago: no cutscene
    mount(G.view(s, 'p1'));
    expect(screen.getByRole('heading', { name: 'Nobody voted. Nobody is banished.' })).toBeInTheDocument();
    expect(sfx.tally).not.toHaveBeenCalled();
  });

  it('ends with the village winning: roles show, winners are told, the last verdict stays up', () => {
    const s = vote({ p1: 'p5', p3: 'p5', p4: 'p5', p5: 'p1' });
    expect(s.phase).toBe('over');
    expect(s.winner).toBe('village');
    const { container } = mount(G.view(s, 'p1'));
    expect(screen.getByRole('region', { name: 'Game over: The village prevails' })).toBeInTheDocument();
    expect(screen.getAllByText('The last Shade has been driven out.').length).toBeGreaterThan(0);
    expect(screen.getByText('You’re on the winning side!')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Eve is banished' })).toBeInTheDocument();
    // Everyone's role is out; living winners are tagged as such.
    expect(screen.getByRole('img', { name: 'Alice' })).toHaveTextContent('Villager');
    expect(container.querySelector('.nf-tok.tag-win')).not.toBeNull();
    // The card is face up for good.
    expect(screen.getByRole('button', { name: 'Hide your role' })).toBeInTheDocument();
    expect(screen.queryByText(/You have fallen/)).toBeNull();
  });

  it('ends with the Shades winning, and the losing side is told so', () => {
    const s = night({ p4: 'shade', p5: 'shade' });
    act_(s, 'p4', { type: 'target', target: 'p2' });
    act_(s, 'p5', { type: 'target', target: 'p2' });
    // Two Shades against two villagers: the Shades have the village.
    expect(s.winner).toBe('shades');
    const { container } = mount(G.view(s, 'p1'));
    expect(screen.getByRole('heading', { name: 'Hollowmere falls', level: 3 })).toBeInTheDocument();
    expect(screen.getByText('Better luck next time.')).toBeInTheDocument();
    expect(container.querySelector('.nf-banner.look-blood')).not.toBeNull();
  });

  it('ends with the Trickster banished', () => {
    const s = vote({ p1: 'p3', p3: 'p1', p4: 'p3', p5: 'p3' }, { p3: 'trickster' });
    expect(s.winner).toBe('trickster');
    const { container } = mount(G.view(s, 'p3'), 'p3');
    expect(screen.getByRole('heading', { name: 'The Trickster wins', level: 3 })).toBeInTheDocument();
    expect(screen.getByText('You’re on the winning side!')).toBeInTheDocument();
    expect(container.querySelector('.nf-banner.look-violet')).not.toBeNull();
  });

  it('ends early when players leave, without telling leavers or spectators who won', () => {
    const s = night();
    G.playerLeft!(s, 'p5');
    expect(s.winner).toBe('village');
    const { unmount } = mount(G.view(s, 'p5'), 'p5');
    expect(screen.getByText(/\(after players left\)/)).toBeInTheDocument();
    expect(screen.queryByText('Better luck next time.')).toBeNull();
    expect(screen.getByRole('region', { name: 'Chronicle' })).toHaveTextContent('Eve left the village.');
    expect(screen.getByRole('img', { name: 'Eve, left, the Shade' })).toHaveTextContent('left');
    unmount();
    mount(G.view(s, 'p9'), 'p9');
    expect(screen.queryByText(/winning side|Better luck/)).toBeNull();
  });

  it('falls back to a plain game over when nobody won', () => {
    const s = night();
    const v = G.view(s, 'p1');
    const { container } = mount({ ...v, phase: 'over', deadline: null, winner: null });
    expect(screen.getByRole('heading', { name: 'Game over', level: 3 })).toBeInTheDocument();
    expect(screen.getByText('The game ended early.')).toBeInTheDocument();
    expect(container.querySelector('.nf-banner.look-dusk')).not.toBeNull();
    expect(container.querySelector('.nf-ending.win-none')).not.toBeNull();
  });
});

describe('NightfallGame: banner, sound and cutscenes', () => {
  it('toggles the ambience and remembers it', () => {
    const s = night();
    mount(G.view(s, 'p1'));
    expect(setAmbience).toHaveBeenLastCalledWith('night');
    fireEvent.click(screen.getByRole('button', { name: 'Ambience on' }));
    expect(localStorage.getItem('buddies.nf.ambience')).toBe('0');
    expect(setAmbience).toHaveBeenLastCalledWith(null);
    fireEvent.click(screen.getByRole('button', { name: 'Ambience off' }));
    expect(localStorage.getItem('buddies.nf.ambience')).toBe('1');
  });

  it('starts with ambience off when saved so, and survives storage errors', () => {
    localStorage.setItem('buddies.nf.ambience', '0');
    const { unmount } = mount(G.view(night(), 'p1'));
    expect(screen.getByRole('button', { name: 'Ambience off' })).toBeInTheDocument();
    unmount();
    vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
      throw new Error('private');
    });
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('private');
    });
    mount(G.view(night(), 'p1'));
    fireEvent.click(screen.getByRole('button', { name: 'Ambience on' }));
    expect(screen.getByRole('button', { name: 'Ambience off' })).toBeInTheDocument();
  });

  it.each([
    ['day', 'day'],
    ['vote', 'vote'],
  ] as const)('plays %s ambience', (phase, kind) => {
    const s = night();
    act_(s, 'p5', { type: 'target', target: 'p2' });
    if (phase === 'vote') act_(s, 'p1', { type: 'skip' });
    mount(G.view(s, 'p1'));
    expect(setAmbience).toHaveBeenLastCalledWith(kind);
  });

  it('plays day ambience when the village wins and stops it on unmount', () => {
    const s = night();
    G.playerLeft!(s, 'p5');
    const { unmount } = mount(G.view(s, 'p1'));
    expect(setAmbience).toHaveBeenLastCalledWith('day');
    unmount();
    expect(setAmbience).toHaveBeenLastCalledWith(null);
  });

  it('beats a heart and turns the clock red in the last seconds of the vote', () => {
    const s = night();
    act_(s, 'p5', { type: 'target', target: 'p2' });
    act_(s, 'p1', { type: 'skip' });
    s.deadline = Date.now() + 3_000;
    const { container } = mount(G.view(s, 'p1'));
    const timer = screen.getByRole('timer');
    expect(timer).toHaveTextContent('0:03');
    expect(timer).toHaveClass('urgent');
    expect(container.querySelector('.nf-urgent')).not.toBeNull();
    expect(sfx.heartbeat).toHaveBeenCalled();
  });

  it('shows minutes on long clocks', () => {
    const s = night();
    act_(s, 'p5', { type: 'target', target: 'p2' });
    s.deadline = Date.now() + 90_000;
    mount(G.view(s, 'p1'));
    expect(screen.getByRole('timer', { name: '90 seconds left' })).toHaveTextContent('1:30');
  });

  it('chimes when someone new gets ready', () => {
    const s = newGame();
    const { rerender } = mount(G.view(s, 'p1'));
    expect(sfx.ready).not.toHaveBeenCalled();
    act_(s, 'p2', { type: 'ready' });
    rerender(G.view(s, 'p1'));
    expect(sfx.ready).toHaveBeenCalledTimes(1);
  });

  it('plays the scenes of a phase change in turn, then shows the board', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const s = night();
    act_(s, 'p5', { type: 'target', target: 'p2' });
    act_(s, 'p1', { type: 'skip' });
    const { rerender } = mount(G.view(s, 'p1'));
    expect(screen.getByRole('button', { name: 'Vote to banish Eve' })).toBeInTheDocument();
    for (const p of ['p1', 'p3', 'p4']) act_(s, p, { type: 'vote', target: 'p5' });
    act_(s, 'p5', { type: 'vote', target: 'p1' });
    expect(s.phase).toBe('over');
    rerender(G.view(s, 'p1'));
    expect(screen.getByRole('button', { name: 'Eve is banished. Tap to skip.' })).toBeInTheDocument();
    expect(sfx.scene).toHaveBeenLastCalledWith('banished');
    act(() => vi.advanceTimersByTime(5_100));
    expect(screen.getByRole('button', { name: 'The village prevails. Tap to skip.' })).toBeInTheDocument();
    expect(sfx.scene).toHaveBeenLastCalledWith('village');
    // Keyboard skip.
    fireEvent.keyDown(screen.getByRole('button', { name: 'The village prevails. Tap to skip.' }), { key: 'Enter' });
    expect(screen.queryByRole('button', { name: /Tap to skip/ })).toBeNull();
  });

  it('ignores other keys on a cutscene and re-renders without a phase change play nothing', () => {
    T = Date.now();
    const s = newGame();
    const { rerender } = mount(G.view(s, 'p1'));
    const scene = screen.getByRole('button', { name: 'Welcome to Hollowmere. Tap to skip.' });
    fireEvent.keyDown(scene, { key: 'a' });
    expect(scene).toBeInTheDocument();
    s.ready = ['p3'];
    rerender(G.view(s, 'p1'));
    expect(screen.getByRole('button', { name: 'Welcome to Hollowmere. Tap to skip.' })).toBeInTheDocument();
    fireEvent.keyDown(scene, { key: 'Escape' });
    expect(screen.queryByRole('button', { name: /Tap to skip/ })).toBeNull();
  });
});
