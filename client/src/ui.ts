import { useSyncExternalStore } from 'react';
import { notifications } from '@mantine/notifications';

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
