import { useEffect, useRef, useState } from 'react';
import { ActionIcon, Button, NativeSelect, Switch } from '@mantine/core';
import { IconHeadphones, IconHeadset, IconVideo, IconVideoOff, IconX } from '@tabler/icons-react';
import { CALL_MAX, CAMERA_MAX } from '../../../../shared/calls.ts';
import type { RoomView } from '../../../../shared/protocol.ts';
import { camerasFull, closePanel, joinFromPanel, micLevel, pickCamera, pickMic, retryMic, setJoinMuted, setPtt, silent, toggleCamera, useCall } from '../../call/store.ts';
import { CAM_TROUBLE } from '../../call/camera.ts';
import { MIC_TROUBLE } from '../../call/mic.ts';
import { meterLevel } from '../../call/speaking.ts';
import { PlayerAvatar } from '../PlayerAvatar.tsx';
import { CameraPicture } from './CameraPicture.tsx';
import { MuteAll } from './people.tsx';
import './call.css';

/** Before joining: pick and test the camera and the microphone. While in the call: the same, as settings. */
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
        <Preview room={room} />
        <NativeSelect
          label="Camera"
          value={s.cams.some((c) => c.value === s.camId) ? s.camId! : ''}
          data={[...(s.cams.some((c) => c.value === s.camId) ? [] : [{ value: '', label: 'Default camera' }]), ...s.cams]}
          disabled={!s.cams.length}
          onChange={(e) => pickCamera(e.currentTarget.value)}
        />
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

/** Your camera as you'd see yourself in a mirror. Always off until you turn it on. */
function Preview({ room }: { room: RoomView }) {
  const s = useCall();
  const me = room.players.find((p) => p.id === room.you)!;
  const trouble = s.camTrouble && CAM_TROUBLE[s.camTrouble];
  const off = s.camera === 'off';
  const full = camerasFull(s);
  const Icon = off ? IconVideo : IconVideoOff;
  return (
    <div className="call-preview">
      {trouble ? (
        <div role="alert">
          <strong>{trouble.title}</strong>
          <span>{trouble.hint}</span>
        </div>
      ) : (
        <div>
          <PlayerAvatar name={me.name} color={me.color} size={56} />
          <span>{off ? 'Your camera is off' : 'Starting your camera…'}</span>
        </div>
      )}
      {!off && <CameraPicture id={room.you} own />}
      <Button variant="default" fullWidth disabled={full} leftSection={<Icon size={16} />} onClick={toggleCamera}>
        {full ? `${CAMERA_MAX} cameras are already on` : off ? 'Turn camera on' : 'Turn camera off'}
      </Button>
    </div>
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
