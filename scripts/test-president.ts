// Unit tests for the President module. Run: npx tsx scripts/test-president.ts
import { clock, president, presidentPlayError, rolesFor, type PresState } from '../shared/games/president.ts';
import { isError } from '../shared/games/types.ts';
import { rankOf } from '../shared/games/cards.ts';

let failed = 0;
const ok = (c: unknown, m: string) => {
  if (c) console.log('ok -', m);
  else {
    failed++;
    console.error('FAIL -', m);
  }
};

let seed = 5;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
let now = 1_000_000;
clock.now = () => now;
const A = 'alice', B = 'bob', C = 'carol', D = 'dan';
const act = (s: PresState, p: string, a: unknown) => president.action(s, p, a as any, rnd);

function mk(hands: string[][], rounds = 1): PresState {
  const s = president.setup({ players: [A, B, C, D].slice(0, hands.length), options: { rounds }, random: rnd });
  s.hands = hands.map((h) => [...h]);
  s.turn = 0;
  return s;
}

// ---- setup ----
{
  const s = president.setup({ players: [A, B, C, D], options: { rounds: 3 }, random: rnd });
  ok(s.hands.every((h) => h.length === 13), 'whole deck dealt');
  ok(s.hands[s.turn].includes('3c'), '3♣ holder leads round 1');
  ok(s.rounds === 3 && s.round === 1 && s.phase === 'play', 'round 1 starts in play');
  const s5 = president.setup({ players: [A, B, C, D, 'e'], options: { rounds: 9 }, random: rnd });
  ok(s5.rounds === 3, 'bad option falls back to default');
}

// ---- play rules ----
{
  ok(presidentPlayError({ pile: [] }, ['7h', '7c']) === null, 'lead a pair');
  ok(presidentPlayError({ pile: [] }, ['7h', '8c']) !== null, 'mixed ranks rejected');
  const pile = [{ by: 0, cards: ['9h', '9c'] }];
  ok(presidentPlayError({ pile }, ['Th', 'Tc']) === null, 'higher pair beats');
  ok(presidentPlayError({ pile }, ['9s', '9d']) !== null, 'equal rank does not beat');
  ok(presidentPlayError({ pile }, ['Ah']) !== null, 'wrong count rejected');
  ok(presidentPlayError({ pile: [{ by: 0, cards: ['As'] }] }, ['2c']) === null, '2 beats ace');
  ok(presidentPlayError({ pile: [{ by: 0, cards: ['2s'] }] }, ['Ac']) !== null, 'ace does not beat 2');
  ok(presidentPlayError({ pile: [{ by: 0, cards: ['Ks'] }] }, ['3c']) !== null, '3 is lowest');
}

// ---- tricks ----
{
  const s = mk([['5h', '9c', 'Kd'], ['6h', '7c', '2d'], ['4h', 'Qc', 'Js']]);
  ok(isError(act(s, A, { type: 'pass' })), 'cannot pass when leading');
  ok(isError(act(s, B, { type: 'play', cards: ['6h'] })), 'out of turn rejected');
  ok(isError(act(s, A, { type: 'play', cards: ['5h', '9c'] })), 'must be one rank');
  ok(!isError(act(s, A, { type: 'play', cards: ['5h'] })) && s.turn === 1, 'A leads 5');
  ok(!isError(act(s, B, { type: 'play', cards: ['6h'] })) && s.turn === 2, 'B beats with 6');
  ok(isError(act(s, C, { type: 'play', cards: ['4h'] })), 'lower rejected');
  ok(!isError(act(s, C, { type: 'pass' })) && s.turn === 0, 'C passes');
  ok(!isError(act(s, A, { type: 'play', cards: ['9c'] })) && s.turn === 1, 'A plays 9');
  ok(!isError(act(s, B, { type: 'pass' })), 'B passes');
  // C already passed → skipped; trick goes to A.
  ok(s.pile.length === 0 && s.turn === 0, 'everyone else passed → A wins the trick and leads');
  ok(s.passed.every((p) => !p), 'passes reset after a trick');
}

// ---- finishing and round end (1 round) ----
{
  const s = mk([['5h'], ['6h', '7c'], ['4h', 'Qc']]);
  act(s, A, { type: 'play', cards: ['5h'] });
  ok(s.finished.join() === '0', 'A finished first');
  act(s, B, { type: 'play', cards: ['7c'] });
  act(s, C, { type: 'play', cards: ['Qc'] });
  // A is out, B passes → C wins trick and leads.
  act(s, B, { type: 'pass' });
  ok(s.pile.length === 0 && s.turn === 2, 'C leads after winning the trick');
  act(s, C, { type: 'play', cards: ['4h'] });
  act(s, B, { type: 'play', cards: ['6h'] });
  ok(s.phase === 'over', 'round ends when one player has cards left; last round → over');
  ok(s.finished.join() === '0,2,1', 'finishing order');
  ok(s.scores.join() === '2,0,1', 'points by place');
  ok(s.roles!.join() === 'president,scum,citizen', 'roles for 3 players');
  ok(president.result(s)?.winners.join() === A, 'President wins');
}

// ---- trick won by a player who just went out: next player leads ----
{
  const s = mk([['2h'], ['6h', '7c'], ['4h', 'Qc']]);
  act(s, A, { type: 'play', cards: ['2h'] });
  act(s, B, { type: 'pass' });
  act(s, C, { type: 'pass' });
  ok(s.pile.length === 0 && s.turn === 1, 'lead passes to the next player still in');
}

// ---- roles ----
{
  ok(rolesFor([2, 0, 3, 1], 4).join() === 'vice,scum,president,viceScum', 'roles for 4');
  ok(rolesFor([0, 1, 2, 3, 4], 5).join() === 'president,vice,citizen,viceScum,scum', 'roles for 5');
}

// ---- swap between rounds ----
{
  const s = president.setup({ players: [A, B, C, D], options: { rounds: 3 }, random: rnd });
  s.hands = [['5h'], ['6h'], ['8h'], ['Th', 'Jc']];
  s.turn = 0;
  s.pile = [];
  act(s, A, { type: 'play', cards: ['5h'] });
  act(s, B, { type: 'play', cards: ['6h'] });
  act(s, C, { type: 'play', cards: ['8h'] });
  ok(s.phase === 'roundEnd', `round 1 over → results pause (finished ${s.finished})`);
  const roles = s.roles!;
  ok(roles.join() === 'president,vice,viceScum,scum', 'roles by finishing order');
  ok(isError(act(s, A, { type: 'play', cards: ['5h'] })), 'cannot play between rounds');
  [A, B, C, D].forEach((p) => act(s, p, { type: 'ready' }));
  ok(s.round === 2 && s.phase === 'swap', 'all ready → round 2 starts with the swap');
  const scum = roles.indexOf('scum');
  const pres = roles.indexOf('president');
  ok(s.hands[scum].length === 11 && s.hands[pres].length === 15, 'scum gave 2 cards to the President');
  const sw = s.swaps.find((x) => x.high === pres)!;
  ok(sw.fromLow.every((c) => s.hands[pres].includes(c)), 'president received the cards');
  // They are the scum's best cards.
  const rank = (c: string) => '3456789TJQKA2'.indexOf(rankOf(c));
  const minGiven = Math.min(...sw.fromLow.map(rank));
  ok(s.hands[scum].every((c) => rank(c) <= minGiven), 'scum gave their best cards');
  const vScum = president.view(s, s.players[scum]);
  const vOther = president.view(s, s.players[roles.indexOf('vice')]);
  ok(vScum.mySwap?.youAre === 'low' && vOther.mySwap?.youAre === 'high' && vOther.mySwap.fromLow.length === 1, 'swap views');
  ok(!JSON.stringify(president.view(s, s.players[roles.indexOf('vice')])).includes(JSON.stringify(sw.fromLow)), 'others don’t see the President swap');
  ok(isError(act(s, s.players[scum], { type: 'give', cards: [s.hands[scum][0]] })), 'scum cannot choose');
  ok(isError(act(s, s.players[pres], { type: 'give', cards: [s.hands[pres][0]] })), 'president must give 2');
  ok(!isError(act(s, s.players[pres], { type: 'give', cards: s.hands[pres].slice(0, 2) })), 'president gives 2 back');
  ok(s.phase === 'swap', 'still waiting for the vice-president');
  now += 60_000;
  ok(president.nextTick!(s) !== null, 'timer scheduled');
  president.tick!(s, now, rnd);
  ok(s.phase === 'play' && s.hands.every((h) => h.length === 13), 'timeout auto-gives; everyone back to 13');
  ok(s.turn === scum, 'scum leads round 2');
}

// ---- hidden info ----
{
  const s = president.setup({ players: [A, B, C], options: {}, random: rnd });
  const json = JSON.stringify(president.view(s, A));
  ok(!s.hands[1].some((c) => json.includes(`"${c}"`)) && !s.hands[2].some((c) => json.includes(`"${c}"`)), 'others’ hands not in view');
  ok(president.view(s, null).hand === null, 'spectator has no hand');
}

// ---- random full games finish ----
{
  for (let g = 0; g < 100; g++) {
    const n = 3 + (g % 5);
    const players = Array.from({ length: n }, (_, i) => `p${i}`);
    const s = president.setup({ players, options: { rounds: 3 }, random: rnd });
    let steps = 0;
    while (s.phase !== 'over' && steps++ < 5000) {
      if (s.phase === 'swap') {
        now += 60_000;
        president.tick!(s, now, rnd);
        continue;
      }
      if (s.phase === 'roundEnd') {
        players.forEach((p) => act(s, p, { type: 'ready' }));
        continue;
      }
      const me = s.turn;
      const hand = s.hands[me];
      const top = s.pile[s.pile.length - 1];
      const byRank = new Map<string, string[]>();
      for (const c of hand) byRank.set(rankOf(c), [...(byRank.get(rankOf(c)) ?? []), c]);
      let play: string[] | null = null;
      for (const cs of byRank.values()) {
        const cand = top ? cs.slice(0, top.cards.length) : cs.slice(0, 1 + Math.floor(rnd() * cs.length));
        if (cand.length && !presidentPlayError(s, cand) && (!top || cand.length === top.cards.length)) {
          play = cand;
          if (rnd() < 0.5) break;
        }
      }
      const r = play && (rnd() < 0.85 || !top) ? act(s, players[me], { type: 'play', cards: play }) : act(s, players[me], { type: 'pass' });
      if (isError(r)) {
        ok(false, `random game ${g}: ${r.error}`);
        break;
      }
    }
    if (s.phase !== 'over') {
      ok(false, `random game ${g} did not finish`);
      break;
    }
    const total = s.scores.reduce((a, b) => a + b, 0);
    if (total !== 3 * (n * (n - 1)) / 2) ok(false, `random game ${g}: scores ${s.scores}`);
  }
  ok(true, '100 random games finish with correct score totals');
}

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log('\nall president tests passed');
