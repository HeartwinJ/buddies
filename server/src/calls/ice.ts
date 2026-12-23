import type { IceGrant, IceServer } from '../../../shared/calls.ts';
import type { CallsConfig } from './config.ts';
import { CLOUDFLARE, type Fetch } from './sfu.ts';
import { report } from './report.ts';

export const STUN_ONLY: IceServer[] = [{ urls: 'stun:stun.cloudflare.com:3478' }];
/** How long TURN credentials work. They can't be tied to being in the call, so not long after it either. */
const TTL_MS = 2 * 60 * 60_000;
const RENEW_MS = 90 * 60_000;
const TIMEOUT_MS = 5000;
/** After a failure, use STUN alone for this long before asking again. */
const RETRY_MS = 60_000;

function usable(raw: unknown): IceServer[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap(({ urls, username, credential }: Partial<IceServer>) => {
    // Browsers block port 53, so those addresses only make connecting wait.
    const list = [urls].flat().filter((u): u is string => typeof u === 'string' && !/:53(\?|$)/.test(u));
    return list.length ? [{ urls: list, ...(username && { username }), ...(credential && { credential }) }] : [];
  });
}

/**
 * What browsers use to find a way to Cloudflare. With a TURN key, that includes short-lived credentials for its relay,
 * made for each person (https://developers.cloudflare.com/realtime/turn/generate-credentials/). Never fails: without
 * TURN, most people can still connect.
 */
export class IceServers {
  private stunUntil = 0;

  constructor(
    private readonly turn: CallsConfig['turn'],
    private readonly fetchFn: Fetch = fetch,
  ) {}

  async get(): Promise<IceGrant> {
    if (!this.turn) return { iceServers: STUN_ONLY, renewMs: null };
    if (this.stunUntil <= Date.now()) {
      try {
        return { iceServers: await this.ask(this.turn), renewMs: RENEW_MS };
      } catch (err) {
        report('Cloudflare TURN didn’t give out credentials, so calls use STUN only', (err as Error).message);
        this.stunUntil = Date.now() + RETRY_MS;
      }
    }
    // Perhaps TURN is back by then.
    return { iceServers: STUN_ONLY, renewMs: 10 * RETRY_MS };
  }

  private async ask(turn: NonNullable<CallsConfig['turn']>): Promise<IceServer[]> {
    const res = await this.fetchFn(`${CLOUDFLARE}/turn/keys/${encodeURIComponent(turn.keyId)}/credentials/generate-ice-servers`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${turn.apiToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: TTL_MS / 1000 }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`it answered ${res.status}`);
    const servers = usable(((await res.json()) as { iceServers?: unknown }).iceServers);
    if (!servers.length) throw new Error('it sent no servers');
    return servers;
  }
}
