import { useEffect, useRef, useState, type ReactNode } from 'react';
import { FM_SYMBOLS, FM_TIMING, type FmCard, type FmStanding, type FmView } from '../../../shared/games/findmatch.ts';
import type { RoomView } from '../../../shared/protocol.ts';
import { play } from '../sound.ts';
import type { GameProps } from './types.ts';
import { useCountdown, useMoveSound } from './common.tsx';
import { VoiceMark } from '../components/call/VoiceMark.tsx';
import './findmatch.css';

type Who = { name: string; color: string; connected: boolean };
const whoFrom = (room: RoomView) => (id: string): Who => {
  const p = room.players.find((x) => x.id === id);
  return p ? { name: p.name, color: p.color, connected: p.connected } : { name: '?', color: '#888', connected: false };
};

const secs = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

/** Slot centres (in % of the card): slot 0 in the middle, the other 7 on a ring turned by `spin`. */
function slotPos(i: number, spin: number): { x: number; y: number } {
  if (i === 0) return { x: 50, y: 50 };
  const a = ((spin + ((i - 1) * 360) / 7) * Math.PI) / 180;
  return { x: 50 + 31 * Math.cos(a), y: 50 + 31 * Math.sin(a) };
}

interface Mark {
  symbol: number;
  /** 'win' (winner's colour), 'mine' (your match), 'wrong' (your last wrong tap). */
  kind: 'win' | 'mine' | 'wrong';
  color?: string;
}

function Card({
  card,
  label,
  onTap,
  disabled,
  marks = [],
  locked,
  className = '',
}: {
  card: FmCard;
  label: string;
  onTap?: (symbol: number) => void;
  disabled?: boolean;
  marks?: Mark[];
  /** 0..1 lockout left, null when not locked. */
  locked?: number | null;
  className?: string;
}) {
  const marked = marks.length > 0;
  return (
    <div className={`fm-card ${className}${locked != null ? ' locked' : ''}${marked ? ' marked' : ''}`} role="group" aria-label={label}>
      <span className="fm-card-label">{label}</span>
      {card.symbols.map((s, i) => {
        const { x, y } = slotPos(i, card.spin);
        const m = marks.find((k) => k.symbol === s);
        return (
          <button
            key={`${s}`}
            className={`fm-sym${m ? ` ${m.kind}` : ''}`}
            style={{
              left: `${x}%`,
              top: `${y}%`,
              ['--k' as string]: card.size[i],
              ['--r' as string]: `${card.rot[i]}deg`,
              ['--mc' as string]: m?.color,
            }}
            onPointerDown={(e) => {
              // Pointer-down rather than click: it's a speed game, every millisecond counts.
              if (e.button !== 0 || disabled || !onTap) return;
              e.preventDefault();
              onTap(s);
            }}
            onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ' ') && !disabled && onTap) {
                e.preventDefault();
                onTap(s);
              }
            }}
            tabIndex={onTap && !disabled ? 0 : -1}
            aria-disabled={disabled || !onTap}
            aria-label={`Symbol ${FM_SYMBOLS[s]}`}
          >
            <span className="fm-glyph">{FM_SYMBOLS[s]}</span>
          </button>
        );
      })}
      {locked != null && (
        <div className="fm-lock" aria-live="polite">
          <span className="fm-lock-x" aria-hidden>
            ✗
          </span>
          <span className="fm-lock-text">Wrong!</span>
          <span className="fm-lock-bar" aria-hidden>
            <span style={{ width: `${locked * 100}%` }} />
          </span>
        </div>
      )}
    </div>
  );
}

function Scores({ view, who, me, flash }: { view: FmView; who: (id: string) => Who; me: string; flash: string | null }) {
  return (
    <ol className="fm-scores" aria-label="Scores">
      {view.standings.map((s) => {
        const w = who(s.id);
        return (
          <li
            key={s.id}
            className={`fm-score${s.id === me ? ' me' : ''}${s.away ? ' away' : ''}${flash === s.id ? ' flash' : ''}`}
            style={{ ['--pc' as string]: w.color }}
            title={`${w.name}: ${s.score} point${s.score === 1 ? '' : 's'}`}
          >
            <span className="fm-dot" aria-hidden>
              {(w.name.trim()[0] ?? '?').toUpperCase()}
              <VoiceMark id={s.id} />
            </span>
            <span className="fm-score-name">{w.name}</span>
            <strong className="fm-score-n">{s.score}</strong>
          </li>
        );
      })}
    </ol>
  );
}

function Final({ view, who, me }: { view: FmView; who: (id: string) => Who; me: string }) {
  const medal = (r: number) => (r === 1 ? '🥇' : r === 2 ? '🥈' : r === 3 ? '🥉' : '');
  return (
    <div className="fm-final">
      <h2>Final scores</h2>
      <ol className="fm-final-list">
        {view.standings.map((s: FmStanding) => {
          const w = who(s.id);
          return (
            <li key={s.id} className={`fm-final-row${s.id === me ? ' me' : ''}`} style={{ ['--pc' as string]: w.color }}>
              <span className="fm-final-rank">{medal(s.rank) || s.rank}</span>
              <span className="fm-dot" aria-hidden>
                {(w.name.trim()[0] ?? '?').toUpperCase()}
              </span>
              <span className="fm-final-name">
                {w.name}
                {s.id === me && <span className="muted"> (you)</span>}
              </span>
              <span className="fm-final-stats muted small">
                {s.best != null ? `fastest ${secs(s.best)}` : ''}
                {s.misses ? `${s.best != null ? ' · ' : ''}${s.misses} miss${s.misses === 1 ? '' : 'es'}` : ''}
              </span>
              <strong className="fm-final-score">{s.score}</strong>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function FindMatch({ view, room, me, send }: GameProps<FmView>) {
  const who = whoFrom(room);
  const { phase, reveal } = view;
  const playing = view.playing.includes(me);
  const seated = view.standings.some((s) => s.id === me);

  // One tap in flight at a time; remember the last tapped symbol to mark it if it was wrong.
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<{ round: number; symbol: number } | null>(null);
  const lastTap = useRef<number | null>(null);

  const lockLeft = useCountdown(view.lockedUntil > 0 ? view.lockedUntil : null);
  const locked = lockLeft != null && lockLeft > 0;

  // A new lockout → that tap was wrong.
  const prevLock = useRef(view.lockedUntil);
  useEffect(() => {
    if (view.lockedUntil > prevLock.current && lastTap.current != null) {
      setWrong({ round: view.round, symbol: lastTap.current });
      play('lose');
    }
    prevLock.current = view.lockedUntil;
  }, [view.lockedUntil, view.round]);

  // Sounds: a tick as each round's cards appear; at the reveal a cheer if you found it.
  useMoveSound(phase === 'play' ? `r${view.round}` : null, phase === 'play' ? 'snap' : null);
  const revealSound = !reveal ? null : reveal.winner === me ? 'capture' : reveal.winner ? 'move' : 'draw';
  useMoveSound(phase === 'reveal' ? `v${view.round}` : null, revealSound);

  const startLeft = useCountdown(phase === 'ready' ? view.deadline : null);
  const revealLeft = useCountdown(phase === 'reveal' ? view.deadline : null);

  const tap = async (symbol: number) => {
    if (phase !== 'play' || !playing || locked || busy) return;
    lastTap.current = symbol;
    setBusy(true);
    try {
      await send({ type: 'tap', round: view.round, symbol });
    } finally {
      setBusy(false);
    }
  };

  if (phase === 'done') {
    return (
      <div className="fm fm-center">
        <Final view={view} who={who} me={me} />
      </div>
    );
  }

  if (phase === 'intro' || phase === 'ready' || !view.centre) {
    const n = startLeft == null ? null : Math.max(1, Math.ceil(startLeft / 1000));
    return (
      <div className="fm fm-center">
        <div className="fm-ready" aria-live="polite">
          <div className="fm-ready-label">{view.rounds} rounds</div>
          <div className="fm-ready-title">Get ready…</div>
          <div className="fm-ready-count" key={n ?? 'x'}>
            {n ?? ''}
          </div>
          <p className="muted small">Find the one symbol your card shares with the middle card, and tap it first.</p>
          {!seated && <p className="muted small">You’re watching this game.</p>}
        </div>
      </div>
    );
  }

  const winColor = reveal?.winner ? who(reveal.winner).color : undefined;
  const centreMarks: Mark[] = [];
  const myMarks: Mark[] = [];
  if (reveal) {
    if (reveal.symbol != null) centreMarks.push({ symbol: reveal.symbol, kind: 'win', color: winColor });
    if (reveal.myMatch != null) {
      const kind = reveal.winner === me ? 'win' : 'mine';
      if (reveal.myMatch !== reveal.symbol) centreMarks.push({ symbol: reveal.myMatch, kind });
      myMarks.push({ symbol: reveal.myMatch, kind, color: kind === 'win' ? winColor : undefined });
    }
  } else if (wrong && wrong.round === view.round && locked) {
    myMarks.push({ symbol: wrong.symbol, kind: 'wrong' });
    if (view.centre.symbols.includes(wrong.symbol)) centreMarks.push({ symbol: wrong.symbol, kind: 'wrong' });
  }

  let status: ReactNode;
  if (reveal) {
    const sym = reveal.symbol != null ? FM_SYMBOLS[reveal.symbol] : '';
    if (reveal.winner === me) status = <strong className="fm-good">You found it! {sym} in {secs(reveal.ms ?? 0)}</strong>;
    else if (reveal.winner)
      status = (
        <span>
          <strong style={{ color: winColor }}>{who(reveal.winner).name}</strong> found {sym} in {secs(reveal.ms ?? 0)}
          {reveal.myMatch != null && <span className="muted"> · yours was {FM_SYMBOLS[reveal.myMatch]}</span>}
        </span>
      );
    else
      status = (
        <span>
          Nobody found it{reveal.myMatch != null && <span className="muted"> · yours was {FM_SYMBOLS[reveal.myMatch]}</span>}
        </span>
      );
  } else if (!seated) status = <span className="muted">You’re watching</span>;
  else if (!playing) status = <span className="muted">You joined mid-round: you’ll get a card next round</span>;
  else if (locked) status = <span className="fm-bad">Not that one! Wait a moment…</span>;
  else status = <span>Tap the symbol your card shares with the middle card</span>;

  // Spectators see the winner's card during the reveal.
  const second = view.mine ?? (reveal?.winnerCard || null);
  const secondLabel = view.mine ? 'Your card' : reveal?.winner ? `${who(reveal.winner).name}’s card` : '';
  const secondMarks = view.mine ? myMarks : reveal?.symbol != null ? [{ symbol: reveal.symbol, kind: 'win' as const, color: winColor }] : [];

  return (
    <div className={`fm fm-${phase}`}>
      <div className="fm-head">
        <span className="fm-progress">
          Round <strong>{view.round + 1}</strong> of {view.rounds}
        </span>
        <Scores view={view} who={who} me={me} flash={reveal?.winner ?? null} />
      </div>
      <div className="fm-table">
        <div className="fm-cards" key={view.round}>
          <Card
            card={view.centre}
            label="Middle"
            className="centre"
            onTap={playing ? tap : undefined}
            disabled={phase !== 'play' || locked}
            marks={centreMarks}
          />
          {second && (
            <Card
              card={second}
              label={secondLabel}
              className={view.mine ? 'mine' : 'theirs'}
              onTap={view.mine ? tap : undefined}
              disabled={phase !== 'play' || locked}
              marks={secondMarks}
              locked={view.mine && locked && phase === 'play' ? (lockLeft ?? 0) / FM_TIMING.lockout : null}
            />
          )}
        </div>
      </div>
      <div className={`fm-status${reveal ? ' reveal' : ''}`} role="status">
        {status}
        {reveal && (
          <span className="fm-next-bar" aria-hidden>
            <span style={{ width: `${Math.max(0, Math.min(1, (revealLeft ?? 0) / FM_TIMING.reveal)) * 100}%` }} />
          </span>
        )}
      </div>
    </div>
  );
}
