/**
 * Rummy at the lounge table. The stock and the discard pile sit at the top of the felt and the melds lie in
 * the middle, each on a tray edged in the colour of whoever laid it down. Draws fly from the stock (or the
 * discard, face up) to the seat; a new meld pops onto the felt and laid-off cards light up on theirs; a
 * discard flies onto the pile. Going out — or the stock running dry for good — gets a banner, then everyone's
 * hand is turned over on a sheet with the points left.
 *
 * Your turn: draw (tap the stock or the discard), then pick cards — "Lay down" a set or a run, or tap a meld
 * on the table that the picked cards fit (it glows) to lay them off — and discard one to end the turn.
 *
 * Replayed from the game log on the timeline, so moves that arrive in one jump still play out one by one.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { asMeld, asRun, asSet, type Meld, type RummyView } from '../../../../../shared/games/rummy.ts';
import { cardLabel, sortBySuit, sortCards, type Card } from '../../../../../shared/games/cards.ts';
import type { TurnClockView } from '../../../../../shared/games/turntimer.ts';
import type { GameProps } from '../../types.ts';
import { useTurnAlert } from '../../common.tsx';
import { CardHand, CardRow, PlayingCard } from '../../cards/Cards.tsx';
import { AmbienceToggle, Banner, Bubble, LoungeStage, Plate, TableCard, useLoungeAmbience, useWidth, type BannerSpec, type Pt } from '../Kit.tsx';
import { lsfx } from '../sfx.ts';
import { useTimeline, type Moment } from '../timeline.ts';
import { BackFan, FlyingBack, Stock } from '../cardroom/Room.tsx';
import { ringLayout } from '../cardroom/ring.ts';
import './rummy.css';

const SORT_KEY = 'buddies.rummy.sort';
const BUBBLE_MS = 1200;

function fitsMeld(m: Meld, cards: Card[]) {
  if (!cards.length) return false;
  const all = [...m.cards, ...cards];
  return !!(m.kind === 'set' ? asSet(all) : asRun(all));
}

export default function RummyGame({ view: v, room, me, send, nameOf }: GameProps<RummyView>) {
  const [wrap, width] = useWidth<HTMLDivElement>();
  const portrait = width > 0 && width < 640;
  const n = v.players.length;
  const seat = v.players.indexOf(me);
  const seated = seat >= 0 && !!v.hand;
  const bottom = seat >= 0 ? seat : 0;
  const L = useMemo(() => ringLayout(n, bottom, portrait), [n, bottom, portrait]);
  const { begin, rerender } = useTimeline();
  const tl = begin();
  const first = v.log[0]?.seq ?? 0;
  tl.prune((k) => k.startsWith('g:') || Number(k.split(':')[0]) >= first);

  const over = v.phase === 'over';
  const who = (i: number) => (i === seat ? 'You' : nameOf(v.players[i]));
  const verb = (i: number, you: string, them: string) => (i === seat ? you : them);
  const turnClock = (v as RummyView & { turnClock?: TurnClockView | null }).turnClock ?? null;
  const [ambience, toggleAmbience] = useLoungeAmbience(!over);
  const S = L.seats;
  const fromSeat = (i: number) => (i === seat ? L.hand : S[i].backs);
  const cw = L.cardW;
  const pilesY = portrait ? L.centre.y - 200 : L.centre.y - 110;
  const stockAt: Pt = { x: L.centre.x - cw * 0.8, y: pilesY };
  const discardAt: Pt = { x: L.centre.x + cw * 0.8, y: pilesY };
  const meldBox = portrait
    ? { left: L.table.left + 50, top: L.centre.y - 130, width: L.table.width - 100, height: 330 }
    : { left: L.table.left + 150, top: L.centre.y - 45, width: L.table.width - 300, height: 175 };

  const banners: (BannerSpec & { m: Moment; end: Moment })[] = [];
  const banner = (key: string, m: Moment, hold: number, spec: Omit<BannerSpec, 'key'>) => banners.push({ ...spec, key, m, end: tl.follow(`${key}:end`, m, hold) });
  const bubbles: { key: string; at: Pt; text: ReactNode; hot?: boolean; m: Moment }[] = [];
  const over_ = (i: number): Pt => ({ x: S[i].plate.x, y: S[i].plate.y - 26 });
  const flights: ReactNode[] = [];
  const flying = (m: Moment, ms = 650) => m.fresh && tl.past(m) && tl.now < m.at + ms;

  // ================= the hand so far =================

  const pendingHand = Array(n).fill(0);
  let pendingStock = 0;
  const pendingMelds = new Set<number>();
  const pendingCards = new Set<Card>();
  const freshCards = new Set<Card>();
  const meldM = new Map<number, Moment>();
  const hiddenMine = new Set<Card>();
  let myNew: Card[] = [];
  // The discard pile's top: a discard still in the air isn't on it yet; a card still being taken still is.
  let topPending: Card | null = null;
  let takingTop: Card | null = null;
  let discardM: { card: Card; by: number; m: Moment } | null = null;
  for (const e of v.log) {
    const key = `${e.seq}`;
    switch (e.kind) {
      case 'draw': {
        const m = tl.at(key, 150, 450, e.from === 'discard' ? lsfx.slide : lsfx.deal);
        if (!tl.past(m)) {
          pendingHand[e.by]--;
          if (e.from === 'stock') pendingStock++;
          else if (e.card) takingTop = e.card;
          if (e.by === seat && e.card) hiddenMine.add(e.card);
        } else if (e.by === seat && e.card) myNew = [e.card];
        if (flying(m)) flights.push(<FlyingBack key={`draw:${e.seq}`} from={e.from === 'stock' ? stockAt : discardAt} to={fromSeat(e.by)} w={L.backW + 6} rot={S[e.by].rot} />);
        if (e.from === 'discard' && e.by !== seat) bubbles.push({ key, at: over_(e.by), text: `Takes ${e.card ? cardLabel(e.card) : 'the discard'}`, m });
        break;
      }
      case 'meld': {
        const m = tl.at(key, 200, 900, () => (lsfx.slide(), setTimeout(lsfx.neon, 200)));
        meldM.set(e.meld, m);
        bubbles.push({ key, at: over_(e.by), text: `Meld! ${e.cards.map(cardLabel).join(' ')}`, hot: true, m });
        if (!tl.past(m)) {
          pendingMelds.add(e.meld);
          pendingHand[e.by] += e.cards.length;
        } else if (m.fresh && tl.now < m.at + 1800) e.cards.forEach((c) => freshCards.add(c));
        break;
      }
      case 'layoff': {
        const m = tl.at(key, 200, 700, () => (lsfx.deal(), setTimeout(lsfx.flip, 150)));
        bubbles.push({ key, at: over_(e.by), text: `Lays off ${e.cards.map(cardLabel).join(' ')}`, m });
        if (!tl.past(m)) {
          e.cards.forEach((c) => pendingCards.add(c));
          pendingHand[e.by] += e.cards.length;
        } else if (m.fresh && tl.now < m.at + 1800) e.cards.forEach((c) => freshCards.add(c));
        break;
      }
      case 'discard': {
        const m = tl.at(key, 150, 450, () => (lsfx.deal(), setTimeout(lsfx.flip, 160)));
        discardM = { card: e.card, by: e.by, m };
        if (!tl.past(m)) {
          pendingHand[e.by]++;
          topPending = e.card;
        }
        break;
      }
      case 'reshuffle': {
        const m = tl.at(key, 250, 800, lsfx.riffle);
        bubbles.push({ key, at: { x: stockAt.x, y: stockAt.y - 62 }, text: 'Reshuffled', m });
        if (flying(m, 750)) for (let k = 0; k < 5; k++) flights.push(<FlyingBack key={`rs:${e.seq}:${k}`} from={discardAt} to={stockAt} w={L.backW + 6} delay={k * 0.07} />);
        break;
      }
      case 'out': {
        const m = tl.at(key, 300, 1500, e.by === seat ? lsfx.win : lsfx.neon);
        banner(`${key}:b`, m, 1500, { title: `${who(e.by)} ${verb(e.by, 'go', 'goes')} out!`, sub: 'Not a card left', tone: 'gold' });
        break;
      }
      case 'stalemate': {
        const m = tl.at(key, 300, 1500, lsfx.sting);
        const w = v.winner;
        banner(`${key}:b`, m, 1500, { title: 'The stock’s run dry', sub: w == null ? 'Tied on points' : `${who(w)} ${verb(w, 'have', 'has')} the fewest points`, tone: 'cyan' });
        break;
      }
    }
  }

  // ================= the end =================

  const endM = over ? tl.at('g:over', 200, 300) : null;
  const sheet = !!endM && tl.past(endM);

  // ================= the table now =================

  const now = tl.now;
  const busy = tl.busy;
  const handShown = v.handCounts.map((c, i) => Math.max(0, c - pendingHand[i]));
  const turnSeat = !over && !busy ? v.turn : -1;
  const melds = v.melds.filter((m) => !pendingMelds.has(m.id)).map((m) => ({ ...m, cards: m.cards.filter((c) => !pendingCards.has(c)) }));
  const top = takingTop ?? (topPending && topPending === v.discardTop ? null : v.discardTop);
  const discardFrom = discardM && discardM.card === top && discardM.m.fresh ? { ...fromSeat(discardM.by), r: S[discardM.by].rot } : null;

  // ================= your panel =================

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
  const raw = (v.hand ?? []).filter((c) => !hiddenMine.has(c));
  const hand = bySuit ? sortBySuit(raw) : sortCards(raw);
  const myTurn = seated && !over && v.turn === seat;
  const canAct = myTurn && !busy;
  useTurnAlert(canAct);
  const [sel, setSel] = useState<Card[]>([]);
  const selected = sel.filter((c) => hand.includes(c));
  useEffect(() => {
    if (!myTurn) setSel([]);
  }, [myTurn]);
  const drawPhase = canAct && v.phase === 'draw';
  const playPhase = canAct && v.phase === 'play';
  const canMeld = playPhase && selected.length >= 3 && !!asMeld(selected);
  const canDiscard = playPhase && selected.length === 1 && (selected[0] !== v.tookDiscard || hand.length === 1);
  const act = async (a: unknown) => {
    const r = await send(a);
    if (r.ok) setSel([]);
  };
  const toggle = (c: Card) => {
    if (!playPhase) return;
    setSel((s) => (s.includes(c) ? s.filter((x) => x !== c) : [...s, c]));
  };

  let prompt: ReactNode;
  if (over) prompt = !sheet || busy ? 'The last move…' : v.winner === seat ? 'You win!' : v.winner == null ? 'A tie on points' : `${who(v.winner)} ${verb(v.winner, 'win', 'wins')}`;
  else if (!myTurn) prompt = `${who(v.turn)} ${v.phase === 'draw' ? 'to draw' : 'is playing'}`;
  else if (busy) prompt = 'Your turn…';
  else if (v.phase === 'draw') prompt = 'Draw from the stock, or take the top discard';
  else if (selected.length === 0) prompt = 'Pick cards to meld or lay off, then one to discard';
  else if (canMeld) prompt = 'That’s a meld — lay it down?';
  else if (selected.length === 1) prompt = canDiscard ? 'Discard it, or tap a glowing meld to lay it off' : 'You can’t throw back the card you just took';
  else if (melds.some((m) => fitsMeld(m, selected))) prompt = 'Tap a glowing meld to lay these off';
  else prompt = 'Not a set or a run yet';

  const current = banners.find((b) => b.m.fresh && b.m.at <= now && now < b.end.at) ?? null;
  const color = (i: number) => room.players.find((x) => x.id === v.players[i])?.color ?? '#888';
  const many = melds.length > (portrait ? 8 : 6);

  return (
    <MotionConfig reducedMotion="user">
      <div className="lg rm2" ref={wrap}>
        <div className="lg-head">
          <span>
            Melds on the table <strong>{melds.length}</strong>
          </span>
          <AmbienceToggle on={ambience} onToggle={toggleAmbience} />
        </div>

        <LoungeStage w={L.w} h={L.h} width={width} maxHeight={typeof window === 'undefined' ? 600 : portrait ? Math.max(400, window.innerHeight - 420) : Math.max(280, window.innerHeight - 460)} label="Rummy table">
          <div className="lg-table" style={{ ...L.table, borderRadius: '50%' }} aria-hidden>
            <div className="lg-rail" />
            <div className="lg-felt" />
            <div className="lg-neon" />
          </div>

          <Stock at={stockAt} count={v.stockCount + pendingStock} w={cw} onDraw={drawPhase ? () => act({ type: 'draw', from: 'stock' }) : undefined} hot={drawPhase} />
          <div className="rm2-discard" style={{ left: discardAt.x, top: discardAt.y, width: cw, height: Math.round(cw * 1.4) }}>
            {v.discardCount > 1 && <i aria-hidden />}
            {!top && <span className="rm2-empty">discard</span>}
          </div>
          {top && (
            <TableCard key={`top:${top}`} card={top} at={{ ...discardAt, r: 0 }} from={discardFrom} flip={!discardM || discardM.by !== seat} w={cw} z={12} glow={drawPhase} />
          )}
          {drawPhase && top && (
            <button type="button" className="rm2-take" style={{ left: discardAt.x, top: discardAt.y, width: cw, height: Math.round(cw * 1.4) }} onClick={() => act({ type: 'draw', from: 'discard' })} aria-label={`Take the ${cardLabel(top)} from the discard pile`} />
          )}

          <div className={`rm2-melds${many ? ' many' : ''}`} style={meldBox} role="group" aria-label="Melds on the table">
            {melds.length === 0 && <span className="rm2-none">Melds go here</span>}
            <AnimatePresence initial={false}>
              {melds.map((m) => {
                const fits = playPhase && fitsMeld(m, selected);
                const fresh = meldM.get(m.id)?.fresh && tl.now < (meldM.get(m.id)?.at ?? 0) + 1800;
                return (
                  <motion.button
                    key={m.id}
                    type="button"
                    layout
                    className={`rm2-meld${fits ? ' fits' : ''}${fresh ? ' fresh' : ''}`}
                    style={{ ['--pc' as string]: color(m.by) }}
                    disabled={!fits}
                    onClick={() => act({ type: 'layoff', meld: m.id, cards: selected })}
                    aria-label={`${m.kind === 'set' ? 'Set' : 'Run'} by ${who(m.by)}: ${m.cards.map(cardLabel).join(' ')}${fits ? ' — lay off here' : ''}`}
                    initial={{ scale: 0.4, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ duration: 0.35 }}
                  >
                    {m.cards.map((c) => (
                      <span key={c} className={`rm2-mc${freshCards.has(c) ? ' lit' : ''}`}>
                        <PlayingCard card={c} size={many ? 'xs' : 'sm'} />
                      </span>
                    ))}
                  </motion.button>
                );
              })}
            </AnimatePresence>
          </div>

          {v.players.map((_, i) => (i === seat ? null : <BackFan key={`fan:${i}`} at={S[i].backs} count={handShown[i]} w={L.backW} rot={S[i].rot} />))}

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
                over && sheet && v.points ? (
                  `${v.points[i]} pts left`
                ) : (
                  <>
                    {handShown[i]} card{handShown[i] === 1 ? '' : 's'}
                    {i === turnSeat ? (v.phase === 'draw' ? ' · drawing' : ' · playing') : ''}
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
                <Bubble key={b.key} at={b.at} hot={b.hot}>
                  {b.text}
                </Bubble>
              ))}
          </AnimatePresence>

          {sheet && v.reveal && v.points && (
            <div className="cr-sheet rm2-sheet" style={{ left: L.centre.x, top: L.centre.y }}>
              <h3>Hands turned over</h3>
              <table>
                <thead>
                  <tr>
                    <th scope="col">Player</th>
                    <th scope="col">Left holding</th>
                    <th scope="col">Points</th>
                  </tr>
                </thead>
                <tbody>
                  {[...v.players.keys()]
                    .sort((a, b) => (a === v.winner ? -1 : b === v.winner ? 1 : v.points![a] - v.points![b]))
                    .map((i) => (
                      <tr key={v.players[i]} className={`${i === seat ? 'me' : ''}${i === v.winner ? ' best' : ''}`} style={{ ['--pc' as string]: color(i) }}>
                        <td>
                          {i === v.winner ? '🏆 ' : ''}
                          <span className="dot" />
                          {who(i)}
                        </td>
                        <td className="rm2-left">{v.reveal![i].length ? <CardRow cards={sortBySuit(v.reveal![i])} size="xs" overlap={v.reveal![i].length > 5} /> : <span className="moon">out!</span>}</td>
                        <td className={v.points![i] ? 'plus' : 'moon'}>{v.points![i]}</td>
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

        <div className={`lg-mine${canAct ? ' turn' : ''}`}>
          <div className="lg-prompt" aria-live="polite">
            {prompt}
          </div>
          {seated && !over && (
            <>
              <div className="cr-hand">
                <CardHand cards={hand} selected={selected} onToggle={myTurn && v.phase === 'play' ? toggle : undefined} fresh={myNew} />
              </div>
              <div className="lg-row">
                {myTurn && v.phase === 'draw' && (
                  <>
                    <button type="button" className="lg-act primary" disabled={!drawPhase} onClick={() => act({ type: 'draw', from: 'stock' })}>
                      Draw from the stock
                    </button>
                    <button type="button" className="lg-act" disabled={!drawPhase || !top} onClick={() => act({ type: 'draw', from: 'discard' })}>
                      Take {top ? cardLabel(top) : 'the discard'}
                    </button>
                  </>
                )}
                {myTurn && v.phase === 'play' && (
                  <>
                    <button type="button" className="lg-act primary" disabled={!canMeld} onClick={() => act({ type: 'meld', cards: selected })}>
                      Lay down meld
                    </button>
                    <button type="button" className="lg-act" disabled={!canDiscard} onClick={() => act({ type: 'discard', card: selected[0] })}>
                      Discard{selected.length === 1 ? ` ${cardLabel(selected[0])}` : ''}
                    </button>
                    {selected.length > 0 && (
                      <button type="button" className="lg-act ghost" onClick={() => setSel([])}>
                        Clear
                      </button>
                    )}
                  </>
                )}
                <button type="button" className="lg-act ghost rm2-sort" onClick={toggleSort}>
                  Sort by {bySuit ? 'rank' : 'suit'}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </MotionConfig>
  );
}
