/**
 * A stand-in for the server's JSON API: `routes['POST /login'] = { user }` answers with that, a function is called
 * with the request's body, and `fail(status, error)` refuses. Anything else is a network error.
 */
import { vi } from 'vitest';

type Answer = object | ((body: any) => unknown);
class Failure {
  constructor(
    readonly status: number,
    readonly body: object,
  ) {}
}
export const fail = (status: number, error: string, extra: object = {}) => new Failure(status, { error, ...extra });

export function fakeApi(routes: Record<string, Answer>) {
  const calls: { route: string; body: any }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const route = `${init.method ?? 'GET'} ${url.replace(/^\/api/, '')}`;
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ route, body });
      const answer = routes[route] ?? routes[route.split('?')[0]];
      if (!answer) throw new TypeError('Failed to fetch');
      const out = await (typeof answer === 'function' ? answer(body) : answer);
      return out instanceof Failure ? { ok: false, status: out.status, json: async () => out.body } : { ok: true, status: 200, json: async () => out };
    }),
  );
  return { routes, calls, last: (route: string) => calls.filter((c) => c.route === route).at(-1) };
}
