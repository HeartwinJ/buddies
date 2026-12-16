/**
 * Short Fuse answer lists and matching.
 *
 * A category lists its accepted answers in three familiarity tiers. Each tier is one string of entries
 * separated by '|'; an entry is the answer as shown, optionally followed by aliases after '/', e.g.
 * 'eggplant/aubergine/brinjal'. One rare answer is the category's hidden gem.
 *
 * Matching is forgiving: case, accents, punctuation, spaces, a leading "the", a trailing plural 's' and a
 * small typo (one edit for 5+ letters, two for 10+) are all fine, as long as the guess is closer to one
 * answer than to any other.
 */

export interface FuseCategory {
  id: string;
  name: string;
  common: string;
  uncommon: string;
  rare: string;
  /** The display name of one rare answer, exactly as written in `rare`. */
  gem: string;
}

export type Tier = 1 | 2 | 3;

export interface Answer {
  /** Index of the answer within its category. */
  id: number;
  display: string;
  tier: Tier;
  /** Normalized forms (display name and aliases). */
  keys: string[];
}

export interface Compiled {
  id: string;
  name: string;
  answers: Answer[];
  gem: number;
  /** Normalized key → answer id. */
  exact: Map<string, number>;
}

/** Lower-case, accents and punctuation off, no spaces, no leading "the", no trailing plural s. */
export function normalize(s: string): string {
  let t = s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, 'and')
    // C++, C#, F#: keep the symbols that make a name.
    .replace(/\+\+/g, 'plusplus')
    .replace(/#/g, 'sharp')
    .trim()
    .replace(/^the\s+/, '')
    .replace(/[^a-z0-9]/g, '');
  if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss')) t = t.slice(0, -1);
  return t;
}

export function compile(c: FuseCategory): Compiled {
  const answers: Answer[] = [];
  const exact = new Map<string, number>();
  ([c.common, c.uncommon, c.rare] as const).forEach((list, k) => {
    for (const entry of list.split('|')) {
      const names = entry
        .split('/')
        .map((n) => n.trim())
        .filter(Boolean);
      if (!names.length) continue;
      const id = answers.length;
      const keys = [...new Set(names.map(normalize).filter(Boolean))];
      answers.push({ id, display: names[0], tier: (k + 1) as Tier, keys });
      for (const key of keys) if (!exact.has(key)) exact.set(key, id);
    }
  });
  const gem = answers.findIndex((a) => a.display === c.gem);
  return { id: c.id, name: c.name, answers, gem, exact };
}

/** Optimal string alignment distance, giving up (returning max + 1) once it is over `max`. */
export function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const prev2: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur.push(v);
      rowMin = Math.min(rowMin, v);
    }
    if (rowMin > max) return max + 1;
    prev2.splice(0, prev2.length, ...prev);
    prev = cur;
  }
  return prev[b.length];
}

/** Typo allowance for a guess of this many (normalized) characters. */
export const allowance = (n: number) => (n >= 10 ? 2 : n >= 5 ? 1 : 0);

/** The answer a guess means, or null. A typo only counts when exactly one answer is that close. */
export function match(c: Compiled, guess: string): Answer | null {
  const g = normalize(guess);
  if (!g) return null;
  const hit = c.exact.get(g);
  if (hit !== undefined) return c.answers[hit];
  const max = allowance(g.length);
  if (!max) return null;
  let best: Answer | null = null;
  let bestD = max + 1;
  let tie = false;
  for (const a of c.answers)
    for (const k of a.keys) {
      if (allowance(k.length) === 0) continue;
      const d = distance(g, k, Math.min(max, bestD));
      if (d < bestD) {
        best = a;
        bestD = d;
        tie = false;
      } else if (d === bestD && best && best.id !== a.id) tie = true;
    }
  return best && !tie ? best : null;
}
