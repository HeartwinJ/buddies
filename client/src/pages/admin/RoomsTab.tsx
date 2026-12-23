import { useState } from 'react';
import { ActionIcon, Badge, Button, Menu, TextInput } from '@mantine/core';
import { IconBan, IconDots, IconDoorOff, IconHeadphones, IconLock, IconMicrophone, IconMicrophoneOff, IconPhone, IconPhoneOff, IconSearch, IconUserMinus, IconVideo } from '@tabler/icons-react';
import type { AdminCallState, AdminRoom, AdminRoomPerson } from '../../../../shared/admin.ts';
import { GAME_BY_ID } from '../../../../shared/games/registry.ts';
import { api } from '../../account.ts';
import { confirmAction } from '../../components/Confirm.tsx';
import { PlayerAvatar } from '../../components/PlayerAvatar.tsx';
import { Pane, Waiting, formatAge, perform, plural, useLoad, useOpened, useSome } from './shared.tsx';

const POLL_MS = 5000;

const metaOf = (r: AdminRoom) => (r.game ? GAME_BY_ID[r.game]?.meta : undefined);
const onlineIn = (r: AdminRoom) => r.people.filter((p) => p.online).length;
const inCall = (r: AdminRoom) => r.people.filter((p) => p.call).length;
function callSize(r: AdminRoom): string {
  if (!inCall(r)) return 'Nobody';
  const cameras = r.people.filter((p) => p.camera).length;
  return cameras ? `${inCall(r)}, ${plural(cameras, 'camera')} on` : String(inCall(r));
}

/** What's going on in a room: "Poker", "Poker, finished" or "In the lobby". */
function doing(r: AdminRoom): string {
  if (!r.game) return 'In the lobby';
  const name = metaOf(r)?.name ?? 'A game';
  return r.status === 'ended' ? `${name}, finished` : name;
}
function crowd(r: AdminRoom): string {
  const online = onlineIn(r);
  return online ? `${online} here` : r.saved ? 'Empty, saved' : 'Nobody here now';
}

/** Rooms where the code, a nickname or a username has the text in it. */
export function searchRooms(rooms: AdminRoom[], query: string): AdminRoom[] {
  const q = query.trim().toLowerCase();
  return rooms.filter((r) => [r.code, ...r.people.flatMap((p) => [p.name, p.account ?? ''])].some((s) => s.toLowerCase().includes(q)));
}

export function RoomsTab() {
  const { data: rooms, error, reload } = useLoad<AdminRoom[]>('/rooms', POLL_MS);
  const [query, setQuery] = useState('');
  const [opened, open] = useOpened();
  const found = searchRooms(rooms ?? [], query);
  const [shown, more] = useSome(found);
  // Wide screens always have a room next to the list. It stays the same one until another is picked, whatever happens
  // to the list: its buttons are for that room.
  const [picked, pick] = useState<AdminRoom | null>(null);
  if (!picked && rooms?.length) pick(rooms[0]);
  const isPicked = (r: AdminRoom) => r.code === picked?.code && r.openedAt === picked.openedAt;
  const room = rooms?.find(isPicked);
  const back = () => open(null);
  return (
    <div className={`admin-split even ${opened ? 'opened' : ''}`}>
      <Pane
        title="Rooms"
        count={rooms?.length}
        className="split-list"
        actions={<TextInput size="xs" className="admin-search" value={query} onChange={(e) => setQuery(e.currentTarget.value)} placeholder="Code or name" aria-label="Search rooms" leftSection={<IconSearch size={14} />} />}
      >
        {!rooms ? (
          <Waiting error={error} retry={() => void reload()} />
        ) : !rooms.length ? (
          <p className="admin-empty">There are no rooms right now.</p>
        ) : !found.length ? (
          <p className="admin-empty">No room matches.</p>
        ) : (
          <>
            <ul className="admin-list pick" aria-label="Rooms">
              {shown.map((r) => (
                <li key={r.code}>
                  <button
                    type="button"
                    onClick={() => {
                      pick(r);
                      open(r.code);
                    }}
                    aria-current={r === room || undefined}
                  >
                    <span className="room-icon" aria-hidden>
                      {metaOf(r)?.icon ?? '🛋️'}
                    </span>
                    <span className="admin-main">
                      <span className="admin-name">
                        <span className="room-code">{r.code}</span>
                        {r.locked && <IconLock size={14} className="room-lock" role="img" aria-label="Locked" />}
                      </span>
                      <span className="admin-meta">
                        {doing(r)} · {crowd(r)}
                      </span>
                    </span>
                    {inCall(r) > 0 && (
                      <span className="room-call" title={`${inCall(r)} in the call`}>
                        <IconPhone size={14} aria-hidden />
                        {inCall(r)}
                        <span className="admin-sr"> in the call</span>
                      </span>
                    )}
                    <span className="room-age">{formatAge(Date.now() - r.openedAt)}</span>
                  </button>
                </li>
              ))}
            </ul>
            {more}
          </>
        )}
      </Pane>
      {room ? (
        <RoomPane key={`${room.code} ${room.openedAt}`} room={room} reload={reload} onBack={back} />
      ) : (
        picked && (
          <Pane title={`Room ${picked.code}`} className="split-detail" onBack={back}>
            <p className="admin-empty">This room has closed.</p>
          </Pane>
        )
      )}
    </div>
  );
}

/** Like the hosts' own warning (PersonMenu): never more than "may" where the answer could depend on secrets. */
function gameWarning(room: AdminRoom, p: AdminRoomPerson): string {
  const meta = metaOf(room);
  if (!p.playing || !meta || meta.outlivesPlayers) return '';
  return meta.joinMidGame ? 'This may end the current game. ' : 'They’re playing, so this ends the current game. ';
}

function RoomPane({ room, reload, onBack }: { room: AdminRoom; reload: () => Promise<void>; onBack: () => void }) {
  const path = `/admin/rooms/${room.code}`;
  const change = async (action: ReturnType<typeof api>, done: string) => {
    await perform(action, done);
    await reload();
  };
  const remove = async (p: AdminRoomPerson, block: boolean) => {
    const ok = await confirmAction({
      title: block ? `Remove and block ${p.name} from room ${room.code}?` : `Remove ${p.name} from room ${room.code}?`,
      message: `${gameWarning(room, p)}${block ? 'They can’t come back to this room unless a host unblocks them.' : 'They can rejoin with the link.'} People in the room see that an admin did it.`,
      confirmLabel: block ? 'Remove and block' : 'Remove',
      danger: true,
    });
    if (ok) await change(api('POST', `${path}/remove`, { playerId: p.id, block }), `${p.name} is out of room ${room.code}`);
  };
  const endCall = async () => {
    const ok = await confirmAction({ title: `End the call in room ${room.code}?`, message: 'Everyone’s microphone and camera go off. They stay in the room. They can start another one. They see that an admin did it.', confirmLabel: 'End call', danger: true });
    if (ok) await change(api('DELETE', `${path}/call`), `The call in room ${room.code} is over`);
  };
  const close = async () => {
    const ok = await confirmAction({
      title: `Close room ${room.code}?`,
      message: `The room ends for everyone in it${room.game ? ', and its game is gone' : ''}. They see that an admin did it. This can’t be undone.`,
      confirmLabel: 'Close room',
      danger: true,
    });
    if (ok) await change(api('DELETE', path), `Room ${room.code} is closed`);
  };
  return (
    <Pane
      title={`Room ${room.code}`}
      className="split-detail"
      onBack={onBack}
      actions={
        <>
          {inCall(room) > 0 && (
            <Button size="xs" variant="default" leftSection={<IconPhoneOff size={14} />} onClick={() => void endCall()}>
              End call
            </Button>
          )}
          <Button size="xs" variant="default" c="var(--danger)" leftSection={<IconDoorOff size={14} />} onClick={() => void close()}>
            Close room
          </Button>
        </>
      }
    >
      <dl className="room-facts">
        <Fact label="Now" value={doing(room)} />
        <Fact label="Open for" value={formatAge(Date.now() - room.openedAt)} />
        <Fact label="New people" value={room.locked ? 'Locked out' : 'Can join'} />
        <Fact label="In the call" value={callSize(room)} />
      </dl>
      {room.people.length ? (
        <ul className="admin-list" aria-label={`People in room ${room.code}`}>
          {room.people.map((p) => (
            <li key={p.id}>
              <PlayerAvatar name={p.name} color={p.color} size={32} online={p.online} />
              <div className="admin-main">
                <span className="admin-name">
                  <span className="ellipsis">{p.name}</span>
                  {p.role && (
                    <Badge size="xs" variant="light" {...(p.role === 'host' ? { c: 'var(--accent-text)' } : { c: 'var(--text-2)', bg: 'var(--surface-3)' })}>
                      {p.role === 'host' ? 'Host' : 'Co-host'}
                    </Badge>
                  )}
                </span>
                <span className="admin-meta">
                  {!p.online && 'Away · '}
                  {p.account ? `Signed in as ${p.account}` : 'Guest'}
                </span>
              </div>
              {p.camera && (
                <span className="camera-mark" title="Camera on">
                  <IconVideo size={16} role="img" aria-label="Camera on" />
                </span>
              )}
              {p.call && <CallMark state={p.call} />}
              <Menu position="bottom-end" width={208} shadow="md">
                <Menu.Target>
                  <ActionIcon variant="subtle" color="gray" size={32} aria-label={`Options for ${p.name}`}>
                    <IconDots size={18} />
                  </ActionIcon>
                </Menu.Target>
                <Menu.Dropdown>
                  <Menu.Item color="var(--danger)" leftSection={<IconUserMinus size={16} />} onClick={() => void remove(p, false)}>
                    Remove
                  </Menu.Item>
                  <Menu.Item color="var(--danger)" leftSection={<IconBan size={16} />} onClick={() => void remove(p, true)}>
                    Remove and block
                  </Menu.Item>
                </Menu.Dropdown>
              </Menu>
            </li>
          ))}
        </ul>
      ) : (
        <p className="admin-empty">{room.saved ? 'Nobody is here. The game is saved, and goes on when someone comes back.' : 'Nobody is here. The room closes by itself after a while.'}</p>
      )}
    </Pane>
  );
}

const Fact = ({ label, value }: { label: string; value: string }) => (
  <div>
    <dt>{label}</dt>
    <dd>{value}</dd>
  </div>
);

const CALL: Record<AdminCallState, [string, typeof IconMicrophone]> = { on: ['Can talk', IconMicrophone], muted: ['Muted', IconMicrophoneOff], listening: ['Listening', IconHeadphones] };
function CallMark({ state }: { state: AdminCallState }) {
  const [label, Icon] = CALL[state];
  return (
    <span className={`call-mark ${state}`} title={`In the call: ${label.toLowerCase()}`}>
      <Icon size={16} aria-hidden />
      <span>{label}</span>
    </span>
  );
}
