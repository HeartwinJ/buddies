import { useEffect, useState } from 'react';
import { getName, joinRoom, leaveRoom, setName, useNet } from '../net.ts';
import { navigate, toast } from '../ui.ts';
import { LIMITS } from '../../../shared/protocol.ts';
import { Lobby } from '../components/Lobby.tsx';
import { Sidebar } from '../components/Sidebar.tsx';
import { GameView } from '../components/GameView.tsx';

export function RoomPage({ code }: { code: string }) {
  const [name, setNameState] = useState(getName());
  const [hasName, setHasName] = useState(!!getName());
  const [error, setError] = useState<string | null>(null);
  const [drawer, setDrawer] = useState(false);
  const { room, kicked, chat } = useNet();

  useEffect(() => {
    if (!hasName) return;
    if (room?.code === code) return;
    let cancelled = false;
    joinRoom(code).then((r) => {
      if (!cancelled && !r.ok) setError(r.error);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, hasName]);

  const [seenChat, setSeenChat] = useState(0);
  useEffect(() => {
    if (drawer) setSeenChat(chat.length);
  }, [drawer, chat.length]);
  const unread = drawer ? 0 : Math.max(0, chat.filter((m) => m.from).length - seenChat);

  if (kicked) {
    return (
      <Centered>
        <h2>You were removed from the room</h2>
        <button className="btn btn-primary" onClick={() => navigate('/')}>
          Home
        </button>
      </Centered>
    );
  }

  if (!hasName) {
    return (
      <Centered>
        <h2>Joining room {code}</h2>
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return toast('Pick a nickname first');
            setName(name);
            setHasName(true);
          }}
        >
          <label className="field">
            <span>Your nickname</span>
            <input autoFocus value={name} maxLength={LIMITS.nameLength} onChange={(e) => setNameState(e.target.value)} />
          </label>
          <button className="btn btn-primary btn-lg" type="submit">
            Join
          </button>
        </form>
      </Centered>
    );
  }

  if (error) {
    return (
      <Centered>
        <h2>{error}</h2>
        <p className="muted">The room may have expired. Rooms close after a while once everyone has left.</p>
        <button className="btn btn-primary" onClick={() => navigate('/')}>
          Home
        </button>
      </Centered>
    );
  }

  if (!room || room.code !== code) return <Centered>Joining…</Centered>;

  const leave = () => {
    leaveRoom();
    navigate('/');
  };

  return (
    <div className={`room ${drawer ? 'drawer-open' : ''}`}>
      <header className="topbar">
        <button className="brand" onClick={leave} title="Leave room">
          🎲 <span>Buddies</span>
        </button>
        <InviteButton code={code} />
        <div className="spacer" />
        <button className="btn btn-ghost drawer-toggle" onClick={() => setDrawer((d) => !d)} aria-label="Players and chat">
          💬 {unread > 0 && <span className="badge">{unread}</span>}
        </button>
        <button className="btn btn-ghost" onClick={leave}>
          Leave
        </button>
      </header>
      <main className="room-main">{room.status === 'lobby' ? <Lobby room={room} /> : <GameView room={room} />}</main>
      <Sidebar room={room} onClose={() => setDrawer(false)} />
    </div>
  );
}

function InviteButton({ code }: { code: string }) {
  const copy = async () => {
    const url = `${location.origin}/r/${code}`;
    try {
      if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ title: 'Join my Buddies room', url });
      else {
        await navigator.clipboard.writeText(url);
        toast('Invite link copied', 'info');
      }
    } catch {
      /* user cancelled share */
    }
  };
  return (
    <button className="room-code" onClick={copy} title="Copy invite link">
      <span className="muted">Room</span> <strong>{code}</strong> <span aria-hidden>🔗</span>
    </button>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <main className="centered">
      <div className="card centered-card">{children}</div>
    </main>
  );
}
