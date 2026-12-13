import type { GameModule, PlayerId } from './types.ts';

/**
 * Cornerstone: a territory game with polyomino pieces. Every colour has the same 21 pieces (all the shapes
 * of 1–5 squares, 89 squares in all). A colour's first piece covers its start square; every later piece must
 * touch a piece of the same colour corner to corner and never along a side. Colours that can't place a piece
 * are out; when nobody can place, the colour with the fewest squares left in hand wins.
 *
 * Colours: 4 on the big board (start corners clockwise from top-left). 4 players → one each; 3 players → the
 * spare colour is played in turn by everyone (scoring for nobody) or left out; 2 players → two colours each on
 * the big board, or one each on the small 14×14 board.
 */

export type Cell = [number, number];

/** Piece shapes, drawn row by row ('X' = square). Index = piece id. */
const SHAPES = [
  'X',
  'XX',
  'XXX',
  'X.|XX',
  'XXXX',
  'XX|XX',
  'XXX|.X.',
  'X..|XXX',
  '.XX|XX.',
  '.XX|XX.|.X.',
  'XXXXX',
  'X...|XXXX',
  'XX..|.XXX',
  'XX|XX|X.',
  'XXX|.X.|.X.',
  'X.X|XXX',
  'X..|X..|XXX',
  'X..|XX.|.XX',
  '.X.|XXX|.X.',
  '.X..|XXXX',
  'XX.|.X.|.XX',
] as const;

export const PIECES: Cell[][] = SHAPES.map((s) =>
  s.split('|').flatMap((row, r) => [...row].flatMap((ch, c) => (ch === 'X' ? [[r, c] as Cell] : []))),
);
export const PIECE_COUNT = PIECES.length;
export const TOTAL_SQUARES = PIECES.reduce((n, p) => n + p.length, 0);

/** Shifts cells so the smallest row and column are 0, sorted row-major. */
export function normalize(cells: Cell[]): Cell[] {
  const r0 = Math.min(...cells.map((c) => c[0]));
  const c0 = Math.min(...cells.map((c) => c[1]));
  return cells.map(([r, c]) => [r - r0, c - c0] as Cell).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

/** Piece `id` turned `rot` quarter turns clockwise, mirrored left–right first when `flip`; normalized. */
export function transform(id: number, rot: number, flip: boolean): Cell[] {
  let cells = PIECES[id].map(([r, c]) => [r, flip ? -c : c] as Cell);
  for (let k = 0; k < ((rot % 4) + 4) % 4; k++) cells = cells.map(([r, c]) => [c, -r] as Cell);
  return normalize(cells);
}

export interface Orientation {
  rot: number;
  flip: boolean;
  cells: Cell[];
}

const keyOf = (cells: Cell[]) => cells.map((c) => c.join(',')).join(';');

/** The distinct orientations of every piece (1 for the square piece, up to 8). */
export const ORIENTATIONS: Orientation[][] = PIECES.map((_, id) => {
  const seen = new Set<string>();
  const out: Orientation[] = [];
  for (const flip of [false, true])
    for (let rot = 0; rot < 4; rot++) {
      const cells = transform(id, rot, flip);
      const k = keyOf(cells);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ rot, flip, cells });
    }
  return out;
});

/** Empty square on the board. */
export const EMPTY = -1;

export interface CornerstoneMove {
  colour: number;
  piece: number;
  cells: number[];
  /** Who placed it. */
  by: PlayerId;
}

export interface CornerstoneState {
  size: number;
  /** Board squares row-major: EMPTY or a colour index. */
  board: number[];
  /** Start square per colour. */
  starts: number[];
  /** Owner per colour; null = the shared spare colour (3 players), played in turn by everyone. */
  owners: (PlayerId | null)[];
  /** Seated players in turn order. */
  players: PlayerId[];
  /** Pieces still in hand per colour (piece ids). */
  hands: number[][];
  /** Colours that can no longer place a piece. */
  out: boolean[];
  /** The last piece each colour placed (for the bonus for finishing on the single square). */
  lastPiece: (number | null)[];
  /** Colour to move. */
  turn: number;
  /** Next player (index into players) to play the shared colour. */
  sharedNext: number;
  moveNo: number;
  lastMove: CornerstoneMove | null;
  /** Colours that ran out of moves as a result of the last move (for the "out of moves" banner). */
  newlyOut: number[];
  over: boolean;
}

export type CornerstoneAction = { type: 'place'; piece: number; rot: number; flip: boolean; row: number; col: number };

export interface CornerstoneView extends CornerstoneState {
  /** Who places the colour to move (resolves the shared colour). Null once the game is over. */
  mover: PlayerId | null;
  /** Score per colour so far (−squares in hand, plus the bonuses for placing everything). */
  colourScores: number[];
  /** Score per player (their own colours; the shared colour scores for nobody). */
  scores: Record<PlayerId, number>;
  /** Pieces of the colour to move that fit somewhere (empty when over). */
  playable: number[];
}

/** Squares of a colour's remaining pieces. */
export const squaresLeft = (hand: number[]) => hand.reduce((n, id) => n + PIECES[id].length, 0);

export function colourScore(s: Pick<CornerstoneState, 'hands' | 'lastPiece'>, colour: number): number {
  const hand = s.hands[colour];
  if (hand.length) return -squaresLeft(hand);
  return 15 + (s.lastPiece[colour] === 0 ? 5 : 0);
}

/** Squares of an orientation placed with its top-left at (row, col), or null if any falls off the board. */
export function placedCells(size: number, cells: Cell[], row: number, col: number): number[] | null {
  const out: number[] = [];
  for (const [r, c] of cells) {
    const rr = row + r;
    const cc = col + c;
    if (rr < 0 || cc < 0 || rr >= size || cc >= size) return null;
    out.push(rr * size + cc);
  }
  return out;
}

function sideTouchesOwn(board: number[], size: number, i: number, colour: number) {
  const r = Math.floor(i / size);
  const c = i % size;
  return (
    (r > 0 && board[i - size] === colour) ||
    (r < size - 1 && board[i + size] === colour) ||
    (c > 0 && board[i - 1] === colour) ||
    (c < size - 1 && board[i + 1] === colour)
  );
}

function cornerTouchesOwn(board: number[], size: number, i: number, colour: number) {
  const r = Math.floor(i / size);
  const c = i % size;
  for (const [dr, dc] of [[-1, -1], [-1, 1], [1, -1], [1, 1]])
    if (r + dr >= 0 && r + dr < size && c + dc >= 0 && c + dc < size && board[(r + dr) * size + c + dc] === colour) return true;
  return false;
}

type BoardInfo = Pick<CornerstoneState, 'board' | 'size' | 'starts' | 'hands'>;

const isFirst = (s: BoardInfo, colour: number) => s.hands[colour].length === PIECE_COUNT;

/** Why placing these squares for `colour` is illegal, or null when it's fine. */
export function placementError(s: BoardInfo, colour: number, squares: number[] | null): string | null {
  if (!squares) return 'That doesn’t fit on the board';
  for (const i of squares) if (s.board[i] !== EMPTY) return 'That covers another piece';
  if (isFirst(s, colour)) return squares.includes(s.starts[colour]) ? null : 'Your first piece must cover your start square';
  for (const i of squares) if (sideTouchesOwn(s.board, s.size, i, colour)) return 'Pieces of the same colour can’t touch along a side';
  return squares.some((i) => cornerTouchesOwn(s.board, s.size, i, colour)) ? null : 'It must touch your colour corner to corner';
}

/** Empty squares a new piece of `colour` could grow from: its start square, or the free diagonal corners. */
export function cornerSquares(s: BoardInfo, colour: number): number[] {
  if (isFirst(s, colour)) return s.board[s.starts[colour]] === EMPTY ? [s.starts[colour]] : [];
  const out: number[] = [];
  for (let i = 0; i < s.board.length; i++)
    if (s.board[i] === EMPTY && cornerTouchesOwn(s.board, s.size, i, colour) && !sideTouchesOwn(s.board, s.size, i, colour)) out.push(i);
  return out;
}

export interface Placement {
  piece: number;
  rot: number;
  flip: boolean;
  row: number;
  col: number;
  cells: number[];
}

/**
 * Legal placements of `colour`, optionally just for some pieces. With `firstPerPiece`, stops at the first
 * placement found for each piece (enough to tell which pieces fit).
 */
export function placements(s: BoardInfo, colour: number, opts: { pieces?: number[]; firstPerPiece?: boolean; limit?: number } = {}): Placement[] {
  const out: Placement[] = [];
  const corners = cornerSquares(s, colour);
  if (!corners.length) return out;
  const seen = new Set<string>();
  for (const piece of opts.pieces ?? s.hands[colour]) {
    let found = false;
    for (const o of ORIENTATIONS[piece]) {
      for (const corner of corners) {
        const cr = Math.floor(corner / s.size);
        const cc = corner % s.size;
        for (const [r, c] of o.cells) {
          const row = cr - r;
          const col = cc - c;
          const squares = placedCells(s.size, o.cells, row, col);
          if (placementError(s, colour, squares)) continue;
          const k = `${piece}:${o.rot}:${o.flip}:${row}:${col}`;
          if (seen.has(k)) continue;
          seen.add(k);
          out.push({ piece, rot: o.rot, flip: o.flip, row, col, cells: squares! });
          found = true;
          if (opts.limit && out.length >= opts.limit) return out;
          if (opts.firstPerPiece) break;
        }
        if (found && opts.firstPerPiece) break;
      }
      if (found && opts.firstPerPiece) break;
    }
  }
  return out;
}

export const canMove = (s: BoardInfo, colour: number) => placements(s, colour, { limit: 1 }).length > 0;

/** Pieces of `colour` that fit somewhere right now. */
export const playablePieces = (s: BoardInfo, colour: number) => placements(s, colour, { firstPerPiece: true }).map((p) => p.piece);

/** Who places the colour to move. */
export function moverOf(s: CornerstoneState): PlayerId | null {
  if (s.over) return null;
  return s.owners[s.turn] ?? s.players[s.sharedNext % s.players.length];
}

/** Player scores: each player's own colours added up (the shared colour scores for nobody). */
export function playerScores(s: CornerstoneState): Record<PlayerId, number> {
  const out: Record<PlayerId, number> = Object.fromEntries(s.players.map((p) => [p, 0]));
  s.owners.forEach((p, colour) => {
    if (p) out[p] += colourScore(s, colour);
  });
  return out;
}

/** After a move by the colour `s.turn`: mark colours that can't move as out and pass the turn on. */
function advance(s: CornerstoneState) {
  const n = s.owners.length;
  if (s.owners[s.turn] === null) s.sharedNext = (s.sharedNext + 1) % s.players.length;
  s.newlyOut = [];
  for (let colour = 0; colour < n; colour++) {
    if (s.out[colour] || canMove(s, colour)) continue;
    s.out[colour] = true;
    s.newlyOut.push(colour);
  }
  for (let k = 1; k <= n; k++) {
    const next = (s.turn + k) % n;
    if (!s.out[next]) {
      s.turn = next;
      return;
    }
  }
  s.over = true;
}

export const cornerstone: GameModule<CornerstoneState, CornerstoneAction, CornerstoneView> = {
  meta: {
    id: 'cornerstone',
    name: 'Cornerstone',
    description: 'Claim the board corner to corner with 21 pieces. Fewest squares left wins.',
    icon: '🧩',
    minPlayers: 2,
    maxPlayers: 4,
    options: [
      {
        key: 'duo',
        label: 'With 2 players',
        type: 'select',
        choices: [
          { value: 'two', label: 'Two colours each, big board' },
          { value: 'small', label: 'One colour each, small board' },
        ],
        default: 'two',
      },
      {
        key: 'spare',
        label: 'With 3 players',
        type: 'select',
        choices: [
          { value: 'shared', label: 'Take turns with the 4th colour' },
          { value: 'none', label: 'Leave the 4th colour out' },
        ],
        default: 'shared',
      },
    ],
  },

  setup({ players, options }) {
    const seats = players.slice(0, 4);
    let size = 20;
    let owners: (PlayerId | null)[];
    if (seats.length === 2) {
      if (options.duo === 'small') {
        size = 14;
        owners = [seats[0], seats[1]];
      } else owners = [seats[0], seats[1], seats[0], seats[1]];
    } else if (seats.length === 3) owners = options.spare === 'none' ? [...seats] : [...seats, null];
    else owners = [...seats];
    const m = size - 1;
    // Big board: corners clockwise from top-left. Small board: two squares near opposite corners.
    const starts = size === 14 ? [4 * size + 4, 9 * size + 9] : [0, m, m * size + m, m * size];
    return {
      size,
      board: Array(size * size).fill(EMPTY),
      starts: starts.slice(0, owners.length),
      owners,
      players: seats,
      hands: owners.map(() => PIECES.map((_, i) => i)),
      out: owners.map(() => false),
      lastPiece: owners.map(() => null),
      turn: 0,
      sharedNext: 0,
      moveNo: 0,
      lastMove: null,
      newlyOut: [],
      over: false,
    };
  },

  action(state, playerId, action) {
    if (state.over) return { error: 'Game is over' };
    if (!state.players.includes(playerId)) return { error: 'You are not playing' };
    if (moverOf(state) !== playerId) return { error: 'Not your turn' };
    if (action?.type !== 'place') return { error: 'Unknown action' };
    const { piece, rot, flip, row, col } = action;
    if (!Number.isInteger(piece) || piece < 0 || piece >= PIECE_COUNT) return { error: 'Unknown piece' };
    if (!Number.isInteger(rot) || typeof flip !== 'boolean' || !Number.isInteger(row) || !Number.isInteger(col))
      return { error: 'Invalid placement' };
    const colour = state.turn;
    const hand = state.hands[colour];
    if (!hand.includes(piece)) return { error: 'That piece has been played' };
    const squares = placedCells(state.size, transform(piece, rot, flip), row, col);
    const err = placementError(state, colour, squares);
    if (err) return { error: err };

    for (const i of squares!) state.board[i] = colour;
    state.hands[colour] = hand.filter((p) => p !== piece);
    state.lastPiece[colour] = piece;
    state.moveNo++;
    state.lastMove = { colour, piece, cells: squares!, by: playerId };
    advance(state);
    return { state };
  },

  view(state) {
    const colourScores = state.owners.map((_, c) => colourScore(state, c));
    return {
      ...state,
      mover: moverOf(state),
      colourScores,
      scores: playerScores(state),
      playable: state.over ? [] : playablePieces(state, state.turn),
    };
  },

  result(state) {
    if (!state.over) return null;
    const scores = playerScores(state);
    const best = Math.max(...Object.values(scores));
    const winners = state.players.filter((p) => scores[p] === best);
    const fmt = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');
    const line = [...state.players]
      .sort((a, b) => scores[b] - scores[a])
      .map((p) => fmt(scores[p]))
      .join(' · ');
    if (winners.length === state.players.length) return { winners: [], draw: true, summary: `Level on ${fmt(best)}` };
    return { winners, summary: `Scores ${line}` };
  },

  turnTimer: {
    waiting: (s) => {
      const p = moverOf(s);
      return p ? { player: p, key: `${s.moveNo}` } : null;
    },
    timeout(s, player, random) {
      // Place one of the biggest pieces that fits, somewhere at random.
      const fits = playablePieces(s, s.turn);
      const biggest = Math.max(...fits.map((id) => PIECES[id].length));
      const all = placements(s, s.turn, { pieces: fits.filter((id) => PIECES[id].length === biggest) });
      const p = all[Math.min(all.length - 1, Math.floor(random() * all.length))];
      return cornerstone.action(s, player, { type: 'place', piece: p.piece, rot: p.rot, flip: p.flip, row: p.row, col: p.col }, random);
    },
  },
};
