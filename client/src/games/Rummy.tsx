import { useEffect, useState } from 'react';
import { asMeld, asRun, asSet, type Meld, type RummyLog, type RummyView } from '../../../shared/games/rummy.ts';
import { cardLabel, sortBySuit, sortCards, type Card } from '../../../shared/games/cards.ts';
import type { GameProps } from './types.ts';
import { useMoveSound, useTurnAlert } from './common.tsx';
import { CardHand, CardPile, CardRow, HandCount } from './cards/Cards.tsx';
import { Prompt, Seat, TableLog } from './cards/Table.tsx';
import './rummy.css';

const SORT_KEY = 'buddies.rummy.sort';

function logText(e: RummyLog, name: (seat: number) => string, me: number) {
  const who = (i: number) => (i === me ? 'You' : name(i));
  const list = (cs: Card[]) => cs.map(cardLabel).join(' ');
  switch (e.kind) {
    case 'draw':
      return e.from === 'discard'
        ? `${who(e.by)} took ${e.card ? cardLabel(e.card) : 'the top card'} from the discard pile.`
        : `${who(e.by)} drew from the stock${e.card && e.by === me ? ` (${cardLabel(e.card)})` : ''}.`;
    case 'meld':
      return `${who(e.by)} laid down ${list(e.cards)}.`;
    case 'layoff':
      return `${who(e.by)} laid off ${list(e.cards)}.`;
    case 'discard':
      return `${who(e.by)} discarded ${cardLabel(e.card)}.`;
    case 'reshuffle':
      return `The stock ran out — the discard pile was shuffled into a new stock.`;
    case 'out':
      return `🎉 ${who(e.by)} went out!`;
    case 'stalemate':
      return 'The stock ran out for good — the hand is over.';
  }
}

function fitsMeld(m: Meld, cards: Card[]) {
  if (!cards.length) return false;
  const all = [...m.cards, ...cards];
  return !!(m.kind === 'set' ? asSet(all) : asRun(all));
}

export function Rummy({ view, room, me, send, nameOf }: GameProps<RummyView>) {
  const seat = view.players.indexOf(me);
  const seated = seat >= 0 && !!view.hand;
  const over = view.phase === 'over' || room.status === 'ended';
  const myTurn = seated && !over && view.turn === seat;
  const name = (i: number) => nameOf(view.players[i]);

  const [bySuit, setBySuit] = useState(() => {
    try {
      return localStorage.getItem(SORT_KEY) !== 'rank';
    } catch {
      return true;
    }
  });
  const toggleSort = () => {
    setBySuit(!bySuit);
    try {
      localStorage.setItem(SORT_KEY, bySuit ? 'rank' : 'suit');
    } catch {
      /* ignore */
    }
  };
  const hand = view.hand ? (bySuit ? sortBySuit(view.hand) : sortCards(view.hand)) : [];
  const [sel, setSel] = useState<Card[]>([]);
  const selected = sel.filter((c) => hand.includes(c));
  useEffect(() => {
    if (!myTurn) setSel([]);
  }, [myTurn]);
  const toggle = (c: Card) => setSel((s) => (s.includes(c) ? s.filter((x) => x !== c) : [...s, c]));

  const last = view.log[view.log.length - 1];
  const sound = !last ? null : last.kind === 'meld' || last.kind === 'layoff' ? 'capture' : last.kind === 'draw' ? 'snap' : 'move';
  useMoveSound(view.seq, sound);
  useTurnAlert(myTurn);

  const drawPhase = myTurn && view.phase === 'draw';
  const playPhase = myTurn && view.phase === 'play';
  const canMeld = playPhase && selected.length >= 3 && !!asMeld(selected);
  const canDiscard = playPhase && selected.length === 1 && (selected[0] !== view.tookDiscard || hand.length === 1);

  const act = async (a: unknown) => {
    const r = await send(a);
    if (r.ok) setSel([]);
  };

  // The card I just drew glows briefly.
  const lastMine = [...view.log].reverse().find((e) => e.kind === 'draw' && e.by === seat);
  const fresh = lastMine && lastMine.kind === 'draw' && lastMine.card && view.seq - lastMine.seq < 2 ? [lastMine.card] : [];

  let prompt: string;
  if (over) prompt = view.winner != null ? `${view.winner === seat ? 'You' : name(view.winner)} went out!` : 'The hand is over.';
  else if (!myTurn) prompt = `${name(view.turn)}’s turn`;
  else if (drawPhase) prompt = 'Your turn — draw from the stock or take the top discard';
  else if (selected.length === 0) prompt = 'Select cards to meld or lay off, then pick one to discard';
  else if (canMeld) prompt = 'That’s a meld — lay it down?';
  else if (selected.length === 1) prompt = canDiscard ? 'Discard it, or tap a meld to lay it off' : 'You can’t throw back the card you just picked up';
  else prompt = 'Tap a meld on the table to lay these off, or select a set or run';

  return (
    <div className="ct rm">
      <div className="ct-seats">
        {view.players.map((id, i) =>
          i === seat ? null : (
            <Seat
              key={id}
              room={room}
              id={id}
              active={!over && view.turn === i}
              tag={!over && view.turn === i ? (view.phase === 'draw' ? 'drawing' : 'playing') : over && view.points ? `${view.points[i]} pts` : undefined}
            >
              <HandCount count={view.handCounts[i]} />
            </Seat>
          ),
        )}
      </div>

      <div className="ct-felt rm-felt">
        <div className="rm-piles">
          <CardPile
            count={view.stockCount}
            label="Stock"
            onClick={drawPhase ? () => act({ type: 'draw', from: 'stock' }) : undefined}
            disabled={!drawPhase || view.stockCount === 0}
            highlight={drawPhase}
          />
          <CardPile
            count={view.discardCount}
            top={view.discardTop}
            label="Discard"
            onClick={drawPhase ? () => act({ type: 'draw', from: 'discard' }) : undefined}
            disabled={!drawPhase || !view.discardTop}
            highlight={drawPhase && !!view.discardTop}
          />
        </div>
        <TableLog lines={view.log.map((e) => ({ key: e.seq, text: logText(e, name, seat) }))} max={4} />
      </div>

      <div className="rm-melds" aria-label="Melds on the table">
        {view.melds.length === 0 && <div className="rm-nomelds">No melds on the table yet</div>}
        {view.melds.map((m) => {
          const fits = playPhase && fitsMeld(m, selected);
          return (
            <button
              key={m.id}
              type="button"
              className={`rm-meld${fits ? ' fits' : ''}`}
              disabled={!fits}
              onClick={() => act({ type: 'layoff', meld: m.id, cards: selected })}
              title={fits ? 'Lay off the selected cards here' : `${m.kind === 'set' ? 'Set' : 'Run'} by ${name(m.by)}`}
              style={{ ['--pc' as string]: room.players.find((p) => p.id === view.players[m.by])?.color }}
            >
              <CardRow cards={m.cards} size="sm" />
            </button>
          );
        })}
      </div>

      {over && view.reveal && (
        <div className="rm-reveal">
          {view.players.map((id, i) => (
            <div key={id} className="rm-reveal-row">
              <span className="rm-reveal-name">{i === seat ? 'You' : name(i)}</span>
              {view.reveal![i].length ? <CardRow cards={sortBySuit(view.reveal![i])} size="xs" overlap={false} /> : <span className="rm-out">out!</span>}
              <span className="rm-pts">{view.points![i]} pts</span>
            </div>
          ))}
        </div>
      )}

      <div className="ct-spacer" />

      {seated && !over && (
        <div className="ct-mine">
          <div className="ct-mine-head">
            <span className="ct-label">Your hand · {hand.length}</span>
            <button className="btn btn-ghost btn-xs" onClick={toggleSort}>
              Sort by {bySuit ? 'rank' : 'suit'}
            </button>
          </div>
          <Prompt mine={myTurn}>{prompt}</Prompt>
          <CardHand cards={hand} selected={selected} onToggle={playPhase ? toggle : undefined} fresh={fresh} />
          {playPhase && (
            <div className="ct-actions">
              <button className="btn btn-primary" disabled={!canMeld} onClick={() => act({ type: 'meld', cards: selected })}>
                Lay down meld
              </button>
              <button className="btn" disabled={!canDiscard} onClick={() => act({ type: 'discard', card: selected[0] })}>
                Discard{selected.length === 1 ? ` ${cardLabel(selected[0])}` : ''}
              </button>
              {selected.length > 0 && (
                <button className="btn btn-ghost" onClick={() => setSel([])}>
                  Clear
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
