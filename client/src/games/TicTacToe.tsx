import type { TicTacToeView } from '../../../shared/games/tictactoe.ts';
import type { GameProps } from './types.ts';
import { TurnBanner } from './common.tsx';

const MARKS = ['✕', '◯'];

export function TicTacToe({ view, room, me, send }: GameProps<TicTacToeView>) {
  const mySeat = view.seats.indexOf(me);
  const over = room.status === 'ended';
  const myTurn = !over && mySeat === view.turn;

  return (
    <div className="ttt">
      <TurnBanner room={room} seats={view.seats} turn={view.turn} marks={MARKS} />
      <div className="ttt-board" role="grid" aria-label="Tic-tac-toe board">
        {view.board.map((cell, i) => {
          const win = view.winLine?.includes(i);
          const color = cell === null ? undefined : room.players.find((p) => p.id === view.seats[cell])?.color;
          return (
            <button
              key={i}
              className={`ttt-cell ${win ? 'win' : ''}`}
              style={{ color }}
              disabled={!myTurn || cell !== null}
              onClick={() => send({ type: 'place', cell: i })}
              aria-label={cell === null ? `Empty cell ${i + 1}` : `${MARKS[cell]} at ${i + 1}`}
            >
              {cell !== null && MARKS[cell]}
            </button>
          );
        })}
      </div>
    </div>
  );
}
