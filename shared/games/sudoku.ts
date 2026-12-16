import type { GameEvent, GameModule, PlayerId } from './types.ts';
import { DIFFICULTIES, PEERS, generate, hashString, seeded, type Difficulty, type Grid } from './sudoku-gen.ts';

/**
 * Sudoku for a group. Fill the 9×9 grid so every row, column and 3×3 box holds 1–9 once.
 *
 * Co-op: everyone works on one shared grid (notes included) and sees where the others are.
 * Race: everyone gets the same puzzle on a private grid and sees only the others' progress. Times are
 * counted from when each player started; hints (and mistakes, when checking against the solution) add a
 * time penalty. The game ends when everyone has finished or given up.
 *
 * Checking: 'clash' marks digits that repeat in a row, column or box (the client works these out);
 * 'strict' also checks every digit against the solution, counts wrong ones as mistakes and locks right ones.
 */

export const clock = { now: () => Date.now() };

/** Seconds added to a racer's time per hint or mistake. */
export const PENALTY_S = 30;
/** The key of the one shared board in co-op. */
export const SHARED = '*';

export type Mode = 'coop' | 'race';
export type Checking = 'clash' | 'strict';

export interface Board {
  values: Grid;
  /** Pencil notes per cell, a bitmask of digits (bit d = digit d). */
  notes: number[];
  /** Who placed each digit (null for givens and empty cells). */
  by: (PlayerId | null)[];
  /** Cells filled by a hint (locked, like givens). */
  hinted: number[];
  mistakes: number;
  hints: number;
  startedAt: number;
  finishedAt: number | null;
  gaveUp: boolean;
}

export interface SudokuState {
  mode: Mode;
  difficulty: Difficulty;
  checking: Checking;
  hintsOn: boolean;
  daily: string | null;
  puzzle: Grid;
  solution: Grid;
  players: PlayerId[];
  /** Co-op: one board under SHARED. Race: one per player. */
  boards: Record<string, Board>;
  /** Co-op: the cell each player has selected. */
  cursors: Record<PlayerId, number | null>;
  /** Race: players in the order they finished (not those who gave up). */
  finishOrder: PlayerId[];
  over: boolean;
}

export type SudokuAction =
  | { type: 'set'; cell: number; value: number }
  | { type: 'note'; cell: number; value: number }
  | { type: 'hint'; cell?: number | null }
  | { type: 'cursor'; cell: number | null }
  | { type: 'giveup' };

export interface BoardView extends Omit<Board, 'hinted'> {
  hinted: number[];
  /** Strict checking: cells holding a wrong digit. */
  wrong: number[];
}

export interface RacerView {
  id: PlayerId;
  /** Share of the empty cells filled, 0–1 (digits, right or not). */
  progress: number;
  /** Final time in ms with penalties, once finished. */
  time: number | null;
  gaveUp: boolean;
  mistakes: number;
  hints: number;
  startedAt: number;
}

export interface SudokuView {
  mode: Mode;
  difficulty: Difficulty;
  checking: Checking;
  hintsOn: boolean;
  daily: string | null;
  puzzle: Grid;
  players: PlayerId[];
  /** The board you play on (the shared one in co-op; yours in a race; null for race spectators). */
  board: BoardView | null;
  cursors: Record<PlayerId, number | null>;
  racers: RacerView[];
  finishOrder: PlayerId[];
  over: boolean;
  /** Only once the game is over. */
  solution: Grid | null;
}

const isCell = (c: unknown): c is number => Number.isInteger(c) && (c as number) >= 0 && (c as number) < 81;
const isDigit = (d: unknown): d is number => Number.isInteger(d) && (d as number) >= 1 && (d as number) <= 9;

function newBoard(puzzle: Grid, now: number): Board {
  return {
    values: puzzle.slice(),
    notes: Array(81).fill(0),
    by: Array(81).fill(null),
    hinted: [],
    mistakes: 0,
    hints: 0,
    startedAt: now,
    finishedAt: null,
    gaveUp: false,
  };
}

/** Today's date (server time) as YYYY-MM-DD. */
export function today(now = clock.now()): string {
  const d = new Date(now);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const boardKey = (s: SudokuState, p: PlayerId) => (s.mode === 'coop' ? SHARED : p);

/** Whether a cell can't be changed: a given, a hint, or (strict checking) a right digit. */
export function locked(s: Pick<SudokuState, 'puzzle' | 'solution' | 'checking'>, b: Board, cell: number): boolean {
  if (s.puzzle[cell] || b.hinted.includes(cell)) return true;
  return s.checking === 'strict' && b.values[cell] === s.solution[cell];
}

const solved = (s: SudokuState, b: Board) => b.values.every((v, i) => v === s.solution[i]);

/** Final race time in ms, penalties included. */
export function raceTime(s: Pick<SudokuState, 'checking'>, b: Board): number | null {
  if (b.finishedAt === null) return null;
  const penalties = b.hints + (s.checking === 'strict' ? b.mistakes : 0);
  return b.finishedAt - b.startedAt + penalties * PENALTY_S * 1000;
}

export function fmtTime(ms: number): string {
  const t = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

function checkOver(s: SudokuState) {
  if (s.mode === 'coop') s.over = solved(s, s.boards[SHARED]);
  else s.over = s.players.length > 0 && s.players.every((p) => s.boards[p] && (s.boards[p].finishedAt !== null || s.boards[p].gaveUp));
}

/** After a board changes: record a finish. Returns events for the finish. */
function afterChange(s: SudokuState, key: string, who: PlayerId): GameEvent[] {
  const b = s.boards[key];
  const events: GameEvent[] = [];
  if (b.finishedAt === null && solved(s, b)) {
    b.finishedAt = clock.now();
    if (s.mode === 'race') {
      s.finishOrder.push(who);
      events.push({ to: 'all', data: { t: 'finished', p: who, place: s.finishOrder.length } });
    }
  }
  checkOver(s);
  return events;
}

export const sudoku: GameModule<SudokuState, SudokuAction, SudokuView> = {
  meta: {
    id: 'sudoku',
    name: 'Sudoku',
    description: 'Fill the grid with 1–9. Solve one together, or race on the same puzzle.',
    icon: '🔢',
    minPlayers: 1,
    maxPlayers: 8,
    joinMidGame: true,
    options: [
      {
        key: 'mode',
        label: 'Mode',
        type: 'select',
        choices: [
          { value: 'coop', label: 'Co-op: one shared grid' },
          { value: 'race', label: 'Race: same puzzle, own grids' },
        ],
        default: 'coop',
      },
      {
        key: 'difficulty',
        label: 'Difficulty',
        type: 'select',
        choices: DIFFICULTIES.map((d) => ({ value: d, label: d[0].toUpperCase() + d.slice(1) })),
        default: 'medium',
      },
      {
        key: 'checking',
        label: 'Checking',
        type: 'select',
        choices: [
          { value: 'clash', label: 'Show clashing digits' },
          { value: 'strict', label: 'Check against the solution' },
        ],
        default: 'clash',
      },
      {
        key: 'hints',
        label: 'Hints',
        type: 'select',
        choices: [
          { value: 'on', label: 'Allowed' },
          { value: 'off', label: 'Off' },
        ],
        default: 'on',
      },
      {
        key: 'puzzle',
        label: 'Puzzle',
        type: 'select',
        choices: [
          { value: 'fresh', label: 'A new one' },
          { value: 'daily', label: 'Today’s puzzle' },
        ],
        default: 'fresh',
      },
    ],
  },

  setup({ players, options, random }) {
    const difficulty = (DIFFICULTIES as readonly string[]).includes(options.difficulty as string) ? (options.difficulty as Difficulty) : 'medium';
    const mode: Mode = options.mode === 'race' ? 'race' : 'coop';
    const now = clock.now();
    const daily = options.puzzle === 'daily' ? today(now) : null;
    const { puzzle, solution } = generate(difficulty, daily ? seeded(hashString(`${daily}:${difficulty}`)) : random);
    const boards: Record<string, Board> = {};
    if (mode === 'coop') boards[SHARED] = newBoard(puzzle, now);
    else for (const p of players) boards[p] = newBoard(puzzle, now);
    return {
      mode,
      difficulty,
      checking: options.checking === 'strict' ? 'strict' : 'clash',
      hintsOn: options.hints !== 'off',
      daily,
      puzzle,
      solution,
      players: [...players],
      boards,
      cursors: Object.fromEntries(players.map((p) => [p, null])),
      finishOrder: [],
      over: false,
    };
  },

  action(s, playerId, action) {
    if (s.over) return { error: 'Game is over' };
    if (!s.players.includes(playerId)) return { error: 'You are not playing' };
    const key = boardKey(s, playerId);
    const b = s.boards[key];
    if (b.finishedAt !== null || b.gaveUp) return { error: 'You’re done with this puzzle' };

    switch (action?.type) {
      case 'cursor': {
        if (action.cell !== null && !isCell(action.cell)) return { error: 'Invalid cell' };
        s.cursors[playerId] = action.cell;
        // Only co-op shows cursors; in a race nobody else needs to know.
        return s.mode === 'coop' ? { state: s } : { state: s, skipView: true };
      }
      case 'set': {
        const { cell, value } = action;
        if (!isCell(cell) || !(value === 0 || isDigit(value))) return { error: 'Invalid move' };
        if (locked(s, b, cell)) return { error: 'That cell is fixed' };
        if (b.values[cell] === value) return { state: s, skipView: true };
        b.values[cell] = value;
        b.by[cell] = value ? playerId : null;
        b.notes[cell] = 0;
        const events: GameEvent[] = [];
        if (value) {
          const wrong = value !== s.solution[cell];
          if (s.checking === 'strict' && wrong) {
            b.mistakes++;
            events.push({ to: s.mode === 'coop' ? 'all' : playerId, data: { t: 'mistake', p: playerId, cell } });
          } else for (const j of PEERS[cell]) b.notes[j] &= ~(1 << value);
        }
        events.push(...afterChange(s, key, playerId));
        return { state: s, events };
      }
      case 'note': {
        const { cell, value } = action;
        if (!isCell(cell) || !isDigit(value)) return { error: 'Invalid note' };
        if (b.values[cell]) return { error: 'That cell has a digit' };
        b.notes[cell] ^= 1 << value;
        return { state: s };
      }
      case 'hint': {
        if (!s.hintsOn) return { error: 'Hints are off' };
        const open = (i: number) => b.values[i] !== s.solution[i];
        let cell = isCell(action.cell) && open(action.cell) ? action.cell : -1;
        if (cell < 0) {
          // The open cell with the fewest candidates (the easiest next step), first one on ties.
          let best = 10;
          for (let i = 0; i < 81; i++) {
            if (!open(i)) continue;
            const used = new Set(PEERS[i].map((j) => b.values[j]));
            const n = 9 - [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((d) => used.has(d)).length;
            if (n < best) {
              best = n;
              cell = i;
            }
          }
        }
        /* v8 ignore next -- an unsolved board always has an open cell */
        if (cell < 0) return { error: 'Nothing to hint' };
        const d = s.solution[cell];
        b.values[cell] = d;
        b.by[cell] = null;
        b.notes[cell] = 0;
        b.hinted.push(cell);
        b.hints++;
        for (const j of PEERS[cell]) b.notes[j] &= ~(1 << d);
        const events: GameEvent[] = [{ to: s.mode === 'coop' ? 'all' : playerId, data: { t: 'hint', p: playerId, cell } }];
        events.push(...afterChange(s, key, playerId));
        return { state: s, events };
      }
      case 'giveup': {
        if (s.mode !== 'race') return { error: 'Only in a race' };
        b.gaveUp = true;
        checkOver(s);
        return { state: s };
      }
      default:
        return { error: 'Unknown action' };
    }
  },

  view(s, playerId) {
    const key = playerId && s.players.includes(playerId) ? boardKey(s, playerId) : s.mode === 'coop' ? SHARED : null;
    const b = key ? s.boards[key] : null;
    const board: BoardView | null = b && {
      ...b,
      values: b.values.slice(),
      notes: b.notes.slice(),
      by: b.by.slice(),
      hinted: b.hinted.slice(),
      wrong: s.checking === 'strict' ? b.values.flatMap((v, i) => (v && v !== s.solution[i] ? [i] : [])) : [],
    };
    const empties = s.puzzle.filter((v) => !v).length;
    const racers: RacerView[] = s.players.map((p) => {
      const pb = s.boards[boardKey(s, p)];
      const filled = pb.values.filter((v, i) => v && !s.puzzle[i]).length;
      return {
        id: p,
        progress: empties ? filled / empties : 1,
        time: s.mode === 'race' ? raceTime(s, pb) : null,
        gaveUp: pb.gaveUp,
        mistakes: pb.mistakes,
        hints: pb.hints,
        startedAt: pb.startedAt,
      };
    });
    return {
      mode: s.mode,
      difficulty: s.difficulty,
      checking: s.checking,
      hintsOn: s.hintsOn,
      daily: s.daily,
      puzzle: s.puzzle,
      players: s.players,
      board,
      cursors: s.mode === 'coop' ? { ...s.cursors } : {},
      racers,
      finishOrder: s.finishOrder,
      over: s.over,
      solution: s.over ? s.solution : null,
    };
  },

  result(s) {
    if (!s.over) return null;
    if (s.mode === 'coop') {
      const b = s.boards[SHARED];
      const extras = [b.hints && `${b.hints} hint${b.hints > 1 ? 's' : ''}`, b.mistakes && `${b.mistakes} mistake${b.mistakes > 1 ? 's' : ''}`].filter(Boolean);
      return {
        winners: [...s.players],
        summary: `Solved in ${fmtTime(b.finishedAt! - b.startedAt)}${extras.length ? ` (${extras.join(', ')})` : ''}`,
      };
    }
    const finished = s.players.filter((p) => s.boards[p].finishedAt !== null);
    if (!finished.length) return { winners: [], summary: 'Nobody finished' };
    const t = (p: PlayerId) => raceTime(s, s.boards[p])!;
    const best = Math.min(...finished.map(t));
    const ranked = [...finished].sort((a, b) => t(a) - t(b));
    return {
      winners: finished.filter((p) => t(p) === best),
      summary: `Best time ${fmtTime(best)}${ranked.length > 1 ? ` · ${ranked.slice(1).map((p) => fmtTime(t(p))).join(' · ')}` : ''}`,
    };
  },

  playerJoined(s, playerId) {
    if (!s.players.includes(playerId)) s.players.push(playerId);
    s.cursors[playerId] = null;
    // A late racer starts their own clock on a fresh copy.
    if (s.mode === 'race' && !s.boards[playerId]) s.boards[playerId] = newBoard(s.puzzle, clock.now());
    if (!s.over) checkOver(s);
    return { state: s };
  },

  playerLeft(s, playerId) {
    s.players = s.players.filter((p) => p !== playerId);
    delete s.cursors[playerId];
    s.finishOrder = s.finishOrder.filter((p) => p !== playerId);
    if (s.mode === 'race') delete s.boards[playerId];
    if (!s.over) checkOver(s);
    return { state: s };
  },

  playerDisconnected(s, playerId) {
    if (s.cursors[playerId] == null) return { state: s, skipView: true };
    s.cursors[playerId] = null;
    return { state: s };
  },
};
