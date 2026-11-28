import { useEffect, useRef, useState } from 'react';
import { EDGES, PIECES, POINTS, type MorrisView } from '../../../shared/games/morris.ts';
import type { GameProps } from './types.ts';
import { TurnBanner, useMoveSound, useTurnAlert } from './common.tsx';
import { useSharedPointer } from './pointer.tsx';
import './morris.css';

/** Board coordinates (0..6) → percent of the board box, leaving a margin for the pieces. */
const pct = (v: number) => 7 + (v / 6) * 86;
const LABELS = POINTS.map(([x, y]) => `${'abcdefg'[x]}${7 - y}`);

export function Morris({ view, room, me, send, nameOf }: GameProps<MorrisView>) {
  const mySeat = view.seats.indexOf(me);
  const over = room.status === 'ended' || view.phase === 'over';
  const myTurn = !over && mySeat === view.turn;
  const [selected, setSelected] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const boardRef = useRef<HTMLDivElement>(null);
  const pointers = useSharedPointer(boardRef, { active: myTurn, from: view.seats[view.turn] });
  const colorOf = (seat: number) => room.players.find((p) => p.id === view.seats[seat])?.color ?? '#888';
  const opp = 1 - view.turn;

  const last = view.lastMove;
  useMoveSound(`${view.moveNo}:${view.removing}`, view.removing ? 'snap' : last?.removed != null ? 'capture' : 'move');
  useTurnAlert(myTurn);

  useEffect(() => setSelected(null), [view.moveNo, view.removing]);

  const movesFrom = (p: number) => view.moves.filter((m) => m.from === p);
  const movable = new Set(myTurn && view.phase === 'move' ? view.moves.map((m) => m.from) : []);
  const removable = new Set(myTurn && view.phase === 'remove' ? view.removable : []);
  const places = new Set(myTurn && view.phase === 'place' ? view.places : []);
  const targets = new Set(myTurn && selected !== null ? movesFrom(selected).map((m) => m.to) : []);
  const millSet = new Set(last?.mill ?? []);

  const sendAct = async (a: unknown) => {
    setBusy(true);
    await send(a);
    setBusy(false);
  };

  const onPoint = (p: number) => {
    if (!myTurn || busy) return;
    if (view.phase === 'place' && places.has(p)) void sendAct({ type: 'place', to: p });
    else if (view.phase === 'remove' && removable.has(p)) void sendAct({ type: 'remove', at: p });
    else if (view.phase === 'move') {
      if (selected !== null && targets.has(p)) void sendAct({ type: 'move', from: selected, to: p });
      else setSelected(movable.has(p) && p !== selected ? p : null);
    }
  };

  const who = (seat: number) => (view.seats[seat] === me ? 'You' : nameOf(view.seats[seat]));
  let status: string;
  let prompt = false;
  if (over) {
    status = view.draw ? `Draw — ${view.endReason ?? ''}` : `${who(view.winner!)} ${view.seats[view.winner!] === me ? 'win' : 'wins'} — ${view.endReason ?? ''}`;
  } else if (myTurn) {
    if (view.phase === 'remove') {
      status = `Mill! Take one of ${nameOf(view.seats[opp])}’s pieces.`;
      prompt = true;
    } else if (view.phase === 'place') status = `Place a piece — ${view.inHand[mySeat]} left to place.`;
    else if (selected === null) status = view.canFly ? 'Down to three — your pieces can fly anywhere! Pick one.' : 'Pick a piece to move.';
    else status = 'Pick a highlighted point.';
  } else if (view.phase === 'remove') {
    status = `${nameOf(view.seats[view.turn])} made a mill and is taking a piece…`;
    prompt = true;
  } else if (mySeat !== -1) status = `Waiting for ${nameOf(view.seats[view.turn])}…`;
  else status = `${nameOf(view.seats[view.turn])} to ${view.phase}`;

  const marks = [0, 1].map((s) => (view.inHand[s] > 0 ? `● ${view.inHand[s]} to place` : `● ${view.onBoard[s]} left`));

  const hand = (seat: number) => (
    <div className={`mm-hand ${!over && view.turn === seat && view.phase === 'place' ? 'active' : ''}`} style={{ ['--pc' as string]: colorOf(seat) }} aria-label={`${nameOf(view.seats[seat])}: ${view.inHand[seat]} to place, ${view.onBoard[seat]} on the board`}>
      {Array.from({ length: PIECES }, (_, k) => (
        <span key={k} className={`mm-hand-piece ${k < view.inHand[seat] ? '' : 'used'}`} aria-hidden />
      ))}
    </div>
  );
  const topSeat = mySeat === 0 ? 1 : 0;

  return (
    <div className="mm duo" style={{ ['--p0' as string]: colorOf(0), ['--p1' as string]: colorOf(1) }}>
      <TurnBanner room={room} seats={view.seats} turn={view.turn} marks={marks} />
      <div className={`mm-status ${prompt ? 'prompt' : ''} ${myTurn ? 'mine' : ''}`} role="status" key={`${view.moveNo}-${view.phase}`}>
        {status}
      </div>
      <div className="mm-boardcol duo-board">
        {view.inHand.some((n) => n > 0) && hand(topSeat)}
        <div ref={boardRef} className={`mm-board ${view.phase === 'remove' && myTurn ? 'removing' : ''}`} role="grid" aria-label="Nine Men's Morris board">
          <svg viewBox="0 0 100 100" className="mm-lines" aria-hidden>
            {EDGES.map(([a, b]) => (
              <line
                key={`${a}-${b}`}
                x1={pct(POINTS[a][0])}
                y1={pct(POINTS[a][1])}
                x2={pct(POINTS[b][0])}
                y2={pct(POINTS[b][1])}
                className={millSet.has(a) && millSet.has(b) ? 'mill' : ''}
              />
            ))}
          </svg>
          {POINTS.map(([x, y], p) => {
            const owner = view.board[p];
            const isTarget = places.has(p) || targets.has(p);
            const canRemove = removable.has(p);
            const isMovable = movable.has(p);
            const enabled = myTurn && !busy && (isTarget || canRemove || isMovable);
            const cls = [
              'mm-pt',
              owner !== null ? `s${owner}` : 'empty',
              isTarget ? 'target' : '',
              canRemove ? 'removable' : '',
              isMovable ? 'movable' : '',
              selected === p ? 'sel' : '',
              last?.to === p ? 'last' : '',
              last?.from === p ? 'lastfrom' : '',
              last?.removed === p ? 'gone' : '',
            ].join(' ');
            const what = owner === null ? 'empty' : `${nameOf(view.seats[owner])}’s piece`;
            const hint = canRemove ? ', remove' : isTarget ? ', move here' : '';
            return (
              <button
                key={p}
                className={cls}
                style={{ left: `${pct(x)}%`, top: `${pct(y)}%` }}
                data-ptr={p}
                disabled={!enabled}
                onClick={() => onPoint(p)}
                aria-label={`${LABELS[p]}, ${what}${hint}`}
              >
                {owner !== null && <span className={`mm-piece s${owner}`} key={`${p}-${last?.to === p ? view.moveNo : 0}`} />}
              </button>
            );
          })}
        </div>
        {view.inHand.some((n) => n > 0) && hand(1 - topSeat)}
      </div>
      {pointers}
    </div>
  );
}
