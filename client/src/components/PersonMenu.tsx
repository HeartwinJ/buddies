import type { ReactElement } from 'react';
import { ActionIcon, Menu } from '@mantine/core';
import { IconBan, IconCrown, IconDots, IconMessage, IconMessageOff, IconMicrophoneOff, IconPhoneOff, IconShield, IconShieldOff, IconUserMinus, IconVideoOff } from '@tabler/icons-react';
import type { Ack, PlayerPublic, RoomView } from '../../../shared/protocol.ts';
import { GAME_BY_ID } from '../../../shared/games/registry.ts';
import { canModerate, isCoHost } from '../../../shared/roles.ts';
import { muteMember, removeFromCall, turnCameraOff, useCallFact, useVoice } from '../call/store.ts';
import { kick, makeHost, muteChat, setCoHost } from '../net.ts';
import { toast } from '../ui.ts';
import { confirmAction } from './Confirm.tsx';

/** Run a host action, showing the server's reason if it refuses. */
export async function attempt(action: Promise<Ack>) {
  const r = await action;
  if (!r.ok) toast(r.error);
}

/**
 * What removing someone does to the running game, from public facts only: whether a particular player's exit decides
 * a game can depend on secrets (say, who is the last Shade), so for games that go on without a leaver this never
 * says more than "may".
 */
export function removalWarning(room: RoomView, id: string): string {
  if (room.status !== 'playing' || !room.game?.seats.includes(id)) return '';
  const meta = GAME_BY_ID[room.game.id]?.meta;
  if (meta?.outlivesPlayers) return '';
  return meta && !meta.joinMidGame ? 'They’re playing, so this ends the current game. ' : 'This may end the current game. ';
}

async function remove(room: RoomView, p: PlayerPublic, block: boolean) {
  const ok = await confirmAction({
    title: block ? `Remove and block ${p.name}?` : `Remove ${p.name}?`,
    message:
      removalWarning(room, p.id) +
      (block ? 'They’ll be taken out of the room and can’t come back unless you unblock them.' : 'They’ll be taken out of the room. They can rejoin with the link.'),
    confirmLabel: block ? 'Remove and block' : 'Remove',
    danger: true,
  });
  if (ok) await attempt(kick(p.id, block));
}

async function handOver(p: PlayerPublic) {
  const ok = await confirmAction({ title: `Make ${p.name} the host?`, message: 'They’ll take over the room and you’ll become a co-host.', confirmLabel: 'Make host' });
  if (ok) await attempt(makeHost(p.id));
}

/**
 * What you can do about someone. Opens from the ⋯ on their row in the People tab, or from `target`. Renders only when
 * you may act on them.
 */
export function PersonMenu({ room, person: p, target }: { room: RoomView; person: PlayerPublic; target?: ReactElement }) {
  const voice = useVoice(p.id);
  const camera = useCallFact((s) => s.view.members.some((m) => m.id === p.id && m.cam !== null));
  if (!canModerate(room, room.you, p.id)) return null;
  const isHost = room.you === room.hostId;
  const coHost = isCoHost(room, p.id);
  const muted = !!room.manage?.muted.includes(p.id);
  // Fixed: an absolute dropdown can widen a phone's page for a frame, which moves the drawer (and this button) and
  // leaves the two chasing each other.
  return (
    <Menu position="bottom-end" width={208} shadow="md" floatingStrategy="fixed">
      <Menu.Target>
        {target ?? (
          <ActionIcon variant="subtle" color="gray" size={32} className="person-menu" aria-label={`Options for ${p.name}`}>
            <IconDots size={18} />
          </ActionIcon>
        )}
      </Menu.Target>
      <Menu.Dropdown>
        {voice && (
          <>
            <Menu.Label>{p.name} in the call</Menu.Label>
            {voice !== 'listening' && (
              // Nobody can unmute someone else.
              <Menu.Item leftSection={<IconMicrophoneOff size={16} />} disabled={voice === 'muted'} onClick={() => void muteMember(p.id)}>
                {voice === 'muted' ? 'Muted' : 'Mute'}
              </Menu.Item>
            )}
            {/* Nor turn on their camera. */}
            <Menu.Item leftSection={<IconVideoOff size={16} />} disabled={!camera} onClick={() => void turnCameraOff(p.id)}>
              Turn camera off
            </Menu.Item>
            <Menu.Item color="var(--danger)" leftSection={<IconPhoneOff size={16} />} onClick={() => void removeFromCall(p.id)}>
              Remove from call
            </Menu.Item>
            <Menu.Divider />
            <Menu.Label>In the room</Menu.Label>
          </>
        )}
        {isHost && (
          <>
            {p.connected && (
              <Menu.Item leftSection={<IconCrown size={16} />} onClick={() => void handOver(p)}>
                Make host
              </Menu.Item>
            )}
            <Menu.Item leftSection={coHost ? <IconShieldOff size={16} /> : <IconShield size={16} />} onClick={() => void attempt(setCoHost(p.id, !coHost))}>
              {coHost ? 'Remove as co-host' : 'Make co-host'}
            </Menu.Item>
            <Menu.Divider />
          </>
        )}
        <Menu.Item leftSection={muted ? <IconMessage size={16} /> : <IconMessageOff size={16} />} onClick={() => void attempt(muteChat(p.id, !muted))}>
          {muted ? 'Unmute chat' : 'Mute chat'}
        </Menu.Item>
        <Menu.Divider />
        <Menu.Item color="var(--danger)" leftSection={<IconUserMinus size={16} />} onClick={() => void remove(room, p, false)}>
          Remove
        </Menu.Item>
        <Menu.Item color="var(--danger)" leftSection={<IconBan size={16} />} onClick={() => void remove(room, p, true)}>
          Remove and block
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
}
