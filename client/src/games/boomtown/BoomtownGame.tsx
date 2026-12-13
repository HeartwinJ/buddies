/**
 * Boomtown's table. The server sends each change with an ordered list of what happened (fx: dice, walks, coins,
 * cards…). The board plays that list back on a copy of the previous state, step by step, and only then shows the
 * new state, so a roll reads as dice → walk → rent instead of everything jumping at once.
 */
import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import { confirmAction } from '../../components/Confirm.tsx';
import { onAudioChange } from '../../sound.ts';
import {
  CARD_BY_ID,
  DISTRICTS,
  JAIL,
  JAIL_FINE,
  SPACES,
  districtSpaces,
  houseCost,
  mortgageValue,
  type BView,
  type Deck,
  type Fx,
  type TradeView,
} from '../../../../shared/games/boomtown.ts';
import type { GameProps } from '../types.ts';
import { useCountdown, useTurnAlert } from '../common.tsx';
import { useSharedPointer } from '../pointer.tsx';
import { bsfx, setTownAmbience } from './sfx.ts';
import { at, bump as bumpSpace, centerOf, coins, confetti, flipCard, floatText, glide, live, rollDice, shimmer, spotFor, stamp, sting, wait, walk, type Stage } from './fx.ts';
import {
  $,
  AuctionPrompt,
  Badge,
  BuyPrompt,
  Cash,
  Deed,
  DiceTray,
  DistrictsPanel,
  LogLine,
  PickPartner,
  PlayerSheet,
  Players,
  Space,
  Standings,
  Strip,
  Token,
  TradeDialog,
  TradesPanel,
  canBuild,
  canMortgage,
  canSell,
  sellValue,
  type PickMode,
  type TradeDraft,
  type Who,
} from './parts.tsx';
import './boomtown.css';

const clone = (v: BView): BView => (typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v)));
const emptyBundle = () => ({ spaces: [] as number[], cash: 0, cards: 0 });

const AMBIENCE_KEY = 'buddies.boomtown.ambience';
function readAmbience() {
  try {
    return localStorage.getItem(AMBIENCE_KEY) === '1';
  } catch {
    return false;
  }
}

function fmtClock(ms: number) {
  const t = Math.ceil(ms / 1000);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

type Panel = { kind: 'trades'; flash?: number } | { kind: 'districts' } | { kind: 'player'; id: string } | { kind: 'pick' } | null;

export default function BoomtownGame({ view, room, me, send }: GameProps<BView>) {
  const who = useCallback(
    (id: string): Who => {
      const p = room.players.find((x) => x.id === id);
      return p ? { name: p.name, color: p.color } : { name: 'Someone', color: '#888' };
    },
    [room.players],
  );

  // ---------- playback: queue each new batch of fx and play it on a copy of what was on screen ----------
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const queue = useRef<{ fx: Fx[]; view: BView }[]>([]);
  const queuedSeq = useRef(view.fxSeq);
  if (view.fxSeq !== queuedSeq.current) {
    queuedSeq.current = view.fxSeq;
    queue.current.push({ fx: view.fx, view });
  }
  const stageV = useRef<BView | null>(null);
  const shown = useRef(view);
  if (queue.current.length && !stageV.current) stageV.current = clone(shown.current);
  const playing = !!stageV.current;
  /** The board as it should look right now (mid-animation while playing). */
  const v = stageV.current ?? view;
  shown.current = v;

  const meP = v.players.find((p) => p.id === me);
  const playing_ = !!meP && !meP.bankrupt; // seated and still in
  const cur = v.players[v.turn];
  const over = v.phase === 'over';
  const myTurn = playing_ && cur?.id === me && !over;
  const myDebt = playing_ ? v.debts.find((d) => d.from === me) : undefined;
  const headDebt = v.debts[0] ?? null;

  // ---------- refs to the DOM the animations use ----------
  const rootRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const centerRef = useRef<HTMLDivElement>(null);
  const trayRef = useRef<HTMLDivElement | null>(null);
  const deckRefs = useRef<Record<Deck, HTMLDivElement | null>>({ news: null, hall: null });
  const tokRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const vRef = useRef(v);
  vRef.current = v;
  const [phone, setPhone] = useState(false);
  /** Deeper edge spaces with names (phones, and desktop boards too small for names along the edge). */
  const [compact, setCompact] = useState(false);
  const compactRef = useRef(compact);
  compactRef.current = compact;

  const spaceEl = (i: number) => boardRef.current?.querySelector<HTMLElement>(`[data-i="${i}"]`) ?? null;
  const stage = useRef<Stage | null>(null);
  stage.current = {
    board: boardRef.current!,
    layer: layerRef.current!,
    tok: (id) => tokRefs.current[id] ?? null,
    space: spaceEl,
    tray: () => trayRef.current,
    deck: (d) => deckRefs.current[d],
    spot: (id, i, alone) => {
      const here = alone ? [id] : vRef.current.players.filter((p) => !p.bankrupt && p.pos === i).map((p) => p.id);
      const k = Math.max(0, here.indexOf(id));
      return spotFor(boardRef.current!, spaceEl(i), i, k, Math.max(1, here.length), !!vRef.current.props[i], compactRef.current);
    },
  };

  // Tokens sit in an overlay so they can walk; place them after every render and on resize.
  const placeTokens = useCallback(() => {
    const s = stage.current;
    if (!s?.board) return;
    for (const p of vRef.current.players) {
      const el = tokRefs.current[p.id];
      if (!el || p.bankrupt || el.dataset.moving) continue;
      el.style.transform = at(s.spot(p.id, p.pos));
    }
  }, []);
  useLayoutEffect(placeTokens);
  useEffect(() => {
    const el = rootRef.current;
    const board = boardRef.current;
    if (!el || !board || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      setPhone(el.clientWidth < 720);
      setCompact(el.clientWidth < 720 || board.clientWidth < 600);
      placeTokens();
    });
    ro.observe(el);
    ro.observe(board);
    return () => ro.disconnect();
  }, [placeTokens]);

  // Owner chips and buildings pop in only for changes after the first paint.
  const [fresh, setFresh] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setFresh(true), 50);
    return () => clearTimeout(t);
  }, []);

  const [showFinal, setShowFinal] = useState(view.phase === 'over');
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );

  /** Play one fx on the staged copy. */
  const play = async (f: Fx, next: Fx | undefined) => {
    const st = stageV.current!;
    const S = stage.current!;
    const P = (id: string) => st.players.find((p) => p.id === id)!;
    const name = (id: string | null) => (id ? (id === me ? 'You' : who(id).name) : 'the bank');
    const tokPt = (id: string) => S.spot(id, P(id).pos);
    const bankPt = () => centerOf(S, trayRef.current);
    const show = () => rerender();
    switch (f.t) {
      case 'roll': {
        const wasJailed = P(f.p).jailed;
        await rollDice(S, f.dice);
        st.dice = f.dice;
        st.rollSeq++;
        show();
        if (f.dice[0] === f.dice[1] && !wasJailed && next?.t === 'move')
          await sting(S, { title: 'DOUBLES', sub: `${name(f.p)} ${f.p === me ? 'roll' : 'rolls'} again after this move`, color: who(f.p).color, icon: '🎲', ms: 1100, sound: bsfx.pop });
        return;
      }
      case 'move':
        if (Math.abs(f.by) <= 12) await walk(S, f.p, f.from, f.by);
        else await glide(S, f.p, f.from, f.to);
        P(f.p).pos = f.to;
        show();
        return;
      case 'pay': {
        const from = f.from ? tokPt(f.from) : bankPt();
        const to = f.to ? tokPt(f.to) : bankPt();
        if (f.from) {
          P(f.from).cash -= f.amount;
          floatText(S, from, `−${$(f.amount)}`, 'minus', f.why === 'rent' && f.amount >= 200);
          if (f.why === 'rent') bumpSpace(S, P(f.from).pos);
          show();
        }
        await coins(S, from, to, f.amount, () => {
          if (f.to) {
            P(f.to).cash += f.amount;
            floatText(S, to, `+${$(f.amount)}`, 'plus');
          }
          bsfx.ching();
          show();
        });
        return;
      }
      case 'debt':
        bsfx.thud();
        floatText(S, tokPt(f.p), `owes ${$(f.amount)}`, 'minus');
        st.debts.push({ from: f.p, to: f.to, amount: f.amount, reason: '' });
        show();
        await wait(500);
        return;
      case 'card':
        await flipCard(S, f.deck, f.deck === 'news' ? 'Headlines' : 'Town Hall', CARD_BY_ID[f.id]?.text ?? '', name(f.p) === 'You' ? 'you' : name(f.p));
        st.card = { id: f.id, deck: f.deck, by: f.p, seq: (st.card?.seq ?? 0) + 1 };
        show();
        return;
      case 'jail':
        await sting(S, { title: 'BUSTED!', sub: `${name(f.p)} ${f.p === me ? 'go' : 'goes'} straight to the Lock-up`, color: 'var(--danger)', icon: '🚨', siren: true, ms: 1600, sound: bsfx.siren });
        await glide(S, f.p, f.from, JAIL);
        P(f.p).pos = JAIL;
        P(f.p).jailed = true;
        bsfx.bars();
        show();
        return;
      case 'unjail':
        bsfx.unlock();
        P(f.p).jailed = false;
        P(f.p).jailTurns = 0;
        show();
        return;
      case 'buy': {
        if (f.auction) await stamp(S, centerRef.current);
        P(f.p).cash -= f.price;
        floatText(S, tokPt(f.p), `−${$(f.price)}`, 'minus');
        show();
        await coins(S, tokPt(f.p), bankPt(), f.price);
        st.props[f.space] = { owner: f.p, level: 0, mortgaged: false };
        bsfx.pop();
        show();
        await wait(300);
        return;
      }
      case 'auction':
        bsfx.gavel();
        await wait(300);
        return;
      case 'unsold':
        await wait(200);
        return;
      case 'build': {
        const o = st.props[f.space];
        if (o) o.level = f.level;
        P(f.p).cash -= f.cost;
        floatText(S, centerOf(S, spaceEl(f.space)), `−${$(f.cost)}`, 'minus');
        bsfx.pop();
        show();
        if (f.level === 5) await sting(S, { title: 'TOWER', sub: `${SPACES[f.space].name} · rent now ${$(SPACES[f.space].rents![5])}`, color: 'var(--danger)', icon: '🏢', ms: 1400 });
        else await wait(250);
        return;
      }
      case 'sell': {
        const o = st.props[f.space];
        if (o) o.level = f.level;
        show();
        floatText(S, centerOf(S, spaceEl(f.space)), `+${$(f.back)}`, 'plus');
        await coins(S, bankPt(), tokPt(f.p), f.back, () => {
          P(f.p).cash += f.back;
          show();
        });
        return;
      }
      case 'mortgage': {
        const o = st.props[f.space];
        if (o) o.mortgaged = f.on;
        show();
        if (f.on) {
          floatText(S, centerOf(S, spaceEl(f.space)), `+${$(f.amount)}`, 'plus');
          await coins(S, bankPt(), tokPt(f.p), f.amount, () => {
            P(f.p).cash += f.amount;
            show();
          });
        } else {
          P(f.p).cash -= f.amount;
          show();
          await coins(S, tokPt(f.p), bankPt(), f.amount);
        }
        return;
      }
      case 'district': {
        const d = DISTRICTS[f.d];
        shimmer(S, districtSpaces(f.d));
        await sting(S, { title: d.name.toUpperCase(), sub: `${name(f.p)} ${f.p === me ? 'own' : 'owns'} the whole district · rent doubles · ready to build`, color: d.color, icon: '★', ms: 2200 });
        return;
      }
      case 'trade': {
        bsfx.paper();
        const flows: Promise<void>[] = [];
        if (f.give.cash) {
          P(f.a).cash -= f.give.cash;
          flows.push(coins(S, tokPt(f.a), tokPt(f.b), f.give.cash, () => ((P(f.b).cash += f.give.cash), show())));
        }
        if (f.get.cash) {
          P(f.b).cash -= f.get.cash;
          flows.push(coins(S, tokPt(f.b), tokPt(f.a), f.get.cash, () => ((P(f.a).cash += f.get.cash), show())));
        }
        for (const i of f.give.spaces) if (st.props[i]) st.props[i].owner = f.b;
        for (const i of f.get.spaces) if (st.props[i]) st.props[i].owner = f.a;
        P(f.a).freeCards -= f.give.cards - f.get.cards;
        P(f.b).freeCards += f.give.cards - f.get.cards;
        bsfx.pop();
        show();
        await Promise.all(flows);
        await wait(300);
        return;
      }
      case 'bankrupt': {
        await sting(S, {
          title: 'BANKRUPT',
          sub: f.to ? `${name(f.p)} can’t pay · everything goes to ${name(f.to)}` : `${name(f.p)} ${f.p === me ? 'are' : 'is'} out · the property goes back to the bank`,
          color: 'var(--text-2)',
          icon: '💸',
          ms: 2000,
          sound: bsfx.sad,
        });
        P(f.p).bankrupt = true;
        for (const [k, o] of Object.entries(st.props)) {
          if (o.owner !== f.p) continue;
          if (f.to) o.owner = f.to;
          else delete st.props[Number(k)];
        }
        show();
        return;
      }
      case 'over':
        setShowFinal(true);
        bsfx.fanfare();
        return;
    }
  };

  const runningRef = useRef(false);
  useEffect(() => {
    if (runningRef.current || !queue.current.length) return;
    runningRef.current = true;
    (async () => {
      while (queue.current.length && alive.current) {
        // Far behind (a burst of quick moves, or back from another tab)? Jump to the last two batches.
        if (queue.current.length > 2) {
          const skipped = queue.current.splice(0, queue.current.length - 2);
          stageV.current = clone(skipped[skipped.length - 1].view);
          rerender();
        }
        const batch = queue.current.shift()!;
        for (let k = 0; k < batch.fx.length && alive.current; k++) {
          try {
            await play(batch.fx[k], batch.fx[k + 1]);
          } catch (err) {
            console.error('[boomtown] fx', err);
          }
        }
        stageV.current = queue.current.length ? clone(batch.view) : null;
        if (alive.current) rerender();
      }
      stageV.current = null;
      runningRef.current = false;
      if (alive.current) rerender();
    })();
  });

  // ---------- local UI state ----------
  const [deed, setDeed] = useState<number | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [draft, setDraft] = useState<TradeDraft | null>(null);
  const [spot, setSpot] = useState<string | null>(null);
  const [building, setBuilding] = useState(false);
  const [toast, setToast] = useState<TradeView | null>(null);
  const [ambience, setAmbience] = useState(readAmbience);

  useEffect(() => {
    const update = () => setTownAmbience(ambience && view.phase !== 'over');
    update();
    return onAudioChange(update);
  }, [ambience, view.phase]);
  useEffect(() => () => setTownAmbience(false), []);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSpot(null);
        setBuilding(false);
      }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  // A new offer for you: a toast with a way to it.
  const seenTrades = useRef(new Set(view.trades.map((t) => t.id)));
  useEffect(() => {
    for (const t of view.trades) {
      if (seenTrades.current.has(t.id)) continue;
      seenTrades.current.add(t.id);
      if (t.to === me) {
        bsfx.paper();
        setToast(t);
      }
    }
  }, [view.trades, me]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 9000);
    return () => clearTimeout(t);
  }, [toast]);

  useTurnAlert(myTurn && v.phase === 'roll' && !playing);
  const pointers = useSharedPointer(boardRef, { active: myTurn && !playing, from: over ? undefined : cur?.id });
  const clockLeft = useCountdown(v.opts.endsAt);

  const canBuildAny = playing_ && !myDebt && Object.keys(v.props).some((k) => canBuild(v, me, Number(k)));
  useEffect(() => {
    if (building && (!canBuildAny || v.phase === 'auction' || over)) setBuilding(false);
  }, [building, canBuildAny, v.phase, over]);

  // Tap-to-act on the board: building, or raising cash while you owe.
  let pick: PickMode | null = null;
  if (!playing && playing_ && myDebt && v.phase !== 'auction') {
    const lit = new Map<number, string>();
    for (const k of Object.keys(v.props)) {
      const i = Number(k);
      if (canSell(v, me, i)) lit.set(i, `Sell +${$(sellValue(v, i))}`);
      else if (canMortgage(v, me, i)) lit.set(i, `Mortgage +${$(mortgageValue(i))}`);
    }
    pick = { kind: 'raise', lit, onPick: (i) => send({ type: v.props[i].level ? 'sell' : 'mortgage', space: i }) };
  } else if (!playing && building) {
    const lit = new Map<number, string>();
    for (const k of Object.keys(v.props)) {
      const i = Number(k);
      if (canBuild(v, me, i)) lit.set(i, `${v.props[i].level === 4 ? '+🏢' : '+🏠'} ${$(houseCost(i))}`);
    }
    pick = { kind: 'build', lit, onPick: (i) => send({ type: 'build', space: i }) };
  }

  const incoming = view.trades.filter((t) => t.to === me).length;
  const openTrade = (other: string) => setDraft({ other, give: emptyBundle(), get: emptyBundle() });
  const counter = (t: TradeView) => setDraft({ other: t.from, give: { ...t.get, spaces: [...t.get.spaces] }, get: { ...t.give, spaces: [...t.give.spaces] }, replaces: t.id });

  // ---------- the prompt ----------
  let prompt: ReactNode = null;
  if (playing) prompt = null;
  else if (over) {
    prompt = (
      <>
        <div className="bt-status">Game over</div>
        <div className="bt-btns">
          <button className="btn" onClick={() => setShowFinal(true)}>
            🏆 Standings
          </button>
        </div>
      </>
    );
  } else if (v.phase === 'auction') prompt = <AuctionPrompt v={v} me={me} who={who} send={send} />;
  else if (headDebt) {
    if (myDebt) {
      const pct = Math.min(100, (meP!.cash / myDebt.amount) * 100);
      prompt = (
        <>
          <div className="bt-status bad">
            <b>
              You owe {$(myDebt.amount)} to {myDebt.to ? who(myDebt.to).name : 'the bank'}
            </b>{' '}
            · you have {$(meP!.cash)}
          </div>
          <div className="bt-meter">
            <i style={{ width: `${pct}%` }} />
          </div>
          <div className="bt-small muted">{headDebt.from === me ? 'Tap a lit space to sell a building or mortgage it. It’s paid automatically once you have enough.' : `Waiting for ${who(headDebt.from).name} to pay first.`}</div>
          <div className="bt-btns">
            <button
              className="btn btn-xs btn-danger"
              disabled={headDebt.from !== me}
              onClick={async () => {
                const ok = await confirmAction({
                  title: 'Declare bankruptcy?',
                  message: `Everything you own goes to ${myDebt.to ? who(myDebt.to).name : 'the bank'} and you’re out.`,
                  confirmLabel: 'Declare bankruptcy',
                  danger: true,
                });
                if (ok) send({ type: 'bankrupt' });
              }}
            >
              Declare bankruptcy
            </button>
          </div>
        </>
      );
    } else
      prompt = (
        <div className="bt-status">
          <Token who={who(headDebt.from)} size="sm" /> Waiting for <b>{who(headDebt.from).name}</b> to raise {$(headDebt.amount)}…
        </div>
      );
  } else if (building) {
    prompt = (
      <>
        <div className="bt-status">
          <b>Build mode</b> · tap a lit street. Building stays even across the district.
        </div>
        {v.bank && (
          <div className="bt-small muted">
            The bank has {v.bank.houses} house{v.bank.houses === 1 ? '' : 's'} and {v.bank.towers} tower{v.bank.towers === 1 ? '' : 's'} left
          </div>
        )}
        <div className="bt-btns">
          <button className="btn btn-primary btn-lg" onClick={() => setBuilding(false)}>
            Done
          </button>
        </div>
      </>
    );
  } else if (myTurn) {
    const buildBtn = canBuildAny && (
      <button className="btn" onClick={() => setBuilding(true)}>
        🏠 Build
      </button>
    );
    if (v.phase === 'roll') {
      prompt = (
        <>
          <div className="bt-status">{meP!.jailed ? `You’re in the Lock-up (try ${meP!.jailTurns + 1} of 3)` : v.doubles > 0 ? 'Doubles: roll again!' : 'Your turn'}</div>
          <div className="bt-btns">
            <button className="btn btn-primary btn-lg" onClick={() => send({ type: 'roll' })}>
              🎲 {meP!.jailed ? 'Roll for doubles' : 'Roll'}
            </button>
            {meP!.jailed && (
              <button className="btn" disabled={meP!.cash < JAIL_FINE} onClick={() => send({ type: 'payJail' })}>
                Pay {$(JAIL_FINE)}
              </button>
            )}
            {meP!.jailed && meP!.freeCards > 0 && (
              <button className="btn" onClick={() => send({ type: 'useCard' })}>
                🎟️ Use escape card
              </button>
            )}
            {buildBtn}
          </div>
        </>
      );
    } else if (v.phase === 'buy') {
      prompt = <BuyPrompt v={v} me={me} who={who} send={send} onDetails={() => setDeed(meP!.pos)} />;
    } else if (v.phase === 'done') {
      prompt = (
        <>
          <div className="bt-status muted">Build, mortgage or trade, then end your turn.</div>
          <div className="bt-btns">
            {buildBtn}
            <button className="btn btn-primary btn-lg" onClick={() => send({ type: 'end' })}>
              End turn
            </button>
          </div>
        </>
      );
    }
  } else if (cur) {
    const verb = v.phase === 'buy' ? 'is deciding whether to buy' : v.phase === 'done' ? 'is finishing their turn' : cur.jailed ? 'is in the Lock-up' : 'is rolling';
    prompt = (
      <div className="bt-status">
        <Token who={who(cur.id)} size="sm" /> <b>{who(cur.id).name}</b> {verb}…
      </div>
    );
  }
  const promptKey = `${v.phase}:${v.turn}:${!!headDebt}:${building}:${playing}`;
  const promptEl = (
    <div className={`bt-prompt${phone ? ' docked' : ''}`} key={promptKey}>
      {prompt}
    </div>
  );

  // ---------- turn bar ----------
  const doing: Record<string, string> = { roll: 'is rolling', buy: 'is deciding whether to buy', done: 'is finishing their turn', auction: 'auction in progress' };
  const mine: Record<string, string> = { roll: 'roll the dice', buy: 'buy or auction', done: 'build, trade, then end your turn', auction: 'auction in progress' };
  const last = v.log[v.log.length - 1];

  return (
    <div className={`bt${phone ? ' phone' : ''}${compact ? ' compact' : ''}`} ref={rootRef} data-playing={playing || undefined}>
      <div className="bt-card bt-turnbar">
        {over ? (
          <div className="who">
            <span>🏆 Game over</span>
          </div>
        ) : cur ? (
          <div className="who">
            <Token who={who(cur.id)} size="md" />
            <span>
              {cur.id === me ? 'Your turn' : `${who(cur.id).name}’s turn`}{' '}
              <span className="doing">
                · {headDebt ? (headDebt.from === me ? 'raise the money you owe' : `${who(headDebt.from).name} is raising money`) : building ? 'building' : cur.id === me ? mine[v.phase] : doing[v.phase]}
              </span>
            </span>
          </div>
        ) : null}
        <div className="facts">
          <span className="bt-pill">
            Round <b>{v.round}</b>
            {v.opts.limitRounds ? ` of ${v.opts.limitRounds}` : ''}
          </span>
          {clockLeft != null && <span className="bt-pill">⏱ {clockLeft > 0 ? <b>{fmtClock(clockLeft)}</b> : 'final round'}</span>}
          {v.bank && (
            <>
              <span className={`bt-pill${v.bank.houses < 8 ? ' low' : ''} extra`} title="Houses left in the bank" key={`h${v.bank.houses}`}>
                🏠 <b>{v.bank.houses}</b> left
              </span>
              <span className={`bt-pill${v.bank.towers < 3 ? ' low' : ''} extra`} title="Towers left in the bank" key={`t${v.bank.towers}`}>
                🏢 <b>{v.bank.towers}</b> left
              </span>
            </>
          )}
          <button
            type="button"
            className="btn btn-xs bt-ambtog"
            aria-pressed={ambience}
            aria-label="Town ambience"
            title="Town ambience"
            onClick={() => {
              const n = !ambience;
              setAmbience(n);
              try {
                localStorage.setItem(AMBIENCE_KEY, n ? '1' : '0');
              } catch {
                /* private mode */
              }
            }}
          >
            {ambience ? '🔊' : '🔈'}<span className="lbl"> Ambience</span>
          </button>
        </div>
      </div>

      {phone && <Strip v={v} me={me} who={who} onOpen={(id) => setPanel({ kind: 'player', id })} />}

      <div className="bt-main">
        <div className="bt-board-wrap">
          <div className="bt-frame">
            <div className={`bt-board${spot ? ' spot' : ''}${pick ? ' picking' : ''}`} ref={boardRef} style={spot ? { ['--spc' as string]: who(spot).color } : undefined}>
              {SPACES.map((_, i) => (
                <Space key={i} i={i} v={v} who={who} fresh={fresh} spot={spot} pick={pick} onOpen={setDeed} />
              ))}
              <div className="bt-center" ref={centerRef}>
                <div className="bt-title">
                  BOOM<span>TOWN</span>
                </div>
                <div className="bt-stage">
                  <div className="bt-tablerow">
                    <div className="bt-deck news" ref={(el) => void (deckRefs.current.news = el)} title="Headlines">
                      <div className="back">
                        <i aria-hidden>📰</i>
                        <span>Headlines</span>
                      </div>
                    </div>
                    <DiceTray dice={v.dice} refEl={(el) => void (trayRef.current = el)} />
                    <div className="bt-deck hall" ref={(el) => void (deckRefs.current.hall = el)} title="Town Hall">
                      <div className="back">
                        <i aria-hidden>🏛️</i>
                        <span>Town Hall</span>
                      </div>
                    </div>
                  </div>
                  {!phone && promptEl}
                </div>
                <div className="bt-ticker" key={last?.n} aria-live="polite">
                  {last && <LogLine parts={last.parts} who={who} />}
                </div>
              </div>
              <div className="bt-layer" ref={layerRef}>
                {v.players.map((p) =>
                  p.bankrupt ? null : (
                    <div
                      key={p.id}
                      ref={(el) => void (tokRefs.current[p.id] = el)}
                      className={`bt-ptok${cur?.id === p.id && !over ? ' turn' : ''}${p.id === me ? ' me' : ''}${p.jailed ? ' jailed' : ''}${spot === p.id ? ' spot' : ''}`}
                    >
                      <Token who={who(p.id)} />
                    </div>
                  ),
                )}
              </div>
              {showFinal && over && !playing && (
                <Standings v={v} me={me} who={who} onClose={() => setShowFinal(false)} hostRef={(el) => el && live() && !el.dataset.done && ((el.dataset.done = '1'), confetti(el, v.players.map((p) => who(p.id).color).concat(['#e39a70', '#e8cf4a'])))} />
              )}
            </div>
            {pointers}
          </div>
        </div>

        {phone && prompt != null && <div className="bt-card bt-dock">{promptEl}</div>}

        <aside className="bt-side">
          {!phone && <Players v={v} me={me} who={who} playing={playing_} spot={spot} onSpot={setSpot} onTrade={openTrade} />}
          <div className="bt-sidebtns">
            <button type="button" className={`bt-sidebtn${incoming ? ' hot' : ''}`} onClick={() => setPanel({ kind: 'trades' })}>
              <span className="ico" aria-hidden>
                ⇄
              </span>
              <span>
                <b>Trades</b>
                <small>{incoming ? `${incoming} waiting for you` : view.trades.length ? `${view.trades.length} open` : 'none open'}</small>
              </span>
              <Badge n={incoming} />
            </button>
            <button type="button" className="bt-sidebtn" onClick={() => setPanel({ kind: 'districts' })}>
              <span className="ico" aria-hidden>
                ▦
              </span>
              <span>
                <b>Districts</b>
                <small>who owns what</small>
              </span>
            </button>
          </div>
          <Activity v={v} who={who} />
          {playing_ && !over && !myDebt && (
            <button
              className="btn btn-ghost btn-xs bt-giveup"
              onClick={async () => {
                const ok = await confirmAction({ title: 'Give up?', message: 'Your property goes back to the bank and you’re out of the game.', confirmLabel: 'Give up', danger: true });
                if (ok) send({ type: 'bankrupt' });
              }}
            >
              Give up
            </button>
          )}
        </aside>
      </div>

      {deed != null && <Deed v={v} i={deed} me={me} who={who} send={send} onClose={() => setDeed(null)} />}
      {panel?.kind === 'trades' && (
        <TradesPanel
          v={view}
          me={me}
          who={who}
          send={send}
          playing={playing_}
          flashId={panel.flash ?? null}
          onNew={() => setPanel({ kind: 'pick' })}
          onCounter={(t) => {
            setPanel(null);
            counter(t);
          }}
          onClose={() => setPanel(null)}
        />
      )}
      {panel?.kind === 'districts' && (
        <DistrictsPanel
          v={v}
          me={me}
          who={who}
          onOpen={(i) => {
            setPanel(null);
            setDeed(i);
          }}
          onClose={() => setPanel(null)}
        />
      )}
      {panel?.kind === 'player' && v.players.some((p) => p.id === panel.id) && (
        <PlayerSheet
          v={v}
          id={panel.id}
          me={me}
          who={who}
          playing={playing_}
          spot={spot}
          onSpot={() => {
            setSpot(spot === panel.id ? null : panel.id);
            setPanel(null);
          }}
          onTrade={() => {
            setPanel(null);
            openTrade(panel.id);
          }}
          onOffers={() => setPanel({ kind: 'trades', flash: view.trades.find((t) => t.from === panel.id && t.to === me)?.id })}
          onClose={() => setPanel(null)}
        />
      )}
      {panel?.kind === 'pick' && (
        <PickPartner
          v={v}
          me={me}
          who={who}
          onPick={(id) => {
            setPanel(null);
            openTrade(id);
          }}
          onClose={() => setPanel(null)}
        />
      )}
      {draft && view.players.some((p) => p.id === draft.other && !p.bankrupt) && (
        <TradeDialog v={view} me={me} who={who} send={send} draft={draft} onClose={() => setDraft(null)} onSent={() => setDraft(null)} />
      )}
      {toast && (
        <div className="bt-toast" role="status">
          <Token who={who(toast.from)} size="md" />
          <div>
            <b>{who(toast.from).name} sent you an offer</b>
            <br />
            <span className="muted bt-small">{[...toast.give.spaces.map((i) => SPACES[i].name), toast.give.cash ? $(toast.give.cash) : ''].filter(Boolean).join(' + ') || 'something'} for {[...toast.get.spaces.map((i) => SPACES[i].name), toast.get.cash ? $(toast.get.cash) : ''].filter(Boolean).join(' + ') || 'nothing'}</span>
          </div>
          <button
            className="btn btn-primary btn-xs"
            onClick={() => {
              setPanel({ kind: 'trades', flash: toast.id });
              setToast(null);
            }}
          >
            View
          </button>
          <button className="btn btn-ghost btn-xs" onClick={() => setToast(null)} aria-label="Dismiss">
            ✕
          </button>
        </div>
      )}
    </div>
  );
}

/** The game log, newest at the bottom, kept scrolled to the end. */
function Activity({ v, who }: { v: BView; who: (id: string) => Who }) {
  const ref = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [v.logSeq]);
  return (
    <section className="bt-card bt-activity">
      <h4 className="bt-label">Activity</h4>
      <ol className="bt-log" ref={ref} aria-label="What happened">
        {v.log.map((e) => (
          <li key={e.n}>
            <LogLine parts={e.parts} who={who} />
          </li>
        ))}
      </ol>
    </section>
  );
}

// Re-exported for tests.
export { Cash };
