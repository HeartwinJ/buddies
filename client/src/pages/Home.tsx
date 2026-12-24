import { useEffect, useState } from 'react';
import { Button, TextInput, UnstyledButton } from '@mantine/core';
import { IconArrowRight, IconDoorEnter, IconHistory } from '@tabler/icons-react';
import { createRoom, getLastRoom, getName, roomExists, setName } from '../net.ts';
import { useAccount } from '../account.ts';
import { navigate, playerCountLabel, toast } from '../ui.ts';
import { GAME_GROUPS, GAME_METAS } from '../../../shared/games/registry.ts';
import { LIMITS } from '../../../shared/protocol.ts';
import { Brand } from '../components/Brand.tsx';
import { AccountMenu } from '../components/account/AccountMenu.tsx';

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

  // Signing in fills an empty nickname (see account.ts).
  const { user } = useAccount();
  useEffect(() => {
    if (user) setNameState((typed) => typed || getName());
  }, [user]);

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
    <div className="page">
      <header className="appbar">
        <Brand />
        <AccountMenu />
      </header>
      <main className="home">
        <section className="hero">
          <div className="hero-main">
            <h1>Little games for you and your people.</h1>
            <p>No sign-up needed. Make a room, share the link, play.</p>
            <div className="hero-create">
              <TextInput
                label="Your nickname"
                size="md"
                value={name}
                maxLength={LIMITS.nameLength}
                placeholder="e.g. Sam"
                autoComplete="nickname"
                autoFocus={!name}
                onChange={(e) => setNameState(e.currentTarget.value)}
                onKeyDown={(e) => e.key === 'Enter' && create()}
              />
              <Button size="lg" onClick={create} loading={busy} className="hero-cta">
                Create a room
              </Button>
            </div>
          </div>

          <div className="hero-side">
            <h2>Join a room</h2>
            <form className="join-row" onSubmit={join}>
              <TextInput
                className="code-input"
                size="md"
                value={code}
                maxLength={4}
                placeholder="CODE"
                aria-label="Room code"
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => setCode(e.currentTarget.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
              />
              <Button type="submit" variant="default" size="md" leftSection={<IconDoorEnter size={18} />}>
                Join
              </Button>
            </form>
            <p className="hint">Got a link from a friend? Just open it.</p>
            {rejoin && (
              <UnstyledButton className="rejoin" onClick={() => go(rejoin)}>
                <span className="rejoin-icon" aria-hidden>
                  <IconHistory size={18} />
                </span>
                <span className="rejoin-text">
                  <span className="rejoin-kicker">Back to your last room?</span>
                  <strong>
                    Rejoin room <span className="code">{rejoin}</span>
                  </strong>
                </span>
                <span className="rejoin-open">
                  Open <IconArrowRight size={14} />
                </span>
              </UnstyledButton>
            )}
          </div>
        </section>

        <section className="home-games">
          <div className="sec-head">
            <h2>Games</h2>
            <span>{GAME_METAS.length} to choose from</span>
          </div>
          {GAME_GROUPS.map((gr) => (
            <div key={gr.id} className="home-group">
              <h3>{gr.label}</h3>
              <ul className="home-game-grid">
                {gr.games.map(({ meta: g }) => (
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
            </div>
          ))}
        </section>
      </main>
    </div>
  );
}
