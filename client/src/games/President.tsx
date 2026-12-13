import { lazy, Suspense } from 'react';
import { Loader } from '@mantine/core';
import type { PresView } from '../../../shared/games/president.ts';
import type { GameProps } from './types.ts';

// The lounge table (motion, synthesized sound) loads only when a President game starts.
const PresidentGame = lazy(() => import('./lounge/president/PresidentGame.tsx'));

export function President(props: GameProps<PresView>) {
  return (
    <Suspense
      fallback={
        <div style={{ display: 'grid', placeItems: 'center', minHeight: 320, width: '100%' }}>
          <Loader />
        </div>
      }
    >
      <PresidentGame {...props} />
    </Suspense>
  );
}
