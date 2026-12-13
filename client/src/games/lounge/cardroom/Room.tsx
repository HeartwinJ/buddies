/**
 * Card-room furniture for the lounge card games (Hearts, President, Crazy Eights, Go Fish, Rummy), on top of the lounge kit: the other
 * players' hands as fans of backs, the pile of what a seat has won, card backs flying between two points
 * (a deal, a pass), and a stock you tap to draw from. Your own hand is the shared CardHand under the table, dressed for the lounge (cardroom.css).
 */
import type { ReactNode } from 'react';
import { motion } from 'motion/react';
import type { Pt } from '../Kit.tsx';
import './cardroom.css';

const EASE = [0.2, 0.75, 0.25, 1] as const;

/** Someone's hand, face down: a fan of up to 13 backs turned towards the middle, with the count. */
export function BackFan({ at, count, w, rot }: { at: Pt; count: number; w: number; rot: number }) {
  const shown = Math.min(count, 13);
  const h = Math.round(w * 1.4);
  const step = Math.min(w * 0.42, (w * 4.2) / Math.max(1, shown));
  return (
    <div className="cr-fan" style={{ left: at.x, top: at.y }} role="img" aria-label={`${count} card${count === 1 ? '' : 's'}`}>
      <div className="cr-fan-in" style={{ rotate: `${rot}deg` }}>
        {Array.from({ length: shown }, (_, k) => {
          const off = k - (shown - 1) / 2;
          return <i key={k} style={{ width: w, height: h, marginLeft: -w / 2, marginTop: -h / 2, transform: `translateX(${off * step}px) translateY(${Math.abs(off) * 0.9}px) rotate(${off * 2.6}deg)` }} />;
        })}
      </div>
      {count > 0 && <b className="cr-fan-n">{count}</b>}
    </div>
  );
}

/** What a seat has won: a small squared-up stack of backs, with a badge (points, a marker…). */
export function WonPile({ at, count, w, children, hot, label }: { at: Pt; count: number; w: number; children?: ReactNode; hot?: boolean; label?: string }) {
  if (count <= 0) return null;
  const layers = Math.min(4, count);
  const h = Math.round(w * 1.4);
  return (
    <div className={`cr-pile${hot ? ' hot' : ''}`} style={{ left: at.x, top: at.y }} {...(label ? { role: 'img', 'aria-label': label } : {})}>
      {Array.from({ length: layers }, (_, k) => (
        <i key={k} style={{ width: w, height: h, marginLeft: -w / 2, marginTop: -h / 2, transform: `translate(${k * 1.5}px, ${-k * 2}px) rotate(${(k % 2 ? 1 : -1) * (4 + k)}deg)` }} />
      ))}
      {children != null && <span className="cr-pile-badge">{children}</span>}
    </div>
  );
}

/** A card back flying from `from` to `to` (a deal or a pass), fading out as it lands. */
export function FlyingBack({ from, to, w, delay = 0, rot = 0 }: { from: Pt; to: Pt; w: number; delay?: number; rot?: number }) {
  const h = Math.round(w * 1.4);
  return (
    <motion.i
      className="cr-fly"
      style={{ width: w, height: h, marginLeft: -w / 2, marginTop: -h / 2 }}
      initial={{ x: from.x, y: from.y, rotate: -20, opacity: 0 }}
      animate={{ x: to.x, y: to.y, rotate: rot, opacity: [0, 1, 1, 0] }}
      transition={{ duration: 0.55, delay, ease: EASE, opacity: { duration: 0.55, delay, times: [0, 0.1, 0.8, 1] } }}
      aria-hidden
    />
  );
}

/** A note on the felt (e.g. which way the pass goes). */
export function FeltNote({ at, children }: { at: Pt; children: ReactNode }) {
  return (
    <motion.div className="cr-note" style={{ left: at.x, top: at.y }} initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.3 }}>
      {children}
    </motion.div>
  );
}

/** The stock: a squared-up stack of backs you can tap to draw from. */
export function Stock({ at, count, w, onDraw, hot }: { at: Pt; count: number; w: number; onDraw?: () => void; hot: boolean }) {
  const h = Math.round(w * 1.4);
  const layers = Math.min(5, Math.ceil(count / 6));
  return (
    <button type="button" className={`cr-stock${hot ? ' hot' : ''}`} style={{ left: at.x, top: at.y, width: w, height: h }} disabled={!onDraw} onClick={onDraw} aria-label={`Draw from the stock (${count} card${count === 1 ? '' : 's'})`}>
      {Array.from({ length: layers }, (_, k) => (
        <i key={k} style={{ width: w, height: h, transform: `translate(${k * 1.2}px, ${-k * 1.8}px)` }} />
      ))}
      {count === 0 && <span className="cr-empty">empty</span>}
      <b className="cr-fan-n">{count}</b>
    </button>
  );
}
