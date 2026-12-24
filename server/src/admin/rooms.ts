import type { AdminCallState, AdminRoom } from '../../../shared/admin.ts';
import type { CallMember } from '../../../shared/calls.ts';
import type { PlayerId } from '../../../shared/games/types.ts';
import { isCoHost } from '../../../shared/roles.ts';
import type { Calls } from '../calls/calls.ts';
import { persistable } from '../persist.ts';
import type { Room, RoomManager } from '../rooms.ts';

const callState = (m: CallMember | undefined): AdminCallState | null => (!m ? null : m.listening ? 'listening' : m.muted ? 'muted' : 'on');

/** A room as the owner sees it. Written out field by field: nothing from inside the game may get in here. */
function describeRoom(room: Room, calls: Pick<Calls, 'view'> | null, usernames: Map<string, string>): AdminRoom {
  const inCall = new Map<PlayerId, CallMember>((calls?.view(room).members ?? []).map((m) => [m.id, m]));
  return {
    code: room.code,
    openedAt: room.openedAt,
    status: room.status,
    game: room.game && room.status !== 'lobby' ? room.game.module.meta.id : null,
    locked: room.locked,
    saved: persistable(room),
    people: [...room.players.values()].map(({ id, name, color, connected }) => ({
      id,
      name,
      color,
      online: connected,
      role: id === room.hostId ? 'host' : isCoHost(room, id) ? 'cohost' : null,
      account: usernames.get(room.accountIdOf(id) ?? '') ?? null,
      playing: room.status === 'playing' && !!room.game?.seats.includes(id),
      call: callState(inCall.get(id)),
      camera: inCall.get(id)?.cam != null,
    })),
  };
}

export const isLive = (room: Room) => [...room.players.values()].some((p) => p.connected);

/** Rooms with people in them first; then as they were opened, so the list hardly moves while someone reads it. */
export function listRooms(rooms: RoomManager, calls: Pick<Calls, 'view'> | null, usernames: Map<string, string>): AdminRoom[] {
  return [...rooms.rooms.values()]
    .sort((a, b) => Number(isLive(b)) - Number(isLive(a)) || a.openedAt - b.openedAt || a.code.localeCompare(b.code))
    .map((r) => describeRoom(r, calls, usernames));
}
