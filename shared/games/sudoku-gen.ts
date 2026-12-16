/**
 * Sudoku puzzle generation and grading. Grids are 81 numbers, row-major; 0 is an empty cell.
 *
 * A puzzle is graded by the simplest set of techniques that solves it without guessing:
 *   1 = singles (a cell with one candidate left; a digit with one place left in a row, column or box)
 *   2 = also locked candidates (pointing / claiming) and naked and hidden pairs
 *   3 = needs more than that (longer chains of reasoning, or trial and error)
 * Every generated puzzle has exactly one solution.
 */

export type Grid = number[];

export const DIFFICULTIES = ['easy', 'medium', 'hard', 'expert'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

const ALL = 0x3fe; // bits 1..9
const bit = (d: number) => 1 << d;
const popcount = (m: number) => {
  let n = 0;
  while (m) {
    m &= m - 1;
    n++;
  }
  return n;
};
const lowDigit = (m: number) => 31 - Math.clz32(m & -m);

export const rowOf = (i: number) => Math.floor(i / 9);
export const colOf = (i: number) => i % 9;
export const boxOf = (i: number) => Math.floor(i / 27) * 3 + Math.floor((i % 9) / 3);

/** The 27 units (9 rows, 9 columns, 9 boxes), each a list of 9 cells. */
export const UNITS: number[][] = [
  ...Array.from({ length: 9 }, (_, r) => Array.from({ length: 9 }, (_, c) => r * 9 + c)),
  ...Array.from({ length: 9 }, (_, c) => Array.from({ length: 9 }, (_, r) => r * 9 + c)),
  ...Array.from({ length: 9 }, (_, b) =>
    Array.from({ length: 9 }, (_, k) => (Math.floor(b / 3) * 3 + Math.floor(k / 3)) * 9 + (b % 3) * 3 + (k % 3)),
  ),
];

/** The 20 cells that share a row, column or box with each cell. */
export const PEERS: number[][] = Array.from({ length: 81 }, (_, i) => {
  const out = new Set<number>();
  for (const u of UNITS) if (u.includes(i)) for (const j of u) if (j !== i) out.add(j);
  return [...out];
});

/** Cells whose digit appears again among their peers (empty cells never clash). */
export function clashes(values: Grid): Set<number> {
  const out = new Set<number>();
  for (let i = 0; i < 81; i++) {
    if (!values[i]) continue;
    for (const j of PEERS[i]) if (values[j] === values[i]) out.add(i);
  }
  return out;
}

/** Candidate bitmask per cell (0 for filled cells), or null when some empty cell has none. */
function candidates(g: Grid): number[] | null {
  const cand = Array(81).fill(0);
  for (let i = 0; i < 81; i++) {
    if (g[i]) continue;
    let m = ALL;
    for (const j of PEERS[i]) if (g[j]) m &= ~bit(g[j]);
    if (!m) return null;
    cand[i] = m;
  }
  return cand;
}

/** Number of solutions, counting no further than `limit`. */
export function countSolutions(puzzle: Grid, limit = 2): number {
  const g = puzzle.slice();
  for (let i = 0; i < 81; i++) if (g[i] && PEERS[i].some((j) => g[j] === g[i])) return 0;
  let found = 0;
  const go = (): void => {
    // The empty cell with the fewest candidates.
    let best = -1;
    let bestMask = 0;
    let bestN = 10;
    for (let i = 0; i < 81; i++) {
      if (g[i]) continue;
      let m = ALL;
      for (const j of PEERS[i]) if (g[j]) m &= ~bit(g[j]);
      const n = popcount(m);
      if (n < bestN) {
        best = i;
        bestMask = m;
        bestN = n;
        if (n <= 1) break;
      }
    }
    if (best < 0) {
      found++;
      return;
    }
    for (let d = 1; d <= 9 && found < limit; d++) {
      if (!(bestMask & bit(d))) continue;
      g[best] = d;
      go();
    }
    g[best] = 0;
  };
  go();
  return found;
}

/** A full valid grid, random. */
export function randomSolution(random: () => number): Grid {
  const g: Grid = Array(81).fill(0);
  const fill = (i: number): boolean => {
    if (i === 81) return true;
    let m = ALL;
    for (const j of PEERS[i]) if (g[j]) m &= ~bit(g[j]);
    const ds = shuffle(
      [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((d) => m & bit(d)),
      random,
    );
    for (const d of ds) {
      g[i] = d;
      if (fill(i + 1)) return true;
    }
    g[i] = 0;
    return false;
  };
  fill(0);
  return g;
}

function shuffle<T>(a: T[], random: () => number): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(random() * (i + 1)));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Solves as far as the techniques of `tier` (1 or 2) go without guessing. Returns true when the grid is
 * completely solved that way.
 */
export function logicSolves(puzzle: Grid, tier: 1 | 2): boolean {
  const g = puzzle.slice();
  const cand = candidates(g);
  if (!cand) return false;
  const place = (i: number, d: number) => {
    g[i] = d;
    cand[i] = 0;
    for (const j of PEERS[i]) cand[j] &= ~bit(d);
  };
  for (;;) {
    let progress = false;
    // Naked singles.
    for (let i = 0; i < 81; i++) {
      if (g[i]) continue;
      if (!cand[i]) return false;
      if (popcount(cand[i]) === 1) {
        place(i, lowDigit(cand[i]));
        progress = true;
      }
    }
    // Hidden singles.
    for (const u of UNITS)
      for (let d = 1; d <= 9; d++) {
        let spot = -1;
        let n = 0;
        for (const i of u) {
          if (g[i] === d) {
            n = -1;
            break;
          }
          if (cand[i] & bit(d)) {
            spot = i;
            n++;
          }
        }
        if (n === 1) {
          place(spot, d);
          progress = true;
        }
      }
    if (progress) continue;
    if (tier >= 2 && eliminate(g, cand)) continue;
    break;
  }
  return g.every((v) => v);
}

/** Tier-2 eliminations: locked candidates, naked pairs, hidden pairs. True if any candidate went. */
function eliminate(g: Grid, cand: number[]): boolean {
  let changed = false;
  const strike = (i: number, mask: number) => {
    if (cand[i] & mask) {
      cand[i] &= ~mask;
      changed = true;
    }
  };
  // Locked candidates: a digit confined to one line inside a box (or to one box inside a line).
  for (const u of UNITS)
    for (let d = 1; d <= 9; d++) {
      const spots = u.filter((i) => !g[i] && cand[i] & bit(d));
      if (spots.length < 2) continue;
      for (const other of UNITS) {
        if (other === u || !spots.every((i) => other.includes(i))) continue;
        for (const j of other) if (!u.includes(j)) strike(j, bit(d));
      }
    }
  for (const u of UNITS) {
    const open = u.filter((i) => !g[i]);
    // Naked pairs: two cells with the same two candidates.
    for (let a = 0; a < open.length; a++)
      for (let b = a + 1; b < open.length; b++) {
        const m = cand[open[a]];
        if (popcount(m) !== 2 || cand[open[b]] !== m) continue;
        for (const j of open) if (j !== open[a] && j !== open[b]) strike(j, m);
      }
    // Hidden pairs: two digits that only fit in the same two cells.
    for (let d1 = 1; d1 <= 9; d1++)
      for (let d2 = d1 + 1; d2 <= 9; d2++) {
        const s1 = open.filter((i) => cand[i] & bit(d1));
        const s2 = open.filter((i) => cand[i] & bit(d2));
        if (s1.length !== 2 || s2.length !== 2 || s1[0] !== s2[0] || s1[1] !== s2[1]) continue;
        for (const i of s1) strike(i, ALL & ~(bit(d1) | bit(d2)));
      }
  }
  return changed;
}

/** The simplest tier that solves the puzzle (see the header comment). */
export function grade(puzzle: Grid): 1 | 2 | 3 {
  if (logicSolves(puzzle, 1)) return 1;
  if (logicSolves(puzzle, 2)) return 2;
  return 3;
}

interface Recipe {
  /** Hardest tier a cell may be removed under. */
  tier: 1 | 2 | 3;
  /** Stop removing at this many clues. */
  clues: number;
  /** The finished puzzle should need at least this tier (best effort). */
  needs: 1 | 2 | 3;
}

const RECIPES: Record<Difficulty, Recipe> = {
  easy: { tier: 1, clues: 40, needs: 1 },
  medium: { tier: 1, clues: 31, needs: 1 },
  hard: { tier: 2, clues: 26, needs: 2 },
  expert: { tier: 3, clues: 17, needs: 3 },
};

const ATTEMPTS = 40;

/** Removes cells in rotationally symmetric pairs while the puzzle stays unique and within the recipe's tier. */
function carve(solution: Grid, r: Recipe, random: () => number): Grid {
  const p = solution.slice();
  let clues = 81;
  const order = shuffle(
    Array.from({ length: 41 }, (_, i) => i),
    random,
  );
  for (const i of order) {
    if (clues <= r.clues) break;
    const j = 80 - i;
    const saved = [p[i], p[j]];
    p[i] = 0;
    p[j] = 0;
    const ok = countSolutions(p, 2) === 1 && (r.tier === 3 || logicSolves(p, r.tier));
    if (ok) clues -= i === j ? 1 : 2;
    else [p[i], p[j]] = saved;
  }
  return p;
}

/** A new puzzle of the given difficulty, with its unique solution. */
export function generate(difficulty: Difficulty, random: () => number): { puzzle: Grid; solution: Grid } {
  const r = RECIPES[difficulty];
  let best: { puzzle: Grid; solution: Grid } | null = null;
  for (let a = 0; a < ATTEMPTS; a++) {
    const solution = randomSolution(random);
    const puzzle = carve(solution, r, random);
    best = { puzzle, solution };
    if (r.needs === 1 || grade(puzzle) >= r.needs) break;
  }
  return best!;
}

/** Small deterministic PRNG (mulberry32). */
export function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A 32-bit hash of a string (FNV-1a), for daily seeds. */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
