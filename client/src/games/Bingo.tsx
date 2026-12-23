import { CENTER, FREE, LETTERS, ballLabel, letterOf, type BingoView, type Pattern } from '../../../shared/games/bingo.ts';
import type { GameProps } from './types.ts';
import { canManage } from '../../../shared/roles.ts';
import { useCountdown, useMoveSound } from './common.tsx';
import { play } from '../sound.ts';
import './bingo.css';

type Props = GameProps<BingoView>;

const PATTERN_LABEL: Record<Pattern, string> = {
  line: 'Any line',
  corners: 'Four corners',
  full: 'Full house',
};

function Ball({ n, size = 'lg', fresh }: { n: number; size?: 'lg' | 'sm'; fresh?: boolean }) {
  const l = letterOf(n);
  return (
    <span className={`bg-ball bg-${size} col-${l} ${fresh ? 'fresh' : ''}`} aria-label={ballLabel(n)}>
      <span className="bg-ball-face">
        <span className="bg-ball-l">{l}</span>
        <span className="bg-ball-n">{n}</span>
      </span>
    </span>
  );
}

export function Bingo({ view: v, room, me, send, nameOf }: Props) {
  const isHost = canManage(room, me);
  const ms = useCountdown(v.deadline);
  const lockMs = useCountdown(v.lockedUntil);
  const locked = lockMs != null && lockMs > 0;
  const won = v.wins.some((w) => w.player === me);
  const last = v.recent[0];
  useMoveSound(v.called.length, v.called.length > 0 ? 'snap' : null);
  useMoveSound(v.wins.length, v.wins.length > 0 ? 'win' : null);
  const falseN = v.feed.filter((f) => f.kind === 'false').length;
  useMoveSound(falseN, falseN > 0 ? 'lose' : null);
  const colorOf = (id: string) => room.players.find((p) => p.id === id)?.color ?? 'var(--muted)';
  const secs = ms == null ? null : Math.ceil(ms / 1000);

  let status = '';
  if (v.phase === 'starting') status = `First ball in ${secs ?? 0}s — check your card${v.cards.length > 1 ? 's' : ''}!`;
  else if (v.phase === 'grace') status = `Bingo! Anyone else? ${secs ?? 0}s`;
  else if (v.phase === 'over') status = v.wins.length ? 'Game over' : 'No bingo this time';
  else if (v.remaining === 0) status = `Last ball! ${secs ?? 0}s to claim`;
  else if (v.auto) status = `Next ball in ${secs ?? 0}s`;
  else status = isHost ? 'You’re the caller' : 'Waiting for the host to call';

  const claim = () => {
    play('click');
    send({ type: 'bingo' });
  };

  return (
    <div className="bg">
      <section className="bg-stage card" aria-live="polite">
        <div className="bg-tube">
          {last != null ? <Ball key={v.called.length} n={last} fresh /> : <span className="bg-ball bg-lg empty" aria-label="No ball yet"><span className="bg-ball-face">?</span></span>}
          <div className="bg-prev" aria-label="Previous balls">
            {v.recent.slice(1).map((n, i) => (
              <Ball key={`${v.called.length - 1 - i}`} n={n} size="sm" />
            ))}
          </div>
        </div>
        <div className="bg-info">
          <span className="bg-label">{PATTERN_LABEL[v.pattern]}</span>
          <strong className="bg-status">{status}</strong>
          <span className="muted small">
            Ball {v.called.length} of 75{v.autoDaub ? ' · auto-daub on' : ''}
          </span>
          {!v.auto && isHost && v.phase === 'calling' && v.remaining > 0 && (
            <button className="btn btn-primary bg-call" onClick={() => send({ type: 'call' })}>
              🎱 Call next ball
            </button>
          )}
        </div>
      </section>

      {v.phase === 'over' && <Winners v={v} nameOf={nameOf} colorOf={colorOf} me={me} />}

      <div className="bg-grid">
        <div className="bg-mine">
          {v.seated ? (
            <>
              <div className={`bg-cards n${v.cards.length}`}>
                {v.cards.map((card, ci) => (
                  <Card key={ci} card={card} index={ci} count={v.cards.length} daubs={v.daubs[ci]} v={v} me={me} send={send} />
                ))}
              </div>
              {v.phase !== 'over' && (
                <button className={`bg-shout ${locked ? 'locked' : ''} ${won ? 'won' : ''}`} onClick={claim} disabled={locked || won || v.phase === 'starting'}>
                  {won ? '🎉 You have bingo!' : locked ? `Locked out · ${Math.ceil(lockMs! / 1000)}s` : 'BINGO!'}
                </button>
              )}
              {locked && <p className="bg-penalty">That wasn’t a bingo! Check your daubs.</p>}
            </>
          ) : (
            <section className="card bg-watch">
              <p className="muted">You’re watching. Join the next game for a card.</p>
            </section>
          )}
        </div>
        <div className="bg-side">
          <Board called={v.called} last={last} />
          <Feed v={v} nameOf={nameOf} colorOf={colorOf} />
        </div>
      </div>
    </div>
  );
}

function Card({
  card,
  index,
  count,
  daubs,
  v,
  me,
  send,
}: {
  me: string;
  card: number[];
  index: number;
  count: number;
  daubs: number[];
  v: BingoView;
  send: Props['send'];
}) {
  const marked = new Set(daubs);
  const winCells = new Set(v.wins.find((w) => w.player === me && w.card === index)?.cells ?? []);
  const canDaub = !v.autoDaub && v.phase !== 'over';
  return (
    <section className="bg-card card" aria-label={count > 1 ? `Card ${index + 1}` : 'Your card'}>
      <div className="bg-card-head" aria-hidden>
        {LETTERS.map((l) => (
          <span key={l} className={`col-${l}`}>
            {l}
          </span>
        ))}
      </div>
      <div className="bg-cells">
        {card.map((n, i) => {
          const free = i === CENTER || n === FREE;
          const on = free || marked.has(i);
          const label = free ? 'Free space' : `${ballLabel(n)}${on ? ', daubed' : ''}`;
          return (
            <button
              key={i}
              className={`bg-cell ${on ? 'on' : ''} ${free ? 'free' : ''} ${winCells.has(i) ? 'win' : ''}`}
              aria-label={label}
              aria-pressed={on}
              disabled={free || !canDaub}
              onClick={() => {
                if (marked.has(i) || v.called.includes(n)) play('click');
                send({ type: 'daub', card: index, cell: i });
              }}
            >
              <span className="bg-num">{free ? '★' : n}</span>
              {on && !free && <span className="bg-dab" aria-hidden />}
            </button>
          );
        })}
      </div>
    </section>
  );
}

function Board({ called, last }: { called: number[]; last: number | undefined }) {
  const set = new Set(called);
  return (
    <section className="bg-board card" aria-label="Called numbers">
      {LETTERS.map((l, c) => (
        <div key={l} className={`bg-board-row col-${l}`}>
          <span className="bg-board-l">{l}</span>
          {Array.from({ length: 15 }, (_, i) => c * 15 + i + 1).map((n) => (
            <span key={n} className={`bg-board-n ${set.has(n) ? 'on' : ''} ${n === last ? 'last' : ''}`} aria-label={`${n}${set.has(n) ? ' called' : ''}`}>
              {n}
            </span>
          ))}
        </div>
      ))}
    </section>
  );
}

function Feed({ v, nameOf, colorOf }: { v: BingoView; nameOf: (id: string) => string; colorOf: (id: string) => string }) {
  if (!v.feed.length) return null;
  return (
    <section className="bg-feed card" aria-label="Claims">
      {[...v.feed].reverse().slice(0, 6).map((f, i) => (
        <div key={v.feed.length - i} className={`bg-feed-item ${f.kind}`}>
          <b style={{ color: colorOf(f.player) }}>{nameOf(f.player)}</b>
          {f.kind === 'bingo' ? ' called BINGO — confirmed! ' : ' called a false bingo '}
          <span className="muted small">(ball {f.ball})</span>
        </div>
      ))}
    </section>
  );
}

function Winners({ v, nameOf, colorOf, me }: { v: BingoView; nameOf: (id: string) => string; colorOf: (id: string) => string; me: string }) {
  if (!v.wins.length) {
    return (
      <section className="bg-winners card">
        <h3>No bingo this time</h3>
        <p className="muted">All the balls are out and nobody claimed. Daub faster next time!</p>
      </section>
    );
  }
  return (
    <section className="bg-winners card">
      <h3>{v.wins.length > 1 ? `${v.wins.length} winners on ball ${v.wins[0].ball}!` : `Bingo on ball ${v.wins[0].ball}!`}</h3>
      <div className="bg-win-list">
        {v.wins.map((w) => {
          const card = v.winCards[`${w.player}:${w.card}`];
          const cells = new Set(w.cells);
          return (
            <div key={`${w.player}:${w.card}`} className="bg-win" style={{ ['--pc' as string]: colorOf(w.player) }}>
              <strong>
                {nameOf(w.player)}
                {w.player === me ? ' (you)' : ''}
              </strong>
              {card && (
                <div className="bg-mini" aria-hidden>
                  {card.map((n, i) => (
                    <span key={i} className={cells.has(i) ? 'on' : ''}>
                      {n === FREE ? '★' : n}
                    </span>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
