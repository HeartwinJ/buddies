import { useSyncExternalStore } from 'react';

// ---------- tiny router (two routes: "/" and "/r/:code") ----------

const routeListeners = new Set<() => void>();
window.addEventListener('popstate', () => routeListeners.forEach((l) => l()));

export function navigate(path: string, replace = false) {
  if (replace) history.replaceState(null, '', path);
  else history.pushState(null, '', path);
  routeListeners.forEach((l) => l());
}

export function usePath(): string {
  return useSyncExternalStore(
    (l) => {
      routeListeners.add(l);
      return () => routeListeners.delete(l);
    },
    () => location.pathname,
  );
}

// ---------- toasts ----------

export interface Toast {
  id: number;
  text: string;
  kind: 'error' | 'info';
}
let toasts: Toast[] = [];
let toastSeq = 0;
const toastListeners = new Set<() => void>();

export function toast(text: string, kind: Toast['kind'] = 'error') {
  const id = ++toastSeq;
  toasts = [...toasts, { id, text, kind }];
  toastListeners.forEach((l) => l());
  setTimeout(() => {
    toasts = toasts.filter((t) => t.id !== id);
    toastListeners.forEach((l) => l());
  }, 3500);
}

export function useToasts(): Toast[] {
  return useSyncExternalStore(
    (l) => {
      toastListeners.add(l);
      return () => toastListeners.delete(l);
    },
    () => toasts,
  );
}

// ---------- theme (light / dark / system) ----------
// index.html applies the stored choice before first paint; this keeps it in sync afterwards.
// `data-theme` on <html> is only set for an explicit choice; "system" leaves it off so the
// prefers-color-scheme media query decides. Game code can call isDarkTheme() and listen for the
// `buddies:themechange` window event (fired on toggle and on OS scheme changes while on "system").

export type ThemePref = 'light' | 'dark' | 'system';
const THEME_KEY = 'buddies.theme';
const THEME_COLORS = { light: '#f6f4fb', dark: '#14121f' };
const darkQuery = matchMedia('(prefers-color-scheme: dark)');

function readThemePref(): ThemePref {
  try {
    const v = localStorage.getItem(THEME_KEY);
    if (v === 'light' || v === 'dark') return v;
  } catch {
    /* storage blocked */
  }
  return 'system';
}

let themePref: ThemePref = readThemePref();
const themeListeners = new Set<() => void>();

export function isDarkTheme(): boolean {
  return themePref === 'dark' || (themePref === 'system' && darkQuery.matches);
}

function applyTheme() {
  const root = document.documentElement;
  if (themePref === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', themePref);
  const color = THEME_COLORS[isDarkTheme() ? 'dark' : 'light'];
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', color));
  themeListeners.forEach((l) => l());
  window.dispatchEvent(new CustomEvent('buddies:themechange', { detail: { dark: isDarkTheme(), pref: themePref } }));
}

export function setThemePref(pref: ThemePref) {
  themePref = pref;
  try {
    if (pref === 'system') localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, pref);
  } catch {
    /* storage blocked: still applies for this page view */
  }
  applyTheme();
}

darkQuery.addEventListener('change', () => {
  if (themePref === 'system') applyTheme();
});
applyTheme();

export function useThemePref(): ThemePref {
  return useSyncExternalStore(
    (l) => {
      themeListeners.add(l);
      return () => themeListeners.delete(l);
    },
    () => themePref,
  );
}

// ---------- misc ----------

export function playerCountLabel(meta: { minPlayers: number; maxPlayers: number }): string {
  if (meta.minPlayers === meta.maxPlayers) return `${meta.minPlayers} player${meta.minPlayers === 1 ? '' : 's'}`;
  return `${meta.minPlayers}–${meta.maxPlayers} players`;
}
