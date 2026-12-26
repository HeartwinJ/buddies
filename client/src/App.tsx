import { useEffect, useRef, useState } from 'react';
import { Loader } from '@mantine/core';
import { Home } from './pages/Home.tsx';
import { RoomPage } from './pages/RoomPage.tsx';
import { usePath } from './ui.ts';
import { useNet } from './net.ts';
import { AdminPage } from './pages/admin/AdminPage.tsx';
import { LinkPage } from './pages/LinkPages.tsx';
import { AccountOffer } from './components/account/AccountOffer.tsx';
import { ConfirmHost } from './components/Confirm.tsx';

export function App() {
  const path = usePath();
  return (
    <>
      {pageFor(path)}
      <ConnectionBanner />
      <ConfirmHost />
      <AccountOffer />
    </>
  );
}

function pageFor(path: string) {
  const room = path.match(/^\/r\/([A-Za-z0-9]{4})\/?$/);
  if (room) return <RoomPage code={room[1].toUpperCase()} />;
  const link = path.match(/^\/(invite|reset)\/?$/);
  if (link) return <LinkPage kind={link[1] as 'invite' | 'reset'} />;
  return /^\/admin\/?$/.test(path) ? <AdminPage /> : <Home />;
}

/** Shown only after ~1s without a connection, so brief blips and the first connect stay silent. */
function ConnectionBanner() {
  const { connected } = useNet();
  const [show, setShow] = useState(false);
  const wasConnected = useRef(false);
  useEffect(() => {
    if (connected) {
      wasConnected.current = true;
      setShow(false);
      return;
    }
    const t = setTimeout(() => setShow(true), 1000);
    return () => clearTimeout(t);
  }, [connected]);
  if (connected || !show) return null;
  return (
    <div className="banner" role="status">
      <Loader size={12} color="var(--danger)" />
      {wasConnected.current ? 'Reconnecting…' : 'Connecting…'}
    </div>
  );
}
