import type { ComponentType } from 'react';
import type { Ack, RoomView } from '../../../shared/protocol.ts';

export interface GameProps<V> {
  /** This player's view, from the module's view(state, playerId). */
  view: V;
  room: RoomView;
  /** Seated players in turn order for this round. */
  seats: string[];
  /** Your player id. Not in `seats` when spectating. */
  me: string;
  /** Send an action; errors are already toasted. */
  send: (action: unknown) => Promise<Ack>;
  nameOf: (playerId: string) => string;
}

export interface LobbyExtrasProps {
  room: RoomView;
  /** You may change the options (the host or a co-host). */
  isHost: boolean;
  /** Merge these values into the room's options. */
  setOptions: (patch: Record<string, string | number>) => Promise<void>;
}

/**
 * A game's React component. Optional statics:
 * - fullBleed: the component fills the whole game stage (no padding / centering), e.g. a pannable canvas.
 * - LobbyExtras: extra lobby controls shown while the game is selected (e.g. for `hidden` options).
 */
export type GameComponent = ComponentType<GameProps<any>> & {
  fullBleed?: boolean;
  LobbyExtras?: ComponentType<LobbyExtrasProps>;
};
