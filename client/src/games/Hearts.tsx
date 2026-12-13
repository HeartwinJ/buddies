import { lazy, Suspense } from 'react';
import { Loader } from '@mantine/core';
import type { HeartsView } from '../../../shared/games/hearts.ts';
import type { GameProps } from './types.ts';

// The lounge table (motion, synthesized sound) loads only when a Hearts game starts.
const HeartsGame = lazy(() => import('./lounge/hearts/HeartsGame.tsx'));

export function Hearts(props: GameProps<HeartsView>) {
  return (
    <Suspense
      fallback={
        <div style={{ display: 'grid', placeItems: 'center', minHeight: 320, width: '100%' }}>
          <Loader />
        </div>
      }
    >
      <HeartsGame {...props} />
    </Suspense>
  );
}
