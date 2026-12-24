/**
 * The lounge kit: table furniture shared by the lounge games (Blackjack, Poker, Liar's Dice). Everything on the
 * table lives in a fixed design space (e.g. 1000 × 600) that is scaled to fit, so cards and chips can fly
 * between known points: positions are Motion x/y values in design pixels.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { ActionIcon, Tooltip } from '@mantine/core';
import { IconMusic, IconMusicOff } from '@tabler/icons-react';
import type { Card } from '../../../../shared/games/cards.ts';
import type { RoomView } from '../../../../shared/protocol.ts';
import type { TurnClockView } from '../../../../shared/games/turntimer.ts';
import { onAudioChange } from '../../sound.ts';
import { serverNow } from '../../net.ts';
import { PlayingCard, cardName } from '../cards/Cards.tsx';
import { setLoungeAmbience } from './sfx.ts';
import { VoiceMark } from '../../components/call/VoiceMark.tsx';
import './lounge.css';

export interface Pt {
  x: number;
  y: number;
}

export const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
export const fmt = (n: number) => n.toLocaleString('en-US');
const EASE = [0.2, 0.75, 0.25, 1] as const;

/** Element width, tracked. */
export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

// ---------- stage ----------

/** The room: a dark lounge with a lamp over the table. Children are laid out in a w × h design space. */
export function LoungeStage({ w, h, width, maxHeight, label, children }: { w: number; h: number; width: number; maxHeight: number; label: string; children: ReactNode }) {
  const k = width ? Math.min(width / w, maxHeight / h) : 1;
  return (
    <section className="lg-room" style={{ height: h * k }} aria-label={label}>
      <div className="lg-lamp" aria-hidden />
      <div className="lg-space" style={{ width: w, height: h, transform: `translateX(-50%) scale(${k})` }}>
        {children}
      </div>
    </section>
  );
}

// ---------- cards ----------

export interface CardSpot extends Pt {
  r?: number;
}

/**
 * A card on the table. When `from` is given (fresh) it flies in from there; it turns face up when `card` is
 * known and `up` is set. Moving `at` slides it (e.g. a split).
 */
export function TableCard({
  card,
  at,
  from,
  w,
  up = true,
  dim,
  glow,
  z,
  exitTo,
  flip = true,
}: {
  card: Card | null;
  at: CardSpot;
  from?: CardSpot | null;
  /** Where it goes when it leaves the table (inside AnimatePresence). */
  exitTo?: CardSpot;
  w: number;
  up?: boolean;
  dim?: boolean;
  glow?: boolean;
  z?: number;
  /** false: it arrives already face up (a card from your own hand). */
  flip?: boolean;
}) {
  const h = Math.round(w * 1.4);
  const faceUp = !!card && up;
  const [shown, setShown] = useState<Card | null>(card);
  // Keep the last face so a card turning back down (never happens today) or leaving still has one.
  useEffect(() => {
    if (card) setShown(card);
  }, [card]);
  const face = card ?? shown;
  return (
    <motion.div
      className={`lg-card${dim ? ' dim' : ''}${glow ? ' glow' : ''}`}
      style={{ width: w, height: h, marginLeft: -w / 2, marginTop: -h / 2, zIndex: z, ['--lg-w' as string]: `${w}px` }}
      initial={from ? { x: from.x, y: from.y, rotate: from.r ?? -25, opacity: 0.6 } : false}
      animate={{ x: at.x, y: at.y, rotate: at.r ?? 0, opacity: 1 }}
      exit={exitTo ? { x: exitTo.x, y: exitTo.y, rotate: exitTo.r ?? 30, opacity: 0, transition: { duration: 0.5, ease: EASE, opacity: { delay: 0.35, duration: 0.15 } } } : { opacity: 0 }}
      transition={{ duration: 0.38, ease: EASE }}
      role="img"
      aria-label={faceUp && face ? cardName(face) : 'face-down card'}
    >
      <motion.div className="lg-card-in" initial={(from && flip) || !faceUp ? { rotateY: 0 } : false} animate={{ rotateY: faceUp ? 180 : 0 }} transition={{ duration: 0.45, delay: from ? 0.3 : 0, ease: EASE }}>
        <div className="lg-back" aria-hidden />
        <div className="lg-front" aria-hidden>
          {face && <PlayingCard card={face} size="md" />}
        </div>
      </motion.div>
    </motion.div>
  );
}

/** The shoe (blackjack) or deck (poker) cards come out of. */
export function Shoe({ at }: { at: Pt }) {
  return <div className="lg-shoe" style={{ left: at.x, top: at.y }} aria-hidden />;
}

/** The dealer's chip tray. */
export function Tray({ at }: { at: Pt }) {
  return (
    <div className="lg-tray" style={{ left: at.x, top: at.y }} aria-hidden>
      {['d1000', 'd1000', 'd500', 'd500', 'd100', 'd100', 'd100', 'd25', 'd25', 'd25', 'd5', 'd5'].map((d, i) => (
        <i key={i} className={d} />
      ))}
    </div>
  );
}

// ---------- chips ----------

const DENOMS = [1000, 500, 100, 50, 25, 10, 5, 1] as const;

/** The chips that make up `amount`, biggest first (at most `max`). */
export function chipsFor(amount: number, max = 12): number[] {
  const out: number[] = [];
  let left = amount;
  for (const d of DENOMS) {
    while (left >= d && out.length < max) {
      out.push(d);
      left -= d;
    }
  }
  return out;
}

/**
 * A stack of chips at `at`. `from` makes it slide in; `to` sends it away (to the tray, or home to a player)
 * and fades it out when it gets there. `amount` null: a bet whose size is still secret.
 */
export function ChipStack({
  amount,
  at,
  from,
  to,
  label = true,
  ghost,
  delay = 0,
}: {
  amount: number | null;
  at: Pt;
  from?: Pt | null;
  to?: Pt | null;
  label?: boolean;
  ghost?: boolean;
  delay?: number;
}) {
  const chips = amount == null ? [100, 25, 5] : chipsFor(amount);
  const target = to ?? at;
  return (
    <motion.div
      className={`lg-stack${ghost ? ' ghost' : ''}`}
      initial={from ? { x: from.x, y: from.y, opacity: 0 } : false}
      animate={{ x: target.x, y: target.y, opacity: to ? 0 : ghost ? 0.55 : 1 }}
      transition={to ? { duration: 0.6, delay, ease: EASE, opacity: { duration: 0.25, delay: delay + 0.45 } } : { duration: 0.5, ease: EASE }}
      aria-label={amount == null ? 'a bet' : `${fmt(amount)} chips`}
      role="img"
    >
      {[...chips].reverse().map((d, i) => (
        <i key={i} className={`lg-chip d${d}`} style={{ top: -i * 4 }} />
      ))}
      {label && amount != null && amount > 0 && <span className="lg-amt">{fmt(amount)}</span>}
    </motion.div>
  );
}

/** A chip button (betting). */
export function ChipButton({ value, onClick, disabled }: { value: number; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" className="lg-chipbtn" onClick={onClick} disabled={disabled} aria-label={`Add ${value}`}>
      <i className={`lg-chip d${value}`} />
      <span>{value}</span>
    </button>
  );
}

// ---------- seats ----------

/** Shows `value`, counting to a new one after `delay` ms. */
export function CountUp({ value, delay = 0 }: { value: number; delay?: number }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = from.current;
    if (start === value) return;
    let raf = 0;
    const t = setTimeout(() => {
      const t0 = performance.now();
      const tick = (t1: number) => {
        const k = Math.min(1, (t1 - t0) / 700);
        const v = Math.round(start + (value - start) * (1 - (1 - k) ** 3));
        setShown(v);
        from.current = v;
        if (k < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    }, delay);
    return () => {
      clearTimeout(t);
      cancelAnimationFrame(raf);
      // Interrupted: jump so the next change starts from the right number.
      from.current = value;
      setShown(value);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return <>{fmt(shown)}</>;
}

/** The turn ring around a plate's avatar: drains with the turn timer if there is one. */
function Ring({ clock }: { clock: TurnClockView | null }) {
  const C = 2 * Math.PI * 21;
  if (!clock?.deadline || !clock.limit) return <svg className="lg-ring" viewBox="0 0 46 46" aria-hidden><circle cx="23" cy="23" r="21" /></svg>;
  const left = Math.max(0, clock.deadline - serverNow());
  const frac = Math.min(1, left / clock.limit);
  return (
    <svg className="lg-ring timed" viewBox="0 0 46 46" aria-hidden key={clock.deadline}>
      <circle cx="23" cy="23" r="21" style={{ strokeDasharray: C, ['--from' as string]: C * (1 - frac), ['--to' as string]: C, animationDuration: `${left}ms` } as CSSProperties} />
    </svg>
  );
}

export function Plate({
  room,
  id,
  at,
  chips,
  chipsDelay,
  active,
  me,
  out,
  tag,
  clock,
}: {
  room: RoomView;
  id: string;
  at: Pt;
  chips: number | null;
  chipsDelay?: number;
  active?: boolean;
  me?: boolean;
  out?: boolean;
  tag?: ReactNode;
  clock?: TurnClockView | null;
}) {
  const p = room.players.find((x) => x.id === id);
  const name = p?.name ?? '?';
  return (
    <div
      className={`lg-plate${active ? ' active' : ''}${me ? ' me' : ''}${out ? ' out' : ''}${p && !p.connected ? ' away' : ''}`}
      style={{ left: at.x, top: at.y, ['--pc' as string]: p?.color ?? '#888' }}
    >
      <span className="lg-av" aria-hidden>
        {(name.trim()[0] ?? '?').toUpperCase()}
        {active && <Ring clock={clock ?? null} />}
        <VoiceMark id={id} />
      </span>
      <span className="lg-plate-txt">
        <span className="lg-name">{me ? 'You' : name}</span>
        <span className="lg-pchips">{tag ?? (chips == null ? '' : <CountUp value={chips} delay={chipsDelay} />)}</span>
      </span>
    </div>
  );
}

/** A speech bubble over a seat. */
export function Bubble({ at, children, hot }: { at: Pt; children: ReactNode; hot?: boolean }) {
  return (
    <motion.div
      className={`lg-bubble${hot ? ' hot' : ''}`}
      style={{ left: at.x, top: at.y }}
      initial={{ opacity: 0, scale: 0.5, y: 6 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      transition={{ duration: 0.22 }}
    >
      {children}
    </motion.div>
  );
}

/** A stamp slammed over a hand (BUST, BLACKJACK). */
export function Stamp({ at, kind, children, fresh }: { at: Pt; kind: 'bust' | 'gold'; children: ReactNode; fresh: boolean }) {
  return (
    <motion.div
      className={`lg-stamp ${kind}`}
      style={{ left: at.x, top: at.y }}
      initial={fresh ? { scale: 2.4, opacity: 0, rotate: kind === 'bust' ? -14 : -6 } : false}
      animate={{ scale: 1, opacity: 1, rotate: kind === 'bust' ? -14 : -6 }}
      transition={{ duration: 0.32, ease: [0.2, 1.4, 0.4, 1] }}
    >
      {children}
    </motion.div>
  );
}

/** A number floating up (winnings). */
export function FloatUp({ at, children }: { at: Pt; children: ReactNode }) {
  return (
    <motion.div
      className="lg-float"
      style={{ left: at.x, top: at.y }}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: [0, 1, 1, 0], y: [10, -6, -20, -40] }}
      transition={{ duration: 1.8, times: [0, 0.15, 0.7, 1] }}
      aria-hidden
    >
      {children}
    </motion.div>
  );
}

// ---------- banners ----------

export interface BannerSpec {
  key: string;
  title: string;
  sub?: string;
  tone?: 'cyan' | 'pink' | 'gold';
}

/** A neon banner over the table; tap to skip it (on your own screen). */
export function Banner({ spec, onSkip }: { spec: BannerSpec; onSkip: () => void }) {
  return (
    <motion.div
      className={`lg-banner tone-${spec.tone ?? 'cyan'}`}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.25 }}
      onClick={onSkip}
      role="button"
      tabIndex={0}
      aria-label={`${spec.title}${spec.sub ? `. ${spec.sub}` : ''}. Tap to skip.`}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') && (e.preventDefault(), onSkip())}
    >
      <motion.div
        className="lg-banner-in"
        initial={{ opacity: 0, scale: 1.35, filter: 'blur(8px)' }}
        animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
        exit={{ opacity: 0, scale: 0.92, y: -20 }}
        transition={{ duration: 0.4, ease: [0.2, 0.9, 0.3, 1] }}
      >
        <div className="lg-banner-t">{spec.title}</div>
        {spec.sub && <div className="lg-banner-s">{spec.sub}</div>}
      </motion.div>
    </motion.div>
  );
}

// ---------- ambience ----------

const AMBIENCE_KEY = 'buddies.lounge.ambience';

function readAmbience() {
  try {
    return localStorage.getItem(AMBIENCE_KEY) !== '0';
  } catch {
    return true;
  }
}

/** The lounge ambience, on by default, remembered across games. */
export function useLoungeAmbience(active: boolean) {
  const [on, setOn] = useState(readAmbience);
  const play = on && active;
  useEffect(() => {
    const update = () => setLoungeAmbience(play);
    update();
    return onAudioChange(update);
  }, [play]);
  useEffect(() => () => setLoungeAmbience(false), []);
  const toggle = () => {
    const next = !on;
    setOn(next);
    try {
      localStorage.setItem(AMBIENCE_KEY, next ? '1' : '0');
    } catch {
      /* private mode */
    }
  };
  return [on, toggle] as const;
}

export function AmbienceToggle({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <Tooltip label={on ? 'Turn lounge music off' : 'Turn lounge music on'} withArrow>
      <ActionIcon className="lg-ambtog" variant="subtle" size="lg" aria-label={on ? 'Lounge music on' : 'Lounge music off'} aria-pressed={on} onClick={onToggle}>
        {on ? <IconMusic size={18} /> : <IconMusicOff size={18} />}
      </ActionIcon>
    </Tooltip>
  );
}
