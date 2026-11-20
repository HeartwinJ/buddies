import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  COLORS,
  ERASER,
  MAX_GUESS_LENGTH,
  MAX_POINTS_PER_STROKE,
  MAX_POINTS_TOTAL,
  SIZES,
  type DrawEvent,
  type DrawView,
  type FeedEntry,
  type Stroke,
} from '../../../shared/games/draw.ts';
import { act, actVolatile, onGameEvent, socket } from '../net.ts';
import { toast } from '../ui.ts';
import type { SoundName } from '../sound.ts';
import type { GameComponent, GameProps } from './types.ts';
import { useCountdown, useMoveSound, useTurnAlert } from './common.tsx';
import { Sketch } from './draw/sketch.ts';
import './draw.css';

const FLUSH_MS = 45;
/** Minimum distance (logical px) between recorded points. */
const MIN_STEP = 1.5;
const COLOR_NAMES = ['Black', 'Grey', 'Red', 'Orange', 'Yellow', 'Lime', 'Green', 'Sky blue', 'Blue', 'Purple', 'Pink', 'Brown'];
const SIZE_NAMES = ['Thin', 'Medium', 'Thick', 'Huge'];
const MEDALS = ['🥇', '🥈', '🥉'];

interface ActiveStroke {
  pointer: number;
  stroke: Stroke;
  /** Points already sent to the server (start + batches). */
  sent: number;
  pending: number[];
}

function DrawGame({ view, room, me, send, nameOf }: GameProps<DrawView>) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sketchRef = useRef<Sketch | null>(null);
  const feedRef = useRef<HTMLOListElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [color, setColor] = useState(0);
  const [size, setSize] = useState(1);
  const [text, setText] = useState('');

  const playing = room.status === 'playing';
  const seated = view.order.includes(me);
  const isDrawer = view.drawer === me;
  const canDraw = playing && isDrawer && view.phase === 'draw';
  const hasGuessed = view.guessed.includes(me);
  const canGuess = playing && seated && !isDrawer && view.phase === 'draw' && !hasGuessed;
  const colorOf = (id: string) => room.players.find((p) => p.id === id)?.color ?? 'var(--muted)';

  // ---------- drawing sync ----------
  const turnRef = useRef(view.turnId);
  const revRef = useRef(0);
  const lastSync = useRef(0);
  const nextId = useRef(1);
  const active = useRef<ActiveStroke | null>(null);
  const tool = useRef({ color, size, canDraw });
  tool.current = { color, size, canDraw };

  const requestSync = (force = false) => {
    if (!force && Date.now() - lastSync.current < 1500) return;
    lastSync.current = Date.now();
    void act({ t: 'sync' });
  };

  useEffect(() => {
    const sk = new Sketch(canvasRef.current!);
    sketchRef.current = sk;
    const off = onGameEvent((raw) => {
      const ev = raw as DrawEvent;
      if (!ev || typeof ev !== 'object' || typeof ev.t !== 'string') return;
      if (ev.t === 'sync') {
        lastSync.current = 0;
        turnRef.current = ev.turn;
        revRef.current = ev.rev;
        active.current = null;
        sk.setAll(ev.strokes);
        nextId.current = sk.maxId() + 1;
        return;
      }
      if (ev.turn !== turnRef.current) return requestSync();
      // Structural changes carry a revision; a gap means we missed something → fetch the whole drawing.
      if ('rev' in ev) {
        if (ev.rev !== revRef.current + 1) requestSync();
        revRef.current = ev.rev;
      }
      if (ev.t === 'start') sk.add({ ...ev.stroke, p: [...ev.stroke.p] });
      else if (ev.t === 'pts') {
        if (!sk.points(ev.id, ev.from, ev.p)) requestSync();
      } else if (ev.t === 'end') {
        if (!sk.end(ev.id, ev.p)) requestSync();
      } else if (ev.t === 'undo') sk.undo();
      else if (ev.t === 'clear') sk.clear();
    });
    // After a reconnect the server re-seats us; fetch the drawing again (also says "I'm back").
    const onConnect = () => requestSync(true);
    socket.on('connect', onConnect);
    requestSync(true);
    return () => {
      off();
      socket.off('connect', onConnect);
      sk.destroy();
      sketchRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // New turn: blank canvas (unless a sync for this turn already arrived).
  useEffect(() => {
    if (turnRef.current === view.turnId) return;
    turnRef.current = view.turnId;
    revRef.current = 0;
    active.current = null;
    nextId.current = 1;
    sketchRef.current?.clear();
  }, [view.turnId]);

  // A full view that is ahead of what we've applied means we missed events.
  useEffect(() => {
    if (view.turnId === turnRef.current && view.drawRev > revRef.current) requestSync();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.turnId, view.drawRev]);

  const drawAct = (a: unknown) =>
    act(a).then((r) => {
      if (!r.ok) {
        toast(r.error);
        requestSync(true);
      }
    });

  // ---------- pointer input (drawer only) ----------
  useEffect(() => {
    const canvas = canvasRef.current!;
    const sk = () => sketchRef.current!;

    const begin = (pointer: number, x: number, y: number) => {
      const st: Stroke = { id: nextId.current++, c: tool.current.color, s: tool.current.size, p: [x, y], done: false };
      sk().add(st);
      revRef.current++;
      active.current = { pointer, stroke: st, sent: 1, pending: [] };
      void drawAct({ t: 'start', id: st.id, c: st.c, s: st.s, p: [x, y] });
    };
    const flush = () => {
      const a = active.current;
      if (!a || a.pending.length === 0) return;
      actVolatile({ t: 'pts', id: a.stroke.id, from: a.sent, p: a.pending });
      a.sent += a.pending.length / 2;
      a.pending = [];
    };
    const finish = () => {
      const a = active.current;
      if (!a) return;
      active.current = null;
      a.stroke.done = true;
      revRef.current++;
      sk().request();
      void drawAct({ t: 'end', id: a.stroke.id, p: a.stroke.p });
    };

    const onDown = (e: PointerEvent) => {
      if (!tool.current.canDraw || active.current) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      if (sk().totalPoints >= MAX_POINTS_TOTAL - 1) {
        toast('The canvas is full — undo or clear');
        return;
      }
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        /* synthetic pointer */
      }
      const [x, y] = sk().toLogical(e.clientX, e.clientY);
      begin(e.pointerId, x, y);
    };
    const onMove = (e: PointerEvent) => {
      const a = active.current;
      if (!a || a.pointer !== e.pointerId) return;
      if (!tool.current.canDraw) {
        active.current = null;
        return;
      }
      e.preventDefault();
      const list = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
      for (const ev of list.length ? list : [e]) {
        const cur = active.current;
        if (!cur) break;
        const [x, y] = sk().toLogical(ev.clientX, ev.clientY);
        const p = cur.stroke.p;
        if (Math.hypot(x - p[p.length - 2], y - p[p.length - 1]) < MIN_STEP) continue;
        p.push(x, y);
        cur.pending.push(x, y);
        if (sk().totalPoints >= MAX_POINTS_TOTAL) {
          finish();
          break;
        }
        // Very long strokes are split into several (the server caps points per stroke).
        if (p.length / 2 >= MAX_POINTS_PER_STROKE) {
          finish();
          begin(e.pointerId, x, y);
        }
      }
      sk().request();
    };
    const onUp = (e: PointerEvent) => {
      if (active.current?.pointer === e.pointerId) finish();
    };
    const timer = setInterval(flush, FLUSH_MS);
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    return () => {
      clearInterval(timer);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const undo = () => {
    const sk = sketchRef.current;
    if (!canDraw || !sk || active.current || sk.strokes.length === 0) return;
    sk.undo();
    revRef.current++;
    void drawAct({ t: 'undo' });
  };
  const clear = () => {
    const sk = sketchRef.current;
    if (!canDraw || !sk || active.current || sk.strokes.length === 0) return;
    sk.clear();
    revRef.current++;
    void drawAct({ t: 'clear' });
  };
  const undoRef = useRef(undo);
  undoRef.current = undo;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        undoRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ---------- guessing ----------
  const submitGuess = async (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t || !canGuess) return;
    setText('');
    await send({ t: 'guess', text: t });
  };

  const lastFeed = view.feed.at(-1);
  useEffect(() => {
    const el = feedRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lastFeed?.id]);

  // ---------- sounds ----------
  const feedSound: SoundName | null =
    lastFeed?.kind === 'correct' ? 'capture' : lastFeed?.kind === 'guess' || lastFeed?.kind === 'close' ? 'click' : null;
  useMoveSound(lastFeed?.id, feedSound);
  useTurnAlert(playing && isDrawer && (view.phase === 'choose' || view.phase === 'draw'));

  // ---------- render ----------
  const ms = useCountdown(playing && view.phase !== 'over' ? view.deadline : null);
  const secs = ms == null ? null : Math.ceil(ms / 1000);
  const urgent = view.phase === 'draw' && secs != null && secs <= 10;
  const drawerName = view.drawer ? nameOf(view.drawer) : '?';
  const ranked = [...view.order].sort((a, b) => (view.scores[b] ?? 0) - (view.scores[a] ?? 0));

  return (
    <div className={`dg ${isDrawer && view.phase === 'draw' ? 'dg-drawing' : ''}`}>
      <header className="dg-head">
        <span className="dg-round muted small">
          {view.phase === 'over' ? 'Final scores' : `Round ${view.round}/${view.rounds}`}
        </span>
        <div className="dg-word" aria-live="polite">
          <WordLine view={view} isDrawer={isDrawer} drawerName={drawerName} />
        </div>
        {secs != null && (
          <span
            className={`dg-timer ${urgent ? 'urgent' : ''}`}
            title={view.phase === 'reveal' ? 'Next turn in' : 'Time left'}
            aria-label={`${secs} seconds left`}
          >
            {secs}
          </span>
        )}
      </header>

      <div className="dg-stage">
        <div className="dg-paper">
          <canvas
            ref={canvasRef}
            className={`dg-canvas ${canDraw ? 'can-draw' : ''}`}
            aria-label={canDraw ? 'Drawing canvas' : `${drawerName}’s drawing`}
          />
          {view.phase === 'choose' && (
            <div className="dg-overlay">
              {isDrawer && view.choices ? (
                <div className="dg-card">
                  <strong>Pick a word to draw</strong>
                  <div className="dg-choices">
                    {view.choices.map((w, i) => (
                      <button key={w} className="btn" onClick={() => send({ t: 'pick', i })}>
                        {w}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="dg-card">
                  <span>
                    <strong style={{ color: colorOf(view.drawer ?? '') }}>{drawerName}</strong> is picking a word…
                  </span>
                </div>
              )}
            </div>
          )}
          {view.phase === 'reveal' && <RevealCard view={view} nameOf={nameOf} drawerName={drawerName} />}
          {view.phase === 'over' && <Podium view={view} ranked={ranked} nameOf={nameOf} colorOf={colorOf} me={me} />}
        </div>
      </div>

      {isDrawer && view.phase === 'draw' && (
        <div className="dg-tools" role="toolbar" aria-label="Drawing tools">
          <div className="dg-colors">
            {COLORS.map((c, i) => (
              <button
                key={c}
                className={`dg-swatch ${color === i ? 'on' : ''}`}
                style={{ ['--sw' as string]: c }}
                onClick={() => setColor(i)}
                aria-label={COLOR_NAMES[i]}
                aria-pressed={color === i}
                title={COLOR_NAMES[i]}
              />
            ))}
            <button
              className={`dg-swatch dg-eraser ${color === ERASER ? 'on' : ''}`}
              onClick={() => setColor(ERASER)}
              aria-label="Eraser"
              aria-pressed={color === ERASER}
              title="Eraser"
            >
              <EraserIcon />
            </button>
          </div>
          <div className="dg-sizes">
            {SIZES.map((s, i) => (
              <button
                key={s}
                className={`dg-size ${size === i ? 'on' : ''}`}
                onClick={() => setSize(i)}
                aria-label={SIZE_NAMES[i]}
                aria-pressed={size === i}
                title={SIZE_NAMES[i]}
              >
                <i style={{ width: 4 + i * 5, height: 4 + i * 5 }} />
              </button>
            ))}
          </div>
          <div className="dg-actions">
            <button className="btn btn-ghost dg-tool" onClick={undo} title="Undo (Ctrl+Z)" aria-label="Undo">
              <span aria-hidden>↶</span>
              <span className="dg-tool-label">Undo</span>
            </button>
            <button className="btn btn-ghost dg-tool" onClick={clear} title="Clear the canvas" aria-label="Clear">
              <span aria-hidden>🗑</span>
              <span className="dg-tool-label">Clear</span>
            </button>
          </div>
        </div>
      )}

      <aside className="dg-side">
        <ol className="dg-scores" aria-label="Scores">
          {ranked.map((id) => {
            const pts = view.turnPoints[id];
            const away = view.away.includes(id);
            return (
              <li
                key={id}
                className={`dg-score ${id === view.drawer && view.phase !== 'over' ? 'drawer' : ''} ${view.guessed.includes(id) && view.phase !== 'over' ? 'got' : ''} ${away ? 'away' : ''}`}
                style={{ ['--pc' as string]: colorOf(id) }}
                title={away ? `${nameOf(id)} is offline` : undefined}
              >
                <span className="dg-score-name">
                  {nameOf(id)}
                  {id === me && <span className="muted"> (you)</span>}
                </span>
                {id === view.drawer && view.phase !== 'over' && (
                  <span className="dg-badge" title="Drawing" aria-label="drawing">
                    ✏️
                  </span>
                )}
                {view.guessed.includes(id) && view.phase !== 'over' && (
                  <span className="dg-badge dg-check" title="Guessed it" aria-label="guessed it">
                    ✓
                  </span>
                )}
                {view.phase === 'reveal' && pts ? <span className="dg-plus">+{pts}</span> : null}
                <span className="dg-score-pts">{view.scores[id] ?? 0}</span>
              </li>
            );
          })}
        </ol>
        <ol className="dg-feed" ref={feedRef} aria-label="Guesses" aria-live="polite">
          {view.feed.map((e) => (
            <FeedLine key={e.id} e={e} me={me} nameOf={nameOf} colorOf={colorOf} />
          ))}
        </ol>
        <form className="dg-guess" onSubmit={submitGuess}>
          <input
            ref={inputRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={MAX_GUESS_LENGTH}
            disabled={!canGuess}
            placeholder={
              !seated
                ? 'Watching'
                : isDrawer && view.phase === 'draw'
                  ? 'You’re drawing'
                  : hasGuessed && view.phase === 'draw'
                    ? 'You got it! 🎉'
                    : view.phase === 'draw'
                      ? 'Type your guess…'
                      : view.phase === 'over'
                        ? 'Game over'
                        : 'Get ready…'
            }
            aria-label="Your guess"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="send"
            onFocus={() => {
              // Phones: keep the field visible above the on-screen keyboard.
              setTimeout(() => inputRef.current?.scrollIntoView({ block: 'nearest' }), 300);
            }}
          />
          <button className="btn btn-primary" type="submit" disabled={!canGuess || !text.trim()}>
            Guess
          </button>
        </form>
      </aside>
    </div>
  );
}

function WordLine({ view, isDrawer, drawerName }: { view: DrawView; isDrawer: boolean; drawerName: string }) {
  if (view.phase === 'choose') {
    return <span className="muted">{isDrawer ? 'Your turn to draw!' : `${drawerName} is choosing…`}</span>;
  }
  if (view.phase === 'over') return <span className="muted">Game over</span>;
  if (view.phase === 'reveal') {
    return (
      <span>
        The word was <strong className="dg-answer">{view.word}</strong>
      </span>
    );
  }
  if (view.word) {
    return (
      <span>
        {isDrawer ? 'Draw: ' : 'You got it: '}
        <strong className="dg-answer">{view.word}</strong>
      </span>
    );
  }
  const hint = view.hint ?? '';
  const lengths = hint.split(/[ -]/).map((w) => w.length);
  return (
    <span className="dg-hint" aria-label={`Hint: ${lengths.join(', ')} letters`}>
      <span className="dg-blanks" aria-hidden>
        {[...hint].map((ch, i) =>
          ch === ' ' ? (
            <span key={i} className="dg-gap" />
          ) : (
            <span key={i} className={ch === '_' ? 'dg-blank' : ch === '-' ? 'dg-dash' : 'dg-letter'}>
              {ch === '_' ? '' : ch}
            </span>
          ),
        )}
      </span>
      <span className="dg-len muted">{lengths.join(' ')}</span>
    </span>
  );
}

function FeedLine({
  e,
  me,
  nameOf,
  colorOf,
}: {
  e: FeedEntry;
  me: string;
  nameOf: (id: string) => string;
  colorOf: (id: string) => string;
}) {
  const who = (id: string) => (
    <strong className="dg-who" style={{ color: colorOf(id) }}>
      {id === me ? 'You' : nameOf(id)}
    </strong>
  );
  switch (e.kind) {
    case 'guess':
      return (
        <li className="dg-line">
          {who(e.by)} <span className="dg-text">{e.text}</span>
        </li>
      );
    case 'close':
      return (
        <li className="dg-line dg-close">
          <span className="dg-text">“{e.text}”</span> is close!
        </li>
      );
    case 'correct':
      return (
        <li className="dg-line dg-correct">
          ✓ {who(e.by)} guessed it!
        </li>
      );
    case 'drawing':
      return (
        <li className="dg-line dg-sys">
          ✏️ {who(e.by)} {e.by === me ? 'are' : 'is'} drawing
        </li>
      );
    case 'word':
      return (
        <li className="dg-line dg-sys">
          The word was <strong>{e.word}</strong>
        </li>
      );
  }
}

function RevealCard({ view, nameOf, drawerName }: { view: DrawView; nameOf: (id: string) => string; drawerName: string }) {
  const reason =
    view.revealReason === 'all'
      ? 'Everyone guessed it!'
      : view.revealReason === 'left'
        ? `${drawerName} left the game`
        : view.revealReason === 'away'
          ? `${drawerName} lost connection`
          : view.guessed.length
            ? 'Time’s up!'
            : 'Time’s up — nobody got it';
  const earned = Object.entries(view.turnPoints)
    .filter(([, p]) => p > 0)
    .sort((a, b) => b[1] - a[1]);
  return (
    <div className="dg-overlay dg-overlay-soft">
      <div className="dg-card dg-reveal">
        <span className="muted small">{reason}</span>
        <span>
          The word was <strong className="dg-answer">{view.word}</strong>
        </span>
        {earned.length > 0 && (
          <ul className="dg-earned">
            {earned.map(([id, p]) => (
              <li key={id}>
                <span>{nameOf(id)}</span>
                <span className="dg-plus">+{p}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function Podium({
  view,
  ranked,
  nameOf,
  colorOf,
  me,
}: {
  view: DrawView;
  ranked: string[];
  nameOf: (id: string) => string;
  colorOf: (id: string) => string;
  me: string;
}) {
  // Standard competition ranking: equal scores share a place.
  const place = (id: string) => 1 + ranked.filter((x) => (view.scores[x] ?? 0) > (view.scores[id] ?? 0)).length;
  const top = ranked.slice(0, 3);
  const podiumOrder = [top[1], top[0], top[2]].filter(Boolean) as string[];
  return (
    <div className="dg-overlay dg-over">
      <div className="dg-card dg-podium-card">
        <div className="dg-podium" aria-label="Podium">
          {podiumOrder.map((id) => {
            const pl = place(id);
            return (
              <div key={id} className={`dg-step dg-step-${pl}`} style={{ ['--pc' as string]: colorOf(id) }}>
                <span className="dg-medal" aria-hidden>
                  {MEDALS[pl - 1] ?? ''}
                </span>
                <span className="dg-step-name">
                  {nameOf(id)}
                  {id === me ? ' (you)' : ''}
                </span>
                <span className="dg-step-pts">{view.scores[id] ?? 0}</span>
                <span className="dg-block">{pl}</span>
              </div>
            );
          })}
        </div>
        {ranked.length > 3 && (
          <ol className="dg-rest">
            {ranked.slice(3).map((id) => (
              <li key={id}>
                <span>
                  {place(id)}. {nameOf(id)}
                </span>
                <span>{view.scores[id] ?? 0}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

function EraserIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden>
      <path d="M16 3.5 21 8.5 11 18.5H6L3 15.5z" />
      <path d="M9.5 10 14.5 15" />
      <path d="M11 18.5h9" strokeLinecap="round" />
    </svg>
  );
}

export const Draw: GameComponent = Object.assign(DrawGame, { fullBleed: true });
