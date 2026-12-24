import type { ReactNode } from 'react';
import { Paper } from '@mantine/core';

/** A page that is one card in the middle: joining, errors, links. */
export function Centered({ children }: { children: ReactNode }) {
  return (
    <main className="centered">
      <Paper className="centered-card" radius="xl" withBorder>
        {children}
      </Paper>
    </main>
  );
}
