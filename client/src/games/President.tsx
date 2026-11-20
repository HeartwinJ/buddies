import { useEffect, useState } from 'react';
import { ROLE_NAME, presValue, presidentPlayError, sortPres, type PresLog, type PresView } from '../../../shared/games/president.ts';
import { cardLabel, rankOf, type Card } from '../../../shared/games/cards.ts';
import type { GameProps } from './types.ts';
import { useCountdown, useMoveSound, useTurnAlert } from './common.tsx';
import { CardHand, CardRow, HandCount } from './cards/Cards.tsx';
import { Prompt, Seat, TableLog } from './cards/Table.tsx';
import './president.css';

const ROLE_ICON = { president: '👑', vice: '🎩', citizen: '', viceScum: '🧹', scum: '🪣' } as const;
const ordinal = (n: number) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;

function logText(e: PresLog, name: (seat: number) => string, me: number) {
  const who = (i: number) => (i === me ? 'You' : name(i));
  switch (e.kind) {
    case 'play':
      return `${who(e.by)} played ${e.cards.map(cardLabel).join(' ')}.`;
    case 'pass':
      return `${who(e.by)} passed.`;
    case 'trick':
      if (e.clear === 'bomb') return `💣 ${who(e.by)} bombed — pile cleared.`;
      if (e.clear === 'two') return `${who(e.by)} cleared the pile with 2s.`;
      return `${who(e.by)} won the trick.`;
    case 'out':
      return `🏁 ${who(e.by)} finished ${ordinal(e.place)}!`;
  }
}

function Secs({ deadline }: { deadline: number | null }) {
  const left = useCountdown(deadline);
  return left == null ? null : <span className="pr-secs">{Math.ceil(left / 1000)}s</span>;
}

export function President({ view, room, me, send, nameOf }: GameProps<PresView>) {
  const seat = view.players.indexOf(me);
  const seated = seat >= 0 && !!view.hand;
  const over = view.phase === 'over' || room.status === 'ended';
  const playing = view.phase === 'play' && !over;
  const myTurn = seated && playing && view.turn === seat;
  const name = (i: number) => nameOf(view.players[i]);
  const hand = view.hand ?? [];
  const top = view.pile[view.pile.length - 1];

  const [sel, setSel] = useState<Card[]>([]);
  const selected = sel.filter((c) => hand.includes(c));
  const swapHigh = view.phase === 'swap' && view.mySwap?.youAre === 'high' && !view.mySwap.fromHigh ? view.mySwap : null;
  useEffect(() => {
    if (!myTurn && !swapHigh) setSel([]);
  }, [myTurn, !!swapHigh]);

  const last = view.log[view.log.length - 1];
  useMoveSound(view.seq, !last ? null : last.kind === 'out' || last.kind === 'trick' ? 'capture' : last.kind === 'pass' ? 'click' : 'move');
  useTurnAlert(myTurn);

  const toggle = (c: Card) => {
    if (swapHigh) {
      setSel((s) => (s.includes(c) ? s.filter((x) => x !== c) : [...s, c].slice(-swapHigh.count)));
      return;
    }
    setSel((s) => {
      if (s.includes(c)) return s.filter((x) => x !== c);
      // One rank at a time; when following, never more than the count to match.
      const same = s.filter((x) => rankOf(x) === rankOf(c));
      const next = [...same, c];
      // With bombs on, all four of a rank may be picked whatever the count to match.
      const bomb = view.rules?.bombs && hand.filter((x) => rankOf(x) === rankOf(c)).length === 4;
      return top ? next.slice(-(bomb ? 4 : top.cards.length)) : next;
    });
  };

  // Ranks you could beat the current play with.
  const counts = new Map<string, number>();
  for (const c of hand) counts.set(rankOf(c), (counts.get(rankOf(c)) ?? 0) + 1);
  const playable = (c: Card) =>
    !top ||
    (!!view.rules?.bombs && counts.get(rankOf(c)) === 4) ||
    ((counts.get(rankOf(c)) ?? 0) >= top.cards.length && presValue(rankOf(c)) > presValue(rankOf(top.cards[0])));
  const canPlay = myTurn && selected.length > 0 && !presidentPlayError(view, selected);
  const anyPlayable = hand.some(playable);

  const act = async (a: unknown) => {
    const r = await send(a);
    if (r.ok) setSel([]);
  };

  let prompt: string;
  if (over) prompt = 'Game over';
  else if (view.phase === 'swap') prompt = swapHigh ? `Pick ${swapHigh.count} card${swapHigh.count > 1 ? 's' : ''} to give to ${name(swapHigh.low)}` : 'Swapping cards…';
  else if (view.phase === 'roundEnd') prompt = `Round ${view.round} done`;
  else if (!myTurn) prompt = `${name(view.turn)}’s turn`;
  else if (!top) prompt = 'Your lead — play any single, pair, triple or four of a kind';
  else if (!anyPlayable) prompt = `You can’t beat ${top.cards.map(cardLabel).join(' ')} — pass`;
  else prompt = `Beat ${top.cards.length === 1 ? 'it' : 'them'} with ${top.cards.length === 1 ? 'a higher card' : `${top.cards.length} of a higher rank`}, or pass`;

  const placeOf = (i: number) => view.finished.indexOf(i);
  const seatTag = (i: number) => {
    const place = placeOf(i);
    if (playing && place >= 0) return `out · ${ordinal(place + 1)}`;
    if (playing && view.passed[i]) return 'passed';
    if (playing && view.turn === i) return 'to play';
    const role = view.roles?.[i];
    return role && role !== 'citizen' ? `${ROLE_ICON[role]} ${ROLE_NAME[role]}` : role ? ROLE_NAME[role] : undefined;
  };

  return (
    <div className="ct pr">
      <div className="pr-head">
        <span className="pr-round">
          Round <strong>{Math.max(1, view.round)}</strong> of {view.rounds}
        </span>
        <span className="pr-scores">
          {view.players.map((id, i) => (
            <span key={id} className="pr-score" style={{ ['--pc' as string]: room.players.find((p) => p.id === id)?.color }}>
              <span className="pr-dot" />
              {i === seat ? 'You' : name(i)} <b>{view.scores[i]}</b>
            </span>
          ))}
        </span>
      </div>

      <div className="ct-seats">
        {view.players.map((id, i) =>
          i === seat ? null : (
            <Seat key={id} room={room} id={id} active={playing && view.turn === i} out={playing && (view.passed[i] || placeOf(i) >= 0)} tag={seatTag(i)}>
              <HandCount count={view.handCounts[i]} />
            </Seat>
          ),
        )}
      </div>

      <div className="ct-felt pr-felt">
        {view.phase === 'roundEnd' || over ? (
          <ol className="pr-standings">
            {view.finished.map((i, place) => (
              <li key={i} className={i === seat ? 'me' : ''}>
                <span className="pr-place">{ordinal(place + 1)}</span>
                <span className="pr-sname">{i === seat ? 'You' : name(i)}</span>
                <span className="pr-role">
                  {view.roles && `${ROLE_ICON[view.roles[i]]} ${ROLE_NAME[view.roles[i]]}`}
                </span>
                <span className="pr-pts">+{view.players.length - 1 - place}</span>
              </li>
            ))}
          </ol>
        ) : view.phase === 'swap' ? (
          <div className="pr-swap">
            <div className="pr-swap-title">
              Card swap <Secs deadline={view.deadline} />
            </div>
            {view.swaps.map((s) => (
              <div key={s.low} className={`pr-swap-row${s.done ? ' done' : ''}`}>
                {name(s.low)} → {name(s.high)}: best {s.count} · {name(s.high)} → {name(s.low)}: {s.done ? 'done ✓' : 'choosing…'}
              </div>
            ))}
            {view.mySwap && (
              <div className="pr-swap-mine">
                {view.mySwap.youAre === 'high' ? 'You got' : 'You gave'} <CardRow cards={view.mySwap.fromLow} size="sm" overlap={false} />
                {view.mySwap.fromHigh && (
                  <>
                    {view.mySwap.youAre === 'high' ? ' and gave back' : ' and got'} <CardRow cards={view.mySwap.fromHigh} size="sm" overlap={false} />
                  </>
                )}
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="pr-trick" aria-label="Current trick">
              {view.pile.length === 0 && <span className="pr-lead">{view.turn === seat ? 'Your lead' : `${name(view.turn)} leads`}</span>}
              {view.pile.slice(-3).map((p, k, arr) => (
                <div key={`${view.pile.length - arr.length + k}`} className={`pr-play${k === arr.length - 1 ? ' top' : ''}`}>
                  <CardRow cards={p.cards} size={k === arr.length - 1 ? 'md' : 'sm'} fresh={k === arr.length - 1} />
                  <span className="pr-by">{p.by === seat ? 'You' : name(p.by)}</span>
                </div>
              ))}
            </div>
            <TableLog lines={view.log.map((e) => ({ key: e.seq, text: logText(e, name, seat) }))} max={3} />
          </>
        )}
      </div>

      {view.phase === 'roundEnd' && !over && (
        <div className="ct-actions">
          {seated && (
            <button className="btn btn-primary btn-lg" disabled={view.ready[seat]} onClick={() => act({ type: 'ready' })}>
              {view.ready[seat] ? 'Waiting for others…' : 'Next round'}
            </button>
          )}
          <span className="pr-next">
            Next round in <Secs deadline={view.deadline} />
          </span>
        </div>
      )}

      <div className="ct-spacer" />

      {seated && !over && view.phase !== 'roundEnd' && (
        <div className="ct-mine">
          <div className="ct-mine-head">
            <span className="ct-label">
              Your hand · {hand.length}
              {view.roles && view.roles[seat] && ` · ${ROLE_ICON[view.roles[seat]]} ${ROLE_NAME[view.roles[seat]]}`}
            </span>
            {placeOf(seat) >= 0 && <span className="ct-label">You finished {ordinal(placeOf(seat) + 1)}</span>}
          </div>
          <Prompt mine={myTurn || !!swapHigh}>{prompt}</Prompt>
          <CardHand
            cards={sortPres(hand)}
            selected={selected}
            onToggle={myTurn || swapHigh ? toggle : undefined}
            playable={myTurn ? playable : undefined}
          />
          {myTurn && (
            <div className="ct-actions">
              <button className="btn btn-primary btn-lg" disabled={!canPlay} onClick={() => act({ type: 'play', cards: selected })}>
                Play{selected.length ? ` ${selected.map(cardLabel).join(' ')}` : ''}
              </button>
              {top && (
                <button className="btn btn-lg" onClick={() => act({ type: 'pass' })}>
                  Pass
                </button>
              )}
            </div>
          )}
          {swapHigh && (
            <div className="ct-actions">
              <button className="btn btn-primary btn-lg" disabled={selected.length !== swapHigh.count} onClick={() => act({ type: 'give', cards: selected })}>
                Give {selected.length ? selected.map(cardLabel).join(' ') : `${swapHigh.count} card${swapHigh.count > 1 ? 's' : ''}`}
              </button>
            </div>
          )}
        </div>
      )}
      {!seated && !over && <Prompt>{prompt}</Prompt>}
    </div>
  );
}
