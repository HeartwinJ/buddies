import { useEffect, useRef, useState } from 'react';
import {
  LD_CATS,
  LD_MAX_ANSWER,
  LD_RESULTS_MS,
  LD_REVIEW_MS,
  startsWithLetter,
  type Cell,
  type LetterDashView,
  type Verdict,
} from '../../../shared/games/letterdash.ts';
import { play } from '../sound.ts';
import type { GameProps } from './types.ts';
import { useCountdown, useMoveSound, useTurnAlert } from './common.tsx';
import './letterdash.css';

const VERDICT_LABEL: Record<Verdict, string> = {
  ok: '',
  empty: 'Blank',
  letter: 'Wrong letter',
  rejected: 'Rejected',
  dup: 'Same answer',
};

function Clock({ deadline, total, label }: { deadline: number | null; total: number; label: string }) {
  const left = useCountdown(deadline);
  if (left == null) return null;
  const secs = Math.ceil(left / 1000);
  const frac = Math.max(0, Math.min(1, left / total));
  const text = secs >= 60 ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}` : `${secs}`;
  return (
    <span className={`ld-clock${secs <= 10 ? ' urgent' : ''}`} role="timer" aria-label={`${label}: ${secs} seconds left`} style={{ ['--frac' as string]: frac }}>
      {text}
    </span>
  );
}

/** Cycles random letters while the real one is being drawn (purely cosmetic). */
function LetterShuffle() {
  const [l, setL] = useState('A');
  useEffect(() => {
    const t = setInterval(() => setL(String.fromCharCode(65 + Math.floor(Math.random() * 26))), 90);
    return () => clearInterval(t);
  }, []);
  return (
    <span className="ld-letter ld-letter-xl shuffling" aria-hidden>
      {l}
    </span>
  );
}

function LetterDashGame({ view, room, me, send, nameOf }: GameProps<LetterDashView>) {
  const colorOf = (id: string) => room.players.find((p) => p.id === id)?.color ?? 'var(--text-3)';
  const playing = view.players.includes(me);
  const waiting = view.waiting.includes(me);
  const { phase } = view;

  useMoveSound(phase === 'fill' ? `f${view.round}` : null, 'turn');
  useMoveSound(phase === 'review' ? `r${view.round}` : null, 'snap');
  useTurnAlert(playing && phase === 'fill' && !view.done.includes(me));

  const ranked = [...view.players, ...view.waiting].sort((a, b) => (view.scores[b] ?? 0) - (view.scores[a] ?? 0));
  const lastPoints = view.history[view.history.length - 1];
  const showRoundPts = (phase === 'results' || phase === 'over') && lastPoints?.round === view.round;

  const status = (id: string) => {
    if (view.waiting.includes(id)) return 'next round';
    if (phase === 'fill') return view.done.includes(id) ? 'done' : 'writing';
    if (phase === 'review' || phase === 'results') return view.ready.includes(id) ? 'ready' : '';
    return '';
  };

  const scores = (
    <ol className="ld-scores" aria-label="Scores">
      {ranked.map((id) => {
        const st = status(id);
        const pts = showRoundPts ? lastPoints.points[id] : undefined;
        return (
          <li key={id} className={`ld-score${id === me ? ' me' : ''}${st === 'done' || st === 'ready' ? ' ok' : ''}`} style={{ ['--pc' as string]: colorOf(id) }}>
            <span className="ld-dot" aria-hidden />
            <span className="ld-score-name">
              {nameOf(id)}
              {id === me && <span className="ld-muted"> (you)</span>}
            </span>
            {st && <span className={`ld-state ${st.replace(' ', '-')}`}>{st === 'done' || st === 'ready' ? `✓ ${st}` : st}</span>}
            {pts != null && <span className="ld-plus">+{pts}</span>}
            <span className="ld-score-pts">{view.scores[id] ?? 0}</span>
          </li>
        );
      })}
    </ol>
  );

  const head = (
    <header className="ld-head">
      <span className="ld-round">
        Round {view.round}/{view.rounds}
      </span>
      {view.letter && phase !== 'intro' && (
        <span className="ld-letter" aria-label={`Letter ${view.letter}`}>
          {view.letter}
        </span>
      )}
      <span className="ld-phase">
        {phase === 'intro' && 'Drawing a letter…'}
        {phase === 'fill' && (playing ? `Everything starts with ${view.letter}` : 'Players are writing…')}
        {phase === 'review' && 'Review the answers'}
        {phase === 'results' && 'Round scores'}
        {phase === 'over' && 'Final scores'}
      </span>
      {phase === 'fill' && <Clock deadline={view.deadline} total={view.fillMs} label="Writing time" />}
      {phase === 'review' && <Clock deadline={view.deadline} total={LD_REVIEW_MS} label="Review time" />}
      {phase === 'results' && <Clock deadline={view.deadline} total={LD_RESULTS_MS} label="Next round" />}
    </header>
  );

  return (
    <div className={`ld${phase === 'over' ? ' over' : ''}`}>
      {head}
      {waiting && <p className="ld-note">You joined mid-round — you’ll play from the next round.</p>}
      {!playing && !waiting && phase !== 'over' && <p className="ld-note">You’re watching this game.</p>}
      <div className="ld-body">
        <main className="ld-main">
          {phase === 'intro' && <Intro view={view} />}
          {phase === 'fill' && (playing ? <Fill key={view.round} view={view} me={me} send={send} /> : <Watching view={view} />)}
          {(phase === 'review' || phase === 'results' || phase === 'over') && view.board && (
            <Review view={view} me={me} playing={playing} send={send} nameOf={nameOf} colorOf={colorOf} />
          )}
        </main>
        <aside className="ld-side">{scores}</aside>
      </div>
    </div>
  );
}

function Intro({ view }: { view: LetterDashView }) {
  const left = useCountdown(view.deadline);
  const secs = left == null ? '' : Math.max(1, Math.ceil(left / 1000));
  return (
    <div className="ld-card ld-intro" aria-live="polite">
      <span className="ld-label">Round {view.round}</span>
      <LetterShuffle />
      <span className="ld-muted">Get ready… {secs}</span>
    </div>
  );
}

function Watching({ view }: { view: LetterDashView }) {
  return (
    <div className="ld-card ld-watch">
      <span className="ld-letter ld-letter-xl">{view.letter}</span>
      <ol className="ld-catlist">
        {view.categories?.map((c, i) => (
          <li key={c}>
            <span className="ld-num">{i + 1}</span> {c}
          </li>
        ))}
      </ol>
    </div>
  );
}

function Fill({ view, me, send }: { view: LetterDashView; me: string; send: GameProps<LetterDashView>['send'] }) {
  const [answers, setAnswers] = useState<string[]>(() => view.mine ?? Array(LD_CATS).fill(''));
  const timers = useRef<Record<number, ReturnType<typeof setTimeout>>>({});
  const done = view.done.includes(me);
  const letter = view.letter ?? '';
  const filled = answers.filter((a) => a.trim()).length;
  const others = view.players.filter((p) => p !== me);
  const othersDone = others.filter((p) => view.done.includes(p)).length;

  useEffect(() => {
    const t = timers.current;
    return () => Object.values(t).forEach(clearTimeout);
  }, []);

  const change = (i: number, text: string) => {
    setAnswers((prev) => prev.map((a, j) => (j === i ? text : a)));
    clearTimeout(timers.current[i]);
    timers.current[i] = setTimeout(() => {
      delete timers.current[i];
      void send({ t: 'answer', i, text });
    }, 350);
  };
  const flush = (i: number) => {
    if (timers.current[i] == null) return;
    clearTimeout(timers.current[i]);
    delete timers.current[i];
    void send({ t: 'answer', i, text: answers[i] });
  };
  const submit = async () => {
    Object.values(timers.current).forEach(clearTimeout);
    timers.current = {};
    play('click');
    await send({ t: 'done', answers });
  };

  return (
    <form
      className="ld-fill"
      onSubmit={(e) => {
        e.preventDefault();
        if (!done) void submit();
      }}
    >
      <div className="ld-fields">
        {view.categories?.map((c, i) => {
          const v = answers[i];
          const bad = v.trim() !== '' && !startsWithLetter(v, letter);
          return (
            <label key={c} className={`ld-field${bad ? ' bad' : ''}${v.trim() && !bad ? ' good' : ''}`}>
              <span className="ld-field-cat">
                <span className="ld-num">{i + 1}</span>
                {c}
              </span>
              <input
                value={v}
                onChange={(e) => change(i, e.target.value)}
                onBlur={() => flush(i)}
                onKeyDown={(e) => {
                  // Enter jumps to the next field instead of submitting early.
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  const next = (e.currentTarget.form?.querySelectorAll('input') ?? [])[i + 1] as HTMLInputElement | undefined;
                  if (next) next.focus();
                  else e.currentTarget.blur();
                }}
                maxLength={LD_MAX_ANSWER}
                disabled={done}
                placeholder={`${letter}…`}
                aria-label={`${c} (starts with ${letter})`}
                aria-invalid={bad}
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint={i < LD_CATS - 1 ? 'next' : 'done'}
              />
              {bad && <span className="ld-field-warn">Must start with {letter}</span>}
            </label>
          );
        })}
      </div>
      <div className="ld-actions">
        <span className="ld-muted">
          {filled}/{LD_CATS} filled · {othersDone}/{others.length} others done
        </span>
        {done ? (
          <button type="button" className="btn btn-ghost" onClick={() => send({ t: 'edit' })}>
            Keep editing
          </button>
        ) : (
          <button type="submit" className="btn btn-primary ld-done">
            Done
          </button>
        )}
      </div>
      {done && <p className="ld-muted ld-center">Locked in. The round ends when everyone is done or the time runs out.</p>}
    </form>
  );
}

function Review({
  view,
  me,
  playing,
  send,
  nameOf,
  colorOf,
}: {
  view: LetterDashView;
  me: string;
  playing: boolean;
  send: GameProps<LetterDashView>['send'];
  nameOf: (id: string) => string;
  colorOf: (id: string) => string;
}) {
  const voting = view.phase === 'review' && playing;
  const ready = view.ready.includes(me);
  const board = view.board ?? [];
  const vote = (c: number, cell: Cell) => {
    const reject = !cell.votes.includes(me);
    play('click');
    void send({ t: 'vote', c, target: cell.player, reject });
  };
  const others = Math.max(1, view.players.length - 1);
  const needed = Math.floor(others / 2) + 1;
  return (
    <div className="ld-review">
      {view.phase === 'review' && (
        <p className="ld-muted ld-hint">
          Tap 👎 on answers you don’t accept — {needed} vote{needed === 1 ? '' : 's'} throw{needed === 1 ? 's' : ''} one out. Matching answers score nothing.
          {view.bonus && ' Every word starting with the letter = 2 points.'}
        </p>
      )}
      <div className="ld-cats">
        {board.map((cells, c) => (
          <section key={c} className="ld-cat" aria-label={view.categories?.[c]}>
            <h3 className="ld-cat-title">
              <span className="ld-num">{c + 1}</span>
              {view.categories?.[c]}
            </h3>
            <ul className="ld-answers">
              {cells.map((cell) => {
                const mineCell = cell.player === me;
                const canVote = voting && !mineCell && cell.verdict !== 'empty' && cell.verdict !== 'letter';
                const myVote = cell.votes.includes(me);
                return (
                  <li key={cell.player} className={`ld-ans v-${cell.verdict}`} style={{ ['--pc' as string]: colorOf(cell.player) }}>
                    <span className="ld-dot" aria-hidden />
                    <span className="ld-ans-who">{mineCell ? 'You' : nameOf(cell.player)}</span>
                    <span className="ld-ans-text">{cell.text || '—'}</span>
                    {cell.verdict !== 'ok' && cell.verdict !== 'empty' && <span className="ld-badge">{VERDICT_LABEL[cell.verdict]}</span>}
                    {cell.bonus && <span className="ld-badge bonus">Bonus</span>}
                    {canVote ? (
                      <button
                        type="button"
                        className={`ld-vote${myVote ? ' on' : ''}`}
                        onClick={() => vote(c, cell)}
                        aria-pressed={myVote}
                        aria-label={`${myVote ? 'Take back your vote against' : 'Vote to reject'} “${cell.text}” by ${nameOf(cell.player)}`}
                      >
                        👎{cell.votes.length > 0 && <span>{cell.votes.length}</span>}
                      </button>
                    ) : (
                      cell.votes.length > 0 && cell.verdict !== 'empty' && cell.verdict !== 'letter' && (
                        <span className="ld-vote-count" title={`${cell.votes.length} vote(s) to reject`}>
                          👎{cell.votes.length}
                        </span>
                      )
                    )}
                    <span className={`ld-pts${cell.points ? '' : ' zero'}`}>{cell.points ? `+${cell.points}` : '0'}</span>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
      {playing && (view.phase === 'review' || view.phase === 'results') && (
        <div className="ld-actions sticky">
          <span className="ld-muted">
            {view.ready.length}/{view.players.length} ready
          </span>
          <button className="btn btn-primary" onClick={() => send({ t: 'ready' })} disabled={ready}>
            {ready ? 'Waiting for others…' : view.phase === 'review' ? 'Looks good' : 'Next round'}
          </button>
        </div>
      )}
    </div>
  );
}

export const LetterDash = LetterDashGame;
