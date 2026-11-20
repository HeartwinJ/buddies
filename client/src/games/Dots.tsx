import { useRef, useState } from 'react';
import type { Dir, DotsView } from '../../../shared/games/dots.ts';
import type { GameProps } from './types.ts';
import { TurnBanner, useMoveSound, useTurnAlert } from './common.tsx';
import { useSharedPointer } from './pointer.tsx';
import './dots.css';

const PAD = 0.45; // margin around the outer dots, in box units

interface Edge {
  dir: Dir;
  r: number;
  c: number;
  owner: 0 | 1 | null;
  key: string;
}

/** Endpoints of an edge in board units. */
function ends(e: { dir: Dir; r: number; c: number }) {
  return e.dir === 'h' ? { x1: e.c, y1: e.r, x2: e.c + 1, y2: e.r } : { x1: e.c, y1: e.r, x2: e.c, y2: e.r + 1 };
}

/** Diamond-shaped hit area: the edge plus the two triangles toward the neighbouring box centres. Tiles the board. */
function hitPoints(e: { dir: Dir; r: number; c: number }) {
  const { r, c } = e;
  return e.dir === 'h'
    ? `${c},${r} ${c + 0.5},${r - 0.5} ${c + 1},${r} ${c + 0.5},${r + 0.5}`
    : `${c},${r} ${c + 0.5},${r + 0.5} ${c},${r + 1} ${c - 0.5},${r + 0.5}`;
}

export function Dots({ view, room, me, send, nameOf }: GameProps<DotsView>) {
  const { n } = view;
  const mySeat = view.seats.indexOf(me);
  const over = room.status === 'ended';
  const myTurn = !over && mySeat === view.turn;
  const colorOf = (seat: number) => room.players.find((p) => p.id === view.seats[seat])?.color ?? 'var(--muted)';
  const [hover, setHover] = useState<string | null>(null);
  const drawn = view.h.filter((o) => o !== null).length + view.v.filter((o) => o !== null).length;
  useMoveSound(drawn, view.lastBoxes.length > 0 ? 'capture' : 'move');
  useTurnAlert(myTurn);
  const boardRef = useRef<SVGSVGElement>(null);
  const pointers = useSharedPointer(boardRef, { active: myTurn, from: view.seats[view.turn] });

  const edges: Edge[] = [];
  view.h.forEach((owner, i) => edges.push({ dir: 'h', r: Math.floor(i / n), c: i % n, owner, key: `h${i}` }));
  view.v.forEach((owner, i) => edges.push({ dir: 'v', r: Math.floor(i / (n + 1)), c: i % (n + 1), owner, key: `v${i}` }));
  const last = view.lastLine;
  const lastKey = last ? `${last.dir}${last.dir === 'h' ? last.r * n + last.c : last.r * (n + 1) + last.c}` : null;
  const lastBoxes = new Set(view.lastBoxes);

  const draw = (e: Edge) => {
    if (!myTurn || e.owner !== null) return;
    setHover(null);
    send({ type: 'line', dir: e.dir, r: e.r, c: e.c });
  };

  const turnName = nameOf(view.seats[view.turn]);
  let hint = ' ';
  if (!over && view.lastBoxes.length > 0) hint = myTurn ? 'You closed a box: go again!' : `${turnName} closed a box and goes again`;
  else if (myTurn) hint = 'Draw a line between two dots';

  const size = n + 2 * PAD;
  return (
    <div className="dab duo">
      <TurnBanner room={room} seats={view.seats} turn={view.turn} marks={view.scores.map((s) => `■ ${s}`)} />
      <svg
        ref={boardRef}
        className={`dab-board duo-board ${myTurn ? 'can-play' : ''}`}
        viewBox={`${-PAD} ${-PAD} ${size} ${size}`}
        role="grid"
        aria-label={`Dots and Boxes, ${n} by ${n} boxes`}
        style={{ ['--n' as string]: n, ['--mine' as string]: mySeat >= 0 ? colorOf(mySeat) : undefined }}
      >
        {view.boxes.map((owner, i) => {
          if (owner === null) return null;
          const r = Math.floor(i / n);
          const c = i % n;
          const initial = (nameOf(view.seats[owner]).trim()[0] ?? '?').toUpperCase();
          return (
            <g
              key={i}
              className={`dab-box ${lastBoxes.has(i) ? 'fresh' : ''}`}
              style={{ ['--pc' as string]: colorOf(owner), transformOrigin: `${c + 0.5}px ${r + 0.5}px` }}
            >
              <rect x={c + 0.06} y={r + 0.06} width={0.88} height={0.88} rx={0.08} />
              <text x={c + 0.5} y={r + 0.53} textAnchor="middle" dominantBaseline="middle">
                {initial}
              </text>
            </g>
          );
        })}
        {edges.map((e) =>
          e.owner === null ? (
            <line key={e.key} className={`dab-slot ${hover === e.key && myTurn ? 'hover' : ''}`} {...ends(e)} />
          ) : (
            <line
              key={e.key}
              className={`dab-line ${e.key === lastKey ? 'last' : ''}`}
              style={{ ['--pc' as string]: colorOf(e.owner) }}
              {...ends(e)}
            />
          ),
        )}
        {Array.from({ length: (n + 1) * (n + 1) }, (_, i) => (
          <circle key={i} className="dab-dot" cx={i % (n + 1)} cy={Math.floor(i / (n + 1))} r={0.085} />
        ))}
        {myTurn &&
          edges
            .filter((e) => e.owner === null)
            .map((e) => (
              <polygon
                key={e.key}
                className="dab-hit"
                points={hitPoints(e)}
                onPointerEnter={(ev) => ev.pointerType === 'mouse' && setHover(e.key)}
                onPointerLeave={() => setHover((h) => (h === e.key ? null : h))}
                onClick={() => draw(e)}
                role="button"
                aria-label={`${e.dir === 'h' ? 'Horizontal' : 'Vertical'} line at row ${e.r + 1}, column ${e.c + 1}`}
              />
            ))}
      </svg>
      {pointers}
      {!over && (
        <p className="dab-hint muted small" aria-live="polite">
          {hint}
        </p>
      )}
    </div>
  );
}
