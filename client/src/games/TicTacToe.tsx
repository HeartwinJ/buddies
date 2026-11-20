import { useRef } from 'react';
import type { TicTacToeView } from '../../../shared/games/tictactoe.ts';
import type { GameProps } from './types.ts';
import { TurnBanner, useMoveSound, useTurnAlert } from './common.tsx';
import { useSharedPointer } from './pointer.tsx';
import './tictactoe.css';

const MARKS = ['✕', '◯'];

export function TicTacToe({ view, room, me, send }: GameProps<TicTacToeView>) {
  const mySeat = view.seats.indexOf(me);
  const over = room.status === 'ended';
  const myTurn = !over && mySeat === view.turn;
  const filled = view.board.filter((c) => c !== null).length;
  useMoveSound(filled, 'move');
  useTurnAlert(myTurn);
  const boardRef = useRef<HTMLDivElement>(null);
  const pointers = useSharedPointer(boardRef, { active: myTurn, from: view.seats[view.turn] });

  return (
    <div className="ttt duo">
      <TurnBanner room={room} seats={view.seats} turn={view.turn} marks={MARKS} />
      <div ref={boardRef} className={`ttt-board duo-board ${view.winLine ? 'has-win' : ''}`} role="grid" aria-label="Tic-tac-toe board">
        {view.board.map((cell, i) => {
          const win = view.winLine?.includes(i);
          const color = cell === null ? undefined : room.players.find((p) => p.id === view.seats[cell])?.color;
          return (
            <button
              key={i}
              className={`ttt-cell ${win ? 'win' : ''}`}
              data-ptr={i}
              style={{ color, ['--k' as string]: view.winLine?.indexOf(i) ?? 0 }}
              disabled={!myTurn || cell !== null}
              onClick={() => send({ type: 'place', cell: i })}
              aria-label={cell === null ? `Empty cell ${i + 1}` : `${MARKS[cell]} at ${i + 1}`}
            >
              {cell !== null && <span className="ttt-mark">{MARKS[cell]}</span>}
              {cell === null && myTurn && mySeat >= 0 && (
                <span className="ttt-ghost" aria-hidden>
                  {MARKS[mySeat]}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {pointers}
    </div>
  );
}
