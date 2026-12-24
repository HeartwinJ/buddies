import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { NONE, ROLE_INFO, WHISPER_MAX, type NfView, type Role } from '../../../../shared/games/nightfall.ts';
import type { GameProps } from '../types.ts';
import { canManage } from '../../../../shared/roles.ts';
import { useCountdown, useTurnAlert } from '../common.tsx';
import { serverNow } from '../../net.ts';
import { onAudioChange, play } from '../../sound.ts';
import { CompChips } from './CompChips.tsx';
import { scenesFor, type PhaseKey, type Scene } from './scenes.ts';
import { setAmbience, sfx, type AmbienceKind } from './sfx.ts';
import { Stage } from './Stage.tsx';
import { Campfire, Lamp, Square, type Line, type Token } from './Square.tsx';
import './nightfall.css';
import './stage.css';

type Props = GameProps<NfView>;
type NameOf = (id: string) => string;
type ColorOf = (id: string) => string;

const PEEK_MS = 4000;
const AMBIENCE_KEY = 'buddies.nf.ambience';

const PHASE_TITLE: Record<NfView['phase'], string> = {
  roles: 'Your role',
  night: 'Night falls',
  day: 'Talk it over',
  vote: 'Cast your vote',
  verdict: 'The village has spoken',
  over: 'Game over',
};

const ENDING: Record<string, { title: string; sub: string }> = {
  shades: { title: 'Hollowmere falls', sub: 'The Shades take the village.' },
  village: { title: 'The village prevails', sub: 'The last Shade has been driven out.' },
  trickster: { title: 'The Trickster wins', sub: 'Banished, exactly as planned.' },
};

function ambienceFor(phase: NfView['phase'], winner: NfView['winner']): AmbienceKind | null {
  if (phase === 'roles' || phase === 'night') return 'night';
  if (phase === 'day') return 'day';
  if (phase === 'vote' || phase === 'verdict') return 'vote';
  if (winner === 'village') return 'day';
  return winner ? 'night' : null;
}

function readAmbience() {
  try {
    return localStorage.getItem(AMBIENCE_KEY) !== '0';
  } catch {
    return true;
  }
}

/** The cutscene queue: what plays now, plus a key that changes for every scene. */
function useScenes(v: NfView, nameOf: NameOf) {
  const [queue, setQueue] = useState<Scene[]>(() => scenesFor(null, v, nameOf, serverNow()));
  const [key, setKey] = useState(0);
  const prev = useRef<PhaseKey>({ phase: v.phase, day: v.day });

  useEffect(() => {
    const p = prev.current;
    if (p.phase === v.phase && p.day === v.day) return;
    prev.current = { phase: v.phase, day: v.day };
    const next = scenesFor(p, v, nameOf, serverNow());
    if (next.length) {
      setQueue(next);
      setKey((k) => k + 1);
    }
    // Only a phase change starts scenes; the rest of the view is read from the same render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v.phase, v.day]);

  const scene = queue[0] ?? null;
  useEffect(() => {
    if (!scene) return;
    sfx.scene(scene.id);
    const t = setTimeout(() => {
      setQueue((q) => q.slice(1));
      setKey((k) => k + 1);
    }, scene.ms);
    return () => clearTimeout(t);
  }, [scene, key]);

  const skip = useCallback(() => setQueue([]), []);
  return { scene, key, skip };
}

export default function NightfallGame({ view: v, room, me, send, nameOf }: Props) {
  const isHost = canManage(room, me);
  const colorOf: ColorOf = (id) => room.players.find((p) => p.id === id)?.color ?? 'var(--muted)';
  const { scene, key: sceneKey, skip } = useScenes(v, nameOf);

  // Timer: the deadline includes the opening cutscene, the clock only shows the phase's own time.
  const left = useCountdown(v.deadline);
  const remaining = left == null ? null : Math.min(left, v.phaseMs);
  const progress = remaining == null || !v.phaseMs ? 0 : 1 - remaining / v.phaseMs;
  const secs = remaining == null ? null : Math.ceil(remaining / 1000);
  const urgent = !scene && secs != null && secs > 0 && secs <= 5 && (v.phase === 'vote' || v.phase === 'night');

  const needsNightAction = v.phase === 'night' && v.alive && !v.myPick && (v.myRole === 'shade' || v.myRole === 'warden' || (v.myRole === 'stargazer' && !v.visions?.some((x) => x.night === v.day)));
  const needsVote = v.phase === 'vote' && v.alive && !v.myVote;
  useTurnAlert(!scene && (needsNightAction || needsVote));

  // ---------- sound ----------
  const [ambience, setAmbiencePref] = useState(readAmbience);
  const toggleAmbience = () => {
    const next = !ambience;
    setAmbiencePref(next);
    try {
      localStorage.setItem(AMBIENCE_KEY, next ? '1' : '0');
    } catch {
      /* private mode */
    }
  };
  const ambKind = ambience ? ambienceFor(v.phase, v.winner) : null;
  useEffect(() => {
    const update = () => setAmbience(ambKind);
    update();
    return onAudioChange(update);
  }, [ambKind]);
  useEffect(() => () => setAmbience(null), []);

  useEffect(() => {
    if (urgent) sfx.heartbeat();
  }, [urgent, secs]);

  const readyCount = v.ready.length;
  const prevReady = useRef(readyCount);
  useEffect(() => {
    if (readyCount > prevReady.current) sfx.ready();
    prevReady.current = readyCount;
  }, [readyCount]);

  const tallyRows = v.verdict ? new Set(Object.values(v.verdict.votes)).size : 0;
  const showVerdict = v.phase === 'verdict' && !scene;
  useEffect(() => {
    if (showVerdict && tallyRows) sfx.tally(tallyRows, 0.9, 0.3);
  }, [showVerdict, tallyRows]);

  // ---------- picks ----------
  const pick = (id: string) => {
    if (v.phase === 'vote') {
      if (v.myVote === id) return;
      sfx.vote();
      void send({ type: 'vote', target: id });
      return;
    }
    if (v.phase !== 'night' || v.myPick === id) return;
    play('click');
    if (v.myRole === 'shade') void send({ type: 'target', target: id });
    else if (v.myRole === 'stargazer') void send({ type: 'peek', target: id });
    else if (v.myRole === 'warden') void send({ type: 'shield', target: id });
  };

  const living = v.players.filter((p) => p.alive);
  const picking = needsNightAction || (v.phase === 'night' && v.alive && !!v.myPick) || (v.phase === 'vote' && v.alive);
  const kicker = v.phase === 'over' ? 'Game over' : v.day === 0 ? 'Prologue' : `${v.phase === 'night' ? 'Night' : 'Day'} ${v.day}`;
  const title = v.phase === 'over' ? (ENDING[v.winner ?? '']?.title ?? 'Game over') : PHASE_TITLE[v.phase];

  return (
    <MotionConfig reducedMotion="user">
      <div className={`nf phase-${v.phase} ${scene ? 'in-scene' : ''}`}>
        <Stage
          v={v}
          scene={scene}
          sceneKey={sceneKey}
          onSkip={skip}
          colorOf={colorOf}
          kicker={kicker}
          title={title}
          chips={<CompChips comp={v.comp} />}
          remaining={remaining}
          progress={progress}
          urgent={urgent}
          ambience={ambience}
          onAmbience={toggleAmbience}
        />
        <AnimatePresence initial={false}>
          {!scene && (
            <motion.div
              key="grid"
              className={`nf-grid ${picking ? 'picking' : ''}`}
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, transition: { duration: 0.2 } }}
              transition={{ duration: 0.5, delay: 0.35 }}
            >
              <div className="nf-side">
                {v.seated ? (
                  <RoleCard v={v} nameOf={nameOf} />
                ) : (
                  <section className="nf-panel card">
                    <p className="muted">You’re watching. Roles stay secret until they’re revealed.</p>
                  </section>
                )}
                <Panel v={v} me={me} isHost={isHost} send={send} nameOf={nameOf} colorOf={colorOf} />
                {v.log.length > 0 && <Chronicle v={v} nameOf={nameOf} />}
              </div>
              <TownSquare v={v} me={me} nameOf={nameOf} colorOf={colorOf} onPick={pick} living={living.length} />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}

// ---------- the square ----------

function TownSquare({ v, me, nameOf, colorOf, onPick, living }: { v: NfView; me: string; nameOf: NameOf; colorOf: ColorOf; onPick: (id: string) => void; living: number }) {
  const over = v.phase === 'over';
  const night = v.phase === 'night';
  const voting = v.phase === 'vote' && v.alive;
  const tonight = v.visions?.find((x) => x.night === v.day);
  const byTarget: Record<string, string[]> = {};
  for (const [sh, t] of Object.entries(v.shadeVotes ?? {})) if (sh !== me) (byTarget[t] ??= []).push(sh);

  const tokens: Token[] = v.players.map((p) => {
    const name = nameOf(p.id);
    const mine = p.id === me;
    // Your own role stays on your covered card (not in the square) until the game is over.
    const role: Role | null = p.role && (!mine || over) ? p.role : v.mates.includes(p.id) ? 'shade' : null;
    const t: Token = { id: p.id, name, color: colorOf(p.id), alive: p.alive, me: mine, label: name };
    if (!p.alive) {
      if (role) t.face = ROLE_INFO[role].icon;
      const cause = p.cause === 'night' ? `taken · night ${p.fellOn}` : p.cause === 'banished' ? `banished · day ${p.fellOn}` : 'left';
      const short = p.cause === 'night' ? `🌙 night ${p.fellOn}` : p.cause === 'banished' ? `⚖️ day ${p.fellOn}` : 'left';
      t.tag = { text: cause, kind: 'dead', short };
      t.label = `${name}, ${cause}${role ? `, the ${ROLE_INFO[role].name}` : ''}`;
      return t;
    }
    if (role) t.badge = ROLE_INFO[role].icon;
    if (over && role) {
      const won = ROLE_INFO[role].team === v.winner;
      t.tag = { text: ROLE_INFO[role].name, kind: won ? 'win' : 'dead' };
    } else if ((v.phase === 'roles' || v.phase === 'day') && v.ready.includes(p.id)) {
      t.tag = { text: 'ready', kind: 'ready' };
    } else if (v.phase === 'vote') {
      t.lamp = v.voted.includes(p.id);
      if (voting && !mine) {
        t.pickable = true;
        t.label = `Vote to banish ${name}`;
      }
      if (v.myVote === p.id) {
        t.selected = true;
        t.tag = { text: 'your vote', kind: 'sel' };
      }
    } else if (v.phase === 'verdict' && v.verdict?.banished === p.id) {
      t.tag = { text: 'banished', kind: 'ban' };
    } else if (night && v.alive) {
      if (v.myRole === 'shade' && !mine && !v.mates.includes(p.id)) {
        t.pickable = true;
        t.label = `Take ${name} tonight`;
        if (byTarget[p.id]?.length) t.tag = { text: `🌑 ${byTarget[p.id].map(nameOf).join(', ')}`, kind: 'bad' };
      } else if (v.myRole === 'stargazer' && !mine) {
        const known = v.visions?.find((x) => x.target === p.id);
        if (known) t.tag = { text: known.shade ? 'Shade' : 'not a Shade', kind: known.shade ? 'bad' : 'good' };
        if (!tonight) {
          t.pickable = true;
          t.label = `Read the stars over ${name}`;
        }
      } else if (v.myRole === 'warden') {
        if (v.wardLast === p.id) {
          t.blocked = true;
          t.tag = { text: 'shielded last night', kind: 'dead' };
        } else {
          t.pickable = true;
          t.label = mine ? 'Shield yourself tonight' : `Shield ${name} tonight`;
        }
      }
      if (v.myPick === p.id) {
        t.selected = true;
        t.tag = { text: v.myRole === 'shade' ? 'your prey' : v.myRole === 'warden' ? 'shielded' : 'read', kind: 'sel' };
      }
    }
    return t;
  });

  const lines: Line[] =
    v.phase === 'verdict' && v.verdict
      ? Object.entries(v.verdict.votes).map(([from, to]) => ({ from, to: to === NONE ? null : to, color: colorOf(from) }))
      : [];

  const center = voting ? (
    <button type="button" className={`btn nf-spare ${v.myVote === NONE ? 'btn-primary' : ''}`} aria-pressed={v.myVote === NONE} onClick={() => onPick(NONE)}>
      Spare everyone
    </button>
  ) : (
    <Campfire />
  );

  return (
    <Square
      title={`Hollowmere · ${living} of ${v.players.length} standing`}
      tokens={tokens}
      bottom={v.seated ? me : undefined}
      onPick={onPick}
      center={center}
      lines={lines}
    />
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
            <strong>Tap to peek at your role</strong>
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
          </span>
        </span>
      </button>
      {!v.alive && v.phase !== 'over' && <p className="nf-fallen-note">You have fallen. Watch quietly — no hints for the living!</p>}
    </section>
  );
}

// ---------- panel ----------

function Panel({ v, me, isHost, send, nameOf, colorOf }: { v: NfView; me: string; isHost: boolean; send: Props['send']; nameOf: NameOf; colorOf: ColorOf }) {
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
        <button className="btn" onClick={() => send({ type: 'skip' })}>
          {skipLabel}
        </button>
      )}
      <span className="nf-count">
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
        <Dawn v={v} nameOf={nameOf} colorOf={colorOf} />
        <p className="muted">Talk it over on the call. Who’s been acting strangely? When the sun sets, the village votes.</p>
        {readyRow('Ready to vote', 'Start the vote', living.length, v.alive)}
      </section>
    );
  }

  if (v.phase === 'vote') {
    const t = v.myVote && v.myVote !== NONE ? v.myVote : null;
    return (
      <section className={`nf-panel card ${v.alive && !v.myVote ? 'act' : ''}`}>
        <h3 className="nf-ptitle">Who should be banished?</h3>
        {!v.alive ? (
          <p className="muted">The living are voting…</p>
        ) : v.myVote ? (
          <div className="nf-mine">
            <span className="nf-mini" style={{ ['--pc' as string]: t ? colorOf(t) : 'var(--surface-3)' }}>
              {t ? nameOf(t).slice(0, 1).toUpperCase() : '—'}
            </span>
            <div>
              <b>{t ? `You voted to banish ${nameOf(t)}` : 'You voted to spare everyone'}</b>
              <span>Tap someone else to change your mind.</span>
            </div>
          </div>
        ) : (
          <p className="muted">Tap a villager in the square to vote. Most votes is banished; a tie spares everyone.</p>
        )}
        <div className="nf-row">
          <span className="nf-lamps" aria-hidden>
            {living.map((p) => (
              <Lamp key={p.id} off={!v.voted.includes(p.id)} />
            ))}
          </span>
          <span className="nf-count">
            {v.voted.length}/{living.length} voted
          </span>
        </div>
      </section>
    );
  }

  if (v.phase === 'verdict') {
    return (
      <section className="nf-panel card">
        <VerdictView v={v} nameOf={nameOf} colorOf={colorOf} />
        {isHost && (
          <div className="nf-row">
            <button className="btn" onClick={() => send({ type: 'skip' })}>
              Bring on the night
            </button>
          </div>
        )}
      </section>
    );
  }

  // over
  const end = ENDING[v.winner ?? ''];
  const mine = v.myRole ? ROLE_INFO[v.myRole].team === v.winner : false;
  const left = v.players.find((p) => p.id === me)?.cause === 'left';
  return (
    <section className={`nf-panel card nf-ending win-${v.winner ?? 'none'}`}>
      <h3 className="nf-ptitle">{end?.title ?? 'Game over'}</h3>
      <p className="muted">
        {end?.sub ?? 'The game ended early.'}
        {v.winNote ? ` (${v.winNote})` : ''}
      </p>
      {v.myRole && !left && <p className={mine ? 'nf-won' : 'nf-lost'}>{mine ? 'You’re on the winning side!' : 'Better luck next time.'}</p>}
      {v.verdict && v.verdict.day === v.day && <VerdictView v={v} nameOf={nameOf} colorOf={colorOf} />}
    </section>
  );
}

function NightPanel({ v, me, send, nameOf, colorOf }: { v: NfView; me: string; send: Props['send']; nameOf: NameOf; colorOf: ColorOf }) {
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
    const living = v.players.filter((p) => p.alive);
    return (
      <section className={`nf-panel card nf-hunt ${v.myPick ? '' : 'act'}`}>
        <h3 className="nf-ptitle">Choose your prey</h3>
        <p className="muted">
          {v.myPick ? `You chose ${nameOf(v.myPick)}. Tap someone else to change.` : 'Tap a villager in the square.'}{' '}
          {v.mates.some((m) => living.some((p) => p.id === m)) ? 'A majority of living Shades must agree.' : 'You hunt alone.'}
        </p>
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
            <h3 className="nf-ptitle">Read the stars</h3>
            <p className="muted">Tap a player in the square to learn whether they’re a Shade.</p>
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
  return (
    <section className={`nf-panel card ${v.myPick ? '' : 'act'}`}>
      <h3 className="nf-ptitle">Shield one player</h3>
      <p className="muted">
        {v.myPick ? `You’re guarding ${v.myPick === me ? 'yourself' : nameOf(v.myPick)}. You can change your mind.` : 'Tap anyone in the square, yourself included. Not the same player two nights running.'}
      </p>
    </section>
  );
}

function Whispers({ v, me, send, nameOf, colorOf }: { v: NfView; me: string; send: Props['send']; nameOf: NameOf; colorOf: ColorOf }) {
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

function Dawn({ v, nameOf, colorOf }: { v: NfView; nameOf: NameOf; colorOf: ColorOf }) {
  if (!v.dawn) return null;
  const taken = v.dawn.taken;
  const role = taken ? v.players.find((p) => p.id === taken)?.role : null;
  return (
    <div className={`nf-dawn ${taken ? 'grim' : 'calm'}`}>
      <span className="nf-mini out" style={{ ['--pc' as string]: taken ? colorOf(taken) : 'var(--surface-3)' }} aria-hidden>
        {taken ? nameOf(taken).slice(0, 1).toUpperCase() : '☀'}
      </span>
      <div>
        <b>{taken ? `${nameOf(taken)} was taken in the night` : 'The village wakes untouched'}</b>
        <span>{taken ? (role ? `They were the ${ROLE_INFO[role].name}.` : 'Their lantern has gone out.') : 'No one was taken in the night.'}</span>
      </div>
    </div>
  );
}

function VerdictView({ v, nameOf, colorOf }: { v: NfView; nameOf: NameOf; colorOf: ColorOf }) {
  const vd = v.verdict;
  if (!vd) return null;
  const by: Record<string, string[]> = {};
  for (const [voter, t] of Object.entries(vd.votes)) (by[t] ??= []).push(voter);
  const rows = Object.entries(by).sort((a, b) => b[1].length - a[1].length);
  const max = Math.max(1, ...rows.map((r) => r[1].length));
  const role = vd.banished ? v.players.find((p) => p.id === vd.banished)?.role : null;
  const headline = vd.banished
    ? `${nameOf(vd.banished)} is banished`
    : !rows.length
      ? 'Nobody voted. Nobody is banished.'
      : rows[0][0] === NONE && (rows.length === 1 || rows[1][1].length < rows[0][1].length)
        ? 'The village chose mercy: nobody is banished.'
        : 'A tie: nobody is banished.';
  return (
    <div className="nf-verdict">
      <h3 className="nf-ptitle">{headline}</h3>
      {role && <span className={`nf-banned team-${ROLE_INFO[role].team}`}>{`${ROLE_INFO[role].icon} They were ${role === 'shade' ? 'a Shade' : `the ${ROLE_INFO[role].name}`}`}</span>}
      {rows.length > 0 && (
        <div className="nf-tally">
          {rows.map(([t, voters], i) => (
            <div
              key={t}
              className={`nf-tally-row ${t === vd.banished ? 'top' : ''}`}
              style={{ ['--pc' as string]: t === NONE ? 'var(--text-3)' : colorOf(t), ['--w' as string]: `${(voters.length / max) * 100}%`, ['--i' as string]: i }}
            >
              <span className="nf-tally-name">{t === NONE ? 'Spare' : nameOf(t)}</span>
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

function Chronicle({ v, nameOf }: { v: NfView; nameOf: NameOf }) {
  const line = (k: NfView['log'][number]) => {
    const who = k.who ? nameOf(k.who) : '';
    switch (k.kind) {
      case 'taken':
        return (
          <>
            Night {k.day}: <b>{who}</b> was taken.
          </>
        );
      case 'quiet':
        return <>Night {k.day}: a quiet night.</>;
      case 'banished':
        return (
          <>
            Day {k.day}: <b>{who}</b> was banished.
          </>
        );
      case 'spared':
        return <>Day {k.day}: nobody was banished.</>;
      default:
        return (
          <>
            <b>{who}</b> left the village.
          </>
        );
    }
  };
  return (
    <section className="nf-chron card" aria-label="Chronicle">
      <h3 className="nf-label">Chronicle</h3>
      <ol>
        {[...v.log].reverse().map((k, i) => (
          <li key={v.log.length - i} className={`k-${k.kind}`}>
            <span className={`nf-ic ${k.kind === 'taken' || k.kind === 'quiet' ? 'moon' : 'sun'}`} aria-hidden />
            <span>{line(k)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
