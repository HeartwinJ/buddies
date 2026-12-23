import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { CardView, Clue, CodewordsView } from '../../../../shared/games/codewords.ts';
import type { GameProps } from '../types.ts';
import { canManage } from '../../../../shared/roles.ts';
import { useTurnAlert } from '../common.tsx';
import { cwsfx } from './sfx.ts';
import './codewords.css';

export const TEAM_NAMES = ['Copper', 'Teal'] as const;
const RESULT_LABEL: Record<Clue['guesses'][number]['result'], string> = { own: 'agent', other: 'their agent', n: 'bystander', x: 'assassin' };

/** What a card's colour class is: from what it turned out to be, or the key you can see. */
const tone = (k: CardView['key'] | CardView['shown']) => (k === null || k === undefined ? '' : `t-${k}`);

function Initial({ name, color }: { name: string; color?: string }) {
  return (
    <span className="cw-chip" style={{ ['--pc' as string]: color }} title={name}>
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

export default function CodewordsGame({ view, room, me, send, nameOf }: GameProps<CodewordsView>) {
  const colorOf = (id: string) => room.players.find((p) => p.id === id)?.color;
  const isHost = canManage(room, me);
  const coop = view.mode === 'coop';
  const { you } = view;
  useTurnAlert(you.canClue || you.canGuess);

  // Sounds and the short "what was that card" sting, on each new clue / guess.
  const lastClue = view.clues[view.clues.length - 1];
  const guessKey = `${view.clues.length}:${lastClue?.guesses.length ?? 0}`;
  const prev = useRef(guessKey);
  const [sting, setSting] = useState<{ key: string; text: string; kind: string } | null>(null);
  useEffect(() => {
    const was = prev.current;
    prev.current = guessKey;
    if (was === guessKey) return;
    const [wasClues, wasGuesses] = was.split(':').map(Number);
    if (view.clues.length > wasClues) {
      cwsfx.clue();
      return;
    }
    const g = lastClue?.guesses[lastClue.guesses.length - 1];
    if (g && lastClue.guesses.length > wasGuesses) {
      cwsfx.flip();
      if (g.result === 'own') cwsfx.good();
      else if (g.result === 'x') cwsfx.assassin();
      else cwsfx.bad();
      if (g.result !== 'own') {
        const text = g.result === 'x' ? 'Assassin!' : g.result === 'n' || coop ? 'A bystander' : `${TEAM_NAMES[(1 - lastClue.team) as 0 | 1]}’s agent`;
        setSting({ key: guessKey, text, kind: g.result });
        const t = setTimeout(() => setSting(null), 1800);
        return () => clearTimeout(t);
      }
    }
    // Only a new clue or guess triggers this (other view updates must not cancel the sting's timer).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guessKey]);

  if (view.phase === 'setup') return <Setup view={view} me={me} isHost={isHost} send={send} nameOf={nameOf} colorOf={colorOf} />;

  const marksOn = new Map<number, string[]>();
  for (const [p, c] of Object.entries(view.marks)) marksOn.set(c, [...(marksOn.get(c) ?? []), p]);
  const myMark = view.marks[me];
  const playing = !view.over && view.phase !== 'over';
  const giver = view.givers[view.turn];
  const guessingTeam = (coop ? 1 - view.turn : view.turn) as 0 | 1;
  const clueNow = view.phase === 'guess' ? lastClue : null;

  const guessable = (c: CardView, i: number) =>
    you.canGuess && c.shown === null && !(coop && c.bystander?.[view.turn]) && i >= 0;
  const tap = (c: CardView, i: number) => {
    if (!guessable(c, i)) return;
    if (myMark === i) void send({ type: 'guess', cell: i });
    else {
      cwsfx.mark();
      void send({ type: 'mark', cell: i });
    }
  };

  // The status line above the grid.
  let status: string;
  if (view.over) status = '';
  else if (view.phase === 'clue')
    status = you.canClue
      ? `Your turn to give a clue${coop ? ` — the ${TEAM_NAMES[guessingTeam]} side guesses` : ''}`
      : `${nameOf(giver!)} is thinking of a clue${coop ? '' : ` for ${TEAM_NAMES[view.turn]}`}…`;
  else if (you.canGuess) status = myMark !== undefined ? 'Tap your marked card again to turn it over' : 'Tap a card to mark it, tap again to turn it over';
  else status = coop ? `The ${TEAM_NAMES[guessingTeam]} side is guessing` : `${TEAM_NAMES[view.turn]} is guessing`;

  let guessNote = '';
  if (clueNow) {
    if (coop) guessNote = 'Keep going while you’re right';
    else guessNote = clueNow.count === 0 ? 'No limit' : `${view.guessesLeft} guess${view.guessesLeft === 1 ? '' : 'es'} left`;
  }

  return (
    <div className={`cw${coop ? ' coop' : ''}`}>
      <div className="cw-layout">
        <div className="cw-main">
          <div className="cw-score" role="group" aria-label="Score">
            {coop ? (
              <>
                <span className="cw-pill t-a">
                  <b>{view.left[0]}</b> of {view.left[1]} agents to find
                </span>
                <span className={`cw-pill${(view.turnsLeft ?? 0) <= 2 ? ' warn' : ''}`}>
                  <b>{view.turnsLeft}</b> clue{view.turnsLeft === 1 ? '' : 's'} left
                </span>
              </>
            ) : (
              ([0, 1] as const).map((t) => (
                <span key={t} className={`cw-pill t-${t}${playing && view.turn === t ? ' active' : ''}`}>
                  {TEAM_NAMES[t]} <b>{view.left[t]}</b>
                  {you.team === t && <span className="cw-you"> · you{you.giver ? ' (clues)' : ''}</span>}
                </span>
              ))
            )}
          </div>

          <div className="cw-banner" aria-live="polite">
            {clueNow ? (
              <div key={view.clues.length} className={`cw-clue t-${coop ? 'a' : clueNow.team}`}>
                <span className="cw-clue-word">{clueNow.word}</span>
                <span className="cw-clue-n">{clueNow.count === 0 ? '∞' : clueNow.count}</span>
                <span className="cw-clue-meta">
                  {nameOf(clueNow.by)} · {guessNote}
                </span>
              </div>
            ) : null}
            {status && <div className={`cw-status${you.canClue || you.canGuess ? ' mine' : ''}`}>{status}</div>}
          </div>

          <div className="cw-grid" role="group" aria-label="Cards">
            {view.cards.map((c, i) => {
              const who = marksOn.get(i) ?? [];
              const can = guessable(c, i);
              const known = c.shown === null ? c.key : undefined;
              const label = `${c.word}${c.shown !== null ? `, ${c.shown === 'a' ? 'agent' : c.shown === 'n' ? 'bystander' : c.shown === 'x' ? 'assassin' : `${TEAM_NAMES[c.shown as 0 | 1]} agent`}` : ''}${myMark === i ? ', marked' : ''}`;
              return (
                <button
                  key={`${i}-${c.shown ?? 'h'}`}
                  className={`cw-card ${c.shown !== null ? `shown ${tone(c.shown)}` : known !== undefined ? `keyed ${tone(known)}` : ''}${can ? ' can' : ''}${myMark === i ? ' marked' : ''}${view.over && c.shown === null ? ' late' : ''}`}
                  onClick={() => tap(c, i)}
                  disabled={!can}
                  aria-label={label}
                >
                  <span className="cw-word">{c.word}</span>
                  {c.shown === 'x' || (c.shown === null && known === 'x') ? <span className="cw-skull" aria-hidden>☠</span> : null}
                  {coop && c.bystander && (c.bystander[0] || c.bystander[1]) && (
                    <span className="cw-by" aria-hidden>
                      {c.bystander.map((b, s) => (b ? <span key={s} className={`t-${s}`} title={`Bystander for the ${TEAM_NAMES[s]} key`} /> : null))}
                    </span>
                  )}
                  {c.key2 && c.key2 !== 'n' && <span className={`cw-key2 t-${c.key2}`} title={`Other key: ${c.key2 === 'a' ? 'agent' : 'assassin'}`} />}
                  {who.length > 0 && (
                    <span className="cw-marks">
                      {who.map((p) => (
                        <Initial key={p} name={nameOf(p)} color={colorOf(p)} />
                      ))}
                    </span>
                  )}
                </button>
              );
            })}
            {sting && (
              <div key={sting.key} className={`cw-sting k-${sting.kind}`} role="status">
                {sting.text}
              </div>
            )}
          </div>

          {you.canClue && <ClueForm send={send} />}
          {you.canGuess && (
            <div className="cw-actions">
              {myMark !== undefined && (
                <button className="btn btn-primary" onClick={() => void send({ type: 'guess', cell: myMark })}>
                  Turn over “{view.cards[myMark].word}”
                </button>
              )}
              <button className="btn" onClick={() => void send({ type: 'pass' })} disabled={!lastClue?.guesses.length}>
                End guessing
              </button>
            </div>
          )}
        </div>

        <aside className="cw-side">
          <Teams view={view} me={me} nameOf={nameOf} colorOf={colorOf} />
          <ClueLog view={view} nameOf={nameOf} />
        </aside>
      </div>
    </div>
  );
}

function ClueForm({ send }: { send: GameProps<CodewordsView>['send'] }) {
  const [word, setWord] = useState('');
  const [count, setCount] = useState(1);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!word.trim()) return;
    const r = await send({ type: 'clue', word: word.trim(), count });
    if (r.ok) setWord('');
  };
  return (
    <form className="cw-form" onSubmit={submit} aria-label="Give a clue">
      <input
        className="cw-input"
        value={word}
        onChange={(e) => setWord(e.target.value.replace(/\s/g, ''))}
        placeholder="One-word clue"
        maxLength={24}
        aria-label="Clue word"
        autoComplete="off"
        autoFocus
      />
      <div className="cw-counts" role="radiogroup" aria-label="How many cards">
        {[1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((n) => (
          <button
            type="button"
            key={n}
            role="radio"
            aria-checked={count === n}
            aria-label={n === 0 ? 'No limit' : String(n)}
            className={`cw-count${count === n ? ' on' : ''}`}
            onClick={() => setCount(n)}
          >
            {n === 0 ? '∞' : n}
          </button>
        ))}
      </div>
      <button className="btn btn-primary" type="submit" disabled={!word.trim()}>
        Give clue
      </button>
    </form>
  );
}

interface SideProps {
  view: CodewordsView;
  me: string;
  nameOf: (id: string) => string;
  colorOf: (id: string) => string | undefined;
}

/** The two teams with their members; the clue-giver is marked. */
function Teams({ view, me, nameOf, colorOf }: SideProps) {
  const coop = view.mode === 'coop';
  return (
    <div className="cw-teams">
      {([0, 1] as const).map((t) => (
        <div key={t} className={`cw-team t-${t}`} role="list" aria-label={`${TEAM_NAMES[t]}${coop ? ' side' : ''}`}>
          <div className="cw-team-name">
            {TEAM_NAMES[t]}
            {coop ? ' side' : ''}
          </div>
          {view.players
            .filter((p) => view.team[p] === t)
            .map((p) => (
              <div key={p} role="listitem" className={`cw-member${view.givers[t] === p ? ' giver' : ''}`}>
                <Initial name={nameOf(p)} color={colorOf(p)} />
                <span className="cw-member-name">
                  {nameOf(p)}
                  {p === me && <span className="cw-you"> (you)</span>}
                </span>
                {view.givers[t] === p && <span className="cw-role">{coop ? 'next clue' : 'clues'}</span>}
              </div>
            ))}
        </div>
      ))}
    </div>
  );
}

function ClueLog({ view, nameOf }: { view: CodewordsView; nameOf: (id: string) => string }) {
  if (!view.clues.length) return null;
  const coop = view.mode === 'coop';
  return (
    <div className="cw-log">
      <div className="cw-log-title">Clues</div>
      <ol>
        {[...view.clues].reverse().map((c, k) => (
          <li key={view.clues.length - k} className={`t-${c.team}`}>
            <div className="cw-log-head">
              <b>{c.word}</b> {c.count === 0 ? '∞' : c.count}
              <span className="cw-log-by">{nameOf(c.by)}</span>
            </div>
            {c.guesses.length > 0 && (
              <div className="cw-log-guesses">
                {c.guesses.map((g) => {
                  const shown = g.result === 'own' ? (coop ? 'a' : c.team) : g.result === 'other' ? 1 - c.team : g.result;
                  return (
                    <span key={g.cell} className={`cw-tag t-${shown}`} title={`${nameOf(g.by)}: ${RESULT_LABEL[g.result]}`}>
                      {view.cards[g.cell].word}
                    </span>
                  );
                })}
              </div>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Before the words come out: pick teams and clue-givers; the host starts. */
function Setup({ view, me, isHost, send, nameOf, colorOf }: SideProps & { isHost: boolean; send: GameProps<CodewordsView>['send'] }) {
  const coop = view.mode === 'coop';
  const mine = view.team[me] as 0 | 1 | undefined;
  return (
    <div className="cw cw-setup-wrap">
      <div className="cw-setup">
        <h2 className="cw-setup-title">{coop ? 'Pick your sides' : 'Pick your teams'}</h2>
        <p className="cw-setup-sub">
          {coop
            ? 'Each side sees its own secret key and gives clues to the other side. Find all 15 agents within 9 clues.'
            : 'Each team’s clue-giver sees the secret key and gives one-word clues; everyone else guesses.'}
        </p>
        <Teams view={view} me={me} nameOf={nameOf} colorOf={colorOf} />
        {mine !== undefined && (
          <div className="cw-setup-actions">
            <button className="btn" onClick={() => void send({ type: 'join', team: (1 - mine) as 0 | 1 })}>
              Switch to {TEAM_NAMES[1 - mine]}
            </button>
            {!coop && view.givers[mine] !== me && (
              <button className="btn" onClick={() => void send({ type: 'giver' })}>
                Give the clues for {TEAM_NAMES[mine]}
              </button>
            )}
          </div>
        )}
        <div className="cw-setup-start">
          {isHost ? (
            <button className="btn btn-primary btn-lg" disabled={!!view.notReady} onClick={() => void send({ type: 'start' })}>
              Deal the words
            </button>
          ) : (
            <span className="cw-setup-wait">Waiting for the host to deal the words…</span>
          )}
          {view.notReady && <span className="cw-setup-why">{view.notReady}</span>}
        </div>
      </div>
    </div>
  );
}
