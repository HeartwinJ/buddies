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
