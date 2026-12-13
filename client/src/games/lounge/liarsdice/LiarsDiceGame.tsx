/**
 * Liar's Dice at the lounge table. Each round the cups are shaken and slammed down; your own dice tumble out in
 * front of you. Bids pop up over the bidders and land on the plaque in the middle. A call ("Liar!" / "Spot on!")
 * lifts the cups one at a time, from the caller round to the accused bidder, lighting the dice that count while
 * the tally climbs; then the verdict, a die rolling off the loser's pile, and knockouts. The server waits for
 * the show (revealShowMs) before the next round starts by itself.
 */
import { useEffect, useId, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { AnimatePresence, MotionConfig, motion, type TargetAndTransition } from 'motion/react';
import { CALL_MS, CUP_MS, LOSE_MS, OUT_MS, VERDICT_MS, bidError, minQty, type Bid, type BidEntry, type LiarsLog, type LiarsView } from '../../../../../shared/games/liarsdice.ts';
import type { TurnClockView } from '../../../../../shared/games/turntimer.ts';
import type { GameProps } from '../../types.ts';
import { useCountdown, useTurnAlert } from '../../common.tsx';
import { AmbienceToggle, Banner, Bubble, LoungeStage, Plate, useLoungeAmbience, useWidth, type BannerSpec, type Pt } from '../Kit.tsx';
import { lsfx } from '../sfx.ts';
import { useTimeline, type Moment } from '../timeline.ts';
import { clusterAt, ldLayout, mineAt } from './layout.ts';
import './liarsdice.css';

const FACE_WORD = ['', 'one', 'two', 'three', 'four', 'five', 'six'];
const FACE_PLURAL = ['', 'ones', 'twos', 'threes', 'fours', 'fives', 'sixes'];
export const bidText = (b: Bid) => `${b.qty} ${b.qty === 1 ? FACE_WORD[b.face] : FACE_PLURAL[b.face]}`;
const ordinal = (n: number) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;
const EASE = [0.2, 0.75, 0.25, 1] as const;
const BUBBLE_MS = 1400;
/** The cups shake for this long at the start of a round. */
const SHAKE_MS = 900;

const PIPS: Record<number, number[]> = { 1: [4], 2: [2, 6], 3: [2, 4, 6], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };

type Tone = 'hit' | 'wild' | 'miss';

/** A die face. `decorative`: hidden from screen readers (the control around it is labelled). */
export function Die({ face, w, tone, decorative, style }: { face: number; w: number; tone?: Tone; decorative?: boolean; style?: CSSProperties }) {
  return (
    <span
      className={`ld2-die${tone ? ` ${tone}` : ''}`}
      style={{ ['--d' as string]: `${w}px`, ...style }}
      {...(decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': `a ${FACE_WORD[face]}` })}
    >
      {Array.from({ length: 9 }, (_, i) => (
        <i key={i} className={PIPS[face]?.includes(i) ? 'on' : undefined} />
      ))}
    </span>
  );
}

/** Log entries with the round each belongs to (entries before the first "round" note belong to the round before it). */
export function byRound(log: LiarsLog[], current: number): { e: LiarsLog; round: number }[] {
  const first = log.find((e) => e.kind === 'round');
  let r = first && first.kind === 'round' ? first.round - 1 : current;
  return log.map((e) => {
    if (e.kind === 'round') r = e.round;
    return { e, round: r };
  });
}

function Secs({ deadline }: { deadline: number | null }) {
  const left = useCountdown(deadline);
  return left == null ? null : <span className="lg-secs">{Math.ceil(left / 1000)}s</span>;
}

/** A thing on the table at a design-space point (centred), sliding when the point moves. */
function At({ at, children, className, z, initial, exit, delay = 0 }: { at: Pt; children: ReactNode; className?: string; z?: number; initial?: TargetAndTransition | false; exit?: TargetAndTransition; delay?: number }) {
  return (
    <motion.div
      className={`ld2-at${className ? ` ${className}` : ''}`}
      style={{ zIndex: z }}
      initial={initial ?? false}
      animate={{ x: at.x, y: at.y, opacity: 1, scale: 1, rotate: 0 }}
      exit={exit ?? { opacity: 0 }}
      transition={{ duration: 0.45, delay, ease: EASE }}
    >
      {children}
    </motion.div>
  );
}

export default function LiarsDiceGame({ view: v, room, me, send, nameOf }: GameProps<LiarsView>) {
  const [wrap, width] = useWidth<HTMLDivElement>();
  const portrait = width > 0 && width < 640;
  const n = v.players.length;
  const seat = v.players.indexOf(me);
  const seated = seat >= 0 && !!v.mine;
  const bottom = seat >= 0 ? seat : 0;
  const L = useMemo(() => ldLayout(n, bottom, portrait), [n, bottom, portrait]);
  const { begin, rerender } = useTimeline();
  const tl = begin();

  const over = v.phase === 'over';
  const wild = v.rules.onesWild;
  const rv = v.reveal;
  const who = (i: number) => (i === seat ? 'You' : nameOf(v.players[i]));
  const whose = (i: number) => (i === seat ? 'your' : `${nameOf(v.players[i])}’s`);
  const verb = (i: number, you: string, them: string) => (i === seat ? you : them);
  const counts = (face: number, d: number) => d === face || (wild && face !== 1 && d === 1);
  const turnClock = (v as LiarsView & { turnClock?: TurnClockView | null }).turnClock ?? null;
  const [ambience, toggleAmbience] = useLoungeAmbience(!over);

  // The show covers the last reveal (if it ended this round or the one before) and this round.
  const minRound = rv && rv.round >= v.round - 1 ? rv.round : v.round;
  tl.prune((k) => {
    const m = /^r(\d+):/.exec(k);
    return !m || Number(m[1]) >= minRound;
  });

  // ================= replay =================

  const banners: (BannerSpec & { m: Moment; end: Moment })[] = [];
  const banner = (key: string, m: Moment, hold: number, spec: Omit<BannerSpec, 'key'>) => banners.push({ ...spec, key, m, end: tl.follow(`${key}:end`, m, hold) });
  const bubbles: { key: string; seat: number; body: ReactNode; hot?: boolean; m: Moment; end: Moment }[] = [];

  const starts = new Map<number, Moment>();
  const bidsShown = new Map<number, BidEntry[]>();
  let callM: Moment | null = null;
  const lifts = new Map<number, Moment>();
  let verdictM: Moment | null = null;
  let loseM: Moment | null = null;
  let revealDone = false;

  const showReveal = () => {
    if (revealDone || !rv) return;
    revealDone = true;
    const R = rv.round;
    const spot = rv.kind === 'spot';
    callM = tl.at(`r${R}:call`, 200, CALL_MS - 200, lsfx.sting);
    bubbles.push({ key: `r${R}:callb`, seat: rv.caller, body: spot ? 'Spot on!' : 'Liar!', hot: true, m: callM, end: tl.follow(`r${R}:callb:end`, callM, BUBBLE_MS) });
    banner(`r${R}:callban`, callM, CALL_MS - 350, {
      title: spot ? 'Spot on!' : 'Liar!',
      sub: `${who(rv.caller)} ${verb(rv.caller, 'call', 'calls')} ${whose(rv.bidder)} ${bidText(rv.bid)}`,
      tone: 'pink',
    });
    // Cups come up from the caller round the table, so the accused bidder's is last.
    let tally = 0;
    for (let k = 0; k < n; k++) {
      const i = (rv.caller + k) % n;
      const d = rv.dice[i];
      if (!d.length) continue;
      const hits = d.filter((x) => counts(rv.bid.face, x)).length;
      const from = tally;
      tally += hits;
      lifts.set(
        i,
        tl.at(`r${R}:lift:${i}`, 0, CUP_MS, () => {
          if (i !== seat) lsfx.lift();
          for (let j = 0; j < hits; j++) setTimeout(() => lsfx.tick(from + j + 1), 180 + j * 90);
        }),
      );
    }
    const held = rv.actual >= rv.bid.qty;
    // Your own fate gets the big sound: losing a die, or winning the argument (or a die back).
    const involved = seat === rv.caller || seat === rv.bidder;
    verdictM = tl.at(`r${R}:verdict`, 100, VERDICT_MS - 100, rv.loser === seat ? lsfx.bust : involved ? lsfx.win : lsfx.neon);
    const loser = rv.loser;
    const loses = loser != null ? `${who(loser)} ${verb(loser, 'lose', 'loses')} a die` : '';
    let spec: Omit<BannerSpec, 'key'>;
    if (spot) {
      spec =
        loser == null
          ? { title: 'Spot on!', sub: `Exactly ${bidText({ qty: rv.actual, face: rv.bid.face })}${rv.gainer != null ? ` — ${who(rv.gainer)} ${verb(rv.gainer, 'win', 'wins')} a die back` : ''}`, tone: 'gold' }
          : { title: 'Not quite', sub: `${rv.actual}, not ${rv.bid.qty} — ${loses}`, tone: 'pink' };
    } else {
      spec = held ? { title: 'It’s true', sub: `${rv.actual} counted — ${loses}`, tone: 'gold' } : { title: 'Bluff!', sub: `Only ${rv.actual} — ${loses}`, tone: 'pink' };
    }
    banner(`r${R}:verdictban`, verdictM, VERDICT_MS - 350, spec);
    if (rv.loser != null || rv.gainer != null) loseM = tl.at(`r${R}:lose`, 0, LOSE_MS, rv.loser != null ? lsfx.roll : lsfx.chips);
    if (rv.eliminated && loser != null) {
      const outM = tl.at(`r${R}:out`, 0, OUT_MS, lsfx.lose);
      const place = n - v.out.indexOf(loser);
      banner(`r${R}:outban`, outM, OUT_MS - 150, { title: `${who(loser)} ${verb(loser, 'are', 'is')} out`, sub: `Finished ${ordinal(place)}`, tone: 'pink' });
    }
  };

  for (const { e, round } of byRound(v.log, v.round)) {
    if (round < minRound) continue;
    if (rv && round > rv.round) showReveal();
    const key = `r${round}:${e.seq}`;
    if (e.kind === 'round') {
      // The very first round plays even on mount (the game has only just begun).
      starts.set(round, tl.at(`r${round}:start`, 250, SHAKE_MS, lsfx.rattle, round === 1 && v.bids.length === 0 && v.phase === 'bid'));
    } else if (e.kind === 'bid') {
      const m = tl.at(key, 120, 520, lsfx.knock);
      bubbles.push({
        key,
        seat: e.by,
        body: (
          <>
            {e.qty} × <Die face={e.face} w={16} decorative />
          </>
        ),
        m,
        end: tl.follow(`${key}:end`, m, BUBBLE_MS),
      });
      if (tl.past(m)) bidsShown.set(round, [...(bidsShown.get(round) ?? []), { qty: e.qty, face: e.face, by: e.by }]);
    }
  }
  if (rv && rv.round >= minRound) showReveal();

  // Game over.
  const alive = v.diceCounts.map((c, i) => (c > 0 ? i : -1)).filter((i) => i >= 0);
  const winner = over ? (alive.length === 1 ? alive[0] : v.turn) : -1;
  const gameOver = over ? tl.at('g:over', 300, 1500, lsfx.sting) : null;
  if (over && gameOver && winner >= 0) banner('g:over', gameOver, 1500, { title: `${who(winner)} ${verb(winner, 'win', 'wins')}`, sub: 'Last cup standing', tone: 'gold' });

  // ================= what's on the table now =================

  const now = tl.now;
  const busy = tl.busy;
  let shown = minRound;
  for (const [R, m] of starts) if (R > shown && tl.past(m)) shown = R;
  if (!starts.has(v.round) && v.round > shown) shown = v.round; // its start fell off the log
  const startM = starts.get(shown) ?? null;
  const started = !startM || tl.past(startM);
  const shaking = !!startM && startM.fresh && tl.past(startM) && now < startM.at + SHAKE_MS;
  const R = rv && rv.round === shown ? rv : null; // the reveal of the round on the table
  const called = !!R && (!callM || tl.past(callM));
  const lifted = (i: number) => !!R && called && (!lifts.get(i) || tl.past(lifts.get(i)!));
  const verdict = !!R && (!verdictM || tl.past(verdictM));
  const lost = !!R && verdict && (!loseM || tl.past(loseM));

  const diceOf = (i: number): number[] => {
    if (R) {
      const d = [...R.dice[i]].sort((a, b) => a - b);
      if (lost && R.loser === i) d.pop();
      if (lost && R.gainer === i) d.push(0); // a die back (face unknown till next round)
      return d;
    }
    if (i === seat && v.mine) return v.mine;
    return Array(v.diceCounts[i]).fill(0);
  };
  const counted = R ? [...lifts.keys()].filter((i) => lifted(i)).reduce((a, i) => a + R.dice[i].filter((x) => counts(R.bid.face, x)).length, 0) : 0;
  const toneOf = (face: number, i: number): Tone | undefined => (R && lifted(i) ? (counts(R.bid.face, face) ? (face === R.bid.face ? 'hit' : 'wild') : 'miss') : undefined);

  const dice: ReactNode[] = [];
  const cups: ReactNode[] = [];
  v.players.forEach((_, i) => {
    const d = diceOf(i);
    const hadDice = R ? R.dice[i].length > 0 : d.length > 0;
    if (!hadDice) return;
    const mine = i === seat;
    const up = mine || lifted(i);
    // The cup: shaken at the start of the round, lifted on the call. Yours lies tipped over beside your dice.
    cups.push(
      <motion.div
        key={`r${shown}:cup:${i}`}
        className={`ld2-cup${shaking ? ' shake' : ''}${mine ? ' mine' : ''}`}
        style={{ width: L.cupW, height: L.cupW, marginLeft: -L.cupW / 2, marginTop: -L.cupW / 2, zIndex: up ? 4 : 12 }}
        initial={false}
        animate={up ? { x: L.seats[i].cupAside.x, y: L.seats[i].cupAside.y, scale: 0.78, opacity: mine ? 0.85 : 0.6, rotate: mine ? -70 : 25 } : { x: L.seats[i].cup.x, y: L.seats[i].cup.y, scale: 1, opacity: 1, rotate: 0 }}
        transition={{ duration: 0.5, ease: EASE }}
        aria-hidden
      >
        <i />
      </motion.div>,
    );
    if (!up || !started) return;
    const freshLift = !mine && !!R && !!lifts.get(i)?.fresh && now < lifts.get(i)!.at + 800;
    const tumble = mine && shaking;
    d.forEach((face, k) => {
      const at = mine ? mineAt(L, k, d.length) : clusterAt(L, i, k, d.length);
      const w = mine ? L.mineW : L.dieW;
      dice.push(
        <At
          key={`r${shown}:die:${i}:${k}`}
          at={at}
          z={mine ? 20 : 8}
          initial={tumble ? { x: at.x + (k - 2) * 14, y: at.y + 60, opacity: 0, rotate: 200 + k * 50, scale: 1.3 } : freshLift ? { x: at.x, y: at.y, opacity: 0, scale: 0.5 } : false}
          delay={tumble ? k * 0.07 : freshLift ? 0.15 + k * 0.05 : 0}
          exit={{ x: at.x + (mine ? 140 : 80), y: at.y + 30, rotate: 420, opacity: 0, transition: { duration: 0.8, ease: EASE } }}
        >
          {face ? <Die face={face} w={w} tone={toneOf(face, i)} style={{ ['--k' as string]: `${k * 0.08}s` }} /> : <span className="ld2-die blank" style={{ ['--d' as string]: `${w}px` }} role="img" aria-label="a die" />}
        </At>,
      );
    });
  });

  // The plaque: the bid on the table, or on a call the bid against the count.
  const roundBids = bidsShown.get(shown) ?? [];
  const lastBid = roundBids[roundBids.length - 1] ?? null;
  const opener = startM && byRound(v.log, v.round).find((x) => x.round === shown && x.e.kind === 'round')?.e;
  const openerSeat = opener && opener.kind === 'round' ? opener.opener : v.turn;
  let plaque: ReactNode;
  if (R && called) {
    const held = R.actual >= R.bid.qty;
    const exact = R.actual === R.bid.qty;
    const good = R.kind === 'spot' ? exact : held;
    plaque = (
      <div className={`ld2-plaque count${verdict ? (good ? ' good' : ' bad') : ''}`} aria-label={`Bid ${bidText(R.bid)}, counted ${counted}`}>
        <span className="ld2-pl-by">{whose(R.bidder)} bid</span>
        <span className="ld2-pl-bid">
          <b>{R.bid.qty}</b> × <Die face={R.bid.face} w={30} decorative />
        </span>
        <span className="ld2-pl-count">
          <span className="ld2-pl-label">Counted</span>
          <motion.b key={counted} initial={{ scale: 1.6 }} animate={{ scale: 1 }} transition={{ duration: 0.25 }}>
            {counted}
          </motion.b>
        </span>
      </div>
    );
  } else if (lastBid) {
    plaque = (
      <div className="ld2-plaque" aria-label={`Current bid: ${bidText(lastBid)} by ${who(lastBid.by)}`}>
        <span className="ld2-pl-by">
          {who(lastBid.by)} {verb(lastBid.by, 'bid', 'bids')}
        </span>
        <motion.span key={roundBids.length} className="ld2-pl-bid big" initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: 0.3, ease: [0.3, 1.5, 0.5, 1] }}>
          <b>{lastBid.qty}</b> × <Die face={lastBid.face} w={portrait ? 38 : 44} decorative />
        </motion.span>
      </div>
    );
  } else {
    plaque = (
      <div className="ld2-plaque empty">
        <span className="ld2-pl-by">Round {shown}</span>
        <span className="ld2-pl-open">{over ? '' : `${who(openerSeat)} ${verb(openerSeat, 'open', 'opens')}`}</span>
      </div>
    );
  }
  const history = !R && roundBids.length > 1 ? roundBids.slice(-6, -1) : [];
  const totalShown = R ? R.dice.reduce((a, d) => a + d.length, 0) : v.total;

  // Plates: dice left, as of now on the table.
  const left = v.players.map((_, i) => (R ? diceOf(i).length : v.diceCounts[i]));
  const outShown = (i: number) => left[i] === 0;
  const bidding = v.phase === 'bid' && !over && shown === v.round;
  const turnSeat = bidding && !busy ? v.turn : -1;

  // ================= your panel =================

  const myTurn = seated && bidding && v.turn === seat && v.diceCounts[seat] > 0;
  const canAct = myTurn && !busy;
  useTurnAlert(canAct);

  const prevE = v.bids[v.bids.length - 1] ?? null;
  const prev: Bid | null = prevE ? { qty: prevE.qty, face: prevE.face } : null;
  const mineDice = v.mine ?? [];
  const holding = (f: number) => mineDice.filter((x) => counts(f, x)).length;
  const suggested = useMemo(() => {
    let best: Bid | null = null;
    for (let f = 1; f <= 6; f++) {
      const q = minQty(prev, f, v.total, wild);
      if (q == null) continue;
      if (!best || q < best.qty || (q === best.qty && holding(f) > holding(best.face))) best = { qty: q, face: f };
    }
    return best;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prev?.qty, prev?.face, v.total, wild, mineDice.join()]);
  const [pick, setPick] = useState<Bid | null>(null);
  const turnKey = `${v.round}:${v.bids.length}:${myTurn}`;
  useEffect(() => setPick(null), [turnKey]);
  const cur = pick && !bidError(prev, pick, v.total, wild) ? pick : suggested;
  const chooseFace = (f: number) => {
    const lo = minQty(prev, f, v.total, wild);
    if (lo == null) return;
    setPick({ face: f, qty: cur && cur.qty >= lo && !bidError(prev, { qty: cur.qty, face: f }, v.total, wild) ? cur.qty : lo });
  };
  const stepQty = (d: number) => {
    if (!cur) return;
    const q = cur.qty + d;
    if (!bidError(prev, { qty: q, face: cur.face }, v.total, wild)) setPick({ face: cur.face, qty: q });
  };
  const act = (a: object) => void send(a);

  let prompt: ReactNode;
  const turnName = who(v.turn);
  if (over) prompt = busy ? 'Cups up…' : winner === seat ? 'You win — last cup standing!' : 'Game over';
  else if (R) prompt = verdict && !busy ? (seated && v.diceCounts[seat] === 0 ? 'You’re out' : 'Next round coming up') : 'Cups up…';
  else if (seated && v.diceCounts[seat] === 0) prompt = `You’re out — ${turnName} to bid`;
  else if (!myTurn) prompt = `${turnName} ${verb(v.turn, 'are', 'is')} thinking…`;
  else if (!prevE) prompt = wild ? 'Your turn — open the bidding (not on ones: they’re wild)' : 'Your turn — open the bidding';
  else
    prompt = (
      <>
        Your turn — raise <b>{bidText(prevE)}</b> or call “Liar!”
      </>
    );

  const standings = over && gameOver && tl.past(gameOver) ? [winner, ...[...v.out].reverse()].filter((i) => i >= 0) : null;
  const felt = useId().replace(/:/g, '');
  const current = banners.find((b) => b.m.fresh && b.m.at <= now && now < b.end.at) ?? null;

  return (
    <MotionConfig reducedMotion="user">
      <div className={`lg ld2${portrait ? ' portrait' : ''}`} ref={wrap}>
        <div className="lg-head">
          <span>
            Round <strong>{v.round}</strong>
          </span>
          <span>
            <strong>{totalShown}</strong> dice on the table
          </span>
          {wild && <span className="ld2-rule">Ones wild</span>}
          {v.rules.spotOn && <span className="ld2-rule">Spot on</span>}
          <AmbienceToggle on={ambience} onToggle={toggleAmbience} />
        </div>

        <LoungeStage w={L.w} h={L.h} width={width} maxHeight={typeof window === 'undefined' ? 620 : portrait ? Math.max(440, window.innerHeight - 330) : Math.max(280, window.innerHeight * 0.66)} label="Liar’s Dice table">
          <div className="lg-table" style={{ ...L.table, borderRadius: '50%' }} aria-hidden>
            <div className="lg-rail" />
            <div className="lg-felt" />
            <div className="lg-neon" />
          </div>
          <svg className="lg-print" viewBox={`0 0 ${L.w} ${L.h}`} aria-hidden>
            <defs>
              <path id={felt} d={`M${L.centre.x - 130} ${L.plaque.y + 92} Q${L.centre.x} ${L.plaque.y + 114} ${L.centre.x + 130} ${L.plaque.y + 92}`} fill="none" />
            </defs>
            <text className="small">
              <textPath href={`#${felt}`} startOffset="50%" textAnchor="middle">
                LIAR’S DICE{wild ? ' · ONES WILD' : ''}
              </textPath>
            </text>
          </svg>

          {!standings && (
            <div className="ld2-plaque-at" style={{ left: L.plaque.x, top: L.plaque.y }}>
              {plaque}
              {history.length > 0 && (
                <ol className="ld2-history" aria-label="Earlier bids this round">
                  {history.map((b, k) => (
                    <li key={k} style={{ ['--pc' as string]: room.players.find((p) => p.id === v.players[b.by])?.color ?? '#888' }}>
                      <i />
                      {b.qty}×<Die face={b.face} w={14} decorative />
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )}

          {cups}
          <AnimatePresence>{dice}</AnimatePresence>

          {v.players.map((id, i) => (
            <Plate
              key={id}
              room={room}
              id={id}
              at={L.seats[i].plate}
              chips={null}
              me={i === seat}
              active={i === turnSeat}
              out={outShown(i)}
              tag={
                outShown(i) ? (
                  `out${v.out.includes(i) ? ` · ${ordinal(n - v.out.indexOf(i))}` : ''}`
                ) : (
                  <span className="ld2-left" aria-label={`${left[i]} ${left[i] === 1 ? 'die' : 'dice'}`}>
                    {Array.from({ length: Math.max(5, left[i]) }, (_, k) => (
                      <i key={k} className={k < left[i] ? 'on' : undefined} />
                    ))}
                  </span>
                )
              }
              clock={turnClock?.player === id ? turnClock : null}
            />
          ))}

          <AnimatePresence>
            {bubbles
              .filter((b) => b.m.fresh && tl.past(b.m) && now < b.end.at)
              .map((b) => (
                <Bubble key={b.key} at={{ x: L.seats[b.seat].plate.x, y: L.seats[b.seat].plate.y - 26 }} hot={b.hot}>
                  <span className="ld2-bub">{b.body}</span>
                </Bubble>
              ))}
          </AnimatePresence>

          {standings && (
            <div className="lg-standings" style={{ left: L.centre.x, top: L.centre.y }}>
              <h3>Final standings</h3>
              <ol>
                {standings.map((i, k) => (
                  <li key={v.players[i]} style={{ ['--pc' as string]: room.players.find((x) => x.id === v.players[i])?.color ?? '#888' }}>
                    <span className="pos">{k === 0 ? '🏆' : ordinal(k + 1)}</span>
                    <span className="dot" />
                    <span className="nm">{who(i)}</span>
                    {k === 0 && (
                      <b>
                        {v.diceCounts[i]} {v.diceCounts[i] === 1 ? 'die' : 'dice'} left
                      </b>
                    )}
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
          {seated && !over && (
            <div className="lg-prompt ld2-mydice" aria-label="Your dice">
              {mineDice.length === 0 ? (
                'No dice left'
              ) : (
                <>
                  Your cup ·{' '}
                  {mineDice.map((x, k) => (
                    <Die key={k} face={x} w={18} decorative tone={myTurn && cur ? (counts(cur.face, x) ? (x === cur.face ? 'hit' : 'wild') : undefined) : undefined} />
                  ))}
                </>
              )}
            </div>
          )}
          {myTurn && (
            <>
              <div className="lg-row ld2-faces" role="radiogroup" aria-label="Face">
                {[1, 2, 3, 4, 5, 6].map((f) => (
                  <button
                    key={f}
                    type="button"
                    role="radio"
                    aria-checked={cur?.face === f}
                    aria-label={`Bid on ${FACE_PLURAL[f]}`}
                    className={`ld2-face${cur?.face === f ? ' sel' : ''}`}
                    disabled={!canAct || minQty(prev, f, v.total, wild) == null}
                    onClick={() => chooseFace(f)}
                  >
                    <Die face={f} w={34} decorative />
                  </button>
                ))}
              </div>
              <div className="lg-row">
                <button type="button" className="lg-act ghost ld2-step" aria-label="Fewer dice" disabled={!canAct || !cur || !!bidError(prev, { qty: cur.qty - 1, face: cur.face }, v.total, wild)} onClick={() => stepQty(-1)}>
                  −
                </button>
                <span className="ld2-qty" aria-live="polite">
                  {cur ? cur.qty : '–'} × {cur && <Die face={cur.face} w={26} decorative />}
                </span>
                <button type="button" className="lg-act ghost ld2-step" aria-label="More dice" disabled={!canAct || !cur || cur.qty >= v.total} onClick={() => stepQty(1)}>
                  +
                </button>
              </div>
              <div className="lg-row">
                <button type="button" className="lg-act primary" disabled={!canAct || !cur} onClick={() => cur && act({ type: 'bid', qty: cur.qty, face: cur.face })}>
                  {cur ? `Bid ${bidText(cur)}` : 'No higher bid'}
                </button>
                {prevE && (
                  <button type="button" className="lg-act hot" disabled={!canAct} onClick={() => act({ type: 'liar' })}>
                    Liar!
                  </button>
                )}
                {prevE && v.rules.spotOn && (
                  <button type="button" className="lg-act" disabled={!canAct} onClick={() => act({ type: 'spot' })}>
                    Spot on
                  </button>
                )}
              </div>
            </>
          )}
          {v.phase === 'reveal' && !over && (
            <div className="lg-row">
              {seated && v.diceCounts[seat] > 0 && (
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
