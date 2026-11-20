import { useEffect, useRef, useState } from 'react';
import { COLS, ROWS, landingRow, type FourInARowView } from '../../../shared/games/fourinarow.ts';
import type { GameProps } from './types.ts';
import { TurnBanner, useMoveSound, useTurnAlert } from './common.tsx';
import { useSharedPointer } from './pointer.tsx';
import './fourinarow.css';

const MARKS = ['●', '●'];

export function FourInARow({ view, room, me, send }: GameProps<FourInARowView>) {
  const mySeat = view.seats.indexOf(me);
  const over = room.status === 'ended';
  const myTurn = !over && mySeat === view.turn;
  const colorOf = (seat: number) => room.players.find((p) => p.id === view.seats[seat])?.color ?? 'var(--muted)';
  useMoveSound(view.moves, 'move');
  useTurnAlert(myTurn);
  const boardRef = useRef<HTMLDivElement>(null);
  const pointers = useSharedPointer(boardRef, { active: myTurn, from: view.seats[view.turn] });

  // Preview column: follows the mouse; on touch the first tap previews and a second tap drops.
  const [preview, setPreview] = useState<number | null>(null);
  const [touchPreview, setTouchPreview] = useState(false);
  const pointerType = useRef<string>('mouse');
  useEffect(() => {
    if (!myTurn) setPreview(null);
  }, [myTurn, view.moves]);

  const drop = (col: number) => {
    if (!myTurn || landingRow(view.board, col) === -1) return;
    setPreview(null);
    send({ type: 'drop', col });
  };

  const onColumnClick = (col: number) => {
    const touch = pointerType.current !== 'mouse';
    pointerType.current = 'mouse';
    if (touch && preview !== col) {
      setPreview(col);
      setTouchPreview(true);
    } else drop(col);
  };

  const previewRow = preview !== null && myTurn ? landingRow(view.board, preview) : -1;
  const winSet = new Set(view.winLine ?? []);

  return (
    <div className="c4 duo">
      <TurnBanner room={room} seats={view.seats} turn={view.turn} marks={MARKS} />
      <div
        ref={boardRef}
        className={`c4-board duo-board ${over && view.winLine ? 'has-win' : ''}`}
        role="grid"
        aria-label="Four in a Row board"
        style={{ ['--mine' as string]: mySeat >= 0 ? colorOf(mySeat) : undefined }}
        onPointerLeave={(e) => e.pointerType === 'mouse' && setPreview(null)}
      >
        {Array.from({ length: COLS }, (_, col) => {
          const full = landingRow(view.board, col) === -1;
          return (
            <button
              key={col}
              className={`c4-col ${preview === col && myTurn ? 'previewing' : ''}`}
              data-ptr={col}
              disabled={!myTurn || full}
              onPointerDown={(e) => (pointerType.current = e.pointerType)}
              onPointerMove={(e) => {
                if (e.pointerType === 'mouse' && myTurn && preview !== col) {
                  setPreview(col);
                  setTouchPreview(false);
                }
              }}
              onClick={() => onColumnClick(col)}
              aria-label={`Column ${col + 1}${full ? ' (full)' : ''}`}
            >
              {Array.from({ length: ROWS }, (_, row) => {
                const idx = row * COLS + col;
                const cell = view.board[idx];
                const isLast = idx === view.lastMove;
                return (
                  <span key={row} className="c4-slot">
                    {cell !== null && (
                      <span
                        className={`c4-disc ${isLast ? 'drop last' : ''} ${winSet.has(idx) ? 'win' : ''}`}
                        style={{ ['--pc' as string]: colorOf(cell), ['--rows' as string]: row + 1 }}
                      />
                    )}
                    {cell === null && col === preview && row === previewRow && (
                      <span className="c4-disc ghost" style={{ ['--pc' as string]: colorOf(mySeat) }} />
                    )}
                  </span>
                );
              })}
            </button>
          );
        })}
      </div>
      {pointers}
      {!over && (
        <p className="c4-hint muted small" aria-live="polite">
          {myTurn && preview !== null && touchPreview
            ? 'Tap the column again to drop'
            : myTurn
              ? 'Pick a column'
              : ' '}
        </p>
      )}
    </div>
  );
}
