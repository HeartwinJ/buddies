import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { STORE, ownPits, type MancalaView } from '../../../shared/games/mancala.ts';
import type { GameProps } from './types.ts';
import { TurnBanner, useMoveSound, useTurnAlert } from './common.tsx';
import { useSharedPointer } from './pointer.tsx';
import './mancala.css';
import { play } from '../sound.ts';

const SEED_COLORS = ['#e9c46a', '#9b2226', '#f4a261', '#5c3d2e', '#8ab17d', '#f1e9d2', '#bb3e03', '#6d597a'];
const MAX_PIT_SEEDS = 22;
const MAX_STORE_SEEDS = 60;

interface Anim {
  pits: number[];
  /** Pit currently receiving a seed (or being emptied / captured). */
  active: number[];
  phase: 'sow' | 'capture' | 'sweep';
}

/** Replays the server's last move step by step from `lastMove.before` to the final `view.pits`. */
function useSowAnimation(view: MancalaView): Anim | null {
  const [anim, setAnim] = useState<Anim | null>(null);
  const seen = useRef(view.moveNo);
  useEffect(() => {
    if (view.moveNo === seen.current) return;
    seen.current = view.moveNo;
    const lm = view.lastMove;
    if (!lm || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setAnim(null);
      return;
    }
    const frames: Anim[] = [];
    const pits = lm.before.slice();
    pits[lm.pit] = 0;
    frames.push({ pits: pits.slice(), active: [lm.pit], phase: 'sow' });
    for (const i of lm.path) {
      pits[i]++;
      frames.push({ pits: pits.slice(), active: [i], phase: 'sow' });
    }
    if (lm.capture) {
      const { pit, opposite } = lm.capture;
      frames.push({ pits: pits.slice(), active: [pit, opposite], phase: 'capture' });
      pits[STORE[lm.seat]] += pits[pit] + pits[opposite];
      pits[pit] = 0;
      pits[opposite] = 0;
      frames.push({ pits: pits.slice(), active: [STORE[lm.seat]], phase: 'capture' });
    }
    if (lm.sweep) {
      frames.push({ pits: view.pits.slice(), active: [STORE[0], STORE[1]], phase: 'sweep' });
    }
    const step = Math.max(90, Math.min(260, 2400 / lm.path.length));
    const timers: ReturnType<typeof setTimeout>[] = [];
    let t = 0;
    let captureSound = false;
    frames.forEach((f, k) => {
      const withSound = f.phase === 'capture' && !captureSound;
      if (withSound) captureSound = true;
      timers.push(
        setTimeout(() => {
          setAnim(f);
          if (withSound) play('capture');
        }, t),
      );
      t += f.phase === 'sow' ? (k === 0 ? step + 80 : step) : 520;
    });
    timers.push(setTimeout(() => setAnim(null), t + 120));
    setAnim(frames[0]);
    return () => timers.forEach(clearTimeout);
    // Only a new move restarts the replay; other room updates must not cancel it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.moveNo]);
  return anim;
}

/**
 * Deterministic loose pile of seeds on a sunflower spiral, spread to fill the pit.
 * Identical on every client, so everyone sees the same pile.
 */
function Seeds({ count, index, max, rx, ry }: { count: number; index: number; max: number; rx: number; ry: number }) {
  const n = Math.min(count, max);
  return (
    <>
      {Array.from({ length: n }, (_, k) => {
        const r = Math.sqrt((k + 0.5) / Math.max(n, 9));
        const a = k * 2.39996 + index;
        const style = {
          left: `${50 + r * rx * Math.cos(a)}%`,
          top: `${50 + r * ry * Math.sin(a)}%`,
          background: SEED_COLORS[(index * 5 + k * 3) % SEED_COLORS.length],
          rotate: `${(k * 47 + index * 13) % 180}deg`,
        } as CSSProperties;
        return <span key={k} className="mc-seed" style={style} />;
      })}
    </>
  );
}

export function Mancala({ view, room, me, send, nameOf }: GameProps<MancalaView>) {
  const mySeat = view.seats.indexOf(me);
  const persp = (mySeat === 1 ? 1 : 0) as 0 | 1; // spectators see seat 0 at the bottom
  const opp = (1 - persp) as 0 | 1;
  const over = room.status === 'ended' || view.over;
  const anim = useSowAnimation(view);
  const pits = anim?.pits ?? view.pits;
  const myTurn = !over && mySeat === view.turn && !anim;
  const colorOf = (seat: number) => room.players.find((p) => p.id === view.seats[seat])?.color;
  // With animation the capture sound plays when the replay reaches the capture (see useSowAnimation).
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  useMoveSound(view.moveNo, view.lastMove?.capture && reduced ? 'capture' : 'move');
  // Chime once the opponent's sowing has played out; an extra turn of your own stays quiet.
  useTurnAlert(myTurn || (!!anim && !over && view.turn === mySeat && view.lastMove?.seat === mySeat));
  const boardRef = useRef<HTMLDivElement>(null);
  const pointers = useSharedPointer(boardRef, { active: myTurn, from: view.seats[view.turn], flip: persp === 1 });
  const who = (seat: number) => (view.seats[seat] === me ? 'You' : nameOf(view.seats[seat]));

  const lm = view.lastMove;
  let note: string;
  if (anim) note = `${who(lm!.seat)} ${lm!.seat === mySeat ? 'sow' : 'sows'}…`;
  else if (over) {
    const [a, b] = [view.pits[STORE[0]], view.pits[STORE[1]]];
    note = lm?.sweep ? `One side is empty — leftover seeds go to their owner’s store. Final ${Math.max(a, b)}–${Math.min(a, b)}` : `Final ${a}–${b}`;
  } else if (lm?.capture) note = `${who(lm.seat)} captured ${lm.capture.seeds}! ${view.turn === mySeat ? 'Your move' : ''}`;
  else if (lm?.extraTurn) note = `Last seed in the store — ${who(lm.seat)} ${lm.seat === mySeat ? 'go' : 'goes'} again!`;
  else if (myTurn) note = 'Your move — pick one of your pits';
  else if (mySeat === view.turn) note = 'Your move';
  else note = `${nameOf(view.seats[view.turn])} is thinking…`;

  const active = new Set(anim?.active ?? []);
  const lastPicked = !anim && lm ? lm.pit : -1;

  const pit = (i: number, top: boolean) => {
    const owner = i < 7 ? 0 : 1;
    const playable = myTurn && owner === mySeat && pits[i] > 0;
    return (
      <button
        key={i}
        className={`mc-pit ${top ? 'top' : 'bottom'} ${playable ? 'playable' : ''} ${active.has(i) ? `hot ${anim!.phase}` : ''} ${lastPicked === i ? 'picked' : ''}`}
        style={{ ['--pc' as string]: colorOf(owner) }}
        data-ptr={i}
        disabled={!playable}
        onClick={() => send({ type: 'sow', pit: i })}
        aria-label={`${owner === mySeat ? 'Your' : `${nameOf(view.seats[owner])}’s`} pit ${(i % 7) + 1}: ${pits[i]} seeds`}
      >
        <span className="mc-count">{pits[i]}</span>
        <span className="mc-hole">
          <Seeds count={pits[i]} index={i} max={MAX_PIT_SEEDS} rx={34} ry={34} />
        </span>
      </button>
    );
  };

  const store = (seat: 0 | 1, side: 'left' | 'right') => {
    const i = STORE[seat];
    return (
      <div
        data-ptr={i}
        className={`mc-store ${side} ${active.has(i) ? `hot ${anim!.phase}` : ''}`}
        style={{ ['--pc' as string]: colorOf(seat) }}
        aria-label={`${who(seat)} store: ${pits[i]} seeds`}
      >
        <span className="mc-store-count">{pits[i]}</span>
        <span className="mc-hole">
          <Seeds count={pits[i]} index={i} max={MAX_STORE_SEEDS} rx={30} ry={40} />
        </span>
        <span className="mc-store-name">{seat === mySeat ? 'You' : nameOf(view.seats[seat])}</span>
      </div>
    );
  };

  return (
    <div className="mc duo">
      <TurnBanner
        room={room}
        seats={view.seats}
        turn={view.turn}
        marks={[`🫘 ${pits[STORE[0]]}`, `🫘 ${pits[STORE[1]]}`]}
      />
      <div className={`mc-note ${lm?.capture || lm?.extraTurn ? 'mc-note-hi' : ''}`} role="status">
        {note}
      </div>
      <div ref={boardRef} className={`mc-board duo-board ${myTurn ? 'my-turn' : ''}`} aria-label="Mancala board">
        {store(opp, 'left')}
        <div className="mc-row top">{[...ownPits(opp)].reverse().map((i) => pit(i, true))}</div>
        <div className="mc-row bottom">{ownPits(persp).map((i) => pit(i, false))}</div>
        {store(persp, 'right')}
      </div>
      {pointers}
      <div className="mc-hint muted small">
        {mySeat === -1 ? 'Spectating' : 'Your pits are on the bottom row · seeds travel counter-clockwise → your store on the right'}
      </div>
    </div>
  );
}
