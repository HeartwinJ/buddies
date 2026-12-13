/**
 * President at the lounge table. Each round opens with a deal (and from round 2 the card swap: the low roles'
 * best cards fly up to the high roles, who send some back). Plays fly in from the seats and pile up in the
 * middle, each set a little askew on the last; passes pop up over the seats, and when a trick is won (or
 * cleared by 2s or a bomb) the pile is swept onto the discard heap. Going out gets a bubble — going out first
 * a banner — and between rounds a sheet shows the finishing order, the new roles and the points.
 *
 * Replayed from the game log (each round starts with a "round" note) on the timeline, so plays that arrive in
 * one jump still land one after another.
 */
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { AnimatePresence, MotionConfig } from 'motion/react';
import { ROLE_NAME, presValue, presidentPlayError, sortPres, type PresLog, type PresView, type Role } from '../../../../../shared/games/president.ts';
import { cardLabel, rankOf, type Card } from '../../../../../shared/games/cards.ts';
import type { TurnClockView } from '../../../../../shared/games/turntimer.ts';
import type { GameProps } from '../../types.ts';
import { useCountdown, useTurnAlert } from '../../common.tsx';
import { CardHand } from '../../cards/Cards.tsx';
import { AmbienceToggle, Banner, Bubble, LoungeStage, Plate, TableCard, useLoungeAmbience, useWidth, type BannerSpec, type Pt } from '../Kit.tsx';
import { lsfx } from '../sfx.ts';
import { useTimeline, type Moment } from '../timeline.ts';
import { BackFan, FeltNote, FlyingBack, WonPile } from '../cardroom/Room.tsx';
import { ringLayout } from '../cardroom/ring.ts';
import './president.css';

const ROLE_ICON: Record<Role, string> = { president: '👑', vice: '🎩', citizen: '', viceScum: '🧹', scum: '🪣' };
const ordinal = (n: number) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;
const DEAL_MS = 1100;
const BUBBLE_MS = 1200;

/** This round's log entries (they follow its "round" note); `whole` is false if that note has scrolled off. */
export function roundEntries(log: PresLog[], round: number): { entries: PresLog[]; whole: boolean } {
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

export default function PresidentGame({ view: v, room, me, send, nameOf }: GameProps<PresView>) {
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
  const who = (i: number) => (i === seat ? 'You' : nameOf(v.players[i]));
  const verb = (i: number, you: string, them: string) => (i === seat ? you : them);
  const turnClock = (v as PresView & { turnClock?: TurnClockView | null }).turnClock ?? null;
  const [ambience, toggleAmbience] = useLoungeAmbience(!over);
  const S = L.seats;
  const fromSeat = (i: number) => (i === seat ? L.hand : S[i].backs);
  const pileAt: Pt = { x: L.centre.x, y: L.centre.y - (portrait ? 20 : 10) };
  const discardAt: Pt = portrait ? { x: L.centre.x, y: L.centre.y + 130 } : { x: L.centre.x + 215, y: L.centre.y + 40 };
  const cw = L.cardW * (n > 5 ? 0.85 : 1);

  const banners: (BannerSpec & { m: Moment; end: Moment })[] = [];
  const banner = (key: string, m: Moment, hold: number, spec: Omit<BannerSpec, 'key'>) => banners.push({ ...spec, key, m, end: tl.follow(`${key}:end`, m, hold) });
  const bubbles: { key: string; seat: number; text: string; hot?: boolean; m: Moment }[] = [];
  const bubble = (key: string, i: number, text: string, sound?: () => void, hot = false, gap = 120, hold = 300) => {
    const m = tl.at(key, gap, hold, sound);
    bubbles.push({ key, seat: i, text, hot, m });
    return m;
  };
  const flights: ReactNode[] = [];

  const { entries, whole } = roundEntries(v.log, v.round);
  const fresh0 = whole && !entries.some((e) => e.kind === 'play');

  // ================= deal and swap =================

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
    for (let r = 0; r < 3; r++) v.players.forEach((_, i) => flights.push(<FlyingBack key={`deal:${r}:${i}`} from={L.centre} to={fromSeat(i)} w={L.backW + 6} delay={(r * n + i) * 0.05} rot={S[i].rot} />));
  }
  const swapping = v.swaps.length > 0;
  const swapOut = swapping ? tl.at(`${rp}swapout`, 250, 800, lsfx.slide) : null;
  const flyNow = (m: Moment | null) => !!m && m.fresh && tl.past(m) && tl.now < m.at + 650;
  if (flyNow(swapOut)) v.swaps.forEach((sw) => Array.from({ length: sw.count }, (_, k) => flights.push(<FlyingBack key={`so:${sw.low}:${k}`} from={fromSeat(sw.low)} to={fromSeat(sw.high)} w={L.backW + 6} delay={k * 0.08} />)));
  const backs = v.swaps.map((sw) => (sw.done ? tl.at(`${rp}swapback:${sw.low}`, 100, 700, lsfx.slide) : null));
  v.swaps.forEach((sw, j) => {
    if (flyNow(backs[j])) Array.from({ length: sw.count }, (_, k) => flights.push(<FlyingBack key={`sb:${sw.low}:${k}`} from={fromSeat(sw.high)} to={fromSeat(sw.low)} w={L.backW + 6} delay={k * 0.08} />));
  });

  // ================= the round so far =================

  type Shown = { key: string; by: number; cards: Card[]; m: Moment; top?: Moment };
  let pile: Shown[] = [];
  const passedShown = new Set<number>();
  const outShown = new Map<number, number>();
  const flyingIn = Array(n).fill(0);
  let discard = 0;
  let lastWinner: number | null = null;
  for (const e of entries) {
    const key = `${rp}${e.seq}`;
    switch (e.kind) {
      case 'play': {
        const m = tl.at(key, 150, 420, () => e.cards.forEach((_, k) => setTimeout(() => (lsfx.deal(), setTimeout(lsfx.flip, 160)), k * 110)));
        if (!tl.past(m)) flyingIn[e.by] += e.cards.length;
        pile.push({ key, by: e.by, cards: sortPres(e.cards), m });
        break;
      }
      case 'pass': {
        const m = bubble(key, e.by, 'Pass', lsfx.knock);
        if (tl.past(m)) passedShown.add(e.by);
        break;
      }
      case 'trick': {
        const top = tl.at(key, 350, 550, e.clear === 'bomb' ? lsfx.sting : e.clear === 'two' ? lsfx.neon : undefined);
        if (e.clear === 'bomb') banner(`${key}:b`, top, 900, { title: 'Bomb!', sub: `${who(e.by)} ${verb(e.by, 'clear', 'clears')} the pile`, tone: 'pink' });
        else if (e.clear === 'two') bubbles.push({ key: `${key}:two`, seat: e.by, text: '2s clear!', hot: true, m: top });
        const sweep = tl.at(`${key}:sweep`, 0, 420, lsfx.slide);
        if (pile.length) pile[pile.length - 1].top = top;
        if (tl.past(sweep)) {
          discard += pile.reduce((a, p) => a + p.cards.length, 0);
          pile = [];
          passedShown.clear();
          lastWinner = e.by;
        }
        break;
      }
      case 'out': {
        const first = e.place === 1;
        const m = tl.at(key, 150, first ? 1200 : 500, e.by === seat ? lsfx.win : first ? lsfx.neon : undefined);
        if (first) banner(`${key}:b`, m, 1200, { title: `${who(e.by)} ${verb(e.by, 'go', 'goes')} out first`, sub: 'President of the next round', tone: 'gold' });
        else bubbles.push({ key, seat: e.by, text: `Out · ${ordinal(e.place)}`, m });
        if (tl.past(m)) outShown.set(e.by, e.place);
        break;
      }
      default:
        break;
    }
  }
  // Plays from before the log's window (a long round): on the table already.
  if (v.phase === 'play' && pile.length < v.pile.length) {
    const missing = v.pile.slice(0, v.pile.length - pile.length).map((p, k) => ({ key: `${rp}old:${k}:${p.cards.join('')}`, by: p.by, cards: p.cards, m: tl.at(`${rp}old:${k}:${p.cards.join('')}`) }));
    pile = [...missing, ...pile];
  }

  // ================= the end of a round =================

  const ended = v.phase === 'roundEnd' || over;
  const endM = ended && v.roles ? tl.at(`${rp}end`, 450, 1400, lsfx.sting) : null;
  if (endM && v.roles) {
    const pres = v.roles.indexOf('president');
    const scum = v.roles.indexOf('scum');
    banner(`${rp}endb`, endM, 1400, { title: `Round ${R}`, sub: `${ROLE_ICON.president} ${who(pres)} · ${ROLE_ICON.scum} ${who(scum)} ${verb(scum, 'are', 'is')} Scum`, tone: 'cyan' });
  }
  // The sheet comes up once the banner has had its moment.
  const sheet = !!endM && tl.past(tl.follow(`${rp}end:sheet`, endM, 1400));
  const top = Math.max(...v.scores);
  const winners = v.players.map((_, i) => i).filter((i) => v.scores[i] === top);
  const gameOver = over && sheet ? tl.at('g:over', 300, 1500, lsfx.sting) : null;
  if (gameOver) banner('g:over', gameOver, 1500, { title: winners.length > 1 ? 'A tie' : `${who(winners[0])} ${verb(winners[0], 'win', 'wins')}`, sub: `${top} points`, tone: 'gold' });

  // ================= the table now =================

  const now = tl.now;
  const busy = tl.busy;
  const playing = v.phase === 'play' && !over;
  const turnSeat = playing && !busy ? v.turn : -1;
  const handShown = v.handCounts.map((c, i) => c + flyingIn[i]);
  const shownPile = pile.filter((p) => tl.past(p.m));
  const pileCards: ReactNode[] = [];
  shownPile.forEach((p, k) => {
    const lit = !!p.top && tl.past(p.top);
    const depth = shownPile.length - 1 - k;
    const base = { x: pileAt.x + ((k % 3) - 1) * 12, y: pileAt.y - Math.min(k, 6) * 4 };
    const tilt = ((k * 37) % 11) - 5;
    p.cards.forEach((c, j) => {
      const off = j - (p.cards.length - 1) / 2;
      pileCards.push(
        <TableCard
          key={`${p.key}:${c}`}
          card={c}
          at={{ x: base.x + off * cw * 0.42, y: base.y + Math.abs(off) * 2, r: tilt + off * 6 }}
          from={p.m.fresh ? { ...fromSeat(p.by), r: S[p.by].rot } : null}
          flip={p.by !== seat}
          w={cw}
          glow={lit}
          dim={depth > 0}
          z={10 + k * 4 + j}
          exitTo={{ ...discardAt, r: 30 + j * 20 }}
        />,
      );
    });
  });
  const leader = playing && shownPile.length === 0 ? v.turn : null;

  // ================= your panel =================

  const hand = v.hand ?? [];
  const pileTop = v.pile[v.pile.length - 1];
  const myTurn = seated && playing && v.turn === seat;
  const canAct = myTurn && !busy;
  const swapHigh = v.phase === 'swap' && v.mySwap?.youAre === 'high' && !v.mySwap.fromHigh ? v.mySwap : null;
  useTurnAlert(canAct || !!swapHigh);
  const [sel, setSel] = useState<Card[]>([]);
  const selected = sel.filter((c) => hand.includes(c));
  useEffect(() => {
    if (!myTurn && !swapHigh) setSel([]);
  }, [myTurn, !!swapHigh]);
  const toggle = (c: Card) => {
    if (swapHigh) {
      setSel((s) => (s.includes(c) ? s.filter((x) => x !== c) : [...s, c].slice(-swapHigh.count)));
      return;
    }
    setSel((s) => {
      if (s.includes(c)) return s.filter((x) => x !== c);
      const same = s.filter((x) => rankOf(x) === rankOf(c));
      const next = [...same, c];
      const bomb = v.rules?.bombs && hand.filter((x) => rankOf(x) === rankOf(c)).length === 4;
      return pileTop ? next.slice(-(bomb ? 4 : pileTop.cards.length)) : next;
    });
  };
  const counts = new Map<string, number>();
  for (const c of hand) counts.set(rankOf(c), (counts.get(rankOf(c)) ?? 0) + 1);
  const playable = (c: Card) =>
    !pileTop || (!!v.rules?.bombs && counts.get(rankOf(c)) === 4) || ((counts.get(rankOf(c)) ?? 0) >= pileTop.cards.length && presValue(rankOf(c)) > presValue(rankOf(pileTop.cards[0])));
  const okPlay = canAct && selected.length > 0 && !presidentPlayError(v, selected);
  const anyPlayable = hand.some(playable);
  const act = async (a: unknown) => {
    const r = await send(a);
    if (r.ok) setSel([]);
  };
  const freshCards = v.mySwap && (v.phase === 'swap' || fresh0) ? (v.mySwap.youAre === 'high' ? v.mySwap.fromLow : (v.mySwap.fromHigh ?? [])) : [];

  let prompt: ReactNode;
  if (over) prompt = !gameOver || busy ? 'Last round…' : winners.includes(seat) ? 'You win!' : 'Game over';
  else if (!dealt) prompt = 'Dealing…';
  else if (v.phase === 'swap')
    prompt = swapHigh ? (
      <>
        Pick {swapHigh.count} card{swapHigh.count > 1 ? 's' : ''} to give back to <b>{who(swapHigh.low)}</b>
      </>
    ) : (
      'Swapping cards…'
    );
  else if (v.phase === 'roundEnd') prompt = busy ? 'Last plays…' : `Round ${R} done`;
  else if (seated && outShown.has(seat)) prompt = `You’re out · ${ordinal(outShown.get(seat)!)}`;
  else if (!myTurn) prompt = `${who(v.turn)} to play`;
  else if (busy) prompt = 'Your turn…';
  else if (!pileTop) prompt = 'Your lead — any single, pair, triple or four of a kind';
  else if (!anyPlayable) prompt = <>You can’t beat {pileTop.cards.map(cardLabel).join(' ')} — pass</>;
  else prompt = `Beat ${pileTop.cards.length === 1 ? 'it' : 'them'} with ${pileTop.cards.length === 1 ? 'a higher card' : `${pileTop.cards.length} of a higher rank`}, or pass`;

  const felt = useId().replace(/:/g, '');
  const current = banners.find((b) => b.m.fresh && b.m.at <= now && now < b.end.at) ?? null;
  const color = (i: number) => room.players.find((x) => x.id === v.players[i])?.color ?? '#888';
  const roleTag = (i: number) => {
    const role = v.roles?.[i];
    return role ? `${ROLE_ICON[role] ? `${ROLE_ICON[role]} ` : ''}${ROLE_NAME[role]}` : null;
  };
  const sheetOrder = over ? [...v.players.keys()].sort((a, b) => v.scores[b] - v.scores[a]) : v.finished;

  return (
    <MotionConfig reducedMotion="user">
      <div className="lg pr2" ref={wrap}>
        <div className="lg-head">
          <span>
            Round <strong>{R}</strong> of {v.rounds}
          </span>
          {v.rules?.twosClear && <span className="pr2-rule">2s clear</span>}
          {v.rules?.bombs && <span className="pr2-rule">Bombs</span>}
          <AmbienceToggle on={ambience} onToggle={toggleAmbience} />
        </div>

        <LoungeStage w={L.w} h={L.h} width={width} maxHeight={typeof window === 'undefined' ? 600 : portrait ? Math.max(400, window.innerHeight - 400) : Math.max(280, window.innerHeight - 410)} label="President table">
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
                PRESIDENT · 3 LOW · 2 HIGH
              </textPath>
            </text>
          </svg>

          {v.phase === 'swap' && (
            <FeltNote at={L.centre}>
              Card swap
              {v.swaps.map((sw) => (
                <small key={sw.low}>
                  {who(sw.low)} → {who(sw.high)}: best {sw.count} · back: {sw.done ? '✓' : '…'}
                </small>
              ))}
              <small>
                <Secs deadline={v.deadline} />
              </small>
            </FeltNote>
          )}
          {leader != null && dealt && !busy && (
            <FeltNote at={pileAt}>
              <small>{leader === seat ? 'Your lead' : `${who(leader)} leads`}</small>
            </FeltNote>
          )}

          {dealt && v.players.map((_, i) => (i === seat ? null : <BackFan key={`fan:${i}`} at={S[i].backs} count={handShown[i]} w={L.backW} rot={S[i].rot} />))}
          <WonPile at={discardAt} count={discard > 0 ? Math.ceil(discard / 4) : 0} w={L.backW} label={`Discard heap: ${discard} card${discard === 1 ? '' : 's'}`} />

          <AnimatePresence>{pileCards}</AnimatePresence>

          {v.players.map((id, i) => {
            const out = outShown.get(i);
            const role = roleTag(i);
            return (
              <Plate
                key={id}
                room={room}
                id={id}
                at={S[i].plate}
                chips={null}
                me={i === seat}
                active={i === turnSeat || (v.phase === 'swap' && v.swaps.some((sw) => sw.high === i && !sw.done))}
                out={(playing && passedShown.has(i)) || out != null}
                tag={
                  out != null && !ended ? (
                    `out · ${ordinal(out)}`
                  ) : (
                    <>
                      {role ? `${role} · ` : ''}
                      {v.scores[i]} pt{v.scores[i] === 1 ? '' : 's'}
                      {lastWinner === i && playing && leader === i ? ' · won it' : ''}
                    </>
                  )
                }
                clock={turnClock?.player === id ? turnClock : null}
              />
            );
          })}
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

          {sheet && v.roles && !(gameOver && gameOver.fresh && !tl.past(gameOver)) && (
            <div className="cr-sheet" style={{ left: L.centre.x, top: L.centre.y }}>
              <h3>{over ? 'Final scores' : `After round ${R}`}</h3>
              <table>
                <thead>
                  <tr>
                    <th scope="col">{over ? 'Player' : 'Finished'}</th>
                    <th scope="col">{over ? 'Role' : 'New role'}</th>
                    <th scope="col">Round</th>
                    <th scope="col">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {sheetOrder.map((i) => {
                    const place = v.finished.indexOf(i);
                    return (
                      <tr key={v.players[i]} className={`${i === seat ? 'me' : ''}${v.scores[i] === top ? ' best' : ''}`} style={{ ['--pc' as string]: color(i) }}>
                        <td>
                          {over ? (v.scores[i] === top ? '🏆 ' : '') : `${ordinal(place + 1)} `}
                          <span className="dot" />
                          {who(i)}
                        </td>
                        <td className="zero">{roleTag(i)}</td>
                        <td className={n - 1 - place > 0 ? 'moon' : 'zero'}>+{n - 1 - place}</td>
                        <td>{v.scores[i]}</td>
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

        <div className={`lg-mine${canAct || swapHigh ? ' turn' : ''}`}>
          <div className="lg-prompt" aria-live="polite">
            {prompt}
          </div>
          {seated && !over && v.phase !== 'roundEnd' && dealt && (
            <>
              <div className={`cr-hand${dealM.fresh && now < dealM.at + DEAL_MS + 900 ? ' dealing' : ''}`}>
                <CardHand cards={sortPres(hand)} selected={selected} onToggle={myTurn || swapHigh ? toggle : undefined} playable={myTurn ? playable : undefined} fresh={freshCards} />
              </div>
              {myTurn && (
                <div className="lg-row">
                  <button type="button" className="lg-act primary" disabled={!okPlay} onClick={() => act({ type: 'play', cards: selected })}>
                    Play{selected.length ? ` ${selected.map(cardLabel).join(' ')}` : ''}
                  </button>
                  {pileTop && (
                    <button type="button" className="lg-act" disabled={!canAct} onClick={() => act({ type: 'pass' })}>
                      Pass
                    </button>
                  )}
                </div>
              )}
              {swapHigh && (
                <div className="lg-row">
                  <button type="button" className="lg-act primary" disabled={selected.length !== swapHigh.count} onClick={() => act({ type: 'give', cards: selected })}>
                    Give {selected.length ? selected.map(cardLabel).join(' ') : `${swapHigh.count} card${swapHigh.count > 1 ? 's' : ''}`}
                  </button>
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
