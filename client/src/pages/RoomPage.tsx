import { useEffect, useRef, useState } from 'react';
import { getName, joinRoom, leaveRoom, setName, useNet } from '../net.ts';
import { navigate, toast } from '../ui.ts';
import { LIMITS } from '../../../shared/protocol.ts';
import { Lobby } from '../components/Lobby.tsx';
import { Sidebar } from '../components/Sidebar.tsx';
import { GameView } from '../components/GameView.tsx';
import { ThemeToggle } from '../components/ThemeToggle.tsx';

export function RoomPage({ code }: { code: string }) {
  const [name, setNameState] = useState(getName());
  const [hasName, setHasName] = useState(!!getName());
  const [error, setError] = useState<string | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [focusPref, setFocusPref] = useState(false);
  const { room, kicked, chat } = useNet();
  const me = room?.you;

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

  // Unread chat badge on the drawer toggle: messages from others since the drawer was last open
  // (history received on joining counts as seen).
  const lastId = chat.length ? chat[chat.length - 1].id : 0;
  const [seenId, setSeenId] = useState(lastId);
  useEffect(() => {
    if (drawer || seenId === 0 || lastId < seenId) setSeenId(lastId);
  }, [drawer, lastId, seenId]);
  const fromOthers = (m: (typeof chat)[number]) => !!m.from && m.from !== me;
  const unread = drawer ? 0 : chat.filter((m) => m.id > seenId && fromOthers(m)).length;

  // Unread count in the tab title while the tab is hidden.
  const [hiddenUnread, setHiddenUnread] = useState(0);
  const titleSeen = useRef(lastId);
  useEffect(() => {
    const prev = titleSeen.current;
    titleSeen.current = lastId;
    if (lastId <= prev || !document.hidden) return;
    const n = chat.filter((m) => m.id > prev && fromOthers(m)).length;
    if (n) setHiddenUnread((u) => u + n);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastId]);
  useEffect(() => {
    const reset = () => {
      if (!document.hidden) setHiddenUnread(0);
    };
    document.addEventListener('visibilitychange', reset);
    window.addEventListener('focus', reset);
    return () => {
      document.removeEventListener('visibilitychange', reset);
      window.removeEventListener('focus', reset);
    };
  }, []);
  useEffect(() => {
    document.title = `${hiddenUnread ? `(${hiddenUnread}) ` : ''}Room ${code} · Buddies`;
  }, [hiddenUnread, code]);
  useEffect(
    () => () => {
      document.title = 'Buddies';
    },
    [],
  );

  // Drawer (narrow screens): lock page scroll, close on Escape.
  useEffect(() => {
    if (!drawer) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setDrawer(false);
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [drawer]);

  if (kicked) {
    return (
      <Centered>
        <h2>You were removed from the room</h2>
        <button className="btn btn-primary btn-lg" onClick={() => navigate('/')}>
          Home
        </button>
      </Centered>
    );
  }

  if (!hasName) {
    return (
      <Centered>
        <img className="centered-logo" src="/favicon.svg" alt="" width={48} height={48} />
        <h2>
          Joining room <span className="code">{code}</span>
        </h2>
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
            <input
              autoFocus
              value={name}
              maxLength={LIMITS.nameLength}
              placeholder="e.g. Sam"
              autoComplete="nickname"
              onChange={(e) => setNameState(e.target.value)}
            />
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
        <button className="btn btn-primary btn-lg" onClick={() => navigate('/')}>
          Home
        </button>
      </Centered>
    );
  }

  if (!room || room.code !== code)
    return (
      <Centered>
        <p className="muted">Joining room {code}…</p>
      </Centered>
    );

  const leave = () => {
    leaveRoom();
    navigate('/');
  };

  const focus = focusPref && room.status !== 'lobby';
  const toggleFocus = () => setFocusPref((f) => !f);

  return (
    <div className={`room ${drawer ? 'drawer-open' : ''} ${focus ? 'focus' : ''}`}>
      <BrowserFullscreen active={focus} onExit={() => setFocusPref(false)} />
      <header className="topbar">
        <button className="brand" onClick={leave} title="Leave room and go home" aria-label="Buddies home (leaves the room)">
          <img src="/favicon.svg" alt="" width={28} height={28} /> <span>Buddies</span>
        </button>
        <InviteButton code={code} />
        <div className="spacer" />
        <ThemeToggle />
        <button
          className="btn btn-ghost btn-icon drawer-toggle"
          onClick={() => setDrawer((d) => !d)}
          aria-label={unread ? `Players and chat (${unread} unread)` : 'Players and chat'}
          aria-expanded={drawer}
        >
          <span aria-hidden>💬</span>
          {unread > 0 && <span className="badge">{unread}</span>}
        </button>
        <button className="btn btn-ghost leave-btn" onClick={leave}>
          Leave
        </button>
      </header>
      <main className="room-main">{room.status === 'lobby' ? <Lobby room={room} /> : <GameView room={room} focus={{ on: focus, toggle: toggleFocus, openChat: () => setDrawer(true), unread }} />}</main>
      <div className="drawer-backdrop" onClick={() => setDrawer(false)} aria-hidden />
      <Sidebar room={room} onClose={() => setDrawer(false)} />
    </div>
  );
}

/**
 * Mirrors focus mode into the browser's real fullscreen where supported (not iOS Safari, which only allows
 * fullscreen video — there focus mode is CSS-only). Leaving browser fullscreen (Esc) also leaves focus mode.
 */
function BrowserFullscreen({ active, onExit }: { active: boolean; onExit: () => void }) {
  const entered = useRef(false);
  const exitRef = useRef(onExit);
  exitRef.current = onExit;
  useEffect(() => {
    const el = document.documentElement;
    if (active && !document.fullscreenElement && el.requestFullscreen) {
      el.requestFullscreen({ navigationUI: 'hide' }).then(
        () => (entered.current = true),
        () => {},
      );
    } else if (!active && entered.current) {
      entered.current = false;
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    }
  }, [active]);
  useEffect(() => {
    const onChange = () => {
      if (!document.fullscreenElement && entered.current) {
        entered.current = false;
        exitRef.current();
      }
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  return null;
}

function InviteButton({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    const url = `${location.origin}/r/${code}`;
    try {
      if (navigator.share && matchMedia('(pointer: coarse)').matches) {
        await navigator.share({ title: 'Join my Buddies room', url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1800);
    } catch (err) {
      // AbortError = user closed the share sheet; anything else = clipboard blocked.
      if (!(err instanceof DOMException && err.name === 'AbortError')) toast(`Invite link: ${url}`, 'info');
    }
  };
  return (
    <button className={`room-code ${copied ? 'copied' : ''}`} onClick={copy} title="Copy invite link" aria-live="polite">
      {/* Both labels share one grid cell so the button keeps its width when the label swaps. */}
      <span className="rc-label" aria-hidden={copied}>
        <span className="muted">Room</span> <strong>{code}</strong> <span aria-hidden>🔗</span>
      </span>
      {copied && <strong className="copied-text">✓ Copied!</strong>}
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
