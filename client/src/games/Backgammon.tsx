import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { BAR, OFF, idx, pips, pointOf, type BgView, type Step } from '../../../shared/games/backgammon.ts';
import type { GameProps } from './types.ts';
import { TurnBanner, useTurnAlert } from './common.tsx';
import { useSharedPointer } from './pointer.tsx';
import { play } from '../sound.ts';
import './backgammon.css';

const TOP_LEFT = [13, 14, 15, 16, 17, 18];
const TOP_RIGHT = [19, 20, 21, 22, 23, 24];
const BOTTOM_LEFT = [12, 11, 10, 9, 8, 7];
const BOTTOM_RIGHT = [6, 5, 4, 3, 2, 1];
/** Checkers drawn per point before the stack shows a count instead. */
const STACK = 5;

const PIPS: Record<number, number[]> = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

function Die({ value, used, roll, color }: { value: number | null; used?: boolean; roll?: boolean; color?: string }) {
  return (
    <span
      className={`bg-die${used ? ' used' : ''}${roll ? ' roll' : ''}${value == null ? ' blank' : ''}`}
      style={{ ['--dc' as string]: color }}
      role="img"
      aria-label={value == null ? 'Die not rolled' : `Die ${value}${used ? ' (used)' : ''}`}
    >
      {Array.from({ length: 9 }, (_, i) => (
        <span key={i} className={`bg-pip${value && PIPS[value].includes(i) ? ' on' : ''}`} />
      ))}
    </span>
  );
}

export function Backgammon({ view, room, me, send, nameOf }: GameProps<BgView>) {
  const mySeat = view.seats.indexOf(me);
  /** Whose numbering the board is drawn in (spectators see seat 0's side). */
  const vs = mySeat === -1 ? 0 : mySeat;
  const them = 1 - vs;
  const over = room.status === 'ended' || view.phase === 'over';
  const myTurn = !over && mySeat === view.turn && view.phase !== 'opening';
  const moving = myTurn && view.phase === 'move';
  const canOpen = !over && mySeat !== -1 && view.phase === 'opening' && view.opening[mySeat] === null;
  const canRoll = (myTurn && view.phase === 'roll') || canOpen;
  const colorOf = (seat: number) => room.players.find((p) => p.id === view.seats[seat])?.color ?? 'var(--accent)';
  const who = (seat: number) => (view.seats[seat] === me ? 'You' : nameOf(view.seats[seat]));

  const [sel, setSel] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const boardRef = useRef<HTMLDivElement>(null);
  const pointers = useSharedPointer(boardRef, { active: myTurn, from: view.seats[view.turn] });
  useTurnAlert(myTurn || canOpen);

  const legal: Step[] = moving ? view.legal : [];
  const sources = new Set(legal.map((s) => s.from));
  const targets = sel === null ? [] : legal.filter((s) => s.from === sel);

  // Must enter from the bar: select it for them.
  const mustEnter = moving && sources.has(BAR);
  useEffect(() => {
    if (mustEnter) setSel(BAR);
  }, [mustEnter, view.seq]);

  // Sounds: dice on every roll, a click/clack for each checker step (a hit is louder).
  const prevRoll = useRef(view.rollSeq);
  const prevSeq = useRef(view.seq);
  const prevPlayed = useRef(view.played.length);
  useEffect(() => {
    if (view.rollSeq !== prevRoll.current) {
      prevRoll.current = view.rollSeq;
      play('click');
    } else if (view.seq !== prevSeq.current) {
      const last = view.played[view.played.length - 1];
      if (view.played.length > prevPlayed.current && last) play(last.hit ? 'capture' : last.to === OFF ? 'snap' : 'move');
      else if (view.played.length < prevPlayed.current) play('click');
    }
    prevSeq.current = view.seq;
    prevPlayed.current = view.played.length;
  }, [view.seq, view.rollSeq, view.played]);

  const act = async (a: unknown) => {
    if (pending) return false;
    setPending(true);
    const r = await send(a);
    setPending(false);
    return r.ok;
  };

  const doMove = async (s: Step) => {
    const ok = await act({ type: 'move', from: s.from, die: s.die });
    // Keep moving the same checker if it can go on.
    setSel(ok && s.to !== OFF ? s.to : null);
  };
  // After a move, drop a selection that can no longer move.
  useEffect(() => {
    if (sel !== null && !sources.has(sel)) setSel(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.seq, moving]);

  const clickPoint = (p: number) => {
    if (!moving || pending) return;
    const t = targets.find((s) => s.to === p);
    if (t) return void doMove(t);
    if (sources.has(p)) setSel(sel === p ? null : p);
    else setSel(null);
  };

  // Last opponent turn (highlight where they moved from / to on my board).
  const lastMoves =
    view.phase === 'move' && view.played.length
      ? { seat: view.turn, steps: view.played }
      : view.last && view.last.kind !== 'pass'
        ? { seat: view.last.seat, steps: view.last.moves }
        : null;
  const toViewer = (seat: number, p: number) => (p === BAR || p === OFF ? p : pointOf(vs, idx(seat, p)));
  const lastTo = new Set(lastMoves?.steps.map((s) => toViewer(lastMoves.seat, s.to)) ?? []);
  const lastFrom = new Set(lastMoves?.steps.map((s) => toViewer(lastMoves.seat, s.from)) ?? []);

  const renderPoint = (p: number, top: boolean) => {
    const v = view.points[idx(vs, p)];
    const seat = v > 0 ? 0 : 1;
    const n = Math.abs(v);
    const isSrc = sources.has(p);
    const tgt = targets.find((s) => s.to === p);
    const shown = Math.min(n, STACK);
    const owner = n ? (seat === mySeat ? 'your' : `${nameOf(view.seats[seat])}’s`) : '';
    const label = `Point ${p}: ${n ? `${n} ${owner} checker${n > 1 ? 's' : ''}` : 'empty'}${tgt ? ` — move here with ${tgt.die}` : isSrc ? ' — tap to move' : ''}`;
    return (
      <button
        key={p}
        type="button"
        className={`bg-point ${top ? 'top' : 'bottom'} ${p % 2 ? 'odd' : 'even'}${isSrc ? ' src' : ''}${sel === p ? ' sel' : ''}${tgt ? ' tgt' : ''}${lastTo.has(p) ? ' last-to' : ''}${lastFrom.has(p) ? ' last-from' : ''}`}
        data-ptr={`p${idx(vs, p)}`}
        onClick={() => clickPoint(p)}
        disabled={!moving || (!isSrc && !tgt)}
        aria-label={label}
        aria-pressed={sel === p}
      >
        <span className="bg-num" aria-hidden>
          {p}
        </span>
        <span className="bg-stack">
          {Array.from({ length: shown }, (_, k) => (
            <span
              key={k}
              className={`bg-checker${k === shown - 1 && lastTo.has(p) ? ' pop' : ''}`}
              style={{ ['--pc' as string]: colorOf(seat) }}
            >
              {k === shown - 1 && n > STACK ? n : ''}
            </span>
          ))}
          {tgt && <span className="bg-ghost" aria-hidden />}
        </span>
      </button>
    );
  };

  const barChecker = (seat: number) =>
    Array.from({ length: Math.min(view.bar[seat], 4) }, (_, k) => (
      <span key={k} className="bg-checker" style={{ ['--pc' as string]: colorOf(seat) }}>
        {k === Math.min(view.bar[seat], 4) - 1 && view.bar[seat] > 1 ? view.bar[seat] : ''}
      </span>
    ));

  const offTarget = targets.find((s) => s.to === OFF);
  const tray = (seat: number, mine: boolean) => (
    <button
      type="button"
      className={`bg-tray ${mine ? 'bottom' : 'top'}${mine && offTarget ? ' tgt' : ''}`}
      disabled={!mine || !offTarget}
      onClick={() => offTarget && doMove(offTarget)}
      data-ptr={`off${seat}`}
      aria-label={`${who(seat)} borne off: ${view.off[seat]}${mine && offTarget ? ` — bear off with ${offTarget.die}` : ''}`}
    >
      {Array.from({ length: view.off[seat] }, (_, k) => (
        <span key={k} className="bg-slab" style={{ ['--pc' as string]: colorOf(seat) }} />
      ))}
      {view.off[seat] > 0 && <span className="bg-tray-n">{view.off[seat]}</span>}
    </button>
  );

  // ---- dice area ----
  const diceColor = colorOf(view.turn);
  let dice: ReactNode = null;
  if (view.phase === 'opening') {
    const shown = view.opening.map((d, s) => (d === null && view.openingTie !== null ? view.openingTie : d));
    dice = (
      <div className="bg-dice opening" key={`o${view.seq}`}>
        {[vs, them].map((s) => (
          <Die key={s} value={shown[s]} color={colorOf(s)} roll={view.opening[s] !== null} />
        ))}
      </div>
    );
  } else if (view.phase === 'move' && view.dice) {
    const all = view.dice[0] === view.dice[1] ? [view.dice[0], view.dice[0], view.dice[0], view.dice[0]] : view.dice;
    const usedN = all.length - view.left.length;
    // Mark used dice: for doubles the first `usedN`; otherwise the ones no longer in `left`.
    const used = all.map((d, i) => (view.dice![0] === view.dice![1] ? i < usedN : !view.left.includes(d)));
    dice = (
      <div className={`bg-dice${all.length === 4 ? ' quad' : ''}`} key={`r${view.rollSeq}`}>
        {all.map((d, i) => (
          <Die key={i} value={d} used={used[i]} roll color={diceColor} />
        ))}
      </div>
    );
  } else if (view.last?.dice && view.phase === 'roll') {
    dice = (
      <div className="bg-dice faded" key={`l${view.rollSeq}`}>
        {view.last.dice.map((d, i) => (
          <Die key={i} value={d} color={colorOf(view.last!.seat)} />
        ))}
      </div>
    );
  }
  // The mover rolls on their right-hand side (mine = right half, theirs = left half).
  const diceRight = view.phase === 'opening' || view.turn === vs || view.phase === 'over';

  const rollBtn = canRoll && (
    <button type="button" className="btn btn-primary bg-roll" onClick={() => act({ type: 'roll' })} disabled={pending}>
      {canOpen ? 'Roll to start' : 'Roll'}
    </button>
  );

  // ---- status ----
  let note: string;
  if (over) {
    const w = view.winner;
    const kind = view.stake === 3 ? 'a backgammon' : view.stake === 2 ? 'a gammon' : 'the game';
    note = w === null ? 'Game over' : `${who(w)} ${view.seats[w] === me ? 'win' : 'wins'} ${kind} (${view.stake} pt${view.stake > 1 ? 's' : ''})`;
  } else if (view.phase === 'opening') {
    const tie = view.openingTie !== null && view.opening.every((d) => d === null) ? `Tie on ${view.openingTie}s — roll again. ` : '';
    if (mySeat !== -1 && view.opening[mySeat] !== null) note = `${tie}Waiting for ${nameOf(view.seats[them])} to roll…`;
    else note = `${tie}Opening roll: the higher die goes first.`;
  } else if (view.phase === 'roll') {
    const passed = view.last?.kind === 'pass' ? `${who(view.last.seat)} rolled ${view.last.dice.join('–')}: no legal move. ` : '';
    note = myTurn ? `${passed}Your roll.` : `${passed}${nameOf(view.seats[view.turn])} to roll…`;
  } else if (myTurn) {
    if (view.canDone) note = view.need === 0 ? 'No legal move.' : 'All dice played — press Done (or undo).';
    else if (mustEnter) note = 'Enter from the bar first.';
    else if (sel !== null) note = targets.length ? 'Tap a highlighted point.' : 'That checker can’t move.';
    else note = view.need < view.left.length + view.played.length ? `Only ${view.need} ${view.need === 1 ? 'die' : 'dice'} can be played. Pick a checker.` : 'Pick a checker to move.';
  } else note = `${nameOf(view.seats[view.turn])} is moving…`;

  return (
    <div className="bg duo" style={{ ['--me' as string]: colorOf(vs), ['--them' as string]: colorOf(them) } as CSSProperties}>
      <TurnBanner room={room} seats={view.seats} turn={view.phase === 'opening' ? -1 : view.turn} />
      <div className="bg-pips" aria-label="Pip counts">
        <span style={{ ['--pc' as string]: colorOf(vs) }}>
          <i className="bg-dot" /> {mySeat === -1 ? nameOf(view.seats[vs]) : 'You'}: {pips(view, vs)} pips
        </span>
        <span style={{ ['--pc' as string]: colorOf(them) }}>
          <i className="bg-dot" /> {nameOf(view.seats[them])}: {pips(view, them)} pips
        </span>
      </div>
      <div ref={boardRef} className="bg-board duo-board" role="group" aria-label="Backgammon board">
        <div className="bg-half left top">{TOP_LEFT.map((p) => renderPoint(p, true))}</div>
        <div className="bg-bar top" data-ptr={`bar${them}`} aria-label={`${who(them)} on the bar: ${view.bar[them]}`}>
          {barChecker(them)}
        </div>
        <div className="bg-half right top">{TOP_RIGHT.map((p) => renderPoint(p, true))}</div>
        {tray(them, false)}

        <div className={`bg-mid left${!diceRight ? ' has-dice' : ''}`}>{!diceRight && dice}</div>
        <div className="bg-bar mid" aria-hidden />
        <div className={`bg-mid right${diceRight ? ' has-dice' : ''}`}>
          {diceRight && dice}
          {rollBtn}
        </div>
        <div className="bg-tray-gap" aria-hidden />

        <div className="bg-half left bottom">{BOTTOM_LEFT.map((p) => renderPoint(p, false))}</div>
        <button
          type="button"
          className={`bg-bar bottom${sources.has(BAR) ? ' src' : ''}${sel === BAR ? ' sel' : ''}`}
          data-ptr={`bar${vs}`}
          disabled={!sources.has(BAR)}
          onClick={() => setSel(BAR)}
          aria-label={`${who(vs)} on the bar: ${view.bar[vs]}${sources.has(BAR) ? ' — tap to enter' : ''}`}
        >
          {barChecker(vs)}
        </button>
        <div className="bg-half right bottom">{BOTTOM_RIGHT.map((p) => renderPoint(p, false))}</div>
        {tray(vs, true)}
      </div>
      <div className="bg-controls">
        <p className={`bg-note${myTurn || canOpen ? ' mine' : ''}`} aria-live="polite">
          {note}
        </p>
        {moving && (
          <div className="bg-buttons">
            <button type="button" className="btn btn-ghost" onClick={() => act({ type: 'undo' })} disabled={pending || !view.played.length}>
              Undo
            </button>
            <button type="button" className="btn btn-primary" onClick={() => act({ type: 'done' })} disabled={pending || !view.canDone}>
              Done
            </button>
          </div>
        )}
      </div>
      {pointers}
    </div>
  );
}
