import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { IconCheck, IconDiamond, IconHeart, IconHeartFilled, IconX } from '@tabler/icons-react';
import type { FuseView, Said } from '../../../../shared/games/shortfuse.ts';
import { actVolatile, onGameEvent, serverNow } from '../../net.ts';
import { useCountdown } from '../common.tsx';
import type { GameProps } from '../types.ts';
import { sfx } from './sfx.ts';
import { VoiceMark } from '../../components/call/VoiceMark.tsx';
import './shortfuse.css';

const TIER_NAMES = ['', 'common', 'uncommon', 'rare'] as const;
const MISS_TEXT: Record<string, string> = { unknown: 'Not on the list', used: 'Already said' };

/** How hot the fuse looks, 0–1, from how long it has been burning (the real length is hidden). */
export const heatAt = (ms: number) => Math.max(0, Math.min(1, ms / 22_000));
/** Seconds per pulse (and tick) at a given heat. */
export const pulseAt = (heat: number) => 1.1 - 0.8 * heat;

function useNow(on: boolean, every = 250) {
  const [now, setNow] = useState(() => serverNow());
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setNow(serverNow()), every);
    return () => clearInterval(t);
  }, [on, every]);
  return on ? now : serverNow();
}

function Chip({ a, mine, unique }: { a: Said; mine?: boolean; unique?: boolean }) {
  return (
    <span className={`sf-chip t${a.tier}${a.gem ? ' gem' : ''}${mine ? ' mine' : ''}`} title={a.gem ? 'The gem!' : TIER_NAMES[a.tier]}>
      {a.gem && <IconDiamond size={13} aria-hidden />}
      {a.text}
      {unique && <span className="sf-star" title="Nobody else found it">★</span>}
    </span>
  );
}

function Lives({ n, max }: { n: number; max: number }) {
  return (
    <span className="sf-lives" aria-label={`${n} ${n === 1 ? 'life' : 'lives'}`}>
      {Array.from({ length: max }, (_, i) => (i < n ? <IconHeartFilled key={i} size={14} /> : <IconHeart key={i} size={14} className="lost" />))}
    </span>
  );
}

/** The firecracker in the middle of the table: it swells and its spark flickers faster as the fuse burns. */
function Bomb({ heat, popping }: { heat: number; popping: boolean }) {
  return (
    <div className={`sf-bomb${popping ? ' popping' : ''}`} style={{ ['--pulse' as string]: `${pulseAt(heat)}s`, ['--heat' as string]: heat } as CSSProperties} aria-hidden>
      <svg viewBox="0 0 100 100">
        <defs>
          <radialGradient id="sf-body" cx="38%" cy="36%" r="70%">
            <stop offset="0%" stopColor="#f08a5d" />
            <stop offset="55%" stopColor="#c4552b" />
            <stop offset="100%" stopColor="#6e2a12" />
          </radialGradient>
        </defs>
        <path className="sf-wick" d="M62 30 C 70 18, 78 18, 82 10" fill="none" stroke="#c9b38a" strokeWidth="3.2" strokeLinecap="round" />
        <rect x="52" y="24" width="16" height="12" rx="3" fill="#3b3f4a" transform="rotate(28 60 30)" />
        <circle cx="48" cy="58" r="32" fill="url(#sf-body)" />
        <ellipse cx="37" cy="45" rx="9" ry="6" fill="#fff" opacity="0.25" />
        <g className="sf-spark">
          <circle cx="82" cy="10" r="5" fill="#ffd36e" />
          <circle cx="82" cy="10" r="9" fill="#ff9f43" opacity="0.45" />
        </g>
      </svg>
      {popping && (
        <div className="sf-burst">
          {Array.from({ length: 12 }, (_, i) => (
            <span key={i} style={{ ['--a' as string]: `${i * 30}deg` }} />
          ))}
        </div>
      )}
    </div>
  );
}

export default function ShortFuseGame({ view, room, me, send, nameOf }: GameProps<FuseView>) {
  const over = room.status === 'ended' || view.phase === 'over';
  const playing = view.players.includes(me);
  const left = useCountdown(over ? null : view.deadline);
  const colourOf = useMemo(() => {
    const m = new Map(room.players.map((p) => [p.id, p.color]));
    return (id: string) => m.get(id) ?? 'var(--accent)';
  }, [room.players]);

  const [text, setText] = useState('');
  const [note, setNote] = useState<{ key: number; text: string; bad: boolean } | null>(null);
  const [shake, setShake] = useState(false);
  const [typing, setTyping] = useState<{ p: string; text: string } | null>(null);
  const [flash, setFlash] = useState<{ key: number; p: string; text: string; tier: number; gem: boolean } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const fuse = view.mode === 'fuse';
  const myTurn = fuse && view.phase === 'play' && view.holder === me && !over;
  const diving = !fuse && view.phase === 'play' && playing && !over && !view.ready.includes(me);
  const canType = myTurn || diving;

  // Focus the box when it's your go; clear the holder's live text when the fuse moves on.
  useEffect(() => {
    if (canType) inputRef.current?.focus();
  }, [canType, view.holder]);
  useEffect(() => setTyping(null), [view.holder, view.phase]);
  // A new category: clear the box and play the sting.
  const catKey = `${view.catName}:${view.round}:${view.phase === 'intro'}`;
  const prevCat = useRef(catKey);
  useEffect(() => {
    if (prevCat.current === catKey) return;
    prevCat.current = catKey;
    if (view.phase === 'intro') {
      setText('');
      sfx.category();
    }
  }, [catKey, view.phase]);

  const showNote = (t: string, bad: boolean) => {
    setNote({ key: Date.now(), text: t, bad });
  };
  useEffect(() => {
    if (!shake) return;
    const t = setTimeout(() => setShake(false), 400);
    return () => clearTimeout(t);
  }, [shake]);
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 1800);
    return () => clearTimeout(t);
  }, [note]);

  useEffect(
    () =>
      onGameEvent((e: { t: string; p?: string; text?: string; why?: string; tier?: number; gem?: boolean; out?: boolean }) => {
        if (e.t === 'typing') setTyping({ p: e.p!, text: e.text! });
        else if (e.t === 'miss') {
          if (e.p === me) {
            sfx.miss();
            setShake(true);
            showNote(MISS_TEXT[e.why!] ?? 'Nope', true);
          } else setTyping({ p: e.p!, text: e.text! });
        } else if (e.t === 'hit') {
          if (e.gem) sfx.gem();
          else sfx.pass(e.tier);
          if (e.p === me) {
            setText('');
            if (e.gem) showNote(fuse ? 'The gem! +1 life' : `The gem! +${(e.tier ?? 3) + 10}`, false);
            else if (!fuse) showNote(`${e.text} · +${e.tier}`, false);
          }
          if (fuse) setFlash({ key: Date.now(), p: e.p!, text: e.text!, tier: e.tier!, gem: !!e.gem });
        } else if (e.t === 'pop') sfx.pop();
        else if (e.t === 'unlisted') {
          setText('');
          showNote('Not on the list — it goes to a vote', false);
        } else if (e.t === 'dup') {
          sfx.miss();
          setShake(true);
          showNote('You already have that', true);
        }
      }),
    [me, fuse],
  );

  // The fuse burning: heat from how long it has burned, a tick at the pulse rate.
  const burning = fuse && view.phase === 'play' && !over;
  const now = useNow(burning);
  const heat = burning ? heatAt(now - view.roundStart) : view.phase === 'pop' ? 1 : 0;
  const heatRef = useRef(heat);
  heatRef.current = heat;
  useEffect(() => {
    if (!burning) return;
    let t: ReturnType<typeof setTimeout>;
    const loop = () => {
      sfx.tick();
      t = setTimeout(loop, pulseAt(heatRef.current) * 1000);
    };
    t = setTimeout(loop, 400);
    return () => clearTimeout(t);
  }, [burning]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t || !canType) return;
    void send({ type: 'answer', text: t });
  };
  const onType = (v: string) => {
    setText(v);
    if (myTurn) actVolatile({ type: 'typing', text: v });
  };

  const secs = left == null ? null : Math.ceil(left / 1000);

  const input = (playing && !over && (fuse || view.phase === 'play')) ? (
    <form className={`sf-form${canType ? '' : ' idle'}`} onSubmit={submit}>
      <input
        ref={inputRef}
        className={`sf-input${shake ? ' shake' : ''}`}
        value={text}
        onChange={(e) => onType(e.target.value)}
        maxLength={40}
        disabled={!canType}
        placeholder={canType ? `Name ${/^[aeiou]/i.test(view.catName) ? 'an' : 'a'} answer…` : fuse ? `Waiting for ${view.holder ? nameOf(view.holder) : '…'}` : 'Done for this round'}
        aria-label="Your answer"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
      />
      <button className="btn btn-primary" type="submit" disabled={!canType || !text.trim()}>
        {fuse ? 'Pass' : 'Add'}
      </button>
    </form>
  ) : null;

  const noteEl = note && (
    <div key={note.key} className={`sf-note${note.bad ? ' bad' : ' good'}`} role="status">
      {note.text}
    </div>
  );

  const header = (
    <div className="sf-head">
      <div className={`sf-cat${view.phase === 'intro' ? ' intro' : ''}`} key={catKey}>
        <span className="sf-cat-label">{fuse ? 'Category' : `Round ${view.round} of ${view.rounds}`}</span>
        <span className="sf-cat-name">{view.catName}</span>
      </div>
      {!fuse && secs !== null && (view.phase === 'play' || view.phase === 'review') && (
        <span className={`sf-timer${secs <= 10 ? ' urgent' : ''}`} role="timer" aria-label={`${secs} seconds left`}>
          {secs}
        </span>
      )}
      {view.phase === 'intro' && secs !== null && <span className="sf-timer">{secs}</span>}
    </div>
  );

  if (fuse) {
    const seats = view.players;
    const n = seats.length;
    const angleOf = (p: string) => (seats.indexOf(p) / n) * 360 - 90;
    const pointAt = view.phase === 'pop' && view.popped ? view.popped.player : view.holder;
    const popping = view.phase === 'pop';
    return (
      <div className="sf fuse">
        {header}
        <div className="sf-arena" style={{ ['--n' as string]: n } as CSSProperties}>
          <div className="sf-ring" aria-hidden />
          {pointAt && seats.includes(pointAt) && (
            <div className="sf-pointer" style={{ transform: `rotate(${angleOf(pointAt)}deg)` }} aria-hidden>
              <span />
            </div>
          )}
          <Bomb heat={heat} popping={popping} />
          {seats.map((p) => {
            const a = angleOf(p);
            const out = view.lives[p] === 0;
            const holding = view.holder === p && view.phase !== 'pop' && !over;
            const shown = holding ? (p === me ? text : typing?.p === p ? typing.text : '') : '';
            return (
              <div
                key={p}
                className={`sf-seat${holding ? ' holding' : ''}${out ? ' out' : ''}${popping && view.popped?.player === p ? ' popped' : ''}`}
                style={{ ['--a' as string]: `${a}deg`, ['--cc' as string]: colourOf(p) } as CSSProperties}
              >
                <div className="sf-seat-in" aria-label={`${nameOf(p)}${holding ? ', holding the fuse' : ''}${out ? ', out' : ''}`}>
                  <span className="sf-avatar">
                    {[...nameOf(p).trim()][0]?.toUpperCase() ?? '?'}
                    <VoiceMark id={p} />
                  </span>
                  <span className="sf-name">
                    {nameOf(p)}
                    {p === me && <span className="sf-you"> (you)</span>}
                  </span>
                  <Lives n={view.lives[p] ?? 0} max={view.maxLives} />
                  {holding && <span className="sf-typing">{shown || '…'}</span>}
                </div>
              </div>
            );
          })}
          {flash && view.phase === 'play' && (
            <div key={flash.key} className={`sf-flash t${flash.tier}${flash.gem ? ' gem' : ''}`} aria-hidden>
              {flash.gem && '💎 '}
              {flash.text}
            </div>
          )}
          {popping && view.popped && (
            <div className="sf-popcard" role="status">
              <strong>{view.popped.player === me ? 'You popped!' : `${nameOf(view.popped.player)} popped!`}</strong>
              {view.lives[view.popped.player] === 0 && <span>{view.popped.player === me ? 'You’re out' : 'They’re out'}</span>}
              <span className="sf-gemline">
                <IconDiamond size={14} />
                <span>
                  The gem was <b>{view.popped.gem}</b>
                </span>
              </span>
            </div>
          )}
        </div>
        <div className="sf-bottom">
          {noteEl}
          {input}
          {view.said.length > 0 && (
            <div className="sf-said" aria-label="Said this round">
              {[...view.said].reverse().map((a) => (
                <Chip key={a.id} a={a} mine={a.by === me} />
              ))}
            </div>
          )}
          {over && (
            <div className="sf-final">
              {[...view.players]
                .sort((a, b) => (view.lives[b] ?? 0) - (view.lives[a] ?? 0) || view.outOrder.indexOf(b) - view.outOrder.indexOf(a))
                .map((p) => (
                  <span key={p} className="sf-final-row">
                    {nameOf(p)} · {view.answered[p] ?? 0} answer{view.answered[p] === 1 ? '' : 's'}
                  </span>
                ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  // ---------- Deep Dive ----------
  const mine = view.found[me] ?? [];
  const myUnlisted = view.unlisted[me] ?? [];
  const reviewing = view.phase === 'review';
  const results = view.phase === 'results' || view.phase === 'over';
  const finders = new Map<string, number>();
  if (results) for (const p of view.players) for (const a of view.found[p] ?? []) finders.set(a.text, (finders.get(a.text) ?? 0) + 1);
  const ranked = [...view.players].sort((a, b) => (view.scores[b] ?? 0) - (view.scores[a] ?? 0));

  return (
    <div className="sf dive">
      {header}
      <div className="sf-scores" role="list" aria-label="Scores">
        {ranked.map((p) => (
          <span key={p} role="listitem" className={`sf-score${view.ready.includes(p) ? ' ready' : ''}`} style={{ ['--cc' as string]: colourOf(p) } as CSSProperties}>
            <span className="sf-dot" />
            {nameOf(p)}
            {p === me && <span className="sf-you"> (you)</span>}
            <b>{view.scores[p] ?? 0}</b>
            {view.phase === 'play' && <span className="sf-count">{view.counts[p] ?? 0} found</span>}
            {results && view.roundPoints[p] !== undefined && <span className="sf-count">+{view.roundPoints[p]}</span>}
          </span>
        ))}
      </div>

      {view.phase === 'intro' && <div className="sf-wait">Get ready…</div>}

      {view.phase === 'play' && (
        <div className="sf-dive">
          {noteEl}
          {input}
          {playing && (
            <>
              <div className="sf-found" aria-label="Your answers">
                {[...mine].reverse().map((a) => (
                  <Chip key={a.id} a={a} mine />
                ))}
                {myUnlisted.map((u) => (
                  <span key={u.text} className="sf-chip unlisted" title="Not on the list: the others will vote">
                    {u.text}
                    {!view.ready.includes(me) && (
                      <button className="sf-x" aria-label={`Remove ${u.text}`} onClick={() => void send({ type: 'withdraw', text: u.text })}>
                        <IconX size={12} />
                      </button>
                    )}
                  </span>
                ))}
              </div>
              <div className="sf-dive-foot">
                <span className="sf-legend">
                  <span className="sf-chip t1">common +1</span>
                  <span className="sf-chip t2">uncommon +2</span>
                  <span className="sf-chip t3">rare +3</span>
                  <span className="sf-chip gem t3">
                    <IconDiamond size={13} /> gem +10
                  </span>
                </span>
                {!view.ready.includes(me) ? (
                  <button className="btn" onClick={() => void send({ type: 'ready' })}>
                    I’m done
                  </button>
                ) : (
                  <span className="sf-you">Waiting for the others…</span>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {reviewing && (
        <div className="sf-review">
          <p className="sf-sub">Not on the list. Should these count? A majority of the others has to agree.</p>
          {view.players.flatMap((owner) =>
            (view.unlisted[owner] ?? []).map((u) => {
              const own = owner === me;
              const yes = u.yes.includes(me);
              return (
                <div key={`${owner}:${u.text}`} className="sf-vote">
                  <span className="sf-vote-text">{u.text}</span>
                  <span className="sf-vote-by">{own ? 'yours' : nameOf(owner)}</span>
                  <span className="sf-vote-n">
                    {u.yes.length}/{view.players.length - 1}
                  </span>
                  {!own && playing && (
                    <button className={`btn btn-sm${yes ? ' btn-primary' : ''}`} aria-pressed={yes} onClick={() => void send({ type: 'vote', owner, text: u.text, yes: !yes })}>
                      <IconCheck size={14} /> Accept
                    </button>
                  )}
                </div>
              );
            }),
          )}
          {playing && !view.ready.includes(me) && (
            <button className="btn btn-primary" onClick={() => void send({ type: 'ready' })}>
              Done voting
            </button>
          )}
        </div>
      )}

      {results && (
        <div className="sf-results">
          {view.reveal && (
            <div className="sf-reveal">
              <span className="sf-gemline">
                <IconDiamond size={16} />
                <span>
                  The gem was <b>{view.reveal.gem}</b>
                </span>
              </span>
              {view.reveal.missed.length > 0 && (
                <span className="sf-missed">Rare ones nobody found: {view.reveal.missed.join(', ')}</span>
              )}
            </div>
          )}
          <div className="sf-columns">
            {ranked.map((p) => (
              <div key={p} className="sf-col" style={{ ['--cc' as string]: colourOf(p) } as CSSProperties}>
                <div className="sf-col-head">
                  {nameOf(p)} <b>+{view.roundPoints[p] ?? 0}</b>
                </div>
                <div className="sf-found">
                  {[...(view.found[p] ?? [])]
                    .sort((a, b) => Number(b.gem) - Number(a.gem) || b.tier - a.tier)
                    .map((a) => (
                      <Chip key={`${a.id}:${a.text}`} a={a} mine={p === me} unique={view.players.length > 1 && finders.get(a.text) === 1} />
                    ))}
                  {!(view.found[p] ?? []).length && <span className="sf-you">nothing this round</span>}
                </div>
              </div>
            ))}
          </div>
          {!over && secs !== null && <p className="sf-sub">Next round in {secs}…</p>}
        </div>
      )}
    </div>
  );
}
