// The call's controls, panel and people, on the real store with a fake server behind it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { notifications } from '@mantine/notifications';

vi.mock('../../net.ts', async () => (await import('../../test/fakeNet.ts')).fakeNetModule);

import { closePanel, leftRoom, openPanel, setJoinMuted, setPtt, startJoining } from '../../call/store.ts';
import { answers, asked, hello, member, requests, resetCall, said, stubPlayback, tell, view } from '../../test/fakeCall.ts';
import { fakeApi } from '../../test/fakeApi.ts';
import { makePlayer, makeRoom, resetFakeNet } from '../../test/fakeNet.ts';
import { FakeAudioContext, domError, media, stubRtc } from '../../test/fakeRtc.ts';
import { renderWithTheme } from '../../test/render.tsx';
import { PlayerAvatar } from '../PlayerAvatar.tsx';
import { CallPanel } from './CallPanel.tsx';
import { CallKeys, CallSlot, PhoneCallBar, PhoneCallButton } from './controls.tsx';
import { AvatarRow, CallGrid, CallRail, CallSection, MuteAll, fitTiles } from './people.tsx';

const MANAGE = { blocked: [], muted: [] } as any;
const room = (n = 3, patch = {}) => makeRoom({ players: Array.from({ length: n }, (_, i) => makePlayer(i + 1)), manage: MANAGE, ...patch });
const PUBLISHED = { ok: true, sdp: 'v=0\r\nm=audio 9 X 111\r\n', mic: 1 };
const listener = (id: string) => member(id, { listening: true, mic: null });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));

/** In the call as Alice, with a microphone or listening. */
async function join(others = [member('p2')], { canTalk = true } = {}) {
  await hello({ canTalk, view: view(others) });
  act(() => startJoining());
  await settle();
  if (canTalk) {
    renderWithTheme(<CallPanel room={room()} />);
    await userEvent.click(button(/^(Join|Start)/));
    await settle();
  }
  await tell('call:state', view([canTalk ? member('p1') : listener('p1'), ...others]));
}

beforeEach(() => {
  resetFakeNet();
  resetCall();
  stubRtc();
  stubPlayback();
  answers['call:publish'] = PUBLISHED;
  answers['call:pull'] = { ok: true, tracks: [], retry: false };
  fakeApi({ 'GET /me': { signup: 'open', user: null } });
});
afterEach(() => {
  act(() => {
    leftRoom();
    setPtt(false);
    setJoinMuted(false);
    notifications.clean();
  });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('getting into the call', () => {
  it('nothing shows without calls on the server', () => {
    const { container } = renderWithTheme(
      <div id="c">
        <CallSlot />
        <PhoneCallButton />
        <CallSection room={room()} inGrid={false} />
      </div>,
    );
    expect(container.querySelector('#c')).toBeEmptyDOMElement();
  });

  it.each([
    ['Start call', true, view(), false],
    ['Join call', true, view([member('p2')]), false],
    ['Listen in', false, view([member('p2')]), false],
    ['No call yet', false, view(), true],
    ['Calls off', true, view([], { on: false }), true],
    ['Sign in to join', false, view([member('p2')], { guests: false }), false],
    ['Reconnecting…', true, view([member('p2')]), true],
    ['Call full', true, view(Array.from({ length: 15 }, (_, i) => member(`p${i + 1}`))), true],
  ])('%s', async (label, canTalk, v, disabled) => {
    await hello({ canTalk, view: v });
    if (label === 'Reconnecting…') await tell('disconnect');
    renderWithTheme(
      <>
        <CallSlot />
        <PhoneCallButton />
      </>,
    );
    const [wide, phone] = screen.getAllByRole('button', { name: new RegExp(`^${label}`) });
    if (disabled) {
      expect(wide).toBeDisabled();
      expect(phone).toBeDisabled();
    } else {
      expect(wide).toBeEnabled();
      expect(phone).toBeEnabled();
    }
  });

  it('guests of a room without guest listening are asked to sign in', async () => {
    await hello({ canTalk: false, view: view([member('p2')], { guests: false }) });
    renderWithTheme(<CallSlot />);
    await userEvent.click(button('Sign in to join'));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getAllByRole('button')[0]);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('on phones too', async () => {
    await hello({ canTalk: false, view: view([member('p2')], { guests: false }) });
    renderWithTheme(<PhoneCallButton />);
    await userEvent.click(button(/^Sign in to join/));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getAllByRole('button')[0]);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('the button opens and closes the panel', async () => {
    await hello();
    renderWithTheme(<CallSlot />);
    await userEvent.click(button('Start call'));
    await waitFor(() => expect(button('Start call')).toHaveAttribute('aria-pressed', 'true'));
    await userEvent.click(button('Start call'));
    expect(button('Start call')).toHaveAttribute('aria-pressed', 'false');
  });
});

describe('the panel', () => {
  it('waits for the browser, then tests and joins', async () => {
    let grant = () => {};
    const open = media.getUserMedia.getMockImplementation()!;
    media.getUserMedia.mockImplementationOnce((c: any) => new Promise((r) => (grant = () => r(open(c)))));
    await hello({ view: view([member('p2'), member('p3')]) });
    renderWithTheme(<CallPanel room={room()} />);
    act(() => void openPanel());
    expect(button('Join 2 people')).toBeDisabled();
    expect(screen.getByRole('combobox')).toHaveTextContent('Waiting for your browser…');
    grant();
    await waitFor(() => expect(button('Join 2 people')).toBeEnabled());
    FakeAudioContext.level = 1;
    await waitFor(() => expect(document.querySelectorAll('.call-level i.on').length).toBe(24));
    await userEvent.selectOptions(screen.getByRole('combobox'), 'usb');
    await userEvent.click(screen.getByRole('switch', { name: 'Join muted' }));
    await waitFor(() => expect(media.getUserMedia).toHaveBeenLastCalledWith({ audio: expect.objectContaining({ deviceId: { exact: 'usb' } }) }));
    await userEvent.click(button('Join 2 people'));
    await waitFor(() => expect(asked('call:join')).toMatchObject({ talk: true, muted: true }));
  });

  it('explains a blocked microphone, and still lets you in', async () => {
    media.getUserMedia.mockRejectedValue(domError('NotAllowedError'));
    await hello();
    await act(() => openPanel());
    renderWithTheme(<CallPanel room={room()} />);
    expect(screen.getByRole('alert')).toHaveTextContent('The microphone is blocked');
    expect(screen.queryByRole('switch', { name: 'Join muted' })).not.toBeInTheDocument();
    await userEvent.click(button('Try again'));
    expect(media.getUserMedia).toHaveBeenCalledTimes(2);
    await userEvent.click(button('Join without a microphone'));
    await waitFor(() => expect(asked('call:join')).toMatchObject({ talk: false }));
  });

  it('there’s nothing to try again on an insecure page', async () => {
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined });
    vi.stubGlobal('isSecureContext', false);
    await hello({ view: view(Array.from({ length: 15 }, (_, i) => member(`p${i + 2}`))) });
    await act(() => openPanel());
    renderWithTheme(<CallPanel room={room()} />);
    expect(screen.getByRole('alert')).toHaveTextContent('HTTPS');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(button('Call is full (15)')).toBeDisabled();
  });

  it('closes with Escape or its button', async () => {
    await hello({ view: view([member('p2')]) });
    await act(() => openPanel());
    renderWithTheme(
      <>
        <CallSlot />
        <CallPanel room={room()} />
      </>,
    );
    expect(button('Join 1 person')).toBeEnabled();
    fireEvent.keyDown(screen.getByRole('complementary'), { key: 'x' });
    expect(button(/^Join call/)).toHaveAttribute('aria-pressed', 'true');
    fireEvent.keyDown(screen.getByRole('complementary'), { key: 'Escape' });
    expect(button(/^Join call/)).toHaveAttribute('aria-pressed', 'false');
  });

  it('is for settings while in the call, and for hosts to mute everyone', async () => {
    await join();
    expect(screen.getByText('Say something to test')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('switch', { name: /^Push to talk/ }));
    expect(screen.getByText('You’re muted')).toBeInTheDocument();
    await userEvent.click(button('Mute everyone'));
    expect(requests.some(([e]) => e === 'call:mute-all')).toBe(true);
    await userEvent.click(button('Done'));
  });
});

describe('the controls in the call', () => {
  it('mute, unmute and leave', async () => {
    let live = (_: unknown) => {};
    answers['call:live'] = () => new Promise((r) => (live = r));
    await join();
    renderWithTheme(<CallSlot />);
    expect(document.querySelector('.call-btn .mantine-Loader-root')).toBeInTheDocument();
    await act(async () => live({ ok: true }));
    await waitFor(() => expect(document.querySelector('.call-btn .mantine-Loader-root')).not.toBeInTheDocument());
    await userEvent.click(button('Mute'));
    expect(button('Unmute')).toHaveTextContent('Unmute');
    await userEvent.click(button('Leave call'));
    expect(said('call:leave')).toHaveLength(1);
    expect(button(/^Join call/)).toBeInTheDocument();
  });

  it('push to talk: hold the button, with a pointer or a key', async () => {
    await join();
    act(() => setPtt(true));
    renderWithTheme(<CallSlot />);
    const b = button('Hold to talk');
    b.setPointerCapture = vi.fn();
    const held = () => b.getAttribute('aria-pressed') === 'true';
    fireEvent.pointerDown(b, { pointerId: 1 });
    expect(held()).toBe(true);
    expect(b).toHaveTextContent('Talking');
    fireEvent.pointerUp(b);
    expect(held()).toBe(false);
    fireEvent.pointerDown(b);
    fireEvent.pointerCancel(b);
    expect(held()).toBe(false);
    fireEvent.keyDown(b, { key: 'a' });
    expect(held()).toBe(false);
    fireEvent.keyDown(b, { key: ' ' });
    expect(held()).toBe(true);
    fireEvent.keyUp(b, { key: ' ' });
    expect(held()).toBe(false);
    fireEvent.keyUp(b, { key: 'a' });
    expect(fireEvent.contextMenu(b)).toBe(false);
  });

  it('your microphone counts as connecting until the server has found that it works', async () => {
    await join();
    const { container } = renderWithTheme(<CallSlot />);
    const waiting = () => container.querySelector('.mantine-Loader-root') !== null;
    await tell('call:state', view([member('p1', { mic: null, muted: true })]));
    expect(waiting()).toBe(true);
    // Muted, there's nothing to wait for.
    fireEvent.click(button('Mute'));
    expect(waiting()).toBe(false);
    fireEvent.click(button('Unmute'));
    expect(waiting()).toBe(true);
    await tell('call:state', view([member('p1')]));
    expect(waiting()).toBe(false);
  });

  it('push to talk ends wherever you let go', async () => {
    await join();
    act(() => setPtt(true));
    const { unmount } = renderWithTheme(
      <>
        <CallSlot />
        <CallKeys />
      </>,
    );
    const b = button('Hold to talk');
    const muted = () => requests.filter(([e]) => e === 'call:mute').at(-1)![1].muted;
    // The focus moves on while Space is held.
    fireEvent.keyDown(b, { key: ' ' });
    fireEvent.keyDown(b, { key: ' ', repeat: true });
    expect(muted()).toBe(false);
    fireEvent.keyUp(document.body, { key: 'Tab' });
    expect(muted()).toBe(false);
    fireEvent.keyUp(document.body, { key: ' ' });
    expect(muted()).toBe(true);
    // The button is out of the way before the pointer comes up.
    fireEvent.pointerDown(b);
    fireEvent.pointerUp(document.body);
    expect(muted()).toBe(true);
    // The window loses focus, or the page is hidden.
    for (const lose of [() => window.dispatchEvent(new Event('blur')), () => document.dispatchEvent(new Event('visibilitychange'))]) {
      fireEvent.keyDown(b, { key: ' ' });
      expect(muted()).toBe(false);
      act(() => void lose());
      expect(muted()).toBe(true);
    }
    // Everything goes away.
    fireEvent.keyDown(b, { key: 'Enter' });
    fireEvent.keyDown(document.body, { key: 't' });
    expect(muted()).toBe(false);
    unmount();
    expect(muted()).toBe(true);
  });

  it('a listener with an account can turn the microphone on', async () => {
    media.getUserMedia.mockRejectedValue(domError('NotFoundError'));
    await hello({ view: view([member('p2')]) });
    await act(() => openPanel());
    const { unmount } = renderWithTheme(<CallPanel room={room()} />);
    await userEvent.click(button('Join without a microphone'));
    await settle();
    unmount();
    renderWithTheme(<PhoneCallBar room={room()} />);
    media.getUserMedia.mockReset().mockResolvedValue({ getAudioTracks: () => [{ id: 'm', enabled: true, stop() {}, addEventListener() {}, getSettings: () => ({}) }] });
    await userEvent.click(button('Turn on your microphone'));
    await waitFor(() => expect(button('Mute')).toBeInTheDocument());
  });

  it('guests see that they’re listening', async () => {
    await join([member('p2')], { canTalk: false });
    renderWithTheme(
      <>
        <CallSlot />
        <PhoneCallButton />
        <PhoneCallBar room={room()} />
      </>,
    );
    expect(screen.getByText('Listening')).toBeInTheDocument();
    expect(button('Call settings, 2 in the call')).toBeDisabled();
    await userEvent.click(button('Sign in to talk'));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getAllByRole('button')[0]);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('phones reach the settings from the top bar', async () => {
    await join();
    renderWithTheme(<PhoneCallButton />);
    const b = button('Call settings, 2 in the call');
    await userEvent.click(b);
    expect(b).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(b);
    expect(b).toHaveAttribute('aria-pressed', 'false');
  });

  it('says so while the call is in trouble', async () => {
    answers['call:publish'] = { ok: false, error: 'Can’t reach Cloudflare.', reason: 'sfu' };
    await join();
    renderWithTheme(
      <>
        <PhoneCallBar room={room()} />
        <CallSection room={room()} inGrid={false} />
      </>,
    );
    expect(screen.getAllByText('Reconnecting…')).toHaveLength(2);
    expect(screen.getAllByText('Reconnecting…')[1]).toHaveAttribute('title', 'Can’t reach Cloudflare. Still trying…');
  });
});

describe('the keys', () => {
  const press = (key: string, target: Element = document.body, init = {}) => {
    fireEvent.keyDown(target, { key, ...init });
    fireEvent.keyUp(target, { key, ...init });
  };
  const muted = () => requests.filter(([e]) => e === 'call:mute').map(([, p]) => p.muted);

  it('M mutes, unless you’re typing, in a menu, or it’s another shortcut', async () => {
    const keys = renderWithTheme(
      <>
        <CallKeys />
        <input aria-label="text" />
      </>,
    );
    press('m');
    await join();
    press('m');
    expect(muted()).toEqual([true]);
    press('M');
    expect(muted()).toEqual([true, false]);
    press('m', screen.getByLabelText('text'));
    press('m', document.body, { ctrlKey: true });
    press('m', document.body, { metaKey: true });
    press('m', document.body, { altKey: true });
    fireEvent.keyDown(document.body, { key: 'm', repeat: true });
    const portal = document.createElement('div');
    portal.dataset.portal = 'true';
    portal.innerHTML = '<div role="menu"></div>';
    document.body.append(portal);
    press('m');
    portal.remove();
    expect(muted()).toHaveLength(2);
    // T does nothing without push-to-talk.
    press('t');
    expect(muted()).toHaveLength(2);
    keys.unmount();
    press('m');
    expect(muted()).toHaveLength(2);
  });

  it('T is held to talk', async () => {
    renderWithTheme(<CallKeys />);
    await join();
    act(() => setPtt(true));
    press('m');
    expect(muted()).toEqual([true]);
    fireEvent.keyDown(document.body, { key: 't' });
    expect(muted()).toEqual([true, false]);
    fireEvent.keyUp(document.body, { key: 't' });
    expect(muted()).toEqual([true, false, true]);
  });
});

describe('who’s in the call', () => {
  const people = [member('p2', { speaking: true }), member('p3', { muted: true }), listener('p4'), member('p9')];

  it('marks on avatars', async () => {
    await hello({ view: view(people) });
    renderWithTheme(
      <>
        {['p2', 'p3', 'p4', 'p5'].map((id) => (
          <PlayerAvatar key={id} name={id} color="#111" voice={id} />
        ))}
      </>,
    );
    expect(document.querySelectorAll('.voice-ring')).toHaveLength(1);
    expect(screen.getByRole('img', { name: 'Muted' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Listening' })).toBeInTheDocument();
  });

  it('a row, where hosts can click people; the rest as a number that lights up', async () => {
    await hello({ view: view([member('p1'), ...people.slice(1, 3), member('p2')]) });
    renderWithTheme(<AvatarRow room={room(4)} max={3} size={28} menu />);
    expect(screen.getByTitle('You, in the call')).toBeInTheDocument();
    expect(button('Options for Cara, muted')).toBeInTheDocument();
    expect(screen.getByText('+2')).toBeInTheDocument();
    expect(document.querySelector('.voice-ring')).not.toBeInTheDocument();
    await tell('call:speaking', { id: 'p2', on: true });
    expect(document.querySelector('.voice-ring')).toBeInTheDocument();
    await userEvent.click(button('Options for Cara, muted'));
    expect(await screen.findByRole('menuitem', { name: 'Remove from call' })).toBeInTheDocument();
    // A host can't unmute anyone.
    expect(screen.getByRole('menuitem', { name: 'Muted' })).toBeDisabled();
  });

  it('the side panel’s part, for hosts', async () => {
    await join();
    renderWithTheme(<CallSection room={room()} inGrid />);
    expect(screen.getByText('Everyone is in the large grid')).toBeInTheDocument();
    expect(screen.getByText('2 of 15')).toBeInTheDocument();
    await userEvent.click(button('Mute all'));
    expect(requests.some(([e]) => e === 'call:mute-all')).toBe(true);
    act(() => closePanel());
    await userEvent.click(button('Call settings'));
    await userEvent.click(button('Call settings'));
  });

  it('and for guests', async () => {
    await hello({ canTalk: false, view: view([member('p2')]) });
    renderWithTheme(<CallSection room={room(3, { manage: undefined })} inGrid={false} />);
    expect(screen.getByText('Guests can listen. Sign in to talk.')).toBeInTheDocument();
    await userEvent.click(button('Sign in to talk'));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getAllByRole('button')[0]);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await tell('call:state', view([member('p2')], { guests: false }));
    expect(screen.getByText('Only people with an account can join.')).toBeInTheDocument();
  });

  it('muting everyone is for those you may act on', async () => {
    await hello({ view: view([member('p1'), member('p2')]) });
    // Alice is a co-host, and Bob the host.
    renderWithTheme(<MuteAll room={room(3, { hostId: 'p2', coHostIds: ['p1'] })} />);
    expect(button('Mute all')).toBeDisabled();
    await tell('call:state', view([member('p1'), member('p2'), member('p3')]));
    expect(button('Mute all')).toBeEnabled();
  });

  it('the rail and the large grid', async () => {
    await hello({ view: view([member('p1'), ...people]) });
    renderWithTheme(
      <>
        <CallRail room={room(4)} />
        <CallGrid room={room(4)} />
      </>,
    );
    expect(within(screen.getByRole('complementary')).getAllByTitle(/./)).toHaveLength(4);
    const tiles = screen.getAllByRole('listitem');
    expect(tiles.map((t) => t.title)).toEqual(['You, in the call', 'Bob, in the call', 'Cara, muted', 'Dan, listening']);
    expect(tiles[1].firstElementChild).toHaveClass('speaking');
    expect(within(tiles[1]).getByRole('button', { name: 'Options for Bob, in the call' })).toBeInTheDocument();
    expect(within(tiles[0]).queryByRole('button')).not.toBeInTheDocument();
  });

  it('tiles fill the space', () => {
    expect(fitTiles(1, 1600, 900)).toEqual({ w: 1600, h: 900 });
    expect(fitTiles(2, 1000, 400)).toEqual({ w: 496, h: 400 });
    expect(fitTiles(15, 358, 640)).toEqual({ w: 114, h: 114 });
    expect(fitTiles(0, 100, 100)).toEqual({ w: 0, h: 0 });
  });
});
