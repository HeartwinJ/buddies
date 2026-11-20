import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { MemoryView } from '../../../shared/games/memory.ts';
import type { GameProps } from './types.ts';
import { useMoveSound, useTurnAlert } from './common.tsx';
import { useSharedPointer } from './pointer.tsx';
import './memory.css';

/** Card height / width. */
const ASPECT = 1.12;
const MAX_CARD = 128;
/** How long a card that flipped back keeps its face in the DOM (covers the flip-back animation). */
const GHOST_MS = 600;

/** Picks the column count (the grid's long or short side) that gives the biggest cards in a w×h area. */
function fit(w: number, h: number, rows: number, cols: number) {
  const gap = Math.min(w, h) < 420 ? 5 : 8;
  const size = (c: number, r: number) => Math.min((w - gap * (c - 1)) / c, (h - gap * (r - 1)) / r / ASPECT);
  const wide = size(cols, rows);
  const narrow = size(rows, cols);
  const useNarrow = narrow > wide + 0.5;
  return {
    gap,
    cols: useNarrow ? rows : cols,
    card: Math.max(24, Math.floor(Math.min(MAX_CARD, useNarrow ? narrow : wide))),
  };
}

export function Memory({ view, room, me, send, nameOf }: GameProps<MemoryView>) {
  const over = room.status === 'ended';
  const mySeat = view.seats.indexOf(me);
  // During a mismatch reveal the next player may already flip (which skips the wait).
  const myTurn = !over && mySeat >= 0 && mySeat === view.next;
  const colorOf = (seat: number) => room.players.find((p) => p.id === view.seats[seat])?.color ?? 'var(--muted)';

  // Sounds: a flip, then a match / miss on the second card.
  const second = view.flips > 0 && view.flips % 2 === 0;
  useMoveSound(view.flips, second && view.last?.match ? 'capture' : 'move');
  useTurnAlert(myTurn);

  // Keep the face of a card that just flipped back for the length of the animation, then drop it from the DOM.
  const prevFaces = useRef(view.cards.map((c) => c.face));
  const [ghosts, setGhosts] = useState<Record<number, string>>({});
  useEffect(() => {
    const prev = prevFaces.current;
    prevFaces.current = view.cards.map((c) => c.face);
    const gone: Record<number, string> = {};
    view.cards.forEach((c, i) => {
      if (c.face === null && prev[i]) gone[i] = prev[i]!;
    });
    if (Object.keys(gone).length === 0) return;
    setGhosts((g) => ({ ...g, ...gone }));
    setTimeout(() => {
      setGhosts((g) => {
        const n = { ...g };
        for (const k of Object.keys(gone)) if (n[+k] === gone[+k]) delete n[+k];
        return n;
      });
    }, GHOST_MS);
  }, [view.cards]);

  // Size the grid to the space available.
  const areaRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Show where the player to move is pointing (the area is always mounted; cards carry data-ptr so the pointer
  // lands on the same card whatever the layout).
  const pointers = useSharedPointer(areaRef, { active: myTurn, from: view.seats[view.next] });
  const layout = box ? fit(box.w, box.h, view.rows, view.cols) : null;

  const up = new Set(view.up);
  const lastMatch = view.last?.match && !up.size ? new Set(view.last.cards) : null;
  const miss = view.phase === 'reveal' ? up : null;

  const canFlip = (i: number) => {
    const c = view.cards[i];
    if (!myTurn || c.by !== null) return false;
    return view.phase === 'reveal' || (!up.has(i) && view.up.length < 2);
  };
  const flip = (i: number) => {
    if (canFlip(i)) send({ type: 'flip', index: i });
  };

  const turnName = nameOf(view.seats[view.turn]);
  const nextName = nameOf(view.seats[view.next]);
  let hint = ' ';
  if (!over) {
    if (view.phase === 'reveal') hint = myTurn ? 'No match. Your turn: tap a card to carry on' : `No match. ${nextName} is next`;
    else if (view.streak > 0 && view.up.length === 0)
      hint = myTurn ? 'A pair! Go again' : `${turnName} found a pair and goes again`;
    else if (myTurn) hint = view.up.length === 0 ? 'Your turn: flip a card' : 'Flip another card';
    else hint = `${turnName} is choosing…`;
  }

  return (
    <div className="mem">
      <div className="mem-players" role="list">
        {view.seats.map((id, i) => {
          const active = !over && i === view.next;
          return (
            <div
              key={id}
              role="listitem"
              className={`mem-player ${active ? 'active' : ''}`}
              style={{ ['--pc' as string]: colorOf(i) }}
            >
              <span className="mem-dot" />
              <span className="mem-name">{nameOf(id)}</span>
              {id === me && <span className="mem-you">(you)</span>}
              <span className="mem-score" title={`${view.scores[i]} pair${view.scores[i] === 1 ? '' : 's'}`}>
                {view.scores[i]}
              </span>
            </div>
          );
        })}
      </div>
      <p className="mem-hint muted small" aria-live="polite">
        {hint}
        {!over && <span className="mem-left"> · {view.pairsLeft} pair{view.pairsLeft === 1 ? '' : 's'} left</span>}
      </p>
      <div className="mem-area" ref={areaRef}>
        {layout && (
          <div
            className={`mem-grid ${myTurn ? 'can-play' : ''}`}
            role="grid"
            aria-label={`Memory, ${view.rows} by ${view.cols} cards`}
            style={{
              gridTemplateColumns: `repeat(${layout.cols}, ${layout.card}px)`,
              gap: layout.gap,
              ['--cw' as string]: `${layout.card}px`,
              ['--mine' as string]: mySeat >= 0 ? colorOf(mySeat) : undefined,
            }}
          >
            {view.cards.map((c, i) => {
              const face = c.face ?? ghosts[i] ?? null;
              const shown = c.face !== null;
              const cls = [
                'mem-card',
                shown ? 'up' : '',
                c.by !== null ? 'matched' : '',
                lastMatch?.has(i) ? 'fresh' : '',
                miss?.has(i) ? 'miss' : '',
                canFlip(i) ? 'flippable' : '',
              ].join(' ');
              return (
                <button
                  key={i}
                  data-ptr={i}
                  type="button"
                  className={cls}
                  style={c.by !== null ? { ['--pc' as string]: colorOf(c.by) } : undefined}
                  onClick={() => flip(i)}
                  disabled={!canFlip(i)}
                  aria-label={
                    shown ? `${c.face}${c.by !== null ? `, found by ${nameOf(view.seats[c.by])}` : ''}` : `Card ${i + 1}, face down`
                  }
                >
                  <span className="mem-inner">
                    <span className="mem-back" aria-hidden />
                    <span className="mem-front" aria-hidden>
                      {face}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
      {pointers}
    </div>
  );
}
