import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Loader } from '@mantine/core';
import { api, errorText, type ApiResult } from '../../account.ts';
import { toast } from '../../ui.ts';

const POLL_MS = 15_000;

/** Load from the admin API now, whenever `path` changes, and every 15 s while the tab is visible. */
export function useLoad<T>(path: string) {
  const [result, setResult] = useState<{ path: string; r: ApiResult<T> } | null>(null);
  const seq = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++seq.current;
    const r = await api<T>('GET', `/admin${path}`);
    // A failed refresh keeps what's on screen.
    if (mine === seq.current) setResult((prev) => (!r.ok && prev?.r.ok && prev.path === path ? prev : { path, r }));
  }, [path]);
  useEffect(() => {
    void reload();
    const refresh = () => void (document.hidden || reload());
    const timer = setInterval(refresh, POLL_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      seq.current++;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [reload]);
  const r = result?.path === path ? result.r : null;
  return { data: r?.ok ? r.data : null, error: r && !r.ok ? errorText(r) : null, reload };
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

/** One panel of a section. On wide screens its body scrolls on its own. */
export function Pane({ title, count, actions, children }: { title: string; count?: number; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="pane" aria-label={title}>
      <header className="pane-head">
        <h2>
          {title}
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
const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;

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
