// The call store against a fake server and transport.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const t = vi.hoisted(() => ({ all: [] as any[], videos: [] as any[], toast: vi.fn() }));
vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);
vi.mock('../ui.ts', () => ({ toast: t.toast }));
vi.mock('./transport.ts', () => ({
  SfuTransport: class {
    send = vi.fn();
    receive = vi.fn();
    pause = vi.fn();
    resume = vi.fn();
    close = vi.fn();
    resend = vi.fn();
    replace = vi.fn();
    renew = vi.fn();
    constructor(
      readonly ice: unknown,
      readonly ask: unknown,
      readonly events: any,
    ) {
      t.all.push(this);
    }
  },
}));

vi.mock('./videoTransport.ts', () => ({
  VideoTransport: class {
    send = vi.fn();
    receive = vi.fn();
    save = vi.fn();
    replace = vi.fn();
    pause = vi.fn();
    resume = vi.fn();
    close = vi.fn();
    renew = vi.fn();
    constructor(
      readonly ice: unknown,
      readonly ask: unknown,
      readonly events: any,
    ) {
      t.videos.push(this);
    }
  },
}));

import { JOINED, answers, asked, hello, member, requests, resetCall, said, stubPlayback, tell, view } from '../test/fakeCall.ts';
import { FakeAudioContext, FakeView, domError, media, stubRtc, track, type FakeTrack } from '../test/fakeRtc.ts';

// The store looks for microphones as it loads.
stubRtc();
// Its timers belong to the page, not to a test: run them by hand.
const timers = vi.spyOn(globalThis, 'setInterval').mockImplementation(() => 0 as any);
const store = await import('./store.ts');
const { addTile, coverTiles, usePicture } = await import('./tiles.ts');
const onTick = timers.mock.calls.find(([, ms]) => ms === 1000)![0] as () => void;
timers.mockRestore();
/** Seconds go by with the page awake; or, all at once, with the computer asleep. */
const awake = async (s: number) => {
  for (let i = 0; i < s; i++) {
    await tick(1000);
    act(() => onTick());
  }
};
const asleep = (s: number) => vi.setSystemTime(Date.now() + s * 1000);

const now = () => renderHook(() => store.useCall()).result.current;
const members = () => renderHook(() => store.useMembers()).result.current;
const tick = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const transport = () => t.all.at(-1);
const video = () => t.videos.at(-1);
const sent = (): FakeTrack | null => transport().send.mock.calls.at(-1)?.[0];
const reloaded = (type = 'reload') => vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ type }] as any);
/** What the browser would find in this tab's storage after a reload. */
const mark = (patch = {}) => sessionStorage.setItem('buddies.call', JSON.stringify({ code: 'ABCD', muted: false, talk: true, at: Date.now(), ...patch }));

/** In the call with a microphone, as Alice (p1). */
async function talking(muted = false) {
  await hello();
  act(() => store.startJoining());
  await tick();
  if (now().muted !== muted) act(() => store.setJoinMuted(muted));
  await act(() => store.joinFromPanel(true));
  await tell('call:state', view([member('p1', { muted }), member('p2')]));
  act(() => transport().events.onSending(true));
}

beforeEach(() => {
  vi.useFakeTimers();
  // As if the page had just been opened.
  vi.setSystemTime(Date.now());
  stubRtc();
  stubPlayback();
  localStorage.clear();
  sessionStorage.clear();
  t.all.length = 0;
  t.toast.mockClear();
  resetCall();
  act(() => {
    store.leftRoom();
    store.setPtt(false);
    store.setJoinMuted(false);
  });
});
afterEach(() => {
  act(() => store.leftRoom());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('what you see', () => {
  it('follows the server', async () => {
    expect(now().available).toBe(false);
    await hello({ view: view([member('p2'), member('p3', { listening: true, mic: null }), member('p4', { muted: true })]) });
    expect(now()).toMatchObject({ available: true, canTalk: true, phase: 'out' });
    const voice = (id: string) => renderHook(() => store.useVoice(id)).result.current;
    const speaking = (ids: string[]) => renderHook(() => store.useAnySpeaking(ids)).result.current;
    expect(['p2', 'p3', 'p4', 'p9'].map(voice)).toEqual(['quiet', 'listening', 'muted', null]);
    expect(speaking(['p2', 'p9'])).toBe(false);
    await tell('call:speaking', { id: 'p2', on: true });
    expect(voice('p2')).toBe('speaking');
    expect(speaking(['p2', 'p9'])).toBe(true);
    act(() => store.leftRoom());
    expect(now().available).toBe(false);
    expect(members()).toEqual([]);
  });
});

describe('joining', () => {
  it('guests go straight in, only listening', async () => {
    await hello({ canTalk: false, view: view([member('p2', { mic: 7 }), member('p3', { listening: true, mic: null })]) });
    act(() => store.startJoining());
    expect(now().phase).toBe('joining');
    act(() => store.startJoining());
    await tick();
    expect(asked('call:join')).toMatchObject({ session: expect.stringMatching(/^[0-9a-f]{32}$/), talk: false });
    expect(now()).toMatchObject({ phase: 'in', talks: false });
    expect(transport().receive).toHaveBeenLastCalledWith(new Map([[7, 'p2']]));
    expect(transport().send).not.toHaveBeenCalled();
    expect(media.getUserMedia).not.toHaveBeenCalled();
    // The keys do nothing without a microphone.
    act(() => store.hold(true));
    expect(now().holding).toBe(false);
  });

  it('with an account there’s a panel first, to test the microphone in', async () => {
    await hello();
    act(() => store.startJoining());
    await tick();
    expect(now()).toMatchObject({ panel: true, phase: 'out', micId: 'default', mics: [{ value: 'default' }, { value: 'usb' }] });
    expect(store.micLevel()).toBe(-100);
    act(() => store.setJoinMuted(true));
    expect(localStorage.getItem('buddies.call.muted')).toBe('1');
    await act(() => store.joinFromPanel(true));
    expect(asked('call:join')).toMatchObject({ muted: true, talk: true });
    expect(now()).toMatchObject({ phase: 'in', panel: false, talks: true, muted: true });
    expect(sent()!.enabled).toBe(false);
    await act(() => store.joinFromPanel(true));
    expect(requests.filter(([e]) => e === 'call:join')).toHaveLength(1);
  });

  it('closing the panel lets go of the microphone, even one that comes later', async () => {
    await hello();
    let grant = (_: unknown) => {};
    media.getUserMedia.mockImplementationOnce(() => new Promise((r) => (grant = r)));
    act(() => store.startJoining());
    act(() => store.closePanel());
    act(() => store.closePanel());
    const late = { stop: vi.fn(), addEventListener: vi.fn(), getSettings: () => ({}) };
    grant({ getAudioTracks: () => [late] });
    await tick();
    expect(late.stop).toHaveBeenCalled();
    expect(now().phase).toBe('out');
  });

  it('only the last microphone asked for is kept', async () => {
    await hello();
    const grants: ((r: unknown) => void)[] = [];
    media.getUserMedia.mockImplementation(() => new Promise((r) => grants.push(r)));
    act(() => store.startJoining());
    void store.pickMic('usb');
    const [a, b] = ['a', 'usb'].map((deviceId) => ({ stop: vi.fn(), addEventListener: vi.fn(), getSettings: () => ({ deviceId }) }));
    grants[1]({ getAudioTracks: () => [b] });
    await tick();
    grants[0]({ getAudioTracks: () => [a] });
    await tick();
    expect(a.stop).toHaveBeenCalled();
    expect(b.stop).not.toHaveBeenCalled();
    expect(now().micId).toBe('usb');
  });

  it('a blocked microphone is explained; you can try again, or just listen', async () => {
    media.getUserMedia.mockRejectedValue(domError('NotAllowedError'));
    await hello();
    act(() => store.startJoining());
    await tick();
    expect(now().micTrouble).toBe('blocked');
    await act(async () => void (await store.retryMic()));
    expect(now().micTrouble).toBe('blocked');
    await act(() => store.joinFromPanel(false));
    expect(asked('call:join')).toMatchObject({ talk: false });
    expect(now()).toMatchObject({ phase: 'in', talks: false, micTrouble: null });
  });

  it('refusals are shown', async () => {
    answers['call:join'] = { ok: false, error: 'The call is full', reason: 'full' };
    await hello({ canTalk: false });
    act(() => store.startJoining());
    await tick();
    expect(t.toast).toHaveBeenCalledWith('The call is full');
    expect(now().phase).toBe('out');
  });

  it('leaving while the server is still at it', async () => {
    let reply = (_: unknown) => {};
    answers['call:join'] = () => new Promise((r) => (reply = r));
    await hello({ canTalk: false });
    act(() => store.startJoining());
    act(() => store.leaveCall());
    expect(said('call:leave')).toHaveLength(1);
    reply(JOINED);
    await tick();
    expect(said('call:leave')).toHaveLength(2);
    expect(now().phase).toBe('out');
    act(() => store.leaveCall());
    expect(said('call:leave')).toHaveLength(2);
    // The connection going away ends an attempt too.
    act(() => store.startJoining());
    await tell('disconnect');
    expect(now().phase).toBe('out');
    // … also while the browser is still asking about the microphone.
    mark();
    reloaded();
    media.getUserMedia.mockImplementationOnce(() => new Promise(() => {}));
    await hello();
    expect(now().phase).toBe('joining');
    act(() => store.leaveCall());
    expect(now().phase).toBe('out');
  });
});

describe('muting', () => {
  it('shows at once, and tells the server', async () => {
    await talking();
    expect(sent()!.enabled).toBe(true);
    act(() => store.toggleMute());
    expect(sent()!.enabled).toBe(false);
    expect(asked('call:mute')).toMatchObject({ muted: true });
    expect(members()[0].muted).toBe(true);
    act(() => store.toggleMute());
    expect(sent()!.enabled).toBe(true);
    expect(members()[0].muted).toBe(false);
  });

  it('by a host cuts the microphone off; unmuting publishes it again', async () => {
    await tell('call:muted');
    await talking();
    await tell('call:muted');
    expect(sent()).toBe(null);
    expect(now().muted).toBe(true);
    expect(t.toast).toHaveBeenLastCalledWith('A host muted you. You can unmute yourself.', 'info');
    act(() => store.toggleMute());
    expect(sent()!.enabled).toBe(true);
    expect(asked('call:mute')).toBeUndefined();
  });

  it('push to talk is silent except while holding', async () => {
    await talking();
    act(() => store.setPtt(true));
    expect(localStorage.getItem('buddies.call.ptt')).toBe('1');
    expect(sent()!.enabled).toBe(false);
    act(() => store.hold(true));
    act(() => store.hold(true));
    expect(sent()!.enabled).toBe(true);
    expect(asked('call:mute')).toMatchObject({ muted: false });
    act(() => void window.dispatchEvent(new Event('blur')));
    expect(sent()!.enabled).toBe(false);
  });

  it('speaking is passed on, and not when muted', async () => {
    await talking();
    FakeAudioContext.level = 0.1;
    await tick(300);
    expect(said('call:speaking').at(-1)).toMatchObject({ on: true });
    expect(members()[0].speaking).toBe(true);
    expect(store.micLevel()).toBeCloseTo(-20);
    act(() => store.toggleMute());
    expect(said('call:speaking').at(-1)).toMatchObject({ on: false });
    act(() => store.toggleMute());
    await tick(300);
    act(() => store.leaveCall());
    expect(now().phase).toBe('out');
  });
});

describe('the microphone in the call', () => {
  it('can be turned on later', async () => {
    await hello({ canTalk: false, view: view([member('p1', { listening: true, mic: null })]) });
    await act(() => store.startTalking());
    act(() => store.startJoining());
    await tick();
    await tell('call:can-talk', true);
    await act(() => store.startTalking());
    expect(sent()!.enabled).toBe(true);
    expect(now()).toMatchObject({ talks: true, muted: false });
    await act(() => store.startTalking());
    expect(transport().send).toHaveBeenCalledTimes(1);
  });

  it('or not, with the reason', async () => {
    await hello({ canTalk: false });
    act(() => store.startJoining());
    await tick();
    media.getUserMedia.mockRejectedValue(domError('NotFoundError'));
    await act(() => store.startTalking());
    expect(t.toast).toHaveBeenLastCalledWith('No microphone found. Plug one in, then try again.');
    expect(now().talks).toBe(false);
    // Left while the browser was asking.
    let grant = (_: unknown) => {};
    media.getUserMedia.mockImplementationOnce(() => new Promise((r) => (grant = r)));
    const p = store.startTalking();
    act(() => store.leaveCall());
    grant({ getAudioTracks: () => [{ stop: vi.fn() }] });
    await act(() => p);
    expect(t.toast).toHaveBeenCalledTimes(1);
  });

  it('a double click asks for it once', async () => {
    await hello({ canTalk: false });
    act(() => store.startJoining());
    await tick();
    await tell('call:can-talk', true);
    media.getUserMedia.mockClear();
    await act(() => Promise.all([store.startTalking(), store.startTalking()]));
    expect(media.getUserMedia).toHaveBeenCalledTimes(1);
    expect(t.toast).not.toHaveBeenCalled();
    expect(now().talks).toBe(true);
  });

  it('picking another one while it’s being opened is no error either', async () => {
    await hello({ canTalk: false });
    act(() => store.startJoining());
    await tick();
    let grant = (_: unknown) => {};
    media.getUserMedia.mockImplementationOnce(() => new Promise((r) => (grant = r)));
    const p = store.startTalking();
    void store.pickMic('usb');
    grant({ getAudioTracks: () => [{ stop: vi.fn() }] });
    await act(() => p);
    expect(t.toast).not.toHaveBeenCalled();
  });

  it('can be swapped for another', async () => {
    await talking();
    await act(() => store.pickMic('usb'));
    expect(sent()!.id).toBe('usb');
    expect(localStorage.getItem('buddies.call.mic')).toBe('usb');
    await act(() => store.openPanel());
    expect(now().panel).toBe(true);
    media.enumerateDevices.mockResolvedValue([{ kind: 'audioinput', deviceId: 'new', label: 'New' }]);
    media.devicechange();
    await tick();
    expect(now().mics).toEqual([{ value: 'new', label: 'New' }]);
    act(() => store.closePanel());
    expect(sent()!.stopped).toBe(false);
  });

  it('unplugged: another takes over, or you go on listening', async () => {
    await talking();
    const first = sent()!;
    first.dispatchEvent(new Event('ended'));
    await tick();
    expect(sent()).not.toBe(first);
    expect(t.toast).toHaveBeenLastCalledWith(expect.stringContaining('another one is used'), 'info');
    // An old one ending means nothing.
    first.dispatchEvent(new Event('ended'));
    media.getUserMedia.mockRejectedValue(domError('NotFoundError'));
    sent()!.dispatchEvent(new Event('ended'));
    await tick();
    expect(sent()).toBe(null);
    expect(said('call:unpublish')).toHaveLength(1);
    expect(now()).toMatchObject({ phase: 'in', talks: false });
  });

  it('unplugged while cut off, or in the panel', async () => {
    await talking();
    const track = sent()!;
    await tell('call:muted');
    track.dispatchEvent(new Event('ended'));
    await tick();
    expect(sent()).toBe(null);
    act(() => store.leaveCall());
    await act(() => store.openPanel());
    media.getUserMedia.mockRejectedValue(domError('NotFoundError'));
    const opened = await media.getUserMedia.mock.results.at(-1)!.value;
    opened.getAudioTracks()[0].dispatchEvent(new Event('ended'));
    await tick();
    expect(said('call:unpublish')).toHaveLength(0);
    expect(now().micTrouble).toBe('missing');
  });

  it('is gone with the account', async () => {
    await talking();
    await act(() => store.openPanel());
    const track = sent()!;
    await tell('call:can-talk', false);
    expect(track.stopped).toBe(true);
    expect(sent()).toBe(null);
    expect(now()).toMatchObject({ phase: 'in', talks: false, canTalk: false, panel: false });
    expect(t.toast).toHaveBeenLastCalledWith(expect.stringContaining('signed out'), 'info');
  });
});

describe('the end', () => {
  it.each([
    ['removed', 'A host removed you from the call'],
    ['admin', 'An admin ended the call'],
    ['elsewhere', 'You’re in the call in another tab or on another device now'],
    ['left', null],
  ])('%s', async (reason, text) => {
    await tell('call:ended', { reason });
    await talking();
    const track = sent()!;
    await tell('call:ended', { reason });
    expect(now().phase).toBe('out');
    expect(track.stopped).toBe(true);
    expect(transport().close).toHaveBeenCalled();
    if (text) expect(t.toast).toHaveBeenLastCalledWith(text, 'info');
    else expect(t.toast).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('buddies.call')).toBe(null);
  });
});

describe('interruptions', () => {
  it('a short drop goes on where it was', async () => {
    await talking();
    await tell('disconnect');
    expect(transport().pause).toHaveBeenCalled();
    answers['call:join'] = { ...JOINED, resumed: true, publishing: true };
    await hello();
    expect(transport().resume).toHaveBeenCalledWith({ publishing: true, fresh: false });
    expect(t.all).toHaveLength(1);
  });

  it('muted by a host meanwhile', async () => {
    await talking();
    answers['call:join'] = { ...JOINED, resumed: true, muted: true };
    await hello();
    expect(now().muted).toBe(true);
    expect(sent()).toBe(null);
    // And still cut off after the next drop.
    await hello();
    expect(sent()).toBe(null);
  });

  it('no reply waits for the next hello; a refusal ends the call', async () => {
    await talking();
    answers['call:join'] = 'never';
    await hello();
    expect(now().phase).toBe('in');
    answers['call:join'] = { ok: false, error: 'Calls are off', reason: 'off' };
    act(() => transport().events.onRefused('account'));
    await tick();
    expect(now().phase).toBe('in');
    act(() => transport().events.onRefused('gone'));
    await tick();
    expect(now().phase).toBe('out');
    expect(t.toast).toHaveBeenLastCalledWith('Calls are off');
  });

  it('left while coming back', async () => {
    await talking();
    let reply = (_: unknown) => {};
    answers['call:join'] = () => new Promise((r) => (reply = r));
    await hello();
    act(() => store.leaveCall());
    reply(JOINED);
    await tick();
    expect(transport().resume).not.toHaveBeenCalled();
  });

  it('trouble is said once, and shown until it’s over', async () => {
    await talking();
    act(() => transport().events.onTrouble('Can’t reach Cloudflare'));
    act(() => transport().events.onTrouble('Still can’t'));
    expect(t.toast).toHaveBeenCalledTimes(1);
    expect(now().trouble).toBe('Still can’t');
    act(() => transport().events.onTrouble(null));
    expect(now().trouble).toBe(null);
  });

  it('others are heard unless muted, once the browser lets us', async () => {
    const play = vi.mocked(HTMLMediaElement.prototype.play).mockRejectedValue(domError('NotAllowedError'));
    await talking();
    act(() => transport().events.onTrack('p2', { id: 'x' }));
    await tick();
    expect(t.toast).toHaveBeenLastCalledWith(expect.stringContaining('Click anywhere'), 'info');
    const el = play.mock.contexts.at(-1) as HTMLAudioElement;
    expect(el.muted).toBe(false);
    await tell('call:state', view([member('p1'), member('p2', { muted: true })]));
    expect(el.muted).toBe(true);
    // Back from the background.
    const n = play.mock.calls.length;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(play.mock.calls.length).toBeGreaterThan(n);
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(play.mock.calls.length).toBe(n + 1);
  });
});

const LOST = 'You lost the connection for too long, so you’re out of the call. Join again when you’re ready.';

describe('losing the server for too long', () => {
  const isOut = (track: FakeTrack) => {
    expect(now().phase).toBe('out');
    expect(track.stopped).toBe(true);
    expect(transport().close).toHaveBeenCalled();
    expect(t.toast).toHaveBeenLastCalledWith(LOST);
  };

  it('ends the call here too, though nobody tells us', async () => {
    await talking();
    const track = sent()!;
    await awake(1);
    await tell('disconnect');
    await tell('disconnect');
    await awake(19);
    expect(now().phase).toBe('in');
    expect(track.stopped).toBe(false);
    await awake(3);
    isOut(track);
    // Joining has to wait for the server.
    expect(now().online).toBe(false);
    act(() => store.startJoining());
    expect(now().phase).toBe('out');
    expect(now().panel).toBe(false);
    // Back: not in the call by ourselves, and the server knows.
    requests.length = 0;
    await hello({ view: view([member('p1'), member('p2')]) });
    expect(said('call:leave')).toHaveLength(1);
    expect(asked('call:join')).toBeUndefined();
    expect(now()).toMatchObject({ phase: 'out', online: true });
    act(() => store.startJoining());
    await tick();
    await act(() => store.joinFromPanel(true));
    expect(now().phase).toBe('in');
    await tell('disconnect');
    await hello();
    expect(said('call:leave')).toHaveLength(1);
    expect(now().phase).toBe('in');
  });

  it('asleep after the connection was lost: no waking up on the air', async () => {
    await talking();
    const track = sent()!;
    await awake(1);
    await tell('disconnect');
    asleep(3600);
    // The connection may be back before any timer has run.
    requests.length = 0;
    await hello();
    isOut(track);
    expect(asked('call:join')).toBeUndefined();
  });

  it('a hidden page, whose timers hardly run, isn’t asleep', async () => {
    await talking();
    for (let i = 0; i < 6; i++) {
      asleep(20);
      await tell('io:ping');
    }
    act(() => onTick());
    expect(now().phase).toBe('in');
    asleep(100);
    await tell('io:ping');
    expect(now().phase).toBe('out');
  });

  it('or by reloading only much later', async () => {
    reloaded();
    mark({ at: Date.now() - 31_000 });
    await hello();
    expect(now().phase).toBe('out');
    expect(asked('call:join')).toBeUndefined();
    expect(t.toast).toHaveBeenLastCalledWith(LOST);
  });

  it('asleep before it was noticed', async () => {
    await talking();
    let track = sent()!;
    await awake(1);
    asleep(3600);
    act(() => onTick());
    isOut(track);
    expect(said('call:leave')).toHaveLength(1);

    // A shorter sleep: the server may still have us, until the connection turns out to be dead.
    await hello();
    await talking();
    track = sent()!;
    await awake(1);
    asleep(30);
    act(() => onTick());
    expect(now().phase).toBe('in');
    await tell('disconnect');
    await hello();
    isOut(track);

    // One that was long ago has nothing to do with a drop now.
    await hello();
    await talking();
    await awake(1);
    asleep(30);
    await awake(60);
    await tell('disconnect');
    await hello();
    expect(now().phase).toBe('in');
  });
});

describe('renewing the way through', () => {
  it('in time, and again if it didn’t work', async () => {
    answers['call:join'] = { ...JOINED, renewMs: 60_000 };
    answers['call:ice'] = 'never';
    await talking();
    await awake(50);
    expect(asked('call:ice')).toBeUndefined();
    await awake(15);
    expect(asked('call:ice')).toMatchObject({ session: expect.any(String) });
    expect(transport().renew).not.toHaveBeenCalled();
    const fresh = [{ urls: 'turn:x' }];
    answers['call:ice'] = { ok: true, iceServers: fresh, renewMs: 60_000 };
    await awake(65);
    expect(transport().renew).toHaveBeenCalledExactlyOnceWith(fresh);
    answers['call:ice'] = { ok: true, iceServers: fresh, renewMs: null };
    await awake(200);
    expect(transport().renew).toHaveBeenCalledTimes(2);
  });
});

it('sends the microphone again when it doesn’t arrive, unless it isn’t meant to', async () => {
  await tell('call:lost');
  await talking();
  await tell('call:lost');
  expect(transport().resend).toHaveBeenCalledTimes(1);
  await tell('call:muted');
  await tell('call:lost');
  expect(transport().resend).toHaveBeenCalledTimes(1);
});

describe('after a reload', () => {
  it('goes back in, as muted as before', async () => {
    reloaded();
    mark({ muted: true });
    await hello();
    await tick();
    expect(asked('call:join')).toMatchObject({ talk: true, muted: true });
    expect(now()).toMatchObject({ phase: 'in', talks: true, muted: true });
    expect(JSON.parse(sessionStorage.getItem('buddies.call')!)).toMatchObject({ code: 'ABCD', muted: true, talk: true });
  });

  it('stays muted if a host did that meanwhile', async () => {
    reloaded();
    mark();
    answers['call:join'] = { ...JOINED, muted: true };
    await hello();
    await tick();
    expect(now()).toMatchObject({ phase: 'in', muted: true, talks: true });
    expect(sent()!.enabled).toBe(false);
    expect(t.toast).toHaveBeenCalledWith('A host muted you. You can unmute yourself.', 'info');
  });

  it('as a listener when signed out meanwhile, or when the microphone is gone', async () => {
    reloaded();
    mark();
    await hello({ canTalk: false });
    await tick();
    expect(asked('call:join')).toMatchObject({ talk: false });
    act(() => store.leftRoom());
    media.getUserMedia.mockRejectedValue(domError('NotFoundError'));
    mark();
    await hello();
    await tick();
    expect(asked('call:join')).toMatchObject({ talk: false });
    expect(now()).toMatchObject({ phase: 'in', talks: false });
  });

  it.each([
    ['another room', 'reload', { code: 'WXYZ' }],
    ['long ago', 'reload', { at: 0 }],
    ['a duplicated tab', 'navigate', {}],
  ])('but not for %s', async (_, type, patch) => {
    reloaded(type);
    mark(patch);
    await hello();
    await tick();
    expect(requests).toEqual([]);
  });

  it('nor with a broken mark, or without storage', async () => {
    reloaded();
    sessionStorage.setItem('buddies.call', '{');
    await hello();
    act(() => store.leftRoom());
    for (const f of ['getItem', 'setItem'] as const) vi.spyOn(Storage.prototype, f).mockImplementation(() => { throw new Error('denied'); });
    await hello();
    act(() => store.setJoinMuted(true));
    expect(now().muted).toBe(true);
    expect(requests).toEqual([]);
  });
});

describe('hosts', () => {
  it('mute, remove and mute everyone', async () => {
    await store.muteMember('p2');
    expect(asked('call:moderate')).toEqual({ session: expect.any(String), playerId: 'p2', action: 'mute' });
    await store.removeFromCall('p2');
    expect(asked('call:moderate')).toMatchObject({ action: 'remove' });
    await store.muteAll();
    expect(requests.at(-1)![0]).toBe('call:mute-all');
    expect(t.toast).not.toHaveBeenCalled();
    answers['call:mute-all'] = 'never';
    await store.muteAll();
    expect(t.toast).toHaveBeenCalledWith('Server did not respond');
  });
});

describe('your camera', () => {
  const picture = (id: string) => renderHook(() => usePicture(id)).result.current;
  const cameras = () => [...renderHook(() => store.useCameras()).result.current];
  const filmed = (): [FakeTrack | null, number] => video().send.mock.calls.at(-1);
  const toggle = async () => {
    act(() => store.toggleCamera());
    await tick();
  };
  const onAir = (cam = 5) => view([member('p1', { cam }), member('p2')]);

  it('is off until you turn it on, and off means off', async () => {
    await talking();
    expect(media.getUserMedia).toHaveBeenCalledTimes(1);
    expect(video().send).not.toHaveBeenCalled();
    act(() => store.toggleCamera());
    expect(now().camera).toBe('opening');
    await tick();
    expect(media.getUserMedia).toHaveBeenLastCalledWith({ video: expect.objectContaining({ facingMode: 'user' }) });
    const [cam] = filmed();
    expect(now()).toMatchObject({ camera: 'on', camId: 'cam', camAway: false, cams: [{ label: 'Front camera' }, { label: 'Camera 2' }] });
    expect(cameras()).toEqual(['p1']);
    expect(picture('p1')).toBe(cam);
    expect(store.isOnAir(now())).toBe(false);
    act(() => video().events.onSending(true));
    await tell('call:state', onAir());
    expect(store.isOnAir(now())).toBe(true);

    await toggle();
    expect(cam!.stopped).toBe(true);
    expect(filmed()[0]).toBeNull();
    expect(said('call:cam-unpublish')).toHaveLength(1);
    expect(now()).toMatchObject({ camera: 'off', filming: false });
    expect(picture('p1')).toBeNull();
    // The microphone has nothing to do with it.
    expect(sent()!.stopped).toBe(false);
  });

  it('can be turned off while it’s still starting', async () => {
    await talking();
    let grant = () => {};
    const late = track('cam');
    media.getUserMedia.mockImplementationOnce(() => new Promise((r) => (grant = () => r({ getVideoTracks: () => [late] }))));
    act(() => store.toggleCamera());
    await toggle();
    grant();
    await tick();
    expect(late.stopped).toBe(true);
    expect(now().camera).toBe('off');
    media.getUserMedia.mockImplementationOnce(() => new Promise((_, no) => (grant = () => no(domError('NotAllowedError')))));
    act(() => store.toggleCamera());
    await toggle();
    grant();
    await tick();
    expect(now().camTrouble).toBeNull();
  });

  it('previewed in the panel, it comes along; closing the panel turns it off', async () => {
    await hello({ view: view([member('p2')]) });
    act(() => store.toggleCamera());
    expect(now().camera).toBe('off');
    act(() => store.startJoining());
    await tick();
    expect(now().camera).toBe('off');
    await toggle();
    const first = picture('p1') as unknown as FakeTrack;
    act(() => store.closePanel());
    expect(first.stopped).toBe(true);
    act(() => store.startJoining());
    await tick();
    expect(now().camera).toBe('off');
    await toggle();
    expect(cameras()).toEqual([]);
    answers['call:join'] = { ...JOINED, offs: 3 };
    await act(() => store.joinFromPanel(true));
    expect(filmed()).toEqual([picture('p1'), 3]);
    act(() => store.leaveCall());
    expect(now().camera).toBe('off');
    expect(video().close).toHaveBeenCalled();
    expect(said('call:cam-unpublish')).toHaveLength(0);
  });

  it('isn’t remembered as on; which one is', async () => {
    await talking();
    await toggle();
    act(() => store.pickCamera('back'));
    // The old one stays in sight meanwhile, and only one is open at a time.
    expect(filmed()[0]!.stopped).toBe(true);
    await tick();
    expect(media.getUserMedia).toHaveBeenLastCalledWith({ video: expect.objectContaining({ deviceId: { exact: 'back' } }) });
    expect(filmed()[0]!.id).toBe('back');
    expect(localStorage.getItem('buddies.call.cam')).toBe('back');
    expect(JSON.stringify([...Object.values({ ...sessionStorage }), ...Object.values({ ...localStorage })])).not.toMatch(/camera|filming/);
    await toggle();
    act(() => store.pickCamera('cam'));
    await tick();
    expect(now()).toMatchObject({ camera: 'off', camId: 'cam' });
    act(() => store.leftRoom());
    reloaded();
    mark();
    await hello();
    await tick();
    expect(now()).toMatchObject({ phase: 'in', camera: 'off' });
    expect(video().send).not.toHaveBeenCalled();
  });

  it('there’s a word about trouble, and the call goes on', async () => {
    await talking();
    media.getUserMedia.mockRejectedValueOnce(domError('NotReadableError'));
    await toggle();
    expect(t.toast).toHaveBeenLastCalledWith(expect.stringMatching(/^The camera is busy/));
    expect(now()).toMatchObject({ camera: 'off', camTrouble: 'busy', phase: 'in', talks: true });
    // The panel shows it itself.
    t.toast.mockClear();
    await act(() => store.openPanel());
    expect(now().camTrouble).toBeNull();
    media.getUserMedia.mockRejectedValueOnce(domError('NotAllowedError'));
    await toggle();
    expect(now().camTrouble).toBe('blocked');
    expect(t.toast).not.toHaveBeenCalled();
    // Unplugged.
    await toggle();
    act(() => void filmed()[0]!.dispatchEvent(new Event('ended')));
    expect(now().camera).toBe('off');
    expect(t.toast).toHaveBeenLastCalledWith(expect.stringMatching(/disconnected/), 'info');
    expect(sent()!.stopped).toBe(false);
  });

  it('waits for a place', async () => {
    await talking();
    await tell('call:state', view([member('p1'), member('p2')], { cameras: 6 }));
    expect(store.camerasFull(now())).toBe(true);
    await toggle();
    expect(now().camera).toBe('off');
    await tell('call:state', view([member('p1'), member('p2')], { cameras: 5 }));
    await toggle();
    // Someone else was quicker.
    act(() => video().events.onRefused('cameras'));
    expect(now().camera).toBe('off');
    expect(t.toast).toHaveBeenLastCalledWith('6 cameras are already on, so yours is off', 'info');
    act(() => video().events.onRefused('account'));
  });

  it('a host turns it off, and later attempts say that we know', async () => {
    await talking();
    await toggle();
    await tell('call:cam-off', { by: 'host', offs: 1 });
    expect(now().camera).toBe('off');
    expect(t.toast).toHaveBeenLastCalledWith('A host turned your camera off. You can turn it on again.', 'info');
    await toggle();
    expect(filmed()[1]).toBe(1);
    await tell('call:cam-off', { by: 'trouble', offs: 2 });
    expect(t.toast).toHaveBeenLastCalledWith(expect.stringMatching(/didn’t get through/), 'info');
    act(() => store.leaveCall());
    t.toast.mockClear();
    await tell('call:cam-off', { by: 'host', offs: 3 });
    expect(t.toast).not.toHaveBeenCalled();
  });

  it('is given up when it can’t connect or stands still', async () => {
    await talking();
    for (const [why, text] of [['lost', /couldn’t connect/], ['still', /stood still/]] as const) {
      await toggle();
      act(() => video().events.onGaveUp(why));
      expect(now().camera).toBe('off');
      expect(t.toast).toHaveBeenLastCalledWith(expect.stringMatching(text), 'info');
    }
  });

  it('survives a short drop only if the server kept it', async () => {
    await talking();
    await toggle();
    const drop = () => tell('disconnect');
    await drop();
    expect(video().pause).toHaveBeenCalled();
    answers['call:join'] = { ...JOINED, resumed: true, publishing: true, camera: true, filming: true };
    await hello({ view: onAir() });
    expect(now().camera).toBe('on');
    expect(video().resume).toHaveBeenLastCalledWith({ publishing: true, fresh: false });

    await drop();
    answers['call:join'] = { ...JOINED, resumed: true, publishing: true, offs: 1 };
    await hello({ view: onAir() });
    expect(now().camera).toBe('off');
    expect(t.toast).toHaveBeenLastCalledWith(expect.stringMatching(/^A host turned/), 'info');

    await toggle();
    await drop();
    answers['call:join'] = { ...JOINED, offs: 1 };
    await hello({ view: onAir() });
    expect(now().camera).toBe('off');
    expect(t.toast).toHaveBeenLastCalledWith(expect.stringMatching(/^The connection was lost/), 'info');

    // Turned off without a connection: the server hears of it later.
    const before = said('call:cam-unpublish').length;
    await drop();
    answers['call:join'] = { ...JOINED, resumed: true, camera: true, filming: true, offs: 1 };
    await hello({ view: onAir() });
    expect(said('call:cam-unpublish')).toHaveLength(before + 1);
    // An answer from Cloudflare's side that we're not in the call any more.
    requests.length = 0;
    act(() => video().events.onRefused('gone'));
    await tick();
    expect(asked('call:join')).toBeDefined();
  });

  it('goes with the account', async () => {
    await talking();
    await toggle();
    const [cam] = filmed();
    await tell('call:can-talk', false);
    expect(cam!.stopped).toBe(true);
    expect(cameras()).toEqual([]);
    await toggle();
    expect(now().camera).toBe('off');
  });

  it('makes room for the voices, and says when video has trouble, once', async () => {
    await talking();
    act(() => transport().events.onStrain(true));
    expect(video().save).toHaveBeenLastCalledWith(true);
    for (const text of ['x', 'y', null, 'z']) act(() => video().events.onTrouble(text));
    expect(t.toast.mock.calls.filter(([m]) => /^Video has trouble/.test(m))).toHaveLength(2);
    expect(now().trouble).toBeNull();
    act(() => transport().events.onTrouble('No network'));
    t.toast.mockClear();
    for (const text of [null, 'x']) act(() => video().events.onTrouble(text));
    expect(t.toast).not.toHaveBeenCalled();
  });

  it('a host turns off someone else’s', async () => {
    await talking();
    answers['call:moderate'] = { ok: false, error: 'Their camera is off already' };
    await act(() => store.turnCameraOff('p2'));
    expect(asked('call:moderate')).toMatchObject({ playerId: 'p2', action: 'camera' });
    expect(t.toast).toHaveBeenLastCalledWith('Their camera is off already');
  });
});

describe('the others’ cameras', () => {
  const wanted = () => Object.fromEntries(video().receive.mock.calls.at(-1)[0]);
  const tile = (id: string) => {
    const el = document.createElement('div');
    let gone!: () => void;
    act(() => void (gone = addTile(el, id)));
    return { el, gone: () => act(gone) };
  };
  const two = () => view([member('p1'), member('p2', { cam: 7 }), member('p3', { cam: 8 }), member('p4')]);

  it('are received while a tile shows them', async () => {
    await talking();
    await tell('call:state', two());
    expect(wanted()).toEqual({});
    const [a, b, me] = [tile('p2'), tile('p3'), tile('p1')];
    tile('p4').gone();
    expect(wanted()).toEqual({ 7: { id: 'p2', high: false }, 8: { id: 'p3', high: false } });
    // Scrolled out of view, after a moment.
    act(() => FakeView.scroll(b.el, false));
    expect(wanted()).toHaveProperty('8');
    await tick(1500);
    expect(wanted()).toEqual({ 7: { id: 'p2', high: false } });
    act(() => FakeView.scroll(b.el, true));
    expect(wanted()).toHaveProperty('8');
    // The layout changes: one tile goes and another comes, and nothing is asked anew.
    b.gone();
    const b2 = tile('p3');
    await tick(1500);
    expect(wanted()).toHaveProperty('8');
    // Someone turned theirs off.
    await tell('call:state', view([member('p1'), member('p2', { cam: 7 }), member('p3')]));
    expect(wanted()).toEqual({ 7: { id: 'p2', high: false } });
    await tell('call:state', two());
    act(() => coverTiles(true));
    await tick(1500);
    expect(wanted()).toEqual({});
    act(() => coverTiles(false));
    expect(Object.keys(wanted())).toHaveLength(2);
    await tell('call:can-talk', false);
    expect(wanted()).toEqual({});
    await tell('call:can-talk', true);
    expect(Object.keys(wanted())).toHaveLength(2);
    act(() => store.leaveCall());
    for (const x of [a, b2, me]) x.gone();
    expect(FakeView.all.size).toBe(0);
  });

  it('not in the background', async () => {
    await talking();
    await tell('call:state', two());
    const a = tile('p2');
    const hide = (hidden: boolean) => {
      vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden);
      act(() => void document.dispatchEvent(new Event('visibilitychange')));
    };
    hide(true);
    // Back within a moment: nothing happened.
    await tick(1000);
    expect(wanted()).toHaveProperty('7');
    await tick(500);
    expect(wanted()).toEqual({});
    hide(false);
    expect(wanted()).toHaveProperty('7');
    a.gone();
  });
});

describe('microphone and camera are never left open', () => {
  const opened: FakeTrack[] = [];
  const live = () => opened.filter((t) => !t.stopped).map((t) => t.id);
  beforeEach(() => {
    opened.length = 0;
    media.getUserMedia.mockImplementation(async (c: any) => {
      const t = track(c.video ? 'cam' : 'mic');
      opened.push(t);
      return { getAudioTracks: () => [t], getVideoTracks: () => [t] };
    });
  });
  /** In the panel with both on, and "Join" pressed. */
  const joining = async () => {
    let reply = (_: unknown) => {};
    await hello();
    act(() => store.startJoining());
    await tick();
    act(() => store.toggleCamera());
    await tick();
    expect(live()).toEqual(['mic', 'cam']);
    answers['call:join'] = () => new Promise((r) => (reply = r));
    act(() => void store.joinFromPanel(true));
    await tick();
    expect(now().phase).toBe('joining');
    return (r: unknown) => act(async () => (reply(r), await vi.advanceTimersByTimeAsync(0)));
  };
  const FULL = { ok: false, error: 'The call is full', reason: 'full' };

  it('when the panel was closed while joining, and that failed', async () => {
    const reply = await joining();
    act(() => store.closePanel());
    // It may well work out, and then they're needed.
    expect(live()).toEqual(['mic', 'cam']);
    await reply(FULL);
    expect(now()).toMatchObject({ phase: 'out', camera: 'off', panel: false });
    expect(live()).toEqual([]);
  });

  it('when the server never answers, which also hears that we’re not coming', async () => {
    const reply = await joining();
    act(() => store.closePanel());
    await reply('never');
    expect(live()).toEqual([]);
    expect(said('call:leave')).toHaveLength(1);
  });

  it('with the panel still there, they stay for another try', async () => {
    const reply = await joining();
    await reply(FULL);
    expect(live()).toEqual(['mic', 'cam']);
    act(() => store.closePanel());
    expect(live()).toEqual([]);
  });

  it('closed while joining, and it works', async () => {
    const reply = await joining();
    act(() => store.closePanel());
    await reply(JOINED);
    expect(now()).toMatchObject({ phase: 'in', talks: true, camera: 'on' });
    expect(live()).toEqual(['mic', 'cam']);
  });

  it.each([
    ['the account goes', () => tell('call:can-talk', false)],
    ['the server goes', () => tell('disconnect')],
    ['they leave the room', async () => act(() => store.leftRoom())],
    ['a host turns calls off', () => tell('call:ended', { reason: 'off' })],
  ])('when %s while joining', async (_, happens) => {
    const reply = await joining();
    await happens();
    expect(live()).toEqual([]);
    await reply(JOINED);
    expect(live()).toEqual([]);
    expect(now().talks).toBe(false);
  });

  it.each([
    ['another try', () => void store.retryMic()],
    ['another one', () => void store.pickMic('usb')],
  ])('when the panel closes before the browser has opened %s', async (_, ask) => {
    await hello();
    act(() => store.startJoining());
    await tick();
    let grant = () => {};
    const late = track('late');
    media.getUserMedia.mockImplementationOnce(() => new Promise((r) => (grant = () => r({ getAudioTracks: () => [late] }))));
    act(ask);
    act(() => store.closePanel());
    grant();
    await tick();
    expect(late.stopped).toBe(true);
    expect(live()).toEqual([]);
  });

  it('when it’s unplugged as the panel closes', async () => {
    await hello();
    act(() => store.startJoining());
    await tick();
    act(() => void opened[0].dispatchEvent(new Event('ended')));
    act(() => store.closePanel());
    await tick();
    expect(live()).toEqual([]);
    expect(t.toast).not.toHaveBeenCalled();
  });
});

describe('the chosen camera', () => {
  const gone = (name: string) => {
    const other = track('other');
    other.label = name;
    media.getUserMedia.mockRejectedValueOnce(domError('OverconstrainedError')).mockResolvedValueOnce({ getVideoTracks: () => [other] } as any);
    return other;
  };
  const toggle = async () => {
    act(() => store.toggleCamera());
    await tick();
  };
  beforeEach(async () => {
    localStorage.setItem('buddies.call.cam', 'desk');
    localStorage.setItem('buddies.call.cam-name', 'Desk camera');
    // Read as the page loads.
    act(() => store.pickCamera('desk'));
    localStorage.setItem('buddies.call.cam-name', 'Desk camera');
  });

  it('isn’t replaced by another one in the call unless they turn it on again', async () => {
    await talking();
    const other = gone('Bedroom camera');
    await toggle();
    expect(other.stopped).toBe(true);
    expect(now()).toMatchObject({ camera: 'off', camId: null });
    expect(video().send.mock.calls.every(([x]: any) => x === null)).toBe(true);
    expect(t.toast).toHaveBeenLastCalledWith(expect.stringMatching(/^The camera you chose isn’t there any more/), 'info');
    expect(localStorage.getItem('buddies.call.cam')).toBeNull();
    await toggle();
    expect(media.getUserMedia.mock.lastCall![0].video).not.toHaveProperty('deviceId');
    expect(now().camera).toBe('on');
    // Nor is that one remembered as a choice.
    expect(localStorage.getItem('buddies.call.cam')).toBeNull();
  });

  it('may have a new id', async () => {
    await talking();
    const same = gone('Desk camera');
    await toggle();
    expect(same.stopped).toBe(false);
    expect(now()).toMatchObject({ camera: 'on', camId: 'other' });
    expect(localStorage.getItem('buddies.call.cam')).toBe('other');
  });

  it('with a preview, another one is shown right away; the choice is kept for when it’s back', async () => {
    await hello();
    act(() => store.startJoining());
    await tick();
    gone('Bedroom camera');
    await toggle();
    expect(now()).toMatchObject({ camera: 'on', camId: 'other' });
    expect(localStorage.getItem('buddies.call.cam')).toBe('desk');
    expect(t.toast).not.toHaveBeenCalled();
  });

  it('is remembered by name', async () => {
    await talking();
    await toggle();
    act(() => store.pickCamera('back'));
    expect(localStorage.getItem('buddies.call.cam-name')).toBe('Camera 2');
  });
});

it('sends anew when the server asks for it', async () => {
  await tell('call:renew', { mic: true, cam: true });
  await talking();
  await tell('call:renew', { mic: true, cam: false });
  expect([transport().replace, video().replace].map((f) => f.mock.calls.length)).toEqual([1, 0]);
  await tell('call:renew', { mic: false, cam: true });
  expect([transport().replace, video().replace].map((f) => f.mock.calls.length)).toEqual([1, 1]);
  await tell('call:muted');
  await tell('call:renew', { mic: true, cam: false });
  expect(transport().replace).toHaveBeenCalledTimes(1);
});

it('whose cameras are on is no news when someone speaks', async () => {
  await talking();
  await tell('call:state', view([member('p1'), member('p2', { cam: 7 }), member('p3', { cam: 8 })]));
  let renders = 0;
  const { result } = renderHook(() => (renders++, store.useCameras()));
  const first = result.current;
  expect([...first]).toEqual(['p2', 'p3']);
  for (const on of [true, false, true]) await tell('call:speaking', { id: 'p2', on });
  await tell('call:state', view([member('p1'), member('p2', { cam: 7, muted: true }), member('p3', { cam: 9 })]));
  expect(renders).toBe(1);
  await tell('call:state', view([member('p1'), member('p2'), member('p3', { cam: 9 })]));
  expect([...result.current]).toEqual(['p3']);
});
