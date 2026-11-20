// Unit tests for the Texas Hold'em module. Run: npx tsx scripts/test-poker.ts
import { buildPots, clock, poker, type PokerState } from '../shared/games/poker.ts';
import { isError } from '../shared/games/types.ts';

let failed = 0;
const ok = (c: unknown, m: string) => {
  if (c) console.log('ok -', m);
  else {
    failed++;
    console.error('FAIL -', m);
  }
};

let seed = 17;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
let now = 1_000_000;
clock.now = () => now;
const P = ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'];
const mk = (count: number, options: Record<string, number> = {}) => poker.setup({ players: P.slice(0, count), options, random: rnd });
const act = (s: PokerState, seat: number, a: unknown) => poker.action(s, s.seats[seat].id, a as any, rnd);
const must = (s: PokerState, seat: number, a: unknown, m: string) => {
  const r = act(s, seat, a);
  ok(!isError(r), `${m}${isError(r) ? ` (${r.error})` : ''}`);
};
const chipsTotal = (s: PokerState) => s.seats.reduce((a, p) => a + p.chips + (s.street === 'handEnd' || s.street === 'over' ? 0 : p.total), 0);

/** Fixes hole cards and the board for the current hand (deck pops: burn, flop×3, burn, turn, burn, river). */
function rig(s: PokerState, holes: string[][], board: string[]) {
  holes.forEach((h, i) => (s.seats[i].hole = h));
  const [f1, f2, f3, t, r] = board;
  s.deck = ['2c', r, '2d', t, '2h', f3, f2, f1, '2s'];
}

// ---- setup, blinds, order (3 players) ----
{
  const s = mk(3);
  ok(s.button === 2 && s.sbSeat === 0 && s.bbSeat === 1, 'button on the last seat; seats 0/1 post blinds');
  ok(s.seats[0].bet === 10 && s.seats[1].bet === 20 && s.seats[2].bet === 0, 'blinds posted');
  ok(s.seats.every((p) => p.hole.length === 2) && s.deck.length === 46, 'two hole cards each');
  ok(s.turn === 2, 'first to act pre-flop is left of the big blind');
  ok(isError(act(s, 0, { type: 'call' })), 'out of turn rejected');
  ok(isError(act(s, 2, { type: 'check' })), 'cannot check facing a bet');
  ok(isError(act(s, 2, { type: 'raise', to: 30 })), 'raise below the minimum rejected');
  ok(isError(act(s, 2, { type: 'raise', to: 5000 })), 'raise above the stack rejected');
  ok(isError(act(s, 2, { type: 'raise', to: 40.5 })), 'non-integer raise rejected');
  must(s, 2, { type: 'call' }, 'button calls');
  must(s, 0, { type: 'call' }, 'small blind completes');
  ok(s.turn === 1 && s.street === 'preflop', 'big blind gets the option');
  must(s, 1, { type: 'check' }, 'big blind checks');
  ok(s.street === 'flop' && s.board.length === 3 && s.turn === 0, 'flop dealt; first live seat left of the button acts');
  ok(s.seats.every((p) => p.bet === 0) && s.currentBet === 0, 'bets collected');
  must(s, 0, { type: 'check' }, 'check');
  must(s, 1, { type: 'raise', to: 20 }, 'bet the minimum (big blind)');
  ok(isError(act(s, 2, { type: 'raise', to: 30 })), 'min raise is the last raise size');
  must(s, 2, { type: 'raise', to: 60 }, 'raise to 60');
  ok(s.minRaise === 40, 'min raise increment updated');
  must(s, 0, { type: 'fold' }, 'fold');
  must(s, 1, { type: 'call' }, 'call');
  ok(s.street === 'turn' && s.board.length === 4 && s.turn === 1, 'turn dealt; folded seat skipped');
  ok(chipsTotal(s) === 3000, 'chips conserved mid-hand');
  const pot = s.seats.reduce((a, p) => a + p.total, 0);
  must(s, 1, { type: 'raise', to: 100 }, 'bet');
  must(s, 2, { type: 'fold' }, 'fold → uncontested');
  ok(s.street === 'handEnd' && s.result?.uncontested && s.result.won[1] === pot + 100, 'last player wins the pot without a showdown');
  ok(s.result!.shown.length === 0, 'no cards shown when everyone folds');
  const v = poker.view(s, 'p0');
  ok(v.seats[1].hole === null && v.seats[2].hole === null, 'folded-out hands stay hidden');
  ok(chipsTotal(s) === 3000, 'chips conserved after the hand');
  now = s.deadline! + 1;
  poker.tick!(s, now, rnd);
  ok(s.hand === 2 && s.button === 0 && s.sbSeat === 1 && s.bbSeat === 2, 'button and blinds move');
}

// ---- heads-up ----
{
  const s = mk(2);
  ok(s.button === 1 && s.sbSeat === 1 && s.bbSeat === 0, 'heads-up: button posts the small blind');
  ok(s.turn === 1, 'heads-up: button acts first pre-flop');
  must(s, 1, { type: 'call' }, 'call');
  ok(s.turn === 0, 'big blind option');
  must(s, 0, { type: 'check' }, 'check');
  ok(s.street === 'flop' && s.turn === 0, 'heads-up: big blind acts first after the flop');
}

// ---- hidden information ----
{
  const s = mk(4);
  const v = poker.view(s, 'p0');
  const json = JSON.stringify(v);
  ok(v.seats[0].hole?.length === 2, 'own hole cards visible');
  ok(v.seats.slice(1).every((x) => x.hole === null), 'other hole cards hidden');
  ok(!s.seats.slice(1).some((p) => p.hole.some((c) => json.includes(`"${c}"`))), 'no other hole card anywhere in the view');
  ok(!s.deck.some((c) => json.includes(`"${c}"`)), 'deck never in the view');
  const spec = poker.view(s, null);
  ok(spec.seats.every((x) => x.hole === null) && spec.options === null, 'spectator sees no hole cards');
  ok(poker.view(s, s.seats[s.turn].id).options !== null && poker.view(s, 'p0').options === (s.turn === 0 ? poker.view(s, 'p0').options : null), 'options only for the player to act');
}

// ---- showdown, split pot with odd chip ----
{
  const s = mk(3);
  rig(s, [['Ah', 'Kd'], ['As', 'Kc'], ['2c', '3c']], ['Qs', 'Jd', 'Th', '4c', '7d']);
  ok(isError(act(s, 2, { type: 'raise', to: 39 })), 'pre-flop min raise is to 40');
  must(s, 2, { type: 'raise', to: 41 }, 'raise to 41');
  must(s, 0, { type: 'call' }, 'call');
  must(s, 1, { type: 'call' }, 'call');
  for (let k = 0; k < 3; k++) for (let t = 0; t < 3 && s.street !== 'handEnd'; t++) act(s, s.turn, { type: 'check' });
  ok(s.street === 'handEnd' && s.board.length === 5, 'showdown after the river');
  const r = s.result!;
  ok(r.pots.length === 1 && r.pots[0].amount === 123, 'one pot of 123');
  ok(r.pots[0].winners.join() === '0,1', 'two broadway straights split');
  ok(r.won[0] === 62 && r.won[1] === 61, 'odd chip to the first winner left of the button');
  ok(r.shown.length === 3 && r.shown[0].name === 'Straight, ace high', 'all live hands shown');
  const v = poker.view(s, 'p2');
  ok(v.seats[0].hole?.join() === 'Ah,Kd', 'showdown reveals hole cards to everyone');
  ok(chipsTotal(s) === 3000, 'chips conserved');
}

// ---- side pots ----
{
  ok(
    JSON.stringify(buildPots([{ total: 100, folded: false }, { total: 300, folded: false }, { total: 300, folded: false }])) ===
      JSON.stringify([{ amount: 300, eligible: [0, 1, 2] }, { amount: 400, eligible: [1, 2] }]),
    'main pot and one side pot',
  );
  ok(
    JSON.stringify(buildPots([{ total: 50, folded: true }, { total: 100, folded: false }, { total: 200, folded: false }])) ===
      JSON.stringify([{ amount: 250, eligible: [1, 2] }, { amount: 100, eligible: [2] }]),
    'folded chips go in the main pot; an uncalled excess is its own pot for its owner',
  );
  ok(
    JSON.stringify(buildPots([{ total: 300, folded: true }, { total: 100, folded: false }, { total: 100, folded: false }])) ===
      JSON.stringify([{ amount: 500, eligible: [1, 2] }]),
    'chips of a folded bigger bettor stay in the pot',
  );
}
{
  // p0 short stack all-in wins the main pot; p1 beats p2 for the side pot.
  const s = mk(3);
  s.seats[0].chips = 90; // after posting 10 → 100 total
  rig(s, [['Ah', 'Ad'], ['Kh', 'Kd'], ['Qh', 'Qd']], ['2s', '7c', '9d', '4h', '3s']);
  must(s, 2, { type: 'raise', to: 300 }, 'p2 raises to 300');
  must(s, 0, { type: 'allin' }, 'p0 all-in for 100 (call)');
  ok(s.seats[0].allIn && s.seats[0].total === 100, 'short all-in recorded');
  must(s, 1, { type: 'call' }, 'p1 calls 300');
  ok(s.street === 'flop', 'flop');
  must(s, 1, { type: 'check' }, 'check');
  must(s, 2, { type: 'check' }, 'check');
  must(s, 1, { type: 'check' }, 'check');
  must(s, 2, { type: 'check' }, 'check');
  must(s, 1, { type: 'check' }, 'check');
  must(s, 2, { type: 'check' }, 'check');
  const r = s.result!;
  ok(r && r.pots.length === 2, 'main + side pot');
  ok(r.pots[0].amount === 300 && r.pots[0].winners.join() === '0', 'aces win the main pot');
  ok(r.pots[1].amount === 400 && r.pots[1].winners.join() === '1', 'kings win the side pot');
  ok(s.seats[0].chips === 300 && s.seats[1].chips === 1100 && s.seats[2].chips === 700, 'stacks after the hand');
}

// ---- short all-in does not reopen raising ----
{
  const s = mk(3);
  s.seats[2].chips = 50; // button has 50
  must(s, 2, { type: 'call' }, 'button calls 20');
  must(s, 0, { type: 'raise', to: 40 }, 'SB raises to 40');
  must(s, 1, { type: 'call' }, 'BB calls');
  // Button all-in for 50 total: a raise of 10 < 20, not a full raise.
  must(s, 2, { type: 'allin' }, 'button all-in for 50');
  ok(s.currentBet === 50, 'current bet 50');
  const o0 = poker.view(s, 'p0').options;
  ok(o0 && !o0.canRaise && o0.toCall === 10, 'SB may only call or fold');
  ok(isError(act(s, 0, { type: 'raise', to: 100 })), 'SB re-raise rejected');
  must(s, 0, { type: 'call' }, 'SB calls');
  must(s, 1, { type: 'call' }, 'BB calls');
  ok(s.street === 'flop', 'round closes');
}
{
  // A full-size all-in raise does reopen.
  const s = mk(3);
  s.seats[2].chips = 80;
  must(s, 2, { type: 'call' }, 'button calls 20');
  must(s, 0, { type: 'raise', to: 40 }, 'SB raises to 40');
  must(s, 1, { type: 'call' }, 'BB calls');
  must(s, 2, { type: 'allin' }, 'button all-in for 80 (a full raise of 40)');
  const o0 = poker.view(s, 'p0').options;
  ok(o0 && o0.canRaise && o0.minTo === 120, 'full raise reopens; min re-raise to 120');
}

// ---- everyone all-in: board runs out ----
{
  const s = mk(2);
  must(s, 1, { type: 'allin' }, 'button shoves');
  must(s, 0, { type: 'call' }, 'big blind calls');
  ok(s.board.length === 5 && (s.street === 'over' || s.street === 'handEnd'), 'board run out to showdown');
  ok(s.seats[0].chips + s.seats[1].chips === 2000, 'chips conserved');
}

// ---- elimination and game end ----
{
  const s = mk(3, { chips: 500 });
  ok(s.seats.every((p) => p.chips + p.total === 500), 'starting chips option');
  rig(s, [['Ah', 'Ad'], ['Kh', 'Kd'], ['7h', '2d']], ['As', 'Ac', '9d', '4h', '3s']);
  must(s, 2, { type: 'fold' }, 'fold');
  must(s, 0, { type: 'allin' }, 'SB all-in');
  must(s, 1, { type: 'allin' }, 'BB calls all-in');
  ok(s.seats[1].out && s.seats[1].place === 3, 'busted player is out in 3rd');
  ok(s.street === 'handEnd', 'game continues with two players');
  now = s.deadline! + 1;
  poker.tick!(s, now, rnd);
  ok(s.seats.filter((p) => p.hole.length).length === 2 && s.seats[1].hole.length === 0, 'eliminated player not dealt in');
  ok(s.sbSeat === s.button, 'heads-up after elimination');
  // Play it out: the short stack shoves until someone wins.
  for (let guard = 0; guard < 500 && s.street !== 'over'; guard++) {
    if (s.street === 'handEnd') {
      now = s.deadline! + 1;
      poker.tick!(s, now, rnd);
      continue;
    }
    const r = act(s, s.turn, { type: s.seats[s.turn].bet < s.currentBet ? 'call' : 'allin' });
    if (isError(r)) {
      ok(false, r.error);
      break;
    }
  }
  ok(s.street === 'over', 'game ends with one player left');
  const res = poker.result(s);
  ok(res?.winners.length === 1 && s.seats.find((p) => p.id === res.winners[0])!.chips === 1500, 'winner holds every chip');
  ok(isError(act(s, 0, { type: 'fold' })), 'no actions after the end');
}

// ---- ready skips the pause; blinds go up ----
{
  const s = mk(3, { blindsUp: 10 });
  must(s, 2, { type: 'fold' }, 'fold');
  must(s, 0, { type: 'fold' }, 'fold');
  ok(s.street === 'handEnd', 'hand over');
  ok(isError(act(s, 0, { type: 'check' })), 'no betting between hands');
  for (const i of [0, 1, 2]) act(s, i, { type: 'ready' });
  ok(s.hand === 2 && s.street === 'preflop', 'everyone ready → next hand');
  s.hand = 10;
  for (let i = 0; i < 3; i++) if (s.turn >= 0 && s.street === 'preflop') act(s, s.turn, { type: 'fold' });
  for (const i of [0, 1, 2]) act(s, i, { type: 'ready' });
  ok(s.hand === 11 && s.sb === 20 && s.bb === 40, 'blinds double after 10 hands');
  const never = mk(3, { blindsUp: 0 });
  never.hand = 50;
  for (let i = 0; i < 3; i++) if (never.street === 'preflop') act(never, never.turn, { type: 'fold' });
  for (const i of [0, 1, 2]) act(never, i, { type: 'ready' });
  ok(never.sb === 10, 'blinds never rise when off');
}

// ---- random games: chips always conserved, games finish ----
{
  let finished = 0;
  for (let g = 0; g < 150; g++) {
    const count = 2 + (g % 7);
    const s = mk(count, { chips: 500, blindsUp: 10 });
    const total = 500 * count;
    let bad = '';
    for (let steps = 0; steps < 20000 && s.street !== 'over'; steps++) {
      if (s.street === 'handEnd') {
        now = s.deadline! + 1;
        poker.tick!(s, now, rnd);
        continue;
      }
      const o = poker.view(s, s.seats[s.turn].id).options;
      if (!o) {
        bad = `no options for seat ${s.turn} on ${s.street}`;
        break;
      }
      const x = rnd();
      let a: unknown;
      if (x < 0.12 && !o.canCheck) a = { type: 'fold' };
      else if (x < 0.25 && o.canRaise) a = { type: 'raise', to: o.minTo + Math.floor(rnd() * (o.maxTo - o.minTo + 1)) };
      else if (x < 0.3) a = { type: 'allin' };
      else a = { type: o.canCheck ? 'check' : 'call' };
      const r = act(s, s.turn, a);
      if (isError(r)) {
        bad = `${JSON.stringify(a)}: ${r.error}`;
        break;
      }
      if (chipsTotal(s) !== total) {
        bad = `chips ${chipsTotal(s)} ≠ ${total}`;
        break;
      }
      if (s.seats.some((p) => p.chips < 0)) {
        bad = 'negative chips';
        break;
      }
    }
    if (bad) {
      ok(false, `random game ${g}: ${bad}`);
      break;
    }
    if (s.street === 'over') {
      finished++;
      const places = s.seats.map((p) => p.place).sort();
      if (places.join() !== Array.from({ length: count }, (_, i) => i + 1).join()) ok(false, `random game ${g}: places ${places}`);
    }
  }
  ok(finished >= 140, `random games finish (${finished}/150) with chips conserved and places 1..n`);
}

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log('\nall poker tests passed');
