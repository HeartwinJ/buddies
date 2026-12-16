import { compile, type Compiled, type FuseCategory } from './shortfuse-match.ts';
import { CATS_A } from './shortfuse-cats-a.ts';
import { CATS_B } from './shortfuse-cats-b.ts';
import { CATS_C } from './shortfuse-cats-c.ts';
import { CATS_D } from './shortfuse-cats-d.ts';

/** Every Short Fuse category: nature and food, geography, science and things, culture and people. */
export const FUSE_CATEGORIES: FuseCategory[] = [...CATS_A, ...CATS_B, ...CATS_C, ...CATS_D];

const BY_ID = new Map(FUSE_CATEGORIES.map((c) => [c.id, c]));
const cache = new Map<string, Compiled>();

/** The compiled category (cached), or undefined for an unknown id. */
export function category(id: string): Compiled | undefined {
  let c = cache.get(id);
  if (!c) {
    const src = BY_ID.get(id);
    if (!src) return undefined;
    c = compile(src);
    cache.set(id, c);
  }
  return c;
}
