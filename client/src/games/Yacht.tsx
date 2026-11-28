import { Fragment, useEffect, useRef, useState } from 'react';
import {
  BONUS,
  BONUS_AT,
  CATEGORIES,
  CATEGORY_NAMES,
  ROLLS,
  UPPER,
  totals,
  type Category,
  type YachtView,
} from '../../../shared/games/yacht.ts';
import type { GameProps } from './types.ts';
import { useTurnAlert } from './common.tsx';
import { play } from '../sound.ts';
import './yacht.css';

const SHORT: Record<Category, string> = {
  ones: 'Ones',
  twos: 'Twos',
  threes: 'Threes',
  fours: 'Fours',
  fives: 'Fives',
  sixes: 'Sixes',
  threeKind: '3 of a kind',
  fourKind: '4 of a kind',
  fullHouse: 'Full house',
  smallStraight: 'Sm. straight',
  largeStraight: 'Lg. straight',
  yacht: 'Yacht',
  chance: 'Chance',
};

const HINT: Record<Category, string> = {
  ones: 'Sum of all 1s',
  twos: 'Sum of all 2s',
  threes: 'Sum of all 3s',
  fours: 'Sum of all 4s',
  fives: 'Sum of all 5s',
  sixes: 'Sum of all 6s',
  threeKind: 'At least three the same: sum of all dice',
  fourKind: 'At least four the same: sum of all dice',
  fullHouse: 'Three of one number and two of another: 25',
  smallStraight: 'Four in a row (e.g. 2-3-4-5): 30',
  largeStraight: 'Five in a row: 40',
  yacht: 'All five the same: 50',
  chance: 'Any dice: sum of all dice',
};

const PIPS: Record<number, number[]> = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

export function Yacht({ view, room, me, send, nameOf }: GameProps<YachtView>) {
  const mySeat = view.seats.indexOf(me);
  const over = room.status === 'ended' || view.over;
  const myTurn = !over && mySeat === view.turn;
  const canRoll = myTurn && view.rolls < ROLLS;
  const canHold = myTurn && view.rolls > 0 && view.rolls < ROLLS;
  const canScore = myTurn && view.rolls > 0;
  const [pending, setPending] = useState(false);
  useTurnAlert(myTurn);
  const colorOf = (seat: number) => room.players.find((p) => p.id === view.seats[seat])?.color ?? 'var(--accent)';
  const who = (seat: number) => (view.seats[seat] === me ? 'You' : nameOf(view.seats[seat]));

  // Which roll each die last tumbled in (held dice keep theirs), so only re-rolled dice animate.
  const mountSeq = useRef(view.rollSeq);
  const seenSeq = useRef(view.rollSeq);
  const rolledAt = useRef<number[]>(view.dice.map(() => view.rollSeq));
  if (seenSeq.current !== view.rollSeq) {
    seenSeq.current = view.rollSeq;
    rolledAt.current = rolledAt.current.map((r, i) => (view.held[i] ? r : view.rollSeq));
  }

  // Sounds: dice on each roll, a snap when someone scores.
  const lastKey = view.last ? `${view.last.seat}:${view.last.category}` : '';
  const prev = useRef({ roll: view.rollSeq, last: lastKey });
  useEffect(() => {
    if (prev.current.roll !== view.rollSeq) play('click');
    else if (prev.current.last !== lastKey) play('snap');
    prev.current = { roll: view.rollSeq, last: lastKey };
  }, [view.rollSeq, lastKey]);

  const act = async (a: unknown) => {
    if (pending) return;
    setPending(true);
    await send(a);
    setPending(false);
  };

  // Space / Enter rolls on your turn (unless typing or on a button).
  useEffect(() => {
    if (!canRoll) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'BUTTON' || el.isContentEditable)) return;
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        void act({ type: 'roll' });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const rolled = view.rolls > 0;
  const tots = view.cards.map((c) => totals(c));
  const best = over ? Math.max(...tots.filter((_, i) => !view.gone[i]).map((t) => t.total)) : null;

  let note: string;
  if (over) note = 'Final scores';
  else if (myTurn) {
    if (!rolled) note = 'Your turn — roll the dice.';
    else if (view.rolls < ROLLS) note = 'Tap dice to hold them, roll again, or pick a box to score.';
    else note = 'No rolls left — pick a box to score.';
  } else note = `${nameOf(view.seats[view.turn])} is ${rolled ? 'rolling' : 'up next'}…`;
  const lastNote =
    view.last &&
    `${who(view.last.seat)} scored ${view.last.score} in ${CATEGORY_NAMES[view.last.category]}${view.last.auto ? ' (time ran out)' : ''}`;

  const row = (k: Category) => (
    <tr key={k} className={view.last?.category === k ? 'ya-lastrow' : ''}>
      <th scope="row" title={HINT[k]}>
        <span className="ya-long">{CATEGORY_NAMES[k]}</span>
        <span className="ya-short">{SHORT[k]}</span>
      </th>
      {view.seats.map((_, s) => {
        const v = view.cards[s][k];
        const fresh = view.last?.seat === s && view.last.category === k;
        if (v !== undefined)
          return (
            <td key={s} className={`ya-val${fresh ? ' fresh' : ''}${v === 0 ? ' zero' : ''}`}>
              {v}
            </td>
          );
        const p = s === view.turn && !over ? view.preview[k] : undefined;
        if (p === undefined) return <td key={s} className="ya-empty" />;
        if (s === mySeat && canScore)
          return (
            <td key={s} className="ya-pick-cell">
              <button
                type="button"
                className={`ya-pick${p === 0 ? ' zero' : ''}`}
                onClick={() => act({ type: 'score', category: k })}
                disabled={pending}
                aria-label={`Score ${p} in ${CATEGORY_NAMES[k]}`}
              >
                {p}
              </button>
            </td>
          );
        return (
          <td key={s} className={`ya-preview${p === 0 ? ' zero' : ''}`}>
            {p}
          </td>
        );
      })}
    </tr>
  );

  return (
    <div className="ya">
      <div className="ya-grid">
        <div className="ya-play">
          <div className="ya-head">
            <span className="chip ya-round">
              Round {view.round} / {CATEGORIES.length}
            </span>
            {!over && (
              <span className="ya-turn" style={{ ['--pc' as string]: colorOf(view.turn) }}>
                <i className="ya-dot" /> {myTurn ? 'Your turn' : `${nameOf(view.seats[view.turn])}’s turn`}
              </span>
            )}
          </div>
          <div className="ya-tray" style={{ ['--pc' as string]: colorOf(view.turn) }}>
            {view.dice.map((d, i) => {
              const held = view.held[i];
              const anim = rolledAt.current[i] !== mountSeq.current && !held && d > 0;
              return (
                <button
                  key={`${i}:${rolledAt.current[i]}`}
                  type="button"
                  className={`ya-die${held ? ' held' : ''}${d === 0 ? ' blank' : ''}${anim ? ' roll' : ''}`}
                  style={{ ['--k' as string]: i }}
                  disabled={!canHold || pending}
                  onClick={() => act({ type: 'hold', index: i })}
                  aria-pressed={held}
                  aria-label={d === 0 ? `Die ${i + 1}: not rolled` : `Die ${i + 1}: ${d}${held ? ', held' : ''}${canHold ? ` — tap to ${held ? 'release' : 'hold'}` : ''}`}
                >
                  <span className="ya-face">
                    {Array.from({ length: 9 }, (_, j) => (
                      <span key={j} className={`ya-pip${d && PIPS[d].includes(j) ? ' on' : ''}`} />
                    ))}
                  </span>
                  {held && <span className="ya-held">Held</span>}
                </button>
              );
            })}
          </div>
          <div className="ya-actions">
            {myTurn && (
              <button type="button" className="btn btn-primary ya-roll" onClick={() => act({ type: 'roll' })} disabled={!canRoll || pending}>
                {rolled ? `Roll again (${ROLLS - view.rolls} left)` : 'Roll'}
              </button>
            )}
            <div className={`ya-rolls${over ? ' ya-hide' : ''}`} aria-label={`${view.rolls} of ${ROLLS} rolls used`}>
              {Array.from({ length: ROLLS }, (_, i) => (
                <span key={i} className={`ya-rollpip${i < view.rolls ? ' used' : ''}`} />
              ))}
            </div>
          </div>
          <p className={`ya-note${myTurn ? ' mine' : ''}`} aria-live="polite">
            {note}
          </p>
          {lastNote && <p className="ya-last">{lastNote}</p>}
        </div>

        <div className="ya-card-wrap">
          <table className="ya-card">
            <thead>
              <tr>
                <th scope="col" className="ya-corner">
                  Scorecard
                </th>
                {view.seats.map((id, s) => (
                  <th
                    key={id}
                    scope="col"
                    className={`ya-player${!over && s === view.turn ? ' active' : ''}${view.gone[s] ? ' gone' : ''}${over && !view.gone[s] && tots[s].total === best ? ' winner' : ''}`}
                    style={{ ['--pc' as string]: colorOf(s) }}
                    title={nameOf(id)}
                  >
                    <i className="ya-dot" />
                    <span className="ya-pname">{id === me ? 'You' : nameOf(id)}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {UPPER.map(row)}
              <tr className="ya-sub">
                <th scope="row" title={`${BONUS_AT}+ in the upper section earns ${BONUS}`}>
                  <span className="ya-long">Bonus ({BONUS_AT}+ → {BONUS})</span>
                  <span className="ya-short">Bonus</span>
                </th>
                {tots.map((t, s) => (
                  <td key={s} className={t.bonus ? 'ya-bonus got' : 'ya-bonus'}>
                    {t.bonus ? `+${t.bonus}` : `${t.upper}/${BONUS_AT}`}
                  </td>
                ))}
              </tr>
              {CATEGORIES.filter((k) => !UPPER.includes(k)).map((k) => (
                <Fragment key={k}>{row(k)}</Fragment>
              ))}
              <tr className="ya-total">
                <th scope="row">Total</th>
                {tots.map((t, s) => (
                  <td key={s}>{t.total}</td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
