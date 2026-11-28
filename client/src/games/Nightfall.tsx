import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  NONE,
  ROLE_INFO,
  WHISPER_MAX,
  composition,
  specialsFrom,
  type Composition,
  type NfPlayerView,
  type NfView,
  type Role,
} from '../../../shared/games/nightfall.ts';
import type { GameComponent, GameProps, LobbyExtrasProps } from './types.ts';
import { useCountdown, useMoveSound, useTurnAlert } from './common.tsx';
import { play } from '../sound.ts';
import './nightfall.css';

type Props = GameProps<NfView>;
type NameOf = (id: string) => string;

const PEEK_MS = 4000;
const ROLE_ORDER: Role[] = ['shade', 'villager', 'stargazer', 'warden', 'trickster'];

const PHASE_TITLE: Record<NfView['phase'], string> = {
  roles: 'Your role',
  night: 'Night falls',
  day: 'Day: discuss',
  vote: 'Day: vote',
  verdict: 'The verdict',
  over: 'Game over',
};

function CompChips({ comp }: { comp: Composition }) {
  return (
    <span className="nf-comp" aria-label="Roles in this game">
      {ROLE_ORDER.filter((r) => comp[r] > 0).map((r) => (
        <span key={r} className={`nf-comp-chip team-${ROLE_INFO[r].team}`} title={ROLE_INFO[r].name}>
          <span aria-hidden>{ROLE_INFO[r].icon}</span> {comp[r]} {ROLE_INFO[r].name}
          {comp[r] > 1 ? 's' : ''}
        </span>
      ))}
    </span>
  );
}

function NightfallGame({ view: v, room, me, send, nameOf }: Props) {
  const ms = useCountdown(v.deadline);
  const secs = ms == null ? null : Math.ceil(ms / 1000);
  const isHost = room.hostId === me;
  const colorOf = (id: string) => room.players.find((p) => p.id === id)?.color ?? 'var(--muted)';
  const night = v.phase === 'night';
  const needsNightAction = night && v.alive && (v.myRole === 'shade' || v.myRole === 'stargazer' || v.myRole === 'warden') && !v.myPick;
  const needsVote = v.phase === 'vote' && v.alive && !v.myVote;
  useTurnAlert(needsNightAction || needsVote);
  useMoveSound(`${v.phase}:${v.day}`, v.phase === 'night' ? 'turn' : v.phase === 'verdict' || v.phase === 'day' ? 'capture' : v.phase === 'over' ? null : 'move');

  const pct = ms != null && v.phaseMs > 0 ? Math.max(0, Math.min(100, (ms / v.phaseMs) * 100)) : 0;
  const urgent = secs != null && secs <= 5 && (v.phase === 'vote' || v.phase === 'night');
  const label = (s: number) => (s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${s}s`);

  return (
    <div className={`nf ${night ? 'is-night' : ''} phase-${v.phase}`}>
      {night && <div className="nf-sky" aria-hidden />}
      <header className="nf-head card" aria-live="polite">
        <span className="nf-day">{v.day === 0 ? 'Prologue' : `${night ? 'Night' : 'Day'} ${v.day}`}</span>
        <div className="nf-phase">
          <strong>{PHASE_TITLE[v.phase]}</strong>
          <CompChips comp={v.comp} />
        </div>
        {secs != null && v.phase !== 'over' && (
          <span className={`nf-clock ${urgent ? 'urgent' : ''}`} role="timer" aria-label={`${secs} seconds left`}>
            {label(secs)}
          </span>
        )}
        {v.deadline != null && v.phase !== 'over' && (
          <span className="nf-bar" aria-hidden>
            <span style={{ width: `${pct}%` }} />
          </span>
        )}
      </header>

      {v.phase === 'over' && <Ending v={v} nameOf={nameOf} me={me} />}

      <div className="nf-grid">
        <div className="nf-side">
          {v.seated && <RoleCard v={v} nameOf={nameOf} />}
          {!v.seated && (
            <section className="nf-panel card">
              <p className="muted">You’re watching. Roles stay secret until they’re revealed.</p>
            </section>
          )}
          <Panel v={v} me={me} isHost={isHost} send={send} nameOf={nameOf} colorOf={colorOf} />
        </div>
        <div className="nf-main">
          <Roster v={v} me={me} nameOf={nameOf} colorOf={colorOf} />
          {v.log.length > 0 && <Chronicle v={v} nameOf={nameOf} />}
        </div>
      </div>
    </div>
  );
}

// ---------- role card ----------

function RoleCard({ v, nameOf }: { v: NfView; nameOf: NameOf }) {
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const role = v.myRole!;
  const info = ROLE_INFO[role];
  const show = open || v.phase === 'over';
  const toggle = () => {
    clearTimeout(timer.current);
    if (open) return setOpen(false);
    play('click');
    setOpen(true);
    timer.current = setTimeout(() => setOpen(false), PEEK_MS);
  };
  return (
    <section className={`nf-role card ${show ? 'open' : ''} ${!v.alive ? 'fallen' : ''}`}>
      <button className="nf-role-btn" onClick={toggle} aria-pressed={show} aria-label={show ? 'Hide your role' : 'Peek at your role'}>
        <span className="nf-role-inner">
          <span className="nf-role-back">
            <span className="nf-moon" aria-hidden>
              🌘
            </span>
            <strong>Tap to peek</strong>
            <span className="muted small">Make sure nobody is looking</span>
          </span>
          <span className={`nf-role-front team-${info.team}`}>
            <span className="nf-role-icon" aria-hidden>
              {info.icon}
            </span>
            <span className="nf-label">You are the</span>
            <strong className="nf-role-name">{info.name}</strong>
            <span className="nf-role-blurb">{info.blurb}</span>
            {v.mates.length > 0 && (
              <span className="nf-mates">
                Fellow Shades: <b>{v.mates.map(nameOf).join(', ')}</b>
              </span>
            )}
            {v.visions && v.visions.length > 0 && (
              <span className="nf-mates">
                Your visions:{' '}
                {v.visions.map((x) => (
                  <b key={x.night} className={x.shade ? 'nf-v-bad' : 'nf-v-good'}>
                    {nameOf(x.target)} {x.shade ? '🌑' : '✨'}{' '}
                  </b>
                ))}
              </span>
            )}
          </span>
        </span>
      </button>
      {!v.alive && v.phase !== 'over' && <p className="nf-fallen-note">You have fallen. Watch quietly — no hints for the living!</p>}
    </section>
  );
}

// ---------- action panel ----------

function Panel({
  v,
  me,
  isHost,
  send,
  nameOf,
  colorOf,
}: {
  v: NfView;
  me: string;
  isHost: boolean;
  send: Props['send'];
  nameOf: NameOf;
  colorOf: (id: string) => string;
}) {
  const ready = v.ready.includes(me);
  const living = v.players.filter((p) => p.alive);
  const readyRow = (label: string, skipLabel: string, total: number, canReady: boolean) => (
    <div className="nf-row">
      {canReady && (
        <button className={`btn ${ready ? '' : 'btn-primary'}`} onClick={() => send({ type: 'ready', ready: !ready })} aria-pressed={ready}>
          {ready ? '✓ Ready' : label}
        </button>
      )}
      {isHost && (
        <button className="btn btn-ghost" onClick={() => send({ type: 'skip' })}>
          {skipLabel}
        </button>
      )}
      <span className="muted small nf-count">
        {v.ready.length}/{total} ready
      </span>
    </div>
  );

  if (v.phase === 'roles') {
    const present = v.players.filter((p) => p.cause !== 'left').length;
    return (
      <section className="nf-panel card">
        <p>Peek at your role card, then get ready. When night falls, the Shades choose their prey.</p>
        {readyRow('I’m ready', 'Begin the night', present, v.seated)}
      </section>
    );
  }

  if (v.phase === 'night') return <NightPanel v={v} me={me} send={send} nameOf={nameOf} colorOf={colorOf} />;

  if (v.phase === 'day') {
    return (
      <section className="nf-panel card">
        <Dawn v={v} nameOf={nameOf} />
        <p className="muted small">Discuss in the room chat. Who’s acting strangely? When the timer ends, the village votes.</p>
        {readyRow('Ready to vote', 'Start the vote', living.length, v.alive)}
      </section>
    );
  }

  if (v.phase === 'vote') {
    return (
      <section className={`nf-panel card ${v.alive && !v.myVote ? 'act' : ''}`}>
        <p>
          <strong>Who should be banished?</strong>{' '}
          <span className="muted small">
            {v.voted.length}/{living.length} voted · most votes is banished, a tie spares everyone
          </span>
        </p>
        {v.alive ? (
          <div className="nf-picks" role="group" aria-label="Vote to banish">
            {living
              .filter((p) => p.id !== me)
              .map((p) => (
                <PickButton key={p.id} id={p.id} sel={v.myVote === p.id} done={v.voted.includes(p.id)} nameOf={nameOf} colorOf={colorOf} onPick={() => send({ type: 'vote', target: p.id })} />
              ))}
            <button className={`nf-pick none ${v.myVote === NONE ? 'sel' : ''}`} aria-pressed={v.myVote === NONE} onClick={() => send({ type: 'vote', target: NONE })}>
              🕊️ Spare everyone
            </button>
          </div>
        ) : (
          <p className="muted">The living are voting…</p>
        )}
      </section>
    );
  }

  if (v.phase === 'verdict') {
    return (
      <section className="nf-panel card">
        <VerdictView v={v} nameOf={nameOf} colorOf={colorOf} />
        {isHost && (
          <div className="nf-row">
            <button className="btn btn-ghost" onClick={() => send({ type: 'skip' })}>
              Bring on the night
            </button>
          </div>
        )}
      </section>
    );
  }

  // over
  return v.verdict && v.verdict.day === v.day ? (
    <section className="nf-panel card">
      <VerdictView v={v} nameOf={nameOf} colorOf={colorOf} />
    </section>
  ) : v.dawn ? (
    <section className="nf-panel card">
      <Dawn v={v} nameOf={nameOf} />
    </section>
  ) : null;
}

function PickButton({
  id,
  sel,
  done,
  nameOf,
  colorOf,
  onPick,
  disabled,
  note,
}: {
  id: string;
  sel: boolean;
  done?: boolean;
  nameOf: NameOf;
  colorOf: (id: string) => string;
  onPick: () => void;
  disabled?: boolean;
  note?: string;
}) {
  return (
    <button
      className={`nf-pick ${sel ? 'sel' : ''}`}
      style={{ ['--pc' as string]: colorOf(id) }}
      aria-pressed={sel}
      disabled={disabled}
      onClick={() => {
        if (sel) return;
        play('click');
        onPick();
      }}
    >
      <span className="nf-dot" />
      <span className="nf-pick-name">{nameOf(id)}</span>
      {note && <span className="nf-pick-note">{note}</span>}
      {done && (
        <span className="nf-tick" title="Has voted">
          ✓
        </span>
      )}
    </button>
  );
}

function NightPanel({ v, me, send, nameOf, colorOf }: { v: NfView; me: string; send: Props['send']; nameOf: NameOf; colorOf: (id: string) => string }) {
  const living = v.players.filter((p) => p.alive);
  if (!v.alive || !v.myRole || v.myRole === 'villager' || v.myRole === 'trickster') {
    return (
      <section className="nf-panel card nf-sleep">
        <span className="nf-zz" aria-hidden>
          💤
        </span>
        <p>{v.alive ? 'Hollowmere sleeps. Keep your eyes closed and hope for morning…' : 'The night passes over you.'}</p>
      </section>
    );
  }
  if (v.myRole === 'shade') {
    const votes = v.shadeVotes ?? {};
    const byTarget: Record<string, string[]> = {};
    for (const [sh, t] of Object.entries(votes)) (byTarget[t] ??= []).push(sh);
    const prey = living.filter((p) => p.id !== me && !v.mates.includes(p.id));
    return (
      <section className={`nf-panel card nf-hunt ${v.myPick ? '' : 'act'}`}>
        <p>
          <strong>Choose your prey.</strong>{' '}
          <span className="muted small">{v.mates.some((m) => living.some((p) => p.id === m)) ? 'A majority of living Shades must agree.' : 'You hunt alone.'}</span>
        </p>
        <div className="nf-picks" role="group" aria-label="Choose a target">
          {prey.map((p) => (
            <PickButton
              key={p.id}
              id={p.id}
              sel={v.myPick === p.id}
              nameOf={nameOf}
              colorOf={colorOf}
              onPick={() => send({ type: 'target', target: p.id })}
              note={byTarget[p.id]?.filter((x) => x !== me).length ? `🌑 ${byTarget[p.id].filter((x) => x !== me).map(nameOf).join(', ')}` : undefined}
            />
          ))}
        </div>
        <Whispers v={v} me={me} send={send} nameOf={nameOf} colorOf={colorOf} />
      </section>
    );
  }
  if (v.myRole === 'stargazer') {
    const tonight = v.visions?.find((x) => x.night === v.day);
    return (
      <section className={`nf-panel card ${tonight ? '' : 'act'}`}>
        {tonight ? (
          <div className={`nf-vision ${tonight.shade ? 'bad' : 'good'}`}>
            <span className="nf-label">The stars reveal</span>
            <strong>
              {nameOf(tonight.target)} {tonight.shade ? 'is a Shade! 🌑' : 'is not a Shade ✨'}
            </strong>
          </div>
        ) : (
          <>
            <p>
              <strong>Read the stars over one player.</strong> <span className="muted small">You’ll learn whether they’re a Shade.</span>
            </p>
            <div className="nf-picks" role="group" aria-label="Choose a player to read">
              {living
                .filter((p) => p.id !== me)
                .map((p) => {
                  const known = v.visions?.find((x) => x.target === p.id);
                  return (
                    <PickButton key={p.id} id={p.id} sel={false} nameOf={nameOf} colorOf={colorOf} note={known ? (known.shade ? 'Shade' : 'clear') : undefined} onPick={() => send({ type: 'peek', target: p.id })} />
                  );
                })}
            </div>
          </>
        )}
        {v.visions && v.visions.length > 0 && (
          <ul className="nf-visions">
            {v.visions.map((x) => (
              <li key={x.night}>
                Night {x.night}: <b>{nameOf(x.target)}</b> — {x.shade ? 'Shade' : 'not a Shade'}
              </li>
            ))}
          </ul>
        )}
      </section>
    );
  }
  // warden
  return (
    <section className={`nf-panel card ${v.myPick ? '' : 'act'}`}>
      <p>
        <strong>Shield one player tonight.</strong>{' '}
        <span className="muted small">{v.myPick ? `You’re guarding ${v.myPick === me ? 'yourself' : nameOf(v.myPick)}. You can change your mind.` : 'You may shield yourself.'}</span>
      </p>
      <div className="nf-picks" role="group" aria-label="Choose a player to shield">
        {living.map((p) => (
          <PickButton
            key={p.id}
            id={p.id}
            sel={v.myPick === p.id}
            disabled={v.wardLast === p.id}
            note={v.wardLast === p.id ? 'last night' : p.id === me ? 'you' : undefined}
            nameOf={nameOf}
            colorOf={colorOf}
            onPick={() => send({ type: 'shield', target: p.id })}
          />
        ))}
      </div>
    </section>
  );
}

function Whispers({ v, me, send, nameOf, colorOf }: { v: NfView; me: string; send: Props['send']; nameOf: NameOf; colorOf: (id: string) => string }) {
  const [text, setText] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const n = v.whispers?.length ?? 0;
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [n]);
  if (!v.mates.length) return null;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    const r = await send({ type: 'whisper', text });
    if (r.ok) setText('');
  };
  return (
    <div className="nf-whispers">
      <span className="nf-label">Shade whispers · only Shades can see this</span>
      <div className="nf-wlist" ref={list}>
        {n === 0 && <span className="muted small">No whispers yet.</span>}
        {v.whispers?.map((w, i) => (
          <div key={i} className={`nf-w ${w.from === me ? 'mine' : ''}`}>
            <b style={{ color: colorOf(w.from) }}>{nameOf(w.from)}</b> {w.text}
          </div>
        ))}
      </div>
      <form className="nf-row" onSubmit={submit}>
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={WHISPER_MAX} placeholder="Whisper to your fellow Shades" aria-label="Whisper to your fellow Shades" autoComplete="off" />
        <button className="btn" disabled={!text.trim()}>
          Send
        </button>
      </form>
    </div>
  );
}

// ---------- announcements ----------

function Dawn({ v, nameOf }: { v: NfView; nameOf: NameOf }) {
  if (!v.dawn) return null;
  const taken = v.dawn.taken;
  const role = taken ? v.players.find((p) => p.id === taken)?.role : null;
  return (
    <div className={`nf-dawn ${taken ? 'grim' : 'calm'}`}>
      <span className="nf-label">Dawn, after night {v.dawn.night}</span>
      {taken ? (
        <strong className="nf-headline">
          {nameOf(taken)} was taken in the night{role ? ` — they were the ${ROLE_INFO[role].name}` : ''}.
        </strong>
      ) : (
        <strong className="nf-headline">The night passed quietly. Everyone woke up.</strong>
      )}
    </div>
  );
}

function VerdictView({ v, nameOf, colorOf }: { v: NfView; nameOf: NameOf; colorOf: (id: string) => string }) {
  const vd = v.verdict;
  if (!vd) return null;
  const by: Record<string, string[]> = {};
  for (const [voter, t] of Object.entries(vd.votes)) (by[t] ??= []).push(voter);
  const rows = Object.entries(by).sort((a, b) => b[1].length - a[1].length);
  const max = Math.max(1, ...rows.map((r) => r[1].length));
  const role = vd.banished ? v.players.find((p) => p.id === vd.banished)?.role : null;
  return (
    <div className="nf-verdict">
      <span className="nf-label">The village has spoken</span>
      <strong className="nf-headline">
        {vd.banished
          ? `${nameOf(vd.banished)} is banished${role ? ` — the ${ROLE_INFO[role].name}` : ''}.`
          : !rows.length
            ? 'Nobody voted. Nobody is banished.'
            : rows[0][0] === NONE && (rows.length === 1 || rows[1][1].length < rows[0][1].length)
              ? 'The village chose mercy: nobody is banished.'
              : 'A tie: nobody is banished.'}
      </strong>
      {rows.length > 0 && (
        <div className="nf-tally">
          {rows.map(([t, voters], i) => (
            <div key={t} className={`nf-tally-row ${t === vd.banished ? 'top' : ''}`} style={{ ['--pc' as string]: t === NONE ? 'var(--text-3)' : colorOf(t), ['--w' as string]: `${(voters.length / max) * 100}%`, ['--i' as string]: i }}>
              <span className="nf-tally-name">{t === NONE ? '🕊️ Spare' : nameOf(t)}</span>
              <span className="nf-tally-bar">
                <span />
              </span>
              <span className="nf-tally-n">{voters.length}</span>
              <span className="nf-tally-who">{voters.map(nameOf).join(', ')}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Ending({ v, nameOf, me }: { v: NfView; nameOf: NameOf; me: string }) {
  const title =
    v.winner === 'shades' ? 'The Shades win' : v.winner === 'village' ? 'The village wins' : v.winner === 'trickster' ? 'The Trickster wins' : 'Game over';
  const sub =
    v.winner === 'shades'
      ? 'Darkness swallows Hollowmere.'
      : v.winner === 'village'
        ? 'The last Shade is gone. Morning comes at last.'
        : v.winner === 'trickster'
          ? 'Banished… exactly as planned.'
          : '';
  const mine = v.myRole ? ROLE_INFO[v.myRole].team === v.winner : false;
  return (
    <section className={`nf-ending card win-${v.winner ?? 'none'}`}>
      <span className="nf-ending-icon" aria-hidden>
        {v.winner === 'shades' ? '🌑' : v.winner === 'trickster' ? '🃏' : '🌅'}
      </span>
      <div>
        <h3>{title}</h3>
        <p className="muted">
          {sub}
          {v.winNote ? ` (${v.winNote})` : ''}
          {v.myRole && v.players.find((p) => p.id === me)?.cause !== 'left' ? (mine ? ' You’re on the winning side!' : ' Better luck next time.') : ''}
        </p>
      </div>
    </section>
  );
}

// ---------- roster ----------

function Roster({ v, me, nameOf, colorOf }: { v: NfView; me: string; nameOf: NameOf; colorOf: (id: string) => string }) {
  const showReady = v.phase === 'roles' || v.phase === 'day';
  return (
    <section className="nf-roster card" aria-label="Villagers">
      <h3 className="nf-label">
        Hollowmere · {v.players.filter((p) => p.alive).length} of {v.players.length} standing
      </h3>
      <ul className="nf-people">
        {v.players.map((p) => (
          <Person key={p.id} p={p} me={me} v={v} nameOf={nameOf} color={colorOf(p.id)} ready={showReady && v.ready.includes(p.id)} />
        ))}
      </ul>
    </section>
  );
}

function Person({ p, me, v, nameOf, color, ready }: { p: NfPlayerView; me: string; v: NfView; nameOf: NameOf; color: string; ready: boolean }) {
  // Your own role stays on your (covered) card, not in the roster, so nobody can read it over your shoulder.
  const ownHidden = p.id === me && p.alive && v.phase !== 'over';
  const info = p.role && !ownHidden ? ROLE_INFO[p.role] : null;
  const mate = v.mates.includes(p.id);
  const cause = p.cause === 'night' ? 'taken' : p.cause === 'banished' ? 'banished' : p.cause === 'left' ? 'left' : null;
  return (
    <li className={`nf-person ${p.alive ? '' : 'dead'} ${p.id === me ? 'me' : ''}`} style={{ ['--pc' as string]: color }}>
      <span className="nf-avatar" aria-hidden>
        {p.alive ? nameOf(p.id).slice(0, 1).toUpperCase() : '✝'}
      </span>
      <span className="nf-person-text">
        <span className="nf-person-name">
          {nameOf(p.id)}
          {p.id === me && <span className="muted small"> (you)</span>}
        </span>
        <span className="nf-person-sub">
          {info ? (
            <span className={`nf-role-tag team-${info.team}`}>
              {info.icon} {info.name}
            </span>
          ) : mate ? (
            <span className="nf-role-tag team-shades">🌑 Shade</span>
          ) : null}
          {cause && <span className="nf-cause">{cause}{p.fellOn ? ` · day ${p.fellOn}` : ''}</span>}
          {ready && <span className="nf-ready">ready</span>}
          {v.phase === 'vote' && v.voted.includes(p.id) && <span className="nf-ready">voted</span>}
        </span>
      </span>
    </li>
  );
}

function Chronicle({ v, nameOf }: { v: NfView; nameOf: NameOf }) {
  const line = (k: NfView['log'][number]) => {
    const who = k.who ? nameOf(k.who) : '';
    switch (k.kind) {
      case 'taken':
        return `Night ${k.day}: ${who} was taken.`;
      case 'quiet':
        return `Night ${k.day}: a quiet night.`;
      case 'banished':
        return `Day ${k.day}: ${who} was banished.`;
      case 'spared':
        return `Day ${k.day}: nobody was banished.`;
      default:
        return `${who} left the village.`;
    }
  };
  return (
    <details className="nf-log card" open>
      <summary>Chronicle</summary>
      <ol>
        {[...v.log].reverse().map((k, i) => (
          <li key={v.log.length - i} className={`k-${k.kind}`}>
            {line(k)}
          </li>
        ))}
      </ol>
    </details>
  );
}

// ---------- lobby ----------

function NightfallLobby({ room }: LobbyExtrasProps) {
  const n = Math.min(12, Math.max(5, room.players.length));
  const comp = composition(n, specialsFrom(room.options));
  return (
    <div className="nf-lobby">
      <span className="nf-label">
        With {n} player{n === 1 ? '' : 's'}
        {room.players.length < 5 ? ' (minimum)' : ''}
      </span>
      <CompChips comp={comp} />
    </div>
  );
}

export const Nightfall: GameComponent = Object.assign(NightfallGame, { LobbyExtras: NightfallLobby });
