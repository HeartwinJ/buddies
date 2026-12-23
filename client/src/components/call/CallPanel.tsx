import { useEffect, useRef, useState } from 'react';
import { ActionIcon, Button, NativeSelect, Switch } from '@mantine/core';
import { IconHeadphones, IconHeadset, IconX } from '@tabler/icons-react';
import { CALL_MAX } from '../../../../shared/calls.ts';
import type { RoomView } from '../../../../shared/protocol.ts';
import { closePanel, joinFromPanel, micLevel, pickMic, retryMic, setJoinMuted, setPtt, silent, useCall } from '../../call/store.ts';
import { MIC_TROUBLE } from '../../call/mic.ts';
import { meterLevel } from '../../call/speaking.ts';
import { MuteAll } from './people.tsx';
import './call.css';

/** Before joining: pick and test the microphone. While in the call: the same, as settings. */
export function CallPanel({ room }: { room: RoomView }) {
  const s = useCall();
  const panel = useRef<HTMLElement>(null);
  useEffect(() => panel.current?.focus({ preventScroll: true }), []);
  const inCall = s.phase === 'in';
  const n = s.view.members.length;
  const full = !inCall && n >= CALL_MAX;
  const trouble = s.micTrouble && MIC_TROUBLE[s.micTrouble];
  const joining = s.phase === 'joining';
  const title = inCall ? 'Call settings' : n ? 'Join the call' : 'Start a call';
  return (
    <aside className="call-panel-side" ref={panel} tabIndex={-1} aria-label={title} onKeyDown={(e) => e.key === 'Escape' && closePanel()}>
      <div className="call-panel-head">
        <strong>{title}</strong>
        <ActionIcon variant="subtle" color="gray" size={28} onClick={closePanel} aria-label="Close">
          <IconX size={16} />
        </ActionIcon>
      </div>
      <div className="call-panel-body">
        {trouble ? (
          <div className="call-mic-trouble" role="alert">
            <strong>{trouble.title}</strong>
            <p>{trouble.hint}</p>
            {s.micTrouble !== 'insecure' && (
              <Button variant="default" size="xs" onClick={() => void retryMic()}>
                Try again
              </Button>
            )}
          </div>
        ) : (
          <>
            <NativeSelect
              label="Microphone"
              value={s.micId ?? ''}
              data={s.mics.length ? s.mics : [{ value: '', label: 'Waiting for your browser…' }]}
              disabled={!s.mics.length}
              onChange={(e) => void pickMic(e.currentTarget.value)}
            />
            <Level hint={inCall && silent(s) ? 'You’re muted' : 'Say something to test'} />
          </>
        )}
        {!inCall && !s.ptt && !trouble && <Switch label="Join muted" checked={s.muted} onChange={(e) => setJoinMuted(e.currentTarget.checked)} />}
        <Switch label="Push to talk" description="Stay muted, except while holding T or the microphone button." checked={s.ptt} onChange={(e) => setPtt(e.currentTarget.checked)} />
        {inCall && room.manage && (
          <div className="call-panel-host">
            <MuteAll room={room} wide />
          </div>
        )}
        <p className="call-tip">
          <IconHeadphones size={16} aria-hidden />
          Headphones recommended, so game sounds don’t echo into the call.
        </p>
      </div>
      <div className="call-panel-foot">
        {inCall ? (
          <Button variant="default" fullWidth size="md" onClick={closePanel}>
            Done
          </Button>
        ) : (
          <Button
            fullWidth
            size="md"
            loading={joining}
            // Until the browser has said yes or no to the microphone.
            disabled={!s.online || full || (!trouble && !s.mics.length)}
            leftSection={trouble ? <IconHeadphones size={16} /> : <IconHeadset size={16} />}
            onClick={() => void joinFromPanel(!trouble)}
          >
            {full ? `Call is full (${CALL_MAX})` : trouble ? 'Join without a microphone' : n ? `Join ${n} ${n === 1 ? 'person' : 'people'}` : 'Start call'}
          </Button>
        )}
      </div>
    </aside>
  );
}

const BARS = 24;

function Level({ hint }: { hint: string }) {
  const [lit, setLit] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setLit(Math.round(meterLevel(micLevel()) * BARS)), 60);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="call-level">
      <span>Mic level</span>
      <span>{hint}</span>
      <div aria-hidden>
        {Array.from({ length: BARS }, (_, i) => (
          <i key={i} className={i < lit ? 'on' : ''} />
        ))}
      </div>
    </div>
  );
}
