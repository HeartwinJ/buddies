import { lazy, Suspense } from 'react';
import { Loader } from '@mantine/core';
import { composition, specialsFrom, type NfView } from '../../../shared/games/nightfall.ts';
import type { GameComponent, GameProps, LobbyExtrasProps } from './types.ts';
import { CompChips } from './nightfall/CompChips.tsx';

// The game (cutscenes, ambience and the Motion library) loads only when a Nightfall game starts.
const NightfallGame = lazy(() => import('./nightfall/NightfallGame.tsx'));

function NightfallLoader(props: GameProps<NfView>) {
  return (
    <Suspense
      fallback={
        <div className="nf-loading">
          <Loader />
        </div>
      }
    >
      <NightfallGame {...props} />
    </Suspense>
  );
}

function NightfallLobby({ room }: LobbyExtrasProps) {
  const n = Math.min(12, Math.max(5, room.players.length));
  const comp = composition(n, specialsFrom(room.options));
  return (
    <div className="nf-lobby">
      <span className="nf-label">
        With {n} player{n === 1 ? '' : 's'}
        {room.players.length < 5 ? ' (minimum)' : ''}
      </span>
      <CompChips comp={comp} />
    </div>
  );
}

export const Nightfall: GameComponent = Object.assign(NightfallLoader, { LobbyExtras: NightfallLobby });
