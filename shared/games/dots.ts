import type { GameModule, PlayerId } from './types.ts';

type Owner = 0 | 1 | null; // seat index

export const DOTS_SIZES = [3, 4, 5, 6] as const;

export type Dir = 'h' | 'v';

export interface DotsState {
  seats: PlayerId[];
  /** Boxes per side (the board has n+1 × n+1 dots). */
  n: number;
  /** Horizontal edges: (n+1) rows × n cols, index r * n + c joins dot (r,c)–(r,c+1). Value = who drew it. */
  h: Owner[];
  /** Vertical edges: n rows × (n+1) cols, index r * (n+1) + c joins dot (r,c)–(r+1,c). */
  v: Owner[];
  /** Boxes: n × n, index r * n + c. Value = who completed it. */
  boxes: Owner[];
  scores: [number, number];
  turn: 0 | 1;
  lastLine: { dir: Dir; r: number; c: number } | null;
  /** Boxes completed by the last line (for animation). */
  lastBoxes: number[];
  moves: number;
}

export type DotsAction = { type: 'line'; dir: Dir; r: number; c: number };

export interface DotsView extends DotsState {}

function boxComplete(s: DotsState, r: number, c: number): boolean {
  const { n } = s;
  return (
    s.h[r * n + c] !== null &&
    s.h[(r + 1) * n + c] !== null &&
    s.v[r * (n + 1) + c] !== null &&
    s.v[r * (n + 1) + c + 1] !== null
  );
}

/** Boxes adjacent to an edge, as [r, c] pairs inside the board. */
export function adjacentBoxes(n: number, dir: Dir, r: number, c: number): [number, number][] {
  const out: [number, number][] =
    dir === 'h'
      ? [
          [r - 1, c],
          [r, c],
        ]
      : [
          [r, c - 1],
          [r, c],
        ];
  return out.filter(([br, bc]) => br >= 0 && br < n && bc >= 0 && bc < n);
}

export const dots: GameModule<DotsState, DotsAction, DotsView> = {
  meta: {
    id: 'dots',
    name: 'Dots and Boxes',
    description: 'Take turns drawing lines. Close a box to claim it and go again.',
    icon: '🔲',
    minPlayers: 2,
    maxPlayers: 2,
    options: [
      {
        key: 'size',
        label: 'Boxes',
        type: 'select',
        choices: DOTS_SIZES.map((n) => ({ value: n, label: `${n}×${n}` })),
        default: 4,
      },
    ],
  },

  setup({ players, options }) {
    const n = (DOTS_SIZES as readonly number[]).includes(Number(options.size)) ? Number(options.size) : 4;
    return {
      seats: players.slice(0, 2),
      n,
      h: Array((n + 1) * n).fill(null),
      v: Array(n * (n + 1)).fill(null),
      boxes: Array(n * n).fill(null),
      scores: [0, 0],
      turn: 0,
      lastLine: null,
      lastBoxes: [],
      moves: 0,
    };
  },

  action(state, playerId, action) {
    if (dots.result(state)) return { error: 'Game is over' };
    const seat = state.seats.indexOf(playerId);
    if (seat === -1) return { error: 'You are not playing' };
    if (seat !== state.turn) return { error: 'Not your turn' };
    if (action?.type !== 'line') return { error: 'Unknown action' };
    const { dir, r, c } = action;
    const { n } = state;
    if (dir !== 'h' && dir !== 'v') return { error: 'Invalid line' };
    if (!Number.isInteger(r) || !Number.isInteger(c)) return { error: 'Invalid line' };
    const [rows, cols] = dir === 'h' ? [n + 1, n] : [n, n + 1];
    if (r < 0 || c < 0 || r >= rows || c >= cols) return { error: 'Invalid line' };
    const edges = dir === 'h' ? state.h : state.v;
    const idx = r * cols + c;
    if (edges[idx] !== null) return { error: 'That line is already drawn' };

    edges[idx] = seat as 0 | 1;
    state.lastLine = { dir, r, c };
    state.moves++;
    state.lastBoxes = [];
    for (const [br, bc] of adjacentBoxes(n, dir, r, c)) {
      const b = br * n + bc;
      if (state.boxes[b] === null && boxComplete(state, br, bc)) {
        state.boxes[b] = seat as 0 | 1;
        state.scores[seat]++;
        state.lastBoxes.push(b);
      }
    }
    // Completing a box earns another turn.
    if (state.lastBoxes.length === 0) state.turn = (1 - state.turn) as 0 | 1;
    return { state };
  },

  view(state) {
    return state;
  },

  result(state) {
    if (state.boxes.some((b) => b === null)) return null;
    const [a, b] = state.scores;
    const summary = `${Math.max(a, b)}–${Math.min(a, b)}`;
    if (a === b) return { winners: [], draw: true, summary: `${a}–${b} tie` };
    return { winners: [state.seats[a > b ? 0 : 1]], summary: `Won ${summary} on boxes` };
  },
};
