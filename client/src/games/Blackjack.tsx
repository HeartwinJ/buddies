import { lazy, Suspense } from 'react';
import { Loader } from '@mantine/core';
import type { BjView } from '../../../shared/games/blackjack.ts';
import type { GameProps } from './types.ts';

// The lounge table (motion, synthesized sound) loads only when a Blackjack game starts.
const BlackjackGame = lazy(() => import('./lounge/blackjack/BlackjackGame.tsx'));

export function Blackjack(props: GameProps<BjView>) {
  return (
    <Suspense
      fallback={
        <div style={{ display: 'grid', placeItems: 'center', minHeight: 320, width: '100%' }}>
          <Loader />
        </div>
      }
    >
      <BlackjackGame {...props} />
    </Suspense>
  );
}
