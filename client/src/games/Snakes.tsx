import { useEffect, useMemo, useRef, useState } from 'react';
import { LAST, SIDE, cellOf, type Jump, type SnakesMove, type SnakesView } from '../../../shared/games/snakes.ts';
import type { GameProps } from './types.ts';
import { useTurnAlert } from './common.tsx';
import { play } from '../sound.ts';
import './snakes.css';

// ---------- board geometry (SVG user units: 100 per square) ----------

const U = 100;
const W = U * SIDE;

interface Pt {
  x: number;
  y: number;
}

function center(n: number): Pt {
  const { row, col } = cellOf(Math.max(1, n));
  return { x: col * U + U / 2, y: (SIDE - 1 - row) * U + U / 2 };
}

type Bezier = [Pt, Pt, Pt, Pt];

/** An S-shaped cubic from the snake's head to its tail; the bend alternates per snake. */
function snakeCurve(j: Jump, i: number): Bezier {
  const a = center(j.from);
  const b = center(j.to);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const amp = Math.min(len * 0.28, 110) * (i % 2 ? 1 : -1);
  const nx = (-dy / len) * amp;
  const ny = (dx / len) * amp;
  return [a, { x: a.x + dx * 0.33 + nx, y: a.y + dy * 0.33 + ny }, { x: a.x + dx * 0.66 - nx, y: a.y + dy * 0.66 - ny }, b];
}

function bez([p0, p1, p2, p3]: Bezier, t: number): Pt {
  const u = 1 - t;
  const a = u * u * u,
    b = 3 * u * u * t,
    c = 3 * u * t * t,
    d = t * t * t;
  return { x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, y: a * p0.y + b * p1.y + c * p2.y + d * p3.y };
}

const SNAKE_COLORS = ['#2f9e44', '#e8590c', '#7048e8', '#c2255c', '#1c7ed6', '#d6a10e', '#0c8599', '#9c36b5', '#5c940d', '#e03131'];

function Snake({ j, i }: { j: Jump; i: number }) {
  const curve = snakeCurve(j, i);
  const N = 48;
  const pts = Array.from({ length: N + 1 }, (_, k) => bez(curve, k / N));
  const width = (t: number) => 15 * (1 - 0.72 * t) + 3;
  const left: string[] = [];
  const right: string[] = [];
  pts.forEach((p, k) => {
    const q = pts[Math.min(N, k + 1)];
    const o = pts[Math.max(0, k - 1)];
    const tx = q.x - o.x,
      ty = q.y - o.y;
    const l = Math.hypot(tx, ty) || 1;
    const w = width(k / N);
    left.push(`${(p.x - (ty / l) * w).toFixed(1)},${(p.y + (tx / l) * w).toFixed(1)}`);
    right.push(`${(p.x + (ty / l) * w).toFixed(1)},${(p.y - (tx / l) * w).toFixed(1)}`);
  });
  const body = `M${left.join('L')}L${right.reverse().join('L')}Z`;
  const color = SNAKE_COLORS[i % SNAKE_COLORS.length];
  const head = pts[0];
  const ahead = pts[2];
  const ang = (Math.atan2(head.y - ahead.y, head.x - ahead.x) * 180) / Math.PI;
  return (
    <g className="sl-snake" style={{ ['--sc' as string]: color }}>
      <path className="sl-snake-body" d={body} />
      {pts
        .slice(4, N - 2)
        .map((p, k) => (k % 4 === 0 ? <circle key={k} className="sl-snake-spot" cx={p.x} cy={p.y} r={width((k + 4) / N) * 0.45} /> : null))}
      <g transform={`translate(${head.x} ${head.y}) rotate(${ang})`}>
        <path className="sl-snake-tongue" d="M20 0 L34 0 M34 0 L40 -5 M34 0 L40 5" />
        <ellipse className="sl-snake-head" rx="24" ry="18" />
        <circle className="sl-snake-eye" cx="8" cy="-8" r="5" />
        <circle className="sl-snake-eye" cx="8" cy="8" r="5" />
        <circle className="sl-snake-pupil" cx="10" cy="-8" r="2.4" />
        <circle className="sl-snake-pupil" cx="10" cy="8" r="2.4" />
      </g>
    </g>
  );
}

function Ladder({ j }: { j: Jump }) {
  const a = center(j.from);
  const b = center(j.to);
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len,
    uy = dy / len;
  const nx = -uy * 17,
    ny = ux * 17;
  const s = { x: a.x - ux * 22, y: a.y - uy * 22 };
  const e = { x: b.x + ux * 22, y: b.y + uy * 22 };
  const total = len + 44;
  const rungs = Math.max(2, Math.round(total / 34));
  return (
    <g className="sl-ladder">
      {Array.from({ length: rungs }, (_, k) => {
        const t = (k + 0.5) / rungs;
        const c = { x: s.x + (e.x - s.x) * t, y: s.y + (e.y - s.y) * t };
        return <line key={k} className="sl-rung" x1={c.x - nx} y1={c.y - ny} x2={c.x + nx} y2={c.y + ny} />;
      })}
      <line className="sl-rail" x1={s.x - nx} y1={s.y - ny} x2={e.x - nx} y2={e.y - ny} />
      <line className="sl-rail" x1={s.x + nx} y1={s.y + ny} x2={e.x + nx} y2={e.y + ny} />
    </g>
  );
}

/** The static board: squares, numbers, ladders and snakes. Memoised — it only changes with the layout. */
function BoardArt({ ladders, snakes }: { ladders: Jump[]; snakes: Jump[] }) {
  return (
    <>
      {Array.from({ length: LAST }, (_, k) => {
        const n = k + 1;
        const { row, col } = cellOf(n);
        const x = col * U;
        const y = (SIDE - 1 - row) * U;
        return (
          <g key={n}>
            <rect className={`sl-cell ${(row + col) % 2 ? 'b' : 'a'} ${n === LAST ? 'goal' : ''}`} x={x} y={y} width={U} height={U} />
            <text className="sl-num" x={x + 8} y={y + 24}>
              {n}
            </text>
          </g>
        );
      })}
      <text className="sl-goal-mark" x={center(LAST).x} y={center(LAST).y + 22} textAnchor="middle">
        ★
      </text>
      {ladders.map((j) => (
        <Ladder key={`l${j.from}`} j={j} />
      ))}
      {snakes.map((j, i) => (
        <Snake key={`s${j.from}`} j={j} i={i} />
      ))}
    </>
  );
}

// ---------- dice ----------

const PIPS: Record<number, number[]> = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };

function Die({ value, rolling, color }: { value: number; rolling: boolean; color?: string }) {
  return (
    <div
      className={`sl-die ${rolling ? 'rolling' : ''}`}
      style={{ ['--dc' as string]: color }}
      aria-label={rolling ? 'Rolling' : `Rolled ${value}`}
    >
      {Array.from({ length: 9 }, (_, k) => (
        <span key={k} className={PIPS[value]?.includes(k) ? 'pip' : ''} />
      ))}
    </div>
  );
}

// ---------- move replay ----------

interface Mover {
  seat: number;
  at: Pt;
  dur: number;
  ease: 'ease-out' | 'linear' | 'ease-in-out';
  hop: number;
}

interface Show {
  /** Square each token is shown on (0 = not on the board yet). */
  sq: number[];
  mover: Mover | null;
  die: { value: number; rolling: boolean; seat: number } | null;
  /** The move being replayed, for the status line. */
  move: SnakesMove | null;
  /** Phase of `move` being shown. */
  stage: 'roll' | 'walk' | 'jump' | 'done';
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Replays each new move from view.moves in order: die tumble, square-by-square hops, then the climb or the
 * slide down the snake's curve. Moves that arrive mid-replay queue up (and play faster when it falls behind).
 */
function useReplay(view: SnakesView) {
  const viewRef = useRef(view);
  viewRef.current = view;
  const lastNo = useRef(view.moveNo);
  const running = useRef(false);
  const alive = useRef(true);
  const [show, setShow] = useState<Show>(() => {
    const last = view.moves.at(-1);
    return {
      sq: view.pos.slice(),
      mover: null,
      die: last ? { value: last.roll, rolling: false, seat: last.seat } : null,
      move: last ?? null,
      stage: 'done',
    };
  });
  const showRef = useRef(show);
  const [kick, setKick] = useState(0);
  const update = (patch: Partial<Show>) => {
    if (!alive.current) return;
    showRef.current = { ...showRef.current, ...patch };
    setShow(showRef.current);
  };

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    if (running.current) return;
    running.current = true;
    void (async () => {
      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
      while (alive.current) {
        const v = viewRef.current;
        const pending = v.moves.filter((m) => m.no > lastNo.current);
        if (!pending.length) break;
        if (pending[0].no !== lastNo.current + 1 || v.seats.length !== showRef.current.sq.length) {
          // Fell too far behind (or a new game): jump straight to the current state.
          const last = v.moves.at(-1)!;
          lastNo.current = v.moveNo;
          update({ sq: v.pos.slice(), mover: null, die: { value: last.roll, rolling: false, seat: last.seat }, move: last, stage: 'done' });
          break;
        }
        const m = pending[0];
        const k = pending.length > 2 ? 0.45 : pending.length > 1 ? 0.75 : 1;
        const t = (ms: number) => sleep(ms * k);
        const sq = showRef.current.sq.slice();
        sq[m.seat] = m.from;
        if (reduced) {
          sq[m.seat] = m.to;
          lastNo.current = m.no;
          update({ sq, mover: null, die: { value: m.roll, rolling: false, seat: m.seat }, move: m, stage: 'done' });
          play(m.jump ? (m.jump.to > m.jump.from ? 'snap' : 'capture') : 'move');
          await sleep(250);
          continue;
        }
        // 1. die tumble
        update({ sq, mover: null, move: m, stage: 'roll', die: { value: 1 + Math.floor(Math.random() * 6), rolling: true, seat: m.seat } });
        for (let f = 0; f < 6; f++) {
          await t(80);
          if (f % 2 === 0) play('click');
          const cur = showRef.current.die?.value ?? 1;
          const face = 1 + ((cur + Math.floor(Math.random() * 5)) % 6); // any face but the current one
          update({ die: { value: face, rolling: true, seat: m.seat } });
        }
        update({ die: { value: m.roll, rolling: false, seat: m.seat } });
        await t(380);
        if (!alive.current) break;
        // 2. walk
        update({ stage: 'walk' });
        let hop = 0;
        for (const s of m.path) {
          update({ mover: { seat: m.seat, at: center(s), dur: 150 * k, ease: 'ease-out', hop: ++hop } });
          play('click');
          await t(200);
          if (!alive.current) break;
        }
        if (m.blocked) await t(500);
        else if (!m.jump) play('move');
        // 3. ladder / snake
        if (m.jump && alive.current) {
          const j = m.jump;
          await t(220);
          update({ stage: 'jump' });
          if (j.to > j.from) {
            play('snap');
            const dur = 500 + 70 * (cellOf(j.to).row - cellOf(j.from).row);
            update({ mover: { seat: m.seat, at: center(j.to), dur: dur * k, ease: 'ease-in-out', hop: 0 } });
            await t(dur + 60);
          } else {
            play('capture');
            const i = v.board.snakes.findIndex((s) => s.from === j.from);
            const curve = snakeCurve(j, Math.max(0, i));
            const steps = 26;
            for (let s = 1; s <= steps; s++) {
              update({ mover: { seat: m.seat, at: bez(curve, s / steps), dur: 42 * k, ease: 'linear', hop: 0 } });
              await t(42);
              if (!alive.current) break;
            }
            await t(80);
          }
          play('move');
        }
        const done = showRef.current.sq.slice();
        done[m.seat] = m.to;
        lastNo.current = m.no;
        update({ sq: done, mover: null, stage: 'done' });
        await t(m.again ? 250 : 180);
      }
      running.current = false;
      // A move may have arrived just as the loop finished: go round again.
      if (alive.current && viewRef.current.moveNo > lastNo.current) setKick((n) => n + 1);
    })();
    // Only a new move (or a kick from the loop above) restarts the loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.moveNo, kick]);

  const busy = view.moveNo > lastNo.current || show.stage !== 'done';
  return { show, busy };
}

// ---------- component ----------

/** Offsets for tokens sharing a square, so they fan out instead of hiding each other. */
function fan(count: number, k: number): Pt {
  if (count <= 1) return { x: 0, y: 0 };
  const r = count === 2 ? 17 : 22;
  const a = -Math.PI / 2 + (k * 2 * Math.PI) / count + (count === 2 ? Math.PI / 2 : 0);
  return { x: Math.cos(a) * r, y: Math.sin(a) * r };
}

const FINISH_TEXT = { any: 'Any roll reaches 100', exact: 'Exact roll to finish', bounce: 'Exact roll, bounce back' };

export function Snakes({ view, room, me, send, nameOf }: GameProps<SnakesView>) {
  const mySeat = view.seats.indexOf(me);
  const over = room.status === 'ended' || view.winner !== null;
  const { show, busy } = useReplay(view);
  const myTurn = !over && mySeat === view.turn;
  const canRoll = myTurn && !busy;
  const [sending, setSending] = useState(false);
  useTurnAlert(canRoll);
  const player = (seat: number) => room.players.find((p) => p.id === view.seats[seat]);
  const colorOf = (seat: number) => player(seat)?.color ?? 'var(--muted)';
  const who = (seat: number) => (view.seats[seat] === me ? 'You' : nameOf(view.seats[seat]));
  const initial = (seat: number) => (nameOf(view.seats[seat]) || '?').trim().charAt(0).toUpperCase() || '?';

  const roll = async () => {
    if (!canRoll || sending) return;
    setSending(true);
    try {
      await send({ type: 'roll' });
    } finally {
      setSending(false);
    }
  };

  // Space / Enter rolls when it's your turn (unless typing in chat).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== ' ' || e.repeat) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'BUTTON' || el.isContentEditable)) return;
      if (!canRoll) return;
      e.preventDefault();
      void roll();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const art = useMemo(() => <BoardArt ladders={view.board.ladders} snakes={view.board.snakes} />, [view.board]);

  // Token positions: tokens resting on the same square fan out; the moving one is drawn on top.
  const groups = new Map<number, number[]>();
  show.sq.forEach((s, seat) => {
    if (show.mover?.seat === seat || s === 0) return;
    groups.set(s, [...(groups.get(s) ?? []), seat]);
  });
  const tokenAt = (seat: number): { at: Pt; dur: number; ease: string; hop: number; small: boolean; hidden: boolean } => {
    if (show.mover?.seat === seat) return { ...show.mover, small: false, hidden: false };
    const s = show.sq[seat];
    if (s === 0) return { at: center(1), dur: 0, ease: 'ease-out', hop: 0, small: true, hidden: true };
    const g = groups.get(s)!;
    const c = center(s);
    const o = fan(g.length, g.indexOf(seat));
    return { at: { x: c.x + o.x, y: c.y + o.y }, dur: 260, ease: 'ease-out', hop: 0, small: g.length > 1, hidden: false };
  };
  const order = view.seats.map((_, i) => i).sort((a, b) => (show.mover?.seat === a ? 1 : 0) - (show.mover?.seat === b ? 1 : 0));

  // Status line.
  const m = show.move;
  let note: string;
  let tone = '';
  if (m && show.stage !== 'done') {
    const w = who(m.seat);
    if (show.stage === 'roll') note = `${w} ${m.seat === mySeat ? 'roll' : 'rolls'}…`;
    else if (show.stage === 'walk') note = m.blocked ? `${w} rolled ${m.roll} — too far, need an exact roll` : `${w} rolled ${m.roll}`;
    else if (m.jump && m.jump.to > m.jump.from) {
      note = `A ladder! ${w} ${m.seat === mySeat ? 'climb' : 'climbs'} to ${m.jump.to}`;
      tone = 'good';
    } else {
      note = `Snake! ${w} ${m.seat === mySeat ? 'slide' : 'slides'} down to ${m.jump?.to}`;
      tone = 'bad';
    }
  } else if (over && view.winner !== null) {
    note = `${who(view.winner)} reached 100! 🎉`;
    tone = 'good';
  } else {
    const last = m && m.no === view.moveNo ? m : null;
    const mine = last?.seat === mySeat;
    if (last?.again) {
      note = mine ? 'You rolled a 6 — roll again!' : `${who(last.seat)} rolled a 6 and goes again`;
      tone = 'good';
    } else {
      const lead = last?.blocked
        ? `${who(last.seat)} needed an exact roll. `
        : last?.bounced
          ? `${who(last.seat)} bounced back to ${last.to}. `
          : '';
      note = lead + (myTurn ? 'Your turn — roll the die' : `${nameOf(view.seats[view.turn])}’s turn`);
    }
  }

  const dieSeat = show.die?.seat ?? view.turn;
  const rollLabel = over
    ? 'Game over'
    : canRoll
      ? sending
        ? 'Rolling…'
        : 'Roll'
      : myTurn
        ? 'Wait…'
        : `${nameOf(view.seats[view.turn])}’s turn`;

  return (
    <div className={`sl ${over ? 'over' : ''}`}>
      <div className="sl-grid">
        <div className="sl-board-wrap">
          <svg className="sl-board" viewBox={`0 0 ${W} ${W}`} role="img" aria-label="Snakes and Ladders board">
            {art}
            {order.map((seat) => {
              const tk = tokenAt(seat);
              return (
                <g
                  key={seat}
                  className={`sl-token ${tk.hidden ? 'hidden' : ''} ${tk.small ? 'small' : ''} ${seat === view.turn && !over ? 'turn' : ''}`}
                  style={{
                    transform: `translate(${tk.at.x}px, ${tk.at.y}px)`,
                    transitionDuration: `${tk.dur}ms`,
                    transitionTimingFunction: tk.ease,
                    ['--pc' as string]: colorOf(seat),
                  }}
                >
                  <g key={tk.hop} className={tk.hop ? 'sl-hop' : ''}>
                    <g className="sl-token-in">
                      <circle className="sl-token-ring" r="31" />
                      <circle className="sl-token-body" r="25" />
                      <text className="sl-token-text" y="9" textAnchor="middle">
                        {initial(seat)}
                      </text>
                    </g>
                  </g>
                </g>
              );
            })}
          </svg>
        </div>

        <aside className="sl-panel">
          <div className={`sl-note ${tone}`} role="status">
            {note}
          </div>
          <div className="sl-rollbar">
            <Die value={show.die?.value ?? 6} rolling={!!show.die?.rolling} color={colorOf(dieSeat)} />
            {mySeat >= 0 ? (
              <button className={`btn btn-lg sl-roll ${canRoll ? 'btn-primary ready' : ''}`} disabled={!canRoll || sending} onClick={roll}>
                🎲 {rollLabel}
              </button>
            ) : (
              <span className="muted small">Spectating</span>
            )}
          </div>
          <ul className="sl-players">
            {view.seats.map((id, seat) => {
              const s = show.sq[seat];
              return (
                <li
                  key={id}
                  className={`${seat === view.turn && !over ? 'active' : ''} ${view.winner === seat ? 'won' : ''}`}
                  style={{ ['--pc' as string]: colorOf(seat) }}
                >
                  <span className="sl-chip">{initial(seat)}</span>
                  <span className="sl-pname">
                    {nameOf(id)}
                    {id === me && <span className="muted"> (you)</span>}
                    {view.away.includes(id) && <span className="muted small"> · away</span>}
                  </span>
                  <span className="sl-sq">{s === 0 ? 'Start' : s}</span>
                </li>
              );
            })}
          </ul>
          <div className="sl-rules muted small">
            {FINISH_TEXT[view.finish]}
            {view.sixAgain ? ' · 6 rolls again' : ''}
            {view.seed ? (
              <>
                {' · '}Board code <strong className="sl-seed">{view.seed}</strong>
              </>
            ) : (
              ' · Classic board'
            )}
            {view.away.length > 0 && <div>Away players are rolled for automatically.</div>}
          </div>
        </aside>
      </div>
    </div>
  );
}
