export interface CallsConfig {
  appId: string;
  appSecret: string;
  /** Cloudflare TURN, for networks that block direct connections. Without it calls use STUN only. */
  turn: { keyId: string; apiToken: string } | null;
}

/** Settings for calls, or null when they're off: not set up, or no accounts (only they can talk). */
export function callsConfig(env: Record<string, string | undefined>, accounts: boolean): CallsConfig | null {
  const get = (name: string) => env[name]?.trim() ?? '';
  const [appId, appSecret, keyId, apiToken] = [get('CF_SFU_APP_ID'), get('CF_SFU_APP_SECRET'), get('CF_TURN_KEY_ID'), get('CF_TURN_API_TOKEN')];
  if (!appId && !appSecret) return null;
  if (!appId || !appSecret) {
    console.warn(`[calls] off: ${appId ? 'CF_SFU_APP_SECRET' : 'CF_SFU_APP_ID'} is missing`);
    return null;
  }
  if (!accounts) {
    console.warn('[calls] off: only people with accounts can talk, so calls need ADMIN_PASSWORD too');
    return null;
  }
  if (!keyId !== !apiToken) console.warn(`[calls] TURN is off: ${keyId ? 'CF_TURN_API_TOKEN' : 'CF_TURN_KEY_ID'} is missing`);
  return { appId, appSecret, turn: keyId && apiToken ? { keyId, apiToken } : null };
}
