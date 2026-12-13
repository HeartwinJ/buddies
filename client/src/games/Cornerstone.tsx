import { lazy, Suspense } from 'react';
import { Loader } from '@mantine/core';
import type { CornerstoneView } from '../../../shared/games/cornerstone.ts';
import type { GameProps } from './types.ts';

// The board and its synthesized sound load only when a Cornerstone game starts.
const CornerstoneGame = lazy(() => import('./cornerstone/CornerstoneGame.tsx'));

export function Cornerstone(props: GameProps<CornerstoneView>) {
  return (
    <Suspense
      fallback={
        <div style={{ display: 'grid', placeItems: 'center', minHeight: 320, width: '100%' }}>
          <Loader />
        </div>
      }
    >
      <CornerstoneGame {...props} />
    </Suspense>
  );
}
