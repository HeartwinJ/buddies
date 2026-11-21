// Unit tests for the Rummy module. Run: npx tsx scripts/test-rummy.ts
import { startTurnClock, turnClockOf, withTurnTimer } from '../shared/games/turntimer.ts';
import { MAX_RESHUFFLES, asMeld, asRun, asSet, cardPoints, rummy, type RummyState } from '../shared/games/rummy.ts';
import { isError } from '../shared/games/types.ts';

let failed = 0;
const ok = (c: unknown, m: string) => {
  if (c) console.log('ok -', m);
  else {
    failed++;
    console.error('FAIL -', m);
  }
};

let seed = 11;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const A = 'alice', B = 'bob', C = 'carol';
const act = (s: RummyState, p: string, a: unknown) => rummy.action(s, p, a as any, rnd);

function mk(hands: string[][], stock: string[], discard: string[]): RummyState {
  const players = [A, B, C].slice(0, hands.length);
  return {
    players, hands: hands.map((h) => [...h]), stock: [...stock], discard: [...discard], melds: [], nextMeld: 1,
    turn: 0, phase: 'draw', tookDiscard: null, winner: null, log: [], seq: 0,
  };
}

// ---- meld validation ----
{
  ok(asSet(['7h', '7c', '7s']) !== null, 'set of three');
  ok(asSet(['7h', '7c', '7s', '7d']) !== null, 'set of four');
  ok(asSet(['7h', '7c']) === null, 'two is not a set');
  ok(asSet(['7h', '7c', '8s']) === null, 'mixed ranks not a set');
  ok(asRun(['5h', '3h', '4h'])?.join() === '3h,4h,5h', 'run sorted');
  ok(asRun(['Ah', '2h', '3h'])?.join() === 'Ah,2h,3h', 'ace-low run');
  ok(asRun(['Qh', 'Ah', 'Kh'])?.join() === 'Qh,Kh,Ah', 'ace-high run');
  ok(asRun(['Kh', 'Ah', '2h']) === null, 'no wrap-around');
  ok(asRun(['5h', '6h', '8h']) === null, 'gap rejected');
  ok(asRun(['5h', '6h', '7c']) === null, 'mixed suits rejected');
  ok(asRun(['Th', 'Jh', 'Qh', 'Kh', 'Ah']) !== null, 'long run');
  ok(asMeld(['9c', '9d', '9h'])?.kind === 'set' && asMeld(['9c', 'Tc', 'Jc'])?.kind === 'run', 'classify melds');
  ok(cardPoints('As') === 1 && cardPoints('Kd') === 10 && cardPoints('Tc') === 10 && cardPoints('7h') === 7, 'penalty points');
}

// ---- setup ----
{
  const s = rummy.setup({ players: [A, B], options: {}, random: rnd });
  ok(s.hands.every((h) => h.length === 10) && s.discard.length === 1 && s.stock.length === 31, '2 players: 10 cards each, 1 up');
  const s3 = rummy.setup({ players: [A, B, C], options: {}, random: rnd });
  ok(s3.hands.every((h) => h.length === 7), '3 players: 7 cards each');
  const s6 = rummy.setup({ players: [A, B, C, 'd', 'e', 'f'], options: {}, random: rnd });
  ok(s6.hands.every((h) => h.length === 6), '6 players: 6 cards each');
}

// ---- turn structure ----
{
  const s = mk([['7h', '7c', '7s', '2d', '9c'], ['Kc', 'Kd', '3s']], ['4c', '5c'], ['8h']);
  ok(isError(act(s, A, { type: 'discard', card: '2d' })), 'must draw before discarding');
  ok(isError(act(s, A, { type: 'meld', cards: ['7h', '7c', '7s'] })), 'must draw before melding');
  ok(isError(act(s, B, { type: 'draw', from: 'stock' })), 'out of turn rejected');
  ok(!isError(act(s, A, { type: 'draw', from: 'discard' })) && s.hands[0].includes('8h'), 'draw from discard');
  ok(isError(act(s, A, { type: 'draw', from: 'stock' })), 'only one draw');
  ok(isError(act(s, A, { type: 'discard', card: '8h' })), 'cannot throw back the picked-up card');
  ok(isError(act(s, A, { type: 'meld', cards: ['7h', '7c', '2d'] })), 'invalid meld rejected');
  ok(isError(act(s, A, { type: 'meld', cards: ['7h', '7c', '7d'] })), 'cannot meld cards you lack');
  ok(!isError(act(s, A, { type: 'meld', cards: ['7h', '7c', '7s'] })) && s.melds.length === 1 && s.hands[0].length === 3, 'meld a set');
  ok(!isError(act(s, A, { type: 'discard', card: '2d' })) && s.turn === 1 && s.phase === 'draw', 'discard ends the turn');
  ok(s.discard[s.discard.length - 1] === '2d', 'discard pile top');
  // B lays off? B has no 7. B draws 5c from stock.
  act(s, B, { type: 'draw', from: 'stock' });
  ok(isError(act(s, B, { type: 'layoff', meld: 1, cards: ['Kc'] })), 'lay-off must fit the meld');
  ok(isError(act(s, B, { type: 'layoff', meld: 99, cards: ['Kc'] })), 'unknown meld rejected');
  act(s, B, { type: 'discard', card: '5c' });
  // A: draws 4c, has 8h 9c 4c. Discard; then B.
  act(s, A, { type: 'draw', from: 'stock' });
  ok(s.stock.length === 0, 'stock now empty');
  act(s, A, { type: 'discard', card: '4c' });
  ok(s.stock.length === 2 && s.discard.join() === '4c' && s.log.some((e) => e.kind === 'reshuffle'), 'discard pile reshuffled into stock');
}

// ---- lay off and go out ----
{
  const s = mk([['7d', '9c'], ['Kc', 'Kd', '3s']], ['4c', '5c'], ['8h']);
  s.melds = [{ id: 1, kind: 'set', cards: ['7c', '7h', '7s'], by: 1 }];
  s.nextMeld = 2;
  act(s, A, { type: 'draw', from: 'stock' });
  ok(!isError(act(s, A, { type: 'layoff', meld: 1, cards: ['7d'] })) && s.melds[0].cards.length === 4, 'lay off onto a set');
  ok(!isError(act(s, A, { type: 'discard', card: '9c' })), 'discard');
  ok(s.phase === 'draw' && s.hands[0].length === 1, 'not out yet with one card');
}
{
  const s = mk([['7d'], ['Kc', 'Kd', '3s']], ['4c', '5c'], ['8h']);
  s.melds = [{ id: 1, kind: 'set', cards: ['7c', '7h', '7s'], by: 1 }];
  act(s, A, { type: 'draw', from: 'stock' });
  act(s, A, { type: 'layoff', meld: 1, cards: ['7d'] });
  ok(s.phase === 'play', 'one card left after laying off');
  ok(!isError(act(s, A, { type: 'discard', card: '5c' })), 'final discard');
  ok(s.phase === 'over' && s.winner === 0, 'going out with a final discard wins');
  const r = rummy.result(s);
  ok(r?.winners.join() === A, 'result names the winner');
  const v = rummy.view(s, B);
  ok(v.reveal !== null && v.points![1] === 23, 'hands and points revealed at the end');
}

// ---- go out by melding everything ----
{
  const s = mk([['Ah', '2h'], ['Kc', 'Kd', '3s']], ['3h'], ['8h']);
  act(s, A, { type: 'draw', from: 'stock' });
  ok(!isError(act(s, A, { type: 'meld', cards: ['Ah', '2h', '3h'] })) && s.phase === 'over' && s.winner === 0, 'melding all cards goes out');
}

// ---- last card is the picked-up card ----
{
  const s = mk([['9c'], ['Kc', 'Kd', '3s']], ['3h'], ['8h']);
  s.melds = [{ id: 1, kind: 'run', cards: ['6c', '7c', '8c'], by: 1 }];
  act(s, A, { type: 'draw', from: 'discard' });
  act(s, A, { type: 'layoff', meld: 1, cards: ['9c'] });
  ok(!isError(act(s, A, { type: 'discard', card: '8h' })) && s.winner === 0, 'can discard the picked-up card when it is the last');
}

// ---- stock exhausted with nothing to reshuffle ----
{
  const s = mk([['Kc', '2d'], ['3s', '4d']], ['9h'], []);
  act(s, A, { type: 'draw', from: 'stock' });
  act(s, A, { type: 'discard', card: 'Kc' });
  ok(s.phase === 'over', 'game ends when nothing can be drawn');
  const r = rummy.result(s);
  ok(r?.winners.join() === B, 'fewest points wins a blocked hand');
}

// ---- hidden info ----
{
  const s = rummy.setup({ players: [A, B, C], options: {}, random: rnd });
  const json = JSON.stringify(rummy.view(s, A));
  ok(!s.hands[1].some((c) => json.includes(`"${c}"`)) && !s.stock.some((c) => json.includes(`"${c}"`)), 'others’ hands and the stock never in view');
  act(s, A, { type: 'draw', from: 'stock' });
  const vB = rummy.view(s, B);
  const drawn = vB.log[vB.log.length - 1];
  ok(drawn.kind === 'draw' && drawn.card === null, 'stock draw hidden from others');
  const vA = rummy.view(s, A);
  const mine = vA.log[vA.log.length - 1];
  ok(mine.kind === 'draw' && mine.card !== null, 'stock draw visible to the drawer');
  ok(rummy.view(s, null).hand === null, 'spectator has no hand');
}


// ---- turn timer (option) ----
{
  const T = withTurnTimer(rummy);
  const s = startTurnClock(T, mk([['2h', '5c', '9d'], ['3s', '4s', 'Kd']], ['Qh', 'Jc'], ['8s']), 30_000);
  const c = turnClockOf(s)!;
  T.tick!(s, c.deadline!, rnd);
  ok(s.turn === 1 && s.phase === 'draw' && s.hands[0].length === 3 && s.stock.length === 1, 'timer: out of time → drew from the stock and discarded');
  const thrown = s.discard[s.discard.length - 1];
  ok(!isError(T.action(s, B, { type: 'draw', from: 'discard' }, rnd)) && c.player === B, 'bob takes the discard');
  T.tick!(s, c.deadline!, rnd);
  ok(s.turn === 0 && s.discard[s.discard.length - 1] !== thrown && s.hands[1].includes(thrown), 'timer: never throws back the card just taken');
}

// ---- a hand that can never be won still ends: the stock is rebuilt at most MAX_RESHUFFLES times ----
{
  // Both full sets of 7s and 9s are on the table (nothing can be laid off on a 4-card set) and each player holds one
  // card, so nobody can ever meld or go out. Before the cap this looped forever.
  const melded = ['7c', '7d', '7h', '7s', '9c', '9d', '9h', '9s'];
  const deck = ['A', '2', '3', '4', '5', '6', '8', 'T', 'J', 'Q', 'K'].flatMap((r) => ['c', 'd', 'h', 's'].map((x) => r + x));
  const s = mk([[deck.pop()!], [deck.pop()!]], deck.slice(1), [deck[0]]);
  s.melds = [
    { id: 1, kind: 'set', cards: melded.slice(0, 4), by: 0 },
    { id: 2, kind: 'set', cards: melded.slice(4), by: 1 },
  ];
  let turns = 0;
  for (; turns < 2000 && s.phase !== 'over'; turns++) {
    const p = s.players[s.turn];
    act(s, p, { type: 'draw', from: 'stock' });
    if (s.phase === 'over') break;
    act(s, p, { type: 'discard', card: s.hands[s.turn][0] });
  }
  const r = rummy.result(s);
  ok(s.phase === 'over' && r !== null && s.reshuffles === MAX_RESHUFFLES, `unwinnable hand ends after ${MAX_RESHUFFLES} reshuffles (${turns} turns)`);
  ok(!!r && /Stock ran out/.test(r.summary ?? ''), 'and is scored on points');
}

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log('\nall rummy tests passed');
