import { useEffect, useState } from 'react';
import { handPoints, playable, type EightsLog, type EightsView } from '../../../shared/games/crazyeights.ts';
import { SUITS, SUIT_NAME, SUIT_SYMBOL, rankOf, sortBySuit, type Card, type Suit } from '../../../shared/games/cards.ts';
import type { GameProps } from './types.ts';
import { useCountdown, useMoveSound, useTurnAlert } from './common.tsx';
import { CardHand, CardPile, CardRow, HandCount, cardName } from './cards/Cards.tsx';
import { Prompt, Seat, TableLog } from './cards/Table.tsx';
import './crazyeights.css';

const RED: Record<Suit, boolean> = { c: false, d: true, h: true, s: false };

function logText(e: EightsLog, who: (i: number) => string) {
  switch (e.kind) {
    case 'play':
      return e.suit ? `${who(e.by)} played the ${cardName(e.card)} and called ${SUIT_NAME[e.suit]} ${SUIT_SYMBOL[e.suit]}.` : `${who(e.by)} played the ${cardName(e.card)}.`;
    case 'draw':
      return e.card ? `${who(e.by)} drew the ${cardName(e.card)}.` : `${who(e.by)} drew a card.`;
    case 'pass':
      return `${who(e.by)} passed.`;
    case 'reshuffle':
      return `The discard pile was shuffled into a new stock (${e.n} cards).`;
    case 'out':
      return `🏁 ${who(e.by)} played their last card!`;
    case 'blocked':
      return 'Nobody can move — the round is blocked.';
  }
}

function Secs({ deadline }: { deadline: number | null }) {
  const left = useCountdown(deadline);
  return left == null ? null : <span className="ce-secs">{Math.ceil(left / 1000)}s</span>;
}

export function CrazyEights({ view, room, me, send, nameOf }: GameProps<EightsView>) {
  const seat = view.players.indexOf(me);
  const seated = seat >= 0 && !!view.hand;
  const over = view.phase === 'over' || room.status === 'ended';
  const playing = view.phase === 'play' && !over;
  const myTurn = seated && playing && view.turn === seat;
  const name = (i: number) => nameOf(view.players[i]);
  const who = (i: number) => (i === seat ? 'You' : name(i));
  const hand = view.hand ?? [];
  const top = view.discardTop[view.discardTop.length - 1];
  const pile = { discard: view.discardTop, suit: view.suit };
  const canPlay = (c: Card) => playable(pile, c);
  const anyPlay = myTurn && hand.some(canPlay);

  const [eight, setEight] = useState<Card | null>(null);
  useEffect(() => {
    if (!myTurn) setEight(null);
  }, [myTurn]);

  const last = view.log[view.log.length - 1];
  useMoveSound(view.seq, !last ? null : last.kind === 'out' ? 'capture' : last.kind === 'draw' ? 'snap' : last.kind === 'pass' ? 'click' : 'move');
  useTurnAlert(myTurn);

  const recentDraws = view.log.filter((e) => e.seq > view.seq - 4 && e.kind === 'draw' && e.by === seat && e.card).map((e) => (e as { card: Card }).card);

  const play = async (c: Card, suit?: Suit) => {
    const r = await send(suit ? { type: 'play', card: c, suit } : { type: 'play', card: c });
    if (r.ok) setEight(null);
  };
  const tap = (c: Card) => {
    if (!myTurn || !canPlay(c)) return;
    if (rankOf(c) === '8' && hand.length > 1) setEight(eight === c ? null : c);
    else play(c);
  };

  const suitChanged = top && rankOf(top) === '8';
  let prompt: string;
  if (over) prompt = 'Game over';
  else if (view.phase === 'roundEnd') prompt = `Round ${view.round} done`;
  else if (!myTurn) prompt = `${name(view.turn)}’s turn`;
  else if (eight) prompt = 'Name the suit to follow';
  else if (anyPlay) prompt = `Your turn — play a ${SUIT_NAME[view.suit]} card${suitChanged ? '' : ` or a ${rankOf(top) === 'T' ? '10' : rankOf(top)}`}, or an 8`;
  else if (view.can?.draw) prompt = view.rules.draw === 'one' && view.drawn === 0 ? 'Nothing to play — draw a card' : 'Nothing to play — keep drawing';
  else prompt = 'Nothing to play — pass';

  const multi = view.rules.target > 0;
  const lr = view.last;
  const showResult = !!lr && (view.phase === 'roundEnd' || view.phase === 'over');

  return (
    <div className="ct ce">
      {multi && (
        <div className="ce-head">
          <span className="ce-round">
            Round <strong>{view.round}</strong> · first to {view.rules.target}
          </span>
          <span className="ce-scores">
            {view.players.map((id, i) => (
              <span key={id} className="ce-score" style={{ ['--pc' as string]: room.players.find((p) => p.id === id)?.color }}>
                <span className="ce-dot" />
                {i === seat ? 'You' : name(i)} <b>{view.scores[i]}</b>
              </span>
            ))}
          </span>
        </div>
      )}

      <div className="ct-seats">
        {view.players.map((id, i) =>
          i === seat ? null : (
            <Seat key={id} room={room} id={id} active={playing && view.turn === i} tag={playing && view.turn === i ? 'to play' : view.handCounts[i] === 1 && playing ? 'last card!' : undefined}>
              <HandCount count={view.handCounts[i]} />
            </Seat>
          ),
        )}
      </div>

      <div className="ct-felt ce-felt">
        {showResult && lr ? (
          <div className="ce-result">
            <div className="ce-result-title">
              {lr.winner == null ? 'Blocked — tied for the lowest hand. Nobody scores.' : `${who(lr.winner)} ${lr.winner === seat ? 'win' : 'wins'} the round${lr.blocked ? ' (lowest hand)' : ''}${multi ? ` · +${lr.points}` : ''}`}
            </div>
            <ul className="ce-hands">
              {lr.hands.map((h, i) =>
                i === lr.winner && h.length === 0 ? null : (
                  <li key={i}>
                    <span className="ce-hname">{who(i)}</span>
                    {h.length ? <CardRow cards={sortBySuit(h)} size="xs" overlap={false} /> : <span className="ce-none">—</span>}
                    <span className="ce-hpts">{handPoints(h)}</span>
                  </li>
                ),
              )}
            </ul>
          </div>
        ) : (
          <>
            <div className="ce-piles">
              <CardPile
                count={view.stockCount}
                label="Stock"
                onClick={myTurn && view.can?.draw ? () => send({ type: 'draw' }) : undefined}
                disabled={!myTurn || !view.can?.draw}
                highlight={myTurn && !anyPlay && !!view.can?.draw}
              />
              <div className="ce-discard">
                <CardPile count={view.discardCount} label="Discard" top={top} />
                <span key={`${view.suit}:${view.discardCount}`} className={`ce-suit${RED[view.suit] ? ' red' : ''}${suitChanged ? ' called' : ''}`} aria-label={`Suit to follow: ${SUIT_NAME[view.suit]}`} title={`Suit to follow: ${SUIT_NAME[view.suit]}`}>
                  {SUIT_SYMBOL[view.suit]}
                </span>
              </div>
            </div>
            <TableLog lines={view.log.map((e) => ({ key: e.seq, text: logText(e, who) }))} max={3} />
          </>
        )}
      </div>

      {view.phase === 'roundEnd' && !over && (
        <div className="ct-actions">
          {seated && (
            <button className="btn btn-primary btn-lg" disabled={view.ready[seat]} onClick={() => send({ type: 'ready' })}>
              {view.ready[seat] ? 'Waiting for others…' : 'Next round'}
            </button>
          )}
          <span className="ce-next">
            Next round in <Secs deadline={view.deadline} />
          </span>
        </div>
      )}

      <div className="ct-spacer" />

      {seated && view.phase === 'play' && !over && (
        <div className="ct-mine">
          <div className="ct-mine-head">
            <span className="ct-label">Your hand · {hand.length}</span>
            {myTurn && view.drawn > 0 && <span className="ct-label">Drew {view.drawn}</span>}
          </div>
          <Prompt mine={myTurn}>{prompt}</Prompt>
          {eight && (
            <div className="ce-suits" role="group" aria-label="Pick a suit">
              {SUITS.map((x) => (
                <button key={x} type="button" className={`btn ce-suitbtn${RED[x] ? ' red' : ''}`} aria-label={`Call ${SUIT_NAME[x]}`} onClick={() => play(eight, x)}>
                  <span aria-hidden>{SUIT_SYMBOL[x]}</span>
                  <span className="ce-suitname">{SUIT_NAME[x]}</span>
                </button>
              ))}
            </div>
          )}
          <CardHand cards={sortBySuit(hand)} selected={eight ? [eight] : []} onToggle={myTurn ? tap : undefined} playable={myTurn ? canPlay : undefined} fresh={recentDraws} />
          {myTurn && (view.can?.draw || view.can?.pass) && (
            <div className="ct-actions">
              {view.can?.draw && (
                <button className={`btn btn-lg${anyPlay ? '' : ' btn-primary'}`} onClick={() => send({ type: 'draw' })}>
                  Draw
                </button>
              )}
              {view.can?.pass && (
                <button className="btn btn-lg" onClick={() => send({ type: 'pass' })}>
                  Pass
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {!seated && !over && <Prompt>{prompt}</Prompt>}
    </div>
  );
}
