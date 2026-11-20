import type { RoomView } from '../../../shared/protocol.ts';

/** Shared header for 2-player turn-based games: shows both players, their marks, and whose turn it is. */
export function TurnBanner({
  room,
  seats,
  turn,
  marks,
}: {
  room: RoomView;
  seats: string[];
  /** Index into seats of the player to move. */
  turn: number;
  /** Optional per-seat marker (e.g. "✕", "🔴"). */
  marks?: string[];
}) {
  const over = room.status === 'ended';
  return (
    <div className="turn-banner">
      {seats.map((id, i) => {
        const p = room.players.find((x) => x.id === id);
        const active = !over && i === turn;
        return (
          <div key={id} className={`turn-player ${active ? 'active' : ''}`} style={{ ['--pc' as string]: p?.color }}>
            {marks?.[i] && <span className="turn-mark">{marks[i]}</span>}
            <span className="turn-name">
              {p?.name ?? '?'}
              {id === room.you && ' (you)'}
            </span>
            {active && <span className="turn-tag">{id === room.you ? 'Your turn' : 'Their turn'}</span>}
          </div>
        );
      })}
    </div>
  );
}
