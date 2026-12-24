/**
 * Drives the real call store (call/store.ts) from the server's side, for tests that mock net.ts with fakeNet:
 * `hello(...)` as when entering a room, `tell(event, ...)` for anything else, and `answers[event]` for its replies.
 */
import { act } from '@testing-library/react';
import { vi } from 'vitest';
import type { CallHello, CallMember, CallView } from '../../../shared/calls.ts';
import { fakeNet, fakeNetModule, socketHandlers } from './fakeNet.ts';

export const member = (id: string, patch: Partial<CallMember> = {}): CallMember => ({ id, listening: false, muted: false, speaking: false, mic: Number(id.slice(1)) || 1, cam: null, ...patch });
export const view = (members: CallMember[] = [], patch: Partial<CallView> = {}): CallView => ({ on: true, guests: true, members, cameras: members.filter((m) => m.cam !== null).length, ...patch });

export const JOINED = { ok: true, iceServers: [], renewMs: null, resumed: false, publishing: false, muted: false, camera: false, filming: false, offs: 0 };

/** What requests are answered with: a value, or a function of the payload. Anything else gets `{ ok: true }`; 'never' times out. */
export const answers: Record<string, unknown> = {};
export const requests: [string, any][] = [];
/** The last payload sent with an event, or undefined if it never was. */
export const asked = (event: string) => requests.filter(([e]) => e === event).at(-1)?.[1];
/** Payloads sent without expecting a reply. */
export const said = (event: string) => (fakeNetModule.socket.emit.mock.calls as [string, any][]).filter(([e]) => e === event).map(([, p]) => p);

export function resetCall() {
  for (const k of Object.keys(answers)) delete answers[k];
  answers['call:join'] = JOINED;
  requests.length = 0;
  fakeNetModule.socket.emit.mockClear();
  fakeNet.emitWithAck.mockImplementation((event: string, ...args: any[]) => {
    const ack = args.pop() as (err: unknown, r?: unknown) => void;
    requests.push([event, args[0]]);
    const a = answers[event] ?? { ok: true };
    void Promise.resolve(typeof a === 'function' ? a(args[0]) : a).then((r) => (r === 'never' ? ack(new Error('timeout')) : ack(null, r)));
  });
}

export async function tell(event: string, ...args: unknown[]) {
  await act(async () => socketHandlers.forEach(([e, h]) => e === event && h(...args)));
}
export const hello = (patch: Partial<CallHello> = {}) => tell('call:hello', { code: 'ABCD', you: 'p1', canTalk: true, view: view(), ...patch });

/** happy-dom can't play sound. */
export const stubPlayback = () => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
};
