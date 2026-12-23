import type { CallClientToServer } from '../../../shared/calls.ts';
import { RateLimiter } from '../accounts/limits.ts';

/**
 * Requests per person and minute, each kind on its own: a busy call, or someone else's client running wild, must not
 * use up what a host needs to act. What isn't here always works: leaving, and turning your microphone or camera off.
 */
const PER_MINUTE: Partial<Record<keyof CallClientToServer, number>> = {
  'call:join': 30,
  'call:ice': 10,
  // Everyone in the call has to fetch each new one, so few.
  'call:publish': 12,
  'call:live': 60,
  'call:pull': 300,
  'call:answer': 300,
  'call:mute': 300,
  'call:speaking': 300,
  'call:cam-publish': 12,
  'call:cam-live': 60,
  'call:cam-watch': 300,
  'call:cam-answer': 300,
  'call:moderate': 120,
  'call:mute-all': 120,
};

export class Budgets {
  private limits = new Map(Object.entries(PER_MINUTE).map(([event, max]) => [event, new RateLimiter(max, 60_000)]));

  /** Count a request. False if it's one too many. */
  allow(event: keyof CallClientToServer, person: string, payload: { muted?: unknown; want?: unknown } | undefined): boolean {
    const over = !!this.limits.get(event)?.hit(person, Date.now());
    // Less is always fine: going quiet, or showing no cameras any more.
    return !over || (event === 'call:mute' && payload?.muted === true) || (event === 'call:cam-watch' && Array.isArray(payload?.want) && !payload.want.length);
  }
}
