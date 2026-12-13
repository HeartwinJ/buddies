import { lazy, Suspense } from 'react';
import { Loader } from '@mantine/core';
import type { EightsView } from '../../../shared/games/crazyeights.ts';
import type { GameProps } from './types.ts';

// The lounge table (motion, synthesized sound) loads only when a Crazy Eights game starts.
const CrazyEightsGame = lazy(() => import('./lounge/crazyeights/CrazyEightsGame.tsx'));

export function CrazyEights(props: GameProps<EightsView>) {
  return (
    <Suspense
      fallback={
        <div style={{ display: 'grid', placeItems: 'center', minHeight: 320, width: '100%' }}>
          <Loader />
        </div>
      }
    >
      <CrazyEightsGame {...props} />
    </Suspense>
  );
}
