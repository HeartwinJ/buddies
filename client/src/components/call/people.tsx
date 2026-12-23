import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ActionIcon, Button, Tooltip, UnstyledButton } from '@mantine/core';
import { IconHeadphones, IconMicrophoneOff, IconSettings } from '@tabler/icons-react';
import { CALL_MAX, type CallMember } from '../../../../shared/calls.ts';
import type { PlayerPublic, RoomView } from '../../../../shared/protocol.ts';
import { canModerate } from '../../../../shared/roles.ts';
import { closePanel, muteAll, openPanel, useAnySpeaking, useCall, useMembers, voiceOf } from '../../call/store.ts';
import { SignInDialog } from '../account/SignInDialog.tsx';
import { PersonMenu } from '../PersonMenu.tsx';
import { PlayerAvatar } from '../PlayerAvatar.tsx';
import './call.css';

const VOICE_TEXT = { listening: 'listening', muted: 'muted', speaking: 'in the call', quiet: 'in the call' };

/** Everyone in the call, with their name and colour. */
function useCallers(room: RoomView): { m: CallMember; p: PlayerPublic; label: string }[] {
  return useMembers().flatMap((m) => {
    const p = room.players.find((x) => x.id === m.id);
    return p ? [{ m, p, label: `${p.id === room.you ? 'You' : p.name}, ${VOICE_TEXT[voiceOf(m)]}` }] : [];
  });
}

/** Someone's avatar in the call. With `menu`, hosts can click it for what they may do about them. */
function Caller({ room, p, label, size, menu }: { room: RoomView; p: PlayerPublic; label: string; size: number; menu?: boolean }) {
  const face = <PlayerAvatar name={p.name} color={p.color} size={size} voice={p.id} />;
  if (menu && room.manage && canModerate(room, room.you, p.id)) {
    return (
      <PersonMenu
        room={room}
        person={p}
        target={
          <UnstyledButton className="call-face" title={label} aria-label={`Options for ${label}`}>
            {face}
          </UnstyledButton>
        }
      />
    );
  }
  return (
    <span className="call-face" title={label}>
      {face}
    </span>
  );
}

/** Avatars in one line; those that don't fit become a "+3", which lights up when one of them speaks. */
export function AvatarRow({ room, max, size, menu }: { room: RoomView; max: number; size: number; menu?: boolean }) {
  const callers = useCallers(room);
  const shown = callers.length > max ? callers.slice(0, max - 1) : callers;
  return (
    <div className="call-row">
      {shown.map(({ p, label }) => (
        <Caller key={p.id} room={room} p={p} label={label} size={size} menu={menu} />
      ))}
      {shown.length < callers.length && <More people={callers.slice(shown.length).map((c) => c.p)} size={size} />}
    </div>
  );
}

export function More({ people, size, className = '' }: { people: PlayerPublic[]; size: number; className?: string }) {
  const speaking = useAnySpeaking(people.map((p) => p.id));
  return (
    <span className={`pavatar ${className}`} title={people.map((p) => p.name).join(', ')}>
      <span className="call-more" style={{ width: size, height: size }}>
        +{people.length}
      </span>
      {speaking && <span className="voice-ring" aria-hidden />}
    </span>
  );
}

/** The call at the top of the side panel: who's in it, whether you are or not. */
export function CallSection({ room, inGrid }: { room: RoomView; inGrid: boolean }) {
  const s = useCall();
  const [signIn, setSignIn] = useState(false);
  const n = s.view.members.length;
  if (!s.available || !n) return null;
  const inCall = s.phase === 'in';
  return (
    <section className="call-section" aria-label="Call">
      <div className="call-head">
        <strong>Call</strong>
        <span className={`call-n ${s.trouble ? 'trouble' : ''}`} title={s.trouble ?? undefined}>
          {s.trouble ? 'Reconnecting…' : `${n} of ${CALL_MAX}`}
        </span>
        <span className="spacer" />
        {room.manage && <MuteAll room={room} />}
        {inCall && s.canTalk && (
          <Tooltip label="Call settings" withArrow>
            <ActionIcon variant="subtle" color="gray" size={28} onClick={() => (s.panel ? closePanel() : void openPanel())} aria-label="Call settings">
              <IconSettings size={16} />
            </ActionIcon>
          </Tooltip>
        )}
      </div>
      {inGrid ? <div className="call-row muted small">Everyone is in the large grid</div> : <AvatarRow room={room} max={9} size={28} menu />}
      {!s.canTalk && (
        <div className="call-guest">
          <span>{s.view.guests ? 'Guests can listen. Sign in to talk.' : 'Only people with an account can join.'}</span>
          <Button variant="default" size="xs" onClick={() => setSignIn(true)}>
            Sign in{s.view.guests ? ' to talk' : ''}
          </Button>
          <SignInDialog opened={signIn} onClose={() => setSignIn(false)} />
        </div>
      )}
    </section>
  );
}

/** Mutes whoever you may act on. There's nothing to do when they all are already. */
export function MuteAll({ room, wide }: { room: RoomView; wide?: boolean }) {
  const some = useMembers().some((m) => !m.listening && !m.muted && canModerate(room, room.you, m.id));
  return (
    <Button variant="default" size={wide ? 'sm' : 'xs'} fullWidth={wide} className={wide ? '' : 'call-small'} disabled={!some} onClick={() => void muteAll()}>
      {wide ? 'Mute everyone' : 'Mute all'}
    </Button>
  );
}

/** In place of the collapsed side panel while you're in the call. */
export function CallRail({ room }: { room: RoomView }) {
  const callers = useCallers(room);
  return (
    <aside className="call-rail" aria-label="Call">
      {callers.map(({ p, label }) => (
        <Caller key={p.id} room={room} p={p} label={label} size={28} menu />
      ))}
    </aside>
  );
}

/** The biggest tiles for `n` people in a space, no wider than 16:9 and no taller than square. */
export function fitTiles(n: number, width: number, height: number, gap = 8): { w: number; h: number } {
  let best = { w: 0, h: 0 };
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    let w = (width - gap * (cols - 1)) / cols;
    let h = (height - gap * (rows - 1)) / rows;
    w = Math.min(w, (h * 16) / 9);
    h = Math.min(h, w);
    if (w * h > best.w * best.h + 1) best = { w: Math.floor(w * 10) / 10, h: Math.floor(h) };
  }
  return best;
}

/** The lobby's large grid: everyone in the call, as big as fits. */
export function CallGrid({ room }: { room: RoomView }) {
  const callers = useCallers(room);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const { w, h } = fitTiles(callers.length, size.width, size.height);
  // On small tiles, make room for the name under the face.
  const under = h < 120 ? 22 : 0;
  const face = Math.round(Math.max(26, Math.min(h * 0.36, 96)));
  return (
    <div className="call-grid" ref={box}>
      <ul style={{ ['--w' as string]: `${w}px`, ['--h' as string]: `${h}px`, ['--under' as string]: `${under}px` }}>
        {callers.map(({ m, p, label }) => {
          const voice = voiceOf(m);
          const inside: ReactNode = (
            <>
              <PlayerAvatar name={p.name} color={p.color} size={face} />
              <span className="call-name">
                {voice === 'muted' && <IconMicrophoneOff size={12} className="off" aria-hidden />}
                {voice === 'listening' && <IconHeadphones size={12} aria-hidden />}
                <span className="ellipsis">{p.id === room.you ? 'You' : p.name}</span>
              </span>
            </>
          );
          const cls = `call-tile ${voice === 'speaking' ? 'speaking' : ''}`;
          return (
            <li key={p.id} title={label}>
              {room.manage && canModerate(room, room.you, p.id) ? (
                <PersonMenu
                  room={room}
                  person={p}
                  target={
                    <UnstyledButton className={cls} aria-label={`Options for ${label}`}>
                      {inside}
                    </UnstyledButton>
                  }
                />
              ) : (
                <div className={cls}>{inside}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
