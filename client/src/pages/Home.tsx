import { useEffect, useState } from 'react';
import { createRoom, getLastRoom, getName, roomExists, setName } from '../net.ts';
import { navigate, playerCountLabel, toast } from '../ui.ts';
import { GAME_METAS } from '../../../shared/games/registry.ts';
import { LIMITS } from '../../../shared/protocol.ts';
import { ThemeToggle } from '../components/ThemeToggle.tsx';

export function Home() {
  const [name, setNameState] = useState(getName());
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [rejoin, setRejoin] = useState<string | null>(null);

  useEffect(() => {
    document.title = 'Buddies';
    const last = getLastRoom();
    if (!last) return;
    let cancelled = false;
    roomExists(last).then((ok) => {
      if (!cancelled && ok) setRejoin(last);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const create = async () => {
    if (!name.trim()) return toast('Pick a nickname first');
    setName(name);
    setBusy(true);
    const r = await createRoom();
    setBusy(false);
    if (!r.ok) return toast(r.error);
    navigate(`/r/${r.code}`);
  };

  const go = (c: string) => {
    if (name.trim()) setName(name);
    navigate(`/r/${c}`);
  };

  const join = (e: React.FormEvent) => {
    e.preventDefault();
    const c = code.trim().toUpperCase();
    if (c.length !== 4) return toast('Room codes are 4 characters');
    go(c);
  };

  return (
    <main className="home">
      <div className="home-top">
        <ThemeToggle variant="segmented" />
      </div>
      <header className="home-hero">
        <img className="logo" src="/favicon.svg" alt="" width={64} height={64} />
        <h1>Buddies</h1>
        <p className="muted">Little games for you and your people. No accounts — make a room, share the link, play.</p>
      </header>

      <section className="card home-card">
        {rejoin && (
          <button className="rejoin" onClick={() => go(rejoin)}>
            <span className="rejoin-text">
              <span className="muted small">Back to your last room?</span>
              <strong>
                Rejoin room <span className="code">{rejoin}</span>
              </strong>
            </span>
            <span className="rejoin-arrow" aria-hidden>
              →
            </span>
          </button>
        )}
        <label className="field">
          <span>Your nickname</span>
          <input
            value={name}
            maxLength={LIMITS.nameLength}
            placeholder="e.g. Sam"
            autoComplete="nickname"
            autoFocus={!name}
            onChange={(e) => setNameState(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && create()}
          />
        </label>
        <button className="btn btn-primary btn-lg" onClick={create} disabled={busy}>
          {busy ? 'Creating…' : 'Create a room'}
        </button>

        <div className="divider">
          <span>or join one</span>
        </div>

        <form className="join-row" onSubmit={join}>
          <input
            className="code-input"
            value={code}
            maxLength={4}
            placeholder="CODE"
            aria-label="Room code"
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
          />
          <button className="btn" type="submit">
            Join
          </button>
        </form>
      </section>

      <section className="home-games">
        <h2>Games</h2>
        <ul className="home-game-grid">
          {GAME_METAS.map((g) => (
            <li key={g.id} className="home-game" title={g.description}>
              <span className="home-game-icon" aria-hidden>
                {g.icon}
              </span>
              <span className="home-game-text">
                <span className="home-game-name">{g.name}</span>
                <span className="home-game-players">{playerCountLabel(g)}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
