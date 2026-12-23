import { useEffect, useState, type CSSProperties, type DragEvent } from 'react';
import { TIERS, type TierView } from '../../../shared/games/tierclash.ts';
import type { GameProps } from './types.ts';
import { canManage } from '../../../shared/roles.ts';
import { useCountdown, useMoveSound, useTurnAlert } from './common.tsx';
import { play } from '../sound.ts';
import './tierclash.css';

type Props = GameProps<TierView>;
type NameOf = (id: string) => string;
type ColorOf = (id: string) => string;

const PHASE_TITLE: Record<TierView['phase'], string> = {
  rank: 'Rank it',
  reveal: 'The verdict',
  over: 'Final scores',
};

const TIER_HINT = ['the best', 'great', 'fine', 'meh', 'the worst'];

function TierChip({ t, small }: { t: number; small?: boolean }) {
  return (
    <span className={`tc-t tc-t${t} ${small ? 'sm' : ''}`} aria-label={`tier ${TIERS[t]}`}>
      {TIERS[t]}
    </span>
  );
}

export function TierClash({ view: v, room, me, send, nameOf }: Props) {
  const ms = useCountdown(v.deadline);
  const secs = ms == null ? null : Math.ceil(ms / 1000);
  const isHost = canManage(room, me);
  const player = v.role === 'player';
  const colorOf: ColorOf = (id) => room.players.find((p) => p.id === id)?.color ?? 'var(--text-3)';
  const lockedMe = v.locked.includes(me);

  useTurnAlert(player && v.phase === 'rank' && !lockedMe);
  useMoveSound(`${v.round}:${v.locked.length}`, v.locked.length > 0 ? 'move' : null);
  useMoveSound(`${v.round}:${v.phase}`, v.phase === 'reveal' ? 'capture' : null);

  let hint = '';
  if (v.phase === 'rank') hint = `${v.locked.length} of ${v.order.length} locked in`;
  else if (v.phase === 'reveal') hint = v.round >= v.rounds ? 'Final scores next' : 'Next round soon';
  const pct = ms != null && v.phaseMs > 0 ? Math.max(0, Math.min(100, (ms / v.phaseMs) * 100)) : 0;
  const urgent = secs != null && secs <= 10 && v.phase === 'rank';

  return (
    <div className="tc">
      <header className="tc-head card" aria-live="polite">
        <span className="tc-round">
          Round {Math.min(v.round, v.rounds)}/{v.rounds}
        </span>
        <div className="tc-phase">
          <strong>{PHASE_TITLE[v.phase]}</strong>
          {hint && <span className="muted small">{hint}</span>}
        </div>
        {secs != null && v.phase !== 'over' && (
          <span className={`tc-clock ${urgent ? 'urgent' : ''}`} aria-label={`${secs} seconds left`}>
            {secs}s
          </span>
        )}
        {v.deadline != null && v.phase !== 'over' && (
          <span className="tc-bar" aria-hidden>
            <span style={{ width: `${pct}%` }} />
          </span>
        )}
      </header>

      {v.phase === 'over' && <Podium v={v} nameOf={nameOf} colorOf={colorOf} me={me} />}

      <div className="tc-grid">
        <div className="tc-main">
          {v.phase !== 'over' && (
            <section className="tc-cat card">
              <span className="tc-label">Category</span>
              <strong>{v.category}</strong>
            </section>
          )}
          {v.phase === 'rank' &&
            (player ? (
              <Board key={v.round} v={v} send={send} locked={lockedMe} isHost={isHost} />
            ) : (
              <section className="tc-panel card">
                <p className="muted">{v.role === 'waiting' ? 'You’re in from the next round. ' : ''}Everyone is ranking in secret…</p>
                <ul className="tc-preview">
                  {v.items.map((it) => (
                    <li key={it} className="chip">
                      {it}
                    </li>
                  ))}
                </ul>
                {isHost && (
                  <button className="btn btn-ghost btn-xs tc-self-start" onClick={() => send({ type: 'skip' })}>
                    Reveal now
                  </button>
                )}
              </section>
            ))}
          {v.phase === 'reveal' && v.result && <Reveal v={v} me={me} send={send} player={player} isHost={isHost} nameOf={nameOf} colorOf={colorOf} />}
          {v.phase === 'over' && v.history.length > 0 && <History v={v} nameOf={nameOf} />}
        </div>
        <Scoreboard v={v} me={me} nameOf={nameOf} colorOf={colorOf} />
      </div>
    </div>
  );
}

// ---------- ranking board ----------

function Board({ v, send, locked, isHost }: { v: TierView; send: Props['send']; locked: boolean; isHost: boolean }) {
  // Optimistic copy of my tiers so taps feel instant; the server view wins whenever it changes.
  const [tiers, setTiers] = useState<(number | null)[]>(() => v.mine ?? []);
  const mineKey = JSON.stringify(v.mine);
  useEffect(() => setTiers(v.mine ?? []), [mineKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const [sel, setSel] = useState<number | null>(null);
  const [over, setOver] = useState<number | 'tray' | null>(null);

  const place = (item: number, tier: number | null) => {
    if (locked) return;
    setTiers((t) => t.map((x, i) => (i === item ? tier : x)));
    setSel(null);
    play('snap');
    send({ type: 'place', item, tier });
  };
  const allPlaced = tiers.length > 0 && tiers.every((t) => t != null);

  const dragProps = (target: number | 'tray') => ({
    onDragOver: (e: DragEvent) => {
      if (locked) return;
      e.preventDefault();
      setOver(target);
    },
    onDragLeave: () => setOver((o) => (o === target ? null : o)),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      setOver(null);
      const item = Number(e.dataTransfer.getData('text/plain'));
      if (Number.isInteger(item) && item >= 0) place(item, target === 'tray' ? null : target);
    },
  });

  const itemBtn = (i: number) => (
    <button
      key={i}
      className={`tc-item ${sel === i ? 'sel' : ''}`}
      draggable={!locked}
      disabled={locked}
      aria-pressed={sel === i}
      aria-label={`${v.items[i]}${tiers[i] != null ? `, in tier ${TIERS[tiers[i]!]}` : ', not placed'}`}
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', String(i));
        e.dataTransfer.effectAllowed = 'move';
        setSel(null);
      }}
      onClick={(e) => {
        e.stopPropagation();
        setSel(sel === i ? null : i);
      }}
    >
      {v.items[i]}
    </button>
  );

  const unplaced = v.items.map((_, i) => i).filter((i) => tiers[i] == null);
  return (
    <section className={`tc-panel card ${locked ? 'is-locked' : 'act'}`}>
      <p className="tc-help">
        {locked ? (
          <strong>Locked in! Waiting for the others…</strong>
        ) : sel != null ? (
          <>
            Now tap a tier for <strong>{v.items[sel]}</strong>
          </>
        ) : (
          <>
            <strong>Tap an item, then a tier</strong> <span className="muted small">(or drag it)</span>
          </>
        )}
      </p>
      <div className="tc-board" role="group" aria-label="Your tier list">
        {TIERS.map((label, t) => (
          <div
            key={label}
            className={`tc-row ${over === t ? 'over' : ''} ${sel != null ? 'armed' : ''}`}
            onClick={() => sel != null && place(sel, t)}
            {...dragProps(t)}
          >
            <button
              className={`tc-row-label tc-t${t}`}
              disabled={locked || sel == null}
              aria-label={sel != null ? `Put ${v.items[sel]} in tier ${label}` : `Tier ${label} (${TIER_HINT[t]})`}
              onClick={(e) => {
                e.stopPropagation();
                if (sel != null) place(sel, t);
              }}
            >
              {label}
            </button>
            <div className="tc-row-items">{v.items.map((_, i) => i).filter((i) => tiers[i] === t).map(itemBtn)}</div>
          </div>
        ))}
      </div>
      <div
        className={`tc-tray ${over === 'tray' ? 'over' : ''} ${sel != null && tiers[sel] != null ? 'armed' : ''}`}
        onClick={() => sel != null && tiers[sel] != null && place(sel, null)}
        {...dragProps('tray')}
      >
        <span className="tc-label">{unplaced.length ? `To place (${unplaced.length})` : 'All placed'}</span>
        <div className="tc-row-items">{unplaced.map(itemBtn)}</div>
      </div>
      <div className="tc-actions">
        <button
          className={`btn ${locked ? '' : 'btn-primary'}`}
          disabled={!locked && !allPlaced}
          onClick={() => send({ type: 'lock', locked: !locked })}
        >
          {locked ? 'Unlock' : allPlaced ? 'Lock in' : `Place all ${v.items.length} to lock in`}
        </button>
        {isHost && (
          <button className="btn btn-ghost" onClick={() => send({ type: 'skip' })}>
            Reveal now
          </button>
        )}
      </div>
    </section>
  );
}

// ---------- reveal ----------

function Reveal({
  v,
  me,
  send,
  player,
  isHost,
  nameOf,
  colorOf,
}: {
  v: TierView;
  me: string;
  send: Props['send'];
  player: boolean;
  isHost: boolean;
  nameOf: NameOf;
  colorOf: ColorOf;
}) {
  const res = v.result!;
  const byAvg = v.items.map((_, i) => i).sort((a, b) => res.avg[a] - res.avg[b] || a - b);
  const groupTier = (i: number) => Math.min(4, Math.max(0, Math.round(res.avg[i])));
  const cols = [...res.counted].sort((a, b) => (a === me ? -1 : b === me ? 1 : 0));
  const ready = v.ready.includes(me);
  const hot = res.hot;
  return (
    <>
      <section className="tc-panel card">
        <h3 className="tc-label">The group’s tier list</h3>
        {res.counted.length === 0 ? (
          <p className="muted">Nobody ranked anything this round.</p>
        ) : (
          <div className="tc-board tc-group">
            {TIERS.map((label, t) => (
              <div key={label} className="tc-row" style={{ animationDelay: `${t * 120}ms` }}>
                <span className={`tc-row-label tc-t${t}`}>{label}</span>
                <div className="tc-row-items">
                  {byAvg
                    .filter((i) => groupTier(i) === t)
                    .map((i) => (
                      <span key={i} className="tc-item static">
                        {v.items[i]}
                      </span>
                    ))}
                </div>
              </div>
            ))}
          </div>
        )}
        {hot ? (
          <div className="tc-hot" style={{ ['--pc' as string]: colorOf(hot.player) } as CSSProperties}>
            <span className="tc-hot-icon" aria-hidden>
              🔥
            </span>
            <div>
              <span className="tc-label">Hottest take</span>
              <p>
                <strong>{nameOf(hot.player)}</strong> put <strong>{v.items[hot.item]}</strong> in <TierChip t={hot.tier} small />
                <span className="muted"> — everyone else said about </span>
                <TierChip t={Math.round(hot.others)} small />
              </p>
            </div>
          </div>
        ) : (
          res.counted.length >= 2 && <p className="muted small">No hot takes this round — everyone was within a tier or so.</p>
        )}
      </section>

      {cols.length > 0 && (
        <section className="tc-panel card">
          <h3 className="tc-label">Everyone’s lists</h3>
          <div className="tc-matrix-wrap">
            <table className="tc-matrix">
              <thead>
                <tr>
                  <th scope="col">Item</th>
                  <th scope="col" className="tc-c">
                    Group
                  </th>
                  {cols.map((p) => (
                    <th key={p} scope="col" className="tc-c" style={{ ['--pc' as string]: colorOf(p) } as CSSProperties}>
                      <span className="tc-colname">
                        <span className="tc-dot" />
                        {p === me ? 'You' : nameOf(p)}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {byAvg.map((i) => (
                  <tr key={i}>
                    <th scope="row">{v.items[i]}</th>
                    <td className="tc-c">
                      <TierChip t={groupTier(i)} small />
                      <span className="tc-avg">{res.avg[i].toFixed(1)}</span>
                    </td>
                    {cols.map((p) => {
                      const isHot = hot && hot.player === p && hot.item === i;
                      const off = Math.abs(res.lists[p][i] - res.avg[i]) >= 1.5;
                      return (
                        <td key={p} className={`tc-c ${isHot ? 'hot' : ''} ${off ? 'off' : ''}`}>
                          <TierChip t={res.lists[p][i]} small />
                          {isHot && (
                            <span className="tc-hot-mark" aria-label="hottest take">
                              🔥
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">Points</th>
                  <td />
                  {cols.map((p) => (
                    <td key={p} className="tc-c tc-pts">
                      +{res.points[p] ?? 0}
                    </td>
                  ))}
                </tr>
              </tfoot>
            </table>
          </div>
          <div className="tc-actions">
            {player && (
              <button className={`btn ${ready ? '' : 'btn-primary'}`} onClick={() => send({ type: 'ready', ready: !ready })} aria-pressed={ready}>
                {ready ? '✓ Ready' : 'Next'}
              </button>
            )}
            {isHost && (
              <button className="btn btn-ghost" onClick={() => send({ type: 'skip' })}>
                {v.round >= v.rounds ? 'Show final scores' : 'Next round now'}
              </button>
            )}
            <span className="muted small tc-count">
              {v.ready.length}/{v.order.length} ready
            </span>
          </div>
        </section>
      )}
      {cols.length === 0 && isHost && (
        <button className="btn btn-ghost tc-self-start" onClick={() => send({ type: 'skip' })}>
          Next round now
        </button>
      )}
    </>
  );
}

// ---------- side ----------

function Scoreboard({ v, me, nameOf, colorOf }: { v: TierView; me: string; nameOf: NameOf; colorOf: ColorOf }) {
  const everyone = [...v.order, ...v.waiting.filter((p) => !v.order.includes(p))];
  const rows = everyone.map((id) => ({ id, pts: v.scores[id] ?? 0 })).sort((a, b) => b.pts - a.pts);
  return (
    <aside className="tc-side card" aria-label="Scores">
      <h3 className="tc-label">Players</h3>
      <ul className="tc-score">
        {rows.map(({ id, pts }) => {
          const waiting = !v.order.includes(id);
          let status = '';
          if (waiting) status = 'next round';
          else if (v.phase === 'rank') status = v.locked.includes(id) ? '✓ locked' : `${v.placed[id] ?? 0}/${v.items.length}`;
          else if (v.phase === 'reveal' && v.ready.includes(id)) status = 'ready';
          const delta = v.phase === 'reveal' ? v.result?.points[id] : 0;
          const badges = v.badges[id] ?? 0;
          return (
            <li key={id} className={`${id === me ? 'me' : ''} ${waiting ? 'waiting' : ''}`} style={{ ['--pc' as string]: colorOf(id) } as CSSProperties}>
              <span className="tc-dot" />
              <span className="tc-name">
                {nameOf(id)}
                {id === me && <span className="muted small"> (you)</span>}
              </span>
              {badges > 0 && (
                <span className="tc-badges" title={`${badges} hottest take${badges === 1 ? '' : 's'}`}>
                  🔥{badges > 1 ? `×${badges}` : ''}
                </span>
              )}
              {status && <span className={`tc-status ${status.startsWith('✓') ? 'done' : ''}`}>{status}</span>}
              <span className="tc-pts-col">
                {pts}
                {delta ? <span className="tc-delta">+{delta}</span> : null}
              </span>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}

// ---------- end ----------

function Podium({ v, nameOf, colorOf, me }: { v: TierView; nameOf: NameOf; colorOf: ColorOf; me: string }) {
  const everyone = [...v.order, ...v.waiting.filter((p) => !v.order.includes(p))];
  const ranked = everyone.map((id) => ({ id, pts: v.scores[id] ?? 0 })).sort((a, b) => b.pts - a.pts);
  const steps = [...new Set(ranked.map((r) => r.pts))].slice(0, 3);
  const blocks = steps.map((pts) => ({ pts, ids: ranked.filter((r) => r.pts === pts).map((r) => r.id) }));
  const shown = blocks.length >= 2 ? [blocks[1], blocks[0], ...blocks.slice(2)] : blocks;
  const medal = ['🥇', '🥈', '🥉'];
  const maxBadges = Math.max(0, ...everyone.map((p) => v.badges[p] ?? 0));
  const spicy = maxBadges > 0 ? everyone.filter((p) => (v.badges[p] ?? 0) === maxBadges) : [];
  return (
    <section className="tc-podium card">
      <h3>{v.endedEarly ? 'Game ended early' : 'Most in tune with the group'}</h3>
      <div className="tc-steps">
        {shown.map((b) => {
          const place = steps.indexOf(b.pts);
          return (
            <div key={b.pts} className={`tc-step s${place + 1}`}>
              <div className="tc-step-names">
                {b.ids.map((id) => (
                  <span key={id} className={`tc-step-name ${id === me ? 'me' : ''}`} style={{ ['--pc' as string]: colorOf(id) } as CSSProperties}>
                    <span className="tc-dot" />
                    {nameOf(id)}
                  </span>
                ))}
              </div>
              <div className="tc-block">
                <span className="tc-medal" aria-hidden>
                  {medal[place]}
                </span>
                <span className="tc-block-pts">{b.pts} pts</span>
              </div>
            </div>
          );
        })}
      </div>
      {spicy.length > 0 && (
        <p className="tc-spicy">
          🔥 Spiciest opinions: <strong>{spicy.map(nameOf).join(', ')}</strong> ({maxBadges} hot take{maxBadges === 1 ? '' : 's'})
        </p>
      )}
    </section>
  );
}

function History({ v, nameOf }: { v: TierView; nameOf: NameOf }) {
  return (
    <details className="tc-history card" open>
      <summary>Hot takes by round</summary>
      <ol>
        {v.history.map((h) => (
          <li key={h.round}>
            <strong>{h.category}</strong>
            {h.hot ? (
              <>
                {' '}
                — {nameOf(h.hot.player)} put {h.hot.item} in <TierChip t={h.hot.tier} small />
              </>
            ) : (
              <span className="muted"> — no hot takes</span>
            )}
          </li>
        ))}
      </ol>
    </details>
  );
}
