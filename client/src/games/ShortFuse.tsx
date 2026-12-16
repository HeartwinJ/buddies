import { lazy, Suspense } from 'react';
import { Loader } from '@mantine/core';
import type { FuseView } from '../../../shared/games/shortfuse.ts';
import type { GameProps } from './types.ts';

// The table and its synthesized sound load only when a Short Fuse game starts.
const ShortFuseGame = lazy(() => import('./shortfuse/ShortFuseGame.tsx'));

export function ShortFuse(props: GameProps<FuseView>) {
  return (
    <Suspense
      fallback={
        <div style={{ display: 'grid', placeItems: 'center', minHeight: 320, width: '100%' }}>
          <Loader />
        </div>
      }
    >
      <ShortFuseGame {...props} />
    </Suspense>
  );
}
