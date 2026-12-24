import type { IncomingHttpHeaders } from 'node:http';

/**
 * Whether a browser sent this request from our own pages. SameSite cookies aren't enough for that: a page on a sibling
 * subdomain counts as the same site, and WebSockets have no same-origin policy at all.
 */
export function fromOurPages({ origin, host, 'sec-fetch-site': site }: IncomingHttpHeaders): boolean {
  if (origin === undefined) {
    // Browsers leave Origin out of same-origin GETs (the first Socket.IO poll). Anything that sends neither header
    // isn't a browser, so there's no visitor to protect.
    return site === undefined || site === 'same-origin' || site === 'none';
  }
  try {
    return new URL(origin).host === host;
  } catch {
    return false; // 'null' and the like
  }
}
