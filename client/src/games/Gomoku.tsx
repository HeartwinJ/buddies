import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import type { GomokuView } from '../../../shared/games/gomoku.ts';
import type { GameProps } from './types.ts';
import { TurnBanner, useMoveSound, useTurnAlert } from './common.tsx';
import { useRemoteHover, useSharedPointer } from './pointer.tsx';
import './gomoku.css';

const MARKS = ['●', '●'];
const PAD = 0.8; // board margin around the outer lines, in cell units

function starPoints(size: number): number[] {
  if (size === 19) return [3, 9, 15];
  if (size === 15) return [3, 7, 11];
  return [Math.floor(size / 2)];
}

export function Gomoku({ view, room, me, send }: GameProps<GomokuView>) {
  const { size, board } = view;
  const mySeat = view.seats.indexOf(me);
  const over = room.status === 'ended';
  const myTurn = !over && mySeat === view.turn;
  const colorOf = (seat: number) => room.players.find((p) => p.id === view.seats[seat])?.color ?? 'var(--muted)';
  useMoveSound(view.moves, 'move');
  useTurnAlert(myTurn);

  // Hover point (mouse) or selected point (touch: first tap selects, second tap on the same point places).
  const [preview, setPreview] = useState<number | null>(null);
  const [touchPreview, setTouchPreview] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);
  useEffect(() => {
    setPreview(null);
  }, [view.moves, myTurn]);

  const pointAt = (e: { clientX: number; clientY: number }): number | null => {
    const svg = svgRef.current;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    const x = Math.round(p.x);
    const y = Math.round(p.y);
    if (x < 0 || y < 0 || x >= size || y >= size) return null;
    // Ignore taps that are far from an intersection (between points near the edge margin).
    if (Math.hypot(p.x - x, p.y - y) > 0.75) return null;
    return y * size + x;
  };

  // Share the hovered empty point so the opponent sees it highlighted.
  const keyAt = (clientX: number, clientY: number) => {
    const i = pointAt({ clientX, clientY });
    return i !== null && board[i] === null ? String(i) : null;
  };
  const pointers = useSharedPointer(svgRef, { active: myTurn, from: view.seats[view.turn], keyAt });
  const remoteHover = useRemoteHover({ from: view.seats[view.turn] });

  const onMove = (e: RPointerEvent<SVGSVGElement>) => {
    if (e.pointerType !== 'mouse' || !myTurn) return;
    const i = pointAt(e);
    const next = i !== null && board[i] === null ? i : null;
    if (next !== preview || touchPreview) {
      setPreview(next);
      setTouchPreview(false);
    }
  };

  const onUp = (e: RPointerEvent<SVGSVGElement>) => {
    if (!myTurn || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const i = pointAt(e);
    if (i === null || board[i] !== null) return;
    if (e.pointerType !== 'mouse' && preview !== i) {
      setPreview(i);
      setTouchPreview(true);
      return;
    }
    setPreview(null);
    send({ type: 'place', x: i % size, y: Math.floor(i / size) });
  };

  const span = size - 1;
  const stars = starPoints(size);
  const win = view.winLine;
  const winSet = new Set(win ?? []);
  const xy = (i: number) => [i % size, Math.floor(i / size)] as const;

  return (
    <div className="gk duo">
      <TurnBanner room={room} seats={view.seats} turn={view.turn} marks={MARKS} />
      <svg
        ref={svgRef}
        className={`gk-board duo-board ${myTurn ? 'can-play' : ''} ${win ? 'has-win' : ''}`}
        viewBox={`${-PAD} ${-PAD} ${span + 2 * PAD} ${span + 2 * PAD}`}
        role="grid"
        aria-label={`Gomoku board ${size} by ${size}`}
        onPointerMove={onMove}
        onPointerLeave={(e) => e.pointerType === 'mouse' && setPreview(null)}
        onPointerUp={onUp}
      >
        <defs>
          <radialGradient id="gk-shine" cx="0.35" cy="0.3" r="0.7">
            <stop offset="0" stopColor="#fff" stopOpacity="0.55" />
            <stop offset="0.5" stopColor="#fff" stopOpacity="0" />
            <stop offset="1" stopColor="#000" stopOpacity="0.25" />
          </radialGradient>
        </defs>
        <rect className="gk-wood" x={-PAD} y={-PAD} width={span + 2 * PAD} height={span + 2 * PAD} rx={0.35} />
        <g className="gk-grid">
          {Array.from({ length: size }, (_, k) => (
            <g key={k}>
              <line x1={0} y1={k} x2={span} y2={k} />
              <line x1={k} y1={0} x2={k} y2={span} />
            </g>
          ))}
          {stars.flatMap((sx) => stars.map((sy) => <circle key={`${sx}-${sy}`} className="gk-star" cx={sx} cy={sy} r={0.12} />))}
        </g>
        {board.map((cell, i) => {
          if (cell === null) return null;
          const [x, y] = xy(i);
          return (
            <g
              key={i}
              className={`gk-stone ${i === view.lastMove ? 'last' : ''} ${winSet.has(i) ? 'win' : ''}`}
              style={{ ['--pc' as string]: colorOf(cell), transformOrigin: `${x}px ${y}px` }}
            >
              <circle cx={x} cy={y} r={0.45} className="gk-body" />
              <circle cx={x} cy={y} r={0.45} fill="url(#gk-shine)" />
              {i === view.lastMove && <circle cx={x} cy={y} r={0.13} className="gk-last" />}
            </g>
          );
        })}
        {win && (() => {
          const [x1, y1] = xy(win[0]);
          const [x2, y2] = xy(win[win.length - 1]);
          return (
            <line
              className="gk-winline"
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              style={{ ['--pc' as string]: colorOf(board[win[0]] ?? 0) }}
            />
          );
        })()}
        {!myTurn &&
          remoteHover.map(({ key, color }) => {
            const i = Number(key);
            if (board[i] !== null) return null; // also drops unknown keys (undefined)
            return <circle key={key} className="gk-remote" cx={i % size} cy={Math.floor(i / size)} r={0.42} style={{ ['--pc' as string]: color }} />;
          })}
        {preview !== null && myTurn && board[preview] === null && (
          <circle
            className={`gk-ghost ${touchPreview ? 'selected' : ''}`}
            cx={preview % size}
            cy={Math.floor(preview / size)}
            r={0.45}
            style={{ ['--pc' as string]: colorOf(mySeat) }}
          />
        )}
      </svg>
      {pointers}
      {!over && (
        <p className="gk-hint muted small" aria-live="polite">
          {myTurn && touchPreview && preview !== null ? 'Tap the same point again to place' : myTurn ? 'Place a stone' : ' '}
        </p>
      )}
    </div>
  );
}
