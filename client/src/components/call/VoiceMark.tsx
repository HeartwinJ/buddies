import { IconHeadphones, IconMicrophoneOff } from '@tabler/icons-react';
import { useVoice } from '../../call/store.ts';
import './call.css';

/**
 * How someone is doing in the call, drawn over their avatar: a ring while they speak, a mark when they're muted or only
 * listening. Goes inside any round element that is positioned; takes no space, so nothing moves.
 */
export function VoiceMark({ id, badge = true }: { id: string; badge?: boolean }) {
  const voice = useVoice(id);
  if (voice === 'speaking') return <span className="voice-ring" aria-hidden />;
  if (!badge || !voice || voice === 'quiet') return null;
  const Icon = voice === 'muted' ? IconMicrophoneOff : IconHeadphones;
  return (
    <span className={`voice-badge ${voice}`} role="img" aria-label={voice === 'muted' ? 'Muted' : 'Listening'}>
      <Icon />
    </span>
  );
}
