import { setThemePref, useThemePref, type ThemePref } from '../ui.ts';

const LABELS: Record<ThemePref, string> = { light: 'Light', dark: 'Dark', system: 'Auto' };
const ORDER: ThemePref[] = ['system', 'light', 'dark'];

function ThemeIcon({ pref }: { pref: ThemePref }) {
  const common = { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
  if (pref === 'light')
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="4.5" />
        <path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4" />
      </svg>
    );
  if (pref === 'dark')
    return (
      <svg {...common}>
        <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />
      </svg>
    );
  return (
    <svg {...common}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor" />
    </svg>
  );
}

/** "segmented": three labelled choices (home). "icon": one compact button that cycles (room topbar). */
export function ThemeToggle({ variant = 'icon' }: { variant?: 'icon' | 'segmented' }) {
  const pref = useThemePref();
  if (variant === 'segmented') {
    return (
      <div className="theme-seg" role="radiogroup" aria-label="Colour theme">
        {ORDER.map((p) => (
          <button
            key={p}
            role="radio"
            aria-checked={pref === p}
            className={pref === p ? 'on' : ''}
            onClick={() => setThemePref(p)}
            title={p === 'system' ? 'Match your device' : `${LABELS[p]} theme`}
          >
            <ThemeIcon pref={p} />
            <span>{LABELS[p]}</span>
          </button>
        ))}
      </div>
    );
  }
  const next = ORDER[(ORDER.indexOf(pref) + 1) % ORDER.length];
  const label = `Theme: ${pref === 'system' ? 'match device' : LABELS[pref].toLowerCase()} (switch to ${next === 'system' ? 'match device' : LABELS[next].toLowerCase()})`;
  return (
    <button className="btn btn-ghost btn-icon theme-toggle" onClick={() => setThemePref(next)} aria-label={label} title={label}>
      <ThemeIcon pref={pref} />
    </button>
  );
}
