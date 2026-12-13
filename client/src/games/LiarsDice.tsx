import { lazy, Suspense } from 'react';
import { Loader } from '@mantine/core';
import type { LiarsView } from '../../../shared/games/liarsdice.ts';
import type { GameProps } from './types.ts';

// The lounge table (motion, synthesized sound) loads only when a Liar's Dice game starts.
const LiarsDiceGame = lazy(() => import('./lounge/liarsdice/LiarsDiceGame.tsx'));

export function LiarsDice(props: GameProps<LiarsView>) {
  return (
    <Suspense
      fallback={
        <div style={{ display: 'grid', placeItems: 'center', minHeight: 320, width: '100%' }}>
          <Loader />
        </div>
      }
    >
      <LiarsDiceGame {...props} />
    </Suspense>
  );
}
