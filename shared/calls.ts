/** Voice and video calls in rooms: the types and rules shared by the server and the client. Media goes through Cloudflare's SFU. */
import type { PlayerId } from './games/types.ts';

/** People in one call, listeners included. */
export const CALL_MAX = 15;
/** Cameras on in one call. It's also as many as anyone can watch. */
export const CAMERA_MAX = 6;
/** Session descriptions longer than this are refused. */
export const SDP_MAX = 200_000;

export interface CallMember {
  id: PlayerId;
  /** Only hears the others: a guest, or someone without a microphone. */
  listening: boolean;
  muted: boolean;
  speaking: boolean;
  /** Which publication of theirs to ask for, or null while there's none. A new number means a new one. */
  mic: number | null;
  /** The same for their camera. */
  cam: number | null;
}

/** A room's call, as everyone in the room sees it. */
export interface CallView {
  /** A host can turn calls off for the room. */
  on: boolean;
  /** Whether people without an account may listen. */
  guests: boolean;
  /** In the order they joined. */
  members: CallMember[];
  /** How many of the places for cameras are taken, also by ones that are still connecting. */
  cameras: number;
}

/** Sent to a connection that has just entered a room, on servers that have calls. */
export interface CallHello {
  code: string;
  you: PlayerId;
  canTalk: boolean;
  view: CallView;
}

/** Why you're no longer in the call. left: you left the room, or it's gone · admin: the server's owner ended it. */
export type CallEnd = 'left' | 'removed' | 'off' | 'guests' | 'elsewhere' | 'admin';

/**
 * Why a call request was refused.
 * off, guests: the room's settings · account: talking needs one · full · gone: this connection isn't in the call (any
 * more) · replaced: the media connection is of no use now, start over with a new one · sfu: Cloudflare didn't do it ·
 * busy: too many requests · cameras: all places for them are taken · bad: not something our client sends
 */
export type CallRefusal = 'off' | 'guests' | 'account' | 'full' | 'gone' | 'replaced' | 'sfu' | 'busy' | 'wait' | 'cameras' | 'bad';
export type CallAck<T = {}> = ({ ok: true } & T) | { ok: false; error: string; reason?: CallRefusal };

export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

/**
 * `session` is a random id for one page load. It ties requests to the connection that is in the call, so a second tab
 * takes over cleanly and a page whose socket dropped picks up where it was.
 */
export interface CallClientToServer {
  'call:join': (p: { session: string; muted: boolean; talk: boolean }, ack: (r: CallAck<Joined>) => void) => void;
  'call:leave': (p: { session: string }) => void;
  /** New servers for new connections, before the ones from joining stop working. */
  'call:ice': (p: { session: string }, ack: (r: CallAck<IceGrant>) => void) => void;
  /** Offer a microphone; the answer comes back. Say `call:live` once connected, and the others are told about it. */
  'call:publish': (p: { session: string; sdp: string; mid: string; muted: boolean }, ack: (r: CallAck<{ sdp: string; mic: number }>) => void) => void;
  'call:live': (p: { session: string; mic: number }, ack: (r: CallAck) => void) => void;
  /** Stop talking, stay as a listener. */
  'call:unpublish': (p: { session: string }) => void;
  /**
   * Ask for everyone's microphones that this session doesn't have yet. An `sdp` in the reply is an offer: answer it with
   * `call:answer` before asking again. `fresh` starts over on a new connection. `retry`: some weren't available yet.
   */
  'call:pull': (p: { session: string; fresh: boolean }, ack: (r: CallAck<{ sdp?: string; tracks: PulledTrack[]; retry: boolean }>) => void) => void;
  'call:answer': (p: { session: string; sdp: string }, ack: (r: CallAck) => void) => void;
  'call:mute': (p: { session: string; muted: boolean }, ack: (r: CallAck) => void) => void;
  'call:speaking': (p: { session: string; on: boolean }) => void;
  /**
   * Offer a camera, in both qualities (see CAMERA_LAYERS). Like a microphone, but with an account only, and while there's
   * a place. `offs`: how often a host has turned this camera off, as far as this page knows (see `call:cam-off`).
   */
  'call:cam-publish': (p: { session: string; sdp: string; mid: string; offs: number }, ack: (r: CallAck<{ sdp: string; cam: number }>) => void) => void;
  'call:cam-live': (p: { session: string; cam: number }, ack: (r: CallAck) => void) => void;
  'call:cam-unpublish': (p: { session: string }) => void;
  /**
   * All the cameras this page shows now, and in which quality. What isn't in it (any more) stops being sent. Otherwise
   * like `call:pull`, on a connection of its own; answer an offer with `call:cam-answer`. Accounts only.
   */
  'call:cam-watch': (p: { session: string; fresh: boolean; want: CameraWish[] }, ack: (r: CallAck<{ sdp?: string; tracks: PulledCamera[]; retry: boolean }>) => void) => void;
  'call:cam-answer': (p: { session: string; sdp: string }, ack: (r: CallAck) => void) => void;
  /** Host and co-hosts. Nobody can unmute someone else, or turn their camera on. */
  'call:moderate': (p: { playerId: PlayerId; action: 'mute' | 'camera' | 'remove' }, ack: (r: CallAck) => void) => void;
  'call:mute-all': (ack: (r: CallAck) => void) => void;
}

export interface IceGrant {
  iceServers: IceServer[];
  /** Ask for new ones after so long. Null if these don't expire. */
  renewMs: number | null;
}

export interface Joined extends IceGrant {
  /** The server still had this session, media and all. */
  resumed: boolean;
  /** … including its live microphone. */
  publishing: boolean;
  /** As you asked, or because a host muted you while your page was away. */
  muted: boolean;
  /** … and has a place for its camera. */
  camera: boolean;
  /** … whose video others can get. */
  filming: boolean;
  /** To send along with `call:cam-publish`. */
  offs: number;
}

export interface CameraWish {
  cam: number;
  /** For a big tile. */
  high: boolean;
}
export interface PulledCamera {
  mid: string;
  id: PlayerId;
  cam: number;
}

export interface PulledTrack {
  /** The media section it arrives on. */
  mid: string;
  id: PlayerId;
  mic: number;
}

export interface CallServerToClient {
  'call:hello': (p: CallHello) => void;
  'call:state': (view: CallView) => void;
  'call:speaking': (p: { id: PlayerId; on: boolean }) => void;
  /** Whether you may talk changed: you signed in or out. */
  'call:can-talk': (canTalk: boolean) => void;
  /** A host muted you: your microphone has been cut off. Unmuting publishes it again. */
  'call:muted': () => void;
  /** Your microphone's sound doesn't arrive at Cloudflare (any more), so it was closed. Publish it again. */
  'call:lost': () => void;
  /** Send these over new connections now. All is well with them, but someone else may hold on to the old ones. */
  'call:renew': (p: { mic: boolean; cam: boolean }) => void;
  /**
   * Your camera has been cut off: a host turned it off, or its picture doesn't arrive at Cloudflare. It has to be turned
   * on by hand again. An offer sent before this arrived is refused, which is what `offs` is for.
   */
  'call:cam-off': (p: { by: 'host' | 'trouble'; offs: number }) => void;
  'call:ended': (p: { reason: CallEnd }) => void;
}

const mediaOf = (sdp: string) => sdp.match(/^m=\w+/gm) ?? [];
/** Whether a session description has only audio, or only video, in it. Each goes over connections of its own. */
export function only(kind: 'audio' | 'video', sdp: string): boolean {
  const media = mediaOf(sdp);
  return media.length > 0 && media.every((m) => m === `m=${kind}`);
}
/**
 * Whether it can be the answer to an offer with only audio, or video, or nobody in it yet. (Such an offer has nothing at
 * all or one unused audio section, also when it was video that was asked for.)
 */
export const isAnswer = (kind: 'audio' | 'video', sdp: string) => sdp.startsWith('v=0') && mediaOf(sdp).every((m) => m === 'm=audio' || m === `m=${kind}`);

/** The two qualities a camera is sent in, by RTP stream id. Cloudflare prefers the first in the alphabet when both do. */
export const CAMERA_LAYERS = { high: 'h', low: 'l' } as const;
/** Whether an offer has one camera, in both qualities. Older browsers may send just one. */
export const oneCamera = (sdp: string) => only('video', sdp) && mediaOf(sdp).length === 1;
export const hasLayers = (sdp: string) => /^a=simulcast:send (h;l|l;h)\s*$/m.test(sdp);
