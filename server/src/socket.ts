import type { Server, Socket } from 'socket.io';
import type { Ack, ClientToServer, ServerToClient } from '../../shared/protocol.ts';
import { canManage } from '../../shared/roles.ts';
import type { Accounts } from './accounts/accounts.ts';
import { NOT_ALLOWED, RoomManager, cleanName, playerIdFromToken, type Room } from './rooms.ts';

type IO = Server<ClientToServer, ServerToClient>;
type S = Socket<ClientToServer, ServerToClient, {}, { code?: string; playerId?: string }>;

const noop = () => {};
/** Handlers get what the client sent, unchecked, and an ack that is always callable. */
type Reply = (r: any) => void;

/** `accounts` is null when the server runs without them; everyone is a guest then. */
export function registerSockets(io: IO, rooms: RoomManager, accounts: Accounts | null = null) {
  if (accounts) {
    // Signing in or out mid-room: the person keeps their place, the room only notes the account (for blocks).
    accounts.onSocketAccount = (socket, account) => {
      const { code, playerId } = socket.data;
      const room = rooms.get(code);
      if (!room || !playerId) return;
      // Another tab of theirs may still be signed in.
      const other = [...io.sockets.sockets.values()].filter((s) => s.data.code === code && s.data.playerId === playerId).map((s) => accounts.accountOf(s));
      room.setAccount(playerId, account?.id ?? other.find((a) => a)?.id);
    };
  }

  io.on('connection', (socket: S) => {
    accounts?.connect(socket);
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
      // Checked first, so being refused doesn't cost you the room you're in.
      const account = accounts?.accountOf(socket)?.id;
      const refused = room.refusal(id, account);
      if (refused) return { ok: false, ...refused };
      if (socket.data.code && socket.data.code !== room.code) leaveCurrent();
      room.addSocket(id, cleanName(name), socket.id, account);
      socket.data.code = room.code;
      socket.data.playerId = id;
      socket.join(room.channel);
      socket.join(room.personal(id));
      socket.emit('chat:history', room.chat);
      room.broadcast();
      return { ok: true };
    };

    /**
     * Every client event is registered through this. Payloads can be anything, so nothing a handler throws may escape
     * (it would end the process), and a missing or non-function ack is replaced by a no-op.
     */
    const on = (event: keyof ClientToServer, handler: (payload: any, ack: Reply) => unknown) => {
      socket.on(event, async (...args: unknown[]) => {
        const last = args.at(-1);
        const ack = typeof last === 'function' ? (last as Reply) : noop;
        try {
          await handler(typeof args[0] === 'function' ? undefined : args[0], ack);
        } catch (e) {
          console.error('[socket] handler error', e);
          ack({ ok: false, error: 'Server error' });
        }
      });
    };

    /** Wrap a handler with room lookup; `manage` limits it to the host and co-hosts. */
    const withRoom =
      (who: 'member' | 'manage', fn: (room: Room, id: string) => string | null | Promise<string | null>) =>
      async (ack: Reply) => {
        const room = current();
        const id = socket.data.playerId;
        if (!room || !id) return ack({ ok: false, error: 'Not in a room' });
        if (who === 'manage' && !canManage(room, id)) return ack({ ok: false, error: NOT_ALLOWED });
        const err = await fn(room, id);
        ack(err ? { ok: false, error: err } : { ok: true });
      };

    on('room:create', (p, ack) => {
      const room = rooms.create();
      const r = enter(room, p?.name, p?.token);
      if (!r.ok) rooms.discardIfEmpty(room);
      ack(r.ok ? { ok: true, code: room.code } : r);
    });

    on('room:join', (p, ack) => {
      const room = rooms.get(p?.code);
      if (!room) return ack({ ok: false, error: 'Room not found', reason: 'not-found' });
      ack(enter(room, p?.name, p?.token));
    });

    on('room:leave', () => {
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

    on('room:select', (p, ack) => withRoom('manage', (room) => room.select(p?.gameId, p?.options ?? {}))(ack));
    on('room:start', (_, ack) => withRoom('manage', (room) => room.start())(ack));
    on('room:lobby', (_, ack) =>
      withRoom('manage', (room) => {
        room.toLobby();
        return null;
      })(ack),
    );
    on('room:rematch', (_, ack) =>
      withRoom('member', (room, id) => {
        if (!canManage(room, id) && !room.game?.seats.includes(id)) return 'Only players can start a rematch';
        return room.rematch();
      })(ack),
    );
    on('room:kick', (p, ack) => withRoom('manage', (room, id) => room.kick(id, p?.playerId, p?.block === true))(ack));
    on('room:unblock', (p, ack) => withRoom('manage', (room, id) => room.unblock(id, p?.playerId))(ack));
    on('room:mute', (p, ack) => withRoom('manage', (room, id) => room.mute(id, p?.playerId, p?.on === true))(ack));
    // Host only (checked by the room).
    on('room:cohost', (p, ack) => withRoom('member', (room, id) => room.setCoHost(id, p?.playerId, p?.on === true))(ack));
    on('room:transfer', (p, ack) => withRoom('member', (room, id) => room.transferHost(id, p?.playerId))(ack));
    on('room:settings', (p, ack) => withRoom('manage', (room, id) => room.updateSettings(id, p ?? {}))(ack));
    on('room:close', (_, ack) => withRoom('manage', (room, id) => room.close(id))(ack));

    on('room:rename', (p, ack) => {
      const room = current();
      const id = socket.data.playerId;
      if (!room || !id) return ack({ ok: false, error: 'Not in a room' });
      const err = room.rename(id, p?.name);
      ack(err ? { ok: false, error: err } : { ok: true, name: room.players.get(id)?.name ?? cleanName(p?.name) });
    });

    on('room:resign', (_, ack) => withRoom('member', (room, id) => room.resign(id))(ack));
    on('account:attach', (p, ack) => ack(accounts?.attach(socket, p?.ticket) ? { ok: true } : { ok: false, error: 'Could not sign in' }));
    on('game:action', (action, ack) => withRoom('member', (room, id) => room.action(id, action))(ack));

    on('chat:send', (text) => {
      const room = current();
      if (room && socket.data.playerId) room.say(socket.data.playerId, text);
    });

    on('pointer:move', (p) => {
      const room = current();
      if (room && socket.data.playerId) room.pointer(socket.data.playerId, p);
    });

    socket.on('disconnect', () => {
      try {
        // First, whatever happens with the rest: nobody may be left behind in a room as connected.
        leaveCurrent();
        accounts?.disconnected(socket);
      } catch (e) {
        console.error('[socket] disconnect error', e);
      }
    });
  });
}
