import { lazy, Suspense } from 'react';
import { Loader } from '@mantine/core';
import type { BView } from '../../../shared/games/boomtown.ts';
import type { GameComponent, GameProps } from './types.ts';

// The table (board animation, sound and ambience) loads only when a Boomtown game starts.
const BoomtownGame = lazy(() => import('./boomtown/BoomtownGame.tsx'));

function BoomtownLoader(props: GameProps<BView>) {
  return (
    <Suspense fallback={<Loader />}>
      <BoomtownGame {...props} />
    </Suspense>
  );
}

export const Boomtown: GameComponent = BoomtownLoader;
