import type { Server, Socket } from 'socket.io';
import type { Ack, ClientToServer, ServerToClient } from '../../shared/protocol.ts';
import { RoomManager, cleanName, playerIdFromToken, type Room } from './rooms.ts';

type IO = Server<ClientToServer, ServerToClient>;
type S = Socket<ClientToServer, ServerToClient, {}, { code?: string; playerId?: string }>;

const noop = () => {};

export function registerSockets(io: IO, rooms: RoomManager) {
  io.on('connection', (socket: S) => {
    const current = (): Room | undefined => (socket.data.code ? rooms.get(socket.data.code) : undefined);

    const leaveCurrent = () => {
      const room = current();
      if (room && socket.data.playerId) {
        socket.leave(room.channel);
        socket.leave(room.personal(socket.data.playerId));
        room.removeSocket(socket.data.playerId, socket.id);
      }
      socket.data.code = undefined;
    };

    const enter = (room: Room, name: string, token: string): Ack => {
      if (typeof token !== 'string' || token.length < 16) return { ok: false, error: 'Bad token' };
      const id = playerIdFromToken(token);
      if (socket.data.code && socket.data.code !== room.code) leaveCurrent();
      const res = room.addSocket(id, cleanName(name), socket.id);
      if ('error' in res) return { ok: false, error: res.error };
      socket.data.code = room.code;
      socket.data.playerId = id;
      socket.join(room.channel);
      socket.join(room.personal(id));
      socket.emit('chat:history', room.chat);
      room.broadcast();
      return { ok: true };
    };

    /** Wrap a host-only or member-only handler with room lookup + error handling. */
    const withRoom =
      (hostOnly: boolean, fn: (room: Room, id: string) => string | null | Promise<string | null>) =>
      async (ack: (r: Ack) => void = noop) => {
        if (typeof ack !== 'function') ack = noop;
        const room = current();
        const id = socket.data.playerId;
        if (!room || !id) return ack({ ok: false, error: 'Not in a room' });
        if (hostOnly && room.hostId !== id) return ack({ ok: false, error: 'Only the host can do that' });
        let err: string | null;
        try {
          err = await fn(room, id);
        } catch (e) {
          console.error('[socket] handler error', e);
          err = 'Server error';
        }
        ack(err ? { ok: false, error: err } : { ok: true });
      };

    socket.on('room:create', (p, ack = noop) => {
      const room = rooms.create();
      const r = enter(room, p?.name, p?.token);
      if (!r.ok) rooms.discardIfEmpty(room);
      ack(r.ok ? { ok: true, code: room.code } : r);
    });

    socket.on('room:join', (p, ack = noop) => {
      const room = rooms.get(p?.code);
      if (!room) return ack({ ok: false, error: 'Room not found' });
      ack(enter(room, p?.name, p?.token));
    });

    socket.on('room:leave', () => {
      const room = current();
      const id = socket.data.playerId;
      if (room && id) {
        const name = room.players.get(id)?.name ?? 'Someone';
        socket.leave(room.channel);
        socket.leave(room.personal(id));
        room.removePlayer(id, `${name} left`);
      }
      socket.data.code = undefined;
    });

    socket.on('room:select', (p, ack) => withRoom(true, (room) => room.select(p?.gameId, p?.options ?? {}))(ack));
    socket.on('room:start', (ack) => withRoom(true, (room) => room.start())(ack));
    socket.on('room:lobby', (ack) =>
      withRoom(true, (room) => {
        room.toLobby();
        return null;
      })(ack),
    );
    socket.on('room:rematch', (ack) =>
      withRoom(false, (room, id) => {
        if (id !== room.hostId && !room.game?.seats.includes(id)) return 'Only players can start a rematch';
        return room.rematch();
      })(ack),
    );
    socket.on('room:kick', (p, ack) =>
      withRoom(true, (room, id) => {
        const target = room.players.get(p?.playerId);
        if (!target || target.id === id) return 'Cannot kick that player';
        io.to(room.personal(target.id)).emit('room:kicked');
        room.removePlayer(target.id, `${target.name} was removed`);
        return null;
      })(ack),
    );

    socket.on('room:rename', (p, ack = noop) => {
      if (typeof ack !== 'function') ack = noop;
      const room = current();
      const id = socket.data.playerId;
      if (!room || !id) return ack({ ok: false, error: 'Not in a room' });
      const err = room.rename(id, p?.name);
      ack(err ? { ok: false, error: err } : { ok: true, name: room.players.get(id)?.name ?? cleanName(p?.name) });
    });

    socket.on('room:resign', (ack) => withRoom(false, (room, id) => room.resign(id))(ack));
    socket.on('game:action', (action, ack) => withRoom(false, (room, id) => room.action(id, action))(ack));

    socket.on('chat:send', (text) => {
      const room = current();
      if (room && socket.data.playerId) room.say(socket.data.playerId, text);
    });

    socket.on('pointer:move', (p) => {
      const room = current();
      if (room && socket.data.playerId) room.pointer(socket.data.playerId, p);
    });

    socket.on('disconnect', leaveCurrent);
  });
}
