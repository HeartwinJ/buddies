import { describe, it, expect, afterAll } from 'vitest';
import { startTurnClock, turnClockOf, withTurnTimer } from './turntimer.ts';
import {
  ROUND_END_MS,
  SWAP_MS,
  clearsPile,
  clock,
  president,
  presidentPlayError,
  presValue,
  rolesFor,
  type PresState,
} from './president.ts';
import { isError, type ActionReturn } from './types.ts';
import { rankOf } from './cards.ts';

let seed = 5;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
let now = 1_000_000;
const realNow = clock.now;
// Set at load time: some fixtures are built while describe blocks are collected.
clock.now = () => now;
afterAll(() => {
  clock.now = realNow;
});

const A = 'alice',
  B = 'bob',
  C = 'carol',
  D = 'dan';
const act = (s: PresState, p: string, a: unknown) => president.action(s, p, a as any, rnd);
const errOf = <S>(r: ActionReturn<S>) => (isError(r) ? r.error : null);

function mk(hands: string[][], rounds = 1, extra: Record<string, string> = {}): PresState {
  const s = president.setup({ players: [A, B, C, D].slice(0, hands.length), options: { rounds, ...extra }, random: rnd });
  s.hands = hands.map((h) => [...h]);
  s.turn = 0;
  return s;
}

/** Plays a 4-player round 1 to its end: finishing order A, B, C, D. */
function toRoundEnd(rounds = 3): PresState {
  const s = president.setup({ players: [A, B, C, D], options: { rounds }, random: rnd });
  s.hands = [['5h'], ['6h'], ['8h'], ['Th', 'Jc']];
  s.turn = 0;
  s.pile = [];
  act(s, A, { type: 'play', cards: ['5h'] });
  act(s, B, { type: 'play', cards: ['6h'] });
  act(s, C, { type: 'play', cards: ['8h'] });
  return s;
}

describe('setup', () => {
  const s = president.setup({ players: [A, B, C, D], options: { rounds: 3 }, random: rnd });
  it('whole deck dealt', () => {
    for (const h of s.hands) expect(h).toHaveLength(13);
  });
  it('3♣ holder leads round 1', () => {
    expect(s.hands[s.turn]).toContain('3c');
  });
  it('round 1 starts in play', () => {
    expect(s.rounds).toBe(3);
    expect(s.round).toBe(1);
    expect(s.phase).toBe('play');
    expect(s.deadline).toBeNull();
    expect(s.roles).toBeNull();
  });
  it('the log marks where the round starts', () => {
    expect(s.log).toEqual([{ seq: 1, kind: 'round', round: 1 }]);
  });
  it('bad option falls back to default', () => {
    const s5 = president.setup({ players: [A, B, C, D, 'e'], options: { rounds: 9 }, random: rnd });
    expect(s5.rounds).toBe(3);
  });
  it('rounds option is accepted as a string too', () => {
    expect(president.setup({ players: [A, B, C], options: { rounds: '5' }, random: rnd }).rounds).toBe(5);
  });
  it('3–7 players; the deck is dealt unevenly with 5', () => {
    expect(president.meta.minPlayers).toBe(3);
    expect(president.meta.maxPlayers).toBe(7);
    const s5 = president.setup({ players: [A, B, C, D, 'e'], options: {}, random: rnd });
    expect(s5.hands.reduce((n, h) => n + h.length, 0)).toBe(52);
  });
});

describe('play rules', () => {
  it('lead a pair', () => {
    expect(presidentPlayError({ pile: [] }, ['7h', '7c'])).toBeNull();
  });
  it('mixed ranks rejected', () => {
    expect(presidentPlayError({ pile: [] }, ['7h', '8c'])).toBe('Play cards of one rank');
  });
  const pile = [{ by: 0, cards: ['9h', '9c'] }];
  it('higher pair beats', () => {
    expect(presidentPlayError({ pile }, ['Th', 'Tc'])).toBeNull();
  });
  it('equal rank does not beat', () => {
    expect(presidentPlayError({ pile }, ['9s', '9d'])).toBe('Play a higher rank (or pass)');
  });
  it('wrong count rejected', () => {
    expect(presidentPlayError({ pile }, ['Ah'])).toBe('Play 2 cards');
    expect(presidentPlayError({ pile: [{ by: 0, cards: ['9h'] }] }, ['Ah', 'Ac'])).toBe('Play a single card');
  });
  it('2 beats ace', () => {
    expect(presidentPlayError({ pile: [{ by: 0, cards: ['As'] }] }, ['2c'])).toBeNull();
  });
  it('ace does not beat 2', () => {
    expect(presidentPlayError({ pile: [{ by: 0, cards: ['2s'] }] }, ['Ac'])).toBe('Play a higher rank (or pass)');
  });
  it('3 is lowest', () => {
    expect(presidentPlayError({ pile: [{ by: 0, cards: ['Ks'] }] }, ['3c'])).toBe('Play a higher rank (or pass)');
    expect(presValue('3')).toBe(0);
    expect(presValue('2')).toBe(12);
  });
  it('clearsPile', () => {
    expect(clearsPile(undefined, ['2c'])).toBeNull();
    expect(clearsPile({ twosClear: true, bombs: false }, ['2c'])).toBe('two');
    expect(clearsPile({ twosClear: true, bombs: false }, ['Ac'])).toBeNull();
    expect(clearsPile({ twosClear: false, bombs: true }, ['6h', '6c', '6d', '6s'])).toBe('bomb');
    expect(clearsPile({ twosClear: false, bombs: true }, ['6h', '6c', '6d'])).toBeNull();
  });
});

describe('tricks', () => {
  const s = mk([
    ['5h', '9c', 'Kd'],
    ['6h', '7c', '2d'],
    ['4h', 'Qc', 'Js'],
  ]);
  it('cannot pass when leading', () => {
    expect(errOf(act(s, A, { type: 'pass' }))).toBe('You’re leading — play something');
  });
  it('out of turn rejected', () => {
    expect(errOf(act(s, B, { type: 'play', cards: ['6h'] }))).toBe('Not your turn');
    expect(errOf(act(s, B, { type: 'pass' }))).toBe('Not your turn');
  });
  it('must be one rank', () => {
    expect(errOf(act(s, A, { type: 'play', cards: ['5h', '9c'] }))).toBe('Play cards of one rank');
  });
  it('bad card lists rejected', () => {
    expect(errOf(act(s, A, { type: 'play', cards: [] }))).toBe('Pick 1 to 4 cards');
    expect(errOf(act(s, A, { type: 'play', cards: ['5h', '5h'] }))).toBe('Pick 1 to 4 cards');
    expect(errOf(act(s, A, { type: 'play', cards: 'x' }))).toBe('Pick 1 to 4 cards');
    expect(errOf(act(s, A, { type: 'play', cards: ['6h'] }))).toBe('You don’t hold those cards');
  });
  it('non-player and unknown actions rejected', () => {
    expect(errOf(act(s, 'mallory', { type: 'pass' }))).toBe('You are not playing');
    expect(errOf(act(s, A, { type: 'dance' }))).toBe('Unknown action');
    expect(errOf(act(s, A, null))).toBe('Unknown action');
    expect(errOf(act(s, A, { type: 'give', cards: ['5h'] }))).toBe('Not swapping now');
    expect(errOf(act(s, A, { type: 'ready' }))).toBe('Not between rounds');
  });
  it('A leads 5', () => {
    expect(isError(act(s, A, { type: 'play', cards: ['5h'] }))).toBe(false);
    expect(s.turn).toBe(1);
  });
  it('B beats with 6', () => {
    expect(isError(act(s, B, { type: 'play', cards: ['6h'] }))).toBe(false);
    expect(s.turn).toBe(2);
  });
  it('lower rejected', () => {
    expect(errOf(act(s, C, { type: 'play', cards: ['4h'] }))).toBe('Play a higher rank (or pass)');
  });
  it('C passes', () => {
    expect(isError(act(s, C, { type: 'pass' }))).toBe(false);
    expect(s.turn).toBe(0);
  });
  it('A plays 9', () => {
    expect(isError(act(s, A, { type: 'play', cards: ['9c'] }))).toBe(false);
    expect(s.turn).toBe(1);
  });
  it('B passes', () => {
    expect(isError(act(s, B, { type: 'pass' }))).toBe(false);
  });
  it('everyone else passed → A wins the trick and leads', () => {
    // C already passed → skipped; trick goes to A.
    expect(s.pile).toHaveLength(0);
    expect(s.turn).toBe(0);
    expect(s.log.at(-1)).toMatchObject({ kind: 'trick', by: 0 });
  });
  it('passes reset after a trick', () => {
    expect(s.passed.every((p) => !p)).toBe(true);
  });
  it('the pile is stored sorted', () => {
    const t = mk([['Kd', 'Kc'], ['6h'], ['4h']]);
    act(t, A, { type: 'play', cards: ['Kd', 'Kc'] });
    expect(t.pile[0].cards).toEqual(['Kc', 'Kd']);
  });
});

describe('finishing and round end (1 round)', () => {
  const s = mk([['5h'], ['6h', '7c'], ['4h', 'Qc']]);
  it('A finished first', () => {
    act(s, A, { type: 'play', cards: ['5h'] });
    expect(s.finished).toEqual([0]);
    expect(s.log.at(-1)).toMatchObject({ kind: 'out', by: 0, place: 1 });
  });
  it('C leads after winning the trick', () => {
    act(s, B, { type: 'play', cards: ['7c'] });
    act(s, C, { type: 'play', cards: ['Qc'] });
    // A is out, B passes → C wins trick and leads.
    act(s, B, { type: 'pass' });
    expect(s.pile).toHaveLength(0);
    expect(s.turn).toBe(2);
  });
  it('round ends when one player has cards left; last round → over', () => {
    act(s, C, { type: 'play', cards: ['4h'] });
    act(s, B, { type: 'play', cards: ['6h'] });
    expect(s.phase).toBe('over');
    expect(s.deadline).toBeNull();
  });
  it('finishing order', () => {
    expect(s.finished).toEqual([0, 2, 1]);
  });
  it('points by place', () => {
    expect(s.scores).toEqual([2, 0, 1]);
  });
  it('roles for 3 players', () => {
    expect(s.roles).toEqual(['president', 'scum', 'citizen']);
  });
  it('President wins', () => {
    expect(president.result(s)).toEqual({ winners: [A], summary: 'Became President' });
  });
  it('no actions once the game is over', () => {
    expect(errOf(act(s, A, { type: 'ready' }))).toBe('The game is over');
  });
  it('no result mid-game', () => {
    expect(president.result(mk([['5h'], ['6h'], ['7h']]))).toBeNull();
  });
});

describe('results', () => {
  it('multi-round result shows points; ties share the win', () => {
    const s = mk([['5h'], ['6h'], ['7h']], 3);
    s.phase = 'over';
    s.scores = [4, 4, 1];
    expect(president.result(s)).toEqual({ winners: [A, B], summary: '4 points' });
  });
  it('everyone tied → draw', () => {
    const s = mk([['5h'], ['6h'], ['7h']], 3);
    s.phase = 'over';
    s.scores = [3, 3, 3];
    expect(president.result(s)).toEqual({ winners: [], draw: true, summary: 'Everyone tied on 3 points' });
  });
});

describe('trick won by a player who just went out', () => {
  it('lead passes to the next player still in', () => {
    const s = mk([['2h'], ['6h', '7c'], ['4h', 'Qc']]);
    act(s, A, { type: 'play', cards: ['2h'] });
    act(s, B, { type: 'pass' });
    act(s, C, { type: 'pass' });
    expect(s.pile).toHaveLength(0);
    expect(s.turn).toBe(1);
  });
});

describe('roles', () => {
  it('roles for 4', () => {
    expect(rolesFor([2, 0, 3, 1], 4)).toEqual(['vice', 'scum', 'president', 'viceScum']);
  });
  it('roles for 5', () => {
    expect(rolesFor([0, 1, 2, 3, 4], 5)).toEqual(['president', 'vice', 'citizen', 'viceScum', 'scum']);
  });
});

describe('swap between rounds', () => {
  const s = toRoundEnd(3);
  const roles = () => s.roles!;
  const scum = () => roles().indexOf('scum');
  const pres = () => roles().indexOf('president');
  it('round 1 over → results pause', () => {
    expect(s.phase).toBe('roundEnd');
    expect(s.deadline).toBe(now + ROUND_END_MS);
    expect(president.nextTick!(s)).toBe(s.deadline);
  });
  it('roles by finishing order', () => {
    expect(roles()).toEqual(['president', 'vice', 'viceScum', 'scum']);
  });
  it('cannot play between rounds', () => {
    expect(errOf(act(s, A, { type: 'play', cards: ['5h'] }))).toBe('Not playing now');
    expect(errOf(act(s, A, { type: 'pass' }))).toBe('Not playing now');
  });
  it('ready is recorded until everyone is ready', () => {
    act(s, A, { type: 'ready' });
    expect(s.ready).toEqual([true, false, false, false]);
    expect(s.phase).toBe('roundEnd');
  });
  it('all ready → round 2 starts with the swap', () => {
    [B, C, D].forEach((p) => act(s, p, { type: 'ready' }));
    expect(s.round).toBe(2);
    expect(s.phase).toBe('swap');
    expect(s.deadline).toBe(now + SWAP_MS);
    expect(president.nextTick!(s)).toBe(s.deadline);
  });
  it('scum gave 2 cards to the President', () => {
    expect(s.hands[scum()]).toHaveLength(11);
    expect(s.hands[pres()]).toHaveLength(15);
  });
  it('president received the cards', () => {
    const sw = s.swaps.find((x) => x.high === pres())!;
    for (const c of sw.fromLow) expect(s.hands[pres()]).toContain(c);
  });
  it('scum gave their best cards', () => {
    const sw = s.swaps.find((x) => x.high === pres())!;
    const rank = (c: string) => '3456789TJQKA2'.indexOf(rankOf(c));
    const minGiven = Math.min(...sw.fromLow.map(rank));
    expect(s.hands[scum()].every((c) => rank(c) <= minGiven)).toBe(true);
  });
  it('swap views', () => {
    const vScum = president.view(s, s.players[scum()]);
    const vOther = president.view(s, s.players[roles().indexOf('vice')]);
    expect(vScum.mySwap?.youAre).toBe('low');
    expect(vOther.mySwap?.youAre).toBe('high');
    expect(vOther.mySwap?.fromLow).toHaveLength(1);
    expect(president.view(s, null).mySwap).toBeNull();
    expect(president.view(s, A).swaps).toEqual([
      { low: 3, high: 0, count: 2, done: false },
      { low: 2, high: 1, count: 1, done: false },
    ]);
  });
  it('others don’t see the President swap', () => {
    const sw = s.swaps.find((x) => x.high === pres())!;
    expect(JSON.stringify(president.view(s, s.players[roles().indexOf('vice')]))).not.toContain(JSON.stringify(sw.fromLow));
    expect(JSON.stringify(president.view(s, null))).not.toContain(JSON.stringify(sw.fromLow));
  });
  it('scum cannot choose', () => {
    expect(errOf(act(s, s.players[scum()], { type: 'give', cards: [s.hands[scum()][0]] }))).toBe('You have nothing to give');
  });
  it('president must give 2', () => {
    expect(errOf(act(s, s.players[pres()], { type: 'give', cards: [s.hands[pres()][0]] }))).toBe('Pick 2 cards to give');
  });
  it('vice must give 1, and only cards they hold', () => {
    const vice = s.players[roles().indexOf('vice')];
    expect(errOf(act(s, vice, { type: 'give', cards: [] }))).toBe('Pick 1 card to give');
    expect(errOf(act(s, vice, { type: 'give', cards: [s.hands[scum()][0]] }))).toBe('You don’t hold those cards');
  });
  it('cannot play during the swap', () => {
    expect(errOf(act(s, s.players[s.turn], { type: 'play', cards: [s.hands[s.turn][0]] }))).toBe('Not playing now');
  });
  it('president gives 2 back', () => {
    expect(isError(act(s, s.players[pres()], { type: 'give', cards: s.hands[pres()].slice(0, 2) }))).toBe(false);
    expect(s.hands[pres()]).toHaveLength(13);
    expect(errOf(act(s, s.players[pres()], { type: 'give', cards: s.hands[pres()].slice(0, 2) }))).toBe('You have nothing to give');
  });
  it('still waiting for the vice-president', () => {
    expect(s.phase).toBe('swap');
  });
  it('tick before the deadline is too early', () => {
    expect(errOf(president.tick!(s, s.deadline! - 1000, rnd))).toBe('Too early');
  });
  it('timer scheduled; timeout auto-gives the lowest cards; everyone back to 13', () => {
    now += 60_000;
    expect(president.nextTick!(s)).not.toBeNull();
    const vice = roles().indexOf('vice');
    const lowest = [...s.hands[vice]].sort((a, b) => presValue(rankOf(a)) - presValue(rankOf(b)))[0];
    president.tick!(s, now, rnd);
    expect(s.phase).toBe('play');
    expect(s.deadline).toBeNull();
    for (const h of s.hands) expect(h).toHaveLength(13);
    expect(s.swaps.find((x) => x.high === vice)!.fromHigh).toEqual([lowest]);
    expect(president.nextTick!(s)).toBeNull();
  });
  it('scum leads round 2', () => {
    expect(s.turn).toBe(scum());
  });
  it('tick with no timer running', () => {
    expect(errOf(president.tick!(s, now, rnd))).toBe('Too early');
    s.deadline = now;
    expect(errOf(president.tick!(s, now, rnd))).toBe('No timer');
    s.deadline = null;
  });
});

describe('round end timer', () => {
  it('results pause times out into the next round', () => {
    const s = toRoundEnd(3);
    const at = s.deadline!;
    president.tick!(s, at, rnd);
    expect(s.round).toBe(2);
    expect(s.phase).toBe('swap');
    expect(s.deadline).toBe(at + SWAP_MS);
  });
  it('3 players: President and Scum swap 1', () => {
    const s = mk([['5h'], ['6h'], ['7h', '8h']], 3);
    act(s, A, { type: 'play', cards: ['5h'] });
    act(s, B, { type: 'play', cards: ['6h'] });
    expect(s.phase).toBe('roundEnd');
    [A, B, C].forEach((p) => act(s, p, { type: 'ready' }));
    expect(s.swaps).toHaveLength(1);
    expect(s.swaps[0]).toMatchObject({ low: 2, high: 0, count: 1 });
    expect(s.hands.map((h) => h.length)).toEqual([19, 17, 16]);
  });
  it('the scores add up across rounds', () => {
    const s = toRoundEnd(3);
    expect(s.scores).toEqual([3, 2, 1, 0]);
  });
});

describe('hidden info', () => {
  const s = president.setup({ players: [A, B, C], options: {}, random: rnd });
  it('others’ hands not in view', () => {
    const json = JSON.stringify(president.view(s, A));
    expect(s.hands[1].some((c) => json.includes(`"${c}"`))).toBe(false);
    expect(s.hands[2].some((c) => json.includes(`"${c}"`))).toBe(false);
  });
  it('spectator has no hand', () => {
    expect(president.view(s, null).hand).toBeNull();
    expect(president.view(s, 'stranger').hand).toBeNull();
    const json = JSON.stringify(president.view(s, null));
    expect(s.hands.flat().some((c) => json.includes(`"${c}"`))).toBe(false);
  });
  it('own hand is sorted and counts are public', () => {
    const v = president.view(s, A);
    expect(v.hand).toHaveLength(s.hands[0].length);
    expect(v.handCounts).toEqual(s.hands.map((h) => h.length));
    const vals = v.hand!.map((c) => presValue(rankOf(c)));
    expect(vals).toEqual([...vals].sort((a, b) => a - b));
  });
});

describe('log', () => {
  it('keeps only the last 40 entries', () => {
    const hands = [
      ['3c', '4c', '5c', '6c', '7c', '8c', '9c', 'Tc', 'Jc', 'Qc', 'Kc', 'Ac', '2c'],
      ['3d', '4d', '5d', '6d', '7d', '8d', '9d', 'Td', 'Jd', 'Qd', 'Kd', 'Ad', '2d'],
      ['3h', '4h', '5h', '6h', '7h', '8h', '9h', 'Th', 'Jh', 'Qh', 'Kh', 'Ah', '2h'],
    ];
    const s = mk(hands);
    for (let i = 0; i < 12; i++) {
      act(s, A, { type: 'play', cards: [s.hands[0][0]] });
      act(s, B, { type: 'pass' });
      act(s, C, { type: 'pass' });
    }
    expect(s.seq).toBeGreaterThan(40);
    expect(s.log).toHaveLength(40);
    expect(s.log.at(-1)!.seq).toBe(s.seq);
  });
});

describe('variants: options', () => {
  it('variants default to off', () => {
    const s = president.setup({ players: [A, B, C], options: { rounds: 1 }, random: rnd });
    expect(s.rules).toEqual({ twosClear: false, bombs: false });
  });
  it('variants switch on', () => {
    const v = president.setup({ players: [A, B, C], options: { rounds: 1, twosClear: 'on', bombs: 'on' }, random: rnd });
    expect(v.rules).toEqual({ twosClear: true, bombs: true });
    // rules are in the view
    expect(president.view(v, A).rules.bombs).toBe(true);
  });
  it('variant lobby options exist', () => {
    const meta = president.meta.options!.map((o) => o.key);
    expect(meta).toContain('twosClear');
    expect(meta).toContain('bombs');
  });
});

describe('variants: 2s clear the pile', () => {
  it('off: a 2 does not clear the pile', () => {
    const off = mk([
      ['5h', '9c'],
      ['2d', '7c'],
      ['4h', 'Qc'],
    ]);
    act(off, A, { type: 'play', cards: ['5h'] });
    act(off, B, { type: 'play', cards: ['2d'] });
    expect(off.pile).toHaveLength(2);
    expect(off.turn).toBe(2);
  });
  it('on: a 2 clears the pile and the player leads again', () => {
    const s = mk(
      [
        ['5h', '9c'],
        ['2d', '7c', '8c'],
        ['4h', 'Qc'],
      ],
      1,
      { twosClear: 'on' },
    );
    act(s, A, { type: 'play', cards: ['5h'] });
    // on: B plays a 2
    expect(isError(act(s, B, { type: 'play', cards: ['2d'] }))).toBe(false);
    // on: the pile is cleared and B leads again
    expect(s.pile).toHaveLength(0);
    expect(s.turn).toBe(1);
    // on: logged as cleared by a 2
    expect(s.log[s.log.length - 1]).toEqual({ seq: s.seq, kind: 'trick', by: 1, clear: 'two' });
    // on: passes reset
    expect(s.passed.every((p) => !p)).toBe(true);
  });
  it('on: a single 2 cannot go on a pair; a pair of 2s clears a pair', () => {
    const p = mk(
      [
        ['5h', '5c', '9c'],
        ['2d', '2c', '7c'],
        ['4h', 'Qc', 'Js'],
      ],
      1,
      { twosClear: 'on' },
    );
    act(p, A, { type: 'play', cards: ['5h', '5c'] });
    expect(errOf(act(p, B, { type: 'play', cards: ['2d'] }))).toBe('Play 2 cards');
    act(p, B, { type: 'play', cards: ['2d', '2c'] });
    expect(p.pile).toHaveLength(0);
    expect(p.turn).toBe(1);
  });
  it('on: leading a 2 clears and you lead again', () => {
    const l = mk(
      [
        ['2h', '9c'],
        ['6d', '7c'],
        ['4h', 'Qc'],
      ],
      1,
      { twosClear: 'on' },
    );
    act(l, A, { type: 'play', cards: ['2h'] });
    expect(l.pile).toHaveLength(0);
    expect(l.turn).toBe(0);
  });
  it('on: out on a 2 → next player in leads', () => {
    const o = mk([['5h'], ['2d'], ['4h', 'Qc'], ['6c', '8d']], 1, { twosClear: 'on' });
    act(o, A, { type: 'play', cards: ['5h'] });
    act(o, B, { type: 'play', cards: ['2d'] });
    expect(o.pile).toHaveLength(0);
    expect(o.turn).toBe(2);
    expect(o.finished).toEqual([0, 1]);
  });
});

describe('variants: four of a kind is a bomb', () => {
  const pile4 = [{ by: 0, cards: ['2s'] }];
  const rules = { twosClear: false, bombs: true };
  it('off: four 6s cannot go on a 2', () => {
    expect(presidentPlayError({ pile: pile4 }, ['6h', '6c', '6d', '6s'])).toBe('Play a single card');
  });
  it('on: four 6s bomb a 2', () => {
    expect(presidentPlayError({ pile: pile4, rules }, ['6h', '6c', '6d', '6s'])).toBeNull();
  });
  it('on: low bomb on a pair', () => {
    expect(presidentPlayError({ pile: [{ by: 0, cards: ['Kh', 'Kc'] }], rules }, ['3h', '3c', '3d', '3s'])).toBeNull();
  });
  it('on: three of a kind is not a bomb', () => {
    expect(presidentPlayError({ pile: [{ by: 0, cards: ['Kh', 'Kc'] }], rules }, ['3h', '3c', '3d'])).toBe('Play 2 cards');
  });
  it('on: B bombs an ace; bomb clears the pile, B leads again', () => {
    const s = mk(
      [
        ['Ah', '9c'],
        ['6h', '6c', '6d', '6s', '8c'],
        ['4h', 'Qc'],
      ],
      1,
      { bombs: 'on' },
    );
    act(s, A, { type: 'play', cards: ['Ah'] });
    expect(isError(act(s, B, { type: 'play', cards: ['6h', '6c', '6d', '6s'] }))).toBe(false);
    const last = s.log[s.log.length - 1];
    expect(s.pile).toHaveLength(0);
    expect(s.turn).toBe(1);
    expect(last).toMatchObject({ kind: 'trick', clear: 'bomb' });
  });
  it('on: bombing out → next player in leads', () => {
    const e = mk(
      [
        ['Ah', '9c'],
        ['6h', '6c', '6d', '6s'],
        ['4h'],
      ],
      1,
      { bombs: 'on' },
    );
    act(e, A, { type: 'play', cards: ['Ah'] });
    act(e, B, { type: 'play', cards: ['6h', '6c', '6d', '6s'] });
    expect(e.finished[0]).toBe(1);
    expect(e.turn).toBe(2);
    expect(e.phase).toBe('play');
  });
  it('on: a bomb that leaves one player with cards ends the round', () => {
    const e = mk([['6h', '6c', '6d', '6s'], ['4h']], 1, { bombs: 'on' });
    // two-player fixture: A bombs out, B is the last one holding cards
    act(e, A, { type: 'play', cards: ['6h', '6c', '6d', '6s'] });
    expect(e.phase).toBe('over');
    expect(e.finished).toEqual([0, 1]);
  });
});

describe('random full games', () => {
  it('100 random games finish with correct score totals', () => {
    for (let g = 0; g < 100; g++) {
      const n = 3 + (g % 5);
      const players = Array.from({ length: n }, (_, i) => `p${i}`);
      const variants: Record<string, string> =
        g % 4 === 1 ? { twosClear: 'on' } : g % 4 === 2 ? { bombs: 'on' } : g % 4 === 3 ? { twosClear: 'on', bombs: 'on' } : {};
      const s = president.setup({ players, options: { rounds: 3, ...variants }, random: rnd });
      let steps = 0;
      const errors: string[] = [];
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
          const bomb = s.rules.bombs && cs.length === 4 && rnd() < 0.5;
          const cand = bomb ? cs : top ? cs.slice(0, top.cards.length) : cs.slice(0, 1 + Math.floor(rnd() * cs.length));
          if (cand.length && !presidentPlayError(s, cand) && (!top || bomb || cand.length === top.cards.length)) {
            play = cand;
            if (rnd() < 0.5) break;
          }
        }
        const r =
          play && (rnd() < 0.85 || !top) ? act(s, players[me], { type: 'play', cards: play }) : act(s, players[me], { type: 'pass' });
        if (isError(r)) {
          errors.push(r.error);
          break;
        }
      }
      expect(errors).toEqual([]);
      expect(s.phase).toBe('over');
      expect(s.scores.reduce((a, b) => a + b, 0)).toBe((3 * (n * (n - 1))) / 2);
    }
  });
});

describe('turn timer (option)', () => {
  it('timer: leading → plays the lowest single; following → passes', () => {
    const T = withTurnTimer(president);
    const s = startTurnClock(T, mk([['5d', '3c', '9h'], ['4h', '9s'], ['6c', 'Kd']]), 30_000);
    const c = turnClockOf(s)!;
    // timer: alice is on the clock
    expect(c.player).toBe(A);
    T.tick!(s, c.deadline!, rnd);
    // timer: leading → plays the lowest single
    expect(s.pile).toHaveLength(1);
    expect(s.pile[0].cards).toEqual(['3c']);
    expect(s.turn).toBe(1);
    T.tick!(s, c.deadline!, rnd);
    // timer: following → passes
    expect(s.passed[1]).toBe(true);
    expect(s.turn).toBe(2);
    expect(s.hands[1]).toHaveLength(2);
  });
  it('waiting: only during play', () => {
    const s = mk([['5h'], ['6h'], ['7h']]);
    expect(president.turnTimer!.waiting(s)).toEqual({ player: A, key: `1:${s.seq}` });
    s.phase = 'roundEnd';
    expect(president.turnTimer!.waiting(s)).toBeNull();
  });
  it('timeout with no cards to lead', () => {
    const s = mk([[], ['6h'], ['7h']]);
    expect(errOf(president.turnTimer!.timeout(s, A, rnd))).toBe('No cards');
  });
});
