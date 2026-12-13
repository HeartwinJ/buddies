import { memo, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { IconCheck, IconFlipVertical, IconRotate2, IconRotateClockwise2, IconX } from '@tabler/icons-react';
import {
  EMPTY,
  PIECES,
  cornerSquares,
  placedCells,
  placementError,
  placements,
  squaresLeft,
  transform,
  type Cell,
  type CornerstoneView,
} from '../../../../shared/games/cornerstone.ts';
import type { GameProps } from '../types.ts';
import { useTurnAlert } from '../common.tsx';
import { csfx } from './sfx.ts';
import './cornerstone.css';

/** The four piece colours, in turn order (start corners clockwise from top-left). */
export const COLOURS = [
  { name: 'Teal', hex: '#35c2b0' },
  { name: 'Amber', hex: '#e9b44c' },
  { name: 'Rose', hex: '#e8637f' },
  { name: 'Violet', hex: '#9b87f5' },
];

interface Sel {
  piece: number;
  rot: number;
  flip: boolean;
}

const fmt = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');
const extent = (cells: Cell[]) => [Math.max(...cells.map((c) => c[0])), Math.max(...cells.map((c) => c[1]))] as const;

/** The square an oriented piece is held by: the one nearest the middle of its box. */
export function grip(cells: Cell[]): Cell {
  const [h, w] = extent(cells);
  let best = cells[0];
  let bd = Infinity;
  for (const c of cells) {
    const d = (c[0] - h / 2) ** 2 + (c[1] - w / 2) ** 2;
    if (d < bd - 1e-9) {
      bd = d;
      best = c;
    }
  }
  return best;
}

/** Top-left of an oriented piece held at board square (row, col), kept inside the board. */
export function anchorAt(size: number, cells: Cell[], row: number, col: number): [number, number] {
  const [h, w] = extent(cells);
  const g = grip(cells);
  return [Math.max(0, Math.min(size - 1 - h, row - g[0])), Math.max(0, Math.min(size - 1 - w, col - g[1]))];
}

/** Rounded corners only where neither neighbouring side joins another square of the same piece. */
function radius(t: boolean, r: boolean, b: boolean, l: boolean) {
  const k = (a: boolean, c: boolean) => (a || c ? '0' : '3px');
  return `${k(t, l)} ${k(t, r)} ${k(b, r)} ${k(b, l)}`;
}

/** Inset of a tile side: joined sides reach across the grid line to meet their neighbour. */
const side = (joined: boolean) => (joined ? '-1px' : '1px');

const BoardGrid = memo(function BoardGrid({
  board,
  size,
  starts,
  hints,
  last,
  moveNo,
}: {
  board: number[];
  size: number;
  starts: number[];
  hints: Set<number>;
  last: Set<number>;
  moveNo: number;
}) {
  return (
    <>
      {board.map((c, i) => {
        const r = Math.floor(i / size);
        const col = i % size;
        const startOf = starts.indexOf(i);
        if (c === EMPTY)
          return (
            <div key={i} className="cs-cell" data-i={i}>
              {startOf >= 0 && <span className="cs-start" style={{ ['--c' as string]: COLOURS[startOf].hex }} />}
              {hints.has(i) && <span className="cs-dot" />}
            </div>
          );
        // Same-colour squares that share a side are always one piece (the rules forbid two touching).
        const t = r > 0 && board[i - size] === c;
        const b = r < size - 1 && board[i + size] === c;
        const l = col > 0 && board[i - 1] === c;
        const rt = col < size - 1 && board[i + 1] === c;
        const isLast = last.has(i);
        return (
          <div key={i} className="cs-cell" data-i={i} data-c={c}>
            <span
              key={isLast ? `m${moveNo}` : 'still'}
              className={`cs-tile${isLast ? ' last' : ''}`}
              style={{
                ['--c' as string]: COLOURS[c].hex,
                inset: `${side(t)} ${side(rt)} ${side(b)} ${side(l)}`,
                borderRadius: radius(t, rt, b, l),
              }}
            />
          </div>
        );
      })}
    </>
  );
});

/** A small drawing of a piece for the tray and the controls. */
function PieceIcon({ cells, colour }: { cells: Cell[]; colour: string }) {
  const [h, w] = extent(cells);
  return (
    <svg
      className="cs-icon"
      viewBox={`0 0 ${(w + 1) * 10} ${(h + 1) * 10}`}
      style={{
        width: `calc(var(--u) * ${w + 1})`,
        height: `calc(var(--u) * ${h + 1})`,
      }}
      aria-hidden
    >
      {cells.map(([r, c]) => (
        <rect key={`${r},${c}`} x={c * 10 + 0.5} y={r * 10 + 0.5} width={9} height={9} rx={1.5} fill={colour} />
      ))}
    </svg>
  );
}

export default function CornerstoneGame({ view, room, me, send, nameOf }: GameProps<CornerstoneView>) {
  const over = room.status === 'ended' || view.over;
  const { size, turn } = view;
  const iMove = !over && view.mover === me;
  const myColours = view.owners.flatMap((p, c) => (p === me ? [c] : []));
  const shared = view.owners.indexOf(null);
  useTurnAlert(iMove);

  // Which colour's pieces the tray shows: the colour you're placing, otherwise one you can pick from the tabs.
  const [trayPick, setTrayPick] = useState<number | null>(null);
  const fallback = myColours.find((c) => !view.out[c]) ?? myColours[0] ?? turn;
  const trayColour = iMove ? turn : (trayPick ?? fallback);

  const [sel, setSel] = useState<Sel | null>(null);
  const [hover, setHover] = useState<{ row: number; col: number } | null>(null);
  /** Touch: the ghost stays where it was tapped until Place. */
  const [pinned, setPinned] = useState(false);
  const lastPtr = useRef<string>('mouse');
  const boardRef = useRef<HTMLDivElement>(null);

  // A new move resets the selection, and plays the drop / out-of-moves sounds.
  const [outNote, setOutNote] = useState<{ key: number; text: string } | null>(null);
  const prevMove = useRef(view.moveNo);
  useEffect(() => {
    if (prevMove.current === view.moveNo) return;
    prevMove.current = view.moveNo;
    setSel(null);
    setHover(null);
    setPinned(false);
    setTrayPick(null);
    if (view.lastMove) csfx.place(view.lastMove.cells.length);
    if (view.newlyOut.length) {
      const names = view.newlyOut.map((c) => COLOURS[c].name);
      const text = `${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} are` : `${names[0]} is`} out of moves`;
      setOutNote({ key: view.moveNo, text });
      const t = setTimeout(() => csfx.out(), 260);
      const t2 = setTimeout(() => setOutNote(null), 2800);
      return () => {
        clearTimeout(t);
        clearTimeout(t2);
      };
    }
  }, [view.moveNo, view.lastMove, view.newlyOut]);

  const hand = view.hands[trayColour];
  const canPick = iMove && trayColour === turn;
  const playable = useMemo(() => new Set(view.playable), [view.playable]);
  const hints = useMemo(() => new Set(iMove ? cornerSquares(view, turn) : []), [view, iMove, turn]);
  const last = useMemo(() => new Set(view.lastMove?.cells ?? []), [view.lastMove]);

  const cells = sel ? transform(sel.piece, sel.rot, sel.flip) : null;
  type Ghost = { row: number; col: number; squares: number[]; err: string | null };
  /** The held piece placed with its grip on board square `pos`, and why it can't go there (if it can't). */
  const ghostAt = (pos: { row: number; col: number } | null): Ghost | null => {
    if (!cells || !pos || !iMove) return null;
    const [row, col] = anchorAt(size, cells, pos.row, pos.col);
    const squares = placedCells(size, cells, row, col)!;
    return { row, col, squares, err: placementError(view, turn, squares) };
  };
  const ghost = ghostAt(hover);

  const pick = (piece: number) => {
    if (!canPick) return;
    if (sel?.piece === piece) {
      setSel(null);
      setPinned(false);
      return;
    }
    csfx.pick();
    let next: Sel = { piece, rot: 0, flip: false };
    if (lastPtr.current !== 'mouse') {
      // Touch / keyboard: start the piece on a spot where it fits, in a way it fits.
      const p = placements(view, turn, { pieces: [piece], limit: 1 })[0];
      if (p) {
        next = { piece, rot: p.rot, flip: p.flip };
        const g = grip(transform(piece, p.rot, p.flip));
        setHover({ row: p.row + g[0], col: p.col + g[1] });
        setPinned(true);
      }
    }
    setSel(next);
  };

  const rotate = (d: number) => {
    if (!sel) return;
    csfx.turn();
    setSel((s) => s && { ...s, rot: (s.rot + d + 4) % 4 });
  };
  /** Mirror left–right as the piece looks now (a flip first, then the same turns the other way). */
  const flip = () => {
    if (!sel) return;
    csfx.turn();
    setSel((s) => s && { ...s, flip: !s.flip, rot: (4 - s.rot) % 4 });
  };
  const cancel = () => {
    setSel(null);
    setPinned(false);
  };
  const placeNow = (g = ghost) => {
    if (!sel || !g) return;
    if (g.err) {
      csfx.nope();
      return;
    }
    void send({
      type: 'place',
      piece: sel.piece,
      rot: sel.rot,
      flip: sel.flip,
      row: g.row,
      col: g.col,
    });
  };

  // Keys: R / Shift+R turn, F flips, arrows move the piece, Enter places, Esc puts it back.
  useEffect(() => {
    if (!sel) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'r') rotate(e.shiftKey ? -1 : 1);
      else if (k === 'e') rotate(-1);
      else if (k === 'f') flip();
      else if (k === 'escape') cancel();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const onBoardKey = (e: KeyboardEvent) => {
    if (!sel) return;
    const d: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    };
    if (d[e.key]) {
      const h = hover ?? {
        row: Math.floor(size / 2),
        col: Math.floor(size / 2),
      };
      setHover({
        row: Math.max(0, Math.min(size - 1, h.row + d[e.key][0])),
        col: Math.max(0, Math.min(size - 1, h.col + d[e.key][1])),
      });
      setPinned(true);
      e.preventDefault();
    } else if (e.key === 'Enter' || e.key === ' ') {
      placeNow();
      e.preventDefault();
    }
  };

  const squareAt = (e: PointerEvent) => {
    const r = boardRef.current!.getBoundingClientRect();
    const clamp = (v: number) => Math.max(0, Math.min(size - 1, Math.floor(v * size)));
    return {
      row: clamp((e.clientY - r.top) / r.height),
      col: clamp((e.clientX - r.left) / r.width),
    };
  };
  const onPointerMove = (e: PointerEvent) => {
    if (!sel) return;
    if (e.pointerType === 'mouse' || e.buttons) setHover(squareAt(e));
  };
  const onPointerDown = (e: PointerEvent) => {
    if (!sel || e.pointerType === 'mouse') return;
    setHover(squareAt(e));
    setPinned(true);
  };
  const onPointerUp = (e: PointerEvent) => {
    if (!sel || e.pointerType !== 'mouse' || e.button !== 0) return;
    // Use the square under the click itself: a click without a move first has no hover yet.
    const pos = squareAt(e);
    setHover(pos);
    setPinned(false);
    placeNow(ghostAt(pos));
  };

  // Status line under the board.
  const colourName = COLOURS[turn].name;
  let note: string;
  if (over) note = 'Game over — nobody can place another piece';
  else if (iMove) note = ghost?.err ?? `Your turn — place ${/^[AEIOU]/.test(colourName) ? 'an' : 'a'} ${colourName} piece${turn === shared ? ' (the shared colour)' : ''}`;
  else note = `${nameOf(view.mover!)} is placing ${colourName}${turn === shared ? ' (shared)' : ''}`;

  const best = over ? Math.max(...view.players.map((p) => view.scores[p])) : null;
  const tabs = view.owners.map((_, c) => c);

  return (
    <div
      className="cs"
      onPointerDownCapture={(e) => (lastPtr.current = e.pointerType)}
      onKeyDownCapture={() => (lastPtr.current = 'keyboard')}
    >
      <div className="cs-layout">
        <div className="cs-main">
          <div
            ref={boardRef}
            className={`cs-board${sel && iMove ? ' holding' : ''}${iMove ? ' my-turn' : ''}`}
            style={{
              ['--n' as string]: size,
              ['--turn' as string]: COLOURS[turn].hex,
            }}
            role="group"
            aria-label={`Board, ${size} by ${size}`}
            tabIndex={sel ? 0 : -1}
            onKeyDown={onBoardKey}
            onPointerMove={onPointerMove}
            onPointerDown={onPointerDown}
            onPointerUp={onPointerUp}
            onPointerLeave={(e) => e.pointerType === 'mouse' && !pinned && setHover(null)}
            onContextMenu={(e) => {
              if (!sel) return;
              e.preventDefault();
              rotate(1);
            }}
          >
            <BoardGrid board={view.board} size={size} starts={view.starts} hints={hints} last={last} moveNo={view.moveNo} />
            {ghost && (
              <div className={`cs-ghost ${ghost.err ? 'bad' : 'ok'}`} style={{ ['--c' as string]: COLOURS[turn].hex }} aria-hidden>
                {ghost.squares.map((i) => (
                  <span
                    key={i}
                    style={{
                      left: `${((i % size) / size) * 100}%`,
                      top: `${(Math.floor(i / size) / size) * 100}%`,
                    }}
                  />
                ))}
              </div>
            )}
            {outNote && (
              <div key={outNote.key} className="cs-banner" role="status">
                {outNote.text}
              </div>
            )}
          </div>
        </div>

        <aside className="cs-side">
          <div className="cs-players" role="list" aria-label="Players">
            {view.players.map((p) => {
              const cols = view.owners.flatMap((o, c) => (o === p ? [c] : []));
              const active = !over && view.owners[turn] === p;
              const left = cols.reduce((n, c) => n + squaresLeft(view.hands[c]), 0);
              return (
                <div key={p} role="listitem" className={`cs-player${active ? ' active' : ''}`}>
                  <span className="cs-swatches">
                    {cols.map((c) => (
                      <span
                        key={c}
                        className={`cs-swatch${view.out[c] ? ' out' : ''}`}
                        style={{ ['--c' as string]: COLOURS[c].hex }}
                        title={`${COLOURS[c].name}${view.out[c] ? ' — out of moves' : ''}`}
                      />
                    ))}
                  </span>
                  <span className="cs-pname">
                    {nameOf(p)}
                    {p === me && <span className="cs-you"> (you)</span>}
                    {best !== null && view.scores[p] === best && ' 🏆'}
                  </span>
                  <span className="cs-left" title="Squares left in hand">
                    {left} left
                  </span>
                  <span className="cs-score" title="Score">
                    {fmt(view.scores[p])}
                  </span>
                </div>
              );
            })}
            {shared >= 0 && (
              <div role="listitem" className={`cs-player shared${!over && turn === shared ? ' active' : ''}`}>
                <span className="cs-swatches">
                  <span className={`cs-swatch${view.out[shared] ? ' out' : ''}`} style={{ ['--c' as string]: COLOURS[shared].hex }} />
                </span>
                <span className="cs-pname">
                  Shared
                  {!over && turn === shared && (
                    <span className="cs-you"> · {view.mover === me ? 'your go' : `${nameOf(view.mover!)}’s go`}</span>
                  )}
                </span>
                <span className="cs-left">{squaresLeft(view.hands[shared])} left</span>
                <span className="cs-score" />
              </div>
            )}
          </div>

          <div className={`cs-note${iMove && ghost?.err ? ' warn' : ''}${iMove && !ghost?.err ? ' mine' : ''}`} role="status">
            {note}
          </div>

          {iMove && (
            <div className="cs-controls">
              {sel ? (
                <>
                  <button className="btn btn-icon" onClick={() => rotate(-1)} aria-label="Turn left" title="Turn left (Shift+R)">
                    <IconRotate2 size={18} />
                  </button>
                  <button className="btn btn-icon" onClick={() => rotate(1)} aria-label="Turn right" title="Turn right (R or right-click)">
                    <IconRotateClockwise2 size={18} />
                  </button>
                  <button className="btn btn-icon" onClick={flip} aria-label="Flip" title="Flip (F)">
                    <IconFlipVertical size={18} />
                  </button>
                  {pinned && (
                    <button className="btn btn-primary cs-place" onClick={() => placeNow()} disabled={!ghost || !!ghost.err}>
                      <IconCheck size={16} /> Place
                    </button>
                  )}
                  <button className="btn btn-ghost btn-icon" onClick={cancel} aria-label="Put the piece back" title="Put back (Esc)">
                    <IconX size={18} />
                  </button>
                </>
              ) : (
                <span className="cs-hint">
                  Pick a piece below
                  {view.playable.length < hand.length ? ' — dimmed ones don’t fit anywhere' : ''}
                </span>
              )}
            </div>
          )}

          <div className="cs-tabs" role="tablist" aria-label="Colours" style={{ ['--tabs' as string]: tabs.length }}>
            {tabs.map((c) => (
              <button
                key={c}
                role="tab"
                aria-selected={c === trayColour}
                className={`cs-tab${c === trayColour ? ' on' : ''}${view.out[c] ? ' out' : ''}`}
                style={{ ['--c' as string]: COLOURS[c].hex }}
                disabled={iMove && c !== turn}
                onClick={() => setTrayPick(c)}
              >
                <span className="cs-swatch" />
                {COLOURS[c].name}
                <span className="cs-tab-n">{squaresLeft(view.hands[c])}</span>
              </button>
            ))}
          </div>

          <div className="cs-tray" role="group" aria-label={`${COLOURS[trayColour].name} pieces`}>
            {PIECES.map((p, id) => {
              const inHand = hand.includes(id);
              const fits = !canPick || playable.has(id);
              const on = sel?.piece === id && canPick;
              return (
                <button
                  key={id}
                  className={`cs-piece${on ? ' sel' : ''}${inHand ? '' : ' used'}${inHand && !fits ? ' dim' : ''}`}
                  disabled={!inHand || !canPick || !fits}
                  aria-pressed={on}
                  aria-label={`${p.length}-square piece${inHand ? (fits ? '' : ', doesn’t fit') : ', played'}`}
                  onClick={() => pick(id)}
                >
                  <PieceIcon cells={on && cells ? cells : p} colour={COLOURS[trayColour].hex} />
                </button>
              );
            })}
          </div>
        </aside>
      </div>
    </div>
  );
}
