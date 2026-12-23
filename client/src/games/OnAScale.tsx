import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CLUE_MAX, MAX, MIN, closeness, type ScaleView } from '../../../shared/games/onascale.ts';
import type { GameProps } from './types.ts';
import { canManage } from '../../../shared/roles.ts';
import { useCountdown, useMoveSound, useTurnAlert } from './common.tsx';
import { play } from '../sound.ts';
import './onascale.css';

type Props = GameProps<ScaleView>;
type ColorOf = (id: string) => string;
type NameOf = (id: string) => string;

const VALUES = Array.from({ length: MAX - MIN + 1 }, (_, i) => MIN + i);

export function OnAScale({ view: v, room, me, send, nameOf }: Props) {
  const ms = useCountdown(v.deadline);
  const secs = ms == null ? null : Math.ceil(ms / 1000);
  const isHost = canManage(room, me);
  const colorOf: ColorOf = (id) => room.players.find((p) => p.id === id)?.color ?? 'var(--text-3)';
  const giverName = v.giver === me ? 'You' : nameOf(v.giver);
  const myAction = (v.phase === 'clue' && v.role === 'giver') || (v.phase === 'guess' && v.role === 'guesser' && v.myGuess == null);

  useTurnAlert(myAction);
  useMoveSound(`${v.turn}:${v.guessed.length}`, v.guessed.length > 0 ? 'move' : null);
  useMoveSound(`${v.turn}:${v.phase === 'reveal' || v.phase === 'over'}`, v.phase === 'reveal' ? 'capture' : null);

  let title = '';
  let hint = '';
  if (v.phase === 'clue') {
    title = v.role === 'giver' ? 'Give a clue' : `${giverName} is thinking…`;
    hint = v.role === 'giver' ? 'Only you can see the target' : 'Waiting for the clue';
  } else if (v.phase === 'guess') {
    title = v.role === 'guesser' ? 'Place your guess' : 'Guessing';
    hint = `${v.guessed.length} of ${v.guessers.length} locked in`;
  } else if (v.phase === 'reveal') {
    title = 'Reveal';
    hint = v.turn >= v.totalTurns ? 'Final scores next' : 'Next turn soon';
  } else title = 'Final scores';
  const pct = ms != null && v.phaseMs > 0 ? Math.max(0, Math.min(100, (ms / v.phaseMs) * 100)) : 0;
  const urgent = secs != null && secs <= 5 && (v.phase === 'clue' || v.phase === 'guess');

  return (
    <div className="os">
      <header className="os-head card" aria-live="polite">
        <span className="os-round">
          Turn {v.turn}/{Math.max(v.turn, v.totalTurns)}
        </span>
        <div className="os-phase">
          <strong>{title}</strong>
          {hint && <span className="muted small">{hint}</span>}
        </div>
        {secs != null && v.phase !== 'over' && (
          <span className={`os-clock ${urgent ? 'urgent' : ''}`} aria-label={`${secs} seconds left`}>
            {secs}s
          </span>
        )}
        {v.deadline != null && v.phase !== 'over' && (
          <span className="os-bar" aria-hidden>
            <span key={`${v.phase}:${v.deadline}`} style={{ width: `${pct}%` }} />
          </span>
        )}
      </header>

      <div className="os-grid">
        <div className="os-main">
          <Board v={v} me={me} send={send} nameOf={nameOf} colorOf={colorOf} giverName={giverName} isHost={isHost} />
        </div>
        <aside className="os-side">
          <Scores v={v} me={me} nameOf={nameOf} colorOf={colorOf} />
          {v.history.length > 0 && <History v={v} nameOf={nameOf} />}
        </aside>
      </div>
    </div>
  );
}

// ---------- the scale ----------

function Board({
  v,
  me,
  send,
  nameOf,
  colorOf,
  giverName,
  isHost,
}: {
  v: ScaleView;
  me: string;
  send: Props['send'];
  nameOf: NameOf;
  colorOf: ColorOf;
  giverName: string;
  isHost: boolean;
}) {
  const revealed = v.phase === 'reveal' || v.phase === 'over';
  const guessing = v.phase === 'guess' && v.role === 'guesser';
  const [pick, setPick] = useState<number | null>(v.myGuess);
  const [busy, setBusy] = useState(false);
  useEffect(() => setPick(v.myGuess), [v.turn, v.myGuess]);
  const shown = guessing ? pick : null;

  const lock = async (value: number) => {
    if (busy) return;
    setBusy(true);
    await send({ type: 'guess', value });
    setBusy(false);
  };

  const pins: Record<number, string[]> = {};
  if (revealed && v.guesses) for (const [p, g] of Object.entries(v.guesses)) (pins[g] ??= []).push(p);

  return (
    <section className={`os-board card ${guessing || (v.phase === 'clue' && v.role === 'giver') ? 'act' : ''}`}>
      <div className="os-clue-box">
        <span className="os-label">{v.role === 'giver' && v.phase === 'clue' ? 'Your clue' : `${giverName === 'You' ? 'Your' : `${giverName}’s`} clue`}</span>
        {v.clue ? (
          <span className="os-clue" key={v.clue}>
            “{v.clue}”
          </span>
        ) : v.phase === 'clue' && v.role === 'giver' ? null : (
          <span className="os-clue none">{revealed ? 'No clue this time' : 'Thinking…'}</span>
        )}
        {v.phase === 'clue' && v.role === 'giver' && <ClueInput key={v.turn} send={send} />}
      </div>

      <div className="os-ends">
        <span className="os-end left">
          <span className="os-arrow" aria-hidden>
            ←
          </span>
          {v.left}
        </span>
        <span className="os-end right">
          {v.right}
          <span className="os-arrow" aria-hidden>
            →
          </span>
        </span>
      </div>

      <div className="os-scale">
        {revealed && (
          <div className="os-pins" aria-hidden>
            {VALUES.map((n) => (
              <span key={n} className="os-pin-col">
                {(pins[n] ?? []).map((p, i) => (
                  <span key={p} className="os-pin" style={{ ['--pc' as string]: colorOf(p), animationDelay: `${0.9 + i * 0.08}s` }} title={nameOf(p)}>
                    {initials(nameOf(p))}
                  </span>
                ))}
              </span>
            ))}
          </div>
        )}
        <div className={`os-track ${guessing ? 'pickable' : ''}`} role={guessing ? 'radiogroup' : undefined} aria-label={guessing ? 'Your guess' : `Scale from ${v.left} to ${v.right}`}>
          {VALUES.map((n) => {
            const band = v.target != null ? closeness(n, v.target) : 0;
            const cls = `os-cell b${band} ${shown === n ? 'sel' : ''} ${v.myGuess === n && guessing ? 'locked' : ''}`;
            return guessing ? (
              <button
                key={n}
                className={cls}
                role="radio"
                aria-checked={shown === n}
                aria-label={`Guess ${n}`}
                onClick={() => {
                  play('click');
                  setPick(n);
                }}
              >
                {n}
              </button>
            ) : (
              <span key={n} className={cls} style={{ animationDelay: revealed ? `${0.15 + Math.abs(n - (v.target ?? 0)) * 0.05}s` : undefined }}>
                {n}
              </span>
            );
          })}
          {v.target != null && (
            <span
              className={`os-marker ${revealed ? 'slide' : ''}`}
              key={`${v.turn}:${revealed}`}
              style={{ ['--frac' as string]: (v.target - MIN + 0.5) / (MAX - MIN + 1) }}
              aria-label={`Target ${v.target}`}
            >
              <span>{v.target}</span>
            </span>
          )}
        </div>
        {guessing && (
          <input
            className="os-range"
            type="range"
            min={MIN}
            max={MAX}
            step={1}
            value={pick ?? Math.round((MIN + MAX) / 2)}
            onChange={(e) => setPick(Number(e.target.value))}
            aria-label="Guess slider"
          />
        )}
      </div>

      <Footer v={v} me={me} send={send} nameOf={nameOf} colorOf={colorOf} pick={pick} lock={lock} busy={busy} isHost={isHost} />
    </section>
  );
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '?') + (parts[1]?.[0] ?? '')).toUpperCase();
}

function Footer({
  v,
  me,
  send,
  nameOf,
  colorOf,
  pick,
  lock,
  busy,
  isHost,
}: {
  v: ScaleView;
  me: string;
  send: Props['send'];
  nameOf: NameOf;
  colorOf: ColorOf;
  pick: number | null;
  lock: (n: number) => void;
  busy: boolean;
  isHost: boolean;
}) {
  if (v.phase === 'clue') {
    if (v.role === 'giver') return <p className="muted small os-note">The glowing spot is your target. Describe something that belongs right there — no numbers!</p>;
    return <p className="muted small os-note">{v.role === 'waiting' ? 'You join in from the next turn.' : 'Get ready to slide your guess.'}</p>;
  }
  if (v.phase === 'guess') {
    const status = (
      <div className="os-who" aria-label="Who has locked in">
        {v.guessers.map((id) => (
          <span key={id} className={`os-chip ${v.guessed.includes(id) ? 'done' : ''}`} style={{ ['--pc' as string]: colorOf(id) }}>
            <span className="os-dot" />
            {id === me ? 'You' : nameOf(id)}
            <span className="os-tick">{v.guessed.includes(id) ? '✓' : '…'}</span>
          </span>
        ))}
      </div>
    );
    if (v.role !== 'guesser') return status;
    const changed = pick != null && pick !== v.myGuess;
    return (
      <>
        <div className="os-lock">
          <button className="btn btn-primary" disabled={pick == null || busy || !changed} onClick={() => pick != null && lock(pick)}>
            {pick == null ? 'Pick a spot' : v.myGuess == null ? `Lock in ${pick}` : changed ? `Change to ${pick}` : `Locked in: ${v.myGuess}`}
          </button>
          {v.myGuess != null && !changed && <span className="muted small">You can change it until everyone is in.</span>}
        </div>
        {status}
      </>
    );
  }
  // reveal / over
  const ready = v.ready.includes(me);
  const seated = v.role !== 'spectator';
  const gains = Object.entries(v.points ?? {})
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1]);
  let headline = '';
  if (v.outcome === 'noclue') headline = `${nameOf(v.giver)} ran out of time — no points this turn.`;
  else if (v.outcome === 'left') headline = `${nameOf(v.giver)} left — no points this turn.`;
  else if (gains.length === 0) headline = 'Nobody got close!';
  else {
    const bulls = Object.entries(v.guesses ?? {}).filter(([, g]) => g === v.target).length;
    headline = bulls ? `${bulls} bullseye${bulls === 1 ? '' : 's'}!` : 'Close enough…';
  }
  return (
    <div className="os-result">
      <p className="os-headline">{headline}</p>
      {gains.length > 0 && (
        <div className="os-gains">
          {gains.map(([p, n]) => (
            <span key={p} className={`chip os-gain ${p === me ? 'mine' : ''}`} style={{ ['--pc' as string]: colorOf(p) }}>
              <span className="os-dot" />
              {p === me ? 'You' : nameOf(p)} +{n}
              {p === v.giver && <span className="os-tag">clue</span>}
            </span>
          ))}
        </div>
      )}
      {v.phase === 'reveal' && (
        <div className="os-row">
          {seated && (
            <button className={`btn ${ready ? '' : 'btn-primary'}`} onClick={() => send({ type: 'ready', ready: !ready })} aria-pressed={ready}>
              {ready ? '✓ Ready' : 'Next turn'}
            </button>
          )}
          {isHost && (
            <button className="btn btn-ghost" onClick={() => send({ type: 'skip' })}>
              {v.turn >= v.totalTurns ? 'Final scores' : 'Start now'}
            </button>
          )}
          <span className="muted small os-count">
            {v.ready.length}/{v.players.length} ready
          </span>
        </div>
      )}
    </div>
  );
}

function ClueInput({ send }: { send: Props['send'] }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (window.matchMedia?.('(hover: hover)').matches) ref.current?.focus();
  }, []);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    const r = await send({ type: 'clue', text });
    setBusy(false);
    if (r.ok) setText('');
  };
  return (
    <form className="os-form" onSubmit={submit}>
      <input
        ref={ref}
        value={text}
        onChange={(e) => setText(e.target.value)}
        maxLength={CLUE_MAX}
        autoComplete="off"
        enterKeyHint="send"
        placeholder="e.g. a cup of tea"
        aria-label="Your clue"
      />
      <button className="btn btn-primary" disabled={!text.trim() || busy}>
        Give clue
      </button>
    </form>
  );
}

// ---------- side ----------

function Scores({ v, me, nameOf, colorOf }: { v: ScaleView; me: string; nameOf: NameOf; colorOf: ColorOf }) {
  const ids = [...v.players, ...v.waiting.filter((p) => !v.players.includes(p))];
  const ranked = [...ids].sort((a, b) => (v.scores[b] ?? 0) - (v.scores[a] ?? 0));
  const over = v.phase === 'over';
  const best = ranked.length ? (v.scores[ranked[0]] ?? 0) : 0;
  return (
    <section className={`os-scores card ${over ? 'final' : ''}`}>
      <h3 className="os-label">{over ? 'Final scores' : 'Scores'}</h3>
      <ol>
        {ranked.map((id) => {
          const gain = v.points?.[id];
          return (
            <li key={id} className={`${id === me ? 'mine' : ''} ${over && (v.scores[id] ?? 0) === best ? 'top' : ''}`} style={{ ['--pc' as string]: colorOf(id) }}>
              <span className="os-dot" />
              <span className="os-name">
                {nameOf(id)}
                {id === me && <span className="muted small"> (you)</span>}
              </span>
              {id === v.giver && !over && <span className="os-tag">clue</span>}
              {v.waiting.includes(id) && <span className="os-tag">next turn</span>}
              {over && (v.scores[id] ?? 0) === best && <span aria-label="Winner">🏆</span>}
              {gain != null && gain > 0 && v.phase === 'reveal' && <span className="os-delta">+{gain}</span>}
              <span className="os-pts">{v.scores[id] ?? 0}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function History({ v, nameOf }: { v: ScaleView; nameOf: NameOf }) {
  return (
    <details className="os-history card" open={v.phase === 'over'}>
      <summary>Past turns ({v.history.length})</summary>
      <ol>
        {[...v.history].reverse().map((h) => (
          <li key={h.turn}>
            <span className="os-hist-target" aria-label={`Target ${h.target}`}>
              {h.target}
            </span>
            <span className="os-hist-body">
              <span className="small muted">
                {h.left} ↔ {h.right}
              </span>
              <span>
                <strong>{nameOf(h.giver)}</strong>: {h.clue ? `“${h.clue}”` : <em className="muted">no clue</em>}
              </span>
            </span>
          </li>
        ))}
      </ol>
    </details>
  );
}
