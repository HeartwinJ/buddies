import { useEffect, useState } from 'react';
import type { GoFishLog, GoFishView } from '../../../shared/games/gofish.ts';
import { RANK_PLURAL, rankOf, type Rank } from '../../../shared/games/cards.ts';
import type { GameProps } from './types.ts';
import { useMoveSound, useTurnAlert } from './common.tsx';
import { CardHand, CardPile, HandCount, PlayingCard, cardName } from './cards/Cards.tsx';
import { Prompt, Seat, TableLog } from './cards/Table.tsx';
import './gofish.css';

function logText(e: GoFishLog, name: (seat: number) => string, me: number) {
  const who = (i: number) => (i === me ? 'You' : name(i));
  const whom = (i: number) => (i === me ? 'you' : name(i));
  switch (e.kind) {
    case 'ask':
      return e.got
        ? `${who(e.by)} asked ${whom(e.from)} for ${RANK_PLURAL[e.rank]} and got ${e.got}.`
        : `${who(e.by)} asked ${whom(e.from)} for ${RANK_PLURAL[e.rank]} — Go fish!`;
    case 'fish':
      if (e.empty) return 'The pond is empty.';
      if (e.lucky) return `${who(e.by)} fished the ${e.card ? cardName(e.card) : 'card'} — lucky, go again!`;
      if (e.reason === 'empty') return `${who(e.by)} had no cards and drew ${e.card && e.by === me ? `the ${cardName(e.card)}` : 'one'}.`;
      if (e.reason === 'alone') return `Nobody else has cards — ${e.by === me ? 'you' : name(e.by)} drew ${e.card && e.by === me ? `the ${cardName(e.card)}` : 'one'}.`;
      return e.card && e.by === me ? `You fished the ${cardName(e.card)}.` : `${who(e.by)} fished a card.`;
    case 'book':
      return `📚 ${who(e.by)} made a book of ${RANK_PLURAL[e.rank]}!`;
    case 'pass':
      return `${who(e.by)} ${e.by === me ? 'have' : 'has'} no cards and the pond is empty — skipped.`;
  }
}

export function GoFish({ view, room, me, send, nameOf }: GameProps<GoFishView>) {
  const seat = view.players.indexOf(me);
  const seated = seat >= 0 && !!view.hand;
  const over = view.over || room.status === 'ended';
  const myTurn = seated && !over && view.turn === seat;
  const name = (i: number) => nameOf(view.players[i]);

  const [rank, setRank] = useState<Rank | null>(null);
  const others = view.players.map((_, i) => i).filter((i) => i !== seat);
  const askable = others.filter((i) => view.handCounts[i] > 0);
  const [target, setTarget] = useState<number | null>(null);
  // Drop a stale choice (card given away / player ran out).
  const rankOk = rank && view.hand?.some((c) => rankOf(c) === rank);
  const targetOk = target != null && askable.includes(target);
  const tgt = targetOk ? target : askable.length === 1 ? askable[0] : null;
  useEffect(() => {
    if (!myTurn) setRank(null);
  }, [myTurn]);

  const last = view.log[view.log.length - 1];
  const sound = !last ? null : last.kind === 'book' ? 'capture' : last.kind === 'ask' && last.got ? 'move' : 'snap';
  useMoveSound(view.seq, sound);
  useTurnAlert(myTurn);

  // Highlight the cards that just arrived in my hand.
  const recent = view.log.filter((e) => e.seq > view.seq - 3);
  const fresh = recent.flatMap((e) =>
    e.kind === 'fish' && e.by === seat && e.card ? [e.card] : e.kind === 'ask' && e.by === seat && e.got ? (view.hand ?? []).filter((c) => rankOf(c) === e.rank) : [],
  );

  const ask = async () => {
    if (!rankOk || tgt == null) return;
    const r = await send({ type: 'ask', target: view.players[tgt], rank });
    if (r.ok) setRank(null);
  };

  let prompt: string;
  if (over) prompt = 'All 13 books are made!';
  else if (!seated) prompt = `${name(view.turn)} is asking…`;
  else if (!myTurn) prompt = `${name(view.turn)}’s turn`;
  else if (!rankOk) prompt = 'Your turn — tap a card to choose a rank';
  else if (tgt == null) prompt = `Who do you want to ask for ${RANK_PLURAL[rank!]}?`;
  else prompt = `Ask ${name(tgt)} for ${RANK_PLURAL[rank!]}?`;

  return (
    <div className="ct gf">
      <div className="ct-seats">
        {others.map((i) => (
          <Seat
            key={i}
            room={room}
            id={view.players[i]}
            active={!over && view.turn === i}
            selected={myTurn && tgt === i}
            out={view.handCounts[i] === 0}
            onClick={myTurn ? () => setTarget(i) : undefined}
            disabled={view.handCounts[i] === 0}
            tag={view.handCounts[i] === 0 ? 'no cards' : !over && view.turn === i ? 'asking' : undefined}
          >
            <HandCount count={view.handCounts[i]} />
            <span className="gf-books" title={`${view.books[i].length} books`}>
              📚 {view.books[i].length}
            </span>
          </Seat>
        ))}
      </div>

      <div className="ct-felt gf-felt">
        <CardPile count={view.pondCount} label="Pond" />
        <TableLog lines={view.log.map((e) => ({ key: e.seq, text: logText(e, name, seat) }))} max={4} />
      </div>

      <div className="gf-booklist" aria-label="Books">
        {view.players.map((id, i) =>
          view.books[i].length ? (
            <div key={id} className="gf-bookrow">
              <span className="gf-bookname">{i === seat ? 'Your books' : name(i)}</span>
              {view.books[i].map((r) => (
                <PlayingCard key={r} card={`${r}s`} size="xs" title={`Book of ${RANK_PLURAL[r]}`} />
              ))}
            </div>
          ) : null,
        )}
      </div>

      <div className="ct-spacer" />

      {seated && (
        <div className="ct-mine">
          <Prompt mine={myTurn}>{prompt}</Prompt>
          <CardHand
            cards={view.hand!}
            selected={rankOk ? view.hand!.filter((c) => rankOf(c) === rank) : []}
            onToggle={myTurn ? (c) => setRank(rankOf(c) === rank ? null : rankOf(c)) : undefined}
            fresh={fresh}
          />
          {myTurn && (
            <div className="ct-actions">
              <button className="btn btn-primary btn-lg" disabled={!rankOk || tgt == null} onClick={ask}>
                {rankOk && tgt != null ? `Ask ${name(tgt)} for ${RANK_PLURAL[rank!]}` : 'Ask'}
              </button>
            </div>
          )}
        </div>
      )}
      {!seated && <Prompt>{prompt}</Prompt>}
    </div>
  );
}
