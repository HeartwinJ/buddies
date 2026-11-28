import { useEffect, useState } from 'react';
import { BET_STEP, MIN_BET, handValue, type BjHand, type BjLog, type BjView, type Outcome } from '../../../shared/games/blackjack.ts';
import { cardLabel, type Card } from '../../../shared/games/cards.ts';
import type { GameProps } from './types.ts';
import { useCountdown, useMoveSound, useTurnAlert } from './common.tsx';
import { PlayingCard } from './cards/Cards.tsx';
import { Prompt, TableLog } from './cards/Table.tsx';
import './blackjack.css';

const fmt = (n: number) => n.toLocaleString('en-US');
const OUTCOME_TEXT: Record<Outcome, string> = { blackjack: 'Blackjack!', win: 'Win', push: 'Push', lose: 'Lose', bust: 'Bust' };
const CHIPS = [10, 50, 100, 500];

function Secs({ deadline }: { deadline: number | null }) {
  const left = useCountdown(deadline);
  return left == null ? null : <span className="bj-secs">{Math.ceil(left / 1000)}s</span>;
}

function logText(e: BjLog, who: (i: number) => string) {
  switch (e.kind) {
    case 'hit':
      return `${who(e.by)} hit: ${cardLabel(e.card!)}.`;
    case 'stand':
      return `${who(e.by)} stood.`;
    case 'double':
      return `${who(e.by)} doubled: ${cardLabel(e.card!)}.`;
    case 'split':
      return `${who(e.by)} split.`;
    case 'bust':
      return `💥 ${who(e.by)} bust.`;
    case 'blackjack':
      return `★ ${who(e.by)} has blackjack!`;
    case 'dealer':
      return `${e.text}.`;
    case 'shuffle':
      return 'The shoe was reshuffled.';
  }
}

function totalText(cards: (Card | null)[]) {
  const known = cards.filter((c): c is Card => !!c);
  if (!known.length) return '';
  const { total, soft } = handValue(known);
  if (known.length === 2 && cards.length === 2 && total === 21) return 'BJ';
  return soft && total < 21 ? `${total - 10}/${total}` : String(total);
}

function HandCards({ hand, active, size }: { hand: BjHand; active: boolean; size: 'sm' | 'md' }) {
  return (
    <div className={`bj-hand${active ? ' active' : ''}${hand.outcome ? ` o-${hand.outcome}` : ''}`}>
      <div className="bj-cards">
        {hand.cards.map((c, k) => (
          <PlayingCard key={`${c}${k}`} card={c} size={size} />
        ))}
      </div>
      <div className="bj-hand-meta">
        <span className="bj-total">{totalText(hand.cards)}</span>
        <span className="bj-bet" title="Bet">
          {fmt(hand.bet)}
          {hand.doubled && ' ×2'}
        </span>
        {hand.outcome && (
          <span className={`bj-out o-${hand.outcome}`}>
            {OUTCOME_TEXT[hand.outcome]}
            {hand.payout > hand.bet && ` +${fmt(hand.payout - hand.bet)}`}
          </span>
        )}
      </div>
    </div>
  );
}

export function Blackjack({ view, room, me, send, nameOf }: GameProps<BjView>) {
  const seat = view.players.indexOf(me);
  const seated = seat >= 0 && !view.left[seat];
  const over = view.phase === 'over' || room.status === 'ended';
  const myTurn = seated && !over && view.phase === 'play' && view.turn?.seat === seat;
  const betting = seated && !over && view.phase === 'bet' && view.bets[seat] === null && view.chips[seat] >= MIN_BET;
  const who = (i: number) => (i === seat ? 'You' : nameOf(view.players[i]));
  const color = (i: number) => room.players.find((p) => p.id === view.players[i])?.color;
  const myChips = seat >= 0 ? view.chips[seat] : 0;

  const [amount, setAmount] = useState(MIN_BET);
  useEffect(() => {
    if (view.phase === 'bet') setAmount((a) => Math.max(MIN_BET, Math.min(a, myChips - (myChips % BET_STEP))));
  }, [view.phase, view.handNo, myChips]);

  const last = view.log[view.log.length - 1];
  useMoveSound(view.seq, !last ? 'click' : last.kind === 'bust' || last.kind === 'blackjack' ? 'capture' : last.kind === 'shuffle' ? 'snap' : 'move');
  useTurnAlert(myTurn || betting);

  const act = (a: unknown) => send(a);

  let prompt: string;
  if (over) prompt = 'Game over';
  else if (view.phase === 'bet') {
    if (!seated) prompt = 'Players are placing bets';
    else if (view.chips[seat] < MIN_BET) prompt = 'You’re out of chips — watching this hand';
    else if (view.bets[seat] !== null) prompt = 'Waiting for the other bets…';
    else prompt = 'Place your bet';
  } else if (view.phase === 'play') {
    const t = view.turn!;
    if (myTurn) {
      const h = view.hands[seat][t.hand];
      prompt = `Your ${view.hands[seat].length > 1 ? `hand ${t.hand + 1}` : 'hand'}: ${totalText(h.cards)} — hit or stand?`;
    } else prompt = `${who(t.seat)}’s turn`;
  } else if (view.phase === 'dealer') prompt = 'Dealer plays…';
  else prompt = `Hand ${view.handNo} done`;

  const order = view.players.map((_, i) => i);

  return (
    <div className="ct bj">
      <div className="bj-head">
        <span className="bj-info">
          Hand <strong>{Math.max(1, view.handNo)}</strong> of {view.totalHands} · {view.decks} deck{view.decks > 1 ? 's' : ''} · dealer {view.hitSoft17 ? 'hits' : 'stands on'} soft 17
        </span>
        <span className="bj-board">
          {view.players.map((id, i) => (
            <span key={id} className={`bj-score${view.left[i] ? ' gone' : ''}`} style={{ ['--pc' as string]: color(i) }}>
              <span className="bj-dot" />
              {who(i)} <b>{fmt(view.chips[i])}</b>
            </span>
          ))}
        </span>
      </div>

      <div className="ct-felt bj-felt">
        <div className="bj-dealer" aria-label="Dealer">
          <span className="bj-label">Dealer</span>
          <div className="bj-cards">
            {view.dealer.length ? (
              view.dealer.map((c, k) => <PlayingCard key={`${c ?? 'hole'}${k}`} card={c} size="md" />)
            ) : (
              <span className="bj-placeholder">{view.phase === 'bet' ? 'Place your bets' : ''}</span>
            )}
          </div>
          {view.dealer.length > 0 && <span className="bj-total big">{totalText(view.dealer)}</span>}
          <span className="bj-rule">Blackjack pays 3 to 2</span>
        </div>

        <div className="bj-spots">
          {order.map((i) => {
            const hands = view.hands[i] ?? [];
            const active = view.phase === 'play' && view.turn?.seat === i;
            return (
              <div key={view.players[i]} className={`bj-spot${active ? ' active' : ''}${i === seat ? ' me' : ''}${view.left[i] ? ' gone' : ''}`} style={{ ['--pc' as string]: color(i) }}>
                <div className="bj-spot-name">
                  <span className="bj-dot" />
                  {who(i)}
                </div>
                {hands.length ? (
                  <div className="bj-spot-hands">
                    {hands.map((h, k) => (
                      <HandCards key={k} hand={h} active={active && view.turn?.hand === k} size="sm" />
                    ))}
                  </div>
                ) : (
                  <div className="bj-spot-empty">
                    {view.left[i]
                      ? 'left'
                      : view.phase === 'bet'
                        ? view.betPlaced[i]
                          ? i === seat
                            ? `bet ${fmt(view.bets[i] ?? 0)}`
                            : 'bet ✓'
                          : view.chips[i] < MIN_BET
                            ? 'broke'
                            : 'betting…'
                        : 'sitting out'}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <TableLog lines={view.log.map((e) => ({ key: e.seq, text: logText(e, who) }))} max={2} />
      </div>

      {view.phase === 'settle' && !over && (
        <div className="ct-actions">
          {seated && (
            <button className="btn btn-primary btn-lg" disabled={view.ready[seat]} onClick={() => act({ type: 'ready' })}>
              {view.ready[seat] ? 'Waiting for others…' : 'Next hand'}
            </button>
          )}
          <span className="bj-next">
            Next hand in <Secs deadline={view.deadline} />
          </span>
        </div>
      )}

      <div className="ct-spacer" />

      {seated && !over && (
        <div className={`ct-mine bj-mine${myTurn || betting ? ' turn' : ''}`}>
          <div className="ct-mine-head">
            <span className="ct-label">
              Your chips <b className="bj-mychips">{fmt(myChips)}</b>
            </span>
            {view.phase === 'bet' && (
              <span className="ct-label">
                Bets close in <Secs deadline={view.deadline} />
              </span>
            )}
          </div>
          <Prompt mine={myTurn || betting}>{prompt}</Prompt>
          {betting && (
            <div className="bj-betbox">
              <div className="bj-chiprow">
                {CHIPS.map((c) => (
                  <button
                    key={c}
                    className={`bj-chip c${c}`}
                    disabled={amount + c > myChips}
                    onClick={() => setAmount((a) => Math.min(myChips, a + c))}
                    aria-label={`Add ${c} chips`}
                  >
                    +{c}
                  </button>
                ))}
              </div>
              <div className="ct-actions">
                <button className="btn btn-ghost" onClick={() => setAmount(MIN_BET)}>
                  Min
                </button>
                <button className="btn btn-ghost" onClick={() => setAmount(myChips - (myChips % BET_STEP))}>
                  All in
                </button>
                <button className="btn btn-primary btn-lg" onClick={() => act({ type: 'bet', amount })}>
                  Bet {fmt(amount)}
                </button>
              </div>
            </div>
          )}
          {myTurn && (
            <div className="ct-actions bj-acts">
              <button className="btn btn-primary btn-lg" disabled={!view.can.hit} onClick={() => act({ type: 'hit' })}>
                Hit
              </button>
              <button className="btn btn-lg" disabled={!view.can.stand} onClick={() => act({ type: 'stand' })}>
                Stand
              </button>
              <button className="btn btn-lg" disabled={!view.can.double} onClick={() => act({ type: 'double' })}>
                Double
              </button>
              <button className="btn btn-lg" disabled={!view.can.split} onClick={() => act({ type: 'split' })}>
                Split
              </button>
            </div>
          )}
        </div>
      )}
      {(!seated || over) && <Prompt>{prompt}</Prompt>}
    </div>
  );
}
