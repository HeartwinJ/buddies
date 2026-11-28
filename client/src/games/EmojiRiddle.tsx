import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ER_MAX_CLUE, ER_MAX_GUESS, ER_READY_MS, type EmojiRiddleView, type FeedEntry } from '../../../shared/games/emojiriddle.ts';
import { GAP, PALETTE } from '../../../shared/games/emojiriddle-content.ts';
import { play } from '../sound.ts';
import type { GameProps } from './types.ts';
import { useCountdown, useMoveSound, useTurnAlert } from './common.tsx';
import './emojiriddle.css';

function Clock({ deadline, total }: { deadline: number | null; total: number }) {
  const left = useCountdown(deadline);
  if (left == null) return null;
  const secs = Math.ceil(left / 1000);
  return (
    <span className={`er-clock${secs <= 10 ? ' urgent' : ''}`} role="timer" aria-label={`${secs} seconds left`} style={{ ['--frac' as string]: Math.max(0, Math.min(1, left / total)) }}>
      {secs}
    </span>
  );
}

function ClueRow({ clue, big }: { clue: string[]; big?: boolean }) {
  if (clue.length === 0) return <div className={`er-clue empty${big ? ' big' : ''}`}>…</div>;
  return (
    <div className={`er-clue${big ? ' big' : ''}`} role="img" aria-label={`Clue: ${clue.filter((e) => e !== GAP).join(' ')}`}>
      {clue.map((e, i) => (e === GAP ? <span key={i} className="er-gap" /> : <span key={i} className="er-emo">{e}</span>))}
    </div>
  );
}

function Hint({ hint }: { hint: string }) {
  const words = hint.split(' ');
  return (
    <span className="er-hint" aria-label={`Hint: ${words.length} word${words.length === 1 ? '' : 's'}, ${words.map((w) => w.length).join(', ')} letters`}>
      {words.map((w, i) => (
        <span key={i} className="er-hint-word" aria-hidden>
          {[...w].map((ch, j) => (
            <span key={j} className={ch === '_' ? 'er-blank' : 'er-hletter'}>
              {ch === '_' ? '' : ch}
            </span>
          ))}
        </span>
      ))}
    </span>
  );
}

function EmojiRiddleGame({ view, room, me, send, nameOf }: GameProps<EmojiRiddleView>) {
  const colorOf = (id: string) => room.players.find((p) => p.id === id)?.color ?? 'var(--text-3)';
  const seated = view.order.includes(me);
  const waiting = view.waiting.includes(me);
  const isDescriber = view.describer === me;
  const active = view.phase === 'ready' || view.phase === 'clue';
  const hasGuessed = view.guessed.includes(me);
  const describerName = view.describer ? nameOf(view.describer) : '?';

  // Sounds: chime when a turn starts, a pop when someone guesses, and your-turn alert for the describer.
  useMoveSound(view.phase === 'clue' ? `c${view.turnId}` : null, 'turn');
  useMoveSound(view.guessed.length || null, 'capture');
  useTurnAlert(isDescriber && active);

  const ranked = [...view.order, ...view.waiting].sort((a, b) => (view.scores[b] ?? 0) - (view.scores[a] ?? 0));

  return (
    <div className={`er${view.phase === 'over' ? ' over' : ''}`}>
      <header className="er-head">
        <span className="er-round">
          Round {view.round}/{view.rounds}
        </span>
        <span className="er-who">
          {view.phase === 'over' ? 'Game over' : isDescriber ? 'You’re describing' : `${describerName} is describing`}
        </span>
        {view.phase === 'clue' && <Clock deadline={view.deadline} total={view.turnMs} />}
      </header>
      {waiting && <p className="er-note">You joined mid-turn — you’ll play from the next turn.</p>}
      {!seated && !waiting && view.phase !== 'over' && <p className="er-note">You’re watching this game.</p>}

      <div className="er-body">
        <main className="er-main">
          <Stage view={view} me={me} isDescriber={isDescriber} describerName={describerName} nameOf={nameOf} />
          {isDescriber && active && <Builder key={view.turnId} view={view} send={send} />}
          {isDescriber && active && (
            <div className="er-main-feed">
              <Feed view={view} me={me} nameOf={nameOf} colorOf={colorOf} />
            </div>
          )}
          {!isDescriber && view.phase !== 'over' && (
            <GuessPanel view={view} me={me} seated={seated} hasGuessed={hasGuessed} send={send} nameOf={nameOf} colorOf={colorOf} />
          )}
        </main>
        <aside className="er-side">
          <ol className="er-scores" aria-label="Scores">
            {ranked.map((id) => {
              const pts = view.turnPoints[id];
              return (
                <li key={id} className={`er-score${id === me ? ' me' : ''}${view.guessed.includes(id) && active ? ' got' : ''}`} style={{ ['--pc' as string]: colorOf(id) }}>
                  <span className="er-dot" aria-hidden />
                  <span className="er-score-name">
                    {nameOf(id)}
                    {id === me && <span className="er-muted"> (you)</span>}
                  </span>
                  {id === view.describer && active && (
                    <span className="er-badge" title="Describing" aria-label="describing">
                      🎬
                    </span>
                  )}
                  {view.guessed.includes(id) && active && (
                    <span className="er-badge er-check" title="Guessed it" aria-label="guessed it">
                      ✓
                    </span>
                  )}
                  {view.waiting.includes(id) && <span className="er-muted er-small">next turn</span>}
                  {view.phase === 'reveal' && pts ? <span className="er-plus">+{pts}</span> : null}
                  <span className="er-score-pts">{view.scores[id] ?? 0}</span>
                </li>
              );
            })}
          </ol>
          {isDescriber && active && <Feed view={view} me={me} nameOf={nameOf} colorOf={colorOf} />}
        </aside>
      </div>
    </div>
  );
}

function Stage({
  view,
  me,
  isDescriber,
  describerName,
  nameOf,
}: {
  view: EmojiRiddleView;
  me: string;
  isDescriber: boolean;
  describerName: string;
  nameOf: (id: string) => string;
}) {
  const readyLeft = useCountdown(view.phase === 'ready' ? view.deadline : null);
  if (view.phase === 'over') {
    const ranked = [...view.order].sort((a, b) => (view.scores[b] ?? 0) - (view.scores[a] ?? 0));
    const best = view.scores[ranked[0]] ?? 0;
    return (
      <div className="er-card er-final">
        <span className="er-label">Final scores</span>
        <ol className="er-final-list">
          {ranked.map((id) => (
            <li key={id} className={(view.scores[id] ?? 0) === best ? 'top' : ''}>
              <span>
                {(view.scores[id] ?? 0) === best ? '🏆 ' : ''}
                {nameOf(id)}
                {id === me ? ' (you)' : ''}
              </span>
              <strong>{view.scores[id] ?? 0}</strong>
            </li>
          ))}
        </ol>
        {view.phrase && (
          <span className="er-muted">
            Last phrase: <strong className="er-answer">{view.phrase}</strong>
          </span>
        )}
      </div>
    );
  }
  if (view.phase === 'ready') {
    const secs = readyLeft == null ? '' : Math.max(1, Math.ceil(readyLeft / 1000));
    return (
      <div className="er-card er-ready" aria-live="polite">
        {isDescriber ? (
          <>
            <span className="er-label">Your phrase</span>
            <strong className="er-answer er-answer-lg">{view.phrase}</strong>
            <span className="er-muted">Start picking emojis — guessing opens in {secs}…</span>
          </>
        ) : (
          <>
            <span className="er-label">Next up · {view.phraseCategory}</span>
            <strong className="er-answer-lg">{describerName}</strong>
            <span className="er-muted">is getting a phrase… {secs}</span>
          </>
        )}
        {view.clue.length > 0 && isDescriber && <ClueRow clue={view.clue} />}
        <div className="er-ready-bar" aria-hidden>
          <span style={{ width: `${Math.max(0, Math.min(1, (readyLeft ?? 0) / ER_READY_MS)) * 100}%` }} />
        </div>
      </div>
    );
  }
  const earned = Object.entries(view.turnPoints)
    .filter(([, p]) => p > 0)
    .sort((a, b) => b[1] - a[1]);
  return (
    <div className="er-card er-stage">
      {view.phraseCategory && <span className="er-cat">{view.phraseCategory}</span>}
      <ClueRow clue={view.clue} big />
      <div className="er-answer-line" aria-live="polite">
        {view.phase === 'reveal' ? (
          <span>
            It was <strong className="er-answer">{view.phrase}</strong>
          </span>
        ) : view.phrase ? (
          <span>
            {isDescriber ? 'Your phrase: ' : 'You got it: '}
            <strong className="er-answer">{view.phrase}</strong>
          </span>
        ) : view.hint ? (
          <Hint hint={view.hint} />
        ) : (
          <span className="er-muted">Hints appear as time runs down</span>
        )}
      </div>
      {view.phase === 'reveal' && (
        <div className="er-reveal">
          <span className="er-muted">
            {view.endReason === 'all' ? 'Everyone got it!' : view.endReason === 'left' ? `${describerName} left the game` : view.guessed.length ? 'Time’s up!' : 'Time’s up — nobody got it'}
          </span>
          {earned.length > 0 && (
            <ul className="er-earned">
              {earned.map(([id, p]) => (
                <li key={id}>
                  {nameOf(id)} <span className="er-plus">+{p}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function Builder({ view, send }: { view: EmojiRiddleView; send: GameProps<EmojiRiddleView>['send'] }) {
  const [clue, setClue] = useState<string[]>(view.clue);
  const [tab, setTab] = useState(PALETTE[0].id);
  // A new phrase (skip) clears the clue on the server: follow it.
  const phrase = useRef(view.phrase);
  useEffect(() => {
    if (phrase.current === view.phrase) return;
    phrase.current = view.phrase;
    setClue([]);
  }, [view.phrase]);

  const update = (next: string[]) => {
    setClue(next);
    void send({ t: 'clue', clue: next });
  };
  const add = (e: string) => {
    if (clue.length >= ER_MAX_CLUE) return;
    play('click');
    update([...clue, e]);
  };
  const current = PALETTE.find((t) => t.id === tab) ?? PALETTE[0];
  return (
    <div className="er-builder">
      <div className="er-tools">
        <span className="er-muted er-small">
          {clue.length}/{ER_MAX_CLUE}
        </span>
        <button type="button" className="btn btn-ghost er-tool" onClick={() => update(clue.slice(0, -1))} disabled={!clue.length} aria-label="Remove last emoji">
          ⌫
        </button>
        <button type="button" className="btn btn-ghost er-tool" onClick={() => update([])} disabled={!clue.length}>
          Clear
        </button>
        <button type="button" className="btn btn-ghost er-tool" onClick={() => send({ t: 'skip' })} disabled={!view.canSkip} title="Swap for a different phrase (once per turn)">
          New phrase
        </button>
      </div>
      <div className="er-tabs" role="tablist" aria-label="Emoji groups">
        {PALETTE.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={t.id === tab} aria-label={t.label} title={t.label} className={`er-tab${t.id === tab ? ' on' : ''}`} onClick={() => setTab(t.id)}>
            {t.icon}
          </button>
        ))}
      </div>
      <div className="er-palette" role="tabpanel" aria-label={current.label}>
        {current.emojis.map((e) => (
          <button key={e} type="button" className={`er-pick${e === GAP ? ' gap' : ''}`} onClick={() => add(e)} aria-label={e === GAP ? 'Word gap' : `Add ${e}`} disabled={clue.length >= ER_MAX_CLUE}>
            {e === GAP ? '␣' : e}
          </button>
        ))}
      </div>
    </div>
  );
}

function GuessPanel({
  view,
  me,
  seated,
  hasGuessed,
  send,
  nameOf,
  colorOf,
}: {
  view: EmojiRiddleView;
  me: string;
  seated: boolean;
  hasGuessed: boolean;
  send: GameProps<EmojiRiddleView>['send'];
  nameOf: (id: string) => string;
  colorOf: (id: string) => string;
}) {
  const [text, setText] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const canGuess = seated && view.phase === 'clue' && !hasGuessed;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t || !canGuess) return;
    setText('');
    await send({ t: 'guess', text: t });
    inputRef.current?.focus();
  };
  return (
    <div className="er-guess-panel">
      <form className="er-guess" onSubmit={submit}>
        <input
          ref={inputRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={ER_MAX_GUESS}
          disabled={!canGuess}
          placeholder={!seated ? 'Watching' : hasGuessed && view.phase === 'clue' ? 'You got it! 🎉' : view.phase === 'clue' ? 'Type your guess…' : 'Get ready…'}
          aria-label="Your guess"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          enterKeyHint="send"
        />
        <button className="btn btn-primary" type="submit" disabled={!canGuess || !text.trim()}>
          Guess
        </button>
      </form>
      <Feed view={view} me={me} nameOf={nameOf} colorOf={colorOf} />
    </div>
  );
}

function Feed({ view, me, nameOf, colorOf }: { view: EmojiRiddleView; me: string; nameOf: (id: string) => string; colorOf: (id: string) => string }) {
  const ref = useRef<HTMLOListElement>(null);
  const last = view.feed[view.feed.length - 1]?.id;
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [last]);
  return (
    <ol className="er-feed" ref={ref} aria-label="Guesses" aria-live="polite">
      {view.feed.map((e) => (
        <FeedLine key={e.id} e={e} me={me} nameOf={nameOf} colorOf={colorOf} />
      ))}
    </ol>
  );
}

function FeedLine({ e, me, nameOf, colorOf }: { e: FeedEntry; me: string; nameOf: (id: string) => string; colorOf: (id: string) => string }) {
  const who = (id: string) => (
    <strong className="er-feed-who" style={{ color: colorOf(id) }}>
      {id === me ? 'You' : nameOf(id)}
    </strong>
  );
  switch (e.kind) {
    case 'guess':
      return (
        <li className="er-line">
          {who(e.by)} <span>{e.text}</span>
        </li>
      );
    case 'close':
      return (
        <li className="er-line er-close">
          “{e.text}” is close!
        </li>
      );
    case 'correct':
      return (
        <li className="er-line er-correct">
          ✓ {who(e.by)} got it! +{e.points}
        </li>
      );
    case 'hint':
      return <li className="er-line er-sys">💡 Hint: {e.level === 1 ? 'word lengths' : 'first letters'} revealed</li>;
    case 'turn':
      return (
        <li className="er-line er-sys">
          🎬 {who(e.by)} {e.by === me ? 'are' : 'is'} describing
        </li>
      );
    case 'phrase':
      return (
        <li className="er-line er-sys">
          It was <strong>{e.phrase}</strong>
        </li>
      );
  }
}

export const EmojiRiddle = EmojiRiddleGame;
