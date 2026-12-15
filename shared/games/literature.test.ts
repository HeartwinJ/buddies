import { describe, expect, it } from 'vitest';
import { ALL_CARDS, NULL_SET, SETS, literature as L, setOf, teamOf, type LiteratureState } from './literature.ts';
import { isError, type ActionReturn } from './types.ts';

let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const P6 = ['a', 'b', 'c', 'd', 'e', 'f'];
const act = (s: LiteratureState, seat: number, a: unknown) => L.action(s, s.players[seat], a as never, rnd);
const ok = (r: ActionReturn<LiteratureState>) => {
  if (isError(r)) throw new Error(r.error);
  return r.state;
};
const err = (r: ActionReturn<LiteratureState>) => (isError(r) ? r.error : null);

/** A hand-built 6-player game: the low ♥ set split across team 0, everything else spread so all seats have cards. */
function mk(hands: string[][], players = P6): LiteratureState {
  return { players, hands: hands.map((h) => [...h]), claimed: SETS.map(() => null), misclaim: 'other', turn: 0, phase: { kind: 'play' }, log: [], seq: 0, over: false };
}
const HANDS = [
  ['2h', '3h', '9c'],
  ['4h', 'Tc', 'Ac'],
  ['5h', '6h', 'Jc'],
  ['Qc', '8s'],
  ['7h', 'Kc'],
  ['Xr', '2s'],
];

describe('setup', () => {
  it('54 cards in nine sets of six; every card dealt', () => {
    expect(ALL_CARDS).toHaveLength(54);
    expect(new Set(ALL_CARDS).size).toBe(54);
    expect(SETS).toHaveLength(9);
    expect(SETS.every((x) => x.cards.length === 6)).toBe(true);
    expect(setOf('8h')).toBe('eights');
    expect(setOf('Xb')).toBe('eights');
    expect(setOf('7d')).toBe('lod');
    expect(setOf('9d')).toBe('hid');
    const s = L.setup({ players: P6, options: {}, random: rnd });
    expect(s.hands.map((h) => h.length)).toEqual([9, 9, 9, 9, 9, 9]);
    expect(new Set(s.hands.flat()).size).toBe(54);
  });
  it('each team gets 27 cards, however many players', () => {
    for (const n of [4, 5, 7, 8]) {
      const s = L.setup({ players: P6.concat(['g', 'h']).slice(0, n), options: {}, random: rnd });
      const per = [0, 1].map((t) => s.hands.filter((_, i) => teamOf(i) === t).flat().length);
      expect(per).toEqual([27, 27]);
    }
    const s8 = L.setup({ players: [...P6, 'g', 'h'], options: {}, random: rnd });
    expect([...s8.hands.map((h) => h.length)].sort()).toEqual([6, 6, 7, 7, 7, 7, 7, 7]);
  });
  it('player limits', () => {
    expect(L.meta.minPlayers).toBe(4);
    expect(L.meta.maxPlayers).toBe(8);
  });
});

describe('asking', () => {
  it('a hit: the card changes hands and you ask again', () => {
    const s = ok(act(mk(HANDS), 0, { type: 'ask', target: 'b', card: '4h' }));
    expect(s.hands[0]).toContain('4h');
    expect(s.hands[1]).not.toContain('4h');
    expect(s.turn).toBe(0);
    expect(s.log.at(-1)).toMatchObject({ kind: 'ask', by: 0, from: 1, card: '4h', got: true });
  });
  it('a miss: the turn goes to the player you asked', () => {
    const s = ok(act(mk(HANDS), 0, { type: 'ask', target: 'd', card: '4h' }));
    expect(s.turn).toBe(3);
    expect(s.log.at(-1)).toMatchObject({ got: false });
  });
  it('the rules for who and what you can ask', () => {
    expect(err(act(mk(HANDS), 1, { type: 'ask', target: 'a', card: '2h' }))).toBe('Not your turn');
    expect(err(act(mk(HANDS), 0, { type: 'ask', target: 'c', card: '4h' }))).toBe('Ask someone on the other team');
    expect(err(act(mk(HANDS), 0, { type: 'ask', target: 'b', card: '2h' }))).toBe('You hold that card');
    expect(err(act(mk(HANDS), 0, { type: 'ask', target: 'b', card: 'Qd' }))).toBe('You can only ask for a card from a set you hold');
    expect(err(act(mk(HANDS), 0, { type: 'ask', target: 'b', card: 'Zz' }))).toBe('Pick a card');
    const empty = mk([['2h'], [], ['3h'], ['4h'], ['5h'], ['6h']]);
    expect(err(act(empty, 0, { type: 'ask', target: 'b', card: '7h' }))).toBe('They have no cards');
  });
});

describe('claiming', () => {
  const lowH = (who: Record<string, string>) => ({ type: 'claim', set: 'loh', holders: who });
  it('a right claim: your team gets the set, the cards leave, and your team picks who goes next', () => {
    // Team 0 (a, c, e) holds 2h 3h | 5h 6h | 7h; 4h is with b (team 1) → first take it, then claim.
    let s = ok(act(mk(HANDS), 0, { type: 'ask', target: 'b', card: '4h' }));
    s = ok(act(s, 0, lowH({ '2h': 'a', '3h': 'a', '4h': 'a', '5h': 'c', '6h': 'c', '7h': 'e' })));
    expect(s.claimed[SETS.findIndex((x) => x.id === 'loh')]).toBe(0);
    expect(s.hands.flat().some((c) => setOf(c) === 'loh')).toBe(false);
    expect(s.log.at(-1)).toMatchObject({ kind: 'claim', ok: true, team: 0 });
    expect(s.phase).toEqual({ kind: 'pick', team: 0, reason: 'claim', from: 0 });
    // Only team 0 picks, and only someone with cards.
    expect(err(act(s, 1, { type: 'next', player: 'b' }))).toBe('The other team picks');
    expect(err(act(s, 2, { type: 'ask', target: 'b', card: 'Kc' }))).toBe('Waiting for a team to pick who goes next');
    s = ok(act(s, 2, { type: 'next', player: 'e' }));
    expect(s.turn).toBe(4);
    expect(s.phase).toEqual({ kind: 'play' });
  });
  it('a wrong claim: the other team gets the set', () => {
    const s = ok(act(mk(HANDS), 0, lowH({ '2h': 'a', '3h': 'a', '4h': 'c', '5h': 'c', '6h': 'c', '7h': 'e' })));
    const k = SETS.findIndex((x) => x.id === 'loh');
    expect(s.claimed[k]).toBe(1);
    const e = s.log.at(-1)!;
    expect(e).toMatchObject({ kind: 'claim', ok: false, team: 1 });
    if (e.kind === 'claim') expect(e.where['4h']).toBe(1);
    expect(s.phase).toMatchObject({ kind: 'pick', team: 1 });
  });
  it('a wrong claim under the null-set rule: nobody gets the set, the other team picks who goes next', () => {
    const g = mk(HANDS);
    g.misclaim = 'null';
    const s = ok(act(g, 0, lowH({ '2h': 'a', '3h': 'a', '4h': 'c', '5h': 'c', '6h': 'c', '7h': 'e' })));
    const k = SETS.findIndex((x) => x.id === 'loh');
    expect(s.claimed[k]).toBe(NULL_SET);
    expect(s.log.at(-1)).toMatchObject({ kind: 'claim', ok: false, team: null });
    expect(s.hands.flat().some((c) => setOf(c) === 'loh')).toBe(false);
    expect(s.phase).toMatchObject({ kind: 'pick', team: 1 });
    // A right claim still goes to the claimer's team.
    const h = mk([['2h', '3h', '4h', '9c'], ['Tc'], ['5h', '6h'], ['Jc'], ['7h'], ['Qc']]);
    h.misclaim = 'null';
    expect(ok(act(h, 0, lowH({ '2h': 'a', '3h': 'a', '4h': 'a', '5h': 'c', '6h': 'c', '7h': 'e' }))).claimed[k]).toBe(0);
  });
  it('the host option picks the rule', () => {
    expect(L.setup({ players: P6, options: {}, random: rnd }).misclaim).toBe('other');
    expect(L.setup({ players: P6, options: { misclaim: 'null' }, random: rnd }).misclaim).toBe('null');
    expect(L.view(L.setup({ players: P6, options: { misclaim: 'null' }, random: rnd }), 'a').misclaim).toBe('null');
  });
  it('you must name a teammate for every card, and only for an open set', () => {
    expect(err(act(mk(HANDS), 0, lowH({ '2h': 'a', '3h': 'a', '4h': 'b', '5h': 'c', '6h': 'c', '7h': 'e' })))).toBe('Say which of your team holds each card');
    expect(err(act(mk(HANDS), 0, lowH({ '2h': 'a' })))).toBe('Say which of your team holds each card');
    const s = mk(HANDS);
    s.claimed[0] = 1;
    expect(err(act(s, 0, { type: 'claim', set: SETS[0].id, holders: {} }))).toBe('That set is already claimed');
  });
  it('with only one teammate holding cards, the pick is made for you', () => {
    // b's team has only b with cards: after b's team gets a set, b goes on.
    const s = mk([['2h', '3h', '4h', '5h', '6h', '7h', '9c'], ['Tc'], [], ['Jc'], [], ['Qc']]);
    s.turn = 0;
    const r = ok(act(s, 0, lowH({ '2h': 'a', '3h': 'a', '4h': 'a', '5h': 'a', '6h': 'a', '7h': 'a' })));
    expect(r.turn).toBe(0);
    expect(r.phase).toEqual({ kind: 'play' });
    expect(r.log.at(-1)).toMatchObject({ kind: 'next', by: null, to: 0, reason: 'claim' });
  });
  it('a team out of cards hands over to the other team', () => {
    // a holds the last cards of team 0; claiming them leaves team 0 empty → team 1 goes on.
    const s = mk([['2h', '3h', '4h', '5h', '6h', '7h'], ['Tc'], [], ['Jc', 'Qc'], [], []]);
    const r = ok(act(s, 0, lowH({ '2h': 'a', '3h': 'a', '4h': 'a', '5h': 'a', '6h': 'a', '7h': 'a' })));
    expect(r.phase).toEqual({ kind: 'pick', team: 1, reason: 'claim', from: 0 });
    expect(err(act(r, 1, { type: 'next', player: 'f' }))).toBe('Pick a teammate with cards');
    const t = ok(act(r, 5, { type: 'next', player: 'd' }));
    expect(t.turn).toBe(3);
    // Nobody to ask now: the only way on is to claim.
    expect(err(act(t, 3, { type: 'ask', target: 'a', card: 'Kc' }))).toBe('They have no cards');
  });
});

describe('the end', () => {
  it('ends when all nine sets are claimed; five or more wins', () => {
    const s = mk([['2h', '3h', '4h', '5h', '6h', '7h'], ['9h'], [], [], [], []]);
    s.claimed = SETS.map((x, k) => (x.id === 'loh' ? null : [0, 1, 2, 3, 5].includes(k) ? 1 : 0));
    // 9h is in the claimed "high ♥" set in this made-up state; it just keeps b holding a card.
    const r = ok(act(s, 0, { type: 'claim', set: 'loh', holders: { '2h': 'a', '3h': 'a', '4h': 'a', '5h': 'a', '6h': 'a', '7h': 'a' } }));
    expect(r.over).toBe(true);
    const res = L.result(r)!;
    expect(res.winners.sort()).toEqual(['b', 'd', 'f']);
    expect(res.summary).toBe('Team Teal: 5 sets to 4');
  });
});

describe('null sets at the end', () => {
  it('count for nobody; more sets still wins', () => {
    const s = mk([['2h', '3h', '4h', '5h', '6h', '7h'], ['9h'], [], [], [], []]);
    s.misclaim = 'null';
    s.claimed = SETS.map((x, k) => (x.id === 'loh' ? null : k === 1 ? NULL_SET : [2, 3, 5].includes(k) ? 1 : 0));
    const r = ok(act(s, 0, { type: 'claim', set: 'loh', holders: { '2h': 'a', '3h': 'a', '4h': 'a', '5h': 'a', '6h': 'a', '7h': 'a' } }));
    expect(r.over).toBe(true);
    expect(L.result(r)).toMatchObject({ winners: ['a', 'c', 'e'], summary: 'Team Gold: 5 sets to 3 (1 null)' });
  });
  it('a tie is a draw', () => {
    const s = mk([['2h', '3h', '4h', '5h', '6h', '7h'], ['9h'], [], [], [], []]);
    s.misclaim = 'null';
    s.claimed = SETS.map((x, k) => (x.id === 'loh' ? null : [1, 2, 3, 5].includes(k) ? 1 : 0));
    const r = ok(act(s, 0, { type: 'claim', set: 'loh', holders: { '2h': 'a', '3h': 'a', '4h': 'c', '5h': 'a', '6h': 'a', '7h': 'a' } }));
    expect(L.result(r)).toEqual({ winners: [], draw: true, summary: 'Tied 4–4 (1 null)' });
  });
});

describe('view', () => {
  it('shows only your own hand, in set order', () => {
    const v = L.view(mk(HANDS), 'a');
    expect(v.hand).toEqual(['9c', '2h', '3h']);
    expect(v.handCounts).toEqual([3, 3, 3, 2, 2, 2]);
    expect(v.teams).toEqual([0, 1, 0, 1, 0, 1]);
    expect(L.view(mk(HANDS), null).hand).toBeNull();
  });
});

describe('a whole game', () => {
  /** A player who can see every hand: claim a set the team holds, else ask for a card the other team has. */
  function oracle(s: LiteratureState): [number, unknown] {
    if (s.phase.kind === 'pick') {
      const t = s.phase.team;
      const to = s.players.findIndex((_, i) => teamOf(i) === t && s.hands[i].length > 0);
      return [s.players.findIndex((_, i) => teamOf(i) === t), { type: 'next', player: s.players[to] }];
    }
    const me = s.turn;
    const team = teamOf(me);
    for (const x of SETS) {
      if (s.claimed[SETS.indexOf(x)] !== null) continue;
      const where = x.cards.map((c) => s.hands.findIndex((h) => h.includes(c)));
      if (where.every((w) => teamOf(w) === team))
        return [me, { type: 'claim', set: x.id, holders: Object.fromEntries(x.cards.map((c, k) => [c, s.players[where[k]]])) }];
    }
    for (const c of s.hands[me]) {
      for (const want of SETS.find((x) => x.id === setOf(c))!.cards) {
        const from = s.hands.findIndex((h) => h.includes(want));
        if (teamOf(from) !== team) return [me, { type: 'ask', target: s.players[from], card: want }];
      }
    }
    throw new Error('stuck');
  }
  it('plays to the end for 4 to 8 players', () => {
    for (const n of [4, 5, 6, 7, 8]) {
      let s = L.setup({ players: [...P6, 'g', 'h'].slice(0, n), options: {}, random: rnd });
      for (let k = 0; k < 500 && !s.over; k++) {
        const [seat, a] = oracle(s);
        s = ok(act(s, seat, a));
      }
      expect(s.over).toBe(true);
      expect(s.hands.flat()).toEqual([]);
      expect(L.result(s)!.winners.length).toBeGreaterThan(0);
    }
  });
});

describe('turn timer', () => {
  it('always times out into a legal move', () => {
    for (const n of [4, 6, 7, 8]) {
      let s = L.setup({ players: [...P6, 'g', 'h'].slice(0, n), options: {}, random: rnd });
      for (let k = 0; k < 600 && !s.over; k++) {
        const w = L.turnTimer!.waiting(s)!;
        s = ok(L.turnTimer!.timeout(s, w.player, rnd));
      }
      expect(s.hands.flat().length + s.claimed.filter((c) => c !== null).length * 6).toBe(54);
    }
  });
});

describe('turn timer edge cases', () => {
  it('waits on the first player with cards of the team that picks, or on the turn holder', () => {
    const s = mk(HANDS.map((h) => [...h]));
    expect(L.turnTimer!.waiting(s)).toEqual({ player: 'a', key: '0' });
    s.phase = { kind: 'pick', team: 1, reason: 'claim', from: 0 };
    s.hands[1] = [];
    expect(L.turnTimer!.waiting(s)!.player).toBe('d');
    s.hands[3] = [];
    s.hands[5] = [];
    expect(L.turnTimer!.waiting(s)!.player).toBe('b');
    s.over = true;
    expect(L.turnTimer!.waiting(s)).toBeNull();
  });

  it('a timed-out pick chooses yourself when you can go', () => {
    const s = mk(HANDS.map((h) => [...h]));
    s.phase = { kind: 'pick', team: 1, reason: 'claim', from: 1 };
    const r = ok(L.turnTimer!.timeout(s, 'd', rnd));
    expect(r.turn).toBe(3);
    expect(r.log.at(-1)).toMatchObject({ kind: 'next', by: 3, to: 3 });
  });

  it('with nobody to ask, a timed-out turn claims its biggest set, guessing teammates for the rest', () => {
    // Team 1 has no cards left; a must claim. a holds most of low ♥, c holds the rest.
    const s = mk([['2h', '3h', '4h', '9c'], [], ['5h', '6h', '7h'], [], [], []]);
    const r = ok(L.turnTimer!.timeout(s, 'a', rnd));
    const claim = r.log.find((e) => e.kind === 'claim')!;
    expect(claim).toMatchObject({ kind: 'claim', by: 0, set: 'loh' });
    if (claim.kind !== 'claim') throw new Error('expected a claim');
    expect(claim.said).toEqual({ '2h': 0, '3h': 0, '4h': 0, '5h': 2, '6h': 2, '7h': 2 });
    expect(claim.ok).toBe(true);
  });

  it('a lone holder claims every card as their own', () => {
    const s = mk([['2h', '3h'], [], [], [], [], []]);
    const r = ok(L.turnTimer!.timeout(s, 'a', rnd));
    const claim = r.log.find((e) => e.kind === 'claim');
    expect(claim).toMatchObject({ set: 'loh', ok: false });
    if (claim?.kind !== 'claim') throw new Error('expected a claim');
    expect(Object.values(claim.said)).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('a player without cards has nothing to do', () => {
    const s = mk([[], ['4h'], [], [], [], []]);
    expect(L.turnTimer!.timeout(s, 'a', rnd)).toEqual({ error: 'Nothing to do' });
  });
});

describe('unknown actions', () => {
  it('are rejected', () => {
    expect(err(act(mk(HANDS), 0, { type: 'dance' }))).toBe('Unknown action');
  });
});
