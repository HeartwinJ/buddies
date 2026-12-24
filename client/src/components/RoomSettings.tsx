import { useEffect, useState } from 'react';
import { ActionIcon, Button, Modal, SegmentedControl, Switch, Tooltip } from '@mantine/core';
import { IconSettings } from '@tabler/icons-react';
import type { PersonRef, RoomView } from '../../../shared/protocol.ts';
import type { ChatMode } from '../../../shared/roles.ts';
import { useCallFact } from '../call/store.ts';
import { closeRoom, kick, setCoHost, unblock, updateRoom } from '../net.ts';
import { confirmAction } from './Confirm.tsx';
import { attempt } from './PersonMenu.tsx';

/** Top-bar button + panel with the room's settings, for the host and co-hosts (whoever gets `room.manage`). */
export function RoomSettings({ room }: { room: RoomView }) {
  const [opened, setOpened] = useState(false);
  const hasCalls = useCallFact((s) => s.available);
  const calls = useCallFact((s) => s.view.on);
  const callGuests = useCallFact((s) => s.view.guests);
  // Escape in the confirm dialog on top must not close this panel too.
  const [confirming, setConfirming] = useState(false);
  // Losing the role closes the panel for good, so it isn't open again if you get the role back.
  const manages = !!room.manage;
  useEffect(() => {
    if (!manages) setOpened(false);
  }, [manages]);
  if (!room.manage) return null;
  const { blocked, awayCoHosts = [] } = room.manage;

  const confirm = async (opts: Parameters<typeof confirmAction>[0]) => {
    setConfirming(true);
    const ok = await confirmAction({ ...opts, danger: true });
    setConfirming(false);
    return ok;
  };

  const close = async () => {
    const ok = await confirm({ title: 'Close this room?', message: 'The room ends for everyone, including any game in progress. This can’t be undone.', confirmLabel: 'Close room' });
    if (ok) await attempt(closeRoom());
  };
  const block = async (p: PersonRef) => {
    const ok = await confirm({ title: `Block ${p.name}?`, message: 'They’ll stop being a co-host and can’t come back unless you unblock them.', confirmLabel: 'Block' });
    if (ok) await attempt(kick(p.id, true));
  };

  return (
    <>
      <Tooltip label="Room settings" withArrow>
        <ActionIcon variant="subtle" color="gray" size={36} onClick={() => setOpened(true)} aria-label="Room settings">
          <IconSettings size={20} />
        </ActionIcon>
      </Tooltip>
      <Modal opened={opened} onClose={() => setOpened(false)} title="Room settings" centered radius="xl" size="md" zIndex={300} closeOnEscape={!confirming}>
        <div className="room-settings">
          <div className="rs-row">
            <div className="rs-text">
              <strong id="rs-lock">Lock room</strong>
              <p>Nobody new can join. People already in the room can still come back.</p>
            </div>
            <Switch checked={room.locked} onChange={(e) => void attempt(updateRoom({ locked: e.currentTarget.checked }))} aria-labelledby="rs-lock" />
          </div>
          <div className="rs-row rs-chat">
            <div className="rs-text">
              <strong id="rs-chat">Who can chat</strong>
              <p>“Hosts only” means the host and co-hosts.</p>
            </div>
            <SegmentedControl
              value={room.chatMode}
              onChange={(v) => void attempt(updateRoom({ chatMode: v as ChatMode }))}
              data={[
                { value: 'everyone', label: 'Everyone' },
                { value: 'hosts', label: 'Hosts only' },
              ]}
              aria-labelledby="rs-chat"
            />
          </div>
          {hasCalls && (
            <>
              <div className="rs-row">
                <div className="rs-text">
                  <strong id="rs-calls">Voice calls</strong>
                  <p>Turning them off ends the call for everyone.</p>
                </div>
                <Switch checked={calls} onChange={(e) => void attempt(updateRoom({ calls: e.currentTarget.checked }))} aria-labelledby="rs-calls" />
              </div>
              <div className="rs-row">
                <div className="rs-text">
                  <strong id="rs-guests">Guests can listen</strong>
                  <p>Only people with an account can talk.</p>
                </div>
                <Switch checked={callGuests} disabled={!calls} onChange={(e) => void attempt(updateRoom({ callGuests: e.currentTarget.checked }))} aria-labelledby="rs-guests" />
              </div>
            </>
          )}
          {awayCoHosts.length > 0 && (
            <div className="rs-block">
              <strong id="rs-away">Co-hosts who are away</strong>
              <p>They’re still co-hosts when they come back.</p>
              <ul aria-labelledby="rs-away">
                {awayCoHosts.map((p) => (
                  <li key={p.id}>
                    <span className="pname-text">{p.name}</span>
                    <span className="rs-actions">
                      <Button size="xs" variant="default" onClick={() => void attempt(setCoHost(p.id, false))} aria-label={`Remove ${p.name} as co-host`}>
                        Remove role
                      </Button>
                      <Button size="xs" variant="default" onClick={() => void block(p)} aria-label={`Block ${p.name}`}>
                        Block
                      </Button>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="rs-block">
            <strong id="rs-blocked">Blocked people</strong>
            {blocked.length === 0 ? (
              <p>Nobody is blocked.</p>
            ) : (
              <ul aria-labelledby="rs-blocked">
                {blocked.map((b) => (
                  <li key={b.id}>
                    <span className="pname-text">{b.name}</span>
                    <Button size="xs" variant="default" onClick={() => void attempt(unblock(b.id))} aria-label={`Unblock ${b.name}`}>
                      Unblock
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="rs-row">
            <div className="rs-text">
              <strong>Close room</strong>
              <p>Ends the room for everyone.</p>
            </div>
            <Button variant="outline" color="var(--danger)" onClick={() => void close()}>
              Close room
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
