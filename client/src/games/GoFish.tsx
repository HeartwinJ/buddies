import { lazy, Suspense } from 'react';
import { Loader } from '@mantine/core';
import type { GoFishView } from '../../../shared/games/gofish.ts';
import type { GameProps } from './types.ts';

// The lounge table (motion, synthesized sound) loads only when a Go Fish game starts.
const GoFishGame = lazy(() => import('./lounge/gofish/GoFishGame.tsx'));

export function GoFish(props: GameProps<GoFishView>) {
  return (
    <Suspense
      fallback={
        <div style={{ display: 'grid', placeItems: 'center', minHeight: 320, width: '100%' }}>
          <Loader />
        </div>
      }
    >
      <GoFishGame {...props} />
    </Suspense>
  );
}
