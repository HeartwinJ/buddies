import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CLUE_MAX, type OddView, type RoundSummary } from '../../../shared/games/oddoneout.ts';
import type { GameProps } from './types.ts';
import { canManage } from '../../../shared/roles.ts';
import { useCountdown, useMoveSound, useTurnAlert } from './common.tsx';
import { play } from '../sound.ts';
import './oddoneout.css';

type Props = GameProps<OddView>;

const PEEK_MS = 4000;

/** Phones/tablets: the secret starts hidden and only shows briefly on tap, so a neighbour can't glance at it. */
function useTouchDevice(): boolean {
  const q = '(hover: none) and (pointer: coarse)';
  const [touch, setTouch] = useState(() => typeof window !== 'undefined' && window.matchMedia?.(q).matches);
  useEffect(() => {
    const m = window.matchMedia?.(q);
    if (!m) return;
    const on = () => setTouch(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return !!touch;
}

const PHASE_TITLE: Record<OddView['phase'], string> = {
  deal: 'Check your card',
  clues: 'Clues',
  discuss: 'Discuss',
  vote: 'Vote',
  guess: 'Last chance',
  reveal: 'Reveal',
  over: 'Final scores',
};

export function OddOneOut({ view: v, room, me, send, nameOf }: Props) {
  const ms = useCountdown(v.deadline);
  const secs = ms == null ? null : Math.ceil(ms / 1000);
  const isHost = canManage(room, me);
  const player = v.role === 'player';
  const myTurn = v.phase === 'clues' && v.turn === me;
  const colorOf = (id: string) => room.players.find((p) => p.id === id)?.color ?? 'var(--muted)';

  useTurnAlert(myTurn);
  const clueCount = Object.values(v.clues).reduce((n, c) => n + c.filter(Boolean).length, 0);
  useMoveSound(`${v.round}:${clueCount}`, clueCount > 0 ? 'move' : null);
  const revealKey = `${v.round}:${!v.resolved ? '-' : v.phase === 'guess' ? 'guess' : 'reveal'}`;
  useMoveSound(revealKey, v.resolved ? 'capture' : null);

  let hint = '';
  if (v.phase === 'deal') hint = 'Clues start soon';
  else if (v.phase === 'clues') hint = `Lap ${v.lap + 1} of ${v.laps}`;
  else if (v.phase === 'discuss') hint = 'Who doesn’t know the word?';
  else if (v.phase === 'vote') hint = `${v.voted.length} of ${v.order.length} voted`;
  else if (v.phase === 'guess') hint = 'The odd one guesses the word';
  else if (v.phase === 'reveal') hint = v.round >= v.rounds ? 'Final scores next' : 'Next round soon';
  const pct = ms != null && v.phaseMs > 0 ? Math.max(0, Math.min(100, (ms / v.phaseMs) * 100)) : 0;
  // After the vote, the verdict is the headline: show it above the card.
  const verdictFirst = v.phase === 'guess' || v.phase === 'reveal' || v.phase === 'over';
  const urgent = secs != null && secs <= 5 && (v.phase === 'clues' || v.phase === 'vote' || v.phase === 'guess');

  return (
    <div className="oo">
      <header className="oo-head card" aria-live="polite">
        <span className="oo-round">
          Round {Math.min(v.round, v.rounds)}/{v.rounds}
        </span>
        <div className="oo-phase">
          <strong>{PHASE_TITLE[v.phase]}</strong>
          {hint && <span className="muted small">{hint}</span>}
        </div>
        {secs != null && v.phase !== 'over' && (
          <span className={`oo-clock ${urgent ? 'urgent' : ''}`} aria-label={`${secs} seconds left`}>
            {secs}s
          </span>
        )}
        {v.deadline != null && v.phase !== 'over' && (
          <span className="oo-bar" aria-hidden>
            <span key={`${v.phase}:${v.deadline}`} style={{ width: `${pct}%` }} />
          </span>
        )}
      </header>

      {v.phase === 'over' && <Podium v={v} nameOf={nameOf} colorOf={colorOf} me={me} />}
      <div className="oo-grid">
        <div className={`oo-side ${verdictFirst ? 'verdict-first' : ''}`}>
          {v.phase !== 'over' && <SecretCard v={v} nameOf={nameOf} />}
          <Panel v={v} me={me} isHost={isHost} player={player} myTurn={myTurn} send={send} nameOf={nameOf} colorOf={colorOf} />
        </div>
        <div className="oo-main">
          <ClueTable v={v} me={me} nameOf={nameOf} colorOf={colorOf} />
          {(v.phase === 'reveal' || v.phase === 'over') && v.history.length > 0 && <History v={v} nameOf={nameOf} />}
        </div>
      </div>
    </div>
  );
}

// ---------- secret card ----------

function SecretCard({ v, nameOf }: { v: OddView; nameOf: (id: string) => string }) {
  const touch = useTouchDevice();
  const [peek, setPeek] = useState(false);
  const [hidden, setHidden] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  // Hide again whenever the secret changes (new round).
  useEffect(() => {
    setPeek(false);
    clearTimeout(timer.current);
  }, [v.round]);

  const revealed = v.phase === 'reveal';
  // Once the odd one is caught there's nothing left to hide on their card.
  const secret = v.role === 'player' && !revealed && !(v.phase === 'guess' && v.youAreOdd);
  const show = !secret || (touch ? peek : !hidden);

  const onPeek = () => {
    if (!touch) {
      setHidden((h) => !h);
      return;
    }
    clearTimeout(timer.current);
    if (peek) {
      setPeek(false);
      return;
    }
    setPeek(true);
    timer.current = setTimeout(() => setPeek(false), PEEK_MS);
  };

  let face;
  if (revealed) {
    face = (
      <>
        <span className="oo-label">The word was</span>
        <span className="oo-word">{v.word}</span>
        {v.decoy && <span className="muted small">Decoy: {v.decoy}</span>}
      </>
    );
  } else if (v.role === 'waiting') {
    face = (
      <>
        <span className="oo-word sm">You’re in next round</span>
        <span className="muted small">Watch the clues — the word is revealed at the end of the round.</span>
      </>
    );
  } else if (v.role === 'spectator') {
    face = (
      <>
        <span className="oo-word sm">Spectating</span>
        <span className="muted small">The word is revealed at the end of the round.</span>
      </>
    );
  } else if (v.youAreOdd) {
    face = (
      <>
        <span className="oo-label">Shh…</span>
        <span className="oo-word odd">
          <span aria-hidden>🕵️</span> You’re the odd one out!
        </span>
        <span className="muted small">
          {v.phase === 'guess'
            ? v.myWord
              ? `Your word “${v.myWord}” was a decoy.`
              : 'Guess the word to steal the round.'
            : 'You don’t know the word. Blend in!'}
        </span>
      </>
    );
  } else {
    face = (
      <>
        <span className="oo-label">Your secret word</span>
        <span className="oo-word">{v.myWord}</span>
        <span className="muted small">Give clues without giving it away.</span>
      </>
    );
  }

  return (
    <section className={`oo-secret card ${revealed ? 'revealed' : ''} ${secret ? 'is-secret' : ''}`}>
      <div className="oo-cat">
        <span className="oo-label">Category</span>
        <strong>{v.category}</strong>
      </div>
      <div className={`oo-face ${show ? 'shown' : 'covered'}`}>
        {show ? (
          <div className="oo-face-in" key={`${v.round}:${revealed}`}>
            {face}
          </div>
        ) : (
          <button className="oo-cover" onClick={onPeek}>
            <span aria-hidden>👁️</span>
            <strong>{touch ? 'Tap to reveal' : 'Show my card'}</strong>
            <span className="muted small">{touch ? 'Make sure nobody is peeking' : 'Hidden'}</span>
          </button>
        )}
      </div>
      {secret && show && (
        <button className="btn btn-ghost btn-xs oo-hide" onClick={onPeek}>
          {touch ? 'Hide' : 'Hide card'}
        </button>
      )}
      {!revealed && v.role !== 'player' && v.phase === 'guess' && v.odd && (
        <span className="muted small">{nameOf(v.odd)} is guessing…</span>
      )}
    </section>
  );
}

// ---------- action panel ----------

function Panel({
  v,
  me,
  isHost,
  player,
  myTurn,
  send,
  nameOf,
  colorOf,
}: {
  v: OddView;
  me: string;
  isHost: boolean;
  player: boolean;
  myTurn: boolean;
  send: Props['send'];
  nameOf: (id: string) => string;
  colorOf: (id: string) => string;
}) {
  const ready = v.ready.includes(me);
  const readyRow = (label: string, skipLabel: string) => (
    <div className="oo-row">
      {player && (
        <button className={`btn ${ready ? '' : 'btn-primary'}`} onClick={() => send({ type: 'ready', ready: !ready })} aria-pressed={ready}>
          {ready ? '✓ Ready' : label}
        </button>
      )}
      {isHost && (
        <button className="btn btn-ghost" onClick={() => send({ type: 'skip' })}>
          {skipLabel}
        </button>
      )}
      <span className="muted small oo-count">
        {v.ready.length}/{v.order.length} ready
      </span>
    </div>
  );

  if (v.phase === 'deal') {
    return (
      <section className="oo-panel card">
        <p>
          {player
            ? 'Memorise your card. Then take turns giving a one-word clue — the odd one out has to bluff.'
            : 'Players are checking their cards.'}
        </p>
        {readyRow('I’m ready', 'Start clues')}
      </section>
    );
  }
  if (v.phase === 'clues') {
    return (
      <section className={`oo-panel card ${myTurn ? 'my-turn act' : ''}`}>
        {myTurn ? (
          <ClueInput send={send} />
        ) : (
          <p>
            Waiting for{' '}
            <strong style={{ color: v.turn ? colorOf(v.turn) : undefined }}>{v.turn ? nameOf(v.turn) : '…'}</strong>
            ’s clue…
          </p>
        )}
      </section>
    );
  }
  if (v.phase === 'discuss') {
    return (
      <section className="oo-panel card">
        <p>
          Talk it over in the chat or on voice. <strong>Who doesn’t know the word?</strong>
        </p>
        {readyRow('Ready to vote', 'Start voting')}
      </section>
    );
  }
  if (v.phase === 'vote') {
    if (!player) {
      return (
        <section className="oo-panel card">
          <p>Players are voting…</p>
        </section>
      );
    }
    return (
      <section className="oo-panel card act">
        <p>
          <strong>Who is the odd one out?</strong> <span className="muted small">You can change your vote until everyone has voted.</span>
        </p>
        <div className="oo-votes" role="group" aria-label="Vote for a player">
          {v.order
            .filter((id) => id !== me)
            .map((id) => (
              <button
                key={id}
                className={`oo-chip ${v.myVote === id ? 'sel' : ''}`}
                style={{ ['--pc' as string]: colorOf(id) }}
                aria-pressed={v.myVote === id}
                onClick={() => {
                  if (v.myVote === id) return;
                  play('click');
                  send({ type: 'vote', target: id });
                }}
              >
                <span className="oo-dot" />
                {nameOf(id)}
                {v.voted.includes(id) && (
                  <span className="oo-voted" title="Has voted">
                    ✓
                  </span>
                )}
              </button>
            ))}
        </div>
      </section>
    );
  }
  if (v.phase === 'guess') {
    const odd = v.odd!;
    return (
      <section className="oo-panel card oo-verdict-panel">
        <Verdict v={v} nameOf={nameOf} />
        {odd === me ? (
          <GuessInput send={send} />
        ) : (
          <p className="muted">
            {nameOf(odd)} gets one guess at the word. If they get it, they steal the round!
          </p>
        )}
      </section>
    );
  }
  // reveal / over
  return (
    <section className="oo-panel card oo-verdict-panel">
      <Verdict v={v} nameOf={nameOf} />
      <Outcome v={v} nameOf={nameOf} me={me} />
      {v.phase === 'reveal' && readyRow('I’m ready', v.round >= v.rounds ? 'Show final scores' : 'Next round now')}
    </section>
  );
}

function ClueInput({ send }: { send: Props['send'] }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // Don't pop the keyboard on phones; desktops get focus straight away.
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
    <form className="oo-form" onSubmit={submit}>
      <label className="oo-form-label" htmlFor="oo-clue">
        <strong>Your turn!</strong> <span className="muted small">One word or a short clue — don’t say the word.</span>
      </label>
      <div className="oo-row">
        <input
          id="oo-clue"
          ref={ref}
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={CLUE_MAX}
          autoComplete="off"
          autoCapitalize="off"
          enterKeyHint="send"
          placeholder="Your clue"
        />
        <button className="btn btn-primary" disabled={!text.trim() || busy}>
          Give clue
        </button>
      </div>
    </form>
  );
}

function GuessInput({ send }: { send: Props['send'] }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    await send({ type: 'guess', text });
    setBusy(false);
  };
  return (
    <form className="oo-form" onSubmit={submit}>
      <label className="oo-form-label" htmlFor="oo-guess">
        <strong>You were caught!</strong> <span className="muted small">Guess the secret word to steal the round.</span>
      </label>
      <div className="oo-row">
        <input
          id="oo-guess"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={40}
          autoComplete="off"
          enterKeyHint="send"
          placeholder="The word is…"
          autoFocus
        />
        <button className="btn btn-primary" disabled={!text.trim() || busy}>
          Guess
        </button>
      </div>
    </form>
  );
}

// ---------- reveal ----------

function Verdict({ v, nameOf }: { v: OddView; nameOf: (id: string) => string }) {
  if (v.outcome === 'left') {
    return (
      <div className="oo-verdict">
        <span className="oo-label">Round over</span>
        <strong className="oo-verdict-line">The odd one out ({v.odd ? nameOf(v.odd) : '?'}) left</strong>
      </div>
    );
  }
  if (v.outcome === 'aborted') {
    return (
      <div className="oo-verdict">
        <span className="oo-label">Round over</span>
        <strong className="oo-verdict-line">Too few players left — round skipped</strong>
      </div>
    );
  }
  if (!v.accused) {
    return (
      <div className="oo-verdict">
        <span className="oo-label">The vote</span>
        <strong className="oo-verdict-line">It’s a tie — nobody was caught</strong>
        {v.odd && (
          <span className="oo-stamp safe">
            The odd one was <b>{nameOf(v.odd)}</b>
          </span>
        )}
      </div>
    );
  }
  const right = v.accused === v.odd;
  return (
    <div className="oo-verdict">
      <span className="oo-label">The group accused</span>
      <strong className="oo-verdict-line">{nameOf(v.accused)}</strong>
      <span className={`oo-stamp ${right ? 'caught' : 'safe'}`}>{right ? '…who WAS the odd one!' : '…who was NOT the odd one'}</span>
      {!right && v.odd && (
        <span className="muted small">
          The real odd one: <b>{nameOf(v.odd)}</b>
        </span>
      )}
    </div>
  );
}

function Outcome({ v, nameOf, me }: { v: OddView; nameOf: (id: string) => string; me: string }) {
  const odd = v.odd ? nameOf(v.odd) : '?';
  let line = '';
  switch (v.outcome) {
    case 'escaped':
    case 'tie':
      line = `${odd} got away with it: +2`;
      break;
    case 'guessed':
      line = `${odd} guessed “${v.guess}” — correct! They steal the round: +2`;
      break;
    case 'caught':
      line = v.guess
        ? `${odd} guessed “${v.guess}” — wrong! Everyone else +1, +1 more for voting right`
        : `${odd} didn’t guess. Everyone else +1, +1 more for voting right`;
      break;
    default:
      line = 'No points this round.';
  }
  const gains = v.points ? Object.entries(v.points).filter(([, n]) => n > 0) : [];
  return (
    <div className="oo-outcome">
      <p>{line}</p>
      {gains.length > 0 && (
        <div className="oo-gains">
          {gains.map(([id, n]) => (
            <span key={id} className={`chip ${id === me ? 'mine' : ''}`}>
              {nameOf(id)} +{n}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------- clue table ----------

function ClueTable({
  v,
  me,
  nameOf,
  colorOf,
}: {
  v: OddView;
  me: string;
  nameOf: (id: string) => string;
  colorOf: (id: string) => string;
}) {
  const laps = Array.from({ length: v.laps }, (_, i) => i);
  const received: Record<string, number> = {};
  if (v.votes) for (const t of Object.values(v.votes)) received[t] = (received[t] ?? 0) + 1;
  const showReady = v.phase === 'deal' || v.phase === 'discuss' || v.phase === 'reveal';
  return (
    <section className="oo-table-wrap card">
      <table className="oo-table">
        <thead>
          <tr>
            <th scope="col">Player</th>
            {laps.map((l) => (
              <th scope="col" key={l}>
                {v.laps > 1 ? `Clue ${l + 1}` : 'Clue'}
              </th>
            ))}
            <th scope="col" className="oo-pts" title="Total points">
              Pts
            </th>
          </tr>
        </thead>
        <tbody>
          {v.order.map((id) => {
            const isTurn = v.turn === id;
            const odd = v.odd === id;
            const delta = v.points?.[id];
            return (
              <tr key={id} className={`${isTurn ? 'turn' : ''} ${odd ? 'odd' : ''} ${v.accused === id ? 'accused' : ''}`}>
                <th scope="row">
                  <span className="oo-name" style={{ ['--pc' as string]: colorOf(id) }}>
                    <span className="oo-dot" />
                    <span className="oo-name-text">{nameOf(id)}</span>
                    {id === me && <span className="muted small">(you)</span>}
                    {odd && (
                      <span className="oo-tag odd" title="The odd one out">
                        🕵️
                      </span>
                    )}
                  </span>
                  <span className="oo-badges">
                    {v.phase === 'vote' && v.voted.includes(id) && <span className="oo-tag">voted</span>}
                    {showReady && v.ready.includes(id) && <span className="oo-tag">ready</span>}
                    {v.votes && received[id] ? (
                      <span className="oo-tag votes" title="Votes received">
                        {received[id]} vote{received[id] === 1 ? '' : 's'}
                      </span>
                    ) : null}
                    {v.votes?.[id] && <span className="oo-tag faint">→ {nameOf(v.votes[id])}</span>}
                  </span>
                </th>
                {laps.map((l) => {
                  const c = v.clues[id]?.[l];
                  const now = isTurn && v.lap === l;
                  return (
                    <td key={l} className={`${c?.passed ? 'passed' : ''} ${now ? 'now' : ''}`}>
                      {c ? (
                        <span className="oo-clue">{c.text}</span>
                      ) : now ? (
                        <span className="oo-typing">{id === me ? 'your turn' : 'thinking'}</span>
                      ) : (
                        <span className="oo-empty">·</span>
                      )}
                    </td>
                  );
                })}
                <td className="oo-pts">
                  {v.scores[id] ?? 0}
                  {delta ? <span className="oo-delta">+{delta}</span> : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {v.waiting.length > 0 && (
        <p className="muted small oo-waiting">Joining next round: {v.waiting.map(nameOf).join(', ')}</p>
      )}
    </section>
  );
}

// ---------- end of game ----------

function Podium({
  v,
  nameOf,
  colorOf,
  me,
}: {
  v: OddView;
  nameOf: (id: string) => string;
  colorOf: (id: string) => string;
  me: string;
}) {
  const everyone = [...v.order, ...v.waiting.filter((p) => !v.order.includes(p))];
  const ranked = everyone.map((id) => ({ id, pts: v.scores[id] ?? 0 })).sort((a, b) => b.pts - a.pts);
  // Standard competition ranking: ties share a place.
  const place = (pts: number) => 1 + ranked.filter((r) => r.pts > pts).length;
  const steps = [...new Set(ranked.map((r) => r.pts))].slice(0, 3);
  const blocks = steps.map((pts) => ({ pts, rank: place(pts), ids: ranked.filter((r) => r.pts === pts).map((r) => r.id) }));
  // Display order: 2nd, 1st, 3rd.
  const shown = blocks.length >= 2 ? [blocks[1], blocks[0], ...blocks.slice(2)] : blocks;
  const medal = ['🥇', '🥈', '🥉'];
  return (
    <section className="oo-podium card">
      <h3>{v.endedEarly ? 'Game ended early' : 'Final standings'}</h3>
      <div className="oo-steps">
        {shown.map((b) => (
          <div key={b.pts} className={`oo-step s${steps.indexOf(b.pts) + 1}`}>
            <div className="oo-step-names">
              {b.ids.map((id) => (
                <span key={id} className={`oo-step-name ${id === me ? 'mine' : ''}`} style={{ ['--pc' as string]: colorOf(id) }}>
                  <span className="oo-dot" />
                  {nameOf(id)}
                </span>
              ))}
            </div>
            <div className="oo-block">
              <span className="oo-medal" aria-hidden>
                {medal[steps.indexOf(b.pts)]}
              </span>
              <span className="oo-block-pts">{b.pts} pts</span>
              <span className="oo-sr">Place {b.rank}</span>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function History({ v, nameOf }: { v: OddView; nameOf: (id: string) => string }) {
  const label = (h: RoundSummary) =>
    ({ escaped: 'Got away', tie: 'Tie vote', guessed: 'Caught, guessed it', caught: 'Caught', left: 'Left', aborted: 'Skipped' })[h.outcome];
  return (
    <details className="oo-history card" open={v.phase === 'over'}>
      <summary>Rounds so far</summary>
      <table className="oo-table small">
        <thead>
          <tr>
            <th scope="col">#</th>
            <th scope="col">Word</th>
            <th scope="col">Odd one</th>
            <th scope="col">Result</th>
          </tr>
        </thead>
        <tbody>
          {v.history.map((h) => (
            <tr key={h.round}>
              <td>{h.round}</td>
              <td>
                <strong>{h.word}</strong> <span className="muted">· {h.category}</span>
              </td>
              <td>{nameOf(h.odd)}</td>
              <td>{label(h)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
