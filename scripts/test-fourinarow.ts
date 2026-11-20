// Unit tests for the Four in a Row module. Run: npx tsx scripts/test-fourinarow.ts
import { fourinarow, COLS, ROWS, type FourInARowState } from '../shared/games/fourinarow.ts';
import { isError } from '../shared/games/types.ts';

let failures = 0;
const ok = (cond: unknown, msg: string) => {
  if (cond) console.log('ok -', msg);
  else {
    failures++;
    console.error('FAIL -', msg);
  }
};

const P = ['alice', 'bob'];
const fresh = () => fourinarow.setup({ players: P, options: {}, random: Math.random });

/** Play columns alternately starting with seat 0. Returns the state; throws on illegal move. */
function play(cols: number[], s: FourInARowState = fresh()) {
  for (const col of cols) {
    const r = fourinarow.action(s, s.seats[s.turn], { type: 'drop', col }, Math.random);
    if (isError(r)) throw new Error(`move ${col}: ${r.error}`);
    s = r.state;
  }
  return s;
}
const idx = (row: number, col: number) => row * COLS + col;
const bottom = ROWS - 1;

// gravity
{
  const s = play([3, 3]);
  ok(s.board[idx(bottom, 3)] === 0 && s.board[idx(bottom - 1, 3)] === 1, 'discs stack with gravity');
  ok(s.lastMove === idx(bottom - 1, 3), 'last move tracked');
}

// horizontal
{
  const s = play([0, 0, 1, 1, 2, 2, 3]);
  const r = fourinarow.result(s);
  ok(r?.winners[0] === 'alice', 'horizontal win');
  ok(JSON.stringify(s.winLine) === JSON.stringify([0, 1, 2, 3].map((c) => idx(bottom, c))), 'horizontal win line');
}

// vertical
{
  const s = play([4, 5, 4, 5, 4, 5, 4]);
  ok(fourinarow.result(s)?.winners[0] === 'alice', 'vertical win');
  ok(s.winLine?.length === 4 && s.winLine.every((i) => i % COLS === 4), 'vertical win line');
}

// diagonal up-right (/): alice at (b,0),(b-1,1),(b-2,2),(b-3,3)
{
  const s = play([0, 1, 1, 2, 2, 3, 2, 3, 3, 6, 3]);
  ok(fourinarow.result(s)?.winners[0] === 'alice', 'diagonal / win');
  ok(
    JSON.stringify(s.winLine) === JSON.stringify([idx(bottom - 3, 3), idx(bottom - 2, 2), idx(bottom - 1, 1), idx(bottom, 0)]),
    'diagonal / win line',
  );
}

// diagonal down-right (\): mirror of the above
{
  const s = play([6, 5, 5, 4, 4, 3, 4, 3, 3, 0, 3]);
  ok(fourinarow.result(s)?.winners[0] === 'alice', 'diagonal \\ win');
  ok(s.winLine?.length === 4 && s.winLine.includes(idx(bottom, 6)) && s.winLine.includes(idx(bottom - 3, 3)), 'diagonal \\ win line');
}

// second player can win
{
  const s = play([6, 0, 6, 1, 5, 2, 5, 3]);
  ok(fourinarow.result(s)?.winners[0] === 'bob', 'second player wins');
}

// win by filling a gap (line of 4 through middle) and line of 5
{
  const s = play([0, 0, 1, 1, 3, 3, 4, 4, 2]);
  ok(fourinarow.result(s)?.winners[0] === 'alice' && s.winLine?.length === 5, 'gap fill makes five, all highlighted');
}

// illegal moves
{
  const s = fresh();
  const bad = (pid: string, a: unknown, msg: string) => ok(isError(fourinarow.action(s, pid, a as any, Math.random)), msg);
  bad('bob', { type: 'drop', col: 0 }, 'out of turn rejected');
  bad('carol', { type: 'drop', col: 0 }, 'non-player rejected');
  bad('alice', { type: 'drop', col: -1 }, 'negative column rejected');
  bad('alice', { type: 'drop', col: 7 }, 'column 7 rejected');
  bad('alice', { type: 'drop', col: 1.5 }, 'fractional column rejected');
  bad('alice', { type: 'drop', col: '3' }, 'string column rejected');
  bad('alice', { type: 'place', cell: 3 }, 'unknown action rejected');
  bad('alice', null, 'null action rejected');
  ok(s.moves === 0 && s.board.every((c) => c === null), 'rejected actions do not change state');

  const full = play([0, 0, 0, 0, 0, 0]);
  ok(isError(fourinarow.action(full, full.seats[full.turn], { type: 'drop', col: 0 }, Math.random)), 'full column rejected');

  const won = play([0, 0, 1, 1, 2, 2, 3]);
  ok(isError(fourinarow.action(won, 'bob', { type: 'drop', col: 5 }, Math.random)), 'move after win rejected');
}

// draw: seeded random playouts until one fills the board without a winner.
{
  let seed = 12345;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  let drawn: FourInARowState | null = null;
  for (let game = 0; game < 50000 && !drawn; game++) {
    const s = fresh();
    while (!fourinarow.result(s)) {
      const open = [...Array(COLS).keys()].filter((c) => s.board[c] === null);
      const col = open[Math.floor(rand() * open.length)];
      const r = fourinarow.action(s, s.seats[s.turn], { type: 'drop', col }, rand);
      if (isError(r)) throw new Error(r.error);
    }
    if (fourinarow.result(s)?.draw) drawn = s;
  }
  ok(drawn !== null, 'found a drawn playout');
  if (drawn) {
    ok(drawn.moves === COLS * ROWS && drawn.winLine === null, 'draw fills the board with no line');
    ok(fourinarow.result(drawn)?.winners.length === 0, 'draw has no winners');
    ok(isError(fourinarow.action(drawn, drawn.seats[drawn.turn], { type: 'drop', col: 0 }, Math.random)), 'move after draw rejected');
  }
}

if (failures) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log('\nall four-in-a-row tests passed');
