/**
 * Literature at the lounge table. Two teams sit in alternate seats; the nine sets lie in a 3×3 grid in the
 * middle and light up in the colour of the team that wins them. Asks and answers are speech bubbles
 * ("Bob, got the 5♥?" — "Here you go" or "No"), and a handed-over card flies from one seat to the other.
 * A claim gets a banner (right, or a misclaim), and its six cards fly from wherever they really were onto the
 * set's tile. The game ends with a sheet of each team's sets.
 *
 * Replayed from the game log on the timeline, so a turn that arrives in one jump still plays out step by step.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { AnimatePresence, MotionConfig } from 'motion/react';
import { NULL_SET, SETS, SET_BY_ID, TEAM_NAME, litLabel, pickChoices, setOf, type LiteratureView, type SetId, type SetOwner, type Team } from '../../../../../shared/games/literature.ts';
import type { Card } from '../../../../../shared/games/cards.ts';
import type { TurnClockView } from '../../../../../shared/games/turntimer.ts';
import type { GameProps } from '../../types.ts';
import { useTurnAlert } from '../../common.tsx';
import { CardHand, PlayingCard } from '../../cards/Cards.tsx';
import { AmbienceToggle, Banner, Bubble, LoungeStage, Plate, useLoungeAmbience, useWidth, type BannerSpec, type Pt } from '../Kit.tsx';
import { lsfx } from '../sfx.ts';
import { useTimeline, type Moment } from '../timeline.ts';
import { BackFan, FlyingBack } from '../cardroom/Room.tsx';
import { ringLayout } from '../cardroom/ring.ts';
import './literature.css';

const BUBBLE_MS = 1400;
const SHORT = ['Gold', 'Teal'] as const;

/** One set on the felt: open, won by a team, or a null set (misclaimed, nobody's). */
function SetTile({ at, id, team, w, h, portrait, narrow }: { at: Pt; id: SetId; team: SetOwner | null; w: number; h: number; portrait: boolean; narrow: boolean }) {
  const x = SET_BY_ID[id];
  const label = `${x.name}: ${team == null ? 'open' : team === NULL_SET ? 'null set, nobody’s' : `won by ${TEAM_NAME[team]}`}`;
  return (
    <div className={`lt-tile${team == null ? '' : team === NULL_SET ? ' tnull' : ` t${team}`}`} style={{ left: at.x, top: at.y, width: w, height: h }} role="img" aria-label={label}>
      <b>{portrait ? x.short.replace('Low', 'Lo').replace('High', 'Hi').replace('8s & jokers', '8s ★') : x.short}</b>
      <span>{team == null ? (id === 'eights' ? (narrow ? '+ ★★' : '8s + jokers') : id.startsWith('lo') ? '2 – 7' : '9 – A') : team === NULL_SET ? 'Null' : SHORT[team]}</span>
    </div>
  );
}

export default function LiteratureGame({ view: v, room, me, send, nameOf }: GameProps<LiteratureView>) {
  const [wrap, width] = useWidth<HTMLDivElement>();
  const portrait = width > 0 && width < 640;
  const n = v.players.length;
  const seat = v.players.indexOf(me);
  const seated = seat >= 0 && !!v.hand;
  const myTeam: Team | null = seated ? v.teams[seat] : null;
  const bottom = seat >= 0 ? seat : 0;
  const L = useMemo(() => ringLayout(n, bottom, portrait), [n, bottom, portrait]);
  const { begin, rerender } = useTimeline();
  const tl = begin();
  const first = v.log[0]?.seq ?? 0;
  tl.prune((k) => k.startsWith('g:') || Number(k.split(':')[0]) >= first);

  const over = v.over;
  const who = (i: number) => (i === seat ? 'You' : nameOf(v.players[i]));
  const teamName = (t: Team) => (t === myTeam ? 'Your team' : TEAM_NAME[t]);
  const turnClock = (v as LiteratureView & { turnClock?: TurnClockView | null }).turnClock ?? null;
  const [ambience, toggleAmbience] = useLoungeAmbience(!over);
  const S = L.seats;
  const fromSeat = (i: number) => (i === seat ? L.hand : S[i].backs);
  const over_ = (i: number): Pt => ({ x: S[i].plate.x, y: S[i].plate.y - 26 });

  // The nine sets, 3×3 in the middle.
  // On a phone with seats at the sides (4 or 8 players) their fans come in close, so the tiles narrow.
  const narrow = portrait && n % 4 === 0;
  const T = narrow ? { w: 56, h: 42, gx: 4, gy: 6 } : portrait ? { w: 86, h: 42, gx: 6, gy: 6 } : { w: 118, h: 46, gx: 10, gy: 8 };
  const tileAt = (k: number): Pt => ({ x: L.centre.x + ((k % 3) - 1) * (T.w + T.gx), y: L.centre.y + (Math.floor(k / 3) - 1) * (T.h + T.gy) });

  const banners: (BannerSpec & { m: Moment; end: Moment })[] = [];
  const banner = (key: string, m: Moment, hold: number, spec: Omit<BannerSpec, 'key'>) => banners.push({ ...spec, key, m, end: tl.follow(`${key}:end`, m, hold) });
  const bubbles: { key: string; at: Pt; text: ReactNode; hot?: boolean; m: Moment; ms?: number }[] = [];
  const flights: ReactNode[] = [];
  const flying = (m: Moment, ms = 700) => m.fresh && tl.past(m) && tl.now < m.at + ms;

  // ================= the game so far =================

  const pendingHand = Array(n).fill(0);
  const pendingSets = new Set<number>();
  const hiddenMine = new Set<Card>();
  const unclaimedMine: Card[] = [];
  let myNew: Card[] = [];
  let lastAsk: { by: number; got: boolean } | null = null;
  for (const e of v.log) {
    const key = `${e.seq}`;
    switch (e.kind) {
      case 'ask': {
        lastAsk = { by: e.by, got: e.got };
        const q = tl.at(`${key}:ask`, 250, 950, lsfx.knock);
        bubbles.push({ key: `${key}:q`, at: over_(e.by), text: `${e.from === seat ? 'Got' : `${nameOf(v.players[e.from])}, got`} the ${litLabel(e.card)}?`, m: q, ms: 1800 });
        const a = tl.at(`${key}:ans`, 0, e.got ? 750 : 650, e.got ? lsfx.slide : lsfx.wave);
        bubbles.push({ key: `${key}:a`, at: over_(e.from), text: e.got ? 'Here you go' : 'No', hot: !e.got, m: a });
        if (e.got && !tl.past(a)) {
          pendingHand[e.by]--;
          pendingHand[e.from]++;
          if (e.by === seat) hiddenMine.add(e.card);
          if (e.from === seat) unclaimedMine.push(e.card);
        }
        if (e.got && flying(a)) flights.push(<FlyingBack key={`give:${e.seq}`} from={fromSeat(e.from)} to={fromSeat(e.by)} w={L.backW + 6} />);
        if (e.got && e.by === seat && tl.past(a)) myNew = [e.card];
        break;
      }
      case 'claim': {
        const x = SET_BY_ID[e.set];
        const k = SETS.findIndex((s) => s.id === e.set);
        const q = tl.at(`${key}:call`, 250, 900, lsfx.knock);
        bubbles.push({ key: `${key}:q`, at: over_(e.by), text: `Claiming ${x.short}!`, m: q, ms: 1300 });
        const m = tl.at(key, 0, 1700, e.ok ? () => (lsfx.chips(6), setTimeout(lsfx.neon, 200)) : lsfx.sting);
        banner(key, m, 1700, {
          title: `${who(e.by)} ${e.by === seat ? 'claim' : 'claims'} ${x.short}`,
          sub: e.team == null ? 'Misclaim — null set, nobody gets it' : e.ok ? `Right! ${teamName(e.team)} wins the set` : `Misclaim — ${teamName(e.team)} gets it`,
          tone: e.ok ? 'gold' : 'pink',
        });
        if (!tl.past(m)) {
          pendingSets.add(k);
          for (const c of x.cards) {
            const w = e.where[c];
            if (w >= 0) pendingHand[w]--;
            if (w === seat) unclaimedMine.push(c);
          }
        }
        if (flying(m, 900))
          x.cards.forEach((c, j) => {
            const w = e.where[c];
            if (w >= 0) flights.push(<FlyingBack key={`claim:${e.seq}:${c}`} from={fromSeat(w)} to={tileAt(k)} w={L.backW + 2} delay={j * 0.07} />);
          });
        break;
      }
      case 'next': {
        if (e.by == null && e.reason === 'claim') break;
        const m = tl.at(key, 100, 700);
        const text = e.reason === 'empty' && e.by == null ? `Out of cards — over to ${who(e.to)}` : e.by === e.to ? 'I’ll go' : `Over to ${who(e.to)}`;
        bubbles.push({ key, at: over_(e.by ?? e.to), text, m });
        break;
      }
    }
  }

  // ================= the end =================

  const sets = [0, 1].map((t) => v.claimed.filter((c) => c === t).length);
  const nulls = SETS.filter((_, k) => v.claimed[k] === NULL_SET);
  // Null sets count for nobody, so the teams can tie.
  const tie = sets[0] === sets[1];
  const winner: Team = sets[0] > sets[1] ? 0 : 1;
  const endM = over ? tl.at('g:over', 400, 1700, lsfx.win) : null;
  if (endM)
    banner('g:over', endM, 1700, {
      title: tie ? 'It’s a tie!' : `${teamName(winner)} wins!`,
      sub: `${sets[winner]} sets to ${sets[1 - winner]}${nulls.length ? ` · ${nulls.length} null` : ''}`,
      tone: 'gold',
    });
  const sheet = !!endM && tl.past(tl.follow('g:sheet', endM, 1700));

  // ================= the table now =================

  const now = tl.now;
  const busy = tl.busy;
  const handShown = v.handCounts.map((c, i) => Math.max(0, c - pendingHand[i]));
  const claimedShown = v.claimed.map((c, k) => (pendingSets.has(k) ? null : c));
  const shown = (c: SetOwner) => claimedShown.filter((x) => x === c).length;
  const turnSeat = !over && !busy && v.phase.kind === 'play' ? v.turn : -1;

  // ================= your panel =================

  const hand = [...(v.hand ?? []).filter((c) => !hiddenMine.has(c)), ...unclaimedMine];
  const sortedHand = SETS.flatMap((x) => x.cards).filter((c) => hand.includes(c));
  const picking = !over && v.phase.kind === 'pick' ? v.phase : null;
  const myTurn = seated && !over && v.phase.kind === 'play' && v.turn === seat;
  const myPick = seated && !!picking && picking.team === myTeam;
  const canAct = (myTurn || myPick) && !busy;
  useTurnAlert(canAct);

  const [mode, setMode] = useState<'ask' | 'claim'>('ask');
  const [card, setCard] = useState<Card | null>(null);
  const [askSet, setAskSet] = useState<SetId | null>(null);
  const [target, setTarget] = useState<number | null>(null);
  const [claimSet, setClaimSet] = useState<SetId | null>(null);
  const [holders, setHolders] = useState<Record<Card, number>>({});
  useEffect(() => {
    if (!myTurn) {
      setCard(null);
      setAskSet(null);
      setClaimSet(null);
      setHolders({});
      setMode('ask');
    }
  }, [myTurn]);

  const live = v.hand ?? [];
  const opponents = v.players.map((_, i) => i).filter((i) => myTeam != null && v.teams[i] !== myTeam && v.handCounts[i] > 0);
  const mates = v.players.map((_, i) => i).filter((i) => myTeam != null && i !== seat && v.teams[i] === myTeam);
  const mySets = SETS.filter((x) => x.cards.some((c) => live.includes(c)));
  const askRows = mySets.map((x) => ({ x, cards: x.cards.filter((c) => !live.includes(c)) })).filter((r) => r.cards.length);
  // The set you're asking from: the one you tapped in your hand, or your only one.
  const askRow = askRows.find((r) => r.x.id === askSet) ?? (askRows.length === 1 ? askRows[0] : null);
  const cardOk = !!card && !!askRow && askRow.cards.includes(card);
  const tgt = target != null && opponents.includes(target) ? target : opponents.length === 1 ? opponents[0] : null;
  const canAsk = opponents.length > 0 && askRows.length > 0;
  const effMode = canAsk ? mode : 'claim';
  const openSets = SETS.filter((_, k) => v.claimed[k] === null);
  const chosen = claimSet && openSets.some((x) => x.id === claimSet) ? SET_BY_ID[claimSet] : null;
  const holderOf = (c: Card) => (live.includes(c) ? seat : holders[c]);
  const claimReady = !!chosen && chosen.cards.every((c) => holderOf(c) != null);

  const pickSet = (c: Card) => {
    if (!canAct) return;
    const id = setOf(c) ?? null;
    setAskSet(askRow?.x.id === id ? null : id);
    setCard(null);
  };
  const ask = async () => {
    if (!canAct || !cardOk || tgt == null) return;
    const r = await send({ type: 'ask', target: v.players[tgt], card });
    if (r.ok) setCard(null);
  };
  const claim = async () => {
    if (!canAct || !chosen || !claimReady) return;
    const r = await send({ type: 'claim', set: chosen.id, holders: Object.fromEntries(chosen.cards.map((c) => [c, v.players[holderOf(c)!]])) });
    if (r.ok) {
      setClaimSet(null);
      setHolders({});
      setMode('ask');
    }
  };
  const pickNext = (i: number) => canAct && send({ type: 'next', player: v.players[i] });

  let prompt: ReactNode;
  const lastClaim = v.log.findLast((e) => e.kind === 'claim');
  if (over) prompt = busy || !sheet ? 'The last set…' : tie ? 'It’s a tie!' : winner === myTeam ? 'Your team wins!' : myTeam == null ? `${TEAM_NAME[winner]} wins` : 'Your team lost this one';
  else if (picking)
    prompt = busy ? '…' : myPick ? (lastClaim?.team === myTeam ? 'Your team won the set: pick who goes next' : 'Your team picks who goes next') : `${TEAM_NAME[picking.team]} is picking who goes next…`;
  else if (!myTurn) prompt = `${who(v.turn)} ${v.turn === seat ? 'are' : 'is'} asking…`;
  else if (busy) prompt = 'Your turn…';
  else if (effMode === 'claim') prompt = !canAsk ? 'Nobody to ask: claim a set' : chosen ? `Who holds each card of ${chosen.short}?` : 'Pick a set to claim';
  else if (!askRow) prompt = lastAsk?.by === seat && lastAsk.got ? 'Got it! Ask again — tap a card in your hand to pick its set' : 'Your turn — tap a card in your hand to pick its set';
  else if (!cardOk) prompt = `Which card of ${askRow.x.short} do you want?`;
  else if (tgt == null) prompt = `Who do you want to ask for the ${litLabel(card!)}?`;
  else prompt = `Ask ${nameOf(v.players[tgt])} for the ${litLabel(card!)}?`;

  const current = banners.find((b) => b.m.fresh && b.m.at <= now && now < b.end.at) ?? null;
  const color = (i: number) => room.players.find((x) => x.id === v.players[i])?.color ?? '#888';
  const teamTag = (t: Team) => <span className={`lt-team t${t}`}>{SHORT[t]}</span>;

  return (
    <MotionConfig reducedMotion="user">
      <div className="lg lt" ref={wrap}>
        <div className="lg-head">
          <span>
            {teamTag(0)} <strong>{shown(0)}</strong> · {teamTag(1)} <strong>{shown(1)}</strong> · {shown(NULL_SET) > 0 && <>{shown(NULL_SET)} null · </>}
            {9 - shown(0) - shown(1) - shown(NULL_SET)} open
          </span>
          <AmbienceToggle on={ambience} onToggle={toggleAmbience} />
        </div>

        <LoungeStage w={L.w} h={L.h} width={width} maxHeight={typeof window === 'undefined' ? 600 : portrait ? Math.max(400, window.innerHeight - 440) : Math.max(280, window.innerHeight - 470)} label="Literature table">
          <div className="lg-table" style={{ ...L.table, borderRadius: '50%' }} aria-hidden>
            <div className="lg-rail" />
            <div className="lg-felt" />
            <div className="lg-neon" />
          </div>

          {SETS.map((x, k) => (
            <SetTile key={x.id} at={tileAt(k)} id={x.id} team={claimedShown[k]} w={T.w} h={T.h} portrait={portrait} narrow={narrow} />
          ))}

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
              out={!over && handShown[i] === 0}
              tag={
                <>
                  {teamTag(v.teams[i])} · {handShown[i]}
                  {portrait ? '' : ` card${handShown[i] === 1 ? '' : 's'}`}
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
            <div className="cr-sheet lt-sheet" style={{ left: L.centre.x, top: L.centre.y }}>
              <h3>Sets won</h3>
              <table>
                <thead>
                  <tr>
                    <th scope="col">Team</th>
                    <th scope="col">Sets</th>
                    <th scope="col">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {([winner, 1 - winner] as Team[]).map((t) => (
                    <tr key={t} className={`${t === myTeam ? 'me' : ''}${t === winner && !tie ? ' best' : ''}`}>
                      <td>
                        {t === winner && !tie ? '🏆 ' : ''}
                        {teamTag(t)}
                        <div className="lt-who">{v.players.map((_, i) => i).filter((i) => v.teams[i] === t).map(who).join(', ')}</div>
                      </td>
                      <td className="lt-won">{SETS.filter((_, k) => v.claimed[k] === t).map((x) => x.short).join(' · ') || '—'}</td>
                      <td>{sets[t]}</td>
                    </tr>
                  ))}
                  {nulls.length > 0 && (
                    <tr className="lt-nullrow">
                      <td>Null sets</td>
                      <td className="lt-won">{nulls.map((x) => x.short).join(' · ')}</td>
                      <td>—</td>
                    </tr>
                  )}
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
              {myPick && !busy && picking && (
                <div className="lg-row" role="group" aria-label="Who goes next">
                  {pickChoices(v, picking.team).map((i) => (
                    <button key={i} type="button" className="lg-act lt-person" onClick={() => pickNext(i)} style={{ ['--pc' as string]: color(i) }}>
                      <span className="dot" />
                      {i === seat ? 'I’ll go' : nameOf(v.players[i])}
                    </button>
                  ))}
                </div>
              )}

              {myTurn && canAsk && (
                <div className="lg-row lt-modes" role="group" aria-label="Ask or claim">
                  <button type="button" className={`lg-act${effMode === 'ask' ? ' on' : ''}`} aria-pressed={effMode === 'ask'} disabled={!canAct} onClick={() => setMode('ask')}>
                    Ask for a card
                  </button>
                  <button type="button" className={`lg-act${effMode === 'claim' ? ' on' : ''}`} aria-pressed={effMode === 'claim'} disabled={!canAct} onClick={() => setMode('claim')}>
                    Claim a set
                  </button>
                </div>
              )}

              {myTurn && effMode === 'ask' && (
                <>
                  {opponents.length > 1 && (
                    <div className="lg-row" role="group" aria-label="Who to ask">
                      {opponents.map((i) => (
                        <button key={i} type="button" className={`lg-act lt-person${tgt === i ? ' on' : ''}`} aria-pressed={tgt === i} disabled={!canAct} onClick={() => setTarget(i)} style={{ ['--pc' as string]: color(i) }}>
                          <span className="dot" />
                          {nameOf(v.players[i])} · {handShown[i]}
                        </button>
                      ))}
                    </div>
                  )}
                  {askRow && (
                    <div className="lt-asks" role="group" aria-label="Cards you can ask for">
                      <span className="lt-setname">{askRow.x.short}</span>
                      {askRow.cards.map((c) => (
                        <PlayingCard key={c} card={c} size="sm" selected={card === c} disabled={!canAct} onClick={() => setCard(card === c ? null : c)} />
                      ))}
                    </div>
                  )}
                  <div className="lg-row">
                    <button type="button" className="lg-act primary" disabled={!canAct || !cardOk || tgt == null} onClick={ask}>
                      {cardOk && tgt != null ? `Ask ${nameOf(v.players[tgt])} for the ${litLabel(card!)}` : 'Ask'}
                    </button>
                  </div>
                </>
              )}

              {myTurn && effMode === 'claim' && (
                <>
                  <div className="lg-row lt-sets" role="group" aria-label="Set to claim">
                    {openSets.map((x) => (
                      <button key={x.id} type="button" className={`lg-act${chosen?.id === x.id ? ' on' : ''}`} aria-pressed={chosen?.id === x.id} disabled={!canAct} onClick={() => (setClaimSet(x.id), setHolders({}))}>
                        {x.short}
                      </button>
                    ))}
                  </div>
                  {chosen && (
                    <div className="lt-claim" role="group" aria-label={`Who holds ${chosen.short}`}>
                      {chosen.cards.map((c) => (
                        <div key={c} className="lt-claimrow">
                          <PlayingCard card={c} size="xs" />
                          {live.includes(c) ? (
                            <span className="lt-mine-tag">You</span>
                          ) : mates.length ? (
                            mates.map((i) => (
                              <button
                                key={i}
                                type="button"
                                className={`lg-act lt-person${holders[c] === i ? ' on' : ''}`}
                                aria-pressed={holders[c] === i}
                                aria-label={`${litLabel(c)}: ${nameOf(v.players[i])}`}
                                disabled={!canAct}
                                onClick={() => setHolders((h) => ({ ...h, [c]: i }))}
                                style={{ ['--pc' as string]: color(i) }}
                              >
                                <span className="dot" />
                                {nameOf(v.players[i])}
                              </button>
                            ))
                          ) : (
                            <span className="lt-mine-tag">Not with your team</span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="lg-row">
                    <button type="button" className="lg-act primary" disabled={!canAct || !claimReady} onClick={claim}>
                      {chosen ? `Claim ${chosen.short}` : 'Claim'}
                    </button>
                  </div>
                </>
              )}

              <div className="cr-hand">
                <CardHand
                  cards={sortedHand}
                  fresh={myNew}
                  selected={myTurn && effMode === 'ask' && askRow ? sortedHand.filter((c) => setOf(c) === askRow.x.id) : []}
                  onToggle={myTurn && effMode === 'ask' ? pickSet : undefined}
                  playable={myTurn && effMode === 'ask' ? (c) => askRows.some((r) => r.x.id === setOf(c)) : undefined}
                />
              </div>
              {!hand.length && <div className="lg-prompt">No cards in hand: your team plays on</div>}
            </>
          )}
        </div>
      </div>
    </MotionConfig>
  );
}
