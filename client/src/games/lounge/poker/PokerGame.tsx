/**
 * Texas Hold'em at the lounge table. The hand is replayed from the game log on the timeline: blinds and bets
 * slide out from the seats, calls pop up over them, folded cards go to the muck, bets are swept into the pot
 * before each street, and the board is dealt card by card. All-in runouts turn the hands face up and bring
 * the board out a street at a time (the server paces it). At the showdown the hands turn over in order, the
 * winning five light up, and each pot slides to its winners. Chip counts change when the chips arrive.
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, MotionConfig } from 'motion/react';
import { FOLD_SHOW_MS, SHOW_HAND_MS, SHOW_POT_MS, type PokerLog, type PokerView } from '../../../../../shared/games/poker.ts';
import type { Card } from '../../../../../shared/games/cards.ts';
import type { TurnClockView } from '../../../../../shared/games/turntimer.ts';
import type { GameProps } from '../../types.ts';
import { useCountdown, useTurnAlert } from '../../common.tsx';
import {
  AmbienceToggle,
  Banner,
  Bubble,
  ChipStack,
  FloatUp,
  LoungeStage,
  Plate,
  TableCard,
  fmt,
  useLoungeAmbience,
  useWidth,
  type BannerSpec,
  type Pt,
} from '../Kit.tsx';
import { lsfx } from '../sfx.ts';
import { useTimeline, type Moment } from '../timeline.ts';
import { holeAt, mineAt, pkLayout, potAt } from './layout.ts';
import './poker.css';

const ordinal = (n: number) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;
const BUBBLE_MS = 1300;
/** A bet has slid from the seat to its spot. */
const LAND_MS = 550;
const STREET: Record<'flop' | 'turn' | 'river', string> = { flop: 'Flop', turn: 'Turn', river: 'River' };

/** The current hand's log entries (a hand starts with its blinds); `whole` is false if the start was cut off. */
export function handEntries(log: PokerLog[]): { entries: PokerLog[]; whole: boolean } {
  let start = -1;
  for (let i = 0; i < log.length; i++) {
    if (log[i].kind === 'blind' && (i === 0 || log[i - 1].kind !== 'blind')) start = i > 0 && log[i - 1].kind === 'blinds' ? i - 1 : i;
  }
  return start < 0 ? { entries: log, whole: false } : { entries: log.slice(start), whole: true };
}

function Secs({ deadline }: { deadline: number | null }) {
  const left = useCountdown(deadline);
  return left == null ? null : <span className="lg-secs">{Math.ceil(left / 1000)}s</span>;
}

export default function PokerGame({ view: v, room, me, send, nameOf }: GameProps<PokerView>) {
  const [wrap, width] = useWidth<HTMLDivElement>();
  const portrait = width > 0 && width < 640;
  const n = v.seats.length;
  const seat = v.seats.findIndex((p) => p.id === me);
  const bottom = seat >= 0 ? seat : 0;
  const L = useMemo(() => pkLayout(n, bottom, portrait), [n, bottom, portrait]);
  const { begin, rerender } = useTimeline();
  const tl = begin();
  const H = v.hand;
  const hp = `h${H}:`;
  tl.prune((k) => k.startsWith(hp) || k.startsWith('log:') || k.startsWith('g:'));

  const over = v.street === 'over';
  const who = (i: number) => (i === seat ? 'You' : nameOf(v.seats[i].id));
  const verb = (i: number, you: string, them: string) => (i === seat ? you : them);
  const turnClock = (v as PokerView & { turnClock?: TurnClockView | null }).turnClock ?? null;
  const [ambience, toggleAmbience] = useLoungeAmbience(!over);
  const plateAt = (i: number) => L.seats[i].plate;

  // Hands seen face up this hand (a runout shows them; keep them up even if the showdown then mucks one).
  const seen = useRef<{ hand: number; holes: Map<number, Card[]> }>({ hand: H, holes: new Map() });
  if (seen.current.hand !== H) seen.current = { hand: H, holes: new Map() };
  v.seats.forEach((p, i) => p.hole && i !== seat && seen.current.holes.set(i, p.hole));
  // Where the runout began (log seq), to dress its streets.
  const runoutFrom = useRef<{ hand: number; seq: number } | null>(null);
  if (v.runout && runoutFrom.current?.hand !== H) runoutFrom.current = { hand: H, seq: v.seq };
  const runoutSeq = runoutFrom.current?.hand === H ? runoutFrom.current.seq : Infinity;

  // ================= replay the hand =================

  const { entries, whole } = handEntries(v.log);
  const outThisHand = new Set(entries.flatMap((e) => (e.kind === 'out' ? [e.by] : [])));
  const dealtIn = v.seats.map((p, i) => !p.out || outThisHand.has(i));

  const banners: (BannerSpec & { m: Moment; end: Moment })[] = [];
  const banner = (key: string, spec: Omit<BannerSpec, 'key'>, hold: number, sound?: () => void) => {
    const m = tl.at(key, 150, hold, sound);
    banners.push({ ...spec, key, m, end: tl.follow(`${key}:end`, m, hold) });
  };
  const bubbles: { key: string; seat: number; text: string; hot?: boolean; m: Moment; end: Moment }[] = [];
  const bubble = (key: string, i: number, text: string, sound: () => void, hot = false) => {
    const m = tl.at(key, 100, 380, sound);
    bubbles.push({ key, seat: i, text, hot, m, end: tl.follow(`${key}:end`, m, BUBBLE_MS) });
    return m;
  };

  // Hole cards go round from the left of the button, after the blinds.
  const holeMoments = new Map<string, Moment>();
  let dealt = false;
  const deal = () => {
    if (dealt) return;
    dealt = true;
    for (let r = 0; r < 2; r++) {
      for (let k = 1; k <= n; k++) {
        const i = (v.button + k) % n;
        if (!dealtIn[i]) continue;
        const key = `${hp}hole:${i}:${r}`;
        holeMoments.set(key, tl.at(key, 130, 0, () => (i === seat ? (lsfx.deal(), setTimeout(lsfx.flip, 320)) : lsfx.deal())));
      }
    }
  };

  // Shown state, as of now on the timeline.
  const run = Array(n).fill(0); // actual bet this round, per seat
  const committed = Array(n).fill(0); // actual chips in this hand, per seat
  const betShown = Array(n).fill(0);
  const committedShown = Array(n).fill(0);
  let potShown = 0;
  const foldedShown = new Set<number>();
  const boardShown: { card: Card; idx: number; m: Moment }[] = [];
  const flights: ReactNode[] = [];
  let cardsUp: Moment | null = null;
  const showCardsUp = () => {
    if (cardsUp) return;
    cardsUp = tl.at(`${hp}cardsup`, 250, 1000);
    banner(`${hp}cardsup:b`, { title: 'Cards up', sub: 'No more betting — run it out' }, 1100, lsfx.sting);
  };

  const putIn = (key: string, i: number, amount: number, m: Moment) => {
    run[i] += amount;
    committed[i] += amount;
    const land = tl.follow(`${key}:land`, m, LAND_MS);
    const target = run[i];
    if (tl.past(land)) {
      betShown[i] = Math.max(betShown[i], target);
      committedShown[i] += amount;
    } else if (m.fresh && tl.past(m)) {
      flights.push(<ChipStack key={`fly:${key}`} amount={amount} at={plateAt(i)} to={L.seats[i].bet} label={false} />);
    }
  };
  const sweep = (key: string) => {
    const m = tl.at(key, 250, 450, run.some((b) => b > 0) ? lsfx.slide : undefined);
    const before = [...run];
    run.fill(0);
    if (tl.past(m)) {
      potShown = committed.reduce((a, b) => a + b, 0);
      betShown.fill(0);
      if (m.fresh && tl.now < m.at + 700) before.forEach((b, i) => b > 0 && flights.push(<ChipStack key={`sw:${key}:${i}`} amount={b} at={L.seats[i].bet} to={L.pot} label={false} />));
    }
    return m;
  };

  for (const e of entries) {
    const key = `log:${e.seq}`;
    if (e.kind !== 'blind' && e.kind !== 'blinds') deal();
    if (e.seq > runoutSeq) showCardsUp();
    switch (e.kind) {
      case 'blinds':
        banner(key, { title: 'Blinds up', sub: `${fmt(e.sb)} / ${fmt(e.bb)}` }, 1200, lsfx.neon);
        break;
      case 'blind': {
        const m = bubble(key, e.by, `${e.big ? 'Big' : 'Small'} blind`, () => lsfx.chips(2));
        putIn(key, e.by, e.amount, m);
        break;
      }
      case 'fold': {
        const m = bubble(key, e.by, 'Fold', lsfx.deal);
        if (tl.past(m)) foldedShown.add(e.by);
        break;
      }
      case 'check':
        bubble(key, e.by, 'Check', lsfx.knock);
        break;
      case 'call': {
        const m = bubble(key, e.by, e.allIn ? 'All in!' : `Call ${fmt(e.amount)}`, () => lsfx.chips(3), e.allIn);
        putIn(key, e.by, e.amount, m);
        break;
      }
      case 'raise': {
        const m = bubble(key, e.by, e.allIn ? 'All in!' : e.bet ? `Bet ${fmt(e.to)}` : `Raise to ${fmt(e.to)}`, () => lsfx.chips(4), e.allIn);
        putIn(key, e.by, e.to - run[e.by], m);
        if (e.allIn) banner(`${key}:b`, { title: 'All in!', sub: `${who(e.by)} ${verb(e.by, 'push', 'pushes')} ${fmt(e.to)}`, tone: 'pink' }, 1000, lsfx.sting);
        break;
      }
      case 'street': {
        sweep(`${key}:sweep`);
        const inRunout = e.seq > runoutSeq;
        if (inRunout && e.street === 'river') banner(`${key}:b`, { title: 'River', sub: 'Last card', tone: 'pink' }, 800, () => (lsfx.heart(), setTimeout(lsfx.heart, 600)));
        else banner(`${key}:b`, { title: STREET[e.street], tone: inRunout ? 'pink' : 'cyan' }, inRunout ? 750 : 600, inRunout ? lsfx.heart : undefined);
        const base = e.street === 'flop' ? 0 : e.street === 'turn' ? 3 : 4;
        e.cards.forEach((card, j) => {
          const slow = inRunout && e.street === 'river';
          boardShown.push({ card, idx: base + j, m: tl.at(`${key}:c${j}`, slow ? 500 : 170, slow ? 900 : 0, () => (lsfx.deal(), setTimeout(lsfx.flip, 320))) });
        });
        break;
      }
      default:
        break; // wins and knockouts are told by the showdown below
    }
  }
  deal();
  if (v.runout) showCardsUp();

  // ================= the showdown =================

  const r = v.result && v.result.hand === H && (v.street === 'handEnd' || over) ? v.result : null;
  const showMoments = new Map<number, Moment>();
  let best: Moment | null = null;
  let muck: Moment | null = null;
  const pushes: Moment[] = [];
  const pushedWon = Array(n).fill(0);
  let showdownStarted = false;
  if (r) {
    const sw = sweep(`${hp}sweep`);
    showdownStarted = tl.past(sw);
    if (r.uncontested) {
      const w = r.won.findIndex((x) => x > 0);
      pushes.push(tl.at(`${hp}push:0`, 200, FOLD_SHOW_MS - 200, w === seat ? lsfx.win : () => lsfx.chips(4)));
    } else {
      r.shown.forEach((x, k) => showMoments.set(x.seat, tl.at(`${hp}show:${x.seat}`, k ? 0 : 200, SHOW_HAND_MS, lsfx.flip)));
      if (r.mucked.length) muck = tl.at(`${hp}muck`, 0, 300, lsfx.deal);
      best = tl.at(`${hp}best`, 150, 300, lsfx.blackjack);
      const main = r.pots[0];
      const winners = main.winners;
      const hand = r.shown.find((x) => x.seat === winners[0])?.name;
      const title = winners.length > 1 ? 'Split pot' : `${who(winners[0])} ${verb(winners[0], 'win', 'wins')} ${fmt(main.amount)}`;
      banner(`${hp}best:b`, { title, sub: hand ?? undefined, tone: 'gold' }, 1100, winners.includes(seat) ? lsfx.win : undefined);
      r.pots.forEach((_, k) => pushes.push(tl.at(`${hp}push:${k}`, 100, SHOW_POT_MS - 100, lsfx.slide)));
    }
    r.pots.forEach((pt, k) => {
      if (!tl.past(pushes[k])) return;
      const share = Math.floor(pt.amount / pt.winners.length);
      pt.winners.forEach((w, j) => (pushedWon[w] += share + (j === 0 ? pt.amount - share * pt.winners.length : 0)));
    });
  }
  // Knockouts once the pots are out.
  for (const e of entries) {
    if (e.kind !== 'out') continue;
    banner(`log:${e.seq}`, { title: `${who(e.by)} ${verb(e.by, 'are', 'is')} out`, sub: `Finished ${ordinal(e.place)}`, tone: 'pink' }, 1300, lsfx.lose);
  }
  const winnerIdx = v.seats.findIndex((p) => p.place === 1);
  const gameOver = over ? tl.at('g:over', 300, 1500, lsfx.sting) : null;
  if (over && gameOver && winnerIdx >= 0) {
    banners.push({ key: 'g:over', title: 'Game over', sub: `${who(winnerIdx)} ${verb(winnerIdx, 'take', 'takes')} every chip`, tone: 'gold', m: gameOver, end: tl.follow('g:over:end', gameOver, 1500) });
  }

  const busy = tl.busy;
  const now = tl.now;
  const current = banners.find((b) => b.m.fresh && b.m.at <= now && now < b.end.at) ?? null;
  const allPushed = !r || pushes.every((m) => tl.past(m));

  // ================= table pieces =================

  const bestPast = !!best && tl.past(best);
  const winnersAll = new Set(r?.pots.flatMap((p) => p.winners) ?? []);
  const bestCards = new Set(bestPast ? (r?.shown.filter((x) => winnersAll.has(x.seat)).flatMap((x) => x.best) ?? []) : []);
  const lit = (c: Card) => bestPast && bestCards.has(c);
  const dimmed = (c: Card) => bestPast && !bestCards.has(c);

  const cards: ReactNode[] = [];
  const names: ReactNode[] = [];
  v.seats.forEach((p, i) => {
    if (!dealtIn[i]) return;
    const mine = i === seat;
    const shownAt = showMoments.get(i);
    const upNow = mine || (!!cardsUp && tl.past(cardsUp) && seen.current.holes.has(i)) || (!!shownAt && tl.past(shownAt));
    const hole = mine ? p.hole : (seen.current.holes.get(i) ?? null);
    const folded = foldedShown.has(i);
    const mucked = !!muck && tl.past(muck) && r!.mucked.includes(i) && !seen.current.holes.has(i);
    for (let k = 0; k < 2; k++) {
      const key = `${hp}hole:${i}:${k}`;
      const m = holeMoments.get(key)!;
      if (!m || !tl.past(m)) continue;
      if (!mine && (folded || mucked)) continue; // off to the muck
      const c = hole?.[k] ?? null;
      cards.push(
        <TableCard
          key={key}
          card={upNow ? c : null}
          up={upNow}
          at={mine ? mineAt(L, k) : holeAt(L, i, k)}
          from={m.fresh ? { ...L.deck, r: -20 } : null}
          w={mine ? L.mineW : L.holeW}
          dim={(mine && (folded || mucked)) || (!!c && upNow && dimmed(c))}
          glow={!!c && upNow && lit(c)}
          z={mine ? 20 + k : 10 + k}
          exitTo={{ ...L.muck, r: 60 + k * 30 }}
        />,
      );
    }
    const x = r?.shown.find((s) => s.seat === i);
    if (x && shownAt && tl.past(shownAt)) {
      const at = mine ? { x: L.centre.x, y: L.mine[0].y - L.mineW * 0.95 } : { x: L.seats[i].hole.x, y: L.seats[i].hole.y + L.holeW * 1.05 };
      names.push(
        <div key={`name:${i}`} className={`lg-pill${bestPast ? (winnersAll.has(i) ? ' win' : ' lose') : ''}`} style={{ left: at.x, top: at.y }}>
          {x.name}
        </div>,
      );
    }
  });
  for (const b of boardShown) {
    if (!tl.past(b.m)) continue;
    cards.push(
      <TableCard key={`${hp}board:${b.idx}`} card={b.card} at={L.board[b.idx]} from={b.m.fresh ? { ...L.deck, r: -20 } : null} w={L.cardW} dim={dimmed(b.card)} glow={lit(b.card)} z={5} exitTo={{ ...L.muck, r: 40 }} />,
    );
  }

  // Chips: bets in front of the seats, the pot, and pots pushed to their winners.
  const stacks: ReactNode[] = [];
  v.seats.forEach((_, i) => betShown[i] > 0 && stacks.push(<ChipStack key={`${hp}bet:${i}`} amount={betShown[i]} at={L.seats[i].bet} />));
  if (r && showdownStarted) {
    r.pots.forEach((pt, k) => {
      const at = r.pots.length > 1 ? potAt(L, k, r.pots.length) : L.pot;
      const pm = pushes[k];
      if (!tl.past(pm)) {
        stacks.push(<ChipStack key={`${hp}pot:${k}`} amount={pt.amount} at={at} />);
        return;
      }
      if (pm.fresh && now < pm.at + 1000) {
        pt.winners.forEach((w) => {
          stacks.push(<ChipStack key={`${hp}push:${k}:${w}`} amount={Math.floor(pt.amount / pt.winners.length)} at={at} to={plateAt(w)} label={false} />);
          flights.push(
            <FloatUp key={`${hp}float:${k}:${w}`} at={{ x: plateAt(w).x, y: plateAt(w).y - 40 }}>
              +{fmt(Math.floor(pt.amount / pt.winners.length))}
            </FloatUp>,
          );
        });
      }
    });
    if (r.pots.length > 1 && !allPushed) {
      r.pots.forEach((_, k) =>
        !tl.past(pushes[k]) && names.push(<div key={`potname:${k}`} className="lg-pill pk-potname" style={{ left: potAt(L, k, r.pots.length).x, top: L.pot.y + 46 }}>{k ? `Side pot ${k}` : 'Main pot'}</div>),
      );
    }
  } else if (potShown > 0) stacks.push(<ChipStack key={`${hp}pot`} amount={potShown} at={L.pot} />);

  // Seats.
  const betting = !over && v.street !== 'handEnd' && !v.runout;
  const turnSeat = betting && !busy ? v.turn : -1;
  const chipsShown = v.seats.map((p, i) => {
    const pending = whole ? Math.max(0, p.total - committedShown[i]) : 0;
    const winPending = r && !allPushed ? Math.max(0, r.won[i] - pushedWon[i]) : 0;
    return Math.max(0, p.chips + pending - winPending);
  });

  // ================= your panel =================

  const o = v.options;
  const mine = seat >= 0 ? v.seats[seat] : null;
  const myTurn = !!o && !over && betting;
  const canAct = myTurn && !busy;
  useTurnAlert(canAct);

  const [amount, setAmount] = useState(0);
  useEffect(() => {
    if (o) setAmount(o.minTo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [o?.minTo, v.seq]);
  const raiseTo = o ? Math.max(o.minTo, Math.min(o.maxTo, amount || o.minTo)) : 0;
  const potAfterCall = v.pot + (o?.toCall ?? 0);
  const presets = o
    ? [
        { label: 'Min', to: o.minTo },
        { label: '½ pot', to: v.currentBet + Math.round(potAfterCall / 2) },
        { label: 'Pot', to: v.currentBet + potAfterCall },
      ].map((x) => ({ ...x, to: Math.max(o.minTo, Math.min(o.maxTo, x.to)) }))
    : [];
  const act = (a: object) => void send(a);

  let prompt: ReactNode;
  const turnName = v.turn >= 0 ? who(v.turn) : '';
  if (over) prompt = winnerIdx === seat ? 'You won every chip!' : 'Game over';
  else if (v.runout) prompt = 'All in — running out the board';
  else if (v.street === 'handEnd') {
    if (busy) prompt = 'Showdown…';
    else if (seat >= 0 && r) {
      const net = r.won[seat] - (mine?.total ?? 0);
      prompt = mine?.out ? `You’re out · ${ordinal(mine.place ?? 0)}` : net > 0 ? <>You won <b>{fmt(r.won[seat])}</b></> : r.won[seat] > 0 ? 'You got your chips back' : 'Hand over';
    } else prompt = 'Hand over';
  } else if (busy) prompt = 'Dealing…';
  else if (!mine || mine.out) prompt = `${turnName} to act`;
  else if (mine.folded) prompt = `You folded · ${turnName} to act`;
  else if (mine.allIn) prompt = 'You’re all in';
  else if (!myTurn) prompt = `${turnName} to act`;
  else if (o!.canCheck) prompt = 'Your turn — check or bet';
  else
    prompt = (
      <>
        Your turn — <b>{fmt(o!.toCall)}</b> to call
      </>
    );

  const standings = over && gameOver && tl.past(gameOver) ? [...v.seats.keys()].sort((a, b) => (v.seats[a].place ?? 99) - (v.seats[b].place ?? 99)) : null;
  const felt = useId().replace(/:/g, '');

  return (
    <MotionConfig reducedMotion="user">
      <div className="lg pk2" ref={wrap}>
        <div className="lg-head">
          <span>
            Hand <strong>{H}</strong>
          </span>
          <span>
            Blinds <strong>{fmt(v.sb)}/{fmt(v.bb)}</strong>
            {v.blindsUpIn != null && !over && ` · double in ${v.blindsUpIn} hand${v.blindsUpIn === 1 ? '' : 's'}`}
          </span>
          <AmbienceToggle on={ambience} onToggle={toggleAmbience} />
        </div>

        <LoungeStage w={L.w} h={L.h} width={width} maxHeight={typeof window === 'undefined' ? 620 : portrait ? Math.max(440, window.innerHeight - 330) : Math.max(280, window.innerHeight * 0.66)} label="Poker table">
          <div className="lg-table" style={{ ...L.table, borderRadius: '50%' }} aria-hidden>
            <div className="lg-rail" />
            <div className="lg-felt" />
            <div className="lg-neon" />
          </div>
          <svg className="lg-print" viewBox={`0 0 ${L.w} ${L.h}`} aria-hidden>
            <defs>
              <path id={felt} d={`M${L.centre.x - 120} ${L.pot.y + 64} Q${L.centre.x} ${L.pot.y + 84} ${L.centre.x + 120} ${L.pot.y + 64}`} fill="none" />
            </defs>
            <text className="small">
              <textPath href={`#${felt}`} startOffset="50%" textAnchor="middle">
                TEXAS HOLD’EM
              </textPath>
            </text>
          </svg>
          {L.board.map((b, k) => (
            <div key={`slot${k}`} className="pk-slot" style={{ left: b.x, top: b.y, width: L.cardW, height: L.cardW * 1.4 }} aria-hidden />
          ))}
          <div className="pk-deck" style={{ left: L.deck.x, top: L.deck.y, width: L.holeW + 6, height: (L.holeW + 6) * 1.4 }} aria-hidden />
          {v.button >= 0 && v.button < n && (
            <div className="pk-dbtn" style={{ left: L.seats[v.button].button.x, top: L.seats[v.button].button.y }} title="Dealer button">
              D
            </div>
          )}
          {stacks}
          <AnimatePresence>{cards}</AnimatePresence>
          {names}
          {v.seats.map((p, i) => (
            <Plate
              key={p.id}
              room={room}
              id={p.id}
              at={plateAt(i)}
              chips={chipsShown[i]}
              me={i === seat}
              active={i === turnSeat}
              out={(p.out && (!outThisHand.has(i) || allPushed)) || (foldedShown.has(i) && !over)}
              tag={p.out && !outThisHand.has(i) ? `out · ${ordinal(p.place ?? 0)}` : p.allIn && p.inHand && !r ? <span className="pk-allin">all in</span> : undefined}
              clock={turnClock?.player === p.id ? turnClock : null}
            />
          ))}
          {flights}
          <AnimatePresence>
            {bubbles
              .filter((b) => b.m.fresh && tl.past(b.m) && now < b.end.at)
              .map((b) => (
                <Bubble key={b.key} at={{ x: plateAt(b.seat).x, y: plateAt(b.seat).y - 26 }} hot={b.hot}>
                  {b.text}
                </Bubble>
              ))}
          </AnimatePresence>
          {standings && (
            <div className="lg-standings" style={{ left: L.centre.x, top: L.centre.y }}>
              <h3>Final standings</h3>
              <ol>
                {standings.map((i) => (
                  <li key={v.seats[i].id} style={{ ['--pc' as string]: room.players.find((x) => x.id === v.seats[i].id)?.color ?? '#888' }}>
                    <span className="pos">{v.seats[i].place === 1 ? '🏆' : ordinal(v.seats[i].place ?? 0)}</span>
                    <span className="dot" />
                    <span className="nm">{who(i)}</span>
                    {v.seats[i].place === 1 && <b>{fmt(v.seats[i].chips)}</b>}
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

        <div className={`lg-mine${canAct ? ' turn' : ''}`}>
          <div className="lg-prompt" aria-live="polite">
            {prompt}
          </div>
          {mine && !mine.out && !over && (
            <div className="lg-prompt">
              Your chips <b>{fmt(chipsShown[seat])}</b>
              {mine.bet > 0 && betting && <> · in front of you <b>{fmt(mine.bet)}</b></>}
            </div>
          )}
          {myTurn && o && mine && (
            <>
              <div className="lg-row">
                <button type="button" className="lg-act" disabled={!canAct} onClick={() => act({ type: 'fold' })}>
                  Fold
                </button>
                {o.canCheck ? (
                  <button type="button" className="lg-act primary" disabled={!canAct} onClick={() => act({ type: 'check' })}>
                    Check
                  </button>
                ) : (
                  <button type="button" className="lg-act primary" disabled={!canAct} onClick={() => act({ type: 'call' })}>
                    {o.toCall >= mine.chips ? `Call all in (${fmt(o.toCall)})` : `Call ${fmt(o.toCall)}`}
                  </button>
                )}
                <button type="button" className="lg-act hot" disabled={!canAct} onClick={() => act({ type: 'allin' })}>
                  All in ({fmt(mine.chips)})
                </button>
              </div>
              {o.canRaise && o.minTo < o.maxTo && (
                <div className="lg-row pk-raise">
                  {presets.map((x) => (
                    <button key={x.label} type="button" className={`lg-act ghost pk-preset${raiseTo === x.to ? ' on' : ''}`} disabled={!canAct} onClick={() => setAmount(x.to)}>
                      {x.label}
                    </button>
                  ))}
                  <input
                    className="pk-slider"
                    type="range"
                    min={o.minTo}
                    max={o.maxTo}
                    step={Math.max(1, Math.round(v.bb / 2))}
                    value={raiseTo}
                    disabled={!canAct}
                    onChange={(e) => setAmount(Number(e.target.value))}
                    aria-label="Raise amount"
                  />
                  <button type="button" className="lg-act primary" disabled={!canAct} onClick={() => act({ type: 'raise', to: raiseTo })}>
                    {v.currentBet === 0 ? 'Bet' : 'Raise to'} {fmt(raiseTo)}
                  </button>
                </div>
              )}
            </>
          )}
          {v.street === 'handEnd' && !over && (
            <div className="lg-row">
              {mine && !mine.out && (
                <button type="button" className="lg-act primary" disabled={v.ready[seat]} onClick={() => act({ type: 'ready' })}>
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
