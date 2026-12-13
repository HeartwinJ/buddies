/**
 * Reusable playing-card UI for the card games: a single card (face or back), a fanned selectable hand,
 * a face-down pile with a count, and a small "n cards" indicator for opponents' hands.
 * Card codes come from shared/games/cards.ts ("As", "Td", …). Sizes: sm / md / lg (smaller on phones).
 */
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { JOKER_RED, RANK_NAME, SUIT_NAME, SUIT_SYMBOL, isJoker, isRed, rankLabel, rankOf, suitOf, type Card } from '../../../../shared/games/cards.ts';
import './cards.css';

export type CardSize = 'xs' | 'sm' | 'md' | 'lg';

/** "ace of spades". */
export const cardName = (c: Card) => (isJoker(c) ? (c === JOKER_RED ? 'red joker' : 'black joker') : `${RANK_NAME[rankOf(c)]} of ${SUIT_NAME[suitOf(c)]}`);

interface CardProps {
  /** Card code, or null for a face-down card. */
  card: Card | null;
  size?: CardSize;
  selected?: boolean;
  /** Greyed out (e.g. not playable right now). */
  dim?: boolean;
  /** Briefly highlighted (e.g. just drawn / just played). */
  fresh?: boolean;
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
  style?: CSSProperties;
  title?: string;
}

export function PlayingCard({ card, size = 'md', selected, dim, fresh, onClick, disabled, className = '', style, title }: CardProps) {
  const cls = `pc pc-${size} ${card ? `pc-face ${isRed(card) ? 'red' : 'black'}` : 'pc-back'}${selected ? ' sel' : ''}${dim ? ' dim' : ''}${fresh ? ' fresh' : ''}${onClick ? ' clickable' : ''} ${className}`;
  const label = title ?? (card ? cardName(card) : 'face-down card');
  const inner = card ? <Face card={card} /> : null;
  if (onClick) {
    return (
      <button type="button" className={cls} style={style} onClick={onClick} disabled={disabled} aria-pressed={selected} aria-label={label} title={title}>
        {inner}
      </button>
    );
  }
  return (
    <div className={cls} style={style} role="img" aria-label={label} title={title}>
      {inner}
    </div>
  );
}

function Face({ card }: { card: Card }) {
  if (isJoker(card))
    return (
      <>
        <span className="pc-corner tl" aria-hidden>
          <b>★</b>
        </span>
        <span className="pc-center pc-joker" aria-hidden>
          ★<small>JOKER</small>
        </span>
      </>
    );
  const r = rankOf(card);
  const sym = SUIT_SYMBOL[suitOf(card)];
  const court = r === 'J' || r === 'Q' || r === 'K';
  return (
    <>
      <span className="pc-corner tl" aria-hidden>
        <b>{rankLabel(r)}</b>
        <i>{sym}</i>
      </span>
      <span className={`pc-center${court ? ' court' : ''}${r === 'A' ? ' ace' : ''}`} aria-hidden>
        {court ? (
          <>
            <b>{r}</b>
            <i>{sym}</i>
          </>
        ) : (
          sym
        )}
      </span>
      <span className="pc-corner br" aria-hidden>
        <b>{rankLabel(r)}</b>
        <i>{sym}</i>
      </span>
    </>
  );
}

/**
 * A player's hand: cards overlap just enough to fit the available width and fan slightly.
 * Tap/click toggles selection when `onToggle` is given.
 */
export function CardHand({
  cards,
  selected = [],
  onToggle,
  playable,
  fresh = [],
  size = 'lg',
  fan = true,
  label = 'Your hand',
}: {
  cards: Card[];
  selected?: Card[];
  onToggle?: (c: Card) => void;
  /** Cards for which this returns false are dimmed (and not clickable). */
  playable?: (c: Card) => boolean;
  fresh?: Card[];
  size?: CardSize;
  fan?: boolean;
  label?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const first = el.firstElementChild as HTMLElement | null;
      if (!first) return;
      const w = first.offsetWidth;
      // Leave room for the fan's rotation at both ends.
      const avail = el.clientWidth - 8 - (fan ? w * 0.3 : 0);
      const n = cards.length;
      const natural = w + 6;
      const s = n <= 1 ? natural : Math.min(natural, Math.max(w * 0.18, (avail - w) / (n - 1)));
      setStep(Math.round((s - w) * 10) / 10);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [cards.length, size, fan]);
  const n = cards.length;
  const mid = (n - 1) / 2;
  const angle = fan ? Math.min(2, 16 / Math.max(n, 1)) : 0;
  return (
    <div
      ref={ref}
      className={`pc-hand pc-hand-${size}${onToggle ? ' interactive' : ''}`}
      style={{ ['--pc-overlap' as string]: step == null ? '-20px' : `${step}px` }}
      role="group"
      aria-label={label}
    >
      {cards.map((c, i) => {
        const can = !playable || playable(c);
        const off = i - mid;
        return (
          <PlayingCard
            key={c}
            card={c}
            size={size}
            selected={selected.includes(c)}
            dim={!can}
            fresh={fresh.includes(c)}
            onClick={onToggle ? () => onToggle(c) : undefined}
            disabled={onToggle ? !can : undefined}
            style={{ ['--rot' as string]: `${off * angle}deg`, ['--arc' as string]: `${off * off * angle * 0.25}px`, ['--i' as string]: i, zIndex: i + 1 }}
          />
        );
      })}
      {n === 0 && <div className="pc-hand-empty">No cards</div>}
    </div>
  );
}

/** A face-down pile (stock / pond) with a count, optionally clickable (e.g. draw). */
export function CardPile({
  count,
  label,
  onClick,
  disabled,
  size = 'md',
  top,
  highlight,
}: {
  count: number;
  label: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  size?: CardSize;
  /** Show this face-up card on top instead of a back (discard pile). */
  top?: Card | null;
  highlight?: boolean;
}) {
  const layers = Math.min(3, Math.max(0, count - 1));
  const body = (
    <>
      <span className="pc-pile-stack">
        {Array.from({ length: layers }, (_, i) => (
          <span key={i} className={`pc pc-${size} pc-back pc-pile-layer`} style={{ ['--k' as string]: layers - i }} aria-hidden />
        ))}
        {count > 0 || top ? (
          <PlayingCard card={top ?? null} size={size} className="pc-pile-top" />
        ) : (
          <span className={`pc pc-${size} pc-empty`} aria-hidden />
        )}
      </span>
      <span className="pc-pile-label">
        {label} <span className="pc-pile-count">{count}</span>
      </span>
    </>
  );
  if (onClick) {
    return (
      <button type="button" className={`pc-pile clickable${highlight ? ' hl' : ''}`} onClick={onClick} disabled={disabled}>
        {body}
      </button>
    );
  }
  return <div className={`pc-pile${highlight ? ' hl' : ''}`}>{body}</div>;
}

/** Tiny overlapped card backs + the number of cards, for an opponent's hand. */
export function HandCount({ count }: { count: number }) {
  const shown = Math.min(count, 5);
  return (
    <span className="pc-count" aria-label={`${count} card${count === 1 ? '' : 's'}`} title={`${count} card${count === 1 ? '' : 's'}`}>
      <span className="pc-count-backs" aria-hidden>
        {Array.from({ length: shown }, (_, i) => (
          <span key={i} className="pc-mini" />
        ))}
      </span>
      <b>{count}</b>
    </span>
  );
}

/** A row of face-up cards (a meld, a trick, a showdown hand), slightly overlapped. */
export function CardRow({ cards, size = 'sm', fresh, className = '', overlap = true }: { cards: Card[]; size?: CardSize; fresh?: boolean; className?: string; overlap?: boolean }) {
  return (
    <span className={`pc-row${overlap ? ' tight' : ''} ${className}`}>
      {cards.map((c) => (
        <PlayingCard key={c} card={c} size={size} fresh={fresh} />
      ))}
    </span>
  );
}
