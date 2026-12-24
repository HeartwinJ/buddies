/** Boomtown's pieces: board spaces, tokens, prompts, the side panel, and the dialogs (deeds, trades, districts). */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AUCTION_MS,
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
  type BView,
  type Bundle,
  type LogPart,
  type TradeProblem,
  type TradeView,
} from '../../../../shared/games/boomtown.ts';
import { useCountdown } from '../common.tsx';
import { bsfx } from './sfx.ts';
import { PIPS, cellOf, cubeRest } from './fx.ts';
import { VoiceMark } from '../../components/call/VoiceMark.tsx';

export type Who = { name: string; color: string };
export type WhoFn = (id: string) => Who;
export type Send = (a: unknown) => Promise<{ ok: boolean }>;

export const $ = (n: number) => `$${n.toLocaleString('en-US')}`;
const initial = (w: Who) => (w.name.trim()[0] ?? '?').toUpperCase();

/** Districts, then transit and utilities: the sets property comes in. */
export const GROUPS = [...Object.keys(DISTRICTS), 'transit', 'utility'];
export const groupSpaces = (k: string) => SPACES.map((s, i) => ((s.district ?? s.kind) === k ? i : -1)).filter((i) => i >= 0);
const groupColor = (k: string) => DISTRICTS[k]?.color ?? '#9aa0ab';
const groupName = (k: string) => DISTRICTS[k]?.name ?? (k === 'transit' ? 'Transit' : 'Utilities');
const spaceColor = (i: number) => (SPACES[i].district ? DISTRICTS[SPACES[i].district!].color : '#9aa0ab');

export const owned = (v: BView, id: string) =>
  Object.keys(v.props)
    .map(Number)
    .filter((i) => v.props[i].owner === id)
    .sort((a, b) => a - b);

// ---------- rules mirrored for the buttons (the server still checks everything) ----------

export function canBuild(v: BView, me: string, i: number) {
  const sp = SPACES[i];
  const o = v.props[i];
  if (sp.kind !== 'street' || !o || o.owner !== me || o.level >= 5) return false;
  const ds = districtSpaces(sp.district!);
  if (!ds.every((j) => v.props[j]?.owner === me && !v.props[j].mortgaged)) return false;
  if (o.level > Math.min(...ds.map((j) => v.props[j].level))) return false;
  if (v.bank && (o.level === 4 ? v.bank.towers < 1 : v.bank.houses < 1)) return false;
  return true;
}
export function canSell(v: BView, me: string, i: number) {
  const o = v.props[i];
  if (!o || o.owner !== me || !o.level) return false;
  return o.level >= Math.max(...districtSpaces(SPACES[i].district!).map((j) => v.props[j]?.level ?? 0));
}
export const districtBare = (v: BView, i: number) => {
  const d = SPACES[i].district;
  return !d || districtSpaces(d).every((j) => !v.props[j]?.level);
};
export const canMortgage = (v: BView, me: string, i: number) => v.props[i]?.owner === me && !v.props[i].mortgaged && districtBare(v, i);
/** What selling one building on i brings in (a tower may come down further if the bank is short of houses). */
export const sellValue = (v: BView, i: number) => {
  const o = v.props[i];
  const half = Math.floor(houseCost(i) / 2);
  if (o?.level === 5 && v.bank) return (5 - Math.min(4, v.bank.houses)) * half;
  return half;
};

/** Districts `owner` would complete if they gained `gain` and lost `lose`. */
export function completes(v: BView, owner: string, gain: number[], lose: number[]): string[] {
  const out: string[] = [];
  for (const [k, d] of Object.entries(DISTRICTS)) {
    const ds = districtSpaces(k);
    const has = (i: number) => (gain.includes(i) ? true : lose.includes(i) ? false : v.props[i]?.owner === owner);
    if (ds.every(has) && !ds.every((i) => v.props[i]?.owner === owner)) out.push(d.name);
  }
  return out;
}

export function problemText(p: TradeProblem, who: WhoFn, me: string) {
  const name = p.who === me ? 'You' : who(p.who).name;
  const space = p.space != null ? SPACES[p.space].name : 'a property';
  switch (p.why) {
    case 'short':
      return `${name} ${p.who === me ? 'are' : 'is'} ${$(p.amount ?? 0)} short`;
    case 'gone':
      return `${name} no longer own${p.who === me ? '' : 's'} ${space}`;
    case 'built':
      return `${space}’s district has buildings on it`;
    case 'cards':
      return `${name} no longer ${p.who === me ? 'have' : 'has'} that escape card`;
    case 'debt':
      return `${name} ${p.who === me ? 'owe' : 'owes'} money, so no cash can change hands`;
  }
}

// ---------- small pieces ----------

/** `voice`: the player's id, to show how they're doing in the call. */
export function Token({ who, size, voice }: { who: Who; size?: 'sm' | 'md'; voice?: string }) {
  return (
    <span className={`bt-tok${size ? ' ' + size : ''}`} style={{ ['--pc' as string]: who.color }} title={who.name} aria-hidden>
      {initial(who)}
      {voice && <VoiceMark id={voice} />}
    </span>
  );
}

/** A cash amount that counts to its new value and flashes green / red. */
export function Cash({ value }: { value: number }) {
  const [shown, setShown] = useState(value);
  const [dir, setDir] = useState<'up' | 'down' | null>(null);
  const from = useRef(value);
  useEffect(() => {
    const start = from.current;
    if (start === value) return;
    from.current = value;
    setDir(value > start ? 'up' : 'down');
    if (typeof requestAnimationFrame !== 'function') {
      setShown(value);
      return;
    }
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 700);
      const e = 1 - (1 - k) ** 3;
      setShown(Math.round(start + (value - start) * e));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    const clear = setTimeout(() => setDir(null), 750);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(clear);
      setShown(value);
    };
  }, [value]);
  return (
    <span className={`bt-cash${dir ? ' ' + dir : ''}`} aria-label={$(value)}>
      {$(shown)}
    </span>
  );
}

export function LogLine({ parts, who }: { parts: LogPart[]; who: WhoFn }) {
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

/** Two 3D dice resting on their last roll (the roll itself is animated by fx.rollDice). */
export function DiceTray({ dice, refEl }: { dice: [number, number] | null; refEl: (el: HTMLDivElement | null) => void }) {
  const d = dice ?? [3, 5];
  return (
    <div className="bt-tray" ref={refEl} role="img" aria-label={dice ? `Dice: ${d[0]} and ${d[1]}` : 'Dice'}>
      {d.map((v, k) => (
        <div key={k} className="bt-die">
          <div className="bt-dshadow" />
          <div className="bt-cube" style={{ transform: cubeRest(v) }}>
            {[1, 2, 3, 4, 5, 6].map((f) => (
              <div key={f} className={`bt-face f${f}`}>
                {Array.from({ length: 9 }, (_, j) => (
                  <i key={j} className={PIPS[f].includes(j) ? 'on' : ''} />
                ))}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

// ---------- the board's spaces ----------

export interface PickMode {
  kind: 'build' | 'raise';
  /** Spaces you can tap, with the chip text. */
  lit: Map<number, string>;
  onPick: (i: number) => void;
}

export function Space({
  i,
  v,
  who,
  fresh,
  spot,
  pick,
  onOpen,
}: {
  i: number;
  v: BView;
  who: WhoFn;
  /** Animate owner / building changes (false on first paint). */
  fresh: boolean;
  spot: string | null;
  pick: PickMode | null;
  onOpen: (i: number) => void;
}) {
  const sp = SPACES[i];
  const { row, col, side } = cellOf(i);
  const o = v.props[i];
  const d = sp.district ? DISTRICTS[sp.district] : null;
  const corner = i % 10 === 0;
  const lit = pick?.lit.get(i);
  const price = sp.price && !o ? $(sp.price) : sp.kind === 'tax' ? `Pay ${$(sp.amount!)}` : '';
  const ownerW = o ? who(o.owner) : null;
  const label = `${sp.name}${o ? `, owned by ${ownerW!.name}` : sp.price ? `, for sale at ${$(sp.price)}` : ''}${o?.mortgaged ? ', mortgaged' : ''}${
    o?.level ? `, ${o.level === 5 ? 'a tower' : `${o.level} house${o.level > 1 ? 's' : ''}`}` : ''
  }`;
  return (
    <button
      data-i={i}
      className={`bt-sp s-${side}${sp.kind === 'street' ? ' street' : ''}${corner ? ' corner' : ''}${o ? ' owned' : ''}${o?.mortgaged ? ' mortgaged' : ''}${
        spot && o?.owner === spot ? ' hl' : ''
      }${lit != null ? ' lit' : ''}`}
      style={{ gridRow: row, gridColumn: col, ['--dc' as string]: d?.color, ['--oc' as string]: ownerW?.color }}
      onClick={() => (lit != null ? pick!.onPick(i) : onOpen(i))}
      aria-label={lit != null ? `${label}: ${lit}` : label}
      title={sp.name}
    >
      {d && (
        <span className="bt-band">
          {o && o.level > 0 && (o.level === 5 ? <i key="t5" className={`bt-tower${fresh ? ' pop' : ''}`} /> : Array.from({ length: o.level }, (_, k) => <i key={k} className={`bt-house${fresh && k === o.level - 1 ? ' pop' : ''}`} />))}
        </span>
      )}
      <span className="bt-body">
        {!d && (
          <span className="bt-ic" aria-hidden>
            {sp.icon}
          </span>
        )}
        <span className="bt-nm">{breakable(sp.name)}</span>
        {price && <span className="bt-pr">{price}</span>}
      </span>
      {o && (
        <span key={o.owner} className={`bt-own${fresh ? ' fresh' : ''}`}>
          <i>{initial(ownerW!)}</i>
        </span>
      )}
      {lit != null && <span className={`bt-chip${pick!.kind === 'raise' ? ' good' : ''}`}>{lit}</span>}
    </button>
  );
}

/** A small square per property in a set: yours (filled), someone else's (their dot), for sale (dashed). */
export function Sq({ i, v, me, who, isNew, onOpen }: { i: number; v: BView; me: string; who: WhoFn; isNew?: boolean; onOpen?: (i: number) => void }) {
  const o = v.props[i];
  const name = SPACES[i].name;
  let cls = 'bt-sq';
  let title = `${name} · for sale`;
  let style: Record<string, string> = {};
  let inner = '';
  if (isNew) {
    cls += ' new';
    title = `${name} · this one`;
  } else if (o?.owner === me) {
    cls += ` mine${o.mortgaged ? ' mort' : ''}`;
    style = { ['--dc']: spaceColor(i) };
    title = `${name} · yours${o.mortgaged ? ' (mortgaged)' : ''}`;
    inner = o.level ? (o.level === 5 ? 'T' : String(o.level)) : '';
  } else if (o) {
    cls += ` theirs${o.mortgaged ? ' mort' : ''}`;
    style = { ['--oc']: who(o.owner).color };
    title = `${name} · ${who(o.owner).name}`;
  }
  return onOpen ? (
    <button type="button" className={cls} style={style} title={title} aria-label={title} onClick={() => onOpen(i)}>
      {inner}
    </button>
  ) : (
    <span className={cls} style={style} title={title}>
      {inner}
    </span>
  );
}

/** A property card: rents and its district colour. */
export function MiniDeed({ i, v }: { i: number; v: BView }) {
  const sp = SPACES[i];
  const d = sp.district ? DISTRICTS[sp.district] : null;
  const o = v.props[i];
  const rows: [string, string, boolean][] =
    sp.kind === 'street'
      ? sp.rents!.map((r, k) => [k === 0 ? 'Rent (×2 full set)' : k === 5 ? 'With a tower' : `With ${k} house${k > 1 ? 's' : ''}`, $(r), !!o && !o.mortgaged && o.level === k])
      : sp.kind === 'transit'
        ? [1, 2, 3, 4].map((n) => [`${n} stop${n > 1 ? 's' : ''}`, $(TRANSIT_RENT[n]), false])
        : [
            ['One utility', `${UTILITY_MULT[1]}× dice`, false],
            ['Both', `${UTILITY_MULT[2]}× dice`, false],
          ];
  return (
    <div className="bt-mini" style={{ ['--dc' as string]: d?.color ?? 'var(--surface-3)' }}>
      <header>
        <small>{d ? d.name : `${sp.icon} ${sp.kind === 'transit' ? 'Transit' : 'Utility'}`}</small>
        <b>{sp.name}</b>
      </header>
      <table>
        <tbody>
          {rows.map(([a, b, cur], k) => (
            <tr key={k} className={cur ? 'cur' : ''}>
              <td>{a}</td>
              <td>{b}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------- prompts ----------

export function BuyPrompt({ v, me, who, send, onDetails }: { v: BView; me: string; who: WhoFn; send: Send; onDetails: () => void }) {
  const p = v.players.find((x) => x.id === me)!;
  const i = p.pos;
  const sp = SPACES[i];
  const set = sp.district ?? sp.kind;
  const list = groupSpaces(set);
  const others = list.filter((j) => j !== i && v.props[j]);
  return (
    <div className="bt-buy">
      <button type="button" className="bt-mini-btn" onClick={onDetails} aria-label={`${sp.name} details`}>
        <MiniDeed i={i} v={v} />
      </button>
      <div className="bt-buy-side">
        <h3>Buy {sp.name}?</h3>
        <div className="bt-setrow">
          <span style={{ color: groupColor(set), fontWeight: 700 }}>{groupName(set)}</span>
          {list.map((j) => (
            <Sq key={j} i={j} v={v} me={me} who={who} isNew={j === i} />
          ))}
        </div>
        <div className="bt-small muted">
          {others.length
            ? others.map((j) => (
                <div key={j}>
                  {SPACES[j].name} · <b style={{ color: who(v.props[j].owner).color }}>{v.props[j].owner === me ? 'you' : who(v.props[j].owner).name}</b>
                </div>
              ))
            : `The rest of the ${DISTRICTS[set] ? 'district' : 'set'} is for sale.`}
        </div>
        <div className="bt-small">
          You’d have <b>{$(p.cash - sp.price!)}</b> left
        </div>
        <div className="bt-btns left">
          <button className="btn btn-primary btn-lg" disabled={p.cash < sp.price!} onClick={() => send({ type: 'buy' })}>
            Buy · {$(sp.price!)}
          </button>
          <button className="btn btn-lg" onClick={() => send({ type: 'decline' })}>
            {v.opts.auctions ? 'Auction' : 'Pass'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function AuctionPrompt({ v, me, who, send }: { v: BView; me: string; who: WhoFn; send: Send }) {
  const a = v.auction!;
  const left = useCountdown(a.deadline) ?? 0;
  const mine = v.players.find((p) => p.id === me && !p.bankrupt);
  const out = !!mine && a.passed.includes(me);
  const R = 46;
  const C = 2 * Math.PI * R;
  const frac = Math.max(0, Math.min(1, left / AUCTION_MS));
  const hot = left < 3000;
  const prevBid = useRef(a.bid);
  const bumped = prevBid.current !== a.bid;
  useEffect(() => {
    if (prevBid.current !== a.bid) bsfx.gavel();
    prevBid.current = a.bid;
  }, [a.bid]);
  return (
    <div className="bt-auction">
      <div className="bt-auc-top">
        <MiniDeed i={a.space} v={v} />
        <div className="bt-ring" role="timer" aria-label={`${Math.ceil(left / 1000)} seconds left`}>
          <svg viewBox="0 0 100 100" aria-hidden>
            <circle cx="50" cy="50" r={R} fill="var(--surface-2)" stroke="var(--surface-3)" strokeWidth="6" />
            <circle cx="50" cy="50" r={R} fill="none" stroke={hot ? 'var(--danger)' : 'var(--accent)'} strokeWidth="6" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - frac)} />
          </svg>
          <div className={`bid${bumped ? ' bump' : ''}`} key={a.bid}>
            <small>{a.bidder ? (a.bidder === me ? 'You' : who(a.bidder).name) : 'No bids'}</small>
            <b>{$(a.bid)}</b>
            <small>{Math.ceil(left / 1000)}s</small>
          </div>
        </div>
      </div>
      <div className="bt-bidders">
        {v.players
          .filter((p) => !p.bankrupt)
          .map((p) => (
            <span key={p.id} className={`bt-bidder${a.passed.includes(p.id) ? ' out' : ''}${a.bidder === p.id ? ' top' : ''}`}>
              <Token who={who(p.id)} size="sm" />
              {a.passed.includes(p.id) ? 'out' : p.id === me ? 'You' : who(p.id).name}
            </span>
          ))}
      </div>
      {mine && !out && (
        <div className="bt-btns">
          {[10, 50, 100].map((n) => (
            <button key={n} className="btn btn-primary" disabled={a.bidder === me || a.bid + n > mine.cash} onClick={() => send({ type: 'bid', amount: a.bid + n })}>
              {$(a.bid + n)}
            </button>
          ))}
          <button className="btn" disabled={a.bidder === me} onClick={() => send({ type: 'pass' })}>
            Pass
          </button>
        </div>
      )}
      {a.bidder === me && <div className="bt-small muted">You’re the highest bidder</div>}
    </div>
  );
}

// ---------- side panel ----------

export function Pips({ v, id }: { v: BView; id: string }) {
  return (
    <span className="bt-pips">
      {Object.entries(DISTRICTS).map(([k, d]) => {
        const ds = districtSpaces(k);
        const n = ds.filter((i) => v.props[i]?.owner === id).length;
        return n ? <i key={k} className={n === ds.length ? 'full' : ''} style={{ ['--dc' as string]: d.color }} title={`${d.name} ${n}/${ds.length}`} /> : null;
      })}
    </span>
  );
}

export function Badge({ n }: { n: number }) {
  return n ? <span className="bt-badge">{n}</span> : null;
}

export function Players({
  v,
  me,
  who,
  playing,
  spot,
  onSpot,
  onTrade,
}: {
  v: BView;
  me: string;
  who: WhoFn;
  playing: boolean;
  spot: string | null;
  onSpot: (id: string | null) => void;
  onTrade: (id: string) => void;
}) {
  const over = v.phase === 'over';
  const incoming = (id: string) => v.trades.filter((t) => t.from === id && t.to === me).length;
  return (
    <section className="bt-card bt-playerscard">
      <h4 className="bt-label">
        Players <span className="hint">tap a player to see what they own</span>
      </h4>
      <ul className="bt-players">
        {v.players.map((p, k) => {
          const w = who(p.id);
          const debt = v.debts.find((d) => d.from === p.id);
          return (
            <li
              key={p.id}
              className={`bt-pl${k === v.turn && !over ? ' turn' : ''}${p.bankrupt ? ' out' : ''}${spot === p.id ? ' spot' : ''}${debt ? ' owes' : ''}`}
              style={{ ['--pc' as string]: w.color }}
            >
              <button type="button" className="bt-pl-main" onClick={() => onSpot(spot === p.id ? null : p.id)} aria-pressed={spot === p.id} aria-label={`${w.name}: show what they own`}>
                <Token who={w} size="sm" voice={p.id} />
                <span className="bt-pl-name">
                  <span className="n">
                    {w.name}
                    {p.id === me && <small> (you)</small>}
                    {p.jailed && <span title="In the Lock-up"> 🔒</span>}
                    {p.freeCards > 0 && <span title="Escape cards"> 🎟️{p.freeCards > 1 ? p.freeCards : ''}</span>}
                  </span>
                  <Pips v={v} id={p.id} />
                </span>
                <span className="bt-money">
                  {p.bankrupt ? (
                    <span className="bt-worth">{p.left ? 'Left' : 'Bankrupt'}</span>
                  ) : (
                    <>
                      <Cash value={p.cash} />
                      <br />
                      <span className="bt-worth">worth {$(v.worth[p.id] ?? 0)}</span>
                    </>
                  )}
                </span>
              </button>
              {playing && !over && p.id !== me && !p.bankrupt ? (
                <button type="button" className="bt-tradebtn" onClick={() => onTrade(p.id)} aria-label={`Trade with ${w.name}`} title={`Trade with ${w.name}`}>
                  ⇄<Badge n={incoming(p.id)} />
                </button>
              ) : (
                <span />
              )}
              {debt && (
                <div className="bt-owe">
                  owes {$(debt.amount)} → {debt.to ? who(debt.to).name : 'the bank'}
                  <span className="bt-meter">
                    <i style={{ width: `${Math.min(100, (p.cash / debt.amount) * 100)}%` }} />
                  </span>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Phone: the players as a strip of chips above the board. */
/** Soft hyphens in the long words, so sideways names on a compact board break instead of being cut off. */
const SOFT: Record<string, string> = {
  Observatory: 'Obser\u00advatory',
  Lighthouse: 'Light\u00adhouse',
  Chalkboard: 'Chalk\u00adboard',
  Clocktower: 'Clock\u00adtower',
  Waterworks: 'Water\u00adworks',
  Puppeteers: 'Puppet\u00adeers',
  Windmill: 'Wind\u00admill',
  Terminal: 'Termi\u00adnal',
  Crescent: 'Cres\u00adcent',
};
export const breakable = (name: string) => name.replace(/[A-Z][a-z]{7,}/g, (w) => SOFT[w] ?? w);

export function Strip({ v, me, who, onOpen }: { v: BView; me: string; who: WhoFn; onOpen: (id: string) => void }) {
  const over = v.phase === 'over';
  return (
    <div className="bt-strip">
      {v.players.map((p, k) => {
        const w = who(p.id);
        const n = v.trades.filter((t) => t.from === p.id && t.to === me).length;
        const owes = v.debts.some((d) => d.from === p.id);
        return (
          <button
            key={p.id}
            type="button"
            className={`bt-chipp${k === v.turn && !over ? ' turn' : ''}${owes ? ' owes' : ''}${p.bankrupt ? ' out' : ''}`}
            style={{ ['--pc' as string]: w.color }}
            onClick={() => onOpen(p.id)}
            aria-label={`${w.name}${p.id === me ? ' (you)' : ''}, ${$(p.cash)}`}
          >
            <Token who={w} size="sm" voice={p.id} />
            {w.name}
            {p.bankrupt ? <span className="bt-worth">out</span> : <Cash value={p.cash} />}
            <Badge n={n} />
          </button>
        );
      })}
    </div>
  );
}

// ---------- dialogs ----------

export function Modal({ onClose, children, label, className }: { onClose: () => void; children: ReactNode; label: string; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (!d.open) {
      try {
        d.showModal();
      } catch {
        d.setAttribute('open', '');
      }
    }
    const onCancel = (e: Event) => {
      e.preventDefault();
      close.current();
    };
    d.addEventListener('cancel', onCancel);
    return () => d.removeEventListener('cancel', onCancel);
  }, []);
  return (
    <dialog
      ref={ref}
      className={`bt-modal${className ? ' ' + className : ''}`}
      aria-label={label}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bt-sheet">{children}</div>
    </dialog>
  );
}

function SheetHead({ children, onClose, extra }: { children: ReactNode; onClose: () => void; extra?: ReactNode }) {
  return (
    <header className="bt-sheet-head">
      <h3>{children}</h3>
      {extra}
      <button type="button" className="btn btn-ghost btn-xs" onClick={onClose} aria-label="Close">
        ✕
      </button>
    </header>
  );
}

const SPACE_TEXT: Record<string, string> = {
  start: 'Collect $200 every time you pass or land here.',
  news: 'Draw a Headlines card and do what it says. Headlines mostly move you around town.',
  hall: 'Open a letter from Town Hall and do what it says. Town Hall is mostly about money.',
  jail: 'In the Lock-up: pay $50, use an escape card, or roll doubles to get out. Just passing through? No problem.',
  park: 'Take a breather at the fair. Nothing happens here.',
  gotojail: 'Go straight to the Lock-up. Don’t pass Payday, don’t collect $200.',
};

/** A space's card: rents, costs, owner, and the owner's build / sell / mortgage buttons. */
export function Deed({ v, i, me, who, send, onClose }: { v: BView; i: number; me: string; who: WhoFn; send: Send; onClose: () => void }) {
  const sp = SPACES[i];
  const o = v.props[i];
  const mine = o?.owner === me;
  const busy = v.phase === 'auction' || v.phase === 'over';
  const iOwe = v.debts.some((x) => x.from === me);
  const here = v.players.filter((p) => !p.bankrupt && p.pos === i);
  return (
    <Modal onClose={onClose} label={sp.name} className="deed">
      {isOwnable(i) ? (
        <MiniDeed i={i} v={v} />
      ) : (
        <div className="bt-mini">
          <header>
            <small>
              {sp.icon} {sp.kind === 'tax' ? 'Tax' : 'Space'}
            </small>
            <b>{sp.name}</b>
          </header>
          <p className="bt-deed-text">{sp.kind === 'tax' ? `Pay ${$(sp.amount!)} to the bank.` : SPACE_TEXT[sp.kind]}</p>
        </div>
      )}
      {isOwnable(i) && (
        <dl className="bt-facts">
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
                <Token who={who(o.owner)} size="sm" /> {o.owner === me ? 'You' : who(o.owner).name}
                {o.mortgaged && <span className="bt-tag">Mortgaged</span>}
              </span>
            ) : (
              <span className="muted">For sale</span>
            )}
          </dd>
        </dl>
      )}
      {here.length > 0 && (
        <div className="bt-here">
          Here:{' '}
          {here.map((p) => (
            <Token key={p.id} who={who(p.id)} size="sm" />
          ))}
        </div>
      )}
      <footer className="bt-deed-actions">
        {mine && sp.kind === 'street' && (
          <>
            <button className="btn btn-sm" disabled={busy || iOwe || !canBuild(v, me, i)} onClick={() => send({ type: 'build', space: i })}>
              {o!.level === 4 ? '🏢 Build tower' : '🏠 Build house'} · {$(houseCost(i))}
            </button>
            <button className="btn btn-sm" disabled={busy || !canSell(v, me, i)} onClick={() => send({ type: 'sell', space: i })}>
              Sell building · +{$(sellValue(v, i))}
            </button>
          </>
        )}
        {mine &&
          (o!.mortgaged ? (
            <button className="btn btn-sm" disabled={busy || iOwe} onClick={() => send({ type: 'unmortgage', space: i })}>
              Buy back · {$(unmortgageCost(i))}
            </button>
          ) : (
            <button className="btn btn-sm" disabled={busy || !districtBare(v, i)} onClick={() => send({ type: 'mortgage', space: i })}>
              Mortgage · +{$(mortgageValue(i))}
            </button>
          ))}
        <button className="btn btn-sm btn-ghost" onClick={onClose}>
          Close
        </button>
      </footer>
    </Modal>
  );
}

function Items({ b, empty = 'nothing' }: { b: Bundle; empty?: string }) {
  const items = [
    ...b.spaces.map((i) => (
      <span key={i} className="bt-mchip" style={{ ['--dc' as string]: spaceColor(i) }}>
        {SPACES[i].name}
      </span>
    )),
    b.cash ? (
      <span key="c" className="bt-mchip cash">
        {$(b.cash)}
      </span>
    ) : null,
    b.cards ? (
      <span key="k" className="bt-mchip esc">
        🎟️ {b.cards} escape card{b.cards > 1 ? 's' : ''}
      </span>
    ) : null,
  ].filter(Boolean);
  return <div className="bt-o-items">{items.length ? items : <span className="muted bt-small">{empty}</span>}</div>;
}

/** One open offer: yours (with its buttons) or between others (read-only). */
export function Offer({ t, v, me, who, send, onCounter, flash }: { t: TradeView; v: BView; me: string; who: WhoFn; send: Send; onCounter: (t: TradeView) => void; flash: boolean }) {
  const incoming = t.to === me;
  const outgoing = t.from === me;
  const watch = !incoming && !outgoing;
  const a = who(t.from);
  const b = who(t.to);
  const myGain = incoming ? t.give.spaces : t.get.spaces;
  const myLoss = incoming ? t.get.spaces : t.give.spaces;
  const notes: ReactNode[] = [];
  if (watch) {
    const c = [...completes(v, t.to, t.give.spaces, t.get.spaces), ...completes(v, t.from, t.get.spaces, t.give.spaces)];
    if (c.length) notes.push(<div key="w" className="bt-o-note">⚠ This would complete {c.join(', ')}</div>);
  } else {
    const other = incoming ? t.from : t.to;
    const mine = completes(v, me, myGain, myLoss);
    const theirs = completes(v, other, myLoss, myGain);
    if (mine.length) notes.push(<div key="m" className="bt-o-note good">★ You’d complete {mine.join(', ')}</div>);
    if (theirs.length) notes.push(<div key="t" className="bt-o-note">⚠ {who(other).name} would complete {theirs.join(', ')}</div>);
  }
  if (t.problem) notes.push(<div key="p" className="bt-o-note bad">Can’t be accepted right now: {problemText(t.problem, who, me)}. It stays open.</div>);
  const busy = v.phase === 'auction';
  return (
    <li className={`bt-offer${incoming ? ' in' : ''}${watch ? ' watch' : ''}${flash ? ' flash' : ''}`} data-t={t.id}>
      <div className="bt-o-head">
        {watch ? (
          <>
            <Token who={a} size="sm" />
            <b>{a.name}</b> → <Token who={b} size="sm" />
            <b>{b.name}</b>
            <span className="st">waiting for {b.name}</span>
          </>
        ) : incoming ? (
          <>
            <Token who={a} size="sm" />
            <b>{a.name}</b> offers you<span className="st">waiting for you</span>
          </>
        ) : (
          <>
            <Token who={b} size="sm" />
            You offered <b>{b.name}</b>
            <span className="st">waiting for {b.name}</span>
          </>
        )}
      </div>
      <div className="bt-o-sides">
        <div className="bt-o-side">
          <div className="bt-label">{watch ? `${a.name} gives` : 'You get'}</div>
          <Items b={watch ? t.give : incoming ? t.give : t.get} />
        </div>
        <span className="bt-o-arrow" aria-hidden>
          ⇄
        </span>
        <div className="bt-o-side">
          <div className="bt-label">{watch ? `${b.name} gives` : 'You give'}</div>
          <Items b={watch ? t.get : incoming ? t.get : t.give} />
        </div>
      </div>
      {notes}
      {incoming && (
        <div className="bt-btns left">
          <button className="btn btn-primary btn-sm" disabled={!!t.problem || busy} onClick={() => send({ type: 'accept', id: t.id })}>
            Accept
          </button>
          <button className="btn btn-sm" onClick={() => send({ type: 'reject', id: t.id })}>
            Decline
          </button>
          <button className="btn btn-sm btn-ghost" onClick={() => onCounter(t)}>
            Counter
          </button>
        </div>
      )}
      {outgoing && (
        <div className="bt-btns left">
          <button className="btn btn-sm" onClick={() => send({ type: 'cancel', id: t.id })}>
            Withdraw
          </button>
        </div>
      )}
    </li>
  );
}

export function TradesPanel({
  v,
  me,
  who,
  send,
  playing,
  flashId,
  onNew,
  onCounter,
  onClose,
}: {
  v: BView;
  me: string;
  who: WhoFn;
  send: Send;
  playing: boolean;
  flashId: number | null;
  onNew: () => void;
  onCounter: (t: TradeView) => void;
  onClose: () => void;
}) {
  const mine = v.trades.filter((t) => t.from === me || t.to === me).sort((x, y) => Number(y.to === me) - Number(x.to === me));
  const others = v.trades.filter((t) => t.from !== me && t.to !== me);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (flashId == null) return;
    ref.current?.querySelector(`[data-t="${flashId}"]`)?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [flashId]);
  return (
    <Modal onClose={onClose} label="Trades" className="panel">
      <SheetHead
        onClose={onClose}
        extra={
          playing && v.phase !== 'over' ? (
            <button className="btn btn-xs" onClick={onNew}>
              ⇄ New trade
            </button>
          ) : undefined
        }
      >
        ⇄ Trades
      </SheetHead>
      <div className="bt-pbody" ref={ref}>
        {playing &&
          (mine.length ? (
            <>
              <h5 className="bt-label">Yours</h5>
              <ul className="bt-offers">
                {mine.map((t) => (
                  <Offer key={t.id} t={t} v={v} me={me} who={who} send={send} onCounter={onCounter} flash={t.id === flashId} />
                ))}
              </ul>
            </>
          ) : (
            <p className="bt-empty">You have no open offers. Offers stay here until they’re accepted, declined or withdrawn.</p>
          ))}
        {others.length > 0 && (
          <>
            <h5 className="bt-label">
              {playing ? 'Between other players' : 'Open offers'} <span className="hint">everyone can see these</span>
            </h5>
            <ul className="bt-offers">
              {others.map((t) => (
                <Offer key={t.id} t={t} v={v} me={me} who={who} send={send} onCounter={onCounter} flash={false} />
              ))}
            </ul>
          </>
        )}
        {!playing && others.length === 0 && <p className="bt-empty">No open offers.</p>}
      </div>
    </Modal>
  );
}

export function DistrictsPanel({ v, me, who, onOpen, onClose }: { v: BView; me: string; who: WhoFn; onOpen: (i: number) => void; onClose: () => void }) {
  return (
    <Modal onClose={onClose} label="Districts" className="panel">
      <SheetHead onClose={onClose}>▦ Districts</SheetHead>
      <div className="bt-pbody">
        <div className="bt-tracker">
          {GROUPS.map((k) => {
            const list = groupSpaces(k);
            const n = list.filter((i) => v.props[i]?.owner === me).length;
            return (
              <div key={k} className="bt-trow">
                <span className="gname" style={{ ['--dc' as string]: groupColor(k) }}>
                  <span className="sw" />
                  {groupName(k)}
                </span>
                <span className="gsq">
                  {list.map((i) => (
                    <Sq key={i} i={i} v={v} me={me} who={who} onOpen={onOpen} />
                  ))}
                </span>
                <span className={`gn${n === list.length ? ' full' : ''}`}>{n === list.length ? '★ set' : n ? `${n}/${list.length}` : ''}</span>
              </div>
            );
          })}
        </div>
        <div className="bt-legend">
          <span>
            <span className="bt-sq mine" style={{ ['--dc' as string]: 'var(--accent)' }} />
            yours
          </span>
          <span>
            <span className="bt-sq theirs" style={{ ['--oc' as string]: 'var(--text-2)' }} />
            someone else’s
          </span>
          <span>
            <span className="bt-sq" />
            for sale
          </span>
        </div>
        {v.bank && (
          <p className="bt-small muted">
            The bank has {v.bank.houses} house{v.bank.houses === 1 ? '' : 's'} and {v.bank.towers} tower{v.bank.towers === 1 ? '' : 's'} left.
          </p>
        )}
      </div>
    </Modal>
  );
}

export interface TradeDraft {
  other: string;
  give: Bundle;
  get: Bundle;
  replaces?: number;
}

/** Build an offer (or a counter-offer) with another player. */
export function TradeDialog({ v, me, who, send, draft, onClose, onSent }: { v: BView; me: string; who: WhoFn; send: Send; draft: TradeDraft; onClose: () => void; onSent: () => void }) {
  const [give, setGive] = useState<Bundle>(draft.give);
  const [get, setGet] = useState<Bundle>(draft.get);
  const meP = v.players.find((p) => p.id === me)!;
  const them = v.players.find((p) => p.id === draft.other)!;
  const tw = who(draft.other);
  const side = (pid: string, b: Bundle, set: (b: Bundle) => void, max: number, cards: number) => {
    const list = owned(v, pid);
    const toggle = (i: number) => {
      bsfx.tick();
      set({ ...b, spaces: b.spaces.includes(i) ? b.spaces.filter((x) => x !== i) : [...b.spaces, i] });
    };
    const cash = (n: number) => set({ ...b, cash: Math.max(0, Math.min(max, n)) });
    return (
      <>
        <div className="bt-deeds">
          {list.length === 0 && <span className="muted bt-small">No property</span>}
          {list.map((i) => {
            const ok = districtBare(v, i);
            const o = v.props[i];
            return (
              <button
                key={i}
                type="button"
                className={`bt-deedchip${b.spaces.includes(i) ? ' sel' : ''}${o.mortgaged ? ' m' : ''}`}
                style={{ ['--dc' as string]: spaceColor(i) }}
                disabled={!ok}
                aria-pressed={b.spaces.includes(i)}
                title={ok ? undefined : 'Sell the buildings in this district first'}
                onClick={() => toggle(i)}
              >
                <span className="top" />
                <span className="t">
                  {SPACES[i].name}
                  <small>{!ok ? 'has buildings' : o.mortgaged ? 'mortgaged' : $(SPACES[i].price!)}</small>
                </span>
              </button>
            );
          })}
        </div>
        <div className="bt-stepper">
          Cash
          <button type="button" onClick={() => cash(b.cash - 50)} aria-label="Less cash">
            −
          </button>
          <input type="number" inputMode="numeric" min={0} max={max} step={10} value={b.cash} onChange={(e) => cash(Math.floor(Number(e.target.value) || 0))} aria-label="Cash" />
          <button type="button" onClick={() => cash(b.cash + 50)} aria-label="More cash">
            +
          </button>
          <span className="muted bt-small">of {$(max)}</span>
        </div>
        {cards > 0 && (
          <label className="bt-stepper">
            🎟️ Escape cards
            <input type="number" min={0} max={cards} value={b.cards} onChange={(e) => set({ ...b, cards: Math.max(0, Math.min(cards, Math.floor(Number(e.target.value) || 0))) })} />
          </label>
        )}
      </>
    );
  };
  const themC = completes(v, draft.other, give.spaces, get.spaces);
  const meC = completes(v, me, get.spaces, give.spaces);
  const empty = !give.spaces.length && !give.cash && !give.cards && !get.spaces.length && !get.cash && !get.cards;
  return (
    <Modal onClose={onClose} label={`Trade with ${tw.name}`} className="trade">
      <SheetHead onClose={onClose}>
        <Token who={tw} size="sm" /> {draft.replaces != null ? 'Counter-offer to' : 'Trade with'} {tw.name}
      </SheetHead>
      <div className="bt-tsides">
        <div className="bt-tside">
          <h5 className="bt-label">You give</h5>
          {side(me, give, setGive, meP.cash, meP.freeCards)}
          <div className={`bt-result${themC.length ? ' warn' : ''}`}>{themC.length ? `⚠ ${tw.name} would complete ${themC.join(', ')} and can start building.` : 'Nothing completes for them.'}</div>
        </div>
        <div className="bt-swap" aria-hidden>
          ⇄
        </div>
        <div className="bt-tside">
          <h5 className="bt-label">{tw.name} gives</h5>
          {side(draft.other, get, setGet, them.cash, them.freeCards)}
          <div className={`bt-result${meC.length ? ' good' : ''}`}>{meC.length ? `★ You would complete ${meC.join(', ')}.` : 'Nothing completes for you.'}</div>
        </div>
      </div>
      <footer className="bt-sheet-foot">
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <button
          className="btn btn-primary"
          disabled={empty}
          onClick={async () => {
            const r = await send({ type: 'propose', to: draft.other, give, get, ...(draft.replaces != null ? { replaces: draft.replaces } : {}) });
            if (r.ok) {
              bsfx.paper();
              onSent();
            }
          }}
        >
          {draft.replaces != null ? 'Send counter-offer' : 'Send offer'}
        </button>
      </footer>
    </Modal>
  );
}

/** Phone: a player's numbers and what you can do with them. */
export function PlayerSheet({
  v,
  id,
  me,
  who,
  playing,
  spot,
  onSpot,
  onTrade,
  onOffers,
  onClose,
}: {
  v: BView;
  id: string;
  me: string;
  who: WhoFn;
  playing: boolean;
  spot: string | null;
  onSpot: () => void;
  onTrade: () => void;
  onOffers: () => void;
  onClose: () => void;
}) {
  const p = v.players.find((x) => x.id === id)!;
  const w = who(id);
  const inc = v.trades.filter((t) => t.from === id && t.to === me).length;
  return (
    <Modal onClose={onClose} label={w.name} className="psheet">
      <div className="bt-ph">
        <Token who={w} size="md" />
        <b>
          {w.name}
          {id === me && <small className="muted"> (you)</small>}
        </b>
        <span className="bt-money">
          {p.bankrupt ? (
            <span className="bt-worth">{p.left ? 'Left' : 'Bankrupt'}</span>
          ) : (
            <>
              <Cash value={p.cash} />
              <br />
              <span className="bt-worth">worth {$(v.worth[id] ?? 0)}</span>
            </>
          )}
        </span>
      </div>
      <div className="bt-acts">
        <button className="btn" onClick={onSpot}>
          ◎ {spot === id ? 'Stop showing' : 'Show'} {id === me ? 'your' : `${w.name}’s`} properties
        </button>
        {playing && id !== me && !p.bankrupt && v.phase !== 'over' && (
          <button className="btn btn-primary" onClick={onTrade}>
            ⇄ Trade with {w.name}
          </button>
        )}
        {inc > 0 && (
          <button className="btn" onClick={onOffers}>
            View {inc} offer{inc > 1 ? 's' : ''} from {w.name}
          </button>
        )}
        <button className="btn btn-ghost" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  );
}

export function PickPartner({ v, me, who, onPick, onClose }: { v: BView; me: string; who: WhoFn; onPick: (id: string) => void; onClose: () => void }) {
  const others = v.players.filter((p) => p.id !== me && !p.bankrupt);
  return (
    <Modal onClose={onClose} label="Trade with…" className="psheet">
      <div className="bt-ph">
        <b>Trade with…</b>
      </div>
      <div className="bt-acts">
        {others.map((p) => (
          <button key={p.id} type="button" className="bt-pickrow" onClick={() => onPick(p.id)}>
            <Token who={who(p.id)} size="sm" />
            <span>{who(p.id).name}</span>
            <Cash value={p.cash} />
          </button>
        ))}
        <button className="btn btn-ghost" onClick={onClose}>
          Cancel
        </button>
      </div>
    </Modal>
  );
}

/** The final standings: a podium by net worth (bankrupt players last). */
export function Standings({ v, me, who, onClose, hostRef }: { v: BView; me: string; who: WhoFn; onClose: () => void; hostRef: (el: HTMLDivElement | null) => void }) {
  const ranked = [...v.players].sort((a, b) => Number(a.bankrupt) - Number(b.bankrupt) || (v.worth[b.id] ?? 0) - (v.worth[a.id] ?? 0));
  const top = ranked[0];
  const max = Math.max(1, ...ranked.map((p) => v.worth[p.id] ?? 0));
  const order = ranked.length > 1 ? [ranked[1], ranked[0], ...ranked.slice(2)] : ranked;
  const [grown, setGrown] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setGrown(true), 60);
    return () => clearTimeout(t);
  }, []);
  const why = v.ended === 'last' ? 'Last tycoon standing' : v.ended === 'limit' ? (v.opts.limitRounds ? `${v.opts.limitRounds} rounds played · the richest player takes the town` : 'Time’s up · the richest player takes the town') : 'Game over';
  return (
    <div className="bt-final" ref={hostRef}>
      <div className="bt-card bt-final-card" role="dialog" aria-label="Final standings">
        <h2>{top && !top.bankrupt ? `🏆 ${top.id === me ? 'You win' : `${who(top.id).name} wins`}` : 'Game over'}</h2>
        <div className="sub">{why}</div>
        <div className="bt-podium">
          {order.map((p) => {
            const place = ranked.indexOf(p);
            const w = v.worth[p.id] ?? 0;
            const h = p.bankrupt ? 26 : 30 + (w / max) * 34; // tall enough for the medal and the amount
            return (
              <div key={p.id} className={`col${p.bankrupt ? ' out' : ''}`} style={{ ['--pc' as string]: who(p.id).color }}>
                <Token who={who(p.id)} size="md" />
                <span className="nm2">{p.id === me ? 'You' : who(p.id).name}</span>
                <div className="bar" style={{ height: grown ? `${h}%` : 0 }}>
                  <span className="place">{['🥇', '🥈', '🥉'][place] ?? ''}</span>
                  {p.bankrupt ? 'out' : $(w)}
                </div>
              </div>
            );
          })}
        </div>
        <div className="bt-btns">
          <button className="btn" onClick={onClose}>
            See the board
          </button>
        </div>
      </div>
    </div>
  );
}

export const JAIL_TEXT = (tries: number) => `You’re in the Lock-up (try ${tries} of 3)`;
export { JAIL_FINE };
