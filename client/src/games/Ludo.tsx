import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { BASE, COLOR_NAMES, HOME, HOME_COLUMN, SAFE_SQUARES, target, type LudoEvent, type LudoView } from '../../../shared/games/ludo.ts';
import type { GameProps } from './types.ts';
import { useTurnAlert } from './common.tsx';
import { useSharedPointer } from './pointer.tsx';
import { play } from '../sound.ts';
import './ludo.css';

// ---------- board geometry ----------
// 15×15 grid, coordinates are cell centres [row, col] (0..14). Red's yard is top-left; everything else
// is red's layout turned clockwise by the colour index. The view is then turned so your yard is bottom-left.

type Pt = [number, number];
const cw = ([r, c]: Pt, k: number): Pt => {
  let p: Pt = [r, c];
  for (let i = 0; i < ((k % 4) + 4) % 4; i++) p = [p[1], 14 - p[0]];
  return p;
};

/** The 52 loop squares, starting at red's start square and going clockwise. */
const LOOP: Pt[] = (() => {
  const a: Pt[] = [];
  const quarter: Pt[] = [];
  for (let c = 1; c <= 5; c++) quarter.push([6, c]);
  for (let r = 5; r >= 0; r--) quarter.push([r, 6]);
  quarter.push([0, 7], [0, 8]);
  // 13 squares per quarter; the 4 quarters are rotations of each other.
  for (let k = 0; k < 4; k++) for (const p of quarter) a.push(cw(p, k));
  return a;
})();
const HOME_COL = (color: number, i: number) => cw([7, 1 + i], color);
const YARD_SPOTS: Pt[] = [
  [1.6, 1.6],
  [1.6, 3.4],
  [3.4, 1.6],
  [3.4, 3.4],
];
const yardSpot = (color: number, token: number, per: number) => cw(YARD_SPOTS[per === 2 ? token * 3 : token], color);
const homeSpot = (color: number, token: number, per: number) => cw([7 + (token - (per - 1) / 2) * 0.42, 6.15], color);

function cellOf(color: number, p: number, token: number, per: number): Pt {
  if (p === BASE) return yardSpot(color, token, per);
  if (p >= HOME) return homeSpot(color, token, per);
  if (p >= HOME_COLUMN) return HOME_COL(color, p - HOME_COLUMN);
  return LOOP[(color * 13 + p) % 52];
}

const START_SQUARES = [0, 13, 26, 39];

// ---------- animation ----------

interface Anim {
  tokens: number[][];
  /** Die shows a tumbling random face. */
  rolling: boolean;
  /** The token being moved ("seat:token"), drawn on top. */
  hot: string | null;
  /** Tokens flying back to their yard. */
  flying: string[];
}

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const ROLL_MS = 560;

/** Replays each new server event: tumble the die, hop the token square by square, send captured tokens home. */
function useLudoAnim(view: LudoView): Anim | null {
  const [anim, setAnim] = useState<Anim | null>(null);
  const seen = useRef(view.last?.seq ?? 0);
  useEffect(() => {
    const ev = view.last;
    if (!ev || ev.seq === seen.current) return;
    seen.current = ev.seq;
    if (reducedMotion()) {
      setAnim(null);
      playEnd(ev);
      return;
    }
    // Rebuild the board as it was before this event.
    const before = view.tokens.map((t) => t.slice());
    if (ev.move) before[ev.seat][ev.move.token] = ev.move.from;
    for (const c of ev.captures) before[c.seat][c.token] = c.from;

    const frames: { at: number; anim: Anim | null; fx?: () => void }[] = [];
    let t = 0;
    if (ev.roll !== null) {
      frames.push({ at: 0, anim: { tokens: before, rolling: true, hot: null, flying: [] }, fx: () => play('click') });
      t = ROLL_MS;
    }
    if (ev.move) {
      const { token, from, to } = ev.move;
      const key = `${ev.seat}:${token}`;
      const path = from === BASE ? [0] : Array.from({ length: to - from }, (_, i) => from + 1 + i);
      const step = Math.max(110, Math.min(190, 1500 / path.length));
      const cur = before.map((x) => x.slice());
      if (ev.roll !== null) t += 160; // let the result show before the token sets off
      frames.push({ at: t, anim: { tokens: cur.map((x) => x.slice()), rolling: false, hot: key, flying: [] } });
      for (const p of path) {
        cur[ev.seat][token] = p;
        frames.push({ at: t, anim: { tokens: cur.map((x) => x.slice()), rolling: false, hot: key, flying: [] } });
        t += step;
      }
      if (ev.captures.length) {
        for (const c of ev.captures) cur[c.seat][c.token] = BASE;
        const flying = ev.captures.map((c) => `${c.seat}:${c.token}`);
        frames.push({ at: t, anim: { tokens: cur.map((x) => x.slice()), rolling: false, hot: key, flying }, fx: () => play('capture') });
        t += 620;
      } else {
        frames.push({
          at: t,
          anim: { tokens: cur.map((x) => x.slice()), rolling: false, hot: key, flying: [] },
          fx: () => play(to === HOME ? 'snap' : 'move'),
        });
        t += 120;
      }
    }
    const timers = frames.map((f) => setTimeout(() => (setAnim(f.anim), f.fx?.()), f.at));
    timers.push(setTimeout(() => setAnim(null), t));
    setAnim(frames[0]?.anim ?? null);
    return () => timers.forEach(clearTimeout);
    // Only a new event restarts the replay; other room updates must not cancel it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.last?.seq]);
  return anim;
}

function playEnd(ev: LudoEvent) {
  if (ev.captures.length) play('capture');
  else if (ev.move) play(ev.move.to === HOME ? 'snap' : 'move');
  else play('click');
}

// ---------- die ----------

const PIPS: Record<number, number[]> = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

function Die({
  value,
  rolling,
  live,
  onRoll,
  color,
}: {
  value: number | null;
  rolling: boolean;
  live: boolean;
  onRoll?: () => void;
  color: string;
}) {
  const [face, setFace] = useState(value ?? 6);
  useEffect(() => {
    if (!rolling) return;
    const t = setInterval(() => setFace(1 + Math.floor(Math.random() * 6)), 70);
    return () => clearInterval(t);
  }, [rolling]);
  const shown = rolling ? face : value;
  return (
    <button
      className={`lu-die ${rolling ? 'rolling' : ''} ${live ? 'live' : ''} ${shown == null ? 'blank' : ''}`}
      style={{ ['--dc' as string]: color }}
      disabled={!live}
      onClick={onRoll}
      aria-label={live ? 'Roll the die' : shown ? `Die shows ${shown}` : 'Die'}
    >
      {Array.from({ length: 9 }, (_, i) => (
        <span key={i} className={`lu-pip ${shown && PIPS[shown].includes(i) ? 'on' : ''}`} />
      ))}
    </button>
  );
}

// ---------- component ----------

const pct = (v: number) => `${((v + 0.5) / 15) * 100}%`;

export function Ludo({ view, room, me, send, nameOf }: GameProps<LudoView>) {
  const mySeat = view.seats.indexOf(me);
  const myColor = mySeat === -1 ? 0 : view.colors[mySeat];
  const rot = (3 - myColor + 4) % 4;
  const over = room.status === 'ended' || view.winner !== null;
  const anim = useLudoAnim(view);
  const tokens = anim?.tokens ?? view.tokens;
  const myTurn = !over && mySeat === view.turn;
  const canRoll = myTurn && view.phase === 'roll' && !anim;
  const choosing = myTurn && view.phase === 'move' && !anim;
  const [pending, setPending] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  useTurnAlert(myTurn && !anim);
  // Show the pointer of the player to move. Squares, yards and tokens carry data-ptr keys, so pointers land
  // on the same spot even though each player sees the board turned to put their own yard bottom-left.
  const boardRef = useRef<HTMLDivElement>(null);
  const pointers = useSharedPointer(boardRef, { active: myTurn, from: view.seats[view.turn] });
  useEffect(() => setHover(null), [view.last?.seq]);

  const act = async (a: unknown) => {
    if (pending) return;
    setPending(true);
    await send(a);
    setPending(false);
  };
  const roll = () => canRoll && act({ type: 'roll' });

  // Space / Enter rolls when it's your turn (unless typing in chat).
  useEffect(() => {
    if (!canRoll) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'BUTTON' || el.isContentEditable)) return;
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        roll();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const at = (color: number, p: number, token: number) => cw(cellOf(color, p, token, view.tokensPer), rot);
  const who = (seat: number) => (view.seats[seat] === me ? 'You' : nameOf(view.seats[seat]));
  const colorName = (seat: number) => COLOR_NAMES[view.colors[seat]];

  // Group tokens on the same loop / home-column square so stacks fan out.
  const groups = new Map<string, string[]>();
  tokens.forEach((toks, s) =>
    toks.forEach((p, t) => {
      if (p === BASE || p >= HOME) return;
      const [r, c] = at(view.colors[s], p, t);
      const k = `${r},${c}`;
      groups.set(k, [...(groups.get(k) ?? []), `${s}:${t}`]);
    }),
  );

  const ev = view.last;
  const movable = new Set(choosing ? view.movable : []);
  const hoverTo = choosing && hover !== null && view.dice ? target(view.tokens[mySeat][hover], view.dice) : null;
  const hoverAt = hoverTo !== null && hover !== null ? at(myColor, hoverTo, hover) : null;

  // Status line
  let note: string;
  let hi = false;
  if (over) {
    note = view.winner !== null ? `${who(view.winner)} got every token home!` : 'Game over';
    hi = true;
  } else if (anim?.rolling) note = `${who(ev!.seat)} ${ev!.seat === mySeat ? 'roll' : 'rolls'}…`;
  else if (anim && ev?.captures.length) {
    const victims = [...new Set(ev.captures.map((c) => (c.seat === mySeat ? 'you' : who(c.seat))))].join(' & ');
    note = `${who(ev.seat)} sent ${victims} back to the yard!`;
    hi = true;
  } else if (anim) note = `${who(ev!.seat)} ${ev!.seat === mySeat ? 'move' : 'moves'}…`;
  else if (ev?.pass === 'three-sixes' && ev.seat !== view.turn) {
    note = `Three 6s in a row — ${who(ev.seat)} ${ev.seat === mySeat ? 'lose' : 'loses'} the turn`;
    hi = true;
  } else if (ev?.pass === 'no-move' && ev.seat !== view.turn) note = `${who(ev.seat)} rolled ${ev.roll} — no move`;
  else if (choosing) note = `You rolled ${view.dice} — pick a glowing token`;
  else if (canRoll) {
    const bonus = ev?.seat === mySeat && (ev.bonus || (ev.pass === 'no-move' && ev.roll === 6));
    note =
      ev?.seat === mySeat && ev.bonus === 'capture'
        ? 'Capture! Roll again'
        : ev?.seat === mySeat && ev.bonus === 'home'
          ? 'Token home! Roll again'
          : bonus
            ? 'You rolled a 6 — roll again'
            : 'Your turn — roll the die';
    hi = !!bonus;
  } else if (view.phase === 'move') note = `${who(view.turn)} rolled ${view.dice} and is choosing…`;
  else note = mySeat === -1 ? `${who(view.turn)} to roll` : `Waiting for ${who(view.turn)} to roll…`;

  const dieValue = view.phase === 'move' ? view.dice : (ev?.roll ?? null);
  const dieSeat = anim ? ev!.seat : view.turn;
  const tally = room.game ? room.scores[room.game.id] : undefined;
  const showScore = !!tally && view.seats.some((id) => (tally[id] ?? 0) > 0);

  // ---------- board svg ----------
  const rect = ([r, c]: Pt, cls: string, key: string | number, style?: CSSProperties) => (
    <rect key={key} data-ptr={key} x={c} y={r} width={1} height={1} className={cls} style={style} />
  );
  const colorVar = (color: number) => `var(--lu-c${color})`;
  const board = (
    <svg className="lu-svg" viewBox="0 0 15 15" aria-hidden>
      <rect x={0} y={0} width={15} height={15} className="lu-bg" />
      {[0, 1, 2, 3].map((color) => {
        const [r, c] = cw([0, 0], color + rot);
        const [r2, c2] = cw([5, 5], color + rot);
        const x = Math.min(c, c2);
        const y = Math.min(r, r2);
        const active = view.colors[view.turn] === color && !over;
        return (
          <g
            key={`y${color}`}
            data-ptr={`y${color}`}
            className={`lu-yard ${view.colors.includes(color) ? '' : 'unused'} ${active ? 'active' : ''}`}
            style={{ ['--yc' as string]: colorVar(color) }}
          >
            <rect x={x} y={y} width={6} height={6} className="lu-yard-bg" />
            <rect x={x + 0.75} y={y + 0.75} width={4.5} height={4.5} rx={0.6} className="lu-yard-in" />
            {YARD_SPOTS.slice(0, 4).map((_, i) => {
              const [sr, sc] = cw(cw(YARD_SPOTS[i], color), rot);
              return <circle key={i} cx={sc + 0.5} cy={sr + 0.5} r={0.55} className="lu-spot" />;
            })}
          </g>
        );
      })}
      {LOOP.map((p, i) => {
        const startOf = START_SQUARES.indexOf(i);
        const style = startOf >= 0 ? { fill: colorVar(startOf) } : undefined;
        return rect(cw(p, rot), `lu-cell ${startOf >= 0 ? 'start' : ''}`, `l${i}`, style);
      })}
      {[0, 1, 2, 3].map((color) =>
        [0, 1, 2, 3, 4].map((i) => rect(cw(HOME_COL(color, i), rot), 'lu-cell homecol', `h${color}${i}`, { fill: colorVar(color) })),
      )}
      {SAFE_SQUARES.filter((s) => !START_SQUARES.includes(s)).map((s) => {
        const [r, c] = cw(LOOP[s], rot);
        return (
          <text key={`s${s}`} x={c + 0.5} y={r + 0.56} className="lu-star">
            ★
          </text>
        );
      })}
      {START_SQUARES.map((s, color) => {
        // Arrow on each start square, pointing the way round.
        const [r, c] = cw(LOOP[s], rot);
        const [r2, c2] = cw(LOOP[s + 1], rot);
        const ang = (Math.atan2(r2 - r, c2 - c) * 180) / Math.PI;
        return (
          <text key={`a${color}`} x={c + 0.5} y={r + 0.53} className="lu-arrow" transform={`rotate(${ang} ${c + 0.5} ${r + 0.5})`}>
            ➜
          </text>
        );
      })}
      {[0, 1, 2, 3].map((color) => {
        const pts = (
          [
            [5.5, 5.5],
            [8.5, 5.5],
            [7, 7],
          ] as Pt[]
        ).map((p) => cw(cw(p, color), rot));
        return (
          <polygon
            key={`t${color}`}
            data-ptr={`c${color}`}
            points={pts.map(([r, c]) => `${c + 0.5},${r + 0.5}`).join(' ')}
            style={{ fill: colorVar(color) }}
            className="lu-tri"
          />
        );
      })}
    </svg>
  );

  return (
    <div className="lu">
      <div className="lu-wrap">
        <div className="lu-players">
          {view.seats.map((id, s) => {
            const home = view.tokens[s].filter((p) => p === HOME).length;
            const active = !over && s === view.turn;
            return (
              <div
                key={id}
                className={`lu-player ${active ? 'active' : ''} ${view.winner === s ? 'won' : ''}`}
                style={{ ['--pc' as string]: colorVar(view.colors[s]) }}
              >
                <span className="lu-dot" aria-label={colorName(s)} />
                <span className="lu-name">{nameOf(id)}</span>
                {id === me && <span className="lu-you">(you)</span>}
                <span className="lu-home" title={`${home} of ${view.tokensPer} tokens home`}>
                  {home}/{view.tokensPer}
                </span>
                {showScore && (
                  <span className="lu-score" title={`${nameOf(id)} has won ${tally![id] ?? 0} in this room`}>
                    🏆{tally![id] ?? 0}
                  </span>
                )}
              </div>
            );
          })}
        </div>

        <div ref={boardRef} className={`lu-board ${choosing ? 'choosing' : ''}`} aria-label="Ludo board">
          {board}
          {hoverAt && (
            <span className="lu-target" style={{ left: pct(hoverAt[1]), top: pct(hoverAt[0]), ['--pc' as string]: colorVar(myColor) }} />
          )}
          {tokens.map((toks, s) =>
            toks.map((p, t) => {
              const key = `${s}:${t}`;
              const [r, c] = at(view.colors[s], p, t);
              const group = p === BASE || p >= HOME ? null : groups.get(`${r},${c}`)!;
              let dx = 0;
              let dy = 0;
              let scale = p >= HOME ? 0.62 : 1;
              if (group && group.length > 1) {
                const k = group.indexOf(key);
                const ang = (k / group.length) * Math.PI * 2 - Math.PI / 4;
                dx = Math.cos(ang) * 0.2;
                dy = Math.sin(ang) * 0.2;
                scale = 0.72;
              }
              const isMovable = s === mySeat && movable.has(t);
              const cls = [
                'lu-token',
                isMovable ? 'movable' : '',
                anim?.hot === key ? 'hot' : '',
                anim?.flying.includes(key) ? 'flying' : '',
                !anim && ev?.move && ev.seat === s && ev.move.token === t ? 'last' : '',
              ].join(' ');
              const style = {
                left: pct(c + dx),
                top: pct(r + dy),
                ['--pc' as string]: colorVar(view.colors[s]),
                ['--sc' as string]: scale,
              } as CSSProperties;
              const where =
                p === BASE ? 'in the yard' : p >= HOME ? 'home' : p >= HOME_COLUMN ? 'in the home column' : `${p} squares from start`;
              return (
                <button
                  key={key}
                  data-ptr={`t${key}`}
                  className={cls}
                  style={style}
                  disabled={!isMovable || pending}
                  onClick={() => act({ type: 'move', token: t })}
                  onPointerEnter={() => isMovable && setHover(t)}
                  onPointerLeave={() => setHover((h) => (h === t ? null : h))}
                  onFocus={() => isMovable && setHover(t)}
                  onBlur={() => setHover((h) => (h === t ? null : h))}
                  aria-label={`${who(s) === 'You' ? 'Your' : `${who(s)}’s`} ${colorName(s).toLowerCase()} token ${t + 1}, ${where}${isMovable ? ' — move it' : ''}`}
                />
              );
            }),
          )}
        </div>
        {pointers}

        <div className="lu-panel">
          <Die
            value={dieValue}
            rolling={!!anim?.rolling}
            live={canRoll && !pending}
            onRoll={roll}
            color={colorVar(view.colors[dieSeat] ?? 0)}
          />
          <div className={`lu-note ${hi ? 'hi' : ''}`} role="status">
            {note}
          </div>
          {canRoll && <div className="lu-hint muted small">Tap the die{matchMedia('(hover: hover)').matches ? ' or press Space' : ''}</div>}
          {mySeat === -1 && <div className="lu-hint muted small">Spectating</div>}
        </div>
      </div>
    </div>
  );
}
