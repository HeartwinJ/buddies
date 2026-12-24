import { useEffect, useRef, useState } from 'react';
import { ActionIcon, Button, Indicator, Loader, TextInput, Tooltip, UnstyledButton } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconCheck, IconLink, IconLayoutSidebarRight, IconLayoutSidebarRightFilled, IconLock, IconLogout, IconMessageCircle } from '@tabler/icons-react';
import { getName, joinRoom, leaveRoom, setName, useNet, type RoomExit } from '../net.ts';
import { useAccount } from '../account.ts';
import { closePanel, leftRoom, useCallFact } from '../call/store.ts';
import { coverTiles } from '../call/tiles.ts';
import { navigate, toast } from '../ui.ts';
import { LIMITS, type RoomView } from '../../../shared/protocol.ts';
import { Lobby } from '../components/Lobby.tsx';
import { RoomSettings } from '../components/RoomSettings.tsx';
import { Sidebar } from '../components/Sidebar.tsx';
import { GameView } from '../components/GameView.tsx';
import { Brand, BrandMark } from '../components/Brand.tsx';
import { Centered } from '../components/Centered.tsx';
import { AccountMenu } from '../components/account/AccountMenu.tsx';
import { PlayerAvatar } from '../components/PlayerAvatar.tsx';
import { CallPanel } from '../components/call/CallPanel.tsx';
import { CallKeys, CallSlot, PhoneCallBar, PhoneCallButton } from '../components/call/controls.tsx';
import { CallRail, More } from '../components/call/people.tsx';
import { markPlayed } from '../myGames.ts';

/** What to tell someone who is out of the room (see RoomExit). */
const OUT: Record<RoomExit, { title: string; text: (code: string) => string; retry?: boolean }> = {
  removed: { title: 'You were removed from the room', text: (code) => `A host took you out of room ${code}. You can start your own any time.` },
  'removed-blocked': { title: 'You were removed and blocked', text: (code) => `A host took you out of room ${code}, and you can’t rejoin it. You can start your own any time.` },
  blocked: { title: 'You’ve been blocked from this room', text: (code) => `A host blocked you from room ${code}. You can start your own any time.` },
  locked: { title: 'This room is locked', text: (code) => `Nobody new can join room ${code} right now. Ask a host to unlock it, then try again.`, retry: true },
  full: { title: 'This room is full', text: (code) => `There’s no free place in room ${code} right now. Try again when someone leaves.`, retry: true },
  closed: { title: 'This room was closed', text: (code) => `A host closed room ${code} for everyone. You can start your own any time.` },
  'admin-removed': { title: 'You were removed from the room', text: (code) => `An admin took you out of room ${code}. You can start your own any time.` },
  'admin-blocked': { title: 'You were removed and blocked', text: (code) => `An admin took you out of room ${code}, and you can’t rejoin it. You can start your own any time.` },
  'admin-closed': { title: 'This room was closed', text: (code) => `An admin closed room ${code} for everyone. You can start your own any time.` },
  'not-found': { title: 'Room not found', text: () => 'The room may have expired or been closed. Rooms close after a while once everyone has left.' },
};

export function RoomPage({ code }: { code: string }) {
  const [name, setNameState] = useState(getName());
  const [hasName, setHasName] = useState(!!getName());
  const [error, setError] = useState<string | null>(null);
  /** Bumped by "Try again" to join once more. */
  const [attempt, setAttempt] = useState(0);
  const [drawer, setDrawer] = useState(false);
  // Wide screens: the side panel can be collapsed to give the game the whole width.
  const [collapsed, setCollapsed] = useState(false);
  const narrow = useMediaQuery('(max-width: 860px)', false) ?? false;
  const [focusPref, setFocusPref] = useState(false);
  const { room, exit, chat, historyRev } = useNet();
  const me = room?.you;
  // Signing in on the nickname card fills an empty nickname (see account.ts).
  const { user } = useAccount();
  useEffect(() => {
    if (user) setNameState((typed) => typed || getName());
  }, [user]);

  useEffect(() => {
    if (!hasName) return;
    if (room?.code === code) return;
    let cancelled = false;
    setError(null);
    joinRoom(code).then((r) => {
      if (!cancelled && !r.ok) setError(r.error);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, hasName, attempt]);

  // The call. Out of the room is out of the call.
  const hasCalls = useCallFact((s) => s.available);
  const inCall = useCallFact((s) => s.phase === 'in');
  const canTalk = useCallFact((s) => s.canTalk);
  const callPanel = useCallFact((s) => s.panel);
  const [grid, setGrid] = useState(false);
  const lobbyGrid = grid && room?.status === 'lobby' && inCall && canTalk;
  // Phones: the drawer lies over all cameras, and the panel over the large grid.
  const covered = narrow && (drawer || (callPanel && lobbyGrid));
  useEffect(() => {
    coverTiles(covered);
    return () => coverTiles(false);
  }, [covered]);
  const here = room?.code === code;
  useEffect(() => (here ? leftRoom : undefined), [here]);
  // Phones: the panel takes the place of the game, so the drawer makes way, and the other way around.
  useEffect(() => {
    if (callPanel) setDrawer(false);
  }, [callPanel]);
  useEffect(() => {
    if (drawer) closePanel();
  }, [drawer]);
  useEffect(() => {
    if (!inCall) setGrid(false);
  }, [inCall]);

  // Remember games this device has played, for the lobby's "Your games" row (once per game session).
  const sessionId = room?.status === 'playing' ? room.game?.id : undefined;
  const playingGame = room?.selectedGame;
  useEffect(() => {
    if (sessionId && playingGame) markPlayed(playingGame);
  }, [sessionId, playingGame]);

  // Unread chat badge on the panel toggle: messages from others since the panel was last visible
  // (history received on joining counts as seen). Focus mode always hides the panel behind the drawer.
  const focusOn = focusPref && !!room && room.status !== 'lobby';
  const panelVisible = drawer || (!narrow && !collapsed && !focusOn && !callPanel);
  const lastId = chat.length ? chat[chat.length - 1].id : 0;
  const [seenId, setSeenId] = useState(lastId);
  // History received on (re)joining counts as read.
  useEffect(() => {
    setSeenId(lastId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historyRev]);
  useEffect(() => {
    if (panelVisible || lastId < seenId) setSeenId(lastId);
  }, [panelVisible, lastId, seenId]);
  const fromOthers = (m: (typeof chat)[number]) => !!m.from && m.from !== me;
  const unread = panelVisible ? 0 : chat.filter((m) => m.id > seenId && fromOthers(m)).length;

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
    // Escape closes only the top layer. Whether a menu or dialog is above the drawer has to be checked on the way
    // down (capture), before it handles the key and disappears.
    let covered = false;
    const onKeyCapture = () => (covered = !!document.querySelector('[data-portal] :is([role="menu"], [role="dialog"])'));
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !covered && setDrawer(false);
    window.addEventListener('keydown', onKeyCapture, true);
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKeyCapture, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [drawer]);

  const out = exit && OUT[exit];
  if (out) {
    return (
      <Centered>
        <h2>{out.title}</h2>
        <p className="muted">{out.text(code)}</p>
        {out.retry && (
          <Button size="md" fullWidth onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </Button>
        )}
        <Button size="md" fullWidth variant={out.retry ? 'default' : 'filled'} onClick={() => navigate('/')}>
          Home
        </Button>
      </Centered>
    );
  }

  if (!hasName) {
    return (
      <Centered>
        <BrandMark size={44} />
        <h2>
          Joining room <span className="code">{code}</span>
        </h2>
        <p className="muted">Pick a nickname so your friends know who you are.</p>
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return toast('Pick a nickname first');
            setName(name);
            setHasName(true);
          }}
        >
          <TextInput
            label="Your nickname"
            size="md"
            autoFocus
            value={name}
            maxLength={LIMITS.nameLength}
            placeholder="e.g. Sam"
            autoComplete="nickname"
            onChange={(e) => setNameState(e.currentTarget.value)}
          />
          <Button size="md" type="submit" fullWidth>
            Join
          </Button>
        </form>
        <AccountMenu />
      </Centered>
    );
  }

  if (error) {
    return (
      <Centered>
        <h2>{error}</h2>
        <p className="muted">The room may have expired. Rooms close after a while once everyone has left.</p>
        <Button size="md" fullWidth onClick={() => navigate('/')}>
          Home
        </Button>
      </Centered>
    );
  }

  if (!room || room.code !== code)
    return (
      <Centered>
        <Loader size="sm" />
        <p className="muted">Joining room {code}…</p>
      </Centered>
    );

  const leave = () => {
    leaveRoom();
    navigate('/');
  };

  const focus = focusOn;
  const toggleFocus = () => setFocusPref((f) => !f);
  const togglePanel = () => {
    if (narrow) return setDrawer((d) => !d);
    // Behind the call's panel is the side panel, whether it was collapsed or not.
    if (callPanel) closePanel();
    setCollapsed(callPanel ? false : !collapsed);
  };
  const panelLabel = `${panelVisible ? 'Hide' : 'Show'} players and chat${unread ? ` (${unread} unread)` : ''}`;
  const rail = !narrow && !focus && collapsed && !callPanel && inCall && canTalk && !lobbyGrid;

  const focusExtra = hasCalls && !narrow && (
    <>
      <TopAvatars room={room} />
      <CallSlot />
    </>
  );

  return (
    <div className={`room ${drawer ? 'drawer-open' : ''} ${focus ? 'focus' : ''} ${collapsed ? 'side-collapsed' : ''} ${hasCalls ? 'with-calls' : ''} ${inCall ? 'in-call' : ''} ${callPanel ? 'with-call-panel' : ''} ${rail ? 'with-rail' : ''}`}>
      <CallKeys />
      <BrowserFullscreen active={focus} onExit={() => setFocusPref(false)} />
      <header className="topbar">
        <UnstyledButton className="brand" onClick={leave} title="Leave room and go home" aria-label="Buddies home (leaves the room)">
          <Brand word={false} />
        </UnstyledButton>
        <div className="room-title">
          <span className="room-title-label">Room</span>
          <span className="code">{code}</span>
          {room.locked && (
            <Tooltip label="Locked: nobody new can join" withArrow>
              <span className="room-lock" role="img" aria-label="Room is locked">
                <IconLock size={16} />
              </span>
            </Tooltip>
          )}
        </div>
        <div className="spacer" />
        <TopAvatars room={room} />
        {narrow ? <PhoneCallButton /> : <CallSlot />}
        <InviteButton code={code} />
        <RoomSettings room={room} />
        <Tooltip label={panelLabel} withArrow>
          <Indicator disabled={!unread} label={unread} size={16} offset={4} color="var(--accent)" className="panel-toggle-wrap">
            <ActionIcon
              variant={panelVisible ? 'light' : 'subtle'}
              color={panelVisible ? undefined : 'gray'}
              size={36}
              className="panel-toggle"
              onClick={togglePanel}
              aria-label={panelLabel}
              aria-expanded={panelVisible}
            >
              {narrow ? <IconMessageCircle size={20} /> : panelVisible ? <IconLayoutSidebarRightFilled size={20} /> : <IconLayoutSidebarRight size={20} />}
            </ActionIcon>
          </Indicator>
        </Tooltip>
        <Tooltip label="Leave room" withArrow>
          <ActionIcon variant="subtle" color="gray" size={36} className="leave-btn" onClick={leave} aria-label="Leave room">
            <IconLogout size={20} />
          </ActionIcon>
        </Tooltip>
      </header>
      {narrow && inCall && <PhoneCallBar room={room} focus={focus} inGrid={lobbyGrid} />}
      <main className="room-main" inert={narrow && callPanel}>
        {room.status === 'lobby' ? (
          <Lobby room={room} view={inCall && canTalk ? { grid, show: setGrid } : undefined} />
        ) : (
          <GameView room={room} focus={{ on: focus, toggle: toggleFocus, openChat: () => setDrawer(true), unread, extra: focusExtra }} />
        )}
      </main>
      <div className="drawer-backdrop" onClick={() => setDrawer(false)} aria-hidden />
      <Sidebar room={room} onClose={() => setDrawer(false)} call={!narrow} callInGrid={lobbyGrid} tiles={!focus && !collapsed && !callPanel} />
      {rail && <CallRail room={room} />}
      {callPanel && <CallPanel room={room} />}
    </div>
  );
}

/** Who's here, at a glance. */
function TopAvatars({ room }: { room: RoomView }) {
  const online = room.players.filter((p) => p.connected);
  return (
    <div className="topbar-avatars">
      {online.slice(0, 4).map((p) => (
        <Tooltip key={p.id} label={p.id === room.you ? `${p.name} (you)` : p.name} withArrow>
          <span>
            <PlayerAvatar name={p.name} color={p.color} size={26} className="stacked" voice={p.id} />
          </span>
        </Tooltip>
      ))}
      {online.length > 4 && <More people={online.slice(4)} size={26} className="stacked" />}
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
    <Button
      variant="default"
      className={`invite ${copied ? 'copied' : ''}`}
      onClick={copy}
      title="Copy invite link"
      aria-live="polite"
      leftSection={copied ? <IconCheck size={16} /> : <IconLink size={16} />}
    >
      {/* Both labels share one grid cell so the button keeps its width when the label swaps. */}
      <span className="invite-label">
        <span aria-hidden={copied} style={{ visibility: copied ? 'hidden' : undefined }}>
          Invite
        </span>
        {copied && <span className="invite-copied">Copied</span>}
      </span>
    </Button>
  );
}
