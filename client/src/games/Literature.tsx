import { lazy, Suspense } from 'react';
import { Loader } from '@mantine/core';
import type { LiteratureView } from '../../../shared/games/literature.ts';
import type { GameProps } from './types.ts';

// The lounge table (motion, synthesized sound) loads only when a Literature game starts.
const LiteratureGame = lazy(() => import('./lounge/literature/LiteratureGame.tsx'));

export function Literature(props: GameProps<LiteratureView>) {
  return (
    <Suspense
      fallback={
        <div style={{ display: 'grid', placeItems: 'center', minHeight: 320, width: '100%' }}>
          <Loader />
        </div>
      }
    >
      <LiteratureGame {...props} />
    </Suspense>
  );
}
