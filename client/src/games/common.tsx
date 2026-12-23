import { useEffect, useRef, useState } from 'react';
import type { RoomView } from '../../../shared/protocol.ts';
import { play, type SoundName } from '../sound.ts';
import { serverNow } from '../net.ts';
import { toast } from '../ui.ts';
import type { TurnClockView } from '../../../shared/games/turntimer.ts';
import { VoiceMark } from '../components/call/VoiceMark.tsx';
import './duo.css';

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
  const seated = seats.includes(room.you);
  // Running room score for this game, shown once anyone has won a round.
  const tally = room.game ? room.scores[room.game.id] : undefined;
  const showScore = !!tally && seats.some((id) => (tally[id] ?? 0) > 0);
  return (
    <div className="turn-banner">
      {seats.map((id, i) => {
        const p = room.players.find((x) => x.id === id);
        const active = !over && i === turn;
        const name = p?.name ?? '?';
        return (
          <div key={id} className={`turn-player ${active ? 'active' : ''}`} style={{ ['--pc' as string]: p?.color }}>
            <VoiceMark id={id} />
            {marks?.[i] && <span className="turn-mark">{marks[i]}</span>}
            <span className="turn-name">{name}</span>
            {id === room.you && <span className="turn-you">(you)</span>}
            {showScore && (
              <span className="turn-score" title={`${name} has won ${tally![id] ?? 0} in this room`}>
                {tally![id] ?? 0}
              </span>
            )}
            {active && (
              <span className="turn-tag">{id === room.you ? 'Your turn' : seated ? 'Their turn' : `${name}’s turn`}</span>
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Plays `sound` whenever `key` changes after the first render (i.e. a move was made by anyone).
 * The first render never plays, so mounting / reloading / reconnecting into a game stays quiet.
 * `key` should be a primitive that changes once per move (a move counter, a last-move signature…).
 */
export function useMoveSound(key: string | number | null | undefined, sound: SoundName | null) {
  const prev = useRef(key);
  useEffect(() => {
    if (prev.current === key) return;
    prev.current = key;
    if (sound) play(sound);
    // Only a key change triggers; the sound is read from the same render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

const TITLE_PREFIX = '● Your turn · ';
const stripPrefix = () => {
  if (document.title.startsWith(TITLE_PREFIX)) document.title = document.title.slice(TITLE_PREFIX.length);
};

/**
 * Your-turn awareness: plays the `turn` chime when your turn starts after the opponent moved, and while
 * the tab is hidden prefixes the page title with "● Your turn" until the tab is visible again.
 * On mount it stays quiet unless the tab is hidden (e.g. the game started while you were elsewhere).
 */
export function useTurnAlert(isMyTurn: boolean) {
  const prev = useRef<boolean | null>(null);
  useEffect(() => {
    const first = prev.current === null;
    const became = isMyTurn && prev.current === false;
    prev.current = isMyTurn;
    if (!isMyTurn) {
      stripPrefix();
      return;
    }
    if (!became && !(first && document.hidden)) return;
    // Let the opponent's move sound land first.
    const t = setTimeout(() => play('turn'), 260);
    if (document.hidden && !document.title.startsWith(TITLE_PREFIX)) document.title = TITLE_PREFIX + document.title;
    return () => clearTimeout(t);
  }, [isMyTurn]);

  useEffect(() => {
    const onVisible = () => {
      if (!document.hidden) stripPrefix();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      stripPrefix();
    };
  }, []);
}

/**
 * Milliseconds left until `deadline` (server epoch ms, e.g. from game state), re-rendering ~4×/second.
 * Returns null when there is no deadline. Never negative.
 */
export function useCountdown(deadline: number | null | undefined): number | null {
  const [, force] = useState(0);
  useEffect(() => {
    if (deadline == null) return;
    const t = setInterval(() => force((n) => n + 1), 250);
    return () => clearInterval(t);
  }, [deadline]);
  if (deadline == null) return null;
  return Math.max(0, deadline - serverNow());
}

/**
 * Turn-timer pill (see shared/games/turntimer.ts): whose turn it is and how long they have left, with a
 * shrinking bar. Warns (chime + red) in the last 10 seconds of your own turn, and tells you when time ran
 * out on you. Renders nothing when the game has no turn timer running.
 */
export function TurnTimer({ clock, room }: { clock: TurnClockView | null | undefined; room: RoomView }) {
  const left = useCountdown(clock?.deadline);
  const mine = !!clock && clock.player === room.you;
  const urgent = left != null && left <= 10_000;

  // One warning chime when your own clock drops under 10 s (not for turns that are only 10 s long).
  const warned = useRef<number | null>(null);
  const deadline = clock?.deadline ?? null;
  const limit = clock?.limit ?? 0;
  useEffect(() => {
    if (!mine || !urgent || deadline == null || warned.current === deadline) return;
    warned.current = deadline;
    if (limit > 10_000) play('turn');
  }, [mine, urgent, deadline, limit]);

  // Tell you (once) when the timer made a move for you.
  const lapsedN = clock?.lapsed?.n ?? 0;
  const lapsedMe = clock?.lapsed?.player === room.you;
  const seen = useRef(lapsedN);
  useEffect(() => {
    if (lapsedN === seen.current) return;
    seen.current = lapsedN;
    if (lapsedMe) toast('Time ran out — a move was made for you', 'info');
  }, [lapsedN, lapsedMe]);

  if (!clock?.player || left == null || room.status !== 'playing') return null;
  const p = room.players.find((x) => x.id === clock.player);
  const name = p?.name ?? '?';
  const secs = Math.ceil(left / 1000);
  const label = secs >= 60 ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}` : `${secs}s`;
  const who = mine ? 'Your turn' : name;
  const away = clock.away.includes(clock.player);
  const frac = clock.limit > 0 ? Math.min(1, left / clock.limit) : 0;
  return (
    <span
      className={`turn-timer${mine ? ' mine' : ''}${urgent ? ' urgent' : ''}`}
      style={{ ['--pc' as string]: p?.color, ['--frac' as string]: frac }}
      role="timer"
      aria-label={`${who}: ${secs} seconds left`}
      title={away ? `${mine ? 'You seem' : `${name} seems`} to be away — turns are kept short until ${mine ? 'you act' : 'they act'}` : `Time left for ${mine ? 'your' : `${name}’s`} turn`}
    >
      <span aria-hidden>⏱</span>
      <span className="turn-timer-who">
        {mine ? (
          <>
            <span className="turn-timer-long">Your turn</span>
            <span className="turn-timer-short">You</span>
          </>
        ) : (
          name
        )}
        {away && ' (away)'}
      </span>
      <span className="turn-timer-time">{label}</span>
    </span>
  );
}
