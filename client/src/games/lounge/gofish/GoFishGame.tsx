/**
 * Go Fish at the lounge table. The pond is a scatter of face-down cards in the middle; asks and answers are
 * speech bubbles over the seats ("Bob, got any 7s?" — "Here, 2." or "Go fish!"); handed-over cards fly from
 * one seat to the other, a fished card flies out of the pond (a lucky catch shows itself), and a book of four
 * pops onto its owner's shelf. The game ends with a sheet of everyone's books.
 *
 * Replayed from the game log on the timeline, so a turn that arrives in one jump still plays out step by step.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import type { GoFishView } from '../../../../../shared/games/gofish.ts';
import { RANK_PLURAL, cardLabel, rankOf, type Card, type Rank } from '../../../../../shared/games/cards.ts';
import type { TurnClockView } from '../../../../../shared/games/turntimer.ts';
import type { GameProps } from '../../types.ts';
import { useTurnAlert } from '../../common.tsx';
import { CardHand, CardRow, PlayingCard } from '../../cards/Cards.tsx';
import { AmbienceToggle, Banner, Bubble, LoungeStage, Plate, useLoungeAmbience, useWidth, type BannerSpec, type Pt } from '../Kit.tsx';
import { lsfx } from '../sfx.ts';
import { useTimeline, type Moment } from '../timeline.ts';
import { BackFan, FlyingBack } from '../cardroom/Room.tsx';
import { ringLayout } from '../cardroom/ring.ts';
import './gofish.css';

const BUBBLE_MS = 1300;
const plural = (r: Rank) => RANK_PLURAL[r];

/** The pond: a loose scatter of backs (a fixed scatter, so it doesn't shuffle on every render). */
function Pond({ at, count, w }: { at: Pt; count: number; w: number }) {
  const h = Math.round(w * 1.4);
  const shown = Math.min(14, Math.ceil(count / 3));
  return (
    <div className="gf2-pond" style={{ left: at.x, top: at.y }} role="img" aria-label={`Pond: ${count} card${count === 1 ? '' : 's'}`}>
      {Array.from({ length: shown }, (_, k) => {
        const a = k * 2.4;
        const r = 8 + (k % 5) * 9;
        return <i key={k} style={{ width: w, height: h, marginLeft: -w / 2, marginTop: -h / 2, transform: `translate(${Math.cos(a) * r * 1.5}px, ${Math.sin(a) * r}px) rotate(${(k * 47) % 180}deg)` }} />;
      })}
      {count === 0 ? <span className="gf2-dry">The pond is empty</span> : <b className="cr-fan-n">{count}</b>}
    </div>
  );
}

/** A seat's books: one card per book, fanned on a little shelf. */
function Shelf({ at, books, w }: { at: Pt; books: Rank[]; w: number }) {
  if (!books.length) return null;
  return (
    <div className="gf2-shelf" style={{ left: at.x, top: at.y }} role="img" aria-label={`${books.length} book${books.length === 1 ? '' : 's'}: ${books.map(plural).join(', ')}`}>
      <AnimatePresence initial={false}>
        {books.map((r, k) => (
          <motion.span key={r} className="gf2-book" style={{ marginLeft: k ? -w * 0.62 : 0, zIndex: k }} initial={{ scale: 1.8, opacity: 0, y: -20 }} animate={{ scale: 1, opacity: 1, y: 0 }} transition={{ duration: 0.4 }}>
            <PlayingCard card={`${r}s`} size="xs" />
          </motion.span>
        ))}
      </AnimatePresence>
      <b className="gf2-count">{books.length}</b>
    </div>
  );
}

export default function GoFishGame({ view: v, room, me, send, nameOf }: GameProps<GoFishView>) {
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

  const over = v.over;
  const who = (i: number) => (i === seat ? 'You' : nameOf(v.players[i]));
  const verb = (i: number, you: string, them: string) => (i === seat ? you : them);
  const turnClock = (v as GoFishView & { turnClock?: TurnClockView | null }).turnClock ?? null;
  const [ambience, toggleAmbience] = useLoungeAmbience(!over);
  const S = L.seats;
  const fromSeat = (i: number) => (i === seat ? L.hand : S[i].backs);
  const pondAt: Pt = { x: L.centre.x, y: L.centre.y - 10 };
  const shelfAt = (i: number): Pt => (i === seat ? { x: S[i].plate.x + (portrait ? 150 : 170), y: S[i].plate.y - 6 } : S[i].pile);

  const banners: (BannerSpec & { m: Moment; end: Moment })[] = [];
  const banner = (key: string, m: Moment, hold: number, spec: Omit<BannerSpec, 'key'>) => banners.push({ ...spec, key, m, end: tl.follow(`${key}:end`, m, hold) });
  const bubbles: { key: string; at: Pt; text: ReactNode; hot?: boolean; m: Moment; ms?: number }[] = [];
  const over_ = (i: number): Pt => ({ x: S[i].plate.x, y: S[i].plate.y - 26 });
  const flights: ReactNode[] = [];
  const flying = (m: Moment, ms = 700) => m.fresh && tl.past(m) && tl.now < m.at + ms;

  // ================= the game so far =================

  const pendingHand = Array(n).fill(0);
  const pendingBooks: Rank[][] = v.players.map(() => []);
  let pendingPond = 0;
  const hiddenMine = new Set<Card>();
  let myNew: Card[] = [];
  let lastAsk: { by: number; from: number; rank: Rank } | null = null;
  for (const e of v.log) {
    const key = `${e.seq}`;
    switch (e.kind) {
      case 'ask': {
        lastAsk = { by: e.by, from: e.from, rank: e.rank };
        const q = tl.at(`${key}:ask`, 250, 900, lsfx.knock);
        bubbles.push({ key: `${key}:q`, at: over_(e.by), text: `${e.from === seat ? 'Got' : `${nameOf(v.players[e.from])}, got`} any ${plural(e.rank)}?`, m: q, ms: 1700 });
        const a = tl.at(`${key}:ans`, 0, e.got ? 750 : 600, e.got ? lsfx.slide : lsfx.wave);
        bubbles.push({ key: `${key}:a`, at: over_(e.from), text: e.got ? `Here — ${e.got}` : 'Go fish!', hot: !e.got, m: a });
        if (!tl.past(a) && e.got) {
          pendingHand[e.by] -= e.got;
          pendingHand[e.from] += e.got;
        }
        if (e.got && flying(a)) for (let k = 0; k < e.got; k++) flights.push(<FlyingBack key={`give:${e.seq}:${k}`} from={fromSeat(e.from)} to={fromSeat(e.by)} w={L.backW + 6} delay={k * 0.09} />);
        if (e.by === seat && e.got && tl.past(a)) myNew = (v.hand ?? []).filter((c) => rankOf(c) === e.rank);
        break;
      }
      case 'fish': {
        if (e.empty) {
          const m = tl.at(key, 100, 500);
          bubbles.push({ key, at: over_(e.by), text: 'The pond is empty', m });
          break;
        }
        const m = tl.at(key, 120, e.lucky ? 1000 : 600, e.lucky ? () => (lsfx.deal(), setTimeout(lsfx.neon, 250)) : lsfx.deal);
        if (!tl.past(m)) {
          pendingHand[e.by]--;
          pendingPond++;
          if (e.by === seat && e.card) hiddenMine.add(e.card);
        } else if (e.by === seat && e.card) myNew = [e.card];
        if (flying(m)) flights.push(<FlyingBack key={`fish:${e.seq}`} from={pondAt} to={fromSeat(e.by)} w={L.backW + 6} rot={S[e.by].rot} />);
        if (e.lucky) bubbles.push({ key, at: over_(e.by), text: `Lucky catch! ${e.card ? cardLabel(e.card) : ''}`, hot: true, m });
        else if (e.reason === 'empty' && e.by !== seat) bubbles.push({ key, at: over_(e.by), text: 'Out of cards — draws one', m });
        break;
      }
      case 'book': {
        const m = tl.at(key, 150, 1000, () => (lsfx.chips(4), setTimeout(lsfx.neon, 120)));
        bubbles.push({ key, at: over_(e.by), text: `📚 Book of ${plural(e.rank)}!`, hot: true, m });
        if (!tl.past(m)) {
          pendingBooks[e.by].push(e.rank);
          pendingHand[e.by] += 4;
        }
        break;
      }
      case 'pass': {
        const m = tl.at(key, 100, 500);
        bubbles.push({ key, at: over_(e.by), text: 'No cards — skipped', m });
        break;
      }
    }
  }

  // ================= the end =================

  const counts = v.books.map((b) => b.length);
  const best = Math.max(...counts);
  const winners = v.players.map((_, i) => i).filter((i) => counts[i] === best);
  const endM = over ? tl.at('g:over', 400, 1600, lsfx.sting) : null;
  if (endM)
    banner('g:over', endM, 1600, {
      title: winners.length === n ? 'A draw' : winners.length > 1 ? 'A tie' : `${who(winners[0])} ${verb(winners[0], 'win', 'wins')}`,
      sub: `${best} book${best === 1 ? '' : 's'}${winners.length > 1 && winners.length < n ? ` each — ${winners.map(who).join(' & ')}` : ''}`,
      tone: 'gold',
    });
  const sheet = !!endM && tl.past(tl.follow('g:sheet', endM, 1600));

  // ================= the table now =================

  const now = tl.now;
  const busy = tl.busy;
  const handShown = v.handCounts.map((c, i) => Math.max(0, c - pendingHand[i]));
  const booksShown = v.books.map((b, i) => b.filter((r) => !pendingBooks[i].includes(r)));
  const turnSeat = !over && !busy ? v.turn : -1;

  // ================= your panel =================

  const hand = (v.hand ?? []).filter((c) => !hiddenMine.has(c));
  const myTurn = seated && !over && v.turn === seat;
  const canAct = myTurn && !busy;
  useTurnAlert(canAct);
  const [rank, setRank] = useState<Rank | null>(null);
  const [target, setTarget] = useState<number | null>(null);
  const others = v.players.map((_, i) => i).filter((i) => i !== seat);
  const askable = others.filter((i) => v.handCounts[i] > 0);
  const rankOk = !!rank && hand.some((c) => rankOf(c) === rank);
  const tgt = target != null && askable.includes(target) ? target : askable.length === 1 ? askable[0] : null;
  useEffect(() => {
    if (!myTurn) setRank(null);
  }, [myTurn]);
  const ask = async () => {
    if (!canAct || !rankOk || tgt == null) return;
    const r = await send({ type: 'ask', target: v.players[tgt], rank });
    if (r.ok) setRank(null);
  };
  const toggle = (c: Card) => {
    if (!canAct) return;
    setRank(rankOf(c) === rank ? null : rankOf(c));
  };

  let prompt: ReactNode;
  if (over) prompt = busy || !sheet ? 'The last book…' : winners.includes(seat) ? (winners.length > 1 ? 'A tie — you’re in it!' : 'You win!') : 'Game over';
  else if (!myTurn) prompt = `${who(v.turn)} ${verb(v.turn, 'are', 'is')} asking…`;
  else if (busy) prompt = 'Your turn…';
  else if (!rankOk) prompt = lastAsk?.by === seat ? 'Go again — tap a card to pick a rank' : 'Your turn — tap a card to pick a rank';
  else if (tgt == null) prompt = `Who do you want to ask for ${plural(rank!)}?`;
  else prompt = `Ask ${nameOf(v.players[tgt])} for ${plural(rank!)}?`;

  const current = banners.find((b) => b.m.fresh && b.m.at <= now && now < b.end.at) ?? null;
  const color = (i: number) => room.players.find((x) => x.id === v.players[i])?.color ?? '#888';
  const sheetOrder = [...v.players.keys()].sort((a, b) => counts[b] - counts[a]);

  return (
    <MotionConfig reducedMotion="user">
      <div className="lg gf2" ref={wrap}>
        <div className="lg-head">
          <span>
            Books made <strong>{counts.reduce((a, b) => a + b, 0)}</strong> of 13
          </span>
          <AmbienceToggle on={ambience} onToggle={toggleAmbience} />
        </div>

        <LoungeStage w={L.w} h={L.h} width={width} maxHeight={typeof window === 'undefined' ? 600 : portrait ? Math.max(400, window.innerHeight - 420) : Math.max(280, window.innerHeight - 460)} label="Go Fish table">
          <div className="lg-table" style={{ ...L.table, borderRadius: '50%' }} aria-hidden>
            <div className="lg-rail" />
            <div className="lg-felt" />
            <div className="lg-neon" />
          </div>

          <Pond at={pondAt} count={v.pondCount + pendingPond} w={L.backW + 4} />

          {v.players.map((_, i) => (i === seat ? null : <BackFan key={`fan:${i}`} at={S[i].backs} count={handShown[i]} w={L.backW} rot={S[i].rot} />))}
          {v.players.map((_, i) => (
            <Shelf key={`shelf:${i}`} at={shelfAt(i)} books={booksShown[i]} w={30} />
          ))}

          {v.players.map((id, i) => (
            <Plate
              key={id}
              room={room}
              id={id}
              at={S[i].plate}
              chips={null}
              me={i === seat}
              active={i === turnSeat}
              out={!over && handShown[i] === 0}
              tag={
                <>
                  {handShown[i] === 0 && !over ? 'no cards · ' : ''}
                  {booksShown[i].length} book{booksShown[i].length === 1 ? '' : 's'}
                </>
              }
              clock={turnClock?.player === id ? turnClock : null}
            />
          ))}
          {flights}
          <AnimatePresence>
            {bubbles
              .filter((b) => b.m.fresh && tl.past(b.m) && now < b.m.at + (b.ms ?? BUBBLE_MS))
              .map((b) => (
                <Bubble key={b.key} at={b.at} hot={b.hot}>
                  {b.text}
                </Bubble>
              ))}
          </AnimatePresence>

          {sheet && (
            <div className="cr-sheet gf2-sheet" style={{ left: L.centre.x, top: L.centre.y }}>
              <h3>Books</h3>
              <table>
                <thead>
                  <tr>
                    <th scope="col">Player</th>
                    <th scope="col">Books made</th>
                    <th scope="col">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {sheetOrder.map((i) => (
                    <tr key={v.players[i]} className={`${i === seat ? 'me' : ''}${counts[i] === best ? ' best' : ''}`} style={{ ['--pc' as string]: color(i) }}>
                      <td>
                        {counts[i] === best ? '🏆 ' : ''}
                        <span className="dot" />
                        {who(i)}
                      </td>
                      <td className="gf2-made">{v.books[i].length ? <CardRow cards={v.books[i].map((r) => `${r}s`)} size="xs" overlap={v.books[i].length > 5} /> : <span className="zero">—</span>}</td>
                      <td>{counts[i]}</td>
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
              {myTurn && askable.length > 1 && (
                <div className="lg-row gf2-targets" role="group" aria-label="Who to ask">
                  {askable.map((i) => (
                    <button key={i} type="button" className={`lg-act gf2-target${tgt === i ? ' on' : ''}`} aria-pressed={tgt === i} disabled={!canAct} onClick={() => setTarget(i)} style={{ ['--pc' as string]: color(i) }}>
                      <span className="dot" />
                      {nameOf(v.players[i])} · {handShown[i]}
                    </button>
                  ))}
                </div>
              )}
              <div className="cr-hand">
                <CardHand cards={hand} selected={rankOk ? hand.filter((c) => rankOf(c) === rank) : []} onToggle={myTurn ? toggle : undefined} fresh={myNew} />
              </div>
              {myTurn && (
                <div className="lg-row">
                  <button type="button" className="lg-act primary" disabled={!canAct || !rankOk || tgt == null} onClick={ask}>
                    {rankOk && tgt != null ? `Ask ${nameOf(v.players[tgt])} for ${plural(rank!)}` : 'Ask'}
                  </button>
                </div>
              )}
              {!hand.length && <div className="lg-prompt">No cards in hand</div>}
            </>
          )}
        </div>
      </div>
    </MotionConfig>
  );
}
