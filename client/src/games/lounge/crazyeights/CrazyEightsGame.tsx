/**
 * Crazy Eights at the lounge table. The stock and the discard pile sit side by side in the middle; plays fly
 * in from the seats onto the discard (an 8 gets a banner naming the new suit, and the suit chip beside the
 * pile changes), draws fly from the stock to the seat, passes pop up over the seats, and a hand down to one
 * card says so. When the stock runs dry the discards are swept back into it. Going out gets a banner, and
 * the round ends with a sheet of what everyone was left holding.
 *
 * Replayed from the game log (each round starts with a "round" note) on the timeline, so moves that arrive
 * in one jump still play out one after another.
 */
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { handPoints, playable, type EightsLog, type EightsView } from '../../../../../shared/games/crazyeights.ts';
import { SUITS, SUIT_NAME, SUIT_SYMBOL, rankLabel, rankOf, sortBySuit, suitOf, type Card, type Suit } from '../../../../../shared/games/cards.ts';
import type { TurnClockView } from '../../../../../shared/games/turntimer.ts';
import type { GameProps } from '../../types.ts';
import { useCountdown, useTurnAlert } from '../../common.tsx';
import { CardHand, CardRow } from '../../cards/Cards.tsx';
import { AmbienceToggle, Banner, Bubble, LoungeStage, Plate, TableCard, useLoungeAmbience, useWidth, type BannerSpec, type Pt } from '../Kit.tsx';
import { lsfx } from '../sfx.ts';
import { useTimeline, type Moment } from '../timeline.ts';
import { BackFan, FlyingBack } from '../cardroom/Room.tsx';
import { ringLayout } from '../cardroom/ring.ts';
import './crazyeights.css';

const RED: Record<Suit, boolean> = { c: false, d: true, h: true, s: false };
const DEAL_MS = 1100;
const BUBBLE_MS = 1200;

/** This round's log entries (they follow its "round" note); `whole` is false if that note has scrolled off. */
export function roundEntries(log: EightsLog[], round: number): { entries: EightsLog[]; whole: boolean } {
  for (let i = log.length - 1; i >= 0; i--) {
    const e = log[i];
    if (e.kind === 'round') return e.round === round ? { entries: log.slice(i + 1), whole: true } : { entries: [], whole: true };
  }
  return { entries: log, whole: false };
}

function Secs({ deadline }: { deadline: number | null }) {
  const left = useCountdown(deadline);
  return left == null ? null : <span className="lg-secs">{Math.ceil(left / 1000)}s</span>;
}

/** The stock: a squared-up stack of backs you can tap to draw from. */
function Stock({ at, count, w, onDraw, hot }: { at: Pt; count: number; w: number; onDraw?: () => void; hot: boolean }) {
  const h = Math.round(w * 1.4);
  const layers = Math.min(5, Math.ceil(count / 6));
  return (
    <button type="button" className={`ce2-stock${hot ? ' hot' : ''}`} style={{ left: at.x, top: at.y, width: w, height: h }} disabled={!onDraw} onClick={onDraw} aria-label={`Draw from the stock (${count} card${count === 1 ? '' : 's'})`}>
      {Array.from({ length: layers }, (_, k) => (
        <i key={k} style={{ width: w, height: h, transform: `translate(${k * 1.2}px, ${-k * 1.8}px)` }} />
      ))}
      {count === 0 && <span className="ce2-empty">empty</span>}
      <b className="cr-fan-n">{count}</b>
    </button>
  );
}

export default function CrazyEightsGame({ view: v, room, me, send, nameOf }: GameProps<EightsView>) {
  const [wrap, width] = useWidth<HTMLDivElement>();
  const portrait = width > 0 && width < 640;
  const n = v.players.length;
  const seat = v.players.indexOf(me);
  const seated = seat >= 0 && !!v.hand;
  const bottom = seat >= 0 ? seat : 0;
  const L = useMemo(() => ringLayout(n, bottom, portrait), [n, bottom, portrait]);
  const { begin, rerender } = useTimeline();
  const tl = begin();
  const R = Math.max(1, v.round);
  const rp = `r${R}:`;
  tl.prune((k) => k.startsWith(rp) || k.startsWith('g:'));

  const over = v.phase === 'over';
  const multi = v.rules.target > 0;
  const who = (i: number) => (i === seat ? 'You' : nameOf(v.players[i]));
  const verb = (i: number, you: string, them: string) => (i === seat ? you : them);
  const turnClock = (v as EightsView & { turnClock?: TurnClockView | null }).turnClock ?? null;
  const [ambience, toggleAmbience] = useLoungeAmbience(!over);
  const S = L.seats;
  const fromSeat = (i: number) => (i === seat ? L.hand : S[i].backs);
  const gapX = portrait ? 58 : 70;
  const stockAt: Pt = { x: L.centre.x - gapX, y: L.centre.y - 10 };
  const discardAt: Pt = { x: L.centre.x + gapX, y: L.centre.y - 10 };
  const cw = L.cardW * 1.1;

  const banners: (BannerSpec & { m: Moment; end: Moment })[] = [];
  const banner = (key: string, m: Moment, hold: number, spec: Omit<BannerSpec, 'key'>) => banners.push({ ...spec, key, m, end: tl.follow(`${key}:end`, m, hold) });
  const bubbles: { key: string; at: Pt; text: string; hot?: boolean; m: Moment }[] = [];
  const over_ = (i: number): Pt => ({ x: S[i].plate.x, y: S[i].plate.y - 26 });
  const flights: ReactNode[] = [];

  const { entries, whole } = roundEntries(v.log, v.round);
  const fresh0 = whole && !entries.some((e) => e.kind === 'play' || e.kind === 'draw');

  // ================= the deal =================

  const dealM = tl.at(
    `${rp}deal`,
    200,
    DEAL_MS,
    () => {
      lsfx.riffle();
      for (let k = 0; k < 7; k++) setTimeout(lsfx.deal, 380 + k * 85);
    },
    R === 1 && fresh0 && v.phase === 'play',
  );
  const dealt = tl.past(dealM);
  if (dealt && dealM.fresh && tl.now < dealM.at + DEAL_MS) {
    for (let r = 0; r < 3; r++) v.players.forEach((_, i) => flights.push(<FlyingBack key={`deal:${r}:${i}`} from={stockAt} to={fromSeat(i)} w={L.backW + 6} delay={(r * n + i) * 0.05} rot={S[i].rot} />));
  }

  // ================= the round so far =================

  // Hand sizes after each play, worked back from the sizes now (to spot a last card).
  const after = new Map<number, number>();
  {
    const cnt = [...v.handCounts];
    for (let k = entries.length - 1; k >= 0; k--) {
      const e = entries[k];
      if (e.kind === 'play') after.set(e.seq, cnt[e.by]++);
      else if (e.kind === 'draw') cnt[e.by] = Math.max(0, cnt[e.by] - 1);
    }
  }
  const pendingPlay = Array(n).fill(0);
  const pendingDraw = Array(n).fill(0);
  const hiddenMine = new Set<Card>();
  const playM = new Map<Card, { m: Moment; by: number }>();
  let shownSuit: Suit | null = null;
  let allPlaysPast = true;
  let myDraws: Card[] = [];
  for (const e of entries) {
    const key = `${rp}${e.seq}`;
    if (!(e.kind === 'draw' && e.by === seat)) myDraws = [];
    switch (e.kind) {
      case 'play': {
        const m = tl.at(key, 150, e.suit ? 1100 : 420, () => {
          lsfx.deal();
          setTimeout(lsfx.flip, 160);
          if (e.suit) setTimeout(lsfx.neon, 300);
        });
        playM.set(e.card, { m, by: e.by });
        if (!tl.past(m)) {
          pendingPlay[e.by]++;
          allPlaysPast = false;
        } else shownSuit = e.suit ?? suitOf(e.card);
        if (e.suit) {
          banner(`${key}:b`, m, 1100, { title: 'Crazy 8!', sub: `${who(e.by)} ${verb(e.by, 'call', 'calls')} ${SUIT_NAME[e.suit]} ${SUIT_SYMBOL[e.suit]}`, tone: 'pink' });
        }
        if (after.get(e.seq) === 1) bubbles.push({ key: `${key}:last`, at: over_(e.by), text: 'Last card!', hot: true, m });
        break;
      }
      case 'draw': {
        const m = tl.at(key, 80, 360, lsfx.deal);
        if (!tl.past(m)) {
          pendingDraw[e.by]++;
          if (e.by === seat && e.card) hiddenMine.add(e.card);
        } else if (e.by === seat && e.card) myDraws.push(e.card);
        if (m.fresh && tl.past(m) && tl.now < m.at + 600) flights.push(<FlyingBack key={`draw:${e.seq}`} from={stockAt} to={fromSeat(e.by)} w={L.backW + 6} rot={S[e.by].rot} />);
        break;
      }
      case 'pass': {
        const m = tl.at(key, 120, 300, lsfx.knock);
        bubbles.push({ key, at: over_(e.by), text: 'Pass', m });
        break;
      }
      case 'reshuffle': {
        const m = tl.at(key, 200, 750, lsfx.riffle);
        bubbles.push({ key, at: { x: stockAt.x, y: stockAt.y - 56 }, text: 'Reshuffled', m });
        if (m.fresh && tl.past(m) && tl.now < m.at + 700) for (let k = 0; k < 5; k++) flights.push(<FlyingBack key={`rs:${e.seq}:${k}`} from={discardAt} to={stockAt} w={L.backW + 6} delay={k * 0.07} />);
        break;
      }
      case 'out': {
        const m = tl.at(key, 250, 1300, e.by === seat ? lsfx.win : lsfx.neon);
        banner(`${key}:b`, m, 1300, { title: `${who(e.by)} ${verb(e.by, 'go', 'goes')} out!`, sub: 'Last card played', tone: 'gold' });
        break;
      }
      case 'blocked': {
        const m = tl.at(key, 250, 1300, lsfx.sting);
        banner(`${key}:b`, m, 1300, { title: 'Blocked', sub: 'Nobody can move — the lowest hand wins', tone: 'cyan' });
        break;
      }
      default:
        break;
    }
  }
  const suitNow: Suit = allPlaysPast ? v.suit : (shownSuit ?? v.suit);

  // ================= the end of a round =================

  const lr = v.last;
  const ended = (v.phase === 'roundEnd' || over) && !!lr;
  const endM = ended ? tl.at(`${rp}end`, 400, 1300, lsfx.sting) : null;
  if (endM && lr) {
    const w = lr.winner;
    banner(`${rp}endb`, endM, 1300, {
      title: w == null ? 'A tie' : `${who(w)} ${verb(w, 'win', 'wins')} the round`,
      sub: w == null ? 'Tied for the lowest hand — nobody scores' : multi ? `+${lr.points} points` : lr.blocked ? 'Lowest hand' : 'Emptied the hand first',
      tone: 'gold',
    });
  }
  const sheet = !!endM && tl.past(tl.follow(`${rp}end:sheet`, endM, 1300));
  const top = Math.max(...v.scores);
  const winners = v.players.map((_, i) => i).filter((i) => v.scores[i] === top);
  const gameOver = over && multi && sheet ? tl.at('g:over', 300, 1500, lsfx.sting) : null;
  if (gameOver) banner('g:over', gameOver, 1500, { title: winners.length > 1 ? 'A tie' : `${who(winners[0])} ${verb(winners[0], 'win', 'wins')}`, sub: `${top} points`, tone: 'gold' });

  // ================= the table now =================

  const now = tl.now;
  const busy = tl.busy;
  const playing = v.phase === 'play' && !over;
  const turnSeat = playing && !busy ? v.turn : -1;
  const handShown = v.handCounts.map((c, i) => Math.max(0, c - pendingDraw[i] + pendingPlay[i]));
  const stockShown = v.stockCount + pendingDraw.reduce((a, b) => a + b, 0);
  const discards = v.discardTop.filter((c) => {
    const p = playM.get(c);
    return !p || tl.past(p.m);
  });
  const discardCards = discards.map((c, k) => {
    const p = playM.get(c);
    const tilt = ((c.charCodeAt(0) * 7 + c.charCodeAt(1) * 3) % 15) - 7;
    const topCard = k === discards.length - 1;
    return (
      <TableCard
        key={`d:${c}`}
        card={c}
        at={{ x: discardAt.x + (k - discards.length + 1) * 3, y: discardAt.y - k * 2, r: tilt }}
        from={p && p.m.fresh ? { ...fromSeat(p.by), r: S[p.by].rot } : null}
        flip={!p || p.by !== seat}
        w={cw}
        glow={topCard && rankOf(c) === '8'}
        z={10 + k}
      />
    );
  });

  // ================= your panel =================

  const hand = (v.hand ?? []).filter((c) => !hiddenMine.has(c));
  const myTurn = seated && playing && v.turn === seat;
  const canAct = myTurn && !busy;
  useTurnAlert(canAct);
  const pile = { discard: v.discardTop, suit: v.suit };
  const canPlay = (c: Card) => playable(pile, c);
  const anyPlay = hand.some(canPlay);
  const [eight, setEight] = useState<Card | null>(null);
  useEffect(() => {
    if (!myTurn) setEight(null);
  }, [myTurn]);
  const act = async (a: unknown) => {
    const r = await send(a);
    if (r.ok) setEight(null);
  };
  const play = (c: Card, suit?: Suit) => act(suit ? { type: 'play', card: c, suit } : { type: 'play', card: c });
  const tap = (c: Card) => {
    if (!canAct || !canPlay(c)) return;
    if (rankOf(c) === '8' && hand.length > 1) setEight(eight === c ? null : c);
    else play(c);
  };
  const draw = canAct && v.can?.draw ? () => act({ type: 'draw' }) : undefined;
  const topCard = v.discardTop[v.discardTop.length - 1];
  const suitChanged = !!topCard && rankOf(topCard) === '8';

  let prompt: ReactNode;
  if (over) prompt = !sheet || busy ? 'Last plays…' : multi ? (winners.includes(seat) ? 'You win!' : 'Game over') : lr?.winner === seat ? 'You win!' : 'Game over';
  else if (!dealt) prompt = 'Dealing…';
  else if (v.phase === 'roundEnd') prompt = busy ? 'Last plays…' : `Round ${R} done`;
  else if (!myTurn) prompt = `${who(v.turn)} to play`;
  else if (busy) prompt = 'Your turn…';
  else if (eight) prompt = 'Name the suit to follow';
  else if (anyPlay)
    prompt = (
      <>
        Play a <b className={RED[v.suit] ? 'ce2-red' : ''}>{SUIT_SYMBOL[v.suit]}</b>
        {suitChanged ? '' : ` or a ${rankLabel(rankOf(topCard))}`}, or an 8
      </>
    );
  else if (v.can?.draw) prompt = v.rules.draw === 'one' && v.drawn === 0 ? 'Nothing to play — draw a card' : 'Nothing to play — keep drawing';
  else prompt = 'Nothing to play — pass';

  const felt = useId().replace(/:/g, '');
  const current = banners.find((b) => b.m.fresh && b.m.at <= now && now < b.end.at) ?? null;
  const color = (i: number) => room.players.find((x) => x.id === v.players[i])?.color ?? '#888';
  const sheetOrder = lr ? [...v.players.keys()].sort((a, b) => (a === lr.winner ? -1 : b === lr.winner ? 1 : handPoints(lr.hands[a]) - handPoints(lr.hands[b]))) : [];

  return (
    <MotionConfig reducedMotion="user">
      <div className="lg ce2" ref={wrap}>
        <div className="lg-head">
          <span>{multi ? <>Round <strong>{R}</strong> · first to {v.rules.target}</> : 'One round'}</span>
          <span className="ce2-rule">{v.rules.draw === 'one' ? 'Draw one' : 'Draw until you can play'}</span>
          <AmbienceToggle on={ambience} onToggle={toggleAmbience} />
        </div>

        <LoungeStage w={L.w} h={L.h} width={width} maxHeight={typeof window === 'undefined' ? 600 : portrait ? Math.max(400, window.innerHeight - 400) : Math.max(280, window.innerHeight - 450)} label="Crazy Eights table">
          <div className="lg-table" style={{ ...L.table, borderRadius: '50%' }} aria-hidden>
            <div className="lg-rail" />
            <div className="lg-felt" />
            <div className="lg-neon" />
          </div>
          <svg className="lg-print" viewBox={`0 0 ${L.w} ${L.h}`} aria-hidden>
            <defs>
              <path id={felt} d={`M${L.centre.x - 120} ${L.centre.y + 150} Q${L.centre.x} ${L.centre.y + 172} ${L.centre.x + 120} ${L.centre.y + 150}`} fill="none" />
            </defs>
            <text className="small">
              <textPath href={`#${felt}`} startOffset="50%" textAnchor="middle">
                CRAZY EIGHTS · 8s ARE WILD
              </textPath>
            </text>
          </svg>

          <Stock at={stockAt} count={stockShown} w={cw} onDraw={draw} hot={!!draw && !anyPlay} />
          {discardCards}
          <AnimatePresence>
            {dealt && (
              <motion.span
                key={`suit:${suitNow}`}
                className={`ce2-suit${RED[suitNow] ? ' red' : ''}${suitChanged && allPlaysPast ? ' called' : ''}`}
                style={{ left: discardAt.x + cw * 0.95, top: discardAt.y - cw * 0.55 }}
                initial={{ scale: 0.4, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.4, opacity: 0 }}
                transition={{ duration: 0.25 }}
                role="img"
                aria-label={`Suit to follow: ${SUIT_NAME[suitNow]}`}
              >
                {SUIT_SYMBOL[suitNow]}
              </motion.span>
            )}
          </AnimatePresence>

          {dealt && v.players.map((_, i) => (i === seat ? null : <BackFan key={`fan:${i}`} at={S[i].backs} count={handShown[i]} w={L.backW} rot={S[i].rot} />))}

          {v.players.map((id, i) => (
            <Plate
              key={id}
              room={room}
              id={id}
              at={S[i].plate}
              chips={null}
              me={i === seat}
              active={i === turnSeat}
              out={false}
              tag={
                <>
                  {playing && handShown[i] === 1 ? 'last card! · ' : ''}
                  {multi ? `${v.scores[i]} pt${v.scores[i] === 1 ? '' : 's'}` : `${handShown[i]} card${handShown[i] === 1 ? '' : 's'}`}
                </>
              }
              clock={turnClock?.player === id ? turnClock : null}
            />
          ))}
          {flights}
          <AnimatePresence>
            {bubbles
              .filter((b) => b.m.fresh && tl.past(b.m) && now < b.m.at + BUBBLE_MS)
              .map((b) => (
                <Bubble key={b.key} at={b.at} hot={b.hot}>
                  {b.text}
                </Bubble>
              ))}
          </AnimatePresence>

          {sheet && lr && !(gameOver && gameOver.fresh && !tl.past(gameOver)) && (
            <div className="cr-sheet ce2-sheet" style={{ left: L.centre.x, top: L.centre.y }}>
              <h3>{over && multi ? 'Final scores' : over ? 'Final hands' : `After round ${R}`}</h3>
              <table>
                <thead>
                  <tr>
                    <th scope="col">Player</th>
                    <th scope="col">Left holding</th>
                    <th scope="col">Points</th>
                    {multi && <th scope="col">Total</th>}
                  </tr>
                </thead>
                <tbody>
                  {sheetOrder.map((i) => {
                    const h = lr.hands[i];
                    return (
                      <tr key={v.players[i]} className={`${i === seat ? 'me' : ''}${i === lr.winner ? ' best' : ''}`} style={{ ['--pc' as string]: color(i) }}>
                        <td>
                          {i === lr.winner ? '🏆 ' : ''}
                          <span className="dot" />
                          {who(i)}
                        </td>
                        <td className="ce2-left">{h.length ? <CardRow cards={sortBySuit(h)} size="xs" overlap={h.length > 5} /> : <span className="zero">—</span>}</td>
                        <td className={i === lr.winner ? 'moon' : 'zero'}>{i === lr.winner ? `+${lr.points}` : handPoints(h)}</td>
                        {multi && <td>{v.scores[i]}</td>}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <AnimatePresence>
            {current && (
              <Banner
                key={current.key}
                spec={current}
                onSkip={() => {
                  tl.skip();
                  rerender();
                }}
              />
            )}
          </AnimatePresence>
        </LoungeStage>

        <div className={`lg-mine${canAct ? ' turn' : ''}`}>
          <div className="lg-prompt" aria-live="polite">
            {prompt}
          </div>
          {seated && playing && dealt && (
            <>
              {eight && canAct && (
                <div className="lg-row ce2-suits" role="group" aria-label="Pick a suit">
                  {SUITS.map((x) => (
                    <button key={x} type="button" className={`lg-act ce2-suitbtn${RED[x] ? ' red' : ''}`} aria-label={`Call ${SUIT_NAME[x]}`} onClick={() => play(eight, x)}>
                      <span aria-hidden>{SUIT_SYMBOL[x]}</span> {SUIT_NAME[x]}
                    </button>
                  ))}
                </div>
              )}
              <div className={`cr-hand${dealM.fresh && now < dealM.at + DEAL_MS + 900 ? ' dealing' : ''}`}>
                <CardHand cards={sortBySuit(hand)} selected={eight ? [eight] : []} onToggle={myTurn ? tap : undefined} playable={myTurn ? canPlay : undefined} fresh={myDraws} />
              </div>
              {myTurn && (v.can?.draw || v.can?.pass) && (
                <div className="lg-row">
                  {v.can?.draw && (
                    <button type="button" className={`lg-act${anyPlay ? '' : ' primary'}`} disabled={!canAct} onClick={() => act({ type: 'draw' })}>
                      Draw
                    </button>
                  )}
                  {v.can?.pass && (
                    <button type="button" className="lg-act" disabled={!canAct} onClick={() => act({ type: 'pass' })}>
                      Pass
                    </button>
                  )}
                </div>
              )}
            </>
          )}
          {v.phase === 'roundEnd' && !over && (
            <div className="lg-row">
              {seated && (
                <button type="button" className="lg-act primary" disabled={v.ready[seat] || busy} onClick={() => act({ type: 'ready' })}>
                  {v.ready[seat] ? 'Waiting for others…' : 'Next round'}
                </button>
              )}
              <span className="lg-prompt">
                Next round in <Secs deadline={v.deadline} />
              </span>
            </div>
          )}
        </div>
      </div>
    </MotionConfig>
  );
}
