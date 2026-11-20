import { useEffect, useRef, useState } from 'react';
import { Home } from './pages/Home.tsx';
import { RoomPage } from './pages/RoomPage.tsx';
import { usePath, useToasts } from './ui.ts';
import { useNet } from './net.ts';

export function App() {
  const path = usePath();
  const match = path.match(/^\/r\/([A-Za-z0-9]{4})\/?$/);
  return (
    <>
      {match ? <RoomPage code={match[1].toUpperCase()} /> : <Home />}
      <ConnectionBanner />
      <Toasts />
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
      <span className="banner-dot" aria-hidden />
      {wasConnected.current ? 'Reconnecting…' : 'Connecting…'}
    </div>
  );
}

function Toasts() {
  const toasts = useToasts();
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`}>
          {t.text}
        </div>
      ))}
    </div>
  );
}
