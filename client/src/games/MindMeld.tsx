import { useEffect, useRef, useState, type FormEvent } from 'react';
import { WORD_MAX, wordKey, type Chain, type MeldView, type Step } from '../../../shared/games/mindmeld.ts';
import type { GameProps } from './types.ts';
import { canManage } from '../../../shared/roles.ts';
import { useCountdown, useMoveSound, useTurnAlert } from './common.tsx';
import './mindmeld.css';

type Props = GameProps<MeldView>;
type ColorOf = (id: string) => string;
type NameOf = (id: string) => string;

export function MindMeld({ view: v, room, me, send, nameOf }: Props) {
  const ms = useCountdown(v.deadline);
  const secs = ms == null ? null : Math.ceil(ms / 1000);
  const isHost = canManage(room, me);
  const colorOf: ColorOf = (id) => room.players.find((p) => p.id === id)?.color ?? 'var(--text-3)';
  const mine = v.chains.find((c) => c.id === v.myChain) ?? null;
  const typing = v.phase === 'think' && v.role === 'player';

  useTurnAlert(typing && !v.myWord);
  useMoveSound(`${v.round}:${v.submitted.length}`, v.submitted.length > 0 ? 'move' : null);
  const steps = v.chains.reduce((n, c) => n + c.trail.length, 0);
  const meldedNow = v.chains.some((c) => c.syncedAt != null && c.syncedAt === v.round);
  useMoveSound(steps, meldedNow ? 'snap' : 'capture');

  // Own chain first, then the rest in order.
  const chains = mine ? [mine, ...v.chains.filter((c) => c !== mine)] : v.chains;
  const pct = ms != null && v.phaseMs > 0 ? Math.max(0, Math.min(100, (ms / v.phaseMs) * 100)) : 0;
  const urgent = secs != null && secs <= 5 && v.phase === 'think';

  let title = 'Type a word';
  let hint = '';
  if (v.phase === 'think') {
    title = v.round === 1 ? 'Any word!' : 'Find the link';
    hint = `${v.submitted.length} of ${v.active.length} typed`;
  } else if (v.phase === 'reveal') {
    title = meldedNow ? 'Melded!' : 'So close…';
    hint = 'Next round soon';
  } else {
    title = v.endReason === 'synced' ? 'Mind meld!' : 'Game over';
  }

  return (
    <div className="mm">
      <header className="mm-head card" aria-live="polite">
        <span className="mm-round">Round {v.round}</span>
        <div className="mm-phase">
          <strong>{title}</strong>
          {hint && <span className="muted small">{hint}</span>}
        </div>
        <Lives lives={v.lives} max={v.maxLives} />
        {secs != null && v.phase !== 'over' && (
          <span className={`mm-clock ${urgent ? 'urgent' : ''}`} aria-label={`${secs} seconds left`}>
            {secs}s
          </span>
        )}
        {v.deadline != null && v.phase !== 'over' && (
          <span className="mm-bar" aria-hidden>
            <span key={`${v.phase}:${v.deadline}`} style={{ width: `${pct}%` }} />
          </span>
        )}
      </header>

      {v.phase === 'over' && <Ending v={v} />}
      {v.phase !== 'over' && (
        <Panel v={v} me={me} mine={mine} isHost={isHost} send={send} nameOf={nameOf} colorOf={colorOf} meldedNow={meldedNow} />
      )}

      <div className={`mm-chains ${chains.length > 1 ? 'multi' : ''}`}>
        {chains.map((c, i) => (
          <ChainTrail key={c.id} c={c} v={v} me={me} label={v.mode === 'pairs' ? `Pair ${v.chains.indexOf(c) + 1}` : null} mine={c === mine} first={i === 0} nameOf={nameOf} colorOf={colorOf} />
        ))}
      </div>
      {v.waiting.length > 0 && (
        <p className="muted small mm-waiting">
          Joining next round: {v.waiting.map(nameOf).join(', ')}
        </p>
      )}
    </div>
  );
}

function Lives({ lives, max }: { lives: number | null; max: number | null }) {
  if (lives == null || max == null) {
    return (
      <span className="mm-lives" aria-label="Unlimited lives" title="Unlimited lives">
        <span className="mm-heart full">♥</span>∞
      </span>
    );
  }
  return (
    <span className="mm-lives" aria-label={`${lives} of ${max} lives left`} title={`${lives} of ${max} lives left`}>
      <span className="mm-hearts-long" aria-hidden>
        {Array.from({ length: max }, (_, i) => (
          <span key={i} className={`mm-heart ${i < lives ? 'full' : 'lost'}`}>
            {i < lives ? '♥' : '♡'}
          </span>
        ))}
      </span>
      <span className="mm-hearts-short" aria-hidden>
        <span className="mm-heart full">♥</span>
        {lives}
      </span>
    </span>
  );
}

// ---------- action panel ----------

function Panel({
  v,
  me,
  mine,
  isHost,
  send,
  nameOf,
  colorOf,
  meldedNow,
}: {
  v: MeldView;
  me: string;
  mine: Chain | null;
  isHost: boolean;
  send: Props['send'];
  nameOf: NameOf;
  colorOf: ColorOf;
  meldedNow: boolean;
}) {
  const giveUp = isHost && (
    <button className="btn btn-ghost btn-xs mm-giveup" onClick={() => send({ type: 'giveup' })}>
      Give up
    </button>
  );
  if (v.phase === 'reveal') {
    const ready = v.ready.includes(me);
    const seated = v.role !== 'spectator';
    const last = mine?.trail[mine.trail.length - 1];
    let msg = meldedNow ? 'A chain melded!' : 'No meld this round.';
    if (last && last.round === v.round) msg = last.synced ? 'You melded! 🎉' : v.lives != null ? `No meld — ${v.lives} ${v.lives === 1 ? 'life' : 'lives'} left.` : 'No meld — try again.';
    return (
      <section className="mm-panel card">
        <p className="mm-msg">{msg}</p>
        {last && last.round === v.round && !last.synced && <p className="muted small">Next round: find a word that links {joinWords(last)}.</p>}
        <div className="mm-row">
          {seated && (
            <button className={`btn ${ready ? '' : 'btn-primary'}`} onClick={() => send({ type: 'ready', ready: !ready })} aria-pressed={ready}>
              {ready ? '✓ Ready' : 'Next round'}
            </button>
          )}
          {isHost && (
            <button className="btn btn-ghost" onClick={() => send({ type: 'skip' })}>
              Start now
            </button>
          )}
          {giveUp}
          <span className="muted small mm-count">
            {v.ready.length} ready
          </span>
        </div>
      </section>
    );
  }
  // think
  let body;
  if (v.role === 'player' && mine) {
    const last = mine.trail[mine.trail.length - 1];
    body = (
      <>
        {last ? (
          <div className="mm-link">
            <span className="mm-label">Connect</span>
            <div className="mm-link-words">
              {mine.members.map((id, i) => (
                <span key={id} className="mm-link-item">
                  {i > 0 && <span className="mm-plus" aria-hidden>+</span>}
                  <span className="mm-word" style={{ ['--pc' as string]: colorOf(id) }}>
                    {last.words[id] ?? '—'}
                  </span>
                </span>
              ))}
            </div>
          </div>
        ) : (
          <p className="mm-msg">Type the first word that comes to mind. Anything at all!</p>
        )}
        <WordInput key={v.round} v={v} send={send} />
      </>
    );
  } else if (v.role === 'synced') {
    body = <p className="mm-msg">Your pair melded — watch the others finish.</p>;
  } else if (v.role === 'waiting') {
    body = <p className="mm-msg">You join the chain from the next round. Get a feel for the words so far!</p>;
  } else {
    body = <p className="mm-msg">Players are typing their words…</p>;
  }
  return (
    <section className={`mm-panel card ${v.role === 'player' ? 'act' : ''}`}>
      {body}
      <div className="mm-row mm-status" aria-label="Who has typed">
        {v.active.map((id) => {
          const done = v.submitted.includes(id);
          return (
            <span key={id} className={`mm-who ${done ? 'done' : ''}`} style={{ ['--pc' as string]: colorOf(id) }}>
              <span className="mm-dot" />
              {id === me ? 'You' : nameOf(id)}
              <span className="mm-tick" aria-label={done ? 'has typed' : 'typing'}>
                {done ? '✓' : '…'}
              </span>
            </span>
          );
        })}
        {giveUp}
      </div>
    </section>
  );
}

function joinWords(step: Step): string {
  const ws = Object.values(step.words).filter(Boolean) as string[];
  return ws.map((w) => `“${w}”`).join(' and ') || 'the last words';
}

function WordInput({ v, send }: { v: MeldView; send: Props['send'] }) {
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
    const r = await send({ type: 'word', text });
    setBusy(false);
    if (r.ok) setText('');
  };
  return (
    <form className="mm-form" onSubmit={submit}>
      <div className="mm-row">
        <input
          ref={ref}
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={WORD_MAX}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="send"
          placeholder={v.myWord ? 'Change your word' : 'Your word'}
          aria-label="Your word"
        />
        <button className="btn btn-primary" disabled={!text.trim() || busy}>
          {v.myWord ? 'Change' : 'Lock in'}
        </button>
      </div>
      {v.myWord && (
        <span className="mm-locked">
          Locked in: <strong>{v.myWord}</strong> <span className="muted small">— hidden until everyone is in</span>
        </span>
      )}
    </form>
  );
}

// ---------- trail ----------

function ChainTrail({
  c,
  v,
  me,
  label,
  mine,
  first,
  nameOf,
  colorOf,
}: {
  c: Chain;
  v: MeldView;
  me: string;
  label: string | null;
  mine: boolean;
  first: boolean;
  nameOf: NameOf;
  colorOf: ColorOf;
}) {
  const melded = c.syncedAt != null;
  const pending = v.phase === 'think' && !melded && c.members.length > 0;
  const n = Math.max(1, c.members.length);
  return (
    <section className={`mm-chain card ${melded ? 'melded' : ''} ${mine ? 'mine' : ''}`} aria-label={label ?? 'The chain'}>
      <div className="mm-chain-head">
        {label && <strong>{label}</strong>}
        <span className="mm-members">
          {c.members.map((id) => (
            <span key={id} className="mm-member" style={{ ['--pc' as string]: colorOf(id) }}>
              <span className="mm-dot" />
              {id === me ? 'You' : nameOf(id)}
            </span>
          ))}
        </span>
        {melded && <span className="chip mm-melded-tag">Melded in {c.syncedAt}</span>}
      </div>
      {c.trail.length === 0 && !pending && <p className="muted small">No words yet.</p>}
      <ol className="mm-trail">
        {c.trail.map((st, i) => {
          const ids = Object.keys(st.words);
          const keys = new Set(ids.map((id) => (st.words[id] ? wordKey(st.words[id]!) : `_${id}`)));
          const spread = st.synced ? 0 : (keys.size - 1) / Math.max(1, n - 1);
          const fresh = i === c.trail.length - 1 && st.round === v.round && v.phase !== 'think' && first;
          if (st.synced) {
            const word = st.words[ids[0]] ?? '';
            return (
              <li key={st.round} className={`mm-step synced ${fresh ? 'fresh' : ''}`}>
                <span className="mm-step-n">R{st.round}</span>
                <div className="mm-meld">
                  <span className="mm-meld-word">{word}</span>
                  <span className="mm-meld-who">
                    {ids.map((id) => (
                      <span key={id} className="mm-dot" style={{ ['--pc' as string]: colorOf(id) }} title={nameOf(id)} />
                    ))}
                  </span>
                </div>
              </li>
            );
          }
          return (
            <li key={st.round} className={`mm-step ${fresh ? 'fresh' : ''}`} style={{ ['--spread' as string]: spread }}>
              <span className="mm-step-n">R{st.round}</span>
              <div className="mm-step-words">
                {ids.map((id) => (
                  <span key={id} className={`mm-word ${st.words[id] ? '' : 'none'}`} style={{ ['--pc' as string]: colorOf(id) }} title={nameOf(id)}>
                    <span className="mm-sr">{nameOf(id)}: </span>
                    {st.words[id] ?? 'no word'}
                  </span>
                ))}
              </div>
              <span className="mm-spread" aria-label={`${keys.size} different words`}>
                {keys.size}
              </span>
            </li>
          );
        })}
        {pending && (
          <li className="mm-step pending">
            <span className="mm-step-n">R{v.round}</span>
            <div className="mm-step-words">
              {c.members.map((id) => (
                <span key={id} className={`mm-word hidden ${v.submitted.includes(id) ? 'in' : ''}`} style={{ ['--pc' as string]: colorOf(id) }}>
                  <span className="mm-sr">{nameOf(id)}: </span>
                  {v.submitted.includes(id) ? '?' : '…'}
                </span>
              ))}
            </div>
          </li>
        )}
      </ol>
    </section>
  );
}

function Ending({ v }: { v: MeldView }) {
  const won = v.endReason === 'synced';
  const melded = v.chains.filter((c) => c.syncedAt != null);
  let line = '';
  if (won) line = v.mode === 'pairs' && v.chains.length > 1 ? `Every pair melded by round ${v.round}.` : `You all thought the same word in round ${v.round}.`;
  else if (v.endReason === 'lives') line = 'Out of lives.';
  else if (v.endReason === 'gaveup') line = 'The host called it a day.';
  else line = 'Not enough players left to keep going.';
  if (!won && v.mode === 'pairs' && melded.length) line += ` ${melded.length} of ${v.chains.length} pairs melded.`;
  return (
    <section className={`mm-ending card ${won ? 'won' : ''}`}>
      <span className="mm-ending-big">{won ? 'Mind meld!' : 'No meld'}</span>
      <span className="muted">{line}</span>
    </section>
  );
}
