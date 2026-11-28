import { useEffect, useRef, useState, type ReactNode } from 'react';
import { confirmAction } from '../components/Confirm.tsx';
import {
  BID_MS,
  CARD_BY_ID,
  DISTRICTS,
  JAIL_FINE,
  SPACES,
  TRANSIT_RENT,
  UTILITY_MULT,
  districtSpaces,
  houseCost,
  isOwnable,
  mortgageValue,
  unmortgageCost,
  type BPlayer,
  type BView,
  type Bundle,
  type LogPart,
  type Trade,
} from '../../../shared/games/boomtown.ts';
import type { GameProps } from './types.ts';
import { useCountdown, useMoveSound, useTurnAlert } from './common.tsx';
import { useSharedPointer } from './pointer.tsx';
import './boomtown.css';

const $ = (n: number) => `$${n.toLocaleString('en-US')}`;

/** Grid cell (1-based row / column on the 9×9 board) of space i. Payday is bottom-right; play runs clockwise. */
function cellOf(i: number): { row: number; col: number; side: 'b' | 'l' | 't' | 'r' } {
  if (i <= 8) return { row: 9, col: 9 - i, side: 'b' };
  if (i <= 16) return { row: 9 - (i - 8), col: 1, side: 'l' };
  if (i <= 24) return { row: 1, col: 1 + (i - 16), side: 't' };
  return { row: 1 + (i - 24), col: 9, side: 'r' };
}

type Who = { name: string; color: string };

/** Mirrors the server's rules so the UI can enable / disable buttons (the server still validates). */
function canBuild(v: BView, me: string, i: number) {
  const sp = SPACES[i];
  const o = v.props[i];
  if (sp.kind !== 'street' || !o || o.owner !== me || o.level >= 5) return false;
  const ds = districtSpaces(sp.district!);
  if (!ds.every((j) => v.props[j]?.owner === me && !v.props[j].mortgaged)) return false;
  return o.level <= Math.min(...ds.map((j) => v.props[j].level));
}
function canSell(v: BView, me: string, i: number) {
  const o = v.props[i];
  if (!o || o.owner !== me || !o.level) return false;
  return o.level >= Math.max(...districtSpaces(SPACES[i].district!).map((j) => v.props[j]?.level ?? 0));
}
const districtBare = (v: BView, i: number) => {
  const d = SPACES[i].district;
  return !d || districtSpaces(d).every((j) => !v.props[j]?.level);
};

function Dice({ dice, seq }: { dice: [number, number] | null; seq: number }) {
  const PIPS: Record<number, number[]> = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
  const d = dice ?? [1, 1];
  return (
    <div className={`bt-dice${dice ? '' : ' idle'}`} key={seq} aria-label={dice ? `Rolled ${d[0]} and ${d[1]}` : 'Dice'}>
      {d.map((n, k) => (
        <span key={k} className="bt-die" style={{ ['--k' as string]: k }}>
          {Array.from({ length: 9 }, (_, j) => (
            <i key={j} className={PIPS[n].includes(j) ? 'on' : ''} />
          ))}
        </span>
      ))}
    </div>
  );
}

function Token({ who, small }: { who: Who; small?: boolean }) {
  return (
    <span className={`bt-token${small ? ' sm' : ''}`} style={{ ['--pc' as string]: who.color }} title={who.name}>
      {(who.name.trim()[0] ?? '?').toUpperCase()}
    </span>
  );
}

function Modal({ onClose, children, label, wide }: { onClose: () => void; children: ReactNode; label: string; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (!d.open) d.showModal();
    const onCancel = (e: Event) => {
      e.preventDefault();
      onClose();
    };
    d.addEventListener('cancel', onCancel);
    return () => d.removeEventListener('cancel', onCancel);
  }, [onClose]);
  return (
    <dialog
      ref={ref}
      className={`bt-modal${wide ? ' wide' : ''}`}
      aria-label={label}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bt-modal-panel">{children}</div>
    </dialog>
  );
}

/** Property deed: rents, costs, owner and (for the owner) build / sell / mortgage buttons. */
function Deed({ v, i, me, who, send, onClose }: { v: BView; i: number; me: string; who: (id: string) => Who; send: GameProps<BView>['send']; onClose: () => void }) {
  const sp = SPACES[i];
  const o = v.props[i];
  const d = sp.district ? DISTRICTS[sp.district] : null;
  const mine = o?.owner === me;
  const busy = v.phase === 'auction';
  const iOwe = v.debts.some((x) => x.from === me);
  const here = v.players.filter((p) => !p.bankrupt && p.pos === i);
  return (
    <Modal onClose={onClose} label={sp.name}>
      <header className="bt-deed-head" style={{ ['--dc' as string]: d?.color ?? 'var(--surface-2)' }}>
        {d ? <span className="bt-deed-district">{d.name}</span> : <span className="bt-deed-icon">{sp.icon}</span>}
        <h3>{sp.name}</h3>
        <button className="btn btn-ghost btn-icon bt-close" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </header>
      <div className="bt-deed-body">
        {sp.kind === 'street' && (
          <table className="bt-rents">
            <tbody>
              {sp.rents!.map((r, k) => (
                <tr key={k} className={o && o.level === k && !o.mortgaged ? 'cur' : ''}>
                  <td>{k === 0 ? 'Rent (×2 with the whole district)' : k === 5 ? '🏢 With a tower' : `${'🏠'.repeat(k)} With ${k} house${k > 1 ? 's' : ''}`}</td>
                  <td>{$(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {sp.kind === 'transit' && (
          <table className="bt-rents">
            <tbody>
              {[1, 2, 3].map((n) => (
                <tr key={n}>
                  <td>Owner has {n} transit stop{n > 1 ? 's' : ''}</td>
                  <td>{$(TRANSIT_RENT[n])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {sp.kind === 'utility' && (
          <table className="bt-rents">
            <tbody>
              {[1, 2].map((n) => (
                <tr key={n}>
                  <td>Owner has {n === 1 ? 'one utility' : 'both utilities'}</td>
                  <td>{UTILITY_MULT[n]}× dice</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {!isOwnable(i) && <p className="bt-deed-text">{SPACE_TEXT[sp.kind]}</p>}
        {isOwnable(i) && (
          <dl className="bt-deed-facts">
            <dt>Price</dt>
            <dd>{$(sp.price!)}</dd>
            {sp.kind === 'street' && (
              <>
                <dt>Each building</dt>
                <dd>{$(houseCost(i))}</dd>
              </>
            )}
            <dt>Mortgage</dt>
            <dd>
              {$(mortgageValue(i))} <span className="muted">(buy back {$(unmortgageCost(i))})</span>
            </dd>
            <dt>Owner</dt>
            <dd>
              {o ? (
                <span className="bt-owner">
                  <Token who={who(o.owner)} small /> {who(o.owner).name}
                  {o.owner === me && <span className="muted"> (you)</span>}
                  {o.mortgaged && <span className="bt-tag">Mortgaged</span>}
                </span>
              ) : (
                <span className="muted">For sale</span>
              )}
            </dd>
          </dl>
        )}
        {here.length > 0 && (
          <div className="bt-deed-here">
            Here:{' '}
            {here.map((p) => (
              <Token key={p.id} who={who(p.id)} small />
            ))}
          </div>
        )}
      </div>
      {mine && (
        <footer className="bt-deed-actions">
          {sp.kind === 'street' && (
            <>
              <button className="btn" disabled={busy || iOwe || !canBuild(v, me, i)} onClick={() => send({ type: 'build', space: i })}>
                {o!.level === 4 ? '🏢 Build tower' : '🏠 Build house'} · {$(houseCost(i))}
              </button>
              <button className="btn" disabled={busy || !canSell(v, me, i)} onClick={() => send({ type: 'sell', space: i })}>
                Sell building · +{$(Math.floor(houseCost(i) / 2))}
              </button>
            </>
          )}
          {o!.mortgaged ? (
            <button className="btn" disabled={busy || iOwe} onClick={() => send({ type: 'unmortgage', space: i })}>
              Buy back · {$(unmortgageCost(i))}
            </button>
          ) : (
            <button className="btn" disabled={busy || !districtBare(v, i)} onClick={() => send({ type: 'mortgage', space: i })}>
              Mortgage · +{$(mortgageValue(i))}
            </button>
          )}
        </footer>
      )}
    </Modal>
  );
}

const SPACE_TEXT: Record<string, string> = {
  start: 'Collect $200 every time you pass or land here.',
  event: 'Draw a Headlines card and do what it says.',
  tax: 'Pay $100 to the bank.',
  jail: 'In the Lock-up: pay $50, use an escape card, or roll doubles to get out. Just passing through? No problem.',
  park: 'Take a breather at the fair. Nothing happens here.',
  gotojail: 'Go straight to the Lock-up. Don’t pass Payday, don’t collect $200.',
};

function bundleText(b: Bundle) {
  const parts = b.spaces.map((i) => SPACES[i].name);
  if (b.cash) parts.push($(b.cash));
  if (b.cards) parts.push(`${b.cards} escape card${b.cards > 1 ? 's' : ''}`);
  return parts.length ? parts.join(', ') : 'nothing';
}

/** Build a trade offer with another player. */
function TradeDialog({ v, me, other, who, send, onClose }: { v: BView; me: string; other: string; who: (id: string) => Who; send: GameProps<BView>['send']; onClose: () => void }) {
  const [give, setGive] = useState<Bundle>({ spaces: [], cash: 0, cards: 0 });
  const [get, setGet] = useState<Bundle>({ spaces: [], cash: 0, cards: 0 });
  const meP = v.players.find((p) => p.id === me)!;
  const them = v.players.find((p) => p.id === other)!;
  const side = (p: BPlayer, b: Bundle, set: (b: Bundle) => void, title: string) => {
    const owned = Object.keys(v.props)
      .map(Number)
      .filter((i) => v.props[i].owner === p.id)
      .sort((a, b2) => a - b2);
    const toggle = (i: number) => set({ ...b, spaces: b.spaces.includes(i) ? b.spaces.filter((x) => x !== i) : [...b.spaces, i] });
    return (
      <div className="bt-trade-side">
        <h4>{title}</h4>
        {owned.length === 0 && <p className="muted">No property</p>}
        <ul className="bt-trade-props">
          {owned.map((i) => {
            const d = SPACES[i].district;
            const okToTrade = districtBare(v, i);
            return (
              <li key={i}>
                <label className={okToTrade ? '' : 'disabled'} title={okToTrade ? undefined : 'Sell the buildings in this district first'}>
                  <input type="checkbox" checked={b.spaces.includes(i)} disabled={!okToTrade} onChange={() => toggle(i)} />
                  <span className="bt-swatch" style={{ background: d ? DISTRICTS[d].color : 'var(--muted)' }} />
                  {SPACES[i].name}
                  {v.props[i].mortgaged && <span className="bt-tag">M</span>}
                </label>
              </li>
            );
          })}
        </ul>
        <label className="bt-trade-cash">
          Cash
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={p.cash}
            step={10}
            value={b.cash || ''}
            placeholder="0"
            onChange={(e) => set({ ...b, cash: Math.max(0, Math.min(p.cash, Math.floor(Number(e.target.value) || 0))) })}
          />
          <span className="muted">of {$(p.cash)}</span>
        </label>
        {p.freeCards > 0 && (
          <label className="bt-trade-cash">
            Escape cards
            <input type="number" min={0} max={p.freeCards} value={b.cards} onChange={(e) => set({ ...b, cards: Math.max(0, Math.min(p.freeCards, Math.floor(Number(e.target.value) || 0))) })} />
          </label>
        )}
      </div>
    );
  };
  const empty = !give.spaces.length && !give.cash && !give.cards && !get.spaces.length && !get.cash && !get.cards;
  return (
    <Modal onClose={onClose} label={`Trade with ${who(other).name}`} wide>
      <header className="bt-modal-head">
        <h3>
          Trade with <Token who={who(other)} small /> {who(other).name}
        </h3>
        <button className="btn btn-ghost btn-icon bt-close" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </header>
      <div className="bt-trade">
        {side(meP, give, setGive, 'You give')}
        {side(them, get, setGet, `${who(other).name} gives`)}
      </div>
      <footer className="bt-deed-actions">
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <button
          className="btn btn-primary"
          disabled={empty}
          onClick={async () => {
            const r = await send({ type: 'propose', to: other, give, get });
            if (r.ok) onClose();
          }}
        >
          Send offer
        </button>
      </footer>
    </Modal>
  );
}

function TradeList({ v, me, who, send }: { v: BView; me: string; who: (id: string) => Who; send: GameProps<BView>['send'] }) {
  if (!v.trades.length && !v.otherTrades) return null;
  const row = (t: Trade) => {
    const incoming = t.to === me;
    return (
      <li key={t.id} className={`bt-offer${incoming ? ' in' : ''}`}>
        <div className="bt-offer-text">
          {incoming ? (
            <>
              <b>{who(t.from).name}</b> offers <b>{bundleText(t.give)}</b> for your <b>{bundleText(t.get)}</b>
            </>
          ) : (
            <>
              You offered <b>{who(t.to).name}</b> <b>{bundleText(t.give)}</b> for <b>{bundleText(t.get)}</b>
            </>
          )}
        </div>
        <div className="bt-offer-btns">
          {incoming ? (
            <>
              <button className="btn btn-primary btn-xs" disabled={v.phase === 'auction'} onClick={() => send({ type: 'accept', id: t.id })}>
                Accept
              </button>
              <button className="btn btn-xs" onClick={() => send({ type: 'reject', id: t.id })}>
                Decline
              </button>
            </>
          ) : (
            <button className="btn btn-xs" onClick={() => send({ type: 'cancel', id: t.id })}>
              Withdraw
            </button>
          )}
        </div>
      </li>
    );
  };
  return (
    <section className="bt-card">
      <h4>Trade offers</h4>
      <ul className="bt-offers">{v.trades.map(row)}</ul>
      {v.otherTrades > 0 && (
        <p className="muted bt-small">
          {v.otherTrades} offer{v.otherTrades > 1 ? 's' : ''} between other players
        </p>
      )}
    </section>
  );
}

function LogLine({ parts, who }: { parts: LogPart[]; who: (id: string) => Who }) {
  return (
    <>
      {parts.map((p, k) =>
        typeof p === 'string' ? (
          <span key={k}>{p}</span>
        ) : (
          <b key={k} style={{ color: who(p.p).color }}>
            {who(p.p).name}
          </b>
        ),
      )}
    </>
  );
}

function fmtClock(ms: number) {
  const t = Math.ceil(ms / 1000);
  const m = Math.floor(t / 60);
  return `${m}:${String(t % 60).padStart(2, '0')}`;
}

function Auction({ v, me, who, send }: { v: BView; me: string; who: (id: string) => Who; send: GameProps<BView>['send'] }) {
  const a = v.auction!;
  const left = useCountdown(a.deadline) ?? 0;
  const mine = v.players.find((p) => p.id === me);
  const can = !!mine && !mine.bankrupt && !a.passed.includes(me);
  const sp = SPACES[a.space];
  const d = sp.district ? DISTRICTS[sp.district] : null;
  return (
    <div className="bt-auction">
      <div className="bt-kicker">Auction · {Math.ceil(left / 1000)}s</div>
      <div className="bt-auction-name">
        {d && <span className="bt-swatch" style={{ background: d.color }} />}
        {sp.name} <span className="muted">({$(sp.price!)})</span>
      </div>
      <div className="bt-timebar">
        <i style={{ width: `${Math.min(100, (left / BID_MS) * 100)}%` }} />
      </div>
      <div className="bt-auction-bid">
        {a.bidder ? (
          <>
            <Token who={who(a.bidder)} small /> <b>{a.bidder === me ? 'You' : who(a.bidder).name}</b> · {$(a.bid)}
          </>
        ) : (
          <span className="muted">No bids yet</span>
        )}
      </div>
      {can && a.bidder !== me && (
        <div className="bt-btns">
          {[10, 50, 100].map((inc) => (
            <button key={inc} className="btn btn-primary" disabled={a.bid + inc > mine!.cash} onClick={() => send({ type: 'bid', amount: a.bid + inc })}>
              {$(a.bid + inc)}
            </button>
          ))}
          <button className="btn" onClick={() => send({ type: 'pass' })}>
            Pass
          </button>
        </div>
      )}
      {a.bidder === me && <div className="muted bt-small">You’re the highest bidder</div>}
      {mine && a.passed.includes(me) && <div className="muted bt-small">You passed</div>}
    </div>
  );
}

/** The game log, newest at the bottom, kept scrolled to the end. */
function Log({ v, who, className }: { v: BView; who: (id: string) => Who; className?: string }) {
  const ref = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [v.logSeq]);
  return (
    <ol className={`bt-log${className ? ' ' + className : ''}`} ref={ref} aria-label="What happened">
      {v.log.map((e) => (
        <li key={e.n}>
          <LogLine parts={e.parts} who={who} />
        </li>
      ))}
    </ol>
  );
}

/** Your holdings grouped into sets (districts, transit, utilities) with how much of each set you have. */
function MyProps({ v, me, onOpen }: { v: BView; me: string; onOpen: (i: number) => void }) {
  const mine = Object.keys(v.props)
    .map(Number)
    .filter((i) => v.props[i].owner === me)
    .sort((a, b) => a - b);
  const setOf = (i: number) => SPACES[i].district ?? SPACES[i].kind;
  const groups = new Map<string, number[]>();
  for (const i of mine) groups.set(setOf(i), [...(groups.get(setOf(i)) ?? []), i]);
  return (
    <section className="bt-card">
      <h4>
        Your properties <span className="bt-count">{mine.length}</span>
      </h4>
      {mine.length === 0 ? (
        <p className="muted bt-small bt-empty">Nothing yet. Land on a space that’s for sale to buy it.</p>
      ) : (
        <div className="bt-groups">
          {[...groups].map(([key, spaces]) => {
            const d = DISTRICTS[key];
            const total = SPACES.filter((_, j) => setOf(j) === key).length;
            const label = d ? d.name : key === 'transit' ? 'Transit' : 'Utilities';
            return (
              <div key={key} className="bt-group" style={{ ['--dc' as string]: d?.color ?? 'var(--muted)' }}>
                <div className="bt-group-head">
                  <span className="bt-swatch" />
                  <span className="bt-group-name">{label}</span>
                  <span className={`bt-group-n${spaces.length === total ? ' full' : ''}`}>{spaces.length === total ? 'Full set' : `${spaces.length}/${total}`}</span>
                </div>
                <ul className="bt-group-list">
                  {spaces.map((i) => {
                    const o = v.props[i];
                    return (
                      <li key={i}>
                        <button className={`bt-prop${o.mortgaged ? ' m' : ''}`} onClick={() => onOpen(i)}>
                          {!d && <span aria-hidden>{SPACES[i].icon}</span>}
                          <span className="bt-ellipsis">{SPACES[i].name}</span>
                          {o.level > 0 && <span className="bt-prop-build">{o.level === 5 ? '🏢' : '🏠'.repeat(o.level)}</span>}
                          {o.mortgaged && <span className="bt-tag">Mortgaged</span>}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

export function Boomtown({ view: v, room, me, send }: GameProps<BView>) {
  const who = (id: string): Who => {
    const p = room.players.find((x) => x.id === id);
    return p ? { name: p.name, color: p.color } : { name: 'Someone', color: '#888' };
  };
  const [deed, setDeed] = useState<number | null>(null);
  const [tradeWith, setTradeWith] = useState<string | null>(null);
  const meP = v.players.find((p) => p.id === me);
  const playing = !!meP && !meP.bankrupt;
  const cur = v.players[v.turn];
  const over = v.phase === 'over';
  const myTurn = playing && cur?.id === me && !over;
  const debt = v.debts[0] ?? null;
  const myDebt = playing ? v.debts.find((d) => d.from === me) : undefined;
  const clockLeft = useCountdown(v.opts.endsAt);

  useMoveSound(v.rollSeq, 'move');
  useMoveSound(Object.keys(v.props).length, 'snap');
  useMoveSound(v.card?.seq ?? 0, 'click');
  useTurnAlert(myTurn && v.phase === 'roll');
  // Everyone sees where the player to move is pointing on the board.
  const boardRef = useRef<HTMLDivElement>(null);
  const pointers = useSharedPointer(boardRef, { active: myTurn, from: over ? undefined : cur?.id });

  // A big board has room for the log in its middle (like a real table); small boards keep it in the side panel.
  const [roomy, setRoomy] = useState(false);
  useEffect(() => {
    const el = boardRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setRoomy(el.clientWidth >= 540));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const curName = cur ? who(cur.id).name : '';
  const card = v.card ? CARD_BY_ID[v.card.id] : null;

  // ---- the main prompt in the middle of the board ----
  let prompt: ReactNode = null;
  if (over) prompt = <div className="bt-status">Game over</div>;
  else if (v.phase === 'auction') prompt = <Auction v={v} me={me} who={who} send={send} />;
  else if (debt) {
    prompt =
      debt.from === me ? (
        <div className="bt-status bad">
          You owe <b>{$(debt.amount)}</b> {debt.to ? `to ${who(debt.to).name}` : 'to the bank'}. Sell buildings or mortgage property to raise it.
        </div>
      ) : (
        <div className="bt-status">
          Waiting for <b>{who(debt.from).name}</b> to raise {$(debt.amount)}…
        </div>
      );
  } else if (myTurn) {
    const sp = SPACES[meP!.pos];
    if (v.phase === 'roll') {
      prompt = (
        <>
          <div className="bt-status">{meP!.jailed ? `You’re in the Lock-up (try ${meP!.jailTurns + 1} of 3)` : v.doubles > 0 ? 'Doubles — roll again!' : 'Your turn'}</div>
          <div className="bt-btns">
            <button className="btn btn-primary btn-lg" onClick={() => send({ type: 'roll' })}>
              🎲 {meP!.jailed ? 'Roll for doubles' : 'Roll'}
            </button>
            {meP!.jailed && (
              <>
                <button className="btn" disabled={meP!.cash < JAIL_FINE} onClick={() => send({ type: 'payJail' })}>
                  Pay {$(JAIL_FINE)}
                </button>
                {meP!.freeCards > 0 && (
                  <button className="btn" onClick={() => send({ type: 'useCard' })}>
                    Use escape card
                  </button>
                )}
              </>
            )}
          </div>
        </>
      );
    } else if (v.phase === 'buy') {
      prompt = (
        <>
          <div className="bt-status">
            Buy <b>{sp.name}</b> for {$(sp.price!)}?
          </div>
          <div className="bt-btns">
            <button className="btn btn-primary btn-lg" disabled={meP!.cash < sp.price!} onClick={() => send({ type: 'buy' })}>
              Buy · {$(sp.price!)}
            </button>
            <button className="btn btn-lg" onClick={() => send({ type: 'decline' })}>
              {v.opts.auctions ? 'Auction' : 'Pass'}
            </button>
            <button className="btn btn-ghost" onClick={() => setDeed(meP!.pos)}>
              Details
            </button>
          </div>
        </>
      );
    } else if (v.phase === 'done') {
      prompt = (
        <>
          <div className="bt-status muted">Build, mortgage or trade — then end your turn.</div>
          <div className="bt-btns">
            <button className="btn btn-primary btn-lg" onClick={() => send({ type: 'end' })}>
              End turn
            </button>
          </div>
        </>
      );
    }
  } else if (cur) {
    const verb = v.phase === 'buy' ? 'is deciding whether to buy' : v.phase === 'done' ? 'is finishing their turn' : 'is rolling';
    prompt = (
      <div className="bt-status">
        <Token who={who(cur.id)} small /> <b>{curName}</b> {verb}…
      </div>
    );
  }

  const owners = (id: string) =>
    Object.keys(v.props)
      .map(Number)
      .filter((i) => v.props[i].owner === id)
      .sort((a, b) => a - b);

  return (
    <div className="bt">
      <div className="bt-board-wrap">
        <div className="bt-board" ref={boardRef}>
          {SPACES.map((sp, i) => {
            const { row, col, side } = cellOf(i);
            const o = v.props[i];
            const d = sp.district ? DISTRICTS[sp.district] : null;
            const here = v.players.filter((p) => !p.bankrupt && p.pos === i);
            const corner = i % 8 === 0;
            const active = !!cur && cur.pos === i && !over;
            return (
              <button
                key={i}
                data-ptr={i}
                className={`bt-space s-${side}${corner ? ' corner' : ''}${o ? ' owned' : ''}${o?.mortgaged ? ' mortgaged' : ''}${active ? ' active' : ''}`}
                style={{ gridRow: row, gridColumn: col, ['--dc' as string]: d?.color, ['--oc' as string]: o ? who(o.owner).color : undefined, ['--ac' as string]: active ? who(cur.id).color : undefined }}
                onClick={() => setDeed(i)}
                aria-label={`${sp.name}${o ? `, owned by ${who(o.owner).name}` : ''}${o?.level ? `, ${o.level === 5 ? 'tower' : `${o.level} house${o.level > 1 ? 's' : ''}`}` : ''}`}
                title={sp.name}
              >
                {d && (
                  <span className="bt-band">
                    {o && o.level > 0 && (o.level === 5 ? <i className="tower" /> : Array.from({ length: o.level }, (_, k) => <i key={k} />))}
                  </span>
                )}
                <span className="bt-body">
                  {!d && <span className="bt-icon">{sp.icon}</span>}
                  <span className="bt-name">{sp.name}</span>
                  {sp.price && !o && <span className="bt-price">{$(sp.price)}</span>}
                  {o?.mortgaged && <span className="bt-mtag">Mortgaged</span>}
                </span>
                {o && <span className="bt-owned" />}
                {here.length > 0 && (
                  <span className="bt-tokens">
                    {here.map((p) => (
                      <span key={p.id + ':' + p.pos} className={`bt-hop${p.jailed ? ' jailed' : ''}`}>
                        <Token who={who(p.id)} />
                      </span>
                    ))}
                  </span>
                )}
              </button>
            );
          })}
          <div className="bt-center">
            <div className="bt-center-top">
              <div className="bt-title">
                BOOM<span>TOWN</span>
              </div>
              <div className="bt-meta">
                Round {v.round}
                {v.opts.limitRounds ? ` of ${v.opts.limitRounds}` : ''}
                {clockLeft != null && (clockLeft > 0 ? ` · ⏱ ${fmtClock(clockLeft)}` : ' · final round')}
              </div>
            </div>
            <Dice dice={v.dice} seq={v.rollSeq} />
            <div className="bt-prompt">{prompt}</div>
            {card && !over && (
              <div className="bt-headline" key={v.card!.seq}>
                <span className="bt-kicker">📰 Headlines · {who(v.card!.by).name}</span>
                <span>{card.text}</span>
              </div>
            )}
            {roomy && <Log v={v} who={who} className="bt-log-center" />}
          </div>
        </div>
        {pointers}
      </div>

      <aside className="bt-side">
        {myDebt && !over && (
          <section className="bt-card bt-debt">
            <b>You owe {$(myDebt.amount)}</b> ({myDebt.reason}). Tap your property on the board, or below, to sell buildings or mortgage.
            <div className="bt-btns">
              <button
                className="btn btn-xs bt-danger"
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
          </section>
        )}

        <section className="bt-card">
          <h4>Players</h4>
          <ul className="bt-players">
            {v.players.map((p, k) => {
              const w = who(p.id);
              const n = owners(p.id).length;
              const turn = k === v.turn && !over;
              return (
                <li key={p.id} className={`bt-player${turn ? ' turn' : ''}${p.bankrupt ? ' out' : ''}`} style={{ ['--pc' as string]: w.color }}>
                  <Token who={w} />
                  <div className="bt-player-name">
                    <span className="bt-ellipsis">{w.name}</span>
                    {p.id === me && <span className="muted"> (you)</span>}
                    {p.jailed && <span title="In the Lock-up">🔒</span>}
                    {p.freeCards > 0 && <span title="Escape cards">🎟️{p.freeCards > 1 ? p.freeCards : ''}</span>}
                  </div>
                  <div className="bt-player-money">
                    {p.bankrupt ? (
                      <span className="bt-player-sub">{p.left ? 'Left' : 'Bankrupt'}</span>
                    ) : (
                      <>
                        <span className="bt-cash">{$(p.cash)}</span>
                        <span className="bt-player-sub" title={`Net worth · ${n} propert${n === 1 ? 'y' : 'ies'}`}>
                          worth {$(v.worth[p.id] ?? 0)}
                        </span>
                      </>
                    )}
                  </div>
                  {playing && !p.bankrupt && p.id !== me && !over && (
                    <button className="btn btn-xs bt-trade-btn" onClick={() => setTradeWith(p.id)} aria-label={`Trade with ${w.name}`}>
                      Trade
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>

        <TradeList v={v} me={me} who={who} send={send} />

        {playing && <MyProps v={v} me={me} onOpen={setDeed} />}

        {!roomy && (
          <section className="bt-card">
            <h4>What happened</h4>
            <Log v={v} who={who} />
          </section>
        )}

        {playing && !over && !myDebt && (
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

      {deed != null && <Deed v={v} i={deed} me={me} who={who} send={send} onClose={() => setDeed(null)} />}
      {tradeWith && v.players.some((p) => p.id === tradeWith && !p.bankrupt) && (
        <TradeDialog v={v} me={me} other={tradeWith} who={who} send={send} onClose={() => setTradeWith(null)} />
      )}
    </div>
  );
}
