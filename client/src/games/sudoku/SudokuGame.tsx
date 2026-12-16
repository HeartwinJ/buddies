import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { IconBulb, IconEraser, IconFlag, IconPencil } from '@tabler/icons-react';
import { fmtTime, PENALTY_S, type BoardView, type SudokuView } from '../../../../shared/games/sudoku.ts';
import { UNITS, boxOf, clashes, colOf, rowOf } from '../../../../shared/games/sudoku-gen.ts';
import { onGameEvent, serverNow } from '../../net.ts';
import type { GameProps } from '../types.ts';
import { sfx } from './sfx.ts';
import './sudoku.css';

const DIGITS = [1, 2, 3, 4, 5, 6, 7, 8, 9];
const ordinal = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'}`;
const initial = (name: string) => [...name.trim()][0]?.toUpperCase() ?? '?';

/** Units (row, column, box) through `cell` that are full and free of clashes on `values`. */
export function completedUnits(values: number[], cell: number): number[][] {
  return UNITS.filter((u) => u.includes(cell) && u.every((i) => values[i]) && new Set(u.map((i) => values[i])).size === 9);
}

/** Elapsed ms on a board, ticking each second until it is finished. */
function useElapsed(startedAt: number | undefined, finishedAt: number | null | undefined, frozen: boolean) {
  const [now, setNow] = useState(() => serverNow());
  const running = startedAt !== undefined && finishedAt == null && !frozen;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNow(serverNow()), 1000);
    return () => clearInterval(t);
  }, [running]);
  if (startedAt === undefined) return 0;
  return (finishedAt ?? now) - startedAt;
}

interface CellsProps {
  board: BoardView;
  puzzle: number[];
  solution: number[] | null;
  sel: number | null;
  bad: Set<number>;
  flash: Set<number>;
  shake: number | null;
  sparkle: number | null;
  solved: boolean;
  colourOf: (p: string) => string;
  cursors: { cell: number; colour: string; letter: string; name: string }[];
  /** Co-op: mark each entered digit with its placer's colour. */
  showMarks: boolean;
  onPick: (cell: number) => void;
}

const Cells = memo(function Cells({ board, puzzle, solution, sel, bad, flash, shake, sparkle, solved, colourOf, cursors, showMarks, onPick }: CellsProps) {
  const selVal = sel !== null ? board.values[sel] : 0;
  const hinted = new Set(board.hinted);
  const byCell = new Map<number, typeof cursors>();
  for (const c of cursors) byCell.set(c.cell, [...(byCell.get(c.cell) ?? []), c]);
  return (
    <>
      {board.values.map((v, i) => {
        const r = rowOf(i);
        const c = colOf(i);
        const peer = sel !== null && i !== sel && (rowOf(sel) === r || colOf(sel) === c || boxOf(sel) === boxOf(i));
        const same = !!selVal && v === selVal;
        const given = !!puzzle[i];
        const reveal = !v && solution ? solution[i] : 0;
        const cls = [
          'sd-cell',
          given ? 'given' : v ? 'entered' : '',
          hinted.has(i) ? 'hinted' : '',
          i === sel ? 'sel' : peer ? 'peer' : '',
          same ? 'same' : '',
          bad.has(i) ? 'bad' : '',
          flash.has(i) ? 'flash' : '',
          shake === i ? 'shake' : '',
          sparkle === i ? 'sparkle' : '',
          c % 3 === 2 && c < 8 ? 'edge-r' : '',
          r % 3 === 2 && r < 8 ? 'edge-b' : '',
        ]
          .filter(Boolean)
          .join(' ');
        const who = board.by[i];
        const here = byCell.get(i);
        const vars: Record<string, string> = { '--d': `${(r + c) * 35}ms` };
        const mark = !!who && !given && showMarks;
        if (mark) vars['--pc'] = colourOf(who);
        if (here) vars['--cc'] = here[0].colour;
        const style = vars as CSSProperties;
        return (
          <div
            key={i}
            role="gridcell"
            aria-selected={i === sel}
            aria-label={`Row ${r + 1}, column ${c + 1}${v ? `, ${v}` : ', empty'}${given ? ', given' : ''}`}
            className={`${cls}${solved ? ' won' : ''}${here ? ' cursor' : ''}${mark ? ' mark' : ''}`}
            style={style}
            data-i={i}
            onPointerDown={() => onPick(i)}
          >
            {v ? (
              <span className="sd-digit">{v}</span>
            ) : reveal ? (
              <span className="sd-digit reveal">{reveal}</span>
            ) : board.notes[i] ? (
              <span className="sd-notes" aria-hidden>
                {DIGITS.map((d) => (
                  <span key={d} className={selVal === d ? 'hl' : ''}>
                    {board.notes[i] & (1 << d) ? d : ''}
                  </span>
                ))}
              </span>
            ) : null}
            {here && (
              <span className="sd-tags" aria-hidden>
                {here.map((t) => (
                  <span key={t.name} className="sd-tag" style={{ ['--cc' as string]: t.colour }} title={t.name}>
                    {t.letter}
                  </span>
                ))}
              </span>
            )}
          </div>
        );
      })}
    </>
  );
});

export default function SudokuGame({ view, room, me, send, nameOf }: GameProps<SudokuView>) {
  const board = view.board;
  const over = room.status === 'ended' || view.over;
  const playing = view.players.includes(me);
  const mine = view.racers.find((r) => r.id === me);
  const done = !board || board.finishedAt !== null || board.gaveUp || over || !playing;

  const [sel, setSel] = useState<number | null>(null);
  const [notesMode, setNotesMode] = useState(false);
  const [flash, setFlash] = useState<Set<number>>(new Set());
  const [shake, setShake] = useState<number | null>(null);
  const [sparkle, setSparkle] = useState<number | null>(null);
  const [banner, setBanner] = useState<{ key: number; text: string } | null>(null);
  const [confirmGiveUp, setConfirmGiveUp] = useState(false);
  const boardRef = useRef<HTMLDivElement>(null);

  const colourOf = useMemo(() => {
    const m = new Map(room.players.map((p) => [p.id, p.color]));
    return (id: string) => m.get(id) ?? 'var(--accent)';
  }, [room.players]);

  const bad = useMemo(() => {
    if (!board) return new Set<number>();
    const out = clashes(board.values);
    for (const i of board.wrong) out.add(i);
    for (let i = 0; i < 81; i++) if (view.puzzle[i]) out.delete(i);
    return out;
  }, [board, view.puzzle]);

  // Sounds and flashes for changes to the board: a unit completed, the puzzle solved.
  const prevValues = useRef(board?.values);
  const prevFinished = useRef(board?.finishedAt ?? null);
  useEffect(() => {
    if (!board) return;
    const before = prevValues.current;
    prevValues.current = board.values;
    if (prevFinished.current === null && board.finishedAt !== null) {
      prevFinished.current = board.finishedAt;
      sfx.solved();
      return;
    }
    if (!before) return;
    const changed = board.values.flatMap((v, i) => (v !== before[i] && v ? [i] : []));
    const lit = new Set<number>();
    for (const i of changed) for (const u of completedUnits(board.values, i)) if (u.some((j) => before[j] !== board.values[j])) u.forEach((j) => lit.add(j));
    if (!lit.size) return;
    setFlash(lit);
    sfx.unit();
    const t = setTimeout(() => setFlash(new Set()), 700);
    return () => clearTimeout(t);
  }, [board]);

  // Targeted events: a wrong digit, a hint, someone finishing a race.
  useEffect(
    () =>
      onGameEvent((e: { t: string; p: string; cell?: number; place?: number }) => {
        if (e.t === 'mistake') {
          sfx.nope();
          setShake(e.cell!);
          setTimeout(() => setShake(null), 450);
        } else if (e.t === 'hint') {
          sfx.hint();
          setSparkle(e.cell!);
          setTimeout(() => setSparkle(null), 900);
        } else if (e.t === 'finished' && e.p !== me) {
          sfx.other();
          setBanner({ key: Date.now(), text: `${nameOf(e.p)} finished ${ordinal(e.place!)}` });
          setTimeout(() => setBanner(null), 3200);
        }
      }),
    [me, nameOf],
  );

  const pick = (cell: number | null) => {
    setSel(cell);
    if (view.mode === 'coop' && playing && !over) void send({ type: 'cursor', cell });
  };

  const isFixed = (cell: number) =>
    !board || !!view.puzzle[cell] || board.hinted.includes(cell) || (view.checking === 'strict' && !!board.values[cell] && !board.wrong.includes(cell));

  const enter = (d: number, asNote = notesMode) => {
    if (done || sel === null) return;
    if (isFixed(sel)) {
      sfx.nope();
      return;
    }
    if (asNote) {
      if (board!.values[sel]) {
        sfx.nope();
        return;
      }
      sfx.note();
      void send({ type: 'note', cell: sel, value: d });
      return;
    }
    if (board!.values[sel] === d) return;
    sfx.place(d);
    void send({ type: 'set', cell: sel, value: d });
  };
  const erase = () => {
    if (done || sel === null || isFixed(sel) || !board!.values[sel]) return;
    sfx.erase();
    void send({ type: 'set', cell: sel, value: 0 });
  };
  const hint = () => {
    if (done || !view.hintsOn) return;
    void send({ type: 'hint', cell: sel });
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const moves: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    };
    const digit = /^Digit([1-9])$/.exec(e.code)?.[1] ?? (/^[1-9]$/.test(e.key) ? e.key : null);
    if (moves[e.key]) {
      const [dr, dc] = moves[e.key];
      const cur = sel ?? 40;
      const r = (rowOf(cur) + (sel === null ? 0 : dr) + 9) % 9;
      const c = (colOf(cur) + (sel === null ? 0 : dc) + 9) % 9;
      pick(r * 9 + c);
    } else if (digit) enter(Number(digit), notesMode !== e.shiftKey);
    else if (e.key === 'Backspace' || e.key === 'Delete' || e.key === '0') erase();
    else if (e.key.toLowerCase() === 'n') setNotesMode((n) => !n);
    else if (e.key === 'Escape') pick(null);
    else return;
    e.preventDefault();
  };

  // Digits still to place (a digit on the board 9 times is done).
  const counts = useMemo(() => {
    const n = Array(10).fill(0);
    for (const v of board?.values ?? []) n[v]++;
    return n;
  }, [board]);

  const elapsed = useElapsed(board?.startedAt ?? mine?.startedAt, board?.finishedAt, over);
  const penalty = view.mode === 'race' && board ? (board.hints + (view.checking === 'strict' ? board.mistakes : 0)) * PENALTY_S * 1000 : 0;

  const cursors = useMemo(
    () =>
      Object.entries(view.cursors).flatMap(([p, cell]) =>
        p !== me && cell !== null && view.players.includes(p) ? [{ cell, colour: colourOf(p), letter: initial(nameOf(p)), name: nameOf(p) }] : [],
      ),
    [view.cursors, view.players, me, colourOf, nameOf],
  );

  const diffLabel = view.difficulty[0].toUpperCase() + view.difficulty.slice(1);
  const solved = !!board && board.finishedAt !== null;
  const place = view.finishOrder.indexOf(me);

  let note: string;
  if (!board) note = 'Watching the race';
  else if (solved && view.mode === 'race') note = `Solved — ${ordinal(place + 1)}${penalty ? ` (+${fmtTime(penalty)} penalty)` : ''}`;
  else if (solved) note = 'Solved!';
  else if (board.gaveUp) note = over ? 'You gave up — here’s the solution' : 'You gave up — waiting for the others';
  else if (over) note = 'Game over — here’s the solution';
  else if (!playing) note = 'Watching';
  else if (sel === null) note = 'Pick a cell';
  else if (bad.has(sel)) note = view.checking === 'strict' && board.wrong.includes(sel) ? 'That digit is wrong' : 'That digit clashes';
  else note = notesMode ? 'Notes: digits go in small' : 'Pick a digit';

  return (
    <div className="sd">
      <div className="sd-layout">
        <div className="sd-main">
          {board ? (
            <div
              ref={boardRef}
              className={`sd-board${solved ? ' solved' : ''}${done ? ' done' : ''}`}
              role="grid"
              aria-label="Sudoku grid"
              tabIndex={0}
              onKeyDown={onKey}
            >
              <Cells
                board={board}
                puzzle={view.puzzle}
                solution={view.solution}
                sel={sel}
                bad={bad}
                flash={flash}
                shake={shake}
                sparkle={sparkle}
                solved={solved}
                colourOf={colourOf}
                cursors={cursors}
                showMarks={view.mode === 'coop' && view.players.length > 1}
                onPick={(i) => {
                  pick(i === sel ? null : i);
                  boardRef.current?.focus();
                }}
              />
              {banner && (
                <div key={banner.key} className="sd-banner" role="status">
                  {banner.text}
                </div>
              )}
            </div>
          ) : (
            <div className="sd-watch">The racers’ grids are private. Progress is on the right.</div>
          )}
        </div>

        <aside className="sd-side">
          <div className="sd-head">
            <span className="sd-chip">{view.mode === 'coop' ? 'Co-op' : 'Race'}</span>
            <span className="sd-chip">{diffLabel}</span>
            {view.daily && <span className="sd-chip">Daily {view.daily}</span>}
            {board && (
              <span className="sd-time" aria-label="Time" title={penalty ? `Includes ${fmtTime(penalty)} of penalties` : undefined}>
                {fmtTime(elapsed + penalty)}
              </span>
            )}
          </div>

          {view.mode === 'coop' ? (
            <div className="sd-players" role="list" aria-label="Players">
              {view.players.map((p) => (
                <span key={p} role="listitem" className="sd-pchip" style={{ ['--cc' as string]: colourOf(p) }}>
                  <span className="sd-dot" />
                  {nameOf(p)}
                  {p === me && <span className="sd-you"> (you)</span>}
                </span>
              ))}
              {board && (board.mistakes > 0 || board.hints > 0) && (
                <span className="sd-counts">
                  {board.mistakes > 0 && `${board.mistakes} mistake${board.mistakes > 1 ? 's' : ''}`}
                  {board.mistakes > 0 && board.hints > 0 && ' · '}
                  {board.hints > 0 && `${board.hints} hint${board.hints > 1 ? 's' : ''}`}
                </span>
              )}
            </div>
          ) : (
            <div className="sd-racers" role="list" aria-label="Racers">
              {view.racers.map((r) => {
                const at = view.finishOrder.indexOf(r.id);
                return (
                  <div key={r.id} role="listitem" className={`sd-racer${at === 0 ? ' first' : ''}`} style={{ ['--cc' as string]: colourOf(r.id) }}>
                    <span className="sd-rname">
                      {nameOf(r.id)}
                      {r.id === me && <span className="sd-you"> (you)</span>}
                    </span>
                    <span className="sd-rstat">
                      {r.time !== null ? `${ordinal(at + 1)} · ${fmtTime(r.time)}` : r.gaveUp ? 'gave up' : `${Math.round(r.progress * 100)}%`}
                    </span>
                    <span className="sd-bar" aria-hidden>
                      <span style={{ width: `${(r.time !== null ? 1 : r.progress) * 100}%` }} />
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          <div className={`sd-note${sel !== null && bad.has(sel) && !done ? ' warn' : ''}${solved ? ' good' : ''}`} role="status">
            {note}
          </div>

          {board && !done && (
            <>
              <div className="sd-pad" role="group" aria-label="Digits">
                {DIGITS.map((d) => (
                  <button
                    key={d}
                    className={`sd-key${counts[d] >= 9 ? ' full' : ''}`}
                    onClick={() => enter(d)}
                    disabled={sel === null}
                    aria-label={notesMode ? `Note ${d}` : `${d}`}
                  >
                    <span className="sd-key-d">{d}</span>
                    <span className="sd-key-n">{Math.max(0, 9 - counts[d])}</span>
                  </button>
                ))}
              </div>
              <div className="sd-tools">
                <button className={`btn${notesMode ? ' btn-primary' : ''}`} aria-pressed={notesMode} onClick={() => setNotesMode((n) => !n)} title="Notes (N, or hold Shift)">
                  <IconPencil size={16} /> Notes
                </button>
                <button className="btn" onClick={erase} disabled={sel === null} title="Clear (Backspace)">
                  <IconEraser size={16} /> Clear
                </button>
                {view.hintsOn && (
                  <button className="btn" onClick={hint} title={view.mode === 'race' ? `Adds ${PENALTY_S} seconds` : 'Fill in a cell'}>
                    <IconBulb size={16} /> Hint
                  </button>
                )}
                {view.mode === 'race' &&
                  (confirmGiveUp ? (
                    <button className="btn btn-danger" onClick={() => void send({ type: 'giveup' })}>
                      <IconFlag size={16} /> Sure?
                    </button>
                  ) : (
                    <button className="btn btn-ghost" onClick={() => setConfirmGiveUp(true)}>
                      <IconFlag size={16} /> Give up
                    </button>
                  ))}
              </div>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
