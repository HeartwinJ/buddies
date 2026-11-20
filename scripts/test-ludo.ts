// Unit tests for the Ludo module. Run: npx tsx scripts/test-ludo.ts
import { startTurnClock, turnClockOf, withTurnTimer } from '../shared/games/turntimer.ts';
import { BASE, HOME, ludo, trackSquare, type LudoState } from '../shared/games/ludo.ts';
import { isError } from '../shared/games/types.ts';

let failed = 0;
const ok = (cond: unknown, msg: string) => {
  if (cond) console.log('ok -', msg);
  else {
    failed++;
    console.error('FAIL -', msg);
  }
};
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const P = ['red', 'yellow'];
const P4 = ['a', 'b', 'c', 'd'];
const fresh = (players = P, tokens: string | number = 4) => ludo.setup({ players, options: { tokens }, random: Math.random });
/** A random() that makes the die show `n`. */
const die = (n: number) => () => (n - 1) / 6 + 0.01;
const roll = (s: LudoState, who: string, n: number) => ludo.action(s, who, { type: 'roll' }, die(n));
const move = (s: LudoState, who: string, token: number) => ludo.action(s, who, { type: 'move', token }, Math.random);

// Setup
{
  const s = fresh();
  ok(eq(s.colors, [0, 2]), '2 players sit at opposite corners (red, yellow)');
  ok(eq(fresh(['a', 'b', 'c']).colors, [0, 1, 2]) && eq(fresh(P4).colors, [0, 1, 2, 3]), '3 and 4 player colours');
  ok(
    s.tokens.every((t) => t.length === 4 && t.every((p) => p === BASE)),
    'all tokens start in the yard',
  );
  ok(fresh(P, '2').tokens[0].length === 2 && fresh(P, 9).tokens[0].length === 4, 'token option (2 / invalid → 4)');
  ok(s.turn === 0 && s.phase === 'roll' && ludo.result(s) === null, 'seat 0 rolls first, no result');
}

// Track geometry
{
  ok(trackSquare(0, 0) === 0 && trackSquare(1, 0) === 13 && trackSquare(2, 0) === 26 && trackSquare(3, 0) === 39, 'start squares 13 apart');
  ok(trackSquare(1, 50) === 11 && trackSquare(3, 13) === 0, 'loop wraps at 52');
  ok(
    trackSquare(0, 51) === null && trackSquare(0, BASE) === null && trackSquare(0, HOME) === null,
    'yard / home column / home are off the loop',
  );
}

// Validation
{
  const s = fresh();
  ok(isError(roll(s, 'yellow', 3)), 'out-of-turn roll rejected');
  ok(isError(roll(s, 'zed', 3)), 'non-player rejected');
  ok(isError(move(s, 'red', 0)), 'move before rolling rejected');
  ok(
    isError(ludo.action(s, 'red', { type: 'x' } as any, Math.random)) && isError(ludo.action(s, 'red', null as any, Math.random)),
    'bad action rejected',
  );
}

// Leaving the yard needs a 6
{
  const s = fresh();
  ok(!isError(roll(s, 'red', 4)), 'roll a 4 with everything in the yard');
  ok(s.last?.pass === 'no-move' && s.turn === 1 && s.phase === 'roll', 'no move → turn passes');
  ok(!isError(roll(s, 'yellow', 6)), 'yellow rolls a 6');
  ok(s.tokens[1][0] === 0 && s.last?.auto === true && s.last.move?.from === BASE, 'equivalent yard tokens: one comes out automatically');
  ok(s.turn === 1 && s.phase === 'roll' && s.last?.bonus === 'six', 'a 6 earns another roll');
  ok(!isError(roll(s, 'yellow', 3)), 'yellow rolls 3');
  ok(s.tokens[1][0] === 3 && s.last?.auto && s.turn === 0, 'only one token can move: auto-moved, turn passes');
}

// Choosing between tokens
{
  const s = fresh();
  s.tokens[0] = [5, BASE, BASE, BASE];
  ok(!isError(roll(s, 'red', 6)), 'roll a 6 with one token out');
  ok(s.phase === 'move' && eq(s.movable, [0, 1, 2, 3]) && s.dice === 6, 'choice: move the token or bring one out');
  ok(isError(roll(s, 'red', 2)), "can't roll again before moving");
  ok(isError(move(s, 'red', 7)) && isError(move(s, 'red', 1.5)), 'invalid token rejected');
  ok(!isError(move(s, 'red', 2)), 'bring token 2 out');
  ok(eq(s.tokens[0], [5, BASE, 0, BASE]) && s.phase === 'roll' && s.turn === 0, 'token out, still red’s turn (rolled 6)');
  ok(!isError(roll(s, 'red', 2)) && s.phase === 'move' && eq(s.movable, [0, 2]), 'non-6: yard tokens are not movable');
  ok(isError(move(s, 'red', 1)), 'yard token rejected without a 6');
  ok(!isError(move(s, 'red', 0)) && s.tokens[0][0] === 7 && s.turn === 1, 'move, turn passes');
}

// Captures and safe squares
{
  // Red at progress 10 (square 10); yellow (colour 2) at square 14 = progress 40.
  const s = fresh();
  s.tokens[0] = [10, 20, BASE, BASE];
  s.tokens[1] = [40, BASE, BASE, BASE];
  ok(!isError(roll(s, 'red', 4)) && !isError(move(s, 'red', 0)), 'red lands on yellow');
  ok(s.tokens[1][0] === BASE && eq(s.last?.captures, [{ seat: 1, token: 0, from: 40 }]), 'yellow token sent back to the yard');
  ok(s.turn === 0 && s.last?.bonus === 'capture', 'capture earns another roll');

  // Safe star square 8 (red progress 8; yellow progress 34)
  const t = fresh();
  t.tokens[0] = [5, 20, BASE, BASE];
  t.tokens[1] = [34, BASE, BASE, BASE];
  ok(!isError(roll(t, 'red', 3)) && !isError(move(t, 'red', 0)), 'red lands on yellow on a star');
  ok(
    t.tokens[1][0] === 34 && t.tokens[0][0] === 8 && t.last?.captures.length === 0 && t.turn === 1,
    'no capture on a safe square; tokens share it',
  );

  // Start squares are safe: yellow's start (square 26) holds a yellow token; red lands there.
  const u = fresh();
  u.tokens[0] = [24, 30, BASE, BASE];
  u.tokens[1] = [0, BASE, BASE, BASE];
  roll(u, 'red', 2);
  move(u, 'red', 0);
  ok(u.tokens[1][0] === 0 && u.tokens[0][0] === 26, 'no capture on a start square');

  // Leaving the yard onto your start square doesn't capture an opponent sitting there.
  const v = fresh();
  v.tokens[0] = [BASE, BASE, BASE, BASE];
  v.tokens[1] = [26, BASE, BASE, BASE]; // yellow progress 26 = square 0 (red's start)
  roll(v, 'red', 6);
  ok(v.tokens[0][0] === 0 && v.tokens[1][0] === 26, 'red enters onto its start; yellow there is safe');

  // Own tokens stack, never captured
  const w = fresh();
  w.tokens[0] = [10, 14, BASE, BASE];
  roll(w, 'red', 4);
  move(w, 'red', 0);
  ok(eq(w.tokens[0].slice(0, 2), [14, 14]) && w.last?.captures.length === 0, 'own tokens stack');

  // Two opponent tokens on one square are both captured (no blockades)
  const x = fresh(P4);
  x.tokens[0] = [1, 30, BASE, BASE];
  x.tokens[1] = [44, BASE, BASE, BASE]; // green (13 + 44) % 52 = 5
  x.tokens[3] = [18, 18, BASE, BASE]; // blue (39 + 18) % 52 = 5
  roll(x, 'a', 4);
  move(x, 'a', 0);
  ok(
    x.last?.captures.length === 3 && x.tokens[1][0] === BASE && eq(x.tokens[3].slice(0, 2), [BASE, BASE]),
    'every opponent token on the square is captured',
  );

  // Tokens in the home column can't be captured (and can't capture)
  const y = fresh();
  y.tokens[0] = [48, 20, BASE, BASE];
  y.tokens[1] = [BASE, BASE, BASE, BASE];
  roll(y, 'red', 5);
  move(y, 'red', 0);
  ok(y.tokens[0][0] === 53 && y.last?.captures.length === 0, 'moving into the home column');
}

// Exact roll to get home
{
  const s = fresh();
  s.tokens[0] = [53, BASE, BASE, BASE];
  roll(s, 'red', 5);
  ok(s.last?.pass === 'no-move' && s.tokens[0][0] === 53 && s.turn === 1, 'overshooting home is not allowed');
  s.turn = 0;
  roll(s, 'red', 3);
  ok(s.tokens[0][0] === HOME && s.last?.bonus === 'home' && s.turn === 0, 'exact roll gets home and earns another roll');
  ok(ludo.result(s) === null, 'not won with tokens left');
  s.tokens[0][1] = 10;
  roll(s, 'red', 6);
  ok(s.phase === 'move' && eq(s.movable, [1, 2, 3]), 'finished tokens are never movable');
}

// Three sixes forfeit the turn
{
  const s = fresh();
  s.tokens[0] = [10, 20, BASE, BASE];
  roll(s, 'red', 6);
  move(s, 'red', 0);
  roll(s, 'red', 6);
  move(s, 'red', 0);
  ok(s.sixes === 2 && s.turn === 0, 'two 6s: still rolling');
  roll(s, 'red', 6);
  ok(s.last?.pass === 'three-sixes' && s.turn === 1 && s.tokens[0][0] === 22, 'third 6 forfeits the turn without moving');
  roll(s, 'yellow', 2);
  ok(s.sixes === 0, 'six counter resets for the next player');
  // A 6 with nothing to move still rolls again
  const t = fresh();
  t.tokens[0] = [HOME, 52, HOME, HOME];
  roll(t, 'red', 6);
  ok(t.last?.pass === 'no-move' && t.turn === 0 && t.phase === 'roll', 'a 6 that can’t be used still gives another roll');
}

// Winning
{
  const s = fresh(P4, 2);
  s.tokens[2] = [HOME, 54];
  s.turn = 2;
  roll(s, 'c', 2);
  ok(s.winner === 2 && eq(ludo.result(s), { winners: ['c'], summary: 'All tokens home!' }), 'last token home wins');
  ok(isError(roll(s, 'd', 3)), 'no moves after the game is over');
}

// Random playouts: legal moves only, terminate, token counts conserved
{
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let games = 0;
  for (let g = 0; g < 200; g++) {
    const n = 2 + (g % 3);
    const s = fresh(P4.slice(0, n), g % 2 ? 2 : 4);
    let guard = 0;
    while (s.winner === null && guard++ < 5000) {
      const who = s.seats[s.turn];
      const r =
        s.phase === 'roll' ? ludo.action(s, who, { type: 'roll' }, rnd) : move(s, who, s.movable[Math.floor(rnd() * s.movable.length)]);
      if (isError(r)) throw new Error(r.error);
      for (const toks of s.tokens) for (const p of toks) if (!(p === BASE || (p >= 0 && p <= HOME))) throw new Error('bad position ' + p);
      if (s.tokens.some((t) => t.length !== s.tokensPer)) throw new Error('token count changed');
    }
    if (s.winner === null) throw new Error('game did not end');
    if (!s.tokens[s.winner].every((p) => p === HOME)) throw new Error('winner has tokens left');
    games++;
  }
  ok(games === 200, '200 random games end with a winner who has every token home');
}


// ---- turn timer (option) ----
{
  const T = withTurnTimer(ludo);
  const s = T.setup({ players: P, options: { tokens: 4, turnTimer: 60 }, random: Math.random });
  const c = turnClockOf(s)!;
  ok(c.player === 'red' && c.limit === 60_000, 'timer: red is on the clock');
  T.tick!(s, c.deadline!, die(6));
  ok(s.tokens[0].includes(0) && s.turn === 0 && s.phase === 'roll', 'timer: out of time → rolled a 6 and left the yard');
  ok(c.player === 'red' && c.strikes.red === 1, 'timer: the bonus roll gets a fresh clock');
  s.tokens[0] = [0, 10, BASE, BASE];
  ok(!isError(T.action(s, 'red', { type: 'roll' }, die(3))) && s.phase === 'move', 'red rolls a 3 with two tokens to choose from');
  ok(!c.strikes.red, 'timer: acting clears strikes');
  T.tick!(s, c.deadline!, Math.random);
  ok((s.tokens[0][0] === 3) !== (s.tokens[0][1] === 13) && s.turn === 1, 'timer: out of time → a random movable token moved');
}

if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
console.log('all ludo tests passed');
