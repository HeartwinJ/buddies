import { useRef, type CSSProperties } from 'react';
import type { ReversiView } from '../../../shared/games/reversi.ts';
import type { GameProps } from './types.ts';
import { TurnBanner, useMoveSound, useTurnAlert } from './common.tsx';
import { useSharedPointer } from './pointer.tsx';
import './reversi.css';

const DISC = ['black', 'white'] as const;
const COLS = 'abcdefgh';
const FLIP_STAGGER_MS = 70;

export function Reversi({ view, room, me, send, nameOf }: GameProps<ReversiView>) {
  const mySeat = view.seats.indexOf(me);
  const over = room.status === 'ended' || view.over;
  const myTurn = !over && mySeat === view.turn;
  const colorOf = (seat: number) => room.players.find((p) => p.id === view.seats[seat])?.color;
  useMoveSound(view.moveNo, 'move');
  useTurnAlert(myTurn);
  const boardRef = useRef<HTMLDivElement>(null);
  const pointers = useSharedPointer(boardRef, { active: myTurn, from: view.seats[view.turn] });
  const valid = new Set(myTurn ? view.valid : []);
  const last = view.lastMove;
  const flipOrder = new Map(last?.flips.map((c, k) => [c, k]) ?? []);

  let note: string;
  if (over) {
    const [a, b] = view.counts;
    note = a === b ? `Finished level at ${a}–${b}` : `Final score ${Math.max(a, b)}–${Math.min(a, b)}`;
  } else if (view.passed !== null) {
    const who = view.seats[view.passed] === me ? 'You' : nameOf(view.seats[view.passed]);
    note = `${who} had no moves — passed`;
  } else if (myTurn) {
    note = `Your move — you play ${DISC[mySeat]}`;
  } else {
    note = `${nameOf(view.seats[view.turn])} is thinking…`;
  }

  return (
    <div className="rv duo">
      <TurnBanner
        room={room}
        seats={view.seats}
        turn={view.turn}
        marks={[`⚫ ${view.counts[0]}`, `⚪ ${view.counts[1]}`]}
      />
      <div className={`rv-note ${view.passed !== null && !over ? 'rv-note-pass' : ''}`} role="status" key={`${view.moveNo}-${view.passed}`}>
        {note}
      </div>
      <div
        ref={boardRef}
        className={`rv-board duo-board ${myTurn ? 'my-turn' : ''}`}
        role="grid"
        aria-label="Reversi board"
        style={{ ['--hint' as string]: mySeat >= 0 ? colorOf(mySeat) : undefined }}
      >
        {view.board.map((d, i) => {
          const name = `${COLS[i % 8]}${Math.floor(i / 8) + 1}`;
          const canPlay = valid.has(i);
          const flipIdx = flipOrder.get(i);
          const isPlaced = last?.cell === i;
          let anim = '';
          let style: CSSProperties | undefined;
          if (d !== null) {
            style = { ['--pc' as string]: colorOf(d) };
            if (flipIdx !== undefined) {
              anim = `flip to-${DISC[d]}`;
              style = { ...style, animationDelay: `${120 + flipIdx * FLIP_STAGGER_MS}ms` };
            } else if (isPlaced) anim = 'placed';
          }
          return (
            <button
              key={i}
              className={`rv-cell ${canPlay ? 'hint' : ''}`}
              data-ptr={i}
              disabled={!canPlay}
              onClick={() => send({ type: 'place', cell: i })}
              aria-label={d === null ? `${name}${canPlay ? ', valid move' : ''}` : `${name}, ${DISC[d]}`}
            >
              {d !== null && (
                <span
                  // Re-key animated discs per move so the animation replays.
                  key={anim ? `${view.moveNo}` : 'still'}
                  className={`rv-disc ${DISC[d]} ${anim}`}
                  style={style}
                >
                  {isPlaced && <span className="rv-last" />}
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
