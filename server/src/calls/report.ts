const lastAt = new Map<string, number>();

/** Log a problem with calls, at most once a minute for each `what`: when Cloudflare is down, everything fails. */
export function report(what: string, detail: string) {
  const now = Date.now();
  if (now - (lastAt.get(what) ?? -Infinity) < 60_000) return;
  lastAt.set(what, now);
  console.warn(`[calls] ${what} (${detail})`);
}
