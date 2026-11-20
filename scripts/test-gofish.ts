// Unit tests for the Go Fish module. Run: npx tsx scripts/test-gofish.ts
import { startTurnClock, turnClockOf, withTurnTimer } from '../shared/games/turntimer.ts';
import { gofish, type GoFishState } from '../shared/games/gofish.ts';
import { isError } from '../shared/games/types.ts';
import { rankOf, RANKS } from '../shared/games/cards.ts';

let failed = 0;
const ok = (c: unknown, m: string) => {
  if (c) console.log('ok -', m);
  else {
    failed++;
    console.error('FAIL -', m);
  }
};

let seed = 3;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const A = 'alice', B = 'bob', C = 'carol';
const act = (s: GoFishState, p: string, a: unknown) => gofish.action(s, p, a as any, rnd);

/** A hand-built state: hands given, pond = the given cards (top = last). */
function mk(hands: string[][], pond: string[], players = [A, B, C].slice(0, hands.length)): GoFishState {
  return { players, hands: hands.map((h) => [...h]), pond: [...pond], books: players.map(() => []), turn: 0, log: [], seq: 0, over: false };
}

// ---- setup ----
{
  const s = gofish.setup({ players: [A, B], options: {}, random: rnd });
  const total = s.hands.flat().length + s.pond.length + s.books.flat().length * 4;
  ok(total === 52, 'all 52 cards accounted for');
  ok(s.hands.every((h) => h.length + 0 <= 7) && s.pond.length === 38, '2 players get 7 cards each');
  const s4 = gofish.setup({ players: [A, B, C, 'dan'], options: {}, random: rnd });
  ok(s4.pond.length === 32, '4 players get 5 cards each');
}

// ---- asking ----
{
  const s = mk([['7h', '7c', '2s'], ['7d', 'Kc'], ['Qs']], ['5c', '9d']);
  ok(isError(act(s, B, { type: 'ask', target: A, rank: '7' })), 'out of turn rejected');
  ok(isError(act(s, A, { type: 'ask', target: A, rank: '7' })), 'cannot ask yourself');
  ok(isError(act(s, A, { type: 'ask', target: B, rank: 'K' })), 'must hold the rank you ask for');
  ok(isError(act(s, A, { type: 'ask', target: 'zed', rank: '7' })), 'unknown target rejected');
  ok(isError(act(s, A, { type: 'ask', target: B, rank: 'X' })), 'bad rank rejected');
  ok(!isError(act(s, A, { type: 'ask', target: B, rank: '7' })), 'valid ask');
  ok(s.hands[0].filter((c) => rankOf(c) === '7').length === 3 && s.hands[1].join() === 'Kc', 'all sevens handed over');
  ok(s.turn === 0, 'successful ask → go again');
  // Go fish, not lucky.
  ok(!isError(act(s, A, { type: 'ask', target: C, rank: '2' })), 'ask carol for twos');
  ok(s.hands[0].includes('9d') && s.turn === 1, 'went fishing, turn passes');
  const last = s.log[s.log.length - 1];
  ok(last.kind === 'fish' && last.card === '9d' && !last.lucky, 'fish logged');
  const vB = gofish.view(s, B);
  const vA = gofish.view(s, A);
  const lastB = vB.log[vB.log.length - 1];
  const lastA = vA.log[vA.log.length - 1];
  ok(lastB.kind === 'fish' && lastB.card === null, 'fished card hidden from others');
  ok(lastA.kind === 'fish' && lastA.card === '9d', 'fished card shown to the fisher');
}

// ---- lucky fish and books ----
{
  const s = mk([['7h', '7c', '7s'], ['Kc'], ['Qs']], ['5c', '7d']);
  act(s, A, { type: 'ask', target: B, rank: '7' });
  ok(s.books[0].join() === '7', 'lucky fish completes a book');
  ok(s.turn === 0, 'lucky fish → go again');
  const v = gofish.view(s, C);
  ok(v.log.some((e) => e.kind === 'fish' && e.lucky && e.card === '7d'), 'lucky card shown to everyone');
  // A's hand is now empty → drew from the pond automatically.
  ok(s.hands[0].join() === '5c' && s.pond.length === 0, 'empty hand draws on its turn');
}

// ---- views never leak hands ----
{
  const s = gofish.setup({ players: [A, B, C], options: {}, random: rnd });
  const v = gofish.view(s, A);
  const json = JSON.stringify(v);
  ok(v.hand!.length === s.hands[0].length, 'own hand shown');
  ok(!s.hands[1].some((c) => json.includes(`"${c}"`)), 'other hands not in view');
  ok(!s.pond.some((c) => json.includes(`"${c}"`)), 'pond not in view');
  const spec = gofish.view(s, null);
  ok(spec.hand === null && !s.hands.flat().some((c) => JSON.stringify(spec).includes(`"${c}"`)), 'spectator sees no cards');
}

// ---- empty pond: go fish passes the turn ----
{
  const s = mk([['7h', '2c'], ['Kc'], ['Qs']], []);
  act(s, A, { type: 'ask', target: B, rank: '7' });
  ok(s.turn === 1 && s.log.some((e) => e.kind === 'fish' && e.empty), 'empty pond: turn passes');
  // B can't ask A for K... B asks C for K (C has Q) → nothing, pond empty.
  ok(isError(act(s, B, { type: 'ask', target: C, rank: 'Q' })), 'B cannot ask for a rank they lack');
}

// ---- end of game ----
{
  // 12 books made, last book split between A and B.
  const s = mk([['Ah', 'Ac'], ['As', 'Ad']], []);
  s.books = [RANKS.slice(0, 7), RANKS.slice(7, 12)];
  act(s, A, { type: 'ask', target: B, rank: 'A' });
  ok(s.over && s.books[0].length === 8, 'game ends when all books are made');
  const r = gofish.result(s);
  ok(r?.winners.join() === A, 'most books wins');
  ok(isError(act(s, B, { type: 'ask', target: A, rank: 'A' })), 'no moves after the end');
}

// ---- random full games always finish with every card booked ----
{
  for (let g = 0; g < 200; g++) {
    const n = 2 + (g % 5);
    const players = Array.from({ length: n }, (_, i) => `p${i}`);
    const s = gofish.setup({ players, options: {}, random: rnd });
    let steps = 0;
    while (!s.over && steps++ < 2000) {
      const me = s.turn;
      const hand = s.hands[me];
      const targets = s.players.map((_, i) => i).filter((i) => i !== me && s.hands[i].length);
      const t = targets[Math.floor(rnd() * targets.length)];
      const rank = rankOf(hand[Math.floor(rnd() * hand.length)]);
      const r = act(s, s.players[me], { type: 'ask', target: s.players[t], rank });
      if (isError(r)) {
        ok(false, `random game ${g}: ${r.error}`);
        break;
      }
    }
    if (!s.over || s.books.flat().length !== 13) {
      ok(false, `random game ${g} did not finish`);
      break;
    }
    const counts = new Set(s.books.flat());
    if (counts.size !== 13) ok(false, `random game ${g} books not unique`);
  }
  ok(true, '200 random games finish with 13 books');
}


// ---- turn timer (option) ----
{
  const T = withTurnTimer(gofish);
  const s = startTurnClock(T, mk([['7h', '2s'], ['7d', 'Kc'], []], ['5c', '9d']), 30_000);
  const c = turnClockOf(s)!;
  ok(c.player === A, 'timer: alice is on the clock');
  const r = T.tick!(s, c.deadline!, rnd);
  const ask = s.log.find((e) => e.kind === 'ask');
  ok(
    !isError(r) && ask?.kind === 'ask' && ask.by === 0 && ask.from === 1 && (ask.rank === '7' || ask.rank === '2'),
    'timer: out of time → asked someone with cards for a rank she holds',
  );
}

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log('\nall go fish tests passed');
