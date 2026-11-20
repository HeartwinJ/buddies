// Unit tests for the Texas Hold'em module. Run: npx tsx scripts/test-poker.ts
import { startTurnClock, turnClockOf, withTurnTimer } from '../shared/games/turntimer.ts';
import { buildPots, clock, poker, showOrder, type PokerState } from '../shared/games/poker.ts';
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
  ok(r.shown.map((x) => x.seat).join() === '0,1' && r.shown[0].name === 'Straight, ace high', 'no river bet: first left of the button shows first; the tie shows');
  ok(r.mucked.join() === '2', 'the losing hand is mucked');
  const v = poker.view(s, 'p2');
  ok(v.seats[0].hole?.join() === 'Ah,Kd', 'showdown reveals hole cards to everyone');
  ok(v.seats[2].hole?.join() === '2c,3c', 'you still see your own mucked cards');
  for (const viewer of ['p0', 'p1', null]) {
    const json = JSON.stringify(poker.view(s, viewer));
    ok(!json.includes('"2c"') && !json.includes('"3c"') && poker.view(s, viewer).seats[2].hole === null, `mucked cards hidden from ${viewer ?? 'spectators'}`);
  }
  ok(chipsTotal(s) === 3000, 'chips conserved');
}

// ---- showdown order: the river's last aggressor shows first; later losers muck ----
{
  const s = mk(4);
  // Button 3, SB 0, BB 1. p1 has the best hand, p2 second, p0 and p3 lose.
  rig(s, [['7h', '2d'], ['Ah', 'Ad'], ['Kh', 'Kd'], ['8c', '3d']], ['As', '9c', '5d', 'Js', '4h']);
  for (const seat of [2, 3, 0]) must(s, seat, { type: 'call' }, `seat ${seat} calls`);
  must(s, 1, { type: 'check' }, 'BB checks');
  for (let k = 0; k < 8 && s.street !== 'river'; k++) act(s, s.turn, { type: 'check' });
  ok(s.street === 'river' && s.turn === 0, 'river, seat 0 to act');
  must(s, 0, { type: 'check' }, 'check');
  must(s, 1, { type: 'check' }, 'check');
  must(s, 2, { type: 'raise', to: 40 }, 'seat 2 bets the river');
  must(s, 3, { type: 'call' }, 'call');
  must(s, 0, { type: 'call' }, 'call');
  must(s, 1, { type: 'call' }, 'call');
  const r = s.result!;
  // Order 2, 3, 0, 1: seat 2 (aggressor) shows; 3 and 0 can't beat kings → muck; 1 wins → shows.
  ok(r.shown.map((x) => x.seat).join() === '2,1', 'aggressor shows first, then only the winner');
  ok(r.mucked.join() === '3,0', 'hands that cannot win are mucked in turn order');
  ok(r.pots[0].winners.join() === '1', 'winner unaffected by mucking');
  for (const viewer of ['p1', 'p2', null]) {
    const v = poker.view(s, viewer);
    const json = JSON.stringify(v);
    ok(v.seats[0].hole === null && v.seats[3].hole === null && !['7h', '2d', '8c', '3d'].some((c) => json.includes(`"${c}"`)), `mucked cards never in ${viewer ?? 'spectator'}'s view`);
  }
  ok(poker.view(s, 'p3').seats[3].hole?.join() === '8c,3d' && poker.view(s, 'p3').seats[0].hole === null, 'a mucker sees only their own cards');
  ok(!JSON.stringify(s.log).includes('"7h"'), 'mucked cards not in the log');
}
{
  // Side pots: a hand that loses the main pot but can win a side pot it's in still shows.
  const st = { aggressor: -1, button: 0, seats: [{}, {}, {}, {}] as never[] };
  const scores = [0, 50, 10, 30];
  // Main pot: 1, 2, 3; side pot: 2, 3. Order from seat 1: 1 shows (best), 2 loses main but leads side → shows,
  // 3 beats 2 in the side pot → shows.
  const r = showOrder(st, [1, 2, 3], [{ eligible: [1, 2, 3] }, { eligible: [2, 3] }], (i) => scores[i]);
  ok(r.shown.join() === '1,2,3' && r.mucked.length === 0, 'side-pot contenders show when they can still win that pot');
  const r2 = showOrder(st, [1, 2, 3], [{ eligible: [1, 2, 3] }, { eligible: [1, 3] }], (i) => scores[i]);
  ok(r2.shown.join() === '1' && r2.mucked.join() === '2,3', 'beaten in every pot → muck');
  const r3 = showOrder({ ...st, aggressor: 3 }, [1, 2, 3], [{ eligible: [1, 2, 3] }], (i) => scores[i]);
  ok(r3.shown.join() === '3,1' && r3.mucked.join() === '2', 'aggressor first, then round the table');
  const r4 = showOrder(st, [1, 2], [{ eligible: [1, 2] }, { eligible: [2] }], (i) => scores[i]);
  ok(r4.mucked.join() === '2', 'an uncontested excess pot does not force a show');
}

// ---- dead button ----
/** Ends the current hand at once with everyone folding to the big blind, then deals the next. */
function foldRound(s: PokerState) {
  for (let g = 0; g < 10 && !['handEnd', 'over'].includes(s.street); g++) act(s, s.turn, { type: 'fold' });
  now = s.deadline! + 1;
  poker.tick!(s, now, rnd);
}
function bust(s: PokerState, seats: number[]) {
  // Simulate busting between hands: the hand is over, these seats lost everything.
  for (const i of seats) {
    const p = s.seats[i];
    const k = s.seats.findIndex((q, j) => !q.out && !seats.includes(j));
    s.seats[k].chips += p.chips;
    p.chips = 0;
    p.out = true;
    p.place = s.seats.filter((q) => !q.out).length + 1;
  }
}
{
  const s = mk(5); // button 4, SB 0, BB 1
  foldRound(s); // hand 2: button 0, SB 1, BB 2
  ok(s.button === 0 && s.sbSeat === 1 && s.bbSeat === 2, 'normal rotation');
  // The small blind (1) busts: BB moves to 3, last BB (2) posts the SB, button on seat 1's empty seat.
  for (let g = 0; g < 10 && s.street !== 'handEnd'; g++) act(s, s.turn, { type: 'fold' });
  bust(s, [1]);
  now = s.deadline! + 1;
  poker.tick!(s, now, rnd);
  ok(s.bbSeat === 3 && s.sbSeat === 2 && s.button === 1, 'SB busts → dead button on the empty seat');
  ok(s.turn === 4, 'pre-flop action starts left of the big blind');
  for (let g = 0; g < 10 && s.street !== 'handEnd'; g++) act(s, s.turn, { type: 'fold' });
  // Now the big blind (3) busts: BB moves to 4, no small blind (dead), button to last SB seat (2).
  bust(s, [3]);
  now = s.deadline! + 1;
  poker.tick!(s, now, rnd);
  ok(s.bbSeat === 4 && s.sbSeat === -1 && s.button === 2, 'BB busts → dead small blind, button moves to last SB');
  ok(s.seats.reduce((a, p) => a + p.total, 0) === 20 && !s.log.slice(-2).some((e) => e.kind === 'blind' && !e.big), 'only the big blind is posted');
  ok(s.turn === 0, 'action starts left of the big blind');
  const v = poker.view(s, 'p0');
  ok(v.sbSeat === -1 && v.button === 2, 'view: no small blind marker');
  for (let g = 0; g < 10 && s.street !== 'handEnd'; g++) act(s, s.turn, { type: 'fold' });
  now = s.deadline! + 1;
  poker.tick!(s, now, rnd);
  ok(s.bbSeat === 0 && s.sbSeat === 4 && s.button === 3, 'next hand: BB to 0, SB 4, dead button on seat 3');
  foldRound(s);
  ok(s.bbSeat === 2 && s.sbSeat === 0 && s.button === 4, 'back to normal once past the empty seats');
}
{
  // Both blinds bust in the same hand (multi-bust): 6 players.
  const s = mk(6); // hand 1: button 5, SB 0, BB 1
  for (let g = 0; g < 10 && s.street !== 'handEnd'; g++) act(s, s.turn, { type: 'fold' });
  bust(s, [0, 1]);
  now = s.deadline! + 1;
  poker.tick!(s, now, rnd);
  ok(s.bbSeat === 2 && s.sbSeat === -1 && s.button === 0, 'both blinds bust → BB to next player, dead SB, dead button');
  // Track that every live player posts the big blind exactly once per orbit.
  const bbs = [s.bbSeat];
  for (let h = 0; h < 7; h++) {
    foldRound(s);
    bbs.push(s.bbSeat);
  }
  ok(bbs.join() === '2,3,4,5,2,3,4,5', 'big blind visits every live player in order');
}
{
  // Busting down to heads-up: no one posts the big blind twice in a row.
  const s = mk(4); // button 3, SB 0, BB 1
  for (let g = 0; g < 10 && s.street !== 'handEnd'; g++) act(s, s.turn, { type: 'fold' });
  bust(s, [0, 3]);
  now = s.deadline! + 1;
  poker.tick!(s, now, rnd);
  ok(s.bbSeat === 2 && s.sbSeat === 1 && s.button === 1, 'heads-up after a double bust: last BB becomes button/SB, BB moves on');
  foldRound(s);
  ok(s.bbSeat === 1 && s.sbSeat === 2 && s.button === 2, 'heads-up alternates');
}
{
  // Random games with all the busting: blinds always posted by live players, BB never repeats while 3+ are in.
  for (let g = 0; g < 80; g++) {
    const count = 3 + (g % 6);
    const s = mk(count, { chips: 500, blindsUp: 10 });
    let lastBb = -1;
    let bad = '';
    for (let steps = 0; steps < 20000 && s.street !== 'over' && !bad; steps++) {
      if (s.street === 'handEnd') {
        now = s.deadline! + 1;
        poker.tick!(s, now, rnd);
        if (s.street === 'over') break;
        const live = s.seats.filter((p) => !p.out).length;
        if (s.seats[s.bbSeat].out || (s.sbSeat >= 0 && s.seats[s.sbSeat].out)) bad = 'blind posted by an out seat';
        if (live >= 3 && s.bbSeat === lastBb) bad = 'big blind twice in a row';
        lastBb = s.bbSeat;
        continue;
      }
      if (lastBb < 0) lastBb = s.bbSeat;
      const o = poker.view(s, s.seats[s.turn].id).options!;
      const x = rnd();
      act(s, s.turn, x < 0.3 ? { type: 'allin' } : x < 0.5 && !o.canCheck ? { type: 'fold' } : { type: o.canCheck ? 'check' : 'call' });
    }
    if (bad) {
      ok(false, `dead-button random game ${g}: ${bad}`);
      break;
    }
  }
  ok(true, 'dead-button random games: blinds always valid');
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


// ---- turn timer (option) ----
{
  const T = withTurnTimer(poker);
  const s = startTurnClock(T, mk(3), 30_000);
  const c = turnClockOf(s)!;
  const t0 = s.turn;
  ok(c.player === s.seats[t0].id, 'timer: the player to act is on the clock');
  T.tick!(s, c.deadline!, rnd);
  ok(s.seats[t0].folded, 'timer: facing a bet → folds');
  ok(!isError(T.action(s, s.seats[s.turn].id, { type: 'call' }, rnd)), 'next player calls');
  const t2 = s.turn;
  T.tick!(s, c.deadline!, rnd);
  ok(!s.seats[t2].folded && s.street === 'flop', 'timer: nothing to call → checks');
  ok(c.player === s.seats[s.turn].id, 'timer: the clock follows the action');
}

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log('\nall poker tests passed');
