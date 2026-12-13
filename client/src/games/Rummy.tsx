import { lazy, Suspense } from 'react';
import { Loader } from '@mantine/core';
import type { RummyView } from '../../../shared/games/rummy.ts';
import type { GameProps } from './types.ts';

// The lounge table (motion, synthesized sound) loads only when a Rummy game starts.
const RummyGame = lazy(() => import('./lounge/rummy/RummyGame.tsx'));

export function Rummy(props: GameProps<RummyView>) {
  return (
    <Suspense
      fallback={
        <div style={{ display: 'grid', placeItems: 'center', minHeight: 320, width: '100%' }}>
          <Loader />
        </div>
      }
    >
      <RummyGame {...props} />
    </Suspense>
  );
}
