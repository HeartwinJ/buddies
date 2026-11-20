import { useState } from 'react';
import { createRoom, getName, setName } from '../net.ts';
import { navigate, toast } from '../ui.ts';
import { GAME_METAS } from '../../../shared/games/registry.ts';
import { LIMITS } from '../../../shared/protocol.ts';

export function Home() {
  const [name, setNameState] = useState(getName());
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);

  const create = async () => {
    if (!name.trim()) return toast('Pick a nickname first');
    setName(name);
    setBusy(true);
    const r = await createRoom();
    setBusy(false);
    if (!r.ok) return toast(r.error);
    navigate(`/r/${r.code}`);
  };

  const join = (e: React.FormEvent) => {
    e.preventDefault();
    const c = code.trim().toUpperCase();
    if (c.length !== 4) return toast('Room codes are 4 characters');
    if (name.trim()) setName(name);
    navigate(`/r/${c}`);
  };

  return (
    <main className="home">
      <header className="home-hero">
        <div className="logo" aria-hidden>
          🎲
        </div>
        <h1>Buddies</h1>
        <p className="muted">Little games for you and your people. No accounts — make a room, share the link, play.</p>
      </header>

      <section className="card home-card">
        <label className="field">
          <span>Your nickname</span>
          <input
            value={name}
            maxLength={LIMITS.nameLength}
            placeholder="e.g. Sam"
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
            onChange={(e) => setCode(e.target.value.toUpperCase())}
          />
          <button className="btn" type="submit">
            Join
          </button>
        </form>
      </section>

      <section className="home-games">
        <h2>Games</h2>
        <div className="game-chips">
          {GAME_METAS.map((g) => (
            <span key={g.id} className="chip">
              {g.icon} {g.name}
            </span>
          ))}
        </div>
      </section>
    </main>
  );
}
