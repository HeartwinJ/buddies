const lastAt = new Map<string, number>();

/**
 * Report a problem with accounts that is being worked around. At most once a minute for each `what`, because a full
 * disk fails on every connection.
 */
export function trouble(what: string, err: unknown) {
  const now = Date.now();
  if (now - (lastAt.get(what) ?? -Infinity) < 60_000) return;
  lastAt.set(what, now);
  console.error(`[accounts] ${what}:`, (err as Error).message);
}
