import { useEffect, useState } from 'react';
import { passTarget, sortHearts, trickWinner, type HeartsView, type PassDir } from '../../../shared/games/hearts.ts';
import { cardLabel, type Card } from '../../../shared/games/cards.ts';
import type { GameProps } from './types.ts';
import { useCountdown, useMoveSound, useTurnAlert } from './common.tsx';
import { CardHand, CardRow, HandCount, PlayingCard } from './cards/Cards.tsx';
import { Prompt, Seat } from './cards/Table.tsx';
import './hearts.css';

const DIR_TEXT: Record<PassDir, string> = { left: 'to the left', right: 'to the right', across: 'across', hold: 'no pass (hold)' };
const DIR_ARROW: Record<PassDir, string> = { left: '←', right: '→', across: '↑', hold: '•' };

function Secs({ deadline }: { deadline: number | null }) {
  const left = useCountdown(deadline);
  return left == null ? null : <span className="hr-secs">{Math.ceil(left / 1000)}s</span>;
}

/** Compass slot for a seat relative to the viewer (you at the bottom, then clockwise). */
function slotOf(rel: number, n: number): 'bottom' | 'left' | 'top' | 'right' {
  if (rel === 0) return 'bottom';
  if (n === 3) return rel === 1 ? 'left' : 'right';
  return (['bottom', 'left', 'top', 'right'] as const)[rel];
}

export function Hearts({ view, room, me, send, nameOf }: GameProps<HeartsView>) {
  const n = view.players.length;
  const seat = view.players.indexOf(me);
  const seated = seat >= 0 && !!view.cards;
  const base = Math.max(0, seat);
  const over = view.phase === 'over' || room.status === 'ended';
  const playing = view.phase === 'play' && !over;
  const myTurn = seated && playing && !view.paused && view.turn === seat;
  const name = (i: number) => (i === seat ? 'You' : nameOf(view.players[i]));
  const color = (i: number) => room.players.find((p) => p.id === view.players[i])?.color;
  const hand = view.cards ?? [];

  const [sel, setSel] = useState<Card[]>([]);
  const passing = view.phase === 'pass' && seated && !view.myPass;
  useEffect(() => setSel([]), [view.phase, view.hand, myTurn]);
  const selected = sel.filter((c) => hand.includes(c));

  useMoveSound(view.seq, view.phase === 'play' ? (view.trick.length === n ? 'capture' : 'move') : 'click');
  useTurnAlert(myTurn || passing);

  const act = async (a: unknown) => {
    const r = await send(a);
    if (r.ok) setSel([]);
  };

  const toggle = (c: Card) => {
    if (passing) {
      setSel((s) => (s.includes(c) ? s.filter((x) => x !== c) : [...s, c].slice(-3)));
      return;
    }
    if (!myTurn) return;
    if (selected.includes(c)) act({ type: 'play', card: c });
    else setSel([c]);
  };

  const passTo = seated && view.passDir !== 'hold' ? passTarget(view.passDir, seat, n) : -1;
  const done = view.trick.length === n;
  const winner = done ? trickWinner(view.trick) : -1;

  let prompt: string;
  if (over) prompt = 'Game over';
  else if (view.phase === 'handEnd') prompt = `Hand ${view.hand} done`;
  else if (view.phase === 'pass')
    prompt = !seated ? 'Players are choosing cards to pass' : view.myPass ? 'Waiting for the others to pass…' : `Pick 3 cards to pass to ${name(passTo)}`;
  else if (view.paused) prompt = `${name(winner)} ${winner === seat ? 'take' : 'takes'} the trick`;
  else if (!myTurn) prompt = `${name(view.turn)}’s turn`;
  else if (view.tricksPlayed === 0 && view.trick.length === 0) prompt = 'Lead the 2♣';
  else if (view.trick.length === 0) prompt = view.heartsBroken ? 'Your lead' : 'Your lead — hearts aren’t broken yet';
  else prompt = view.legal.length && view.legal.every((c) => c[1] === view.trick[0].card[1]) ? 'Follow suit' : 'You can’t follow — play anything allowed';
  if (myTurn && selected.length) prompt = `Tap ${cardLabel(selected[0])} again or press Play`;

  const tagFor = (i: number) => {
    if (view.phase === 'pass') return view.passed[i] ? 'passed ✓' : 'choosing';
    if (playing && !view.paused && view.turn === i) return 'to play';
    if (view.phase === 'handEnd') return view.ready[i] ? 'ready' : undefined;
    return undefined;
  };

  const trickBySeat = new Map(view.trick.map((p) => [p.by, p.card]));
  const showScores = view.phase === 'handEnd' || over;

  return (
    <div className="ct hr">
      <div className="hr-head">
        <span className="hr-info">
          Hand <strong>{Math.max(1, view.hand)}</strong> · {DIR_ARROW[view.passDir]} {view.passDir === 'hold' ? 'hold' : `pass ${view.passDir}`} · to{' '}
          <strong>{view.target}</strong>
        </span>
        <span className="hr-scores">
          {view.players.map((id, i) => (
            <span key={id} className="hr-score" style={{ ['--pc' as string]: color(i) }}>
              <span className="hr-dot" />
              {name(i)} <b>{view.scores[i]}</b>
            </span>
          ))}
        </span>
      </div>

      <div className="ct-seats">
        {view.players.map((id, i) =>
          i === seat ? null : (
            <Seat key={id} room={room} id={id} active={(playing && !view.paused && view.turn === i) || (view.phase === 'pass' && !view.passed[i])} tag={tagFor(i)}>
              <span className="hr-pts" title="Points taken this hand">♥ {view.points[i]}</span>
              {!showScores && <HandCount count={view.handCounts[i]} />}
            </Seat>
          ),
        )}
      </div>

      <div className={`ct-felt hr-felt${showScores ? ' scores' : ''}`}>
        {showScores ? (
          <ScoreTable view={view} name={name} color={color} seat={seat} />
        ) : view.phase === 'pass' ? (
          <div className="hr-pass">
            <div className="hr-pass-title">
              Pass 3 cards {DIR_TEXT[view.passDir]} {DIR_ARROW[view.passDir]}
            </div>
            <div className="hr-pass-who">
              {view.players.map((id, i) => (
                <span key={id} className={`hr-pass-chip${view.passed[i] ? ' done' : ''}`}>
                  {name(i)} {view.passed[i] ? '✓' : '…'}
                </span>
              ))}
            </div>
            {view.myPass && (
              <div className="hr-pass-mine">
                You pass to {name(passTo)}: <CardRow cards={sortHearts(view.myPass)} size="sm" overlap={false} />
              </div>
            )}
          </div>
        ) : (
          <div className={`hr-trick hr-n${n}`} aria-label="Current trick">
            {view.players.map((id, i) => {
              const slot = slotOf((i - base + n) % n, n);
              const card = trickBySeat.get(i);
              const lead = view.trick[0]?.by === i;
              return (
                <div key={id} className={`hr-slot hr-${slot}${winner === i ? ' win' : ''}${view.turn === i && !view.paused ? ' turn' : ''}`} style={{ ['--pc' as string]: color(i) }}>
                  {card ? <PlayingCard card={card} size="md" fresh={view.trick[view.trick.length - 1]?.by === i} /> : <span className="hr-empty" aria-hidden />}
                  <span className="hr-by">
                    {name(i)}
                    {lead && <span className="hr-lead"> · led</span>}
                  </span>
                </div>
              );
            })}
            <div className="hr-center">
              <span className={`hr-broken${view.heartsBroken ? ' on' : ''}`} title={view.heartsBroken ? 'Hearts are broken' : 'Hearts not broken yet'}>
                ♥
              </span>
              <span className="hr-center-txt">{view.heartsBroken ? 'broken' : 'not broken'}</span>
              <span className="hr-center-txt">Trick {Math.min(view.tricksPlayed + 1, Math.floor(52 / n))}</span>
            </div>
          </div>
        )}
      </div>

      {showScores && !over && (
        <div className="ct-actions">
          {seated && (
            <button className="btn btn-primary btn-lg" disabled={view.ready[seat]} onClick={() => act({ type: 'ready' })}>
              {view.ready[seat] ? 'Waiting for others…' : 'Next hand'}
            </button>
          )}
          <span className="hr-next">
            Next hand in <Secs deadline={view.deadline} />
          </span>
        </div>
      )}

      <div className="ct-spacer" />

      {seated && !over && view.phase !== 'handEnd' && (
        <div className={`ct-mine hr-mine${myTurn || passing ? ' turn' : ''}`}>
          <div className="ct-mine-head">
            <span className="ct-label">
              Your hand · {hand.length} · ♥ {view.points[seat]} this hand
            </span>
            {view.myReceived.length > 0 && (
              <span className="ct-label hr-got">
                Got {view.myReceived.map(cardLabel).join(' ')}
              </span>
            )}
          </div>
          <Prompt mine={myTurn || passing}>{prompt}</Prompt>
          <CardHand
            cards={hand}
            selected={passing ? selected : myTurn ? selected : view.myPass ?? []}
            onToggle={passing || myTurn ? toggle : undefined}
            playable={myTurn ? (c) => view.legal.includes(c) : undefined}
            fresh={view.myReceived}
          />
          {passing && (
            <div className="ct-actions">
              <button className="btn btn-primary btn-lg" disabled={selected.length !== 3} onClick={() => act({ type: 'pass', cards: selected })}>
                {selected.length === 3 ? `Pass ${selected.map(cardLabel).join(' ')} to ${name(passTo)}` : `Pick ${3 - selected.length} more`}
              </button>
            </div>
          )}
          {myTurn && (
            <div className="ct-actions">
              <button className="btn btn-primary btn-lg" disabled={selected.length !== 1} onClick={() => act({ type: 'play', card: selected[0] })}>
                Play{selected.length ? ` ${cardLabel(selected[0])}` : ''}
              </button>
            </div>
          )}
        </div>
      )}
      {(!seated || view.phase === 'handEnd') && !over && <Prompt>{prompt}</Prompt>}
    </div>
  );
}

function ScoreTable({ view, name, color, seat }: { view: HeartsView; name: (i: number) => string; color: (i: number) => string | undefined; seat: number }) {
  const low = Math.min(...view.scores);
  return (
    <div className="hr-table-wrap">
      <table className="hr-table">
        <thead>
          <tr>
            <th scope="col">Hand</th>
            {view.players.map((id, i) => (
              <th key={id} scope="col" className={i === seat ? 'me' : ''} style={{ ['--pc' as string]: color(i) }}>
                <span className="hr-dot" /> {name(i)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {view.history.map((h, k) => (
            <tr key={k} className={k === view.history.length - 1 ? 'last' : ''}>
              <th scope="row">{k + 1}</th>
              {h.scored.map((p, i) => (
                <td key={i} className={h.moon === i ? 'moon' : ''}>
                  {h.moon === i ? '🌙 0' : p > 0 ? `+${p}` : '0'}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Total</th>
            {view.scores.map((p, i) => (
              <td key={i} className={p === low ? 'best' : ''}>
                {p}
              </td>
            ))}
          </tr>
        </tfoot>
      </table>
      {view.history.length > 0 && view.history[view.history.length - 1].moon != null && (
        <div className="hr-moon">🌙 {name(view.history[view.history.length - 1].moon!)} shot the moon!</div>
      )}
    </div>
  );
}
