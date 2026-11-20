import { useEffect, useRef, useState } from 'react';
import { N, type CheckersView } from '../../../shared/games/checkers.ts';
import type { GameProps } from './types.ts';
import { TurnBanner, useMoveSound, useTurnAlert } from './common.tsx';
import { useSharedPointer } from './pointer.tsx';
import './checkers.css';

const CELLS = Array.from({ length: N * N }, (_, i) => i);
const FILES = 'abcdefgh';
const cellName = (i: number) => `${FILES[i % N]}${N - Math.floor(i / N)}`;

export function Checkers({ view, room, me, send, nameOf }: GameProps<CheckersView>) {
  const mySeat = view.seats.indexOf(me);
  const over = room.status === 'ended' || view.winner !== null || view.draw;
  const myTurn = !over && mySeat === view.turn;
  // Each player sees their own pieces at the bottom; spectators see seat 0 at the bottom.
  const flip = mySeat === 1;
  const [selected, setSelected] = useState<number | null>(null);
  const [pending, setPending] = useState(false);

  const colorOf = (seat: number) => room.players.find((p) => p.id === view.seats[seat])?.color ?? '#888';
  const lmPath = view.lastMove?.path ?? [];
  const lastJump = lmPath.length >= 2 && Math.abs(Math.floor(lmPath.at(-1)! / N) - Math.floor(lmPath.at(-2)! / N)) === 2;
  useMoveSound(view.lastMove ? `${view.lastMove.by}:${lmPath.join(',')}` : null, lastJump ? 'capture' : 'move');
  useTurnAlert(myTurn);
  const boardRef = useRef<HTMLDivElement>(null);
  const pointers = useSharedPointer(boardRef, { active: myTurn, from: view.seats[view.turn], flip });

  // Keep the selection in sync with the server: chains force the jumping piece.
  useEffect(() => {
    if (view.chain !== null && myTurn) setSelected(view.chain);
    else setSelected((s) => (myTurn && s !== null && view.moves.some((m) => m.from === s) ? s : null));
  }, [view.chain, view.turn, myTurn, view.moves]);

  const movable = new Set(myTurn ? view.moves.map((m) => m.from) : []);
  const targets = new Set(selected !== null ? view.moves.filter((m) => m.from === selected).map((m) => m.to) : []);
  const mustCapture = myTurn && view.moves.length > 0 && view.moves.every((m) => m.cap !== undefined);
  const path = new Set(view.lastMove?.path ?? []);
  const lastTo = view.lastMove?.path.at(-1);
  const captured = new Set(view.lastMove?.captured ?? []);
  // Slide the last-moved piece in from the square it came from (last step of the turn), in screen space.
  const disp = (i: number) => (flip ? N * N - 1 - i : i);
  const lastFrom = lmPath.length >= 2 ? lmPath.at(-2)! : null;
  const slide =
    lastFrom !== null && lastTo !== undefined
      ? {
          ['--dx' as string]: (disp(lastFrom) % N) - (disp(lastTo) % N),
          ['--dy' as string]: Math.floor(disp(lastFrom) / N) - Math.floor(disp(lastTo) / N),
        }
      : undefined;
  // The piece jumped on the last step fades out where it stood.
  const justTaken = lastJump && lastFrom !== null && lastTo !== undefined ? (lastFrom + lastTo) / 2 : null;

  const onCell = async (cell: number) => {
    if (!myTurn || pending) return;
    if (selected !== null && targets.has(cell)) {
      setPending(true);
      await send({ type: 'move', from: selected, to: cell });
      setPending(false);
      return;
    }
    if (view.chain !== null) return;
    if (movable.has(cell)) setSelected(cell === selected ? null : cell);
    else setSelected(null);
  };

  const counts = [0, 1].map((s) => view.board.filter((p) => p?.s === s).length);
  const marks = counts.map((n) => `● ${n}`);

  let status = '';
  if (!over) {
    if (myTurn) {
      if (view.chain !== null) status = view.forcedCapture ? 'Keep jumping!' : 'You can keep jumping — or end your turn.';
      else if (mustCapture && view.forcedCapture) status = 'You must capture!';
      else status = selected === null ? 'Pick a piece to move.' : 'Pick a highlighted square.';
    } else if (mySeat !== -1) status = `Waiting for ${nameOf(view.seats[view.turn])}…`;
    else status = `${nameOf(view.seats[view.turn])} to move`;
  } else if (view.endReason) status = view.endReason;

  return (
    <div className="ck duo" style={{ ['--p0' as string]: colorOf(0), ['--p1' as string]: colorOf(1) }}>
      <TurnBanner room={room} seats={view.seats} turn={view.turn} marks={marks} />
      <div className="ck-status" role="status">
        <span className={myTurn ? 'mine' : ''}>{status}</span>
        {myTurn && view.chain !== null && !view.forcedCapture && (
          <button className="btn" onClick={() => send({ type: 'endTurn' })}>
            End turn
          </button>
        )}
      </div>
      <div ref={boardRef} className="ck-board duo-board" role="grid" aria-label="Checkers board">
        {CELLS.map((d) => {
          const i = flip ? N * N - 1 - d : d;
          const r = Math.floor(i / N);
          const c = i % N;
          const isDark = (r + c) % 2 === 1;
          const p = view.board[i];
          const cls = [
            'ck-cell',
            isDark ? 'dark' : 'light',
            path.has(i) ? 'last' : '',
            captured.has(i) ? 'captured' : '',
            i === selected ? 'sel' : '',
            targets.has(i) ? 'target' : '',
            movable.has(i) ? 'movable' : '',
          ].join(' ');
          const clickable = myTurn && (targets.has(i) || (movable.has(i) && view.chain === null));
          return (
            <button
              key={i}
              className={cls}
              data-ptr={i}
              disabled={!clickable}
              onClick={() => onCell(i)}
              aria-label={`${cellName(i)}${p ? ` ${nameOf(view.seats[p.s])} ${p.k ? 'king' : 'piece'}` : ''}`}
            >
              {p && (
                <span
                  className={`ck-piece s${p.s} ${p.k ? 'king' : ''} ${i === lastTo ? `moved${slide ? ' slide' : ''}` : ''}`}
                  style={i === lastTo ? slide : undefined}
                >
                  {p.k && <span className="ck-crown">♛</span>}
                </span>
              )}
              {justTaken === i && !p && <span className={`ck-piece s${1 - view.lastMove!.by} ck-taken`} aria-hidden />}
              {targets.has(i) && <span className="ck-dot" />}
            </button>
          );
        })}
      </div>
      {pointers}
    </div>
  );
}
