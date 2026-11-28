import { useEffect, useRef, useState } from 'react';
import { Loader } from '@mantine/core';
import { Home } from './pages/Home.tsx';
import { RoomPage } from './pages/RoomPage.tsx';
import { usePath } from './ui.ts';
import { useNet } from './net.ts';
import { ConfirmHost } from './components/Confirm.tsx';

export function App() {
  const path = usePath();
  const match = path.match(/^\/r\/([A-Za-z0-9]{4})\/?$/);
  return (
    <>
      {match ? <RoomPage code={match[1].toUpperCase()} /> : <Home />}
      <ConnectionBanner />
      <ConfirmHost />
    </>
  );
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
