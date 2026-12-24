import { useState } from 'react';
import { QUIZ_CATEGORIES, QUIZ_TIMING, type QuizStanding, type QuizView } from '../../../shared/games/quiz.ts';
import type { RoomView } from '../../../shared/protocol.ts';
import { play } from '../sound.ts';
import type { GameProps } from './types.ts';
import { canManage } from '../../../shared/roles.ts';
import { useCountdown, useMoveSound } from './common.tsx';
import { VoiceMark } from '../components/call/VoiceMark.tsx';
import './quiz.css';

/** Answer tiles: colour + shape + letter, so they stay distinguishable without colour. */
const TILES = [
  { cls: 'a', letter: 'A', shape: 'triangle' },
  { cls: 'b', letter: 'B', shape: 'diamond' },
  { cls: 'c', letter: 'C', shape: 'circle' },
  { cls: 'd', letter: 'D', shape: 'square' },
] as const;

function Shape({ shape }: { shape: (typeof TILES)[number]['shape'] }) {
  return (
    <svg className="qz-shape" viewBox="0 0 20 20" aria-hidden>
      {shape === 'triangle' && <path d="M10 2.5 18.5 17h-17z" />}
      {shape === 'diamond' && <path d="M10 1.5 18.5 10 10 18.5 1.5 10z" />}
      {shape === 'circle' && <circle cx="10" cy="10" r="8" />}
      {shape === 'square' && <rect x="2.5" y="2.5" width="15" height="15" rx="2" />}
    </svg>
  );
}

type Who = { name: string; color: string; connected: boolean };
const whoFrom = (room: RoomView) => (id: string): Who => {
  const p = room.players.find((x) => x.id === id);
  return p ? { name: p.name, color: p.color, connected: p.connected } : { name: '?', color: '#888', connected: false };
};

/** `voice`: the player's id, to show how they're doing in the call. */
function Avatar({ who, done, size = 'md', title, voice }: { who: Who; done?: boolean; size?: 'sm' | 'md' | 'lg'; title?: string; voice?: string }) {
  return (
    <span
      className={`qz-av qz-av-${size}${who.connected ? '' : ' away'}`}
      style={{ ['--pc' as string]: who.color }}
      title={title ?? who.name}
      aria-label={title ?? who.name}
    >
      {(who.name.trim()[0] ?? '?').toUpperCase()}
      {done && (
        <span className="qz-av-done" aria-hidden>
          ✓
        </span>
      )}
      {voice && <VoiceMark id={voice} badge={!done} />}
    </span>
  );
}

function CategoryChip({ id, difficulty }: { id: string; difficulty?: string }) {
  const c = QUIZ_CATEGORIES.find((x) => x.id === id);
  return (
    <span className="qz-chip">
      <span aria-hidden>{c?.icon}</span> {c?.label ?? id}
      {difficulty && <span className={`qz-diff ${difficulty}`}>{difficulty === 'hard' ? 'Hard' : 'Easy'}</span>}
    </span>
  );
}

/** Circular countdown with the whole seconds left in the middle. */
function TimerRing({ deadline, total }: { deadline: number | null; total: number }) {
  const left = useCountdown(deadline) ?? 0;
  const secs = Math.ceil(left / 1000);
  const frac = Math.max(0, Math.min(1, left / total));
  const R = 20;
  const C = 2 * Math.PI * R;
  return (
    <div className={`qz-timer${secs <= 5 && left > 0 ? ' low' : ''}`} role="timer" aria-label={`${secs} seconds left`}>
      <svg viewBox="0 0 48 48" aria-hidden>
        <circle className="qz-timer-track" cx="24" cy="24" r={R} />
        <circle className="qz-timer-fill" cx="24" cy="24" r={R} strokeDasharray={C} strokeDashoffset={C * (1 - frac)} />
      </svg>
      <span>{secs}</span>
    </div>
  );
}

function Leaderboard({ view, who, me, animate }: { view: QuizView; who: (id: string) => Who; me: string; animate: boolean }) {
  const pts = view.reveal?.points ?? {};
  // Previous order (scores before this question) → slide each row from its old position.
  const prevOrder = [...view.standings].sort((a, b) => b.score - (pts[b.id] ?? 0) - (a.score - (pts[a.id] ?? 0)));
  return (
    <ol className="qz-lb" aria-label="Leaderboard">
      {view.standings.map((s, i) => {
        const from = animate ? prevOrder.findIndex((x) => x.id === s.id) - i : 0;
        const w = who(s.id);
        const delta = s.prevRank != null && animate ? s.prevRank - s.rank : 0;
        const gained = pts[s.id];
        return (
          <li
            key={s.id}
            className={`qz-lb-row${s.id === me ? ' me' : ''}${s.away ? ' away' : ''}${from ? ' moved' : ''}`}
            style={{ ['--from' as string]: from }}
          >
            <span className="qz-lb-rank">{s.rank}</span>
            <Avatar who={w} size="sm" voice={s.id} />
            <span className="qz-lb-name">
              {w.name}
              {s.id === me && <span className="qz-you"> (you)</span>}
            </span>
            {s.streak >= 3 && (
              <span className="qz-streak" title={`${s.streak} correct in a row`}>
                🔥{s.streak}
              </span>
            )}
            {animate && gained != null && <span className={`qz-gain${gained ? '' : ' zero'}`}>+{gained}</span>}
            <span className="qz-lb-score">{s.score.toLocaleString('en-US')}</span>
            <span className={`qz-move ${delta > 0 ? 'up' : delta < 0 ? 'down' : ''}`} aria-label={delta ? `${delta > 0 ? 'up' : 'down'} ${Math.abs(delta)}` : undefined}>
              {delta > 0 ? `▲${delta}` : delta < 0 ? `▼${-delta}` : ''}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function Podium({ view, who, me }: { view: QuizView; who: (id: string) => Who; me: string }) {
  const top = view.standings.slice(0, 3);
  const rest = view.standings.slice(3);
  // Visual order: 2nd, 1st, 3rd.
  const order = [top[1], top[0], top[2]].map((s, i) => ({ s, place: [2, 1, 3][i] })).filter((x) => x.s);
  const medal = (rank: number) => (rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : '');
  return (
    <div className="qz-final">
      <h2 className="qz-final-title">Final scores</h2>
      <div className="qz-podium">
        {order.map(({ s, place }) => {
          const w = who(s.id);
          return (
            <div key={s.id} className={`qz-pod p${place}${s.id === me ? ' me' : ''}`} style={{ ['--pc' as string]: w.color }}>
              <Avatar who={w} size="lg" />
              <div className="qz-pod-name">{w.name}</div>
              <div className="qz-pod-score">{s.score.toLocaleString('en-US')}</div>
              <div className="qz-pod-block">
                <span className="qz-pod-medal" aria-hidden>
                  {medal(s.rank)}
                </span>
                <span className="qz-pod-rank">{s.rank}</span>
              </div>
            </div>
          );
        })}
      </div>
      {rest.length > 0 && (
        <ol className="qz-lb qz-rest" aria-label="Other players">
          {rest.map((s: QuizStanding) => {
            const w = who(s.id);
            return (
              <li key={s.id} className={`qz-lb-row${s.id === me ? ' me' : ''}`}>
                <span className="qz-lb-rank">{s.rank}</span>
                <Avatar who={w} size="sm" />
                <span className="qz-lb-name">{w.name}</span>
                <span className="qz-lb-score">{s.score.toLocaleString('en-US')}</span>
              </li>
            );
          })}
        </ol>
      )}
      <p className="qz-final-stats muted small">
        {view.standings
          .filter((s) => s.id === me)
          .map((s) => `You got ${s.correct} of ${view.total} right.`)
          .join('')}
      </p>
    </div>
  );
}

export function Quiz({ view, room, me, send }: GameProps<QuizView>) {
  const who = whoFrom(room);
  const { phase, question: q, reveal } = view;
  // Optimistic pick while the answer is in flight (per question).
  const [pending, setPending] = useState<{ index: number; choice: number } | null>(null);
  const myPick = view.myPick ?? (phase === 'question' && pending?.index === view.index ? pending.choice : null);
  const eligible = view.eligible.includes(me);
  const seated = view.standings.some((s) => s.id === me);
  const mine = view.standings.find((s) => s.id === me);

  // Sounds: a chime as each question appears; at the reveal, a cheer if you were right (soft note if wrong).
  useMoveSound(phase === 'question' ? `q${view.index}` : phase, phase === 'question' ? 'turn' : null);
  const myPoints = reveal?.points[me];
  const revealSound = !reveal || !eligible ? null : myPoints ? 'capture' : 'draw';
  useMoveSound(phase === 'reveal' ? view.index : null, revealSound);

  const left = useCountdown(phase === 'ready' || phase === 'reveal' ? view.deadline : null);

  const pick = async (i: number) => {
    if (phase !== 'question' || !eligible || myPick != null) return;
    play('click');
    setPending({ index: view.index, choice: i });
    const r = await send({ type: 'answer', choice: i });
    if (!r.ok) setPending(null);
  };

  if (phase === 'done') return <div className="qz">{<Podium view={view} who={who} me={me} />}</div>;

  const header = (
    <div className="qz-head">
      <span className="qz-progress">
        Question <strong>{view.index + 1}</strong> of {view.total}
      </span>
      {q && <CategoryChip id={q.category} difficulty={q.difficulty} />}
      <div className="qz-spacer" />
      {phase === 'question' && <TimerRing key={view.index} deadline={view.deadline} total={view.timeMs} />}
    </div>
  );

  if (phase === 'intro' || phase === 'ready' || !q?.text || !q.options) {
    const secs = left == null ? null : Math.max(1, Math.ceil(left / 1000));
    return (
      <div className="qz qz-ready-wrap">
        <div className="qz-ready" aria-live="polite">
          <div className="qz-ready-label">Question {view.index + 1} of {view.total}</div>
          {q && <CategoryChip id={q.category} difficulty={q.difficulty} />}
          <div className="qz-ready-title">Get ready…</div>
          <div className="qz-ready-count" key={secs ?? 'x'}>
            {secs ?? ''}
          </div>
          {view.index === 0 && view.notice && <p className="qz-notice muted small">{view.notice}</p>}
          {!seated && <p className="muted small">You’re watching this game.</p>}
          {mine && view.index > 0 && (
            <p className="qz-ready-score muted small">
              You have <strong>{mine.score.toLocaleString('en-US')}</strong> points
              {mine.streak >= 2 ? ` · 🔥 ${mine.streak} in a row` : ''}
            </p>
          )}
        </div>
      </div>
    );
  }

  const options = q.options;
  const maxCount = reveal ? Math.max(1, ...reveal.counts) : 1;
  const pickers = (i: number) => (reveal ? Object.keys(reveal.picks).filter((id) => reveal.picks[id] === i) : []);
  const waitingFor = view.eligible.filter((id) => !view.answered.includes(id));

  let status: string;
  if (phase === 'question') {
    if (!seated) status = 'You’re watching';
    else if (!eligible) status = 'You joined mid-question: you can answer from the next one';
    else if (myPick != null) status = waitingFor.length ? `Answer locked in. Waiting for ${waitingFor.length} more…` : 'Answer locked in!';
    else status = 'Pick an answer';
  } else status = '';

  const tiles = (
    <div className={`qz-tiles n${options.length}${reveal ? ' revealed' : ''}`} role="group" aria-label="Answers">
      {options.map((text, i) => {
        const t = TILES[i];
        const correct = reveal?.answer === i;
        const chosen = myPick === i;
        const cls = [
          'qz-tile',
          t.cls,
          chosen ? 'chosen' : '',
          myPick != null && !chosen && !reveal ? 'dim' : '',
          reveal ? (correct ? 'correct' : 'wrong') : '',
        ].join(' ');
        const who_ = pickers(i);
        return (
          <button
            key={i}
            className={cls}
            onClick={() => pick(i)}
            disabled={phase !== 'question' || !eligible || myPick != null}
            aria-pressed={chosen}
            aria-label={`${t.letter}: ${text}${reveal ? (correct ? ' (correct answer)' : '') + `, ${reveal.counts[i]} picked` : ''}`}
          >
            <span className="qz-tile-mark">
              <Shape shape={t.shape} />
              <span className="qz-tile-letter">{t.letter}</span>
            </span>
            <span className="qz-tile-text">{text}</span>
            {reveal && (
              <span className="qz-tile-result" aria-hidden>
                {correct ? '✓' : chosen ? '✗' : ''}
              </span>
            )}
            {chosen && !reveal && (
              <span className="qz-tile-result" aria-hidden>
                🔒
              </span>
            )}
            {reveal && (
              <span className="qz-tile-stats">
                <span className="qz-bar">
                  <span style={{ width: `${(reveal.counts[i] / maxCount) * 100}%` }} />
                </span>
                <span className="qz-count">{reveal.counts[i]}</span>
                <span className="qz-pickers">
                  {who_.slice(0, 6).map((id) => (
                    <Avatar key={id} who={who(id)} size="sm" />
                  ))}
                  {who_.length > 6 && <span className="qz-more">+{who_.length - 6}</span>}
                </span>
              </span>
            )}
          </button>
        );
      })}
    </div>
  );

  if (phase === 'question') {
    return (
      <div className="qz qz-asking">
        {header}
        <div className="qz-main">
          <div className="qz-qcard">
            <p className="qz-qtext">{q.text}</p>
          </div>
          {tiles}
        </div>
        <div className="qz-answered" aria-label="Who has answered">
          {view.eligible.map((id) => (
            <Avatar key={id} who={who(id)} voice={id} done={view.answered.includes(id)} title={`${who(id).name}${view.answered.includes(id) ? ' has answered' : ''}`} />
          ))}
          <span className="qz-status muted small" aria-live="polite">
            {status}
          </span>
        </div>
      </div>
    );
  }

  // ---------- reveal ----------
  const correctText = options[reveal!.answer];
  const bonus = reveal!.bonus[me] ?? 0;
  const myStreak = mine?.streak ?? 0;
  const voted = view.nextVotes.includes(me);
  let banner: { cls: string; text: string } | null = null;
  if (eligible) {
    if (myPoints) banner = { cls: 'good', text: `Correct! +${myPoints}` };
    else if (view.myPick == null) banner = { cls: 'bad', text: 'Time’s up!' };
    else banner = { cls: 'bad', text: 'Not quite' };
  }
  return (
    <div className="qz qz-revealing">
      {header}
      <div className="qz-reveal-grid">
        <div className="qz-reveal-q">
          <div className="qz-qcard small">
            <p className="qz-qtext">{q.text}</p>
            <p className="qz-answer-line">
              Answer: <strong>{correctText}</strong>
            </p>
          </div>
          {tiles}
        </div>
        <div className="qz-side">
          {banner && (
            <div className={`qz-banner ${banner.cls}`} role="status">
              <strong>{banner.text}</strong>
              {myPoints ? (
                <span className="qz-banner-sub">
                  {myStreak >= 2 && <span className="qz-fire">🔥 {myStreak} in a row</span>}
                  {bonus > 0 && <span> (+{bonus} streak bonus)</span>}
                </span>
              ) : null}
            </div>
          )}
          <Leaderboard key={view.index} view={view} who={who} me={me} animate />
          <div className="qz-next-row">
            <div className="qz-next-bar" aria-hidden>
              <span style={{ width: `${Math.max(0, Math.min(1, (left ?? 0) / QUIZ_TIMING.reveal)) * 100}%` }} />
            </div>
            {seated && (
              <button
                className="btn qz-next"
                onClick={() => send({ type: 'next' })}
                disabled={voted}
                title={canManage(room, me) ? 'Skip to the next question' : 'Vote to move on (the host can skip right away)'}
              >
                {view.index + 1 >= view.total ? 'Results' : 'Next'} ▸
                {view.nextNeeded > 1 && !canManage(room, me) && (
                  <span className="qz-votes">
                    {view.nextVotes.length}/{view.nextNeeded}
                  </span>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
