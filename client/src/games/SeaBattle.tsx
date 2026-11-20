import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import {
  FLEET,
  SHIP_NAMES,
  SIZE,
  fits,
  shipCells,
  type Fleet,
  type Mark,
  type Placement,
  type SeaBattleView,
  type Ship,
} from '../../../shared/games/seabattle.ts';
import type { GameProps } from './types.ts';
import { TurnBanner, useMoveSound, useTurnAlert } from './common.tsx';
import { toast } from '../ui.ts';
import { RemotePointers, usePointerSend } from './pointer.tsx';
import './seabattle.css';

const CELLS = Array.from({ length: SIZE * SIZE }, (_, i) => i);
const COLS = 'ABCDEFGHIJ';
const cellName = (i: number) => `${COLS[i % SIZE]}${Math.floor(i / SIZE) + 1}`;

/** Draft fleet with `slot` moved to `p`; returns null if it doesn't fit or overlaps another ship. */
function moveShip(fleet: Fleet, slot: number, p: Placement): Fleet | null {
  const len = FLEET[slot];
  if (!fits(p, len)) return null;
  const taken = new Set(fleet.flatMap((q, i) => (q && i !== slot ? shipCells(q, FLEET[i]) : [])));
  if (shipCells(p, len).some((x) => taken.has(x))) return null;
  return fleet.map((q, i) => (i === slot ? p : q));
}

type ShipKind = 'own' | 'sunk' | 'revealed' | 'ghost' | 'bad';
interface ShipItem {
  ship: Ship;
  kind: ShipKind;
  sel?: boolean;
}

function ShipShape({ ship, kind, sel, color }: ShipItem & { color?: string }) {
  return (
    <div
      className={`sb-ship ${kind} ${ship.v ? 'v' : 'h'} ${sel ? 'sel' : ''}`}
      style={{
        gridRow: `${ship.r + 1} / span ${ship.v ? ship.len : 1}`,
        gridColumn: `${ship.c + 1} / span ${ship.v ? 1 : ship.len}`,
        ['--sc' as string]: color,
      }}
      aria-hidden
    />
  );
}

function Grid({
  marks,
  ships = [],
  label,
  size,
  color,
  clickable,
  onCell,
  onHover,
  lastCell,
  ariaLabel,
  gridRef,
}: {
  marks: Mark[];
  ships?: ShipItem[];
  label?: ReactNode;
  size: 'lg' | 'sm';
  color?: string;
  clickable?: (i: number) => boolean;
  onCell?: (i: number) => void;
  onHover?: (i: number | null) => void;
  lastCell?: number | null;
  ariaLabel: string;
  gridRef?: RefObject<HTMLDivElement | null>;
}) {
  return (
    <div className={`sb-sea sb-${size}`}>
      {label && <div className="sb-label">{label}</div>}
      <div ref={gridRef} className="sb-grid" role="grid" aria-label={ariaLabel} onPointerLeave={() => onHover?.(null)}>
        {ships.map((s) => (
          <ShipShape key={`${s.kind}-${s.ship.slot}`} {...s} color={color} />
        ))}
        {CELLS.map((i) => {
          const m = marks[i];
          const can = !!clickable?.(i);
          const r = Math.floor(i / SIZE);
          const c = i % SIZE;
          return (
            <button
              key={i}
              data-ptr={i}
              className={`sb-cell ${m === 1 ? 'miss' : m === 2 ? 'hit' : ''} ${lastCell === i ? 'last' : ''} ${can ? 'can' : ''}`}
              style={{ gridRow: r + 1, gridColumn: c + 1 }}
              disabled={!can}
              onClick={() => onCell?.(i)}
              onPointerEnter={(e) => e.pointerType === 'mouse' && onHover?.(i)}
              aria-label={`${cellName(i)}${m === 1 ? ' miss' : m === 2 ? ' hit' : ''}`}
            >
              {m === 1 && <span className="sb-dot" />}
              {m === 2 && <span className="sb-x">✕</span>}
              {lastCell === i && m !== 0 && <span className={`sb-splash ${m === 2 ? 'boom' : 'ripple'}`} aria-hidden />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function SeaBattle({ view, room, me, send, nameOf }: GameProps<SeaBattleView>) {
  const mySeat = view.seats.indexOf(me) as 0 | 1 | -1;
  const seated = mySeat !== -1;
  const colorOf = (seat: number) => room.players.find((p) => p.id === view.seats[seat])?.color;
  // The room can end the game without the module knowing (e.g. a resignation).
  const ended = room.status === 'ended' || view.phase === 'over';
  const shots = view.boards[0].shotsOn.concat(view.boards[1].shotsOn).filter((m) => m !== 0).length;
  useMoveSound(shots, view.lastShot && view.lastShot.result !== 'miss' ? 'capture' : 'move');
  useTurnAlert(seated && !ended && view.phase === 'firing' && view.turn === mySeat);

  const marks =
    view.phase === 'placing'
      ? view.boards.map((b) => (b.ready ? '✓' : '…'))
      : view.boards.map((b) => `🚢${b.shipsLeft}`);

  return (
    <div className={`sb ${seated && view.phase !== 'placing' ? 'sb-duel' : ''}`}>
      <TurnBanner room={room} seats={view.seats} turn={view.phase === 'firing' ? view.turn : -1} marks={marks} />
      {view.phase === 'placing' && seated && !ended ? (
        <Placement view={view} mySeat={mySeat} send={send} color={colorOf(mySeat)} />
      ) : view.phase === 'placing' && !ended ? (
        <p className="sb-status">
          Players are positioning their fleets…{' '}
          {view.boards.map((b, i) => `${nameOf(view.seats[i])}: ${b.ready ? 'ready' : 'placing'}`).join(' · ')}
        </p>
      ) : (
        <Battle view={view} ended={ended} mySeat={mySeat} send={send} nameOf={nameOf} colorOf={colorOf} />
      )}
    </div>
  );
}

function Placement({
  view,
  mySeat,
  send,
  color,
}: {
  view: SeaBattleView;
  mySeat: 0 | 1;
  send: GameProps<SeaBattleView>['send'];
  color?: string;
}) {
  const fleet = view.draft!;
  const ready = view.boards[mySeat].ready;
  const otherReady = view.boards[1 - mySeat].ready;
  const firstFree = fleet.findIndex((p) => p === null);
  const [selected, setSelected] = useState<number | null>(firstFree === -1 ? null : firstFree);
  const [vertical, setVertical] = useState(false);
  const [hover, setHover] = useState<number | null>(null);

  const placeAt = (cell: number, slot: number, v: boolean) => {
    const next = moveShip(fleet, slot, { r: Math.floor(cell / SIZE), c: cell % SIZE, v });
    if (!next) {
      toast('That ship doesn’t fit there');
      return false;
    }
    send({ type: 'fleet', fleet: next });
    const free = next.findIndex((p) => p === null);
    setSelected(free === -1 ? null : free);
    return true;
  };

  const rotate = () => {
    if (ready) return;
    const v = !vertical;
    setVertical(v);
    if (selected !== null) {
      const p = fleet[selected];
      if (p) {
        const next = moveShip(fleet, selected, { ...p, v });
        if (next) send({ type: 'fleet', fleet: next });
        else toast('No room to rotate here');
      }
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === 'r' || e.key === 'R') && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
        rotate();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const shipAt = (cell: number) =>
    fleet.findIndex((p, slot) => p !== null && shipCells(p, FLEET[slot]).includes(cell));

  const onCell = (cell: number) => {
    if (ready) return;
    const hit = shipAt(cell);
    if (selected !== null && (hit === -1 || hit === selected)) {
      if (hit === selected && fleet[selected]) {
        // Tapping the selected ship again deselects it.
        setSelected(null);
        return;
      }
      placeAt(cell, selected, vertical);
    } else if (hit !== -1) {
      setSelected(hit);
      setVertical(fleet[hit]!.v);
    }
  };

  const ships: ShipItem[] = fleet.flatMap((p, slot) =>
    p ? [{ ship: { ...p, slot, len: FLEET[slot] }, kind: 'own' as const, sel: !ready && slot === selected }] : [],
  );
  if (!ready && selected !== null && hover !== null && shipAt(hover) === -1) {
    const p = { r: Math.floor(hover / SIZE), c: hover % SIZE, v: vertical };
    const ok = !!moveShip(fleet, selected, p);
    const len = FLEET[selected];
    // Clip the ghost to the grid so it never overflows.
    const clipped = { ...p, slot: 99, len: Math.min(len, p.v ? SIZE - p.r : SIZE - p.c) };
    ships.push({ ship: clipped, kind: ok ? 'ghost' : 'bad' });
  }

  const complete = firstFree === -1;

  return (
    <div className={`sb-place ${ready ? 'is-ready' : ''}`}>
      <div className="sb-place-board">
        <Grid
          marks={view.boards[mySeat].shotsOn}
          ships={ships}
          size="lg"
          color={color}
          clickable={() => !ready}
          onCell={onCell}
          onHover={setHover}
          ariaLabel="Your waters"
          label={<span>Your waters</span>}
        />
      </div>
      <div className="sb-panel card">
        <p className="sb-hint muted small">
          {ready
            ? otherReady
              ? 'Both ready!'
              : 'Waiting for your opponent to finish placing…'
            : 'Pick a ship, then tap the grid to place it. Tap a placed ship to move it.'}
        </p>
        <div className="sb-dock">
          {FLEET.map((len, slot) => (
            <button
              key={slot}
              className={`sb-dock-ship ${selected === slot && !ready ? 'sel' : ''} ${fleet[slot] ? 'placed' : ''}`}
              disabled={ready}
              onClick={() => {
                setSelected(slot);
                if (fleet[slot]) setVertical(fleet[slot]!.v);
              }}
              style={{ ['--sc' as string]: color }}
            >
              <span className="sb-dock-blocks">
                {Array.from({ length: len }, (_, k) => (
                  <i key={k} />
                ))}
              </span>
              <span className="sb-dock-name">{SHIP_NAMES[slot]}</span>
              <span className="sb-dock-state">{fleet[slot] ? '✓' : ''}</span>
            </button>
          ))}
        </div>
        <div className="sb-actions">
          <button className="btn" disabled={ready} onClick={rotate} title="Rotate (R)">
            ⟳ Rotate <kbd>R</kbd>
          </button>
          <button className="btn" disabled={ready} onClick={() => send({ type: 'randomize' }).then(() => setSelected(null))}>
            🎲 Randomize
          </button>
          <button
            className="btn"
            disabled={ready || fleet.every((p) => p === null)}
            onClick={() => send({ type: 'fleet', fleet: FLEET.map(() => null) }).then(() => setSelected(0))}
          >
            Clear
          </button>
        </div>
        {ready ? (
          <button className="btn btn-lg sb-ready" onClick={() => send({ type: 'ready', ready: false })}>
            Edit fleet
          </button>
        ) : (
          <button
            className="btn btn-primary btn-lg sb-ready"
            disabled={!complete}
            onClick={() => send({ type: 'ready', ready: true })}
          >
            {complete ? 'Ready' : 'Place all ships'}
          </button>
        )}
      </div>
    </div>
  );
}

function Battle({
  view,
  ended,
  mySeat,
  send,
  nameOf,
  colorOf,
}: {
  view: SeaBattleView;
  ended: boolean;
  mySeat: 0 | 1 | -1;
  send: GameProps<SeaBattleView>['send'];
  nameOf: (id: string) => string;
  colorOf: (seat: number) => string | undefined;
}) {
  const over = ended;
  const seated = mySeat !== -1;
  // Big grid = enemy waters (seat 1 for spectators), small grid = own waters (seat 0 for spectators).
  const enemy = (seated ? 1 - mySeat : 1) as 0 | 1;
  const own = (1 - enemy) as 0 | 1;
  const myTurn = seated && !over && view.turn === mySeat;
  const [pending, setPending] = useState(false);
  // Live aim: share where you point on the enemy grid; see where they aim on yours. Surfaces are named after
  // the board's owner, so spectators see both. Nothing is shared during placement (it would leak ship positions).
  const enemyRef = useRef<HTMLDivElement>(null);
  const ownRef = useRef<HTMLDivElement>(null);
  const aimFrom = over ? '-' : view.seats[view.turn];
  usePointerSend(enemyRef, { surface: `sea:${view.seats[enemy]}`, active: myTurn });

  const shipsFor = (seat: 0 | 1) => {
    const b = view.boards[seat];
    const sunkSlots = new Set(b.sunk.map((s) => s.slot));
    const list: ShipItem[] = b.sunk.map((ship) => ({ ship, kind: 'sunk' }));
    for (const ship of b.fleet ?? []) {
      if (sunkSlots.has(ship.slot)) continue;
      list.push({ ship, kind: seat === mySeat ? 'own' : 'revealed' });
    }
    return list;
  };

  const ls = view.lastShot;
  let status: ReactNode = '';
  if (ls) {
    const shooter = ls.by === mySeat ? 'You' : nameOf(view.seats[ls.by]);
    const where = cellName(ls.cell);
    const shipName = ls.slot !== undefined ? SHIP_NAMES[ls.slot] : 'ship';
    const whose = ls.by === mySeat ? 'their' : seated ? 'your' : `${nameOf(view.seats[1 - ls.by])}’s`;
    status =
      ls.result === 'miss' ? (
        <>
          {shooter} fired at {where} — <b>miss</b>.
        </>
      ) : ls.result === 'hit' ? (
        <>
          {shooter} fired at {where} — <b className="sb-hit-text">hit!</b>
        </>
      ) : (
        <>
          {shooter} sank {whose} <b className="sb-hit-text">{shipName}</b>!
        </>
      );
  }
  const prompt = over
    ? ''
    : myTurn
      ? view.extraShot && ls?.by === mySeat && ls.result !== 'miss'
        ? 'Extra shot — fire again!'
        : 'Your turn — fire at the enemy waters.'
      : seated
        ? `Waiting for ${nameOf(view.seats[view.turn])} to fire…`
        : `${nameOf(view.seats[view.turn])} is aiming…`;

  const fire = async (cell: number) => {
    if (pending) return;
    setPending(true);
    await send({ type: 'fire', cell });
    setPending(false);
  };

  return (
    <div className={`sb-battle ${seated ? 'seated' : ''}`}>
      <div className="sb-status" role="status">
        <span>{status}</span>
        {prompt && <span className={`sb-prompt ${myTurn ? 'mine' : ''}`}>{prompt}</span>}
      </div>
      <div className={`sb-seas ${seated ? '' : 'spectate'}`}>
        <Grid
          marks={view.boards[enemy].shotsOn}
          ships={shipsFor(enemy)}
          size="lg"
          color={colorOf(enemy)}
          clickable={(i) => myTurn && !pending && view.boards[enemy].shotsOn[i] === 0}
          onCell={fire}
          gridRef={enemyRef}
          lastCell={ls && ls.by === own ? ls.cell : null}
          ariaLabel={seated ? 'Enemy waters' : `${nameOf(view.seats[enemy])}’s waters`}
          label={
            <>
              <span className="sb-swatch" style={{ background: colorOf(enemy) }} />
              {seated ? 'Enemy waters' : `${nameOf(view.seats[enemy])}’s waters`}
              <span className="muted small">{view.boards[enemy].shipsLeft} ships afloat</span>
            </>
          }
        />
        <Grid
          marks={view.boards[own].shotsOn}
          ships={shipsFor(own)}
          size={seated ? 'sm' : 'lg'}
          color={colorOf(own)}
          lastCell={ls && ls.by === enemy ? ls.cell : null}
          gridRef={ownRef}
          ariaLabel={seated ? 'Your fleet' : `${nameOf(view.seats[own])}’s waters`}
          label={
            <>
              <span className="sb-swatch" style={{ background: colorOf(own) }} />
              {seated ? 'Your fleet' : `${nameOf(view.seats[own])}’s waters`}
              <span className="muted small">{view.boards[own].shipsLeft} ships afloat</span>
            </>
          }
        />
      </div>
      <RemotePointers target={enemyRef} surface={`sea:${view.seats[enemy]}`} from={aimFrom} />
      <RemotePointers target={ownRef} surface={`sea:${view.seats[own]}`} from={aimFrom} />
    </div>
  );
}
