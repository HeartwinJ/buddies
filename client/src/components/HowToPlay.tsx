import { useEffect, useRef, useState } from 'react';
import { GAME_BY_ID } from '../../../shared/games/registry.ts';
import { HOW_TO } from '../games/howto.ts';
import './howto.css';

/** A "How to play" button that opens the game's instructions in a modal dialog. */
export function HowToButton({ gameId, compact = false }: { gameId: string; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  if (!HOW_TO[gameId]) return null;
  return (
    <>
      <button
        type="button"
        className={`btn btn-ghost ${compact ? 'btn-icon' : 'howto-btn'}`}
        onClick={() => setOpen(true)}
        aria-label="How to play"
        title="How to play"
      >
        <span className="howto-q" aria-hidden>
          ?
        </span>
        {!compact && <span>How to play</span>}
      </button>
      {open && <HowToDialog gameId={gameId} onClose={() => setOpen(false)} />}
    </>
  );
}

function HowToDialog({ gameId, onClose }: { gameId: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const meta = GAME_BY_ID[gameId]?.meta;
  const h = HOW_TO[gameId];

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (!d.open) d.showModal();
    const onCancel = (e: Event) => {
      e.preventDefault();
      onClose();
    };
    d.addEventListener('cancel', onCancel);
    return () => d.removeEventListener('cancel', onCancel);
  }, [onClose]);

  return (
    <dialog
      ref={ref}
      className="howto"
      aria-labelledby="howto-title"
      onClick={(e) => {
        // Click on the backdrop (the dialog element itself, outside the panel) closes it.
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="howto-panel">
        <header className="howto-head">
          <span className="howto-icon" aria-hidden>
            {meta?.icon}
          </span>
          <div>
            <div className="howto-kicker">How to play</div>
            <h2 id="howto-title">{meta?.name}</h2>
          </div>
          <button type="button" className="btn btn-ghost btn-icon howto-close" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </header>
        <div className="howto-body">
          <p className="howto-goal">
            <strong>Goal:</strong> {h.goal}
          </p>
          <ol className="howto-steps">
            {h.steps.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
          {h.tips && h.tips.length > 0 && (
            <>
              <h3>Good to know</h3>
              <ul className="howto-tips">
                {h.tips.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            </>
          )}
        </div>
        <footer className="howto-foot">
          <button type="button" className="btn btn-primary" onClick={onClose} autoFocus>
            Got it
          </button>
        </footer>
      </div>
    </dialog>
  );
}
