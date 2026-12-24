import type { PlayerId } from './games/types.ts';

/**
 * Who runs a room: one host plus any number of co-hosts. Every permission check, in the server, the rules modules
 * and the client, goes through these helpers. Both `RoomView` and a module's `ActionContext` are `RoomRoles`.
 */
export interface RoomRoles {
  hostId: PlayerId;
  coHostIds?: readonly PlayerId[];
}

/** 'everyone': all members can write in the room chat. 'hosts': only the host and co-hosts can. */
export type ChatMode = 'everyone' | 'hosts';

export const isCoHost = (roles: RoomRoles, id: PlayerId): boolean => !!roles.coHostIds?.includes(id);

/** The host and co-hosts run the room: games, host-only controls inside games, moderation and room settings. */
export function canManage(roles: RoomRoles | undefined, id: PlayerId): boolean {
  return !!roles && (roles.hostId === id || isCoHost(roles, id));
}

/** Whether `actor` may remove, block or chat-mute `target`: never yourself, and only the host may act on co-hosts. */
export function canModerate(roles: RoomRoles, actor: PlayerId, target: PlayerId): boolean {
  if (actor === target || !canManage(roles, actor)) return false;
  return roles.hostId === actor || !canManage(roles, target);
}

/** Why someone can't write in the room chat, or null if they can. */
export function chatRefusal(room: RoomRoles & { chatMode: ChatMode }, id: PlayerId, muted: boolean): 'muted' | 'hosts' | null {
  if (muted) return 'muted';
  return room.chatMode === 'hosts' && !canManage(room, id) ? 'hosts' : null;
}
