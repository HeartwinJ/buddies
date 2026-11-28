import { useSyncExternalStore } from 'react';
import { Button, Group, Modal, Text } from '@mantine/core';

/**
 * Promise-based confirm dialog (replaces window.confirm so it matches the theme).
 * `<ConfirmHost />` is mounted once in App; call `await confirmAction({...})` anywhere.
 */
interface ConfirmRequest {
  title: string;
  message?: string;
  confirmLabel?: string;
  danger?: boolean;
  resolve: (ok: boolean) => void;
}

let current: ConfirmRequest | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function confirmAction(opts: Omit<ConfirmRequest, 'resolve'>): Promise<boolean> {
  current?.resolve(false);
  return new Promise((resolve) => {
    current = { ...opts, resolve };
    emit();
  });
}

function close(ok: boolean) {
  const req = current;
  current = null;
  emit();
  req?.resolve(ok);
}

export function ConfirmHost() {
  const req = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
  return (
    <Modal opened={!!req} onClose={() => close(false)} title={req?.title} centered radius="xl" size="sm" zIndex={400}>
      {req?.message && (
        <Text size="sm" c="var(--text-2)" mb="lg">
          {req.message}
        </Text>
      )}
      <Group justify="flex-end" gap="sm">
        <Button variant="default" onClick={() => close(false)}>
          Cancel
        </Button>
        <Button color={req?.danger ? '#ff5c7a' : undefined} onClick={() => close(true)} data-autofocus>
          {req?.confirmLabel ?? 'OK'}
        </Button>
      </Group>
    </Modal>
  );
}
