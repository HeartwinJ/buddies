/** Voice calls in rooms: the types and rules shared by the server and the client. Media goes through Cloudflare's SFU. */
import type { PlayerId } from './games/types.ts';

/** People in one call, listeners included. */
export const CALL_MAX = 15;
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
}

/** A room's call, as everyone in the room sees it. */
export interface CallView {
  /** A host can turn calls off for the room. */
  on: boolean;
  /** Whether people without an account may listen. */
  guests: boolean;
  /** In the order they joined. */
  members: CallMember[];
}

/** Sent to a connection that has just entered a room, on servers that have calls. */
export interface CallHello {
  code: string;
  you: PlayerId;
  canTalk: boolean;
  view: CallView;
}

/** Why you're no longer in the call. left: you left the room, or it's gone. */
export type CallEnd = 'left' | 'removed' | 'off' | 'guests' | 'elsewhere';

/**
 * Why a call request was refused.
 * off, guests: the room's settings · account: talking needs one · full · gone: this connection isn't in the call (any
 * more) · replaced: the media connection is of no use now, start over with a new one · sfu: Cloudflare didn't do it ·
 * busy: too many requests · bad: not something our client sends
 */
export type CallRefusal = 'off' | 'guests' | 'account' | 'full' | 'gone' | 'replaced' | 'sfu' | 'busy' | 'wait' | 'bad';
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
  /** Host and co-hosts. Nobody can unmute someone else. */
  'call:moderate': (p: { playerId: PlayerId; action: 'mute' | 'remove' }, ack: (r: CallAck) => void) => void;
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
  'call:ended': (p: { reason: CallEnd }) => void;
}

/** Whether a session description has only audio in it. (There's no video in calls, so none may be published.) */
export function audioOnly(sdp: string): boolean {
  const media = sdp.match(/^m=\w+/gm) ?? [];
  return media.length > 0 && media.every((m) => m === 'm=audio');
}
