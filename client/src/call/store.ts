import { useMemo, useSyncExternalStore } from 'react';
import { CAMERA_MAX, type CallAck, type CallEnd, type CallHello, type CallMember, type CallView, type IceGrant, type Joined } from '../../../shared/calls.ts';
import { socket } from '../net.ts';
import { toast } from '../ui.ts';
import { CAM_TROUBLE, facesAway, listCameras, openCamera } from './camera.ts';
import { MIC_TROUBLE, Meter, listMics, openMic, type DeviceChoice, type DeviceTrouble } from './mic.ts';
import { Speaker } from './speaker.ts';
import { inView, setPicture, watchTiles } from './tiles.ts';
import { SfuTransport, type Ask, type CallTransport } from './transport.ts';
import { VideoTransport, type Wish } from './videoTransport.ts';

/**
 * The room's call, and this page's part in it. The server decides who's in it and who may talk and see cameras; this
 * keeps the microphone, the camera, the connections and what you see in step with that.
 *
 * The camera is only ever turned on by `toggleCamera`. Whatever interrupts it for long, or loses it at the server, turns
 * it off for good, and nothing remembers that it was on.
 */

export interface CallState {
  /** The server has calls, and we're in a room. */
  available: boolean;
  /** The server can be reached. */
  online: boolean;
  /** Whether you have an account to talk with. */
  canTalk: boolean;
  view: CallView;
  phase: 'out' | 'joining' | 'in';
  /** You have an open microphone (or are getting one through), muted or not. */
  talks: boolean;
  /** Your microphone is getting through. */
  connected: boolean;
  /** What you chose. Push-to-talk comes on top of it: see `silent`. */
  muted: boolean;
  /** Push-to-talk: silent except while holding the key or the button. */
  ptt: boolean;
  holding: boolean;
  /** Why the call isn't working right now. */
  trouble: string | null;
  /** The panel for joining, or for settings while in the call. */
  panel: boolean;
  mics: DeviceChoice[];
  micId: string | null;
  micTrouble: DeviceTrouble | null;
  /** Your camera, for the preview or the call. "opening" while the browser asks or starts it. */
  camera: 'off' | 'opening' | 'on';
  /** Its connection is up. */
  filming: boolean;
  /** It looks away from you, so it isn't shown as in a mirror. */
  camAway: boolean;
  cams: DeviceChoice[];
  camId: string | null;
  camTrouble: DeviceTrouble | null;
}

const EMPTY: CallView = { on: true, guests: true, members: [], cameras: 0 };
const KEYS = { mic: 'buddies.call.mic', cam: 'buddies.call.cam', camName: 'buddies.call.cam-name', ptt: 'buddies.call.ptt', muted: 'buddies.call.muted' };
/** Only this tab, and only after a reload: whether to go back into the call. */
const REJOIN = 'buddies.call';
/** LOST_MS, and the 10 s that the mark may be old. */
const REJOIN_MS = 30_000;

function read(key: string, store: () => Storage = () => localStorage): string | null {
  try {
    return store().getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string | null, store: () => Storage = () => localStorage) {
  try {
    if (value === null) store().removeItem(key);
    else store().setItem(key, value);
  } catch {
    /* private mode etc. */
  }
}
const perTab = () => sessionStorage;

const joinMuted = () => read(KEYS.muted) === '1';

const fresh = (): CallState => ({
  available: false,
  online: false,
  canTalk: false,
  view: EMPTY,
  phase: 'out',
  talks: false,
  connected: false,
  muted: joinMuted(),
  ptt: read(KEYS.ptt) === '1',
  holding: false,
  trouble: null,
  panel: false,
  mics: [],
  micId: read(KEYS.mic),
  micTrouble: null,
  camera: 'off',
  filming: false,
  camAway: false,
  cams: [],
  camId: read(KEYS.cam),
  camTrouble: null,
});

let state = fresh();
const listeners = new Set<() => void>();
function set(patch: Partial<CallState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const useCall = (): CallState => useSyncExternalStore(subscribe, () => state);
/** One fact about the call. For big components, which must not render again each time someone speaks. */
export const useCallFact = <T extends string | number | boolean>(pick: (s: CallState) => T): T => useSyncExternalStore(subscribe, () => pick(state));

/** Not sending any sound right now. */
export const silent = (s: Pick<CallState, 'muted' | 'ptt' | 'holding'>) => (s.ptt ? !s.holding : s.muted);

/** This page load, for the server (see shared/calls.ts). Not crypto.randomUUID: that needs HTTPS. */
const SESSION = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

let code: string | null = null;
let me: string | null = null;
let mic: MediaStreamTrack | null = null;
let meter: Meter | null = null;
let transport: CallTransport | null = null;
let speaker: Speaker | null = null;
let cam: MediaStreamTrack | null = null;
let video: VideoTransport | null = null;
let speaking = false;
/** A host cut our microphone off: it has to be published again before anyone hears us. */
let cutOff = false;
/** The browser is being asked for the microphone: a second click on "Talk" changes nothing. */
let starting = false;
/** Changes whenever we join or leave, so that something slow can tell it's out of date. */
let round = 0;

// ---------- what you see ----------

const byId = (id: string) => state.view.members.find((m) => m.id === id);

/** Your microphone is connected, and the server has found that Cloudflare gets its sound. */
export const isThrough = (s: CallState) => s.connected && byId(me!)?.mic != null;

/** Your own entry shows what you just did, without waiting for the server. */
function own(m: CallMember): CallMember {
  if (m.id !== me || state.phase !== 'in' || !state.talks) return m;
  const muted = silent(state);
  return { ...m, muted, speaking: speaking && !muted && isThrough(state) };
}

/** Everyone in the call, in the order they joined. */
export function useMembers(): CallMember[] {
  const s = useCall();
  // `s` stands for everything `own` looks at.
  return useMemo(() => s.view.members.map(own), [s]);
}

/** Your camera is connected, and the server has found that Cloudflare gets its picture. */
export const isOnAir = (s: CallState) => s.filming && byId(me!)?.cam != null;
/** All places for cameras are taken, and none of them by you. */
export const camerasFull = (s: CallState) => s.camera === 'off' && s.view.cameras >= CAMERA_MAX;

/** Whose cameras there are to see in the call you're in. Your own as soon as it's on. Guests see none. */
export function useCameras(): Set<string> {
  // As text, so that nothing renders again until it's about other people.
  const ids = useCallFact((s) => (s.phase === 'in' && s.canTalk ? s.view.members.filter((m) => (m.id === me ? s.camera === 'on' || s.filming : m.cam !== null)).map((m) => m.id) : []).join(' '));
  return useMemo(() => new Set(ids ? ids.split(' ') : []), [ids]);
}

export type Voice = 'listening' | 'muted' | 'speaking' | 'quiet';
/** How someone is doing in the call, or null when they're not in it. */
export function useVoice(id: string): Voice | null {
  return useSyncExternalStore(subscribe, () => {
    const m = byId(id);
    return m ? voiceOf(own(m)) : null;
  });
}
export const voiceOf = (m: CallMember): Voice => (m.listening ? 'listening' : m.muted ? 'muted' : m.speaking ? 'speaking' : 'quiet');
/** Whether any of these people are speaking. */
export const useAnySpeaking = (ids: string[]) => useSyncExternalStore(subscribe, () => ids.some((id) => state.view.members.some((m) => m.id === id && own(m).speaking)));

// ---------- talking to the server ----------

/** Longer than the server waits for Cloudflare in the worst case. */
const REPLY_MS = 30_000;
const NO_REPLY = { ok: false as const, error: 'Server did not respond', reason: 'timeout' as const };
const ask: Ask = (event, payload) =>
  new Promise((resolve) =>
    (socket.timeout(REPLY_MS) as unknown as { emit: (...a: unknown[]) => void }).emit(event, { session: SESSION, ...payload }, (err: unknown, r: CallAck<any>) => resolve(err ? NO_REPLY : r)),
  );

// ---------- losing the server ----------

/** Without the server for this long, the call is over for us, as it is for the server. */
const LOST_MS = 20_000;
/** Asleep this long, the server has given up on our connection, though we may not know yet. */
const ASLEEP_MS = 45_000;
const TOO_LONG = 'You lost the connection for too long, so you’re out of the call. Join again when you’re ready.';
/** By the clock on the wall: timers stand still while a computer sleeps, and nobody should wake up on the air. */
let aliveAt = Date.now();
let lostAt: number | null = null;
/** The page stood still for a while, until just now. A connection lost right after was lost during that. */
let slept: { from: number; to: number } | null = null;
/** The server may still think we're in the call. */
let leaveLater = false;
let renewIceAt = Infinity;

const tooLong = (now = Date.now()) => (lostAt !== null ? now - lostAt > LOST_MS : now - aliveAt > ASLEEP_MS);

function giveUp() {
  leaveLater = true;
  if (lostAt === null) socket.emit('call:leave', { session: SESSION });
  end();
  toast(TOO_LONG);
}

function tick() {
  const now = Date.now();
  if (state.phase === 'in') {
    if (tooLong(now)) giveUp();
    else if (lostAt === null && now >= renewIceAt) void renewIce(now);
  }
  if (lostAt !== null) return;
  if (now - aliveAt > LOST_MS) slept = { from: aliveAt, to: now };
  aliveAt = now;
}

// Browsers slow down the timers of hidden pages, but not this: the server asks every 20 s whether we're there.
socket.io.on('ping', tick);

async function renewIce(now: number) {
  renewIceAt = now + 60_000;
  const mine = round;
  const r = await ask<IceGrant>('call:ice', {});
  if (!r.ok || mine !== round) return;
  renewIceAt = r.renewMs === null ? Infinity : now + r.renewMs;
  transport!.renew(r.iceServers);
  video!.renew(r.iceServers);
}

socket.on('call:hello', (p: CallHello) => {
  if (state.phase === 'in' && tooLong()) giveUp();
  lostAt = slept = null;
  aliveAt = Date.now();
  // Entering a room can bring more than one hello.
  const back = state.phase !== 'out' && code === p.code;
  if (!back) end();
  code = p.code;
  me = p.you;
  if (leaveLater) socket.emit('call:leave', { session: SESSION });
  leaveLater = false;
  set({ available: true, online: true, canTalk: p.canTalk, view: p.view });
  if (state.phase === 'in') void comeBack();
  if (back) return;
  const again = rejoinMark(p.code);
  if (again) void join({ muted: again.muted, talk: again.talk && p.canTalk });
});
socket.on('call:state', (view: CallView) => {
  set({ view });
  follow();
});
socket.on('call:speaking', ({ id, on }) => {
  set({ view: { ...state.view, members: state.view.members.map((m) => (m.id === id ? { ...m, speaking: on } : m)) } });
});
socket.on('call:can-talk', (canTalk: boolean) => {
  if (!canTalk) {
    if (state.talks) toast('You’re signed out, so you’re only listening now', 'info');
    letGoOfDevices();
    // It's about your microphone, which only accounts can use.
    closePanel();
  }
  set({ canTalk });
  followVideo();
});
socket.on('call:muted', () => {
  if (state.phase !== 'in') return;
  cutOff = true;
  transport!.send(null);
  set({ muted: true, holding: false });
  remember();
  toast(HOST_MUTED, 'info');
});
socket.on('call:lost', () => {
  if (state.phase === 'in' && state.talks && !cutOff) transport!.resend();
});
socket.on('call:renew', (p: { mic: boolean; cam: boolean }) => {
  if (p.mic && !cutOff) transport?.replace();
  if (p.cam) video?.replace();
});
socket.on('call:cam-off', (p: { by: 'host' | 'trouble'; offs: number }) => {
  offs = p.offs;
  if (state.phase === 'in') cameraOff(p.by === 'host' ? HOST_CAM_OFF : 'Your camera’s picture didn’t get through, so it’s off. You can try it again.');
});
const HOST_CAM_OFF = 'A host turned your camera off. You can turn it on again.';
const HOST_MUTED = 'A host muted you. You can unmute yourself.';
const ENDED: Record<CallEnd, string | null> = {
  left: null,
  removed: 'A host removed you from the call',
  off: 'A host turned calls off in this room',
  guests: 'Only people with an account can be in this call now',
  admin: 'An admin ended the call',
  elsewhere: 'You’re in the call in another tab or on another device now',
};
socket.on('call:ended', ({ reason }: { reason: CallEnd }) => {
  if (state.phase === 'out') return;
  end();
  if (ENDED[reason]) toast(ENDED[reason], 'info');
});
socket.on('disconnect', () => {
  if (state.phase === 'joining') end();
  const now = Date.now();
  lostAt ??= slept && now - slept.to < ASLEEP_MS ? slept.from : aliveAt;
  transport?.pause();
  video?.pause();
  set({ online: false });
});

/** Receive whoever there is to hear, and to see. */
function follow() {
  followVideo();
  if (!transport) return;
  transport.receive(new Map(state.view.members.flatMap((m) => (m.id !== me && m.mic !== null ? [[m.mic, m.id] as const] : []))));
  speaker!.silence((id) => byId(id)?.muted !== false);
}

// ---------- the reload mark ----------

function remember() {
  if (state.phase === 'in') write(REJOIN, JSON.stringify({ code, muted: state.muted, talk: state.talks, at: lostAt ?? Date.now() }), perTab);
}
function rejoinMark(room: string): { muted: boolean; talk: boolean } | null {
  // A duplicated tab gets a copy of the mark. Only a reload counts, as joining is always your own doing.
  const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  try {
    const m = JSON.parse(read(REJOIN, perTab) ?? 'null') as { code: string; muted: boolean; talk: boolean; at: number } | null;
    write(REJOIN, null, perTab);
    if (m?.code !== room || nav?.type !== 'reload') return null;
    if (Date.now() - m.at < REJOIN_MS) return m;
    toast(TOO_LONG);
    return null;
  } catch {
    return null;
  }
}

// ---------- joining and leaving ----------

/** The button for the call when you're not in it. Guests go straight in; with an account, there's a panel first. */
export function startJoining() {
  if (state.phase !== 'out' || !state.online) return;
  if (state.canTalk) void openPanel();
  else void join({ muted: true, talk: false });
}

/** From the panel: join with the microphone it opened, or just listen. */
export async function joinFromPanel(talk: boolean) {
  await join({ muted: state.muted, talk });
}

async function join({ muted, talk }: { muted: boolean; talk: boolean }) {
  if (state.phase !== 'out') return;
  const mine = ++round;
  set({ phase: 'joining', muted });
  if (talk && !mic) await getMic();
  if (mine !== round) return;
  const asMuted = silent(state);
  const r = await ask<Joined>('call:join', { muted: asMuted, talk: talk && !!mic });
  if (mine !== round) {
    // Left while the server was still at it.
    if (r.ok && state.phase === 'out') socket.emit('call:leave', { session: SESSION });
    return;
  }
  if (!r.ok) {
    // Too late an answer is still an answer.
    if (r.reason === ('timeout' as string)) socket.emit('call:leave', { session: SESSION });
    set({ phase: 'out' });
    // With the panel closed meanwhile, nothing would show that they're open.
    if (!state.panel) letGoOfDevices();
    return toast(r.error);
  }
  leaveLater = false;
  offs = r.offs;
  if (!talk) dropMic();
  // Muted by a host just before a reload.
  if (r.muted && !asMuted) {
    set({ muted: true, holding: false });
    if (mic) toast(HOST_MUTED, 'info');
  }
  begin(r);
}

function begin({ iceServers, renewMs }: IceGrant) {
  renewIceAt = renewMs === null ? Infinity : Date.now() + renewMs;
  if (mic) mic.enabled = !silent(state);
  speaker = new Speaker(() => toast('Your browser is holding back the call’s sound. Click anywhere to hear it.', 'info'));
  const sp = speaker;
  transport = new SfuTransport(iceServers, ask, {
    onTrack: (id, track) => {
      sp.set(id, track);
      sp.silence((x) => byId(x)?.muted !== false);
    },
    onSending: (connected) => {
      set({ connected });
      tellSpeaking();
    },
    onTrouble: (trouble) => {
      if (trouble && !state.trouble) toast(trouble);
      set({ trouble });
    },
    onStrain: (on) => video?.save(on),
    onRefused: (reason) => {
      // "account" is followed by call:can-talk. Otherwise the server has forgotten us: go back in.
      if (reason === 'gone') void comeBack();
    },
  });
  cutOff = false;
  video = new VideoTransport(iceServers, ask, {
    onTrack: setPicture,
    onSending: (filming) => set({ filming }),
    onTrouble: (text) => {
      if (text && !videoTrouble && !state.trouble) toast('Video has trouble getting through. Still trying… Your voice isn’t affected.');
      videoTrouble = !!text;
    },
    onRefused: (reason) => {
      if (reason === 'cameras') cameraOff(`${CAMERA_MAX} cameras are already on, so yours is off`);
      if (reason === 'gone') void comeBack();
    },
    onGaveUp: (why) => cameraOff(why === 'still' ? 'Your camera stood still for a while, so it’s off now' : 'Your camera couldn’t connect, so it’s off now. Your voice isn’t affected.'),
  });
  set({ phase: 'in', talks: !!mic, panel: false, micTrouble: null, camTrouble: null });
  remember();
  if (mic) transport.send(mic);
  if (cam) video.send(cam, offs);
  follow();
}

/** The connection to the server was lost for a moment. */
async function comeBack() {
  const mine = round;
  const asMuted = silent(state);
  const r = await ask<Joined>('call:join', { muted: asMuted, talk: state.talks });
  if (mine !== round || state.phase !== 'in') return;
  if (!r.ok) {
    // Lost again; there will be another hello.
    if (r.reason === ('timeout' as string)) return;
    end();
    return toast(r.error);
  }
  if (r.muted && !asMuted) {
    cutOff = true;
    set({ muted: true, holding: false });
    toast(HOST_MUTED, 'info');
  }
  transport!.resume({ publishing: r.publishing, fresh: !r.resumed });
  if (cutOff) transport!.send(null);
  // The server has given up our camera, so it doesn't come back by itself.
  if (cam && !r.camera) cameraOff(r.offs > offs ? HOST_CAM_OFF : 'The connection was lost for a moment, so your camera is off now');
  // Or it hasn't heard that we turned it off.
  if (!cam && r.camera) socket.emit('call:cam-unpublish', { session: SESSION });
  offs = r.offs;
  video!.resume({ publishing: r.filming, fresh: !r.resumed });
  follow();
}

/** The microphone and the camera, also ones that are still being opened. */
function letGoOfDevices() {
  dropMic();
  cameraOff();
}

/** Stop everything on our side. */
function end() {
  round++;
  if (state.phase !== 'out') write(REJOIN, null, perTab);
  transport?.close();
  speaker?.stop();
  video?.close();
  transport = speaker = video = null;
  starting = videoTrouble = false;
  asked = new Map();
  letGoOfDevices();
  set({ phase: 'out', connected: false, holding: false, trouble: null, panel: false, muted: joinMuted() });
}

export function leaveCall() {
  if (state.phase === 'out') return;
  socket.emit('call:leave', { session: SESSION });
  end();
}

/** Out of the room, which on the server ends the call too. */
export function leftRoom() {
  end();
  code = null;
  set({ available: false, canTalk: false, view: EMPTY, mics: [], cams: [] });
}

// ---------- the microphone ----------

function dropMic() {
  micTurn++;
  meter?.stop();
  mic?.stop();
  meter = mic = null;
  speaking = false;
  transport?.send(null);
  if (state.talks) set({ talks: false });
}

/** Counts attempts, as only the last one matters. */
let micTurn = 0;
/** Open the chosen microphone, in place of the one there was. */
async function getMic(): Promise<boolean> {
  const [mine, turn] = [round, ++micTurn];
  const r = await openMic(state.micId);
  if (mine !== round || turn !== micTurn) {
    if ('track' in r) r.track.stop();
    return false;
  }
  if ('trouble' in r) {
    set({ micTrouble: r.trouble });
    return false;
  }
  meter?.stop();
  mic?.stop();
  const track = (mic = r.track);
  track.enabled = !silent(state) || state.phase === 'out';
  // Unplugged, or the permission was taken back.
  track.addEventListener('ended', () => void lostMic(track));
  meter = new Meter(track, (on) => {
    speaking = on;
    tellSpeaking();
  });
  const mics = await listMics();
  if (mic !== track) return false;
  set({ micTrouble: null, mics, micId: track.getSettings().deviceId ?? state.micId });
  return true;
}

async function lostMic(track: MediaStreamTrack) {
  if (mic !== track) return;
  const found = getMic();
  const turn = micTurn;
  if (await found) {
    if (state.phase === 'in' && !cutOff) transport!.send(mic);
    return toast('Your microphone was disconnected, so another one is used now', 'info');
  }
  // Unless it was dropped, or another one picked, meanwhile.
  if (mic !== track || turn !== micTurn) return;
  dropMic();
  if (state.phase !== 'in') return;
  socket.emit('call:unpublish', { session: SESSION });
  toast('Your microphone was disconnected, so you’re only listening now');
}

/** In the call without a microphone: turn it on. */
export async function startTalking() {
  if (state.phase !== 'in' || state.talks || starting) return;
  set({ muted: false, micTrouble: null });
  const mine = round;
  starting = true;
  const ok = await getMic().finally(() => (starting = false));
  if (mine !== round) return;
  if (!ok) {
    // Without any trouble, another microphone was picked meanwhile.
    if (state.micTrouble) toast(`${MIC_TROUBLE[state.micTrouble].title}. ${MIC_TROUBLE[state.micTrouble].hint}`);
    return;
  }
  cutOff = false;
  set({ talks: true });
  transport!.send(mic);
  remember();
}

export async function pickMic(id: string) {
  write(KEYS.mic, id);
  set({ micId: id });
  if ((await getMic()) && state.phase === 'in' && !cutOff) transport!.send(mic);
}

// ---------- the camera ----------

/** See `call:cam-off`. */
let offs = 0;
/** Counts attempts, and turning it off, as only the last one matters. */
let camTurn = 0;
let videoTrouble = false;

/** Off, light and all. `why` is told if it was on. */
function cameraOff(why?: string) {
  camTurn++;
  const was = state.camera !== 'off';
  cam?.stop();
  cam = null;
  if (me) setPicture(me, null);
  if (!was) return;
  if (video) {
    video.send(null, offs);
    socket.emit('call:cam-unpublish', { session: SESSION });
  }
  set({ camera: 'off', filming: false, camAway: false });
  if (why) toast(why, 'info');
}

/** Open the chosen camera, in place of the one there was: phones have only one open at a time. */
async function openCam() {
  const turn = ++camTurn;
  cam?.stop();
  set({ camera: 'opening', camTrouble: null });
  const r = await openCamera(state.camId);
  if (turn !== camTurn) {
    if ('track' in r) r.track.stop();
    return;
  }
  if ('trouble' in r) {
    cameraOff();
    set({ camTrouble: r.trouble });
    if (!state.panel) toast(`${CAM_TROUBLE[r.trouble].title}. ${CAM_TROUBLE[r.trouble].hint}`);
    return;
  }
  const name = r.track.label;
  const chosen = !r.other || name === read(KEYS.camName);
  if (!chosen && (state.phase === 'in' || !state.panel)) {
    // Another one may show something else, and there's no preview here: they have to want it. (Some browsers give the
    // same camera a new id, but not a new name.)
    r.track.stop();
    forgetCam();
    return cameraOff('The camera you chose isn’t there any more, so your camera is off. Turn it on again to use another one.');
  }
  const track = (cam = r.track);
  // Unplugged, or the permission was taken back. Another camera could show something else, so none takes over.
  track.addEventListener('ended', () => cam === track && cameraOff('Your camera was disconnected, so it’s off now'));
  setPicture(me!, track);
  set({ camera: 'on', camAway: facesAway(track), camId: track.getSettings().deviceId ?? state.camId });
  if (state.phase === 'in') video!.send(track, offs);
  if (chosen && read(KEYS.cam)) keepCam(state.camId!, name);
  const cams = await listCameras();
  if (turn === camTurn) set({ cams });
}

function keepCam(id: string, name: string) {
  write(KEYS.cam, id);
  write(KEYS.camName, name);
}
function forgetCam() {
  write(KEYS.cam, null);
  write(KEYS.camName, null);
  set({ camId: null });
}

/** The one way to turn your camera on: by hand, in the call or in the panel before it. */
export function toggleCamera() {
  if (state.camera !== 'off') cameraOff();
  else if (state.canTalk && !camerasFull(state) && (state.phase === 'in' || state.panel)) void openCam();
}

/** Remembered, unlike whether it was on. */
export function pickCamera(id: string) {
  keepCam(id, state.cams.find((c) => c.value === id)?.label ?? '');
  set({ camId: id, camTrouble: null });
  if (state.camera !== 'off') void openCam();
}

// ---------- the others' cameras ----------

/** Tiles come and go together when the layout changes, and tabs are switched back and forth. */
const HIDE_MS = 1500;
let hiding: ReturnType<typeof setTimeout> | undefined;
let asked = new Map<number, Wish>();

/** Receive the cameras whose tiles can be seen, no others. New ones at once; hidden ones go after a moment. */
function followVideo(now = false) {
  if (!video) return;
  const seen = document.hidden ? new Map<string, boolean>() : inView();
  const there = new Map(state.canTalk ? state.view.members.flatMap((m) => (m.id !== me && m.cam !== null ? [[m.cam, m.id] as const] : [])) : []);
  const wanted = new Map<number, Wish>();
  for (const [n, id] of there) if (seen.has(id)) wanted.set(n, { id, high: seen.get(id)! });
  const leaving = [...asked].filter(([n]) => there.has(n) && !wanted.has(n));
  clearTimeout(hiding);
  if (leaving.length && !now) {
    for (const [n, wish] of leaving) wanted.set(n, wish);
    hiding = setTimeout(() => followVideo(true), HIDE_MS);
  }
  asked = wanted;
  video.receive(wanted);
}
watchTiles(() => followVideo());

// ---------- muting ----------

/** Make the microphone, the server and the others' view match what was chosen. */
function apply(patch: Partial<CallState>) {
  const before = silent(state);
  set(patch);
  const now = silent(state);
  if (state.phase !== 'in' || !state.talks || now === before) return;
  mic!.enabled = !now;
  if (cutOff && !now) {
    cutOff = false;
    transport!.send(mic);
  } else void ask('call:mute', { muted: now });
  tellSpeaking();
}

export function toggleMute() {
  apply({ muted: !state.muted });
  remember();
}

export function setJoinMuted(muted: boolean) {
  write(KEYS.muted, muted ? '1' : '0');
  set({ muted });
}

export function setPtt(ptt: boolean) {
  write(KEYS.ptt, ptt ? '1' : '0');
  apply({ ptt, holding: false });
}

/** Push-to-talk: the key or button went down or up. */
export function hold(holding: boolean) {
  if (state.holding !== holding && (!holding || (state.ptt && state.talks))) apply({ holding });
}

let told = false;
function tellSpeaking() {
  const on = speaking && state.phase === 'in' && state.connected && !silent(state);
  if (on === told) return;
  told = on;
  if (state.phase !== 'in') return;
  socket.emit('call:speaking', { session: SESSION, on });
  set({});
}

// ---------- the panel ----------

export async function openPanel() {
  set({ panel: true, micTrouble: null, camTrouble: null });
  void listCameras().then((cams) => set({ cams }));
  if (!mic && state.phase === 'out') {
    await getMic();
    // Closed again while the browser was asking.
    if (!state.panel && state.phase === 'out') dropMic();
  } else set({ mics: await listMics() });
}

/** Ask for the microphone once more, after an error. */
export const retryMic = () => getMic();

export function closePanel() {
  if (!state.panel) return;
  set({ panel: false, micTrouble: null, camTrouble: null });
  if (state.phase === 'out') letGoOfDevices();
}

/** Loudness of your microphone in dBFS, for the level bars. */
export const micLevel = () => meter?.db ?? -100;

// ---------- hosts ----------

const report = async (p: Promise<{ ok: boolean; error?: string }>) => {
  const r = await p;
  if (!r.ok) toast(r.error!);
};
export const turnCameraOff = (playerId: string) => report(ask('call:moderate', { playerId, action: 'camera' }));
export const muteMember = (playerId: string) => report(ask('call:moderate', { playerId, action: 'mute' }));
export const removeFromCall = (playerId: string) => report(ask('call:moderate', { playerId, action: 'remove' }));
export const muteAll = () =>
  report(new Promise((resolve) => (socket.timeout(8000) as unknown as { emit: (...a: unknown[]) => void }).emit('call:mute-all', (err: unknown, r: CallAck) => resolve(err ? NO_REPLY : r))));

// ---------- the page ----------

if (typeof window !== 'undefined') {
  // Keep the reload mark recent.
  setInterval(remember, 10_000);
  setInterval(tick, 1000);
  const letGo = () => hold(false);
  window.addEventListener('blur', letGo);
  document.addEventListener('visibilitychange', () => {
    letGo();
    if (!document.hidden) speaker?.resume();
    followVideo();
  });
  navigator.mediaDevices?.addEventListener?.('devicechange', async () => {
    if (state.panel || state.phase === 'in') {
      const [mics, cams] = await Promise.all([listMics(), listCameras()]);
      set({ mics, cams });
    }
  });
}
