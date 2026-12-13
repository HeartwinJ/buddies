import { lazy, Suspense } from 'react';
import { Loader } from '@mantine/core';
import type { PokerView } from '../../../shared/games/poker.ts';
import type { GameProps } from './types.ts';

// The lounge table (motion, synthesized sound) loads only when a Poker game starts.
const PokerGame = lazy(() => import('./lounge/poker/PokerGame.tsx'));

export function Poker(props: GameProps<PokerView>) {
  return (
    <Suspense
      fallback={
        <div style={{ display: 'grid', placeItems: 'center', minHeight: 320, width: '100%' }}>
          <Loader />
        </div>
      }
    >
      <PokerGame {...props} />
    </Suspense>
  );
}
