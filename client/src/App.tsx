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

function ConnectionBanner() {
  const { connected } = useNet();
  if (connected) return null;
  return <div className="banner">Connecting…</div>;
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
