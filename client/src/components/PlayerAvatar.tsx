import { Avatar } from '@mantine/core';
import { VoiceMark } from './call/VoiceMark.tsx';

/** A player's avatar: their first letter on their seat colour (white text, like WatchParty). */
export function PlayerAvatar({
  name,
  color,
  size = 28,
  online,
  className,
  voice,
}: {
  name: string;
  color: string;
  size?: number;
  /** Show the green presence dot (true) or dim the avatar (false). Omit for neither. */
  online?: boolean;
  className?: string;
  /** The player's id: shows how they're doing in the call, if they're in it. */
  voice?: string;
}) {
  return (
    <span className={`pavatar ${online === false ? 'away' : ''} ${className ?? ''}`}>
      <Avatar size={size} radius="50%" color={color} variant="filled" autoContrast={false} styles={{ placeholder: { color: '#fff', fontSize: Math.round(size * 0.42) } }}>
        {(name.trim()[0] ?? '?').toUpperCase()}
      </Avatar>
      {online && <span className="pavatar-dot" aria-hidden />}
      {voice && <VoiceMark id={voice} badge={!online} />}
    </span>
  );
}
