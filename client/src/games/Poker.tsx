import { useEffect, useState } from 'react';
import type { PokerLog, PokerView } from '../../../shared/games/poker.ts';
import { cardLabel } from '../../../shared/games/cards.ts';
import type { GameProps } from './types.ts';
import { useCountdown, useMoveSound, useTurnAlert } from './common.tsx';
import { CardRow, PlayingCard } from './cards/Cards.tsx';
import { Prompt, Seat, TableLog } from './cards/Table.tsx';
import './poker.css';

const fmt = (n: number) => n.toLocaleString('en-US');
const ordinal = (n: number) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;

function logText(e: PokerLog, name: (seat: number) => string, me: number) {
  const who = (i: number) => (i === me ? 'You' : name(i));
  switch (e.kind) {
    case 'blind':
      return `${who(e.by)} posted the ${e.big ? 'big' : 'small'} blind (${fmt(e.amount)}).`;
    case 'fold':
      return `${who(e.by)} folded.`;
    case 'check':
      return `${who(e.by)} checked.`;
    case 'call':
      return `${who(e.by)} called ${fmt(e.amount)}${e.allIn ? ' — all in!' : '.'}`;
    case 'raise':
      return `${who(e.by)} ${e.bet ? 'bet' : 'raised to'} ${fmt(e.to)}${e.allIn ? ' — all in!' : '.'}`;
    case 'street':
      return `${e.street[0].toUpperCase()}${e.street.slice(1)}: ${e.cards.map(cardLabel).join(' ')}`;
    case 'win':
      return `🏆 ${who(e.by)} won ${fmt(e.amount)}${e.name ? ` with ${e.name.toLowerCase()}` : ''}.`;
    case 'out':
      return `${who(e.by)} ${e.by === me ? 'are' : 'is'} out in ${ordinal(e.place)} place.`;
    case 'blinds':
      return `Blinds are now ${fmt(e.sb)}/${fmt(e.bb)}.`;
  }
}

function Secs({ deadline }: { deadline: number | null }) {
  const left = useCountdown(deadline);
  return left == null ? null : <>{Math.ceil(left / 1000)}s</>;
}

export function Poker({ view, room, me, send, nameOf }: GameProps<PokerView>) {
  const seat = view.seats.findIndex((p) => p.id === me);
  const mine = seat >= 0 ? view.seats[seat] : null;
  const over = view.street === 'over' || room.status === 'ended';
  const betting = !over && view.street !== 'handEnd';
  const o = view.options;
  const myTurn = !!o && !over;
  const name = (i: number) => nameOf(view.seats[i].id);

  const last = view.log[view.log.length - 1];
  const sound = !last ? null : last.kind === 'win' ? 'capture' : last.kind === 'street' ? 'snap' : last.kind === 'fold' || last.kind === 'check' ? 'click' : 'move';
  useMoveSound(view.seq, sound);
  useTurnAlert(myTurn);

  const [amount, setAmount] = useState(0);
  useEffect(() => {
    if (o) setAmount(o.minTo);
  }, [o?.minTo, view.seq]);
  const raiseTo = o ? Math.max(o.minTo, Math.min(o.maxTo, amount || o.minTo)) : 0;
  const potAfterCall = view.pot + (o?.toCall ?? 0);
  const presets = o
    ? [
        { label: 'Min', to: o.minTo },
        { label: '½ pot', to: view.currentBet + Math.round(potAfterCall / 2) },
        { label: 'Pot', to: view.currentBet + potAfterCall },
      ].map((p) => ({ ...p, to: Math.max(o.minTo, Math.min(o.maxTo, p.to)) }))
    : [];

  const shownBySeat = new Map((view.result?.shown ?? []).map((x) => [x.seat, x]));
  const won = view.result?.won ?? [];
  const mucked = new Set(view.result?.mucked ?? []);

  const tagFor = (i: number) => {
    const p = view.seats[i];
    if (p.out) return `out · ${ordinal(p.place ?? 0)}`;
    if (view.street === 'handEnd' && won[i]) return `won ${fmt(won[i])}`;
    if (view.street === 'handEnd' && mucked.has(i)) return 'mucked';
    if (p.folded) return 'folded';
    if (p.allIn) return 'all in';
    if (betting && view.turn === i) return 'to act';
    return undefined;
  };
  const badges = (i: number) => (
    <>
      {view.button === i && <span className="pk-badge dealer" title="Dealer">D</span>}
      {view.sbSeat === i && <span className="pk-badge" title="Small blind">SB</span>}
      {view.bbSeat === i && <span className="pk-badge" title="Big blind">BB</span>}
    </>
  );

  const act = (a: unknown) => send(a);

  let prompt: string;
  if (over) prompt = 'Game over';
  else if (view.street === 'handEnd') prompt = 'Hand over';
  else if (!mine || mine.out) prompt = `${name(view.turn)} to act`;
  else if (mine.folded) prompt = `You folded · ${name(view.turn)} to act`;
  else if (mine.allIn) prompt = 'You’re all in';
  else if (!myTurn) prompt = `${name(view.turn)} to act`;
  else if (o!.canCheck) prompt = 'Your turn — check or bet';
  else prompt = `Your turn — ${fmt(o!.toCall)} to call`;

  return (
    <div className="ct pk">
      <div className="pk-head">
        <span>
          Hand <strong>{view.hand}</strong>
        </span>
        <span>
          Blinds <strong>{fmt(view.sb)}/{fmt(view.bb)}</strong>
        </span>
        {view.blindsUpIn != null && !over && (
          <span className="pk-muted">
            double in {view.blindsUpIn} hand{view.blindsUpIn === 1 ? '' : 's'}
          </span>
        )}
      </div>

      <div className="ct-seats">
        {view.seats.map((p, i) =>
          i === seat ? null : (
            <Seat key={p.id} room={room} id={p.id} active={betting && view.turn === i} out={p.out || p.folded} tag={tagFor(i)}>
              {badges(i)}
              <span className="pk-chips">{fmt(p.chips)}</span>
              {p.inHand && !shownBySeat.has(i) && !mucked.has(i) && (
                <span className="pk-backs" aria-label="two cards">
                  <span className="pc-mini" />
                  <span className="pc-mini" />
                </span>
              )}
              {p.bet > 0 && <span className="pk-bet">{fmt(p.bet)}</span>}
            </Seat>
          ),
        )}
      </div>

      <div className="ct-felt pk-felt">
        <div className="pk-board" aria-label="Board">
          {Array.from({ length: 5 }, (_, k) =>
            view.board[k] ? (
              <PlayingCard key={view.board[k]} card={view.board[k]} size="md" fresh={k >= view.board.length - (view.street === 'flop' ? 3 : 1) && betting} />
            ) : (
              <span key={`e${k}`} className="pc pc-md pc-empty" aria-hidden />
            ),
          )}
        </div>
        <div className="pk-pot">
          Pot <strong>{fmt(view.pot)}</strong>
        </div>
        {view.street === 'handEnd' || over ? (
          view.result && (
            <div className="pk-result">
              {view.result.shown.length > 0 &&
                view.result.shown.map((x) => (
                  <div key={x.seat} className={`pk-res-row${won[x.seat] ? ' win' : ''}`}>
                    <span className="pk-res-name">{x.seat === seat ? 'You' : name(x.seat)}</span>
                    <CardRow cards={x.hole} size="xs" overlap={false} />
                    <span className="pk-res-hand">{x.name}</span>
                    {won[x.seat] > 0 && <span className="pk-res-won">+{fmt(won[x.seat])}</span>}
                  </div>
                ))}
              {view.result.mucked.length > 0 && (
                <div className="pk-res-row">
                  {view.result.mucked.map((i) => (i === seat ? 'You' : name(i))).join(', ')} mucked
                </div>
              )}
              {view.result.uncontested && (
                <div className="pk-res-row win">
                  {won.findIndex((w) => w > 0) === seat ? 'You' : name(won.findIndex((w) => w > 0))} won {fmt(Math.max(...won))} — everyone else folded
                </div>
              )}
              {view.result.pots.length > 1 && (
                <div className="pk-res-pots">
                  {view.result.pots.map((pt, k) => (
                    <span key={k}>
                      {k === 0 ? 'Main pot' : `Side pot ${k}`} {fmt(pt.amount)} → {pt.winners.map((w) => (w === seat ? 'you' : name(w))).join(' & ')}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )
        ) : (
          <TableLog lines={view.log.map((e) => ({ key: e.seq, text: logText(e, name, seat) }))} max={3} />
        )}
      </div>

      {view.street === 'handEnd' && !over && (
        <div className="ct-actions">
          {mine && !mine.out && (
            <button className="btn btn-primary" disabled={view.ready[seat]} onClick={() => act({ type: 'ready' })}>
              {view.ready[seat] ? 'Waiting…' : 'Next hand'}
            </button>
          )}
          <span className="pk-muted pk-next">
            Next hand in <Secs deadline={view.deadline} />
          </span>
        </div>
      )}

      <div className="ct-spacer" />

      {mine && (
        <div className={`ct-mine pk-mine${myTurn ? ' turn' : ''}${betting ? '' : ' ended'}`}>
          <div className="ct-mine-head">
            <span className="pk-me">
              {badges(seat)}
              <span className="ct-label">{mine.out ? `Out · ${ordinal(mine.place ?? 0)}` : 'Your chips'}</span>
              <strong className="pk-mychips">{fmt(mine.chips)}</strong>
              {mine.bet > 0 && <span className="pk-bet">bet {fmt(mine.bet)}</span>}
            </span>
            <Prompt mine={myTurn}>{prompt}</Prompt>
          </div>
          <div className="pk-mine-body">
            <div className={`pk-hole${mine.folded ? ' folded' : ''}`}>
              {mine.hole ? mine.hole.map((c) => <PlayingCard key={c} card={c} size="lg" />) : !mine.out && <span className="pk-muted">Waiting for the next hand</span>}
            </div>
            {myTurn && o && (
              <div className="pk-actions">
                <div className="pk-row">
                  <button className="btn" onClick={() => act({ type: 'fold' })}>
                    Fold
                  </button>
                  {o.canCheck ? (
                    <button className="btn btn-primary" onClick={() => act({ type: 'check' })}>
                      Check
                    </button>
                  ) : (
                    <button className="btn btn-primary" onClick={() => act({ type: 'call' })}>
                      {o.toCall >= mine.chips ? `Call all in (${fmt(o.toCall)})` : `Call ${fmt(o.toCall)}`}
                    </button>
                  )}
                  <button className="btn pk-allin" onClick={() => act({ type: 'allin' })}>
                    All in ({fmt(mine.chips)})
                  </button>
                </div>
                {o.canRaise && o.minTo < o.maxTo && (
                  <div className="pk-row pk-raise">
                    <div className="pk-presets">
                      {presets.map((p) => (
                        <button key={p.label} className={`btn btn-xs${raiseTo === p.to ? ' on' : ''}`} onClick={() => setAmount(p.to)}>
                          {p.label}
                        </button>
                      ))}
                    </div>
                    <input
                      type="range"
                      min={o.minTo}
                      max={o.maxTo}
                      step={Math.max(1, Math.round(view.bb / 2))}
                      value={raiseTo}
                      onChange={(e) => setAmount(Number(e.target.value))}
                      aria-label="Raise amount"
                    />
                    <button className="btn btn-primary" onClick={() => act({ type: 'raise', to: raiseTo })}>
                      {view.currentBet === 0 ? 'Bet' : 'Raise to'} {fmt(raiseTo)}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
      {!mine && <Prompt>{prompt}</Prompt>}
    </div>
  );
}
