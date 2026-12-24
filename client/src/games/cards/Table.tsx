/** Table furniture shared by the card games: player seats around the table and a short action log. */
import type { ReactNode } from 'react';
import type { RoomView } from '../../../../shared/protocol.ts';
import { VoiceMark } from '../../components/call/VoiceMark.tsx';
import './table.css';

export function Seat({
  room,
  id,
  active,
  selected,
  out,
  onClick,
  disabled,
  tag,
  children,
}: {
  room: RoomView;
  id: string;
  /** Their turn. */
  active?: boolean;
  /** Picked as a target. */
  selected?: boolean;
  /** Folded / finished / no cards: shown faded. */
  out?: boolean;
  onClick?: () => void;
  disabled?: boolean;
  /** Small label under the name (role, status…). */
  tag?: ReactNode;
  children?: ReactNode;
}) {
  const p = room.players.find((x) => x.id === id);
  const name = p?.name ?? '?';
  const cls = `ct-seat${active ? ' active' : ''}${selected ? ' sel' : ''}${out ? ' out' : ''}${p && !p.connected ? ' away' : ''}${onClick ? ' clickable' : ''}`;
  const body = (
    <>
      <span className="ct-av" aria-hidden>
        {(name.trim()[0] ?? '?').toUpperCase()}
        <VoiceMark id={id} />
      </span>
      <span className="ct-seat-main">
        <span className="ct-name">
          {name}
          {id === room.you && <span className="ct-you"> (you)</span>}
        </span>
        {tag && <span className="ct-tag">{tag}</span>}
      </span>
      {children && <span className="ct-seat-extra">{children}</span>}
    </>
  );
  const style = { ['--pc' as string]: p?.color ?? '#888' };
  if (onClick) {
    return (
      <button type="button" className={cls} style={style} onClick={onClick} disabled={disabled} aria-pressed={selected}>
        {body}
      </button>
    );
  }
  return (
    <div className={cls} style={style}>
      {body}
    </div>
  );
}

/** Most recent entries last; shows the last `max`. */
export function TableLog({ lines, max = 4 }: { lines: { key: string | number; text: ReactNode }[]; max?: number }) {
  const shown = lines.slice(-max);
  return (
    <ol className="ct-log" aria-live="polite">
      {shown.map((l, i) => (
        <li key={l.key} className={i === shown.length - 1 ? 'latest' : ''}>
          {l.text}
        </li>
      ))}
    </ol>
  );
}

/** One-line status / prompt above the hand. */
export function Prompt({ children, mine }: { children: ReactNode; mine?: boolean }) {
  return <div className={`ct-prompt${mine ? ' mine' : ''}`}>{children}</div>;
}
