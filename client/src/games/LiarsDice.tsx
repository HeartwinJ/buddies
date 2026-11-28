import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { bidError, minQty, type Bid, type LiarsLog, type LiarsView } from '../../../shared/games/liarsdice.ts';
import type { GameProps } from './types.ts';
import { useCountdown, useMoveSound, useTurnAlert } from './common.tsx';
import { Prompt, Seat, TableLog } from './cards/Table.tsx';
import './liarsdice.css';

const PIPS: Record<number, number[]> = {
  1: [4],
  2: [2, 6],
  3: [2, 4, 6],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};
const FACE_WORD = ['', 'one', 'two', 'three', 'four', 'five', 'six'];
const FACE_PLURAL = ['', 'ones', 'twos', 'threes', 'fours', 'fives', 'sixes'];
export const bidText = (b: Bid) => `${b.qty} ${b.qty === 1 ? FACE_WORD[b.face] : FACE_PLURAL[b.face]}`;

/** A die face (pips on a 3×3 grid). */
function Die({ face, size = 'md', className = '', style }: { face: number; size?: 'xs' | 'sm' | 'md' | 'lg'; className?: string; style?: CSSProperties }) {
  return (
    <span className={`ld-die ld-die-${size} ${className}`} style={style} role="img" aria-label={`a ${FACE_WORD[face]}`}>
      {Array.from({ length: 9 }, (_, i) => (
        <span key={i} className={`ld-pip${PIPS[face]?.includes(i) ? ' on' : ''}`} />
      ))}
    </span>
  );
}

/** Small cup with the number of hidden dice. */
function Cup({ count }: { count: number }) {
  return (
    <span className="ld-cup" aria-label={`${count} ${count === 1 ? 'die' : 'dice'}`} title={`${count} ${count === 1 ? 'die' : 'dice'}`}>
      <span className="ld-cup-dots" aria-hidden>
        {Array.from({ length: 5 }, (_, i) => (
          <span key={i} className={`ld-cup-dot${i < count ? ' on' : ''}`} />
        ))}
      </span>
      <b>{count}</b>
    </span>
  );
}

function logText(e: LiarsLog, who: (i: number) => string) {
  switch (e.kind) {
    case 'round':
      return `Round ${e.round} — ${who(e.opener)} ${who(e.opener) === 'You' ? 'open' : 'opens'}.`;
    case 'bid':
      return `${who(e.by)} bid ${bidText(e)}.`;
    case 'call':
      return e.spot ? `${who(e.by)} called “Spot on!”` : `${who(e.by)} called “Liar!”`;
  }
}

function Secs({ deadline }: { deadline: number | null }) {
  const left = useCountdown(deadline);
  return left == null ? null : <span className="ld-secs">{Math.ceil(left / 1000)}s</span>;
}

export function LiarsDice({ view, room, me, send, nameOf }: GameProps<LiarsView>) {
  const seat = view.players.indexOf(me);
  const seated = seat >= 0 && !!view.mine;
  const over = view.phase === 'over' || room.status === 'ended';
  const bidding = view.phase === 'bid' && !over;
  const myTurn = seated && bidding && view.turn === seat && view.diceCounts[seat] > 0;
  const name = (i: number) => nameOf(view.players[i]);
  const who = (i: number) => (i === seat ? 'You' : name(i));
  const wild = view.rules.onesWild;
  const last = view.bids[view.bids.length - 1] ?? null;
  const prev: Bid | null = last ? { qty: last.qty, face: last.face } : null;

  const lastLog = view.log[view.log.length - 1];
  useMoveSound(view.seq, !lastLog ? null : lastLog.kind === 'call' ? 'capture' : lastLog.kind === 'round' ? 'snap' : 'move');
  useTurnAlert(myTurn);

  // ---- bid picker ----
  const mine = view.mine ?? [];
  const holding = (f: number) => mine.filter((v) => v === f || (wild && f !== 1 && v === 1)).length;
  const suggested = useMemo(() => {
    let best: Bid | null = null;
    for (let f = 1; f <= 6; f++) {
      const q = minQty(prev, f, view.total, wild);
      if (q == null) continue;
      if (!best || q < best.qty || (q === best.qty && holding(f) > holding(best.face))) best = { qty: q, face: f };
    }
    return best;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prev?.qty, prev?.face, view.total, wild, mine.join()]);
  const [pick, setPick] = useState<Bid | null>(null);
  const turnKey = `${view.round}:${view.bids.length}:${myTurn}`;
  useEffect(() => setPick(null), [turnKey]);
  const cur = pick && !bidError(prev, pick, view.total, wild) ? pick : suggested;

  const chooseFace = (f: number) => {
    const lo = minQty(prev, f, view.total, wild);
    if (lo == null) return;
    setPick({ face: f, qty: cur && cur.qty >= lo && !bidError(prev, { qty: cur.qty, face: f }, view.total, wild) ? cur.qty : lo });
  };
  const stepQty = (d: number) => {
    if (!cur) return;
    const q = cur.qty + d;
    if (!bidError(prev, { qty: q, face: cur.face }, view.total, wild)) setPick({ face: cur.face, qty: q });
  };

  // ---- reveal ----
  const rv = view.reveal;
  const showReveal = !!rv && (view.phase === 'reveal' || view.phase === 'over');
  const counts = (v: number) => !!rv && (v === rv.bid.face || (wild && rv.bid.face !== 1 && v === 1));

  let prompt: string;
  if (over) prompt = 'Game over';
  else if (view.phase === 'reveal') prompt = 'Cups up!';
  else if (seated && view.diceCounts[seat] === 0) prompt = `You’re out — ${name(view.turn)} to bid`;
  else if (!myTurn) prompt = `${name(view.turn)} is thinking…`;
  else if (!last) prompt = wild ? 'Your turn — open the bidding (not on ones: they’re wild)' : 'Your turn — open the bidding';
  else prompt = `Raise ${name(last.by)}’s ${bidText(last)}, or call “Liar!”`;

  const outcome = (() => {
    if (!rv) return '';
    const bid = bidText(rv.bid);
    if (rv.kind === 'spot') {
      if (rv.loser == null) return `Spot on! Exactly ${rv.actual}. ${rv.gainer != null ? `${who(rv.gainer)} ${rv.gainer === seat ? 'win' : 'wins'} back a die.` : 'No dice lost.'}`;
      return `Not quite — there ${rv.actual === 1 ? 'was' : 'were'} ${rv.actual}, not ${rv.bid.qty}. ${who(rv.loser)} ${rv.loser === seat ? 'lose' : 'loses'} a die.`;
    }
    const held = rv.actual >= rv.bid.qty;
    const head = held ? `The bid of ${bid} stands (${rv.actual}).` : `Bluff! Only ${rv.actual} — not ${bid}.`;
    return `${head} ${who(rv.loser!)} ${rv.loser === seat ? 'lose' : 'loses'} a die${rv.eliminated ? ' and ' + (rv.loser === seat ? 'are' : 'is') + ' out' : ''}.`;
  })();

  return (
    <div className="ct ld">
      <div className="ld-head">
        <span className="ld-round">
          Round <strong>{view.round}</strong> · <strong>{view.total}</strong> dice on the table
        </span>
        <span className="ld-rules">
          {wild && <span className="chip">Ones wild</span>}
          {view.rules.spotOn && <span className="chip">Spot on</span>}
        </span>
      </div>

      <div className="ct-seats">
        {view.players.map((id, i) => {
          if (i === seat) return null;
          const out = view.diceCounts[i] === 0;
          const theirLast = [...view.bids].reverse().find((b) => b.by === i);
          return (
            <Seat
              key={id}
              room={room}
              id={id}
              active={bidding && view.turn === i}
              out={out}
              tag={out ? 'out' : bidding && view.turn === i ? 'bidding' : theirLast ? `bid ${bidText(theirLast)}` : undefined}
            >
              <Cup count={view.diceCounts[i]} />
            </Seat>
          );
        })}
      </div>

      <div className="ld-table">
        {showReveal && rv ? (
          <div className="ld-reveal" key={`r${view.round}:${view.seq}`}>
            <div className="ld-reveal-title">
              {who(rv.caller)} called {rv.kind === 'spot' ? '“Spot on!”' : '“Liar!”'} on {rv.bidder === seat ? 'your' : `${name(rv.bidder)}’s`}{' '}
              <span className="ld-bidinline">
                {rv.bid.qty} × <Die face={rv.bid.face} size="xs" />
              </span>
            </div>
            <div className="ld-reveal-rows">
              {rv.dice.map((d, i) =>
                d.length === 0 ? null : (
                  <div key={i} className={`ld-reveal-row${rv.loser === i ? ' lost' : ''}`} style={{ ['--pc' as string]: room.players.find((p) => p.id === view.players[i])?.color }}>
                    <span className="ld-reveal-name">{who(i)}</span>
                    <span className="ld-reveal-dice">
                      {d.map((v, k) => (
                        <Die key={k} face={v} size="sm" className={`ld-flip${counts(v) ? (v === rv.bid.face ? ' hit' : ' hit wild') : ' miss'}`} style={{ ['--k' as string]: i * 0.6 + k * 0.12 }} />
                      ))}
                    </span>
                  </div>
                ),
              )}
            </div>
            <div className="ld-verdict" style={{ ['--k' as string]: rv.dice.length * 0.6 + 0.6 }}>
              <span className="ld-count">
                {rv.actual} × <Die face={rv.bid.face} size="xs" />
              </span>
              <span>{outcome}</span>
            </div>
          </div>
        ) : (
          <div className="ld-bidding">
            {last ? (
              <div className="ld-current" key={view.bids.length} aria-label={`Current bid: ${bidText(last)} by ${who(last.by)}`}>
                <span className="ld-current-by">{who(last.by)} {last.by === seat ? 'bid' : 'bids'}</span>
                <span className="ld-current-bid">
                  <span className="ld-qty">{last.qty}</span>
                  <span className="ld-times">×</span>
                  <Die face={last.face} size="lg" />
                </span>
              </div>
            ) : (
              <div className="ld-current empty">
                <span className="ld-current-by">No bids yet</span>
                <span className="ld-opener">{view.turn === seat ? 'You open' : `${name(view.turn)} opens`}</span>
              </div>
            )}
            {view.bids.length === 0 && rv && <div className="ld-lastround">Last round: {outcome}</div>}
            {view.bids.length > 0 && (
              <ol className="ld-history" aria-label="Bids this round">
                {view.bids.map((b, i) => (
                  <li key={i} className={i === view.bids.length - 1 ? 'latest' : ''} style={{ ['--pc' as string]: room.players.find((p) => p.id === view.players[b.by])?.color }}>
                    <span className="ld-hdot" />
                    {b.qty}×<Die face={b.face} size="xs" />
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}
        <TableLog lines={view.log.map((e) => ({ key: e.seq, text: logText(e, who) }))} max={3} />
      </div>

      {view.phase === 'reveal' && !over && (
        <div className="ct-actions">
          {seated && view.diceCounts[seat] > 0 && (
            <button className="btn btn-primary btn-lg" disabled={view.ready[seat]} onClick={() => send({ type: 'ready' })}>
              {view.ready[seat] ? 'Waiting for others…' : 'Next round'}
            </button>
          )}
          <span className="ld-next">
            Next round in <Secs deadline={view.deadline} />
          </span>
        </div>
      )}

      <div className="ct-spacer" />

      {seated && (
        <div className="ct-mine">
          <div className="ct-mine-head">
            <span className="ct-label">Your cup · {mine.length} {mine.length === 1 ? 'die' : 'dice'}</span>
          </div>
          <Prompt mine={myTurn}>{prompt}</Prompt>
          <div className="ld-mine" aria-label="Your dice">
            {mine.length === 0 && <span className="ld-empty">No dice left</span>}
            {mine.map((v, i) => (
              <Die key={`${view.round}:${i}`} face={v} size="lg" className={`ld-rolled${myTurn && cur && (v === cur.face || (wild && cur.face !== 1 && v === 1)) ? ' match' : ''}`} style={{ ['--k' as string]: i * 0.07 }} />
            ))}
          </div>
          {myTurn && (
            <div className="ld-picker">
              <div className="ld-faces" role="radiogroup" aria-label="Face">
                {[1, 2, 3, 4, 5, 6].map((f) => {
                  const ok = minQty(prev, f, view.total, wild) != null;
                  return (
                    <button
                      key={f}
                      type="button"
                      role="radio"
                      aria-checked={cur?.face === f}
                      aria-label={`Bid on ${FACE_PLURAL[f]}`}
                      className={`ld-face${cur?.face === f ? ' sel' : ''}`}
                      disabled={!ok}
                      onClick={() => chooseFace(f)}
                    >
                      <Die face={f} size="sm" />
                    </button>
                  );
                })}
              </div>
              <div className="ld-qtyrow">
                <button type="button" className="btn ld-step" aria-label="Fewer dice" disabled={!cur || !!bidError(prev, { qty: cur.qty - 1, face: cur.face }, view.total, wild)} onClick={() => stepQty(-1)}>
                  −
                </button>
                <span className="ld-qtyval" aria-live="polite">
                  {cur ? cur.qty : '–'} <span className="ld-times">×</span> {cur && <Die face={cur.face} size="sm" />}
                </span>
                <button type="button" className="btn ld-step" aria-label="More dice" disabled={!cur || cur.qty >= view.total} onClick={() => stepQty(1)}>
                  +
                </button>
              </div>
              <div className="ct-actions">
                <button className="btn btn-primary btn-lg" disabled={!cur} onClick={() => cur && send({ type: 'bid', qty: cur.qty, face: cur.face })}>
                  {cur ? `Bid ${bidText(cur)}` : 'No higher bid'}
                </button>
                {last && (
                  <button className="btn btn-lg ld-liar" onClick={() => send({ type: 'liar' })}>
                    Liar!
                  </button>
                )}
                {last && view.rules.spotOn && (
                  <button className="btn btn-lg" onClick={() => send({ type: 'spot' })}>
                    Spot on
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
      {!seated && <Prompt>{prompt}</Prompt>}
    </div>
  );
}
