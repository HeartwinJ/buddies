import { lazy, Suspense } from 'react';
import { Loader } from '@mantine/core';
import type { SudokuView } from '../../../shared/games/sudoku.ts';
import type { GameProps } from './types.ts';

// The grid and its synthesized sound load only when a Sudoku game starts.
const SudokuGame = lazy(() => import('./sudoku/SudokuGame.tsx'));

export function Sudoku(props: GameProps<SudokuView>) {
  return (
    <Suspense
      fallback={
        <div style={{ display: 'grid', placeItems: 'center', minHeight: 320, width: '100%' }}>
          <Loader />
        </div>
      }
    >
      <SudokuGame {...props} />
    </Suspense>
  );
}
