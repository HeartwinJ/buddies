/**
 * Blackjack at the lounge table. The server state jumps (a whole deal arrives at once); the timeline replays each
 * update as a short show: cards fly out of the shoe one by one, players' calls pop up over their seats, busts
 * and blackjacks are stamped, the dealer turns the hole card and draws, then the chips are paid and swept.
 * Actions unlock once the show has caught up with the game.
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, MotionConfig } from 'motion/react';
import { BET_MS, BET_STEP, MIN_BET, handValue, isBlackjack, type BjHand, type BjLog, type BjView, type Outcome } from '../../../../../shared/games/blackjack.ts';
import type { Card } from '../../../../../shared/games/cards.ts';
import type { TurnClockView } from '../../../../../shared/games/turntimer.ts';
import type { GameProps } from '../../types.ts';
import { useCountdown, useTurnAlert } from '../../common.tsx';
import { serverNow } from '../../../net.ts';
import {
  AmbienceToggle,
  Banner,
  Bubble,
  ChipButton,
  ChipStack,
  FloatUp,
  LoungeStage,
  Plate,
  Shoe,
  Stamp,
  TableCard,
  Tray,
  fmt,
  useLoungeAmbience,
  useWidth,
  type BannerSpec,
  type Pt,
} from '../Kit.tsx';
import { lsfx } from '../sfx.ts';
import { useTimeline, type Moment } from '../timeline.ts';
import { bjLayout, cardAt, dealerCardAt, handCentre, payoutAt, stackAt } from './layout.ts';
import './blackjack.css';

const CHIPS = [10, 50, 100, 500];
const OUTCOME: Record<Outcome, string> = { blackjack: 'Blackjack!', win: 'Win', push: 'Push', lose: 'Lose', bust: 'Bust' };
const BUBBLE_MS = 1300;
/** A dealt card has flown in and turned over. */
const LAND_MS = 700;
/** Joining later than this into a betting round skips its banner. */
const LATE_JOIN_MS = 1500;
const BUBBLE: Partial<Record<BjLog['kind'], { text: string; hot?: boolean; sound: () => void }>> = {
  hit: { text: 'Hit', sound: lsfx.knock },
  stand: { text: 'Stand', sound: lsfx.wave },
  double: { text: 'Double!', hot: true, sound: () => lsfx.chips(3) },
  split: { text: 'Split!', hot: true, sound: () => lsfx.chips(3) },
};

/** "7/17" for a soft total, "BJ" for a natural. */
export function totalText(cards: Card[], natural: boolean) {
  if (!cards.length) return '';
  const { total, soft } = handValue(cards);
  if (natural && cards.length === 2 && total === 21) return 'BJ';
  return soft && total < 21 ? `${total - 10}/${total}` : String(total);
}

/** Stable ids for a seat's cards (they survive a split: the moved card keeps its id). */
export function seatCardIds(hand: number, seat: number, hands: BjHand[]): string[][] {
  const seen = new Map<string, number>();
  return hands.map((h) =>
    h.cards.map((c) => {
      const n = seen.get(c) ?? 0;
      seen.set(c, n + 1);
      return `h${hand}:c:${seat}:${c}:${n}`;
    }),
  );
}

const dealerLine = (text: string): { spec: Omit<BannerSpec, 'key'>; hold: number; sound: () => void } | null => {
  const bust = /busts with (\d+)/.exec(text);
  if (bust) return { spec: { title: 'Dealer busts!', sub: `with ${bust[1]}`, tone: 'pink' }, hold: 1300, sound: lsfx.sting };
  if (/blackjack/i.test(text)) return { spec: { title: 'Dealer blackjack', sub: 'Only another blackjack pushes', tone: 'pink' }, hold: 1400, sound: lsfx.sting };
  const stands = /stands on (\d+)/.exec(text);
  if (stands) return { spec: { title: `Dealer stands on ${stands[1]}` }, hold: 950, sound: lsfx.neon };
  return null;
};

function Secs({ deadline }: { deadline: number | null }) {
  const left = useCountdown(deadline);
  return left == null ? null : <span className="lg-secs">{Math.ceil(left / 1000)}s</span>;
}

export default function BlackjackGame({ view: v, room, me, send, nameOf }: GameProps<BjView>) {
  const [wrap, width] = useWidth<HTMLDivElement>();
  const portrait = width > 0 && width < 640;
  const n = v.players.length;
  const L = useMemo(() => bjLayout(n, portrait), [n, portrait]);
  const printId = useId().replace(/:/g, '');
  const { begin, rerender } = useTimeline();
  const tl = begin();
  const H = v.handNo;
  const hp = `h${H}:`;
  tl.prune((k) => k.startsWith(hp) || k.startsWith('log:') || k.startsWith('g:'));

  const seat = v.players.indexOf(me);
  const seated = seat >= 0 && !v.left[seat];
  const over = v.phase === 'over' || room.status === 'ended';
  const who = (i: number) => (i === seat ? 'You' : nameOf(v.players[i]));
  const colorOf = (i: number) => room.players.find((p) => p.id === v.players[i])?.color ?? '#888';
  const turnClock = (v as BjView & { turnClock?: TurnClockView | null }).turnClock ?? null;

  const [ambience, toggleAmbience] = useLoungeAmbience(!over);

  // ================= the show: register everything in story order =================

  const banners: (BannerSpec & { m: Moment; end: Moment })[] = [];
  const banner = (key: string, spec: Omit<BannerSpec, 'key'>, hold: number, sound?: () => void, live = false) => {
    const m = tl.at(key, 150, hold, sound, live);
    banners.push({ ...spec, key, m, end: tl.follow(`${key}:end`, m, hold) });
  };

  // A new hand opens with a call for bets.
  // (Also when the game has just started: the table mounts with the first betting round.)
  const betJustOpened = v.phase === 'bet' && v.deadline != null && serverNow() - (v.deadline - BET_MS) < LATE_JOIN_MS;
  if (v.phase === 'bet') banner(`${hp}bet`, { title: 'Place your bets', sub: `Hand ${H} of ${v.totalHands}` }, 1100, lsfx.neon, betJustOpened);

  // Players' calls (and a fresh shoe) come before the cards they bring.
  const bubbles: { key: string; seat: number; text: string; hot?: boolean; m: Moment; end: Moment }[] = [];
  for (const e of v.log) {
    const key = `log:${e.seq}`;
    if (e.kind === 'shuffle') banner(key, { title: 'Fresh shoe', sub: 'The dealer shuffles' }, 1200, lsfx.riffle);
    const b = BUBBLE[e.kind];
    if (b && 'by' in e) {
      const m = tl.at(key, 100, 280, b.sound);
      bubbles.push({ key, seat: e.by, text: b.text, hot: b.hot, m, end: tl.follow(`${key}:end`, m, BUBBLE_MS) });
    }
  }

  // Bets land before the deal (the last bet and the deal arrive together).
  const betIn = (i: number) => tl.at(`${hp}betin:${i}`, 0, 0, () => lsfx.chips(3));
  v.players.forEach((_, i) => {
    if (v.phase === 'bet' ? v.betPlaced[i] : (v.hands[i] ?? []).length) betIn(i);
  });

  // Cards: the opening deal goes round the table twice (players, then the dealer), then everything else.
  const ids = v.hands.map((hs, i) => seatCardIds(H, i, hs));
  const dealt = (id: string, faceUp: boolean, gap = 170) =>
    tl.at(id, gap, 0, () => {
      lsfx.deal();
      if (faceUp) setTimeout(lsfx.flip, 320);
    });
  for (let r = 0; r < 2; r++) {
    v.hands.forEach((hs, i) => {
      const id = hs.length === 2 ? ids[i][r]?.[0] : ids[i][0]?.[r];
      if (id) dealt(id, true);
    });
    if (v.dealer.length > r) dealt(`${hp}d:${r}`, r === 0);
  }
  v.hands.forEach((hs, i) => hs.forEach((_, k) => ids[i][k].forEach((id) => dealt(id, true, 250))));
  const flip = v.dealer[1] != null ? tl.at(`${hp}flip`, 300, 450, lsfx.flip) : null;
  for (let j = 2; j < v.dealer.length; j++) dealt(`${hp}d:${j}`, true, 350);

  // Stamps once the deciding card has landed.
  const stamps: { key: string; at: Pt; kind: 'bust' | 'gold'; text: string; m: Moment }[] = [];
  const bustAt = new Map<string, Moment>();
  v.hands.forEach((hs, i) =>
    hs.forEach((h, k) => {
      const c = handCentre(L, i, k, hs.length);
      if (handValue(h.cards).total > 21) {
        const m = tl.at(`${hp}bust:${i}:${k}`, 750, 450, lsfx.bust);
        bustAt.set(`${i}:${k}`, m);
        stamps.push({ key: `bust:${i}:${k}`, at: c, kind: 'bust', text: 'BUST', m });
      } else if (hs.length === 1 && !h.split && isBlackjack(h.cards)) {
        stamps.push({ key: `bj:${i}`, at: { x: c.x + 6, y: c.y + 4 }, kind: 'gold', text: 'BLACKJACK', m: tl.at(`${hp}bj:${i}`, 700, 500, lsfx.blackjack) });
      }
    }),
  );

  // The dealer's verdict.
  for (const e of v.log) {
    if (e.kind !== 'dealer') continue;
    const d = dealerLine(e.text);
    if (d) banner(`log:${e.seq}`, d.spec, d.hold, d.sound);
  }

  // Settling up: outcomes, payouts from the tray, then everyone gathers their chips.
  const settled = v.hands.some((hs) => hs.some((h) => h.outcome));
  const mine = seat >= 0 ? (v.hands[seat] ?? []) : [];
  const settleSound = () => {
    const outs = (seat >= 0 ? mine : v.hands.flat()).map((h) => h.outcome);
    if (outs.some((o) => o === 'win' || o === 'blackjack')) lsfx.win();
    else if (outs.some((o) => o === 'push')) lsfx.chips(2);
    else if (outs.length) lsfx.lose();
  };
  const settle = settled ? tl.at(`${hp}settle`, 300, 1500, settleSound) : null;
  const home = settle ? tl.follow(`${hp}home`, settle, 1400) : null;
  const settledNow = !!settle && tl.past(settle);
  const homeNow = !!home && tl.past(home);

  const gameOver = over ? tl.at('g:over', 400, 1500, lsfx.sting) : null;
  if (over && gameOver) {
    const top = Math.max(...v.chips);
    const leaders = v.players.map((_, i) => i).filter((i) => v.chips[i] === top && !v.left[i]);
    const sub = top === 0 ? 'The house wins' : leaders.length === 1 ? `${who(leaders[0])} ${leaders[0] === seat ? 'take' : 'takes'} the table` : 'A tie at the top';
    banners.push({ key: 'g:over', title: 'Game over', sub, tone: 'gold', m: gameOver, end: tl.follow('g:over:end', gameOver, 1500) });
  }

  const busy = tl.busy;
  const now = tl.now;
  const current = banners.find((b) => b.m.fresh && b.m.at <= now && now < b.end.at) ?? null;

  // ================= table pieces =================

  const cards: ReactNode[] = [];
  const pills: ReactNode[] = [];
  v.hands.forEach((hs, i) =>
    hs.forEach((h, k) => {
      const c = handCentre(L, i, k, hs.length);
      const moments = ids[i][k].map((id) => tl.at(id));
      const visible = h.cards.filter((_, j) => tl.past(moments[j]));
      const landed = h.cards.filter((_, j) => tl.past(tl.follow(`${ids[i][k][j]}:land`, moments[j], LAND_MS)));
      const bust = bustAt.get(`${i}:${k}`);
      const lost = (bust && tl.past(bust)) || (settledNow && (h.outcome === 'lose' || h.outcome === 'bust'));
      const natural = hs.length === 1 && !h.split && isBlackjack(h.cards);
      h.cards.forEach((card, j) => {
        const m = moments[j];
        if (!tl.past(m)) return;
        const sideways = h.doubled && j === h.cards.length - 1 && j >= 2;
        cards.push(
          <TableCard
            key={ids[i][k][j]}
            card={card}
            at={cardAt(L, c, j, visible.length, sideways)}
            from={m.fresh ? { ...L.shoe, r: -30 } : null}
            w={L.cardW}
            dim={!!lost}
            glow={natural && landed.length === 2}
            z={10 + j}
            exitTo={{ ...L.discard, r: 40 }}
          />,
        );
      });
      if (landed.length) {
        const outcome = settledNow ? h.outcome : null;
        const cls = lost ? 'lose' : outcome === 'win' || outcome === 'blackjack' ? 'win' : outcome === 'push' ? 'push' : natural && landed.length === 2 ? 'win' : '';
        pills.push(
          <div key={`pill:${i}:${k}`} className={`lg-pill ${cls}`} style={{ left: c.x, top: c.y - L.cardW * 1.05 }}>
            {outcome ? `${OUTCOME[outcome]} · ${totalText(h.cards, natural)}` : totalText(landed, natural && landed.length === 2)}
          </div>,
        );
      }
    }),
  );
  const flipped = !!flip && tl.past(flip);
  const dealerMoments = v.dealer.map((_, j) => tl.at(`${hp}d:${j}`));
  const dealerShown = v.dealer.filter((_, j) => tl.past(dealerMoments[j])).length;
  v.dealer.forEach((c, j) => {
    const m = dealerMoments[j];
    if (!tl.past(m)) return;
    const hole = j === 1;
    cards.push(
      <TableCard
        key={`${hp}d:${j}`}
        card={hole && !flipped ? null : c}
        up={!hole || flipped}
        at={dealerCardAt(L, j, dealerShown)}
        from={m.fresh ? { ...L.shoe, r: -30 } : null}
        w={L.cardW}
        z={10 + j}
        exitTo={{ ...L.discard, r: 40 }}
      />,
    );
  });
  const dealerKnown = v.dealer.filter((c, j): c is Card => !!c && tl.past(tl.follow(`${hp}d:${j}:land`, dealerMoments[j], LAND_MS)) && (j !== 1 || flipped));
  if (dealerKnown.length) {
    const t = handValue(dealerKnown).total;
    pills.push(
      <div key="pill:dealer" className={`lg-pill ${t > 21 ? 'lose' : ''}`} style={{ left: L.dealer.x, top: L.dealer.y - L.cardW * 1.05 }}>
        {t > 21 ? `Bust · ${t}` : totalText(dealerKnown, false)}
      </div>,
    );
  }

  // Chips on the felt.
  const stacks: ReactNode[] = [];
  const floats: ReactNode[] = [];
  const [pending, setPending] = useState(0);
  const myChips = seat >= 0 ? v.chips[seat] : 0;
  const canBet = seated && !over && v.phase === 'bet' && v.bets[seat] === null && myChips >= MIN_BET;
  v.players.forEach((_, i) => {
    const plate = L.seats[i].plate;
    const fromFor = (m: Moment) => (m.fresh ? (i === seat ? L.you : plate) : null);
    if (v.phase === 'bet') {
      if (i === seat && canBet && pending > 0) stacks.push(<ChipStack key={`${hp}ghost`} amount={pending} at={L.seats[i].circle} ghost />);
      const amount = i === seat ? v.bets[i] : v.betPlaced[i] ? null : undefined;
      if (amount === undefined || amount === 0 || (i === seat && amount === null)) return;
      const m = betIn(i);
      if (tl.past(m)) stacks.push(<ChipStack key={`${hp}stack:${i}:0`} amount={amount} at={L.seats[i].circle} from={fromFor(m)} />);
      return;
    }
    const hs = v.hands[i] ?? [];
    hs.forEach((h, k) => {
      const m = k === 0 ? betIn(i) : tl.at(`${hp}splitin:${i}`, 0, 0, () => lsfx.chips(3));
      if (!tl.past(m)) return;
      const bust = bustAt.get(`${i}:${k}`);
      const swept = bust ? tl.follow(`${hp}sweep:${i}:${k}`, bust, 650) : null;
      const winner = h.outcome === 'win' || h.outcome === 'blackjack';
      let to: Pt | null = null;
      let delay = 0;
      if (swept && tl.past(swept)) to = L.tray;
      else if (settledNow && h.outcome === 'lose') {
        to = L.tray;
        delay = 0.1 * i;
      } else if (homeNow && (winner || h.outcome === 'push')) to = plate;
      const base = h.doubled ? h.bet / 2 : h.bet;
      stacks.push(<ChipStack key={`${hp}stack:${i}:${k}`} amount={base} at={stackAt(L, i, k, hs.length)} from={fromFor(m)} to={to} delay={delay} />);
      if (h.doubled) {
        const dm = tl.at(`${hp}dbl:${i}:${k}`, 0, 0);
        if (tl.past(dm)) stacks.push(<ChipStack key={`${hp}stack:${i}:${k}:x`} amount={base} at={stackAt(L, i, k, hs.length, true)} from={dm.fresh ? plate : null} to={to} delay={delay} />);
      }
      if (settledNow && winner) {
        const won = h.payout - h.bet;
        const p = payoutAt(L, i);
        stacks.push(
          <ChipStack key={`${hp}pay:${i}:${k}`} amount={won} at={{ x: p.x - k * 26, y: p.y }} from={settle!.fresh ? L.tray : null} to={homeNow ? plate : null} />,
        );
      }
    });
    if (settle && settle.fresh && settledNow && !homeNow) {
      const net = hs.reduce((a, h) => a + h.payout - h.bet, 0);
      if (net > 0) floats.push(<FloatUp key={`${hp}float:${i}`} at={{ x: L.seats[i].circle.x, y: L.seats[i].circle.y - 44 }}>+{fmt(net)}</FloatUp>);
    }
  });

  // Seats.
  const turnSeat = v.phase === 'play' && !busy ? (v.turn?.seat ?? -1) : -1;
  const chipsDelay = settle && !homeNow ? Math.max(0, home!.at - now + 300) : 0;

  // ================= your panel =================

  const myTurn = seated && !over && v.phase === 'play' && v.turn?.seat === seat;
  const canAct = myTurn && !busy;
  useTurnAlert(canAct || canBet);

  const lastBet = useRef(0);
  useEffect(() => {
    setPending(0);
  }, [H]);
  useEffect(() => {
    const b = seat >= 0 ? v.bets[seat] : null;
    if (b) lastBet.current = b;
  }, [seat, v.bets]);
  const maxBet = myChips - (myChips % BET_STEP);
  const addChip = (d: number) => {
    lsfx.chips(1);
    setPending((p) => Math.min(maxBet, p + d));
  };
  const placeBet = (amount: number) => {
    lsfx.chips(3);
    void send({ type: 'bet', amount });
  };

  let prompt: ReactNode;
  if (over) prompt = 'Game over';
  else if (v.phase === 'bet') {
    if (!seated) prompt = 'Players are placing bets';
    else if (myChips < MIN_BET) prompt = 'You’re out of chips — watching this hand';
    else if (v.bets[seat] !== null) {
      const waiting = v.players.filter((_, i) => !v.left[i] && v.chips[i] >= MIN_BET && !v.betPlaced[i]).length;
      prompt = (
        <>
          Bet <b>{fmt(v.bets[seat] ?? 0)}</b> locked in · waiting for {waiting} more
        </>
      );
    } else prompt = pending ? <>Your bet: <b>{fmt(pending)}</b></> : 'Tap chips to place your bet';
  } else if (v.phase === 'play') {
    const t = v.turn!;
    if (busy) prompt = 'Dealing…';
    else if (myTurn) {
      const h = v.hands[seat][t.hand];
      const label = v.hands[seat].length > 1 ? `Hand ${t.hand + 1}` : 'Your hand';
      prompt = (
        <>
          {label}: <b>{totalText(h.cards, false)}</b> — hit or stand?
        </>
      );
    } else prompt = `${who(t.seat)}’s turn`;
  } else if (v.phase === 'dealer') prompt = 'The dealer plays…';
  else if (busy) prompt = 'Settling up…';
  else if (seat >= 0 && mine.length) {
    const net = mine.reduce((a, h) => a + h.payout - h.bet, 0);
    prompt = net > 0 ? <>You won <b>{fmt(net)}</b></> : net < 0 ? `You lost ${fmt(-net)}` : 'You got your bet back';
  } else prompt = `Hand ${H} done`;

  const standings = over && gameOver && tl.past(gameOver) ? [...v.players.keys()].sort((a, b) => v.chips[b] - v.chips[a]) : null;

  return (
    <MotionConfig reducedMotion="user">
      <div className={`lg bj2${L.compact ? ' lg-compact' : ''}`} ref={wrap}>
        <div className="lg-head">
          <span>
            Hand <strong>{Math.max(1, H)}</strong> of {v.totalHands}
          </span>
          <span>
            {v.decks} deck{v.decks > 1 ? 's' : ''} · dealer {v.hitSoft17 ? 'hits' : 'stands on'} soft 17
          </span>
          <AmbienceToggle on={ambience} onToggle={toggleAmbience} />
        </div>

        <LoungeStage w={L.w} h={L.h} width={width} maxHeight={portrait ? 900 : typeof window === 'undefined' ? 600 : Math.max(380, window.innerHeight * 0.66)} label="Blackjack table">
          <div
            className="lg-table"
            style={{ ...L.table, borderRadius: `0 0 ${L.table.width / 2}px ${L.table.width / 2}px / 0 0 ${L.table.height}px ${L.table.height}px` }}
            aria-hidden
          >
            <div className="lg-rail" />
            <div className="lg-felt" />
            <div className="lg-neon" />
          </div>
          <svg className="lg-print" viewBox={`0 0 ${L.w} ${L.h}`} aria-hidden>
            <path id={printId} d={L.print.d} fill="none" />
            <text textAnchor="middle">
              <textPath href={`#${printId}`} startOffset="50%">
                BLACKJACK PAYS 3 TO 2
              </textPath>
            </text>
            <text className="small" x={L.print.rule.x} y={L.print.rule.y} textAnchor="middle">
              DEALER {v.hitSoft17 ? 'HITS' : 'STANDS ON'} SOFT 17
            </text>
          </svg>
          <Tray at={L.tray} />
          <Shoe at={L.shoe} />
          {L.seats.map((s, i) => (
            <div key={`circle${i}`} className={`lg-circle${i === seat ? ' me' : ''}${i === turnSeat ? ' turn' : ''}`} style={{ left: s.circle.x, top: s.circle.y }} aria-hidden />
          ))}
          {stacks}
          <AnimatePresence>{cards}</AnimatePresence>
          {pills}
          {stamps.map((s) => tl.past(s.m) && <Stamp key={s.key} at={s.at} kind={s.kind} fresh={s.m.fresh}>{s.text}</Stamp>)}
          {L.seats.map((s, i) => (
            <Plate
              key={v.players[i]}
              room={room}
              id={v.players[i]}
              at={s.plate}
              chips={v.chips[i]}
              chipsDelay={chipsDelay}
              me={i === seat}
              active={i === turnSeat}
              out={v.left[i]}
              tag={v.left[i] ? 'left' : v.chips[i] < MIN_BET && !(v.hands[i] ?? []).length ? 'out of chips' : undefined}
              clock={turnClock?.player === v.players[i] ? turnClock : null}
            />
          ))}
          <AnimatePresence>
            {bubbles
              .filter((b) => b.m.fresh && tl.past(b.m) && now < b.end.at)
              .map((b) => (
                <Bubble key={b.key} at={{ x: L.seats[b.seat].plate.x, y: L.seats[b.seat].plate.y - 26 }} hot={b.hot}>
                  {b.text}
                </Bubble>
              ))}
          </AnimatePresence>
          {floats}
          {standings && (
            <div className="lg-standings" style={{ left: L.w / 2, top: L.portrait ? 360 : 300 }}>
              <h3>Final chips</h3>
              <ol>
                {standings.map((i, r) => (
                  <li key={v.players[i]} style={{ ['--pc' as string]: colorOf(i) }}>
                    <span className="pos">{r === 0 && v.chips[i] > 0 ? '🏆' : r + 1}</span>
                    <span className="dot" />
                    <span className="nm">{who(i)}</span>
                    <b>{fmt(v.chips[i])}</b>
                  </li>
                ))}
              </ol>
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

        <div className={`lg-mine${canAct || canBet ? ' turn' : ''}`}>
          <div className="lg-prompt" aria-live="polite">
            {prompt}
          </div>
          {canBet && (
            <>
              <div className="lg-row">
                {CHIPS.map((c) => (
                  <ChipButton key={c} value={c} onClick={() => addChip(c)} disabled={pending + c > maxBet} />
                ))}
              </div>
              <div className="lg-row">
                <button type="button" className="lg-act ghost" onClick={() => setPending(0)} disabled={!pending}>
                  Clear
                </button>
                {lastBet.current >= MIN_BET && lastBet.current <= maxBet && !pending && (
                  <button type="button" className="lg-act" onClick={() => placeBet(lastBet.current)}>
                    Rebet {fmt(lastBet.current)}
                  </button>
                )}
                <button type="button" className="lg-act ghost" onClick={() => setPending(maxBet)}>
                  All in
                </button>
                <button type="button" className="lg-act primary" disabled={pending < MIN_BET} onClick={() => placeBet(pending)}>
                  Bet {fmt(pending)}
                </button>
              </div>
            </>
          )}
          {v.phase === 'bet' && !over && (
            <span className="lg-prompt">
              Bets close in <Secs deadline={v.deadline} />
            </span>
          )}
          {myTurn && (
            <div className="lg-row">
              <button type="button" className="lg-act primary" disabled={!canAct || !v.can.hit} onClick={() => void send({ type: 'hit' })}>
                Hit
              </button>
              <button type="button" className="lg-act" disabled={!canAct || !v.can.stand} onClick={() => void send({ type: 'stand' })}>
                Stand
              </button>
              <button type="button" className="lg-act hot" disabled={!canAct || !v.can.double} onClick={() => void send({ type: 'double' })}>
                Double
              </button>
              <button type="button" className="lg-act hot" disabled={!canAct || !v.can.split} onClick={() => void send({ type: 'split' })}>
                Split
              </button>
            </div>
          )}
          {v.phase === 'settle' && !over && (
            <div className="lg-row">
              {seated && (
                <button type="button" className="lg-act primary" disabled={v.ready[seat]} onClick={() => void send({ type: 'ready' })}>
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
