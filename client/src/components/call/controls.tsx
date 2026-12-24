import { useEffect, useRef, useState } from 'react';
import { ActionIcon, Button, Indicator, Loader, Tooltip, UnstyledButton } from '@mantine/core';
import { IconHeadphones, IconHeadset, IconMicrophone, IconMicrophoneOff, IconPhoneOff } from '@tabler/icons-react';
import { CALL_MAX } from '../../../../shared/calls.ts';
import type { RoomView } from '../../../../shared/protocol.ts';
import { closePanel, hold, isThrough, leaveCall, openPanel, silent, startJoining, startTalking, toggleMute, useCall, type CallState } from '../../call/store.ts';
import { fromTextField } from '../../games/arcade.tsx';
import { SignInDialog } from '../account/SignInDialog.tsx';
import { AvatarRow } from './people.tsx';
import './call.css';

/** What the one button for getting into the call says and does. */
function entry(s: CallState): { label: string; count?: number; disabled?: boolean; signIn?: boolean; soft?: boolean } {
  const n = s.view.members.length;
  if (!s.online) return { label: 'Reconnecting…', disabled: true };
  if (!s.view.on) return { label: 'Calls off', disabled: true };
  if (!s.canTalk && !s.view.guests) return { label: 'Sign in to join', signIn: true };
  if (n >= CALL_MAX) return { label: 'Call full', count: n, disabled: true };
  if (!n) return s.canTalk ? { label: 'Start call' } : { label: 'No call yet', disabled: true };
  return { label: s.canTalk ? 'Join call' : 'Listen in', count: n, soft: true };
}

const press = (signIn: () => void, s: CallState) => (entry(s).signIn ? signIn() : s.panel ? closePanel() : startJoining());

/** The call's controls on wide screens: one button to get in, or the microphone and the way out. The same size always. */
export function CallSlot() {
  const s = useCall();
  const [signIn, setSignIn] = useState(false);
  if (!s.available) return null;
  if (s.phase === 'in') {
    return (
      <div className="call-slot" role="group" aria-label="Call">
        {s.canTalk ? (
          <MicButton s={s} wide />
        ) : (
          <span className="call-btn wide listening">
            <IconHeadphones size={14} aria-hidden />
            Listening
          </span>
        )}
        <LeaveButton />
      </div>
    );
  }
  const { label, count, disabled, soft } = entry(s);
  const Icon = s.canTalk ? IconHeadset : IconHeadphones;
  return (
    <div className="call-slot">
      <Button
        variant="default"
        className={`call-join ${soft ? 'soft' : ''}`}
        disabled={disabled}
        loading={s.phase === 'joining'}
        aria-pressed={s.panel}
        leftSection={<Icon size={16} />}
        onClick={() => press(() => setSignIn(true), s)}
      >
        {label}
        {!!count && <span className="call-count">{count}</span>}
      </Button>
      <SignInDialog opened={signIn} onClose={() => setSignIn(false)} />
    </div>
  );
}

/** Mute and unmute; or hold it to talk, with push-to-talk on; or get a microphone, if you're listening. */
function MicButton({ s, wide = false }: { s: CallState; wide?: boolean }) {
  const off = silent(s);
  const press = useHold();
  const [label, hint] = !s.talks
    ? ['Talk', 'Turn on your microphone']
    : s.ptt
      ? [s.holding ? 'Talking' : 'Hold', 'Hold to talk (T)']
      : off
        ? ['Unmute', 'Unmute (M)']
        : ['Mute', 'Mute (M)'];
  const connecting = s.talks && !off && !isThrough(s);
  const ptt = s.talks && s.ptt;
  const Icon = s.talks && off ? IconMicrophoneOff : IconMicrophone;
  return (
    <Tooltip label={connecting ? 'Connecting your microphone…' : hint} withArrow>
      <UnstyledButton
        className={`call-btn ${wide ? 'wide' : ''} ${s.talks && off && !s.ptt ? 'off' : ''} ${s.holding ? 'live' : ''}`}
        aria-label={ptt ? 'Hold to talk' : hint.replace(' (M)', '')}
        aria-pressed={ptt ? s.holding : undefined}
        onClick={ptt ? undefined : () => (s.talks ? toggleMute() : void startTalking())}
        {...(ptt && {
          onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
            // Keep it while the finger slides off the button.
            e.currentTarget.setPointerCapture?.(e.pointerId);
            press();
          },
          onKeyDown: (e: React.KeyboardEvent) => isPress(e) && !e.repeat && press(),
          onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
        })}
      >
        {connecting ? <Loader size={18} color="currentColor" /> : <Icon size={18} aria-hidden />}
        {wide && label}
      </UnstyledButton>
    </Tooltip>
  );
}
const isPress = (e: { key: string }) => e.key === ' ' || e.key === 'Enter';

/**
 * Talk until the button or key is let go, wherever the pointer or the focus has gone by then, or until the button is
 * taken off the page. (The store lets go when the page loses focus or is hidden.)
 */
function useHold(): () => void {
  const release = useRef<(() => void) | null>(null);
  useEffect(() => () => release.current?.(), []);
  return () => {
    release.current?.();
    const up = (e: Event) => (!(e instanceof KeyboardEvent) || isPress(e)) && release.current?.();
    const events = ['pointerup', 'pointercancel', 'keyup'];
    for (const ev of events) window.addEventListener(ev, up, true);
    release.current = () => {
      release.current = null;
      for (const ev of events) window.removeEventListener(ev, up, true);
      hold(false);
    };
    hold(true);
  };
}

function LeaveButton() {
  return (
    <Tooltip label="Leave call" withArrow>
      <UnstyledButton className="call-btn end" onClick={leaveCall} aria-label="Leave call">
        <IconPhoneOff size={18} aria-hidden />
      </UnstyledButton>
    </Tooltip>
  );
}

/** Phones, in the top bar: get into the call, or open its settings while you're in it. */
export function PhoneCallButton() {
  const s = useCall();
  const [signIn, setSignIn] = useState(false);
  if (!s.available) return null;
  const n = s.view.members.length;
  const inCall = s.phase === 'in';
  const { label, disabled } = entry(s);
  const Icon = s.canTalk ? IconHeadset : IconHeadphones;
  const name = inCall ? 'Call settings' : label;
  return (
    <>
      <Indicator disabled={!n} label={n} size={16} offset={4} color="var(--accent)" className="panel-toggle-wrap">
        <ActionIcon
          variant={n && !(disabled && !inCall) ? 'light' : 'subtle'}
          color={n && !(disabled && !inCall) ? undefined : 'gray'}
          size={36}
          className="call-phone"
          loading={s.phase === 'joining'}
          disabled={inCall ? !s.canTalk : disabled}
          aria-label={n ? `${name}, ${n} in the call` : name}
          aria-pressed={s.panel}
          onClick={() => (!inCall ? press(() => setSignIn(true), s) : s.panel ? closePanel() : void openPanel())}
        >
          <Icon size={20} />
        </ActionIcon>
      </Indicator>
      <SignInDialog opened={signIn} onClose={() => setSignIn(false)} />
    </>
  );
}

/** Phones, while in the call: who's there and your controls, under the top bar (or above the game in full screen). */
export function PhoneCallBar({ room }: { room: RoomView }) {
  const s = useCall();
  const [signIn, setSignIn] = useState(false);
  return (
    <section className="call-bar" aria-label="Call">
      <AvatarRow room={room} max={5} size={24} />
      <span className="call-trouble">{s.trouble && 'Reconnecting…'}</span>
      {s.canTalk ? (
        <MicButton s={s} />
      ) : (
        <Button variant="default" size="xs" className="call-signin" onClick={() => setSignIn(true)}>
          Sign in to talk
        </Button>
      )}
      <LeaveButton />
      <SignInDialog opened={signIn} onClose={() => setSignIn(false)} />
    </section>
  );
}

/** M mutes, T is held for push-to-talk. Not while typing, in a dialog or menu, or together with another key. */
export function CallKeys() {
  const s = useCall();
  const latest = useRef(s);
  latest.current = s;
  useEffect(() => {
    const elsewhere = (e: KeyboardEvent) =>
      e.ctrlKey || e.metaKey || e.altKey || fromTextField(e) || !!document.querySelector('[data-portal] :is([role="menu"], [role="dialog"])');
    const down = (e: KeyboardEvent) => {
      const { phase, talks, ptt } = latest.current;
      if (phase !== 'in' || !talks || e.repeat || elsewhere(e)) return;
      const key = e.key.toLowerCase();
      if (key === 'm' && !ptt) toggleMute();
      if (key === 't') hold(true);
    };
    // Letting go counts wherever the focus has gone meanwhile.
    const up = (e: KeyboardEvent) => e.key.toLowerCase() === 't' && hold(false);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      hold(false);
    };
  }, []);
  return null;
}
