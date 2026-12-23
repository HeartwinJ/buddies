import { useSyncExternalStore } from 'react';
import { notifications } from '@mantine/notifications';

// ---------- tiny router (the routes are in App.tsx) ----------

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

/** What's after the # in the address. Browsers never send it to the server, so it can hold a secret. */
export function useHash(): string {
  return useSyncExternalStore(
    (l) => {
      routeListeners.add(l);
      window.addEventListener('hashchange', l);
      return () => {
        routeListeners.delete(l);
        window.removeEventListener('hashchange', l);
      };
    },
    () => location.hash.slice(1),
  );
}

// ---------- toasts ----------
// Top-centre Mantine notifications (max 3; <Notifications> is mounted in main.tsx). Errors get the
// danger stripe; info toasts stay neutral.

export function toast(text: string, kind: 'error' | 'info' = 'error') {
  notifications.show({
    message: text,
    color: kind === 'error' ? 'var(--danger)' : undefined,
    withBorder: true,
    autoClose: 3500,
  });
}

// ---------- misc ----------

export function playerCountLabel(meta: { minPlayers: number; maxPlayers: number }): string {
  if (meta.minPlayers === meta.maxPlayers) return `${meta.minPlayers} player${meta.minPlayers === 1 ? '' : 's'}`;
  return `${meta.minPlayers}–${meta.maxPlayers} players`;
}
