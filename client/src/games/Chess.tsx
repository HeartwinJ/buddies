import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { END_TEXT, colorOf as pieceColor, sqName, type ChessView, type Move, type Piece, type Promo } from '../../../shared/games/chess.ts';
import type { GameProps } from './types.ts';
import { TurnBanner, useMoveSound, useTurnAlert } from './common.tsx';
import { useSharedPointer } from './pointer.tsx';
import './chess.css';

// Solid glyphs for both sides (coloured by CSS); U+FE0E asks for text, not emoji, presentation.
const GLYPH: Record<string, string> = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
const NAME: Record<string, string> = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
const VALUE: Record<string, number> = { q: 9, r: 5, b: 3, n: 3, p: 1, k: 0 };
const SIDE = ['White', 'Black'];
const SQUARES = Array.from({ length: 64 }, (_, i) => i);
const DRAG_PX = 6;

function PieceGlyph({ p, className = '' }: { p: Piece; className?: string }) {
  return (
    <span className={`ch-piece ${pieceColor(p) === 'w' ? 'w' : 'b'} ${className}`} aria-hidden>
      {GLYPH[p.toLowerCase()]}
      {'︎'}
    </span>
  );
}

interface Drag {
  from: number;
  x: number;
  y: number;
  sx: number;
  sy: number;
  active: boolean;
}

export function Chess({ view, room, me, send, nameOf }: GameProps<ChessView>) {
  const mySeat = view.seats.indexOf(me);
  const over = room.status === 'ended' || view.winner !== null || view.draw;
  const myTurn = !over && mySeat === view.turn;
  const flip = mySeat === 1;
  const [selected, setSelected] = useState<number | null>(null);
  const [promo, setPromo] = useState<{ from: number; to: number } | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [busy, setBusy] = useState(false);
  const suppressClick = useRef(false);
  const boardRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const [wide, setWide] = useState(true);
  const [movesOpen, setMovesOpen] = useState(false);

  const last = view.history.at(-1);
  useMoveSound(view.history.length, last?.san.includes('x') ? 'capture' : 'move');
  useTurnAlert(myTurn);
  const pointers = useSharedPointer(boardRef, { active: myTurn, from: view.seats[view.turn], flip });

  // Side panel next to the board when there's room; a collapsible move list under it otherwise.
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const measure = () => setWide(el.clientWidth >= 760);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Drop the selection / promotion picker whenever the position changes.
  useEffect(() => {
    setSelected(null);
    setPromo(null);
    setDrag(null);
  }, [view.history.length, over]);

  useLayoutEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [view.history.length, wide, movesOpen]);

  const board = (i: number) => view.pos.board[i];
  const myMoves = myTurn ? view.moves : [];
  const movable = new Set(myMoves.map((m) => m.from));
  const targetsOf = (from: number | null) => (from === null ? [] : myMoves.filter((m) => m.from === from));
  const fromSq = drag?.active ? drag.from : selected;
  const targets = new Set(targetsOf(fromSq).map((m) => m.to));
  const epTarget = fromSq !== null && board(fromSq)?.toLowerCase() === 'p' ? view.pos.ep : null;

  const tryMove = async (from: number, to: number) => {
    const opts = myMoves.filter((m: Move) => m.from === from && m.to === to);
    if (!opts.length) return false;
    if (opts[0].promo) {
      setPromo({ from, to });
      setSelected(from);
      return true;
    }
    setBusy(true);
    await send({ type: 'move', from, to });
    setBusy(false);
    return true;
  };

  const onSquare = async (sq: number) => {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    if (!myTurn || busy || promo) return;
    if (selected !== null && targets.has(sq)) {
      await tryMove(selected, sq);
      return;
    }
    setSelected(movable.has(sq) && sq !== selected ? sq : null);
  };

  // ---------- drag and drop ----------
  const onPointerDown = (e: RPointerEvent<HTMLButtonElement>, sq: number) => {
    if (!myTurn || busy || promo || !movable.has(sq) || e.button !== 0) return;
    setDrag({ from: sq, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, active: false });
  };
  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) return;
    const move = (e: PointerEvent) =>
      setDrag((d) => {
        if (!d) return d;
        const active = d.active || Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > DRAG_PX;
        if (active && !d.active) setSelected(d.from);
        return { ...d, x: e.clientX, y: e.clientY, active };
      });
    const up = (e: PointerEvent) => {
      setDrag((d) => {
        if (d?.active) {
          suppressClick.current = true;
          // A click may not follow (dropped elsewhere): clear the flag after this event loop turn.
          setTimeout(() => (suppressClick.current = false), 0);
          const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-sq]');
          const to = el ? Number(el.dataset.sq) : null;
          if (to !== null && to !== d.from) {
            void tryMove(d.from, to).then((ok) => {
              if (!ok) setSelected(null);
            });
          }
        }
        return null;
      });
    };
    const cancel = () => setDrag(null);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
    };
    // tryMove reads the current render's moves; the listener set is rebuilt per drag.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragging, view.history.length]);

  const choosePromo = async (p: Promo) => {
    if (!promo) return;
    const { from, to } = promo;
    setPromo(null);
    setBusy(true);
    await send({ type: 'move', from, to, promo: p });
    setBusy(false);
  };

  // ---------- derived display ----------
  const lastSet = new Set(last ? [last.from, last.to] : []);
  const opp = mySeat === -1 ? 1 : 1 - mySeat;
  const bottomSeat = flip ? 1 : 0;
  const topSeat = 1 - bottomSeat;
  const material = (seat: number) => view.captured[seat].reduce((n, p) => n + VALUE[p.toLowerCase()], 0);
  const adv = material(0) - material(1);

  const capturedRow = (seat: number) => {
    const list = [...view.captured[seat]].sort((a, b) => VALUE[b.toLowerCase()] - VALUE[a.toLowerCase()]);
    const lead = seat === 0 ? adv : -adv;
    return (
      <div className="ch-captured" aria-label={`${SIDE[seat]} has captured ${list.length ? list.map((p) => NAME[p.toLowerCase()]).join(', ') : 'nothing'}`}>
        <span className={`ch-cap-dot s${seat}`} aria-hidden />
        <span className="ch-cap-name">{nameOf(view.seats[seat])}</span>
        <span className="ch-cap-list">
          {list.map((p, k) => (
            <PieceGlyph key={k} p={p} className="ch-cap-piece" />
          ))}
        </span>
        {lead > 0 && <span className="ch-cap-lead">+{lead}</span>}
      </div>
    );
  };

  let status: string;
  if (over) {
    if (view.endReason === 'checkmate' && view.winner !== null) status = `Checkmate — ${SIDE[view.winner]} wins`;
    else if (view.endReason === 'resign' && view.winner !== null) status = `${SIDE[1 - view.winner]} resigned — ${SIDE[view.winner]} wins`;
    else status = view.endReason ? END_TEXT[view.endReason] : 'Game over';
  } else if (myTurn) {
    if (promo) status = 'Choose a piece to promote to';
    else status = view.check !== null ? 'Check! Your move' : `Your move — you play ${SIDE[mySeat]}`;
  } else if (mySeat !== -1) {
    status = `${nameOf(view.seats[view.turn])} is thinking…`;
  } else {
    status = `${SIDE[view.turn]} to move${view.check !== null ? ' — check' : ''}`;
  }

  const offerFromOpp = mySeat !== -1 && view.drawOffer === opp && !over;
  const offerMine = mySeat !== -1 && view.drawOffer === mySeat && !over;

  // Move list as numbered pairs.
  const pairs: { n: number; w?: string; b?: string; wi: number; bi: number }[] = [];
  view.history.forEach((m, i) => {
    if (i % 2 === 0) pairs.push({ n: i / 2 + 1, w: m.san, wi: i, bi: i + 1 });
    else pairs[pairs.length - 1].b = m.san;
  });
  const moveList = (
    <ol className="ch-moves-list" ref={listRef} aria-label="Moves">
      {pairs.length === 0 && <li className="ch-moves-empty">No moves yet</li>}
      {pairs.map((p) => (
        <li key={p.n}>
          <span className="ch-mn">{p.n}.</span>
          <span className={`ch-san ${p.wi === view.history.length - 1 ? 'cur' : ''}`}>{p.w}</span>
          <span className={`ch-san ${p.bi === view.history.length - 1 ? 'cur' : ''}`}>{p.b ?? ''}</span>
        </li>
      ))}
    </ol>
  );

  const ghost = drag?.active && board(drag.from);

  return (
    <div
      ref={rootRef}
      className={`ch duo ${wide ? 'ch-wide' : 'ch-narrow'}`}
      style={{ ['--p0' as string]: room.players.find((p) => p.id === view.seats[0])?.color, ['--p1' as string]: room.players.find((p) => p.id === view.seats[1])?.color }}
    >
      <TurnBanner room={room} seats={view.seats} turn={view.turn} marks={['♔︎', '♚︎']} />
      <div className="ch-status" role="status">
        <span className={myTurn ? 'mine' : view.check !== null && !over ? 'check' : ''}>{status}</span>
        {offerFromOpp && (
          <span className="ch-offer">
            <span>{nameOf(view.seats[opp])} offers a draw</span>
            <button className="btn btn-primary btn-xs" onClick={() => send({ type: 'acceptDraw' })}>
              Accept
            </button>
            <button className="btn btn-xs" onClick={() => send({ type: 'declineDraw' })}>
              Decline
            </button>
          </span>
        )}
        {offerMine && <span className="ch-offer muted">Draw offered…</span>}
      </div>

      <div className="ch-main duo-board">
        <div className="ch-boardcol">
          {capturedRow(topSeat)}
          <div
            ref={boardRef}
            className={`ch-board ${myTurn ? 'my-turn' : ''} ${drag?.active ? 'dragging' : ''}`}
            role="grid"
            aria-label="Chess board"
          >
            {SQUARES.map((d) => {
              const i = flip ? 63 - d : d;
              const r = Math.floor(i / 8);
              const c = i % 8;
              const p = board(i);
              const light = (r + c) % 2 === 0;
              const isTarget = targets.has(i);
              const cls = [
                'ch-sq',
                light ? 'light' : 'dark',
                lastSet.has(i) ? 'last' : '',
                i === selected ? 'sel' : '',
                isTarget ? (p || i === epTarget ? 'target cap' : 'target') : '',
                view.check === i ? 'check' : '',
                movable.has(i) ? 'movable' : '',
                drag?.active && drag.from === i ? 'from' : '',
              ].join(' ');
              const showFile = Math.floor(d / 8) === 7;
              const showRank = d % 8 === 0;
              return (
                <button
                  key={i}
                  className={cls}
                  data-sq={i}
                  data-ptr={i}
                  disabled={!myTurn || !!promo || (!isTarget && !movable.has(i))}
                  onClick={() => onSquare(i)}
                  onPointerDown={(e) => onPointerDown(e, i)}
                  aria-label={`${sqName(i)}${p ? `, ${pieceColor(p) === 'w' ? 'white' : 'black'} ${NAME[p.toLowerCase()]}` : ''}${isTarget ? ', move here' : ''}`}
                >
                  {showRank && <span className="ch-coord rank">{8 - r}</span>}
                  {showFile && <span className="ch-coord file">{'abcdefgh'[c]}</span>}
                  {p && <PieceGlyph p={p} className={i === last?.to ? 'moved' : ''} />}
                  {isTarget && <span className="ch-dot" aria-hidden />}
                </button>
              );
            })}
            {promo && (
              <div className="ch-promo" role="dialog" aria-label="Promote pawn">
                <div className="ch-promo-box">
                  <span className="ch-promo-title">Promote to</span>
                  <div className="ch-promo-row">
                    {(['q', 'r', 'b', 'n'] as Promo[]).map((k) => (
                      <button key={k} className="ch-promo-btn" onClick={() => choosePromo(k)} aria-label={`Promote to ${NAME[k]}`}>
                        <PieceGlyph p={mySeat === 0 ? k.toUpperCase() : k} />
                      </button>
                    ))}
                  </div>
                  <button
                    className="btn btn-ghost btn-xs"
                    onClick={() => {
                      setPromo(null);
                      setSelected(null);
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
          {capturedRow(bottomSeat)}
        </div>

        <aside className="ch-side">
          {wide ? (
            <div className="ch-moves">
              <div className="ch-moves-head">Moves</div>
              {moveList}
            </div>
          ) : (
            <details className="ch-moves" open={movesOpen} onToggle={(e) => setMovesOpen((e.target as HTMLDetailsElement).open)}>
              <summary>
                Moves ({view.history.length}){last ? ` · last ${last.san}` : ''}
              </summary>
              {moveList}
            </details>
          )}
          {mySeat !== -1 && !over && (
            <div className="ch-actions">
              <button className="btn btn-xs" disabled={offerMine} onClick={() => send({ type: 'offerDraw' })}>
                {offerFromOpp ? 'Accept draw' : offerMine ? 'Draw offered' : 'Offer draw'}
              </button>
            </div>
          )}
        </aside>
      </div>

      {ghost && drag && (
        <div className="ch-ghost" style={{ left: drag.x, top: drag.y }} aria-hidden>
          <PieceGlyph p={ghost} />
        </div>
      )}
      {pointers}
    </div>
  );
}
