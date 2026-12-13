/**
 * Hearts at the lounge table. Each hand opens with a deal; passed cards sit face down in front of each seat
 * until everyone has chosen, then fly to their new owners. Played cards fly in from the seats (yours from your
 * hand under the table); when the trick is complete the winning card lights up and the trick is swept onto the
 * winner's pile, where their points for the hand are counted. "Hearts broken", "takes the Queen" and "shot the
 * moon" get banners; between hands a score sheet comes up over the table.
 *
 * The state has no log: moments are keyed by hand, trick and seat, so whatever arrives in one jump (a trick
 * completed and cleared between two updates) still plays in order.
 */
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { AnimatePresence, MotionConfig } from 'motion/react';
import { QUEEN, cardPoints, passTarget, trickWinner, type HeartsView, type PassDir, type TrickPlay } from '../../../../../shared/games/hearts.ts';
import { cardLabel, type Card } from '../../../../../shared/games/cards.ts';
import type { TurnClockView } from '../../../../../shared/games/turntimer.ts';
import type { GameProps } from '../../types.ts';
import { useCountdown, useTurnAlert } from '../../common.tsx';
import { CardHand } from '../../cards/Cards.tsx';
import { AmbienceToggle, Banner, Bubble, LoungeStage, Plate, TableCard, lerp, useLoungeAmbience, useWidth, type BannerSpec } from '../Kit.tsx';
import { lsfx } from '../sfx.ts';
import { useTimeline, type Moment } from '../timeline.ts';
import { BackFan, FeltNote, FlyingBack, WonPile } from '../cardroom/Room.tsx';
import { ringLayout } from '../cardroom/ring.ts';
import './hearts.css';

const DIR_WORD: Record<PassDir, string> = { left: 'left', right: 'right', across: 'across', hold: 'hold' };
const DIR_ARROW: Record<PassDir, string> = { left: '←', right: '→', across: '↑', hold: '•' };
const ordinal = (n: number) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;
const isHeart = (c: Card) => c[1] === 'h';
const DEAL_MS = 1100;
const BUBBLE_MS = 1300;

function Secs({ deadline }: { deadline: number | null }) {
  const left = useCountdown(deadline);
  return left == null ? null : <span className="lg-secs">{Math.ceil(left / 1000)}s</span>;
}

const playSound = () => {
  lsfx.deal();
  setTimeout(lsfx.flip, 180);
};

export default function HeartsGame({ view: v, room, me, send, nameOf }: GameProps<HeartsView>) {
  const [wrap, width] = useWidth<HTMLDivElement>();
  const portrait = width > 0 && width < 640;
  const n = v.players.length;
  const seat = v.players.indexOf(me);
  const seated = seat >= 0 && !!v.cards;
  const bottom = seat >= 0 ? seat : 0;
  const L = useMemo(() => ringLayout(n, bottom, portrait), [n, bottom, portrait]);
  const { begin, rerender } = useTimeline();
  const tl = begin();
  const H = Math.max(1, v.hand);
  const hp = `h${H}:`;
  tl.prune((k) => k.startsWith(hp) || k.startsWith('g:'));

  const over = v.phase === 'over';
  const who = (i: number) => (i === seat ? 'You' : nameOf(v.players[i]));
  const verb = (i: number, you: string, them: string) => (i === seat ? you : them);
  const turnClock = (v as HeartsView & { turnClock?: TurnClockView | null }).turnClock ?? null;
  const [ambience, toggleAmbience] = useLoungeAmbience(!over);
  const S = L.seats;
  /** Where a seat's cards come from: their fan, or your hand under the table. */
  const fromSeat = (i: number) => (i === seat ? L.hand : S[i].backs);

  const banners: (BannerSpec & { m: Moment; end: Moment })[] = [];
  const banner = (key: string, m: Moment, hold: number, spec: Omit<BannerSpec, 'key'>) => banners.push({ ...spec, key, m, end: tl.follow(`${key}:end`, m, hold) });
  const bubbles: { key: string; seat: number; text: string; hot?: boolean; m: Moment }[] = [];
  const flights: ReactNode[] = [];

  // ================= the deal =================

  const firstDeal = H === 1 && v.phase === 'pass' && v.passed.every((x) => !x);
  const dealM = tl.at(
    `${hp}deal`,
    200,
    DEAL_MS,
    () => {
      lsfx.riffle();
      for (let k = 0; k < 7; k++) setTimeout(lsfx.deal, 380 + k * 85);
    },
    firstDeal,
  );
  const dealt = tl.past(dealM);
  if (dealt && dealM.fresh && tl.now < dealM.at + DEAL_MS) {
    for (let r = 0; r < 4; r++) v.players.forEach((_, i) => flights.push(<FlyingBack key={`deal:${r}:${i}`} from={L.centre} to={fromSeat(i)} w={L.backW + 6} delay={(r * n + i) * 0.06} rot={S[i].rot} />));
  }

  // ================= the pass =================

  const passing = v.passDir !== 'hold';
  const passM = passing && v.phase !== 'pass' ? tl.at(`${hp}pass`, 250, 900, lsfx.slide) : null;
  const passDone = !!passM && tl.past(passM);
  /** Passed cards waiting in front of each seat. */
  const passStacks: ReactNode[] = [];
  if (passing && dealt && !passDone && (v.phase === 'pass' || passM)) {
    v.players.forEach((_, i) => {
      if (v.phase === 'pass' && !v.passed[i]) return;
      const m = tl.at(`${hp}passed:${i}`, 0, 250, lsfx.deal);
      if (!tl.past(m)) return;
      const mine = i === seat && !!v.myPass;
      const spot = lerp(S[i].play, S[i].plate, 0.25);
      for (let k = 0; k < 3; k++) {
        passStacks.push(
          <TableCard
            key={`${hp}pass:${i}:${k}`}
            card={mine ? v.myPass![k] : null}
            up={mine}
            at={{ x: spot.x + (k - 1) * L.cardW * 0.32, y: spot.y, r: (k - 1) * 6 }}
            from={m.fresh ? { ...fromSeat(i), r: S[i].rot } : null}
            w={L.cardW * 0.8}
            z={6 + k}
            exitTo={{ ...fromSeat(passTarget(v.passDir, i, n)), r: 0 }}
          />,
        );
      }
    });
  }

  // ================= tricks =================

  const tricks: { k: number; plays: TrickPlay[]; collected: boolean }[] = [];
  if (v.lastTrick && v.tricksPlayed > 0) tricks.push({ k: v.tricksPlayed - 1, plays: v.lastTrick.plays, collected: true });
  if (v.trick.length) tricks.push({ k: v.tricksPlayed, plays: v.trick, collected: false });

  const onTable: ReactNode[] = [];
  const pendingPts = Array(n).fill(0);
  const pendingTricks = Array(n).fill(0);
  /** Cards still on their way from a seat's fan to the table. */
  const flyingIn = Array(n).fill(0);
  let queenPending = false;
  let leaderShown: number | null = null;
  // Joining after hearts were broken: that's old news.
  if (v.heartsBroken && !tl.primed) tl.at(`${hp}broken`);
  for (const t of tricks) {
    const complete = t.plays.length === n;
    const winner = complete ? trickWinner(t.plays) : -1;
    const moments = t.plays.map((p, j) => {
      const m = tl.at(`${hp}t${t.k}:${p.by}`, j === 0 ? 300 : 140, 380, playSound);
      if (isHeart(p.card) && v.heartsBroken) {
        const b = tl.at(`${hp}broken`, 120, 900, () => (lsfx.heart(), setTimeout(lsfx.heart, 450)));
        banner(`${hp}broken`, b, 900, { title: 'Hearts broken', sub: `${who(p.by)} ${verb(p.by, 'play', 'plays')} the first heart`, tone: 'pink' });
      }
      if (!tl.past(m)) flyingIn[p.by]++;
      if (p.card === QUEEN) bubbles.push({ key: `${hp}q:${t.k}`, seat: p.by, text: 'Q♠!', hot: true, m });
      return m;
    });
    const wonM = complete ? tl.at(`${hp}t${t.k}:won`, 280, 650, winner === seat ? lsfx.chips : undefined) : null;
    const sweepM = t.collected ? tl.at(`${hp}t${t.k}:sweep`, 150, 450, lsfx.slide) : null;
    const swept = !!sweepM && tl.past(sweepM);
    const pts = t.plays.reduce((a, p) => a + cardPoints(p.card), 0);
    const hasQueen = t.plays.some((p) => p.card === QUEEN);
    if (t.collected && !swept) {
      pendingPts[winner] += pts;
      pendingTricks[winner] += 1;
      if (hasQueen) queenPending = true;
    }
    if (hasQueen && t.collected && sweepM) {
      const q = tl.at(`${hp}queen`, 100, 1200, lsfx.sting);
      banner(`${hp}queen`, q, 1200, { title: `${who(winner)} ${verb(winner, 'take', 'takes')} the Queen`, sub: '13 points', tone: 'pink' });
    }
    const lit = !!wonM && tl.past(wonM);
    if (!swept) {
      if (tl.past(moments[0])) leaderShown = t.plays[0].by;
      t.plays.forEach((p, j) => {
        if (!tl.past(moments[j])) return;
        onTable.push(
          <TableCard
            key={`${hp}t${t.k}:${p.by}`}
            card={p.card}
            at={{ ...S[p.by].play, r: ((p.by * 7 + t.k * 3) % 9) - 4 }}
            from={moments[j].fresh ? { ...fromSeat(p.by), r: S[p.by].rot } : null}
            flip={p.by !== seat}
            w={L.cardW}
            glow={lit && p.by === winner}
            dim={lit && p.by !== winner}
            z={10 + j}
            exitTo={{ ...S[winner >= 0 ? winner : p.by].pile, r: 0 }}
          />,
        );
      });
    }
  }

  // ================= the end of a hand =================

  const ended = v.phase === 'handEnd' || over;
  const rec = ended ? v.history[v.history.length - 1] : null;
  const endM = rec ? tl.at(`${hp}end`, 400, 1300, rec.moon != null ? lsfx.blackjack : lsfx.neon) : null;
  if (rec && endM) {
    if (rec.moon != null) banner(`${hp}endb`, endM, 1300, { title: 'Shot the moon!', sub: `${who(rec.moon)} ${verb(rec.moon, 'take', 'takes')} all 26 — everyone else scores 26`, tone: 'gold' });
    else {
      const low = Math.min(...rec.scored);
      const clean = v.players.map((_, i) => i).filter((i) => rec.scored[i] === low);
      banner(`${hp}endb`, endM, 1300, { title: `Hand ${H}`, sub: low === 0 ? `Clean: ${clean.map(who).join(', ')}` : `Fewest points: ${clean.map(who).join(', ')}`, tone: 'cyan' });
    }
  }
  // The sheet comes up once the banner has had its moment.
  const sheet = !!endM && tl.past(tl.follow(`${hp}end:sheet`, endM, 1300));
  const best = Math.min(...v.scores);
  const winners = v.players.map((_, i) => i).filter((i) => v.scores[i] === best);
  const gameOver = over && sheet ? tl.at('g:over', 300, 1500, lsfx.sting) : null;
  if (gameOver)
    banner('g:over', gameOver, 1500, {
      title: winners.length > 1 ? 'A tie' : `${who(winners[0])} ${verb(winners[0], 'win', 'wins')}`,
      sub: `Lowest score: ${best}`,
      tone: 'gold',
    });

  // ================= the table now =================

  const now = tl.now;
  const busy = tl.busy;
  const ptsShown = v.points.map((p, i) => p - pendingPts[i]);
  const tricksShown = v.tricks.map((t, i) => t - pendingTricks[i]);
  const queenShown = v.queen != null && !queenPending ? v.queen : null;
  const playing = v.phase === 'play' && !over;
  const turnSeat = playing && !v.paused && !busy ? v.turn : v.phase === 'pass' && !busy ? -2 : -1;

  const handShown = v.handCounts.map((c, i) => c + flyingIn[i]);

  // ================= your panel =================

  const hand = v.cards ?? [];
  const myTurn = seated && playing && !v.paused && v.turn === seat;
  const canPlay = myTurn && !busy;
  const choosing = v.phase === 'pass' && seated && !v.myPass && dealt;
  // Passing is simultaneous: no need to wait for the table.
  const canPass = choosing;
  useTurnAlert(canPlay || canPass);
  const [sel, setSel] = useState<Card[]>([]);
  useEffect(() => setSel([]), [v.phase, v.hand, myTurn]);
  const selected = sel.filter((c) => hand.includes(c));
  const act = async (a: unknown) => {
    const r = await send(a);
    if (r.ok) setSel([]);
  };
  const toggle = (c: Card) => {
    if (choosing) {
      setSel((s) => (s.includes(c) ? s.filter((x) => x !== c) : [...s, c].slice(-3)));
      return;
    }
    if (!canPlay) return;
    if (selected.includes(c)) act({ type: 'play', card: c });
    else setSel([c]);
  };
  const passTo = seated && passing ? passTarget(v.passDir, seat, n) : -1;

  let prompt: ReactNode;
  if (over) prompt = busy || !gameOver ? 'Last hand…' : winners.includes(seat) ? 'You win — lowest score!' : 'Game over';
  else if (!dealt) prompt = 'Dealing…';
  else if (v.phase === 'handEnd') prompt = busy ? 'Last trick…' : `Hand ${H} done`;
  else if (v.phase === 'pass')
    prompt = !seated ? 'Players are choosing cards to pass' : v.myPass ? 'Waiting for the others to pass…' : <>Pick 3 cards to pass to <b>{who(passTo)}</b></>;
  else if (busy) prompt = myTurn ? 'Your turn…' : `${who(v.turn)} to play`;
  else if (v.paused) {
    const w = trickWinner(v.trick);
    prompt = `${who(w)} ${verb(w, 'take', 'takes')} the trick`;
  } else if (!myTurn) prompt = `${who(v.turn)} to play`;
  else if (v.tricksPlayed === 0 && v.trick.length === 0) prompt = 'Your lead — the 2♣';
  else if (v.trick.length === 0) prompt = v.heartsBroken ? 'Your lead' : 'Your lead — hearts aren’t broken yet';
  else prompt = v.legal.length && v.legal.every((c) => c[1] === v.trick[0].card[1]) ? 'Follow suit' : 'You can’t follow — play anything allowed';
  if (canPlay && selected.length) prompt = <>Tap <b>{cardLabel(selected[0])}</b> again, or press Play</>;

  const felt = useId().replace(/:/g, '');
  const current = banners.find((b) => b.m.fresh && b.m.at <= now && now < b.end.at) ?? null;
  const order = [...v.players.keys()].sort((a, b) => v.scores[a] - v.scores[b]);
  const color = (i: number) => room.players.find((x) => x.id === v.players[i])?.color ?? '#888';

  return (
    <MotionConfig reducedMotion="user">
      <div className="lg hr2" ref={wrap}>
        <div className="lg-head">
          <span>
            Hand <strong>{H}</strong>
          </span>
          <span>
            {DIR_ARROW[v.passDir]} {v.passDir === 'hold' ? 'hold' : `pass ${DIR_WORD[v.passDir]}`}
          </span>
          <span>
            Play to <strong>{v.target}</strong>
          </span>
          <span className={`hr2-broken${v.heartsBroken ? ' on' : ''}`} title={v.heartsBroken ? 'Hearts are broken' : 'Hearts not broken yet'}>
            ♥ {v.heartsBroken ? 'broken' : 'not broken'}
          </span>
          <AmbienceToggle on={ambience} onToggle={toggleAmbience} />
        </div>

        <LoungeStage w={L.w} h={L.h} width={width} maxHeight={typeof window === 'undefined' ? 600 : portrait ? Math.max(400, window.innerHeight - 400) : Math.max(280, window.innerHeight - 410)} label="Hearts table">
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
                HEARTS · PLAY TO {v.target}
              </textPath>
            </text>
          </svg>

          {v.phase === 'pass' && dealt && (
            <FeltNote at={L.centre}>
              <span className="cr-arrow">{DIR_ARROW[v.passDir]}</span>
              Pass three {DIR_WORD[v.passDir]}
              <small>
                {v.passed.filter(Boolean).length} of {n} ready
              </small>
            </FeltNote>
          )}

          {dealt &&
            v.players.map((_, i) =>
              i === seat ? null : <BackFan key={`fan:${i}`} at={S[i].backs} count={handShown[i]} w={L.backW} rot={S[i].rot} />,
            )}
          {dealt &&
            v.players.map((_, i) => (
              <WonPile key={`pile:${i}`} at={S[i].pile} count={tricksShown[i]} w={L.backW} hot={ptsShown[i] > 0}>
                {ptsShown[i] > 0 ? `♥ ${ptsShown[i]}${queenShown === i ? ' · Q♠' : ''}` : `${tricksShown[i]} trick${tricksShown[i] === 1 ? '' : 's'}`}
              </WonPile>
            ))}

          <AnimatePresence>
            {passStacks}
            {onTable}
          </AnimatePresence>

          {v.players.map((id, i) => (
            <Plate
              key={id}
              room={room}
              id={id}
              at={S[i].plate}
              chips={null}
              me={i === seat}
              active={i === turnSeat || (turnSeat === -2 && !v.passed[i])}
              tag={
                v.phase === 'pass' ? (
                  v.passed[i] ? 'passed ✓' : 'choosing…'
                ) : (
                  <>
                    {v.scores[i]} pt{v.scores[i] === 1 ? '' : 's'}
                    {leaderShown === i && playing ? ' · led' : ''}
                  </>
                )
              }
              clock={turnClock?.player === id ? turnClock : null}
            />
          ))}
          {flights}
          <AnimatePresence>
            {bubbles
              .filter((b) => b.m.fresh && tl.past(b.m) && now < b.m.at + BUBBLE_MS)
              .map((b) => (
                <Bubble key={b.key} at={{ x: S[b.seat].plate.x, y: S[b.seat].plate.y - 26 }} hot={b.hot}>
                  {b.text}
                </Bubble>
              ))}
          </AnimatePresence>

          {sheet && rec && !(gameOver && !tl.past(gameOver) && gameOver.fresh) && (
            <div className="cr-sheet" style={{ left: L.centre.x, top: L.centre.y }}>
              <h3>{over ? 'Final scores' : `After hand ${H}`}</h3>
              <table>
                <thead>
                  <tr>
                    <th scope="col">{over ? 'Place' : 'Player'}</th>
                    <th scope="col">Hand</th>
                    <th scope="col">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {order.map((i) => (
                    <tr key={v.players[i]} className={`${i === seat ? 'me' : ''}${v.scores[i] === best ? ' best' : ''}`} style={{ ['--pc' as string]: color(i) }}>
                      <td>
                        {over && <span>{v.scores[i] === best ? '🏆 ' : `${ordinal(order.findIndex((x) => v.scores[x] === v.scores[i]) + 1)} `}</span>}
                        <span className="dot" />
                        {who(i)}
                      </td>
                      <td className={rec.moon === i ? 'moon' : rec.scored[i] > 0 ? 'plus' : 'zero'}>{rec.moon === i ? '🌙 0' : rec.scored[i] > 0 ? `+${rec.scored[i]}` : '0'}</td>
                      <td>{v.scores[i]}</td>
                    </tr>
                  ))}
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

        <div className={`lg-mine${canPlay || canPass ? ' turn' : ''}`}>
          <div className="lg-prompt" aria-live="polite">
            {prompt}
          </div>
          {seated && !over && v.phase !== 'handEnd' && dealt && (
            <>
              <div className={`cr-hand${dealM.fresh && now < dealM.at + DEAL_MS + 900 ? ' dealing' : ''}`}>
                <CardHand
                  cards={hand}
                  selected={choosing ? selected : canPlay ? selected : (v.phase === 'pass' ? v.myPass : null) ?? []}
                  onToggle={choosing || myTurn ? toggle : undefined}
                  playable={myTurn ? (c) => v.legal.includes(c) : undefined}
                  fresh={passDone ? v.myReceived : []}
                />
              </div>
              {choosing && (
                <div className="lg-row">
                  <button type="button" className="lg-act primary" disabled={!canPass || selected.length !== 3} onClick={() => act({ type: 'pass', cards: selected })}>
                    {selected.length === 3 ? `Pass ${selected.map(cardLabel).join(' ')} to ${who(passTo)}` : `Pick ${3 - selected.length} more`}
                  </button>
                </div>
              )}
              {myTurn && (
                <div className="lg-row">
                  <button type="button" className="lg-act primary" disabled={!canPlay || selected.length !== 1} onClick={() => act({ type: 'play', card: selected[0] })}>
                    Play{selected.length ? ` ${cardLabel(selected[0])}` : ''}
                  </button>
                </div>
              )}
            </>
          )}
          {v.phase === 'handEnd' && !over && (
            <div className="lg-row">
              {seated && (
                <button type="button" className="lg-act primary" disabled={v.ready[seat] || busy} onClick={() => act({ type: 'ready' })}>
                  {v.ready[seat] ? 'Waiting for others…' : 'Next hand'}
                </button>
              )}
              <span className="lg-prompt">
                Next hand in <Secs deadline={v.deadline} />
              </span>
            </div>
          )}
        </div>
      </div>
    </MotionConfig>
  );
}
