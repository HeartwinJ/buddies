import { lazy, Suspense } from 'react';
import { Loader } from '@mantine/core';
import type { CodewordsView } from '../../../shared/games/codewords.ts';
import type { GameProps } from './types.ts';

// The table and its synthesized sound load only when a Codewords game starts.
const CodewordsGame = lazy(() => import('./codewords/CodewordsGame.tsx'));

export function Codewords(props: GameProps<CodewordsView>) {
  return (
    <Suspense
      fallback={
        <div style={{ display: 'grid', placeItems: 'center', minHeight: 320, width: '100%' }}>
          <Loader />
        </div>
      }
    >
      <CodewordsGame {...props} />
    </Suspense>
  );
}
