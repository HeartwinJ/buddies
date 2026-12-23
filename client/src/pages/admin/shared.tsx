import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ActionIcon, Button, Loader } from '@mantine/core';
import { IconArrowLeft } from '@tabler/icons-react';
import { api, errorText, type ApiResult } from '../../account.ts';
import { toast } from '../../ui.ts';

const POLL_MS = 15_000;

/** Load from the admin API now, whenever `path` changes, and every so often (15 s) while the tab is visible. */
export function useLoad<T>(path: string, every = POLL_MS) {
  const [result, setResult] = useState<{ path: string; r: ApiResult<T> } | null>(null);
  const seq = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++seq.current;
    const r = await api<T>('GET', `/admin${path}`);
    // A failed refresh keeps what's on screen, unless that is gone.
    if (mine === seq.current) setResult((prev) => (!r.ok && r.error !== 'not_found' && prev?.r.ok && prev.path === path ? prev : { path, r }));
  }, [path]);
  useEffect(() => {
    void reload();
    const refresh = () => void (document.hidden || reload());
    const timer = setInterval(refresh, every);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      seq.current++;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [reload, every]);
  const r = result?.path === path ? result.r : null;
  return { data: r?.ok ? r.data : null, error: r && !r.ok ? errorText(r) : null, gone: !!r && !r.ok && r.error === 'not_found', reload };
}

/** What a pane shows until its data is there. */
export function Waiting({ error, retry }: { error: string | null; retry: () => void }) {
  if (!error)
    return (
      <div className="dialog-loading" role="status" aria-label="Loading">
        <Loader size="sm" />
      </div>
    );
  return (
    <div className="admin-empty">
      <p>{error}</p>
      <Button size="xs" variant="default" onClick={retry}>
        Try again
      </Button>
    </div>
  );
}

/** Do something through the admin API; say so either way. Returns the answer, or null if it failed. */
export async function perform<T = object>(action: Promise<ApiResult<T>>, done?: string): Promise<T | null> {
  const r = await action;
  if (r.ok && done) toast(done, 'info');
  if (!r.ok) toast(errorText(r, { not_found: 'That isn’t there any more.' }));
  return r.ok ? r.data : null;
}

/**
 * Which item of a list is open in the pane next to it. On narrow screens the two take turns, so going back has to end
 * up where you were in the list.
 */
export function useOpened() {
  const [opened, setOpened] = useState<string | null>(null);
  const listAt = useRef(0);
  const open = (id: string | null) => {
    if (id !== null && opened === null) listAt.current = window.scrollY;
    setOpened(id);
  };
  const isOpen = opened !== null;
  const before = useRef(isOpen);
  useLayoutEffect(() => {
    if (before.current !== isOpen) window.scrollTo(0, isOpen ? 0 : listAt.current);
    before.current = isOpen;
  }, [isOpen]);
  return [opened, open] as const;
}

const SOME = 100;
/** The first 100 of a long list, and a button for more. */
export function useSome<T>(items: T[]): [T[], ReactNode] {
  const [count, setCount] = useState(SOME);
  const left = items.length - count;
  return [
    items.slice(0, count),
    left > 0 && (
      <Button variant="subtle" color="gray" size="xs" className="past-toggle" onClick={() => setCount(count + SOME)}>
        Show {Math.min(left, SOME)} more
      </Button>
    ),
  ];
}

/** One panel of a section. On wide screens its body scrolls on its own. `onBack` is for narrow ones, see useOpened. */
export function Pane({ title, count, actions, className = '', onBack, children }: { title: string; count?: number; actions?: ReactNode; className?: string; onBack?: () => void; children: ReactNode }) {
  return (
    <section className={`pane ${className}`} aria-label={title}>
      <header className="pane-head">
        <h2>
          {onBack && (
            <ActionIcon variant="subtle" color="gray" size={32} className="pane-back" onClick={onBack} aria-label="Back to the list">
              <IconArrowLeft size={18} />
            </ActionIcon>
          )}
          <span className="ellipsis">{title}</span>
          {count !== undefined && <span className="pane-count">{count}</span>}
        </h2>
        {actions && <div className="pane-actions">{actions}</div>}
      </header>
      <div className="pane-body">{children}</div>
    </section>
  );
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
export const plural = (n: number, unit: string) => `${n.toLocaleString()} ${unit}${n === 1 ? '' : 's'}`;

export const formatDate = (at: number) => new Date(at).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

export function formatAgo(at: number, now = Date.now()): string {
  const d = now - at;
  if (d < MIN) return 'just now';
  if (d < HOUR) return `${Math.floor(d / MIN)} min ago`;
  if (d < DAY) return `${Math.floor(d / HOUR)} h ago`;
  return d < 30 * DAY ? `${plural(Math.floor(d / DAY), 'day')} ago` : formatDate(at);
}

/** "in 3 days", for when a link expires. */
export function formatUntil(at: number, now = Date.now()): string {
  const d = at - now;
  if (d < HOUR) return 'in under an hour';
  return d < DAY ? `in ${plural(Math.floor(d / HOUR), 'hour')}` : `in ${plural(Math.round(d / DAY), 'day')}`;
}

/** A length of time: "45 min", "3 h 20 min", "26 h". */
export function formatDuration(ms: number): string {
  const min = Math.round(ms / MIN);
  if (min < 1) return ms > 0 ? 'under 1 min' : '0 min';
  if (min < 60) return `${min} min`;
  const rest = min % 60;
  // Minutes stop mattering once it's many hours.
  return min < 600 && rest ? `${Math.floor(min / 60)} h ${rest} min` : `${Math.round(min / 60).toLocaleString()} h`;
}

/** How long something has been going on: like formatDuration, and "5 days" after two days. */
export const formatAge = (ms: number) => (ms < 2 * DAY ? formatDuration(Math.max(0, ms)) : plural(Math.floor(ms / DAY), 'day'));

export function formatBytes(bytes: number | null): string {
  if (bytes === null) return 'Unknown';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = bytes;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${i && v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}
