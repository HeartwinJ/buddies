import { describe, it, expect, beforeEach } from 'vitest';
import { startTurnClock, turnClockOf, withTurnTimer } from './turntimer.ts';
import { MAX_RESHUFFLES, asMeld, asRun, asSet, cardPoints, dealSize, rummy, type RummyState } from './rummy.ts';
import { isError, type ActionReturn } from './types.ts';

let seed = 11;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
beforeEach(() => {
  seed = 11;
});
const A = 'alice', B = 'bob', C = 'carol';
const act = (s: RummyState, p: string, a: unknown) => rummy.action(s, p, a as any, rnd);
const errOf = (r: ActionReturn<RummyState>) => (isError(r) ? r.error : null);

function mk(hands: string[][], stock: string[], discard: string[]): RummyState {
  const players = [A, B, C].slice(0, hands.length);
  return {
    players, hands: hands.map((h) => [...h]), stock: [...stock], discard: [...discard], melds: [], nextMeld: 1,
    turn: 0, phase: 'draw', tookDiscard: null, winner: null, log: [], seq: 0,
  };
}

describe('meld validation', () => {
  it('set of three', () => expect(asSet(['7h', '7c', '7s'])).toEqual(['7c', '7h', '7s']));
  it('set of four', () => expect(asSet(['7h', '7c', '7s', '7d'])).toEqual(['7c', '7d', '7h', '7s']));
  it('two is not a set', () => expect(asSet(['7h', '7c'])).toBeNull());
  it('five is not a set', () => expect(asSet(['7h', '7c', '7s', '7d', '7x'])).toBeNull());
  it('mixed ranks not a set', () => expect(asSet(['7h', '7c', '8s'])).toBeNull());
  it('repeated suit not a set', () => expect(asSet(['7h', '7h', '7s'])).toBeNull());
  it('run sorted', () => expect(asRun(['5h', '3h', '4h'])?.join()).toBe('3h,4h,5h'));
  it('ace-low run', () => expect(asRun(['Ah', '2h', '3h'])?.join()).toBe('Ah,2h,3h'));
  it('ace-high run', () => expect(asRun(['Qh', 'Ah', 'Kh'])?.join()).toBe('Qh,Kh,Ah'));
  it('no wrap-around', () => expect(asRun(['Kh', 'Ah', '2h'])).toBeNull());
  it('gap rejected', () => expect(asRun(['5h', '6h', '8h'])).toBeNull());
  it('mixed suits rejected', () => expect(asRun(['5h', '6h', '7c'])).toBeNull());
  it('too short for a run', () => expect(asRun(['5h', '6h'])).toBeNull());
  it('long run', () => expect(asRun(['Th', 'Jh', 'Qh', 'Kh', 'Ah'])).not.toBeNull());
  it('classify melds', () => {
    expect(asMeld(['9c', '9d', '9h'])?.kind).toBe('set');
    expect(asMeld(['9c', 'Tc', 'Jc'])?.kind).toBe('run');
    expect(asMeld(['9c', 'Td', 'Jc'])).toBeNull();
  });
  it('penalty points', () => {
    expect(cardPoints('As')).toBe(1);
    expect(cardPoints('Kd')).toBe(10);
    expect(cardPoints('Tc')).toBe(10);
    expect(cardPoints('Jc')).toBe(10);
    expect(cardPoints('Qc')).toBe(10);
    expect(cardPoints('7h')).toBe(7);
  });
  it('deal sizes', () => {
    expect([2, 3, 4, 5, 6].map(dealSize)).toEqual([10, 7, 7, 6, 6]);
  });
});

describe('setup', () => {
  it('2 players: 10 cards each, 1 up', () => {
    const s = rummy.setup({ players: [A, B], options: {}, random: rnd });
    expect(s.hands.every((h) => h.length === 10)).toBe(true);
    expect(s.discard.length).toBe(1);
    expect(s.stock.length).toBe(31);
    expect(s.phase).toBe('draw');
    expect(s.turn).toBe(0);
    expect(s.reshuffles).toBe(0);
    expect(new Set([...s.hands.flat(), ...s.stock, ...s.discard]).size).toBe(52);
  });
  it('3 players: 7 cards each', () => {
    const s3 = rummy.setup({ players: [A, B, C], options: {}, random: rnd });
    expect(s3.hands.every((h) => h.length === 7)).toBe(true);
  });
  it('6 players: 6 cards each', () => {
    const s6 = rummy.setup({ players: [A, B, C, 'd', 'e', 'f'], options: {}, random: rnd });
    expect(s6.hands.every((h) => h.length === 6)).toBe(true);
  });
  it('player limits', () => {
    expect(rummy.meta.minPlayers).toBe(2);
    expect(rummy.meta.maxPlayers).toBe(6);
  });
});

describe('turn structure', () => {
  it('draw / meld / discard / lay-off rules and reshuffle', () => {
    const s = mk([['7h', '7c', '7s', '2d', '9c'], ['Kc', 'Kd', '3s']], ['4c', '5c'], ['8h']);
    // must draw before discarding
    expect(errOf(act(s, A, { type: 'discard', card: '2d' }))).toBe('Draw a card first');
    // must draw before melding
    expect(errOf(act(s, A, { type: 'meld', cards: ['7h', '7c', '7s'] }))).toBe('Draw a card first');
    expect(errOf(act(s, A, { type: 'layoff', meld: 1, cards: ['7h'] }))).toBe('Draw a card first');
    // out of turn rejected
    expect(errOf(act(s, B, { type: 'draw', from: 'stock' }))).toBe('Not your turn');
    expect(errOf(act(s, 'zed', { type: 'draw', from: 'stock' }))).toBe('You are not playing');
    expect(errOf(act(s, A, { type: 'draw', from: 'sky' }))).toBe('Draw from the stock or the discard pile');
    expect(errOf(act(s, A, { type: 'shuffle' }))).toBe('Unknown action');
    expect(errOf(act(s, A, null))).toBe('Unknown action');
    // draw from discard
    expect(isError(act(s, A, { type: 'draw', from: 'discard' }))).toBe(false);
    expect(s.hands[0]).toContain('8h');
    expect(s.tookDiscard).toBe('8h');
    // only one draw
    expect(errOf(act(s, A, { type: 'draw', from: 'stock' }))).toBe('You already drew this turn');
    // cannot throw back the picked-up card
    expect(errOf(act(s, A, { type: 'discard', card: '8h' }))).toBe('You can’t throw back the card you just picked up');
    expect(errOf(act(s, A, { type: 'discard', card: 'Kc' }))).toBe('You don’t hold that card');
    // invalid meld rejected
    expect(errOf(act(s, A, { type: 'meld', cards: ['7h', '7c', '2d'] }))).toBe('That’s not a set or a run');
    expect(errOf(act(s, A, { type: 'meld', cards: ['7h', '7c'] }))).toBe('Pick at least 3 cards');
    expect(errOf(act(s, A, { type: 'meld', cards: 'nope' }))).toBe('Pick at least 3 cards');
    // cannot meld cards you lack
    expect(errOf(act(s, A, { type: 'meld', cards: ['7h', '7c', '7d'] }))).toBe('You don’t hold those cards');
    // meld a set
    expect(isError(act(s, A, { type: 'meld', cards: ['7h', '7c', '7s'] }))).toBe(false);
    expect(s.melds).toEqual([{ id: 1, kind: 'set', cards: ['7c', '7h', '7s'], by: 0 }]);
    expect(s.hands[0].length).toBe(3);
    // discard ends the turn
    expect(isError(act(s, A, { type: 'discard', card: '2d' }))).toBe(false);
    expect(s.turn).toBe(1);
    expect(s.phase).toBe('draw');
    expect(s.tookDiscard).toBeNull();
    // discard pile top
    expect(s.discard[s.discard.length - 1]).toBe('2d');
    // B draws 5c from stock.
    act(s, B, { type: 'draw', from: 'stock' });
    // lay-off must fit the meld
    expect(errOf(act(s, B, { type: 'layoff', meld: 1, cards: ['Kc'] }))).toBe('Those cards don’t fit that meld');
    // unknown meld rejected
    expect(errOf(act(s, B, { type: 'layoff', meld: 99, cards: ['Kc'] }))).toBe('No such meld');
    expect(errOf(act(s, B, { type: 'layoff', meld: 1, cards: [] }))).toBe('Pick cards to lay off');
    expect(errOf(act(s, B, { type: 'layoff', meld: 1, cards: ['7d'] }))).toBe('You don’t hold those cards');
    act(s, B, { type: 'discard', card: '5c' });
    // A: draws 4c, has 8h 9c 4c. Discard; then B.
    act(s, A, { type: 'draw', from: 'stock' });
    // stock now empty
    expect(s.stock.length).toBe(0);
    act(s, A, { type: 'discard', card: '4c' });
    // discard pile reshuffled into stock
    expect(s.stock.length).toBe(2);
    expect(s.discard.join()).toBe('4c');
    expect(s.log.some((e) => e.kind === 'reshuffle')).toBe(true);
    expect(s.reshuffles).toBe(1);
  });

  it('draw errors on empty piles', () => {
    const s = mk([['2c'], ['3c']], [], []);
    expect(errOf(act(s, A, { type: 'draw', from: 'discard' }))).toBe('The discard pile is empty');
    expect(errOf(act(s, A, { type: 'draw', from: 'stock' }))).toBe('The stock is empty');
    expect(s.phase).toBe('draw');
  });

  it('lay off onto a run extends it in order', () => {
    const s = mk([['5c', 'Kd', '2h'], ['Kc']], ['9h'], ['8h']);
    s.melds = [{ id: 1, kind: 'run', cards: ['6c', '7c', '8c'], by: 1 }];
    act(s, A, { type: 'draw', from: 'stock' });
    expect(isError(act(s, A, { type: 'layoff', meld: 1, cards: ['5c'] }))).toBe(false);
    expect(s.melds[0].cards).toEqual(['5c', '6c', '7c', '8c']);
    expect(s.log[s.log.length - 1]).toMatchObject({ kind: 'layoff', by: 0, meld: 1, cards: ['5c'] });
  });
});

describe('lay off and go out', () => {
  it('lay off onto a set; not out yet with one card', () => {
    const s = mk([['7d', '9c'], ['Kc', 'Kd', '3s']], ['4c', '5c'], ['8h']);
    s.melds = [{ id: 1, kind: 'set', cards: ['7c', '7h', '7s'], by: 1 }];
    s.nextMeld = 2;
    act(s, A, { type: 'draw', from: 'stock' });
    // lay off onto a set
    expect(isError(act(s, A, { type: 'layoff', meld: 1, cards: ['7d'] }))).toBe(false);
    expect(s.melds[0].cards.length).toBe(4);
    // discard
    expect(isError(act(s, A, { type: 'discard', card: '9c' }))).toBe(false);
    // not out yet with one card
    expect(s.phase).toBe('draw');
    expect(s.hands[0].length).toBe(1);
  });

  it('going out with a final discard wins; hands and points revealed', () => {
    const s = mk([['7d'], ['Kc', 'Kd', '3s']], ['4c', '5c'], ['8h']);
    s.melds = [{ id: 1, kind: 'set', cards: ['7c', '7h', '7s'], by: 1 }];
    act(s, A, { type: 'draw', from: 'stock' });
    act(s, A, { type: 'layoff', meld: 1, cards: ['7d'] });
    // one card left after laying off
    expect(s.phase).toBe('play');
    // final discard
    expect(isError(act(s, A, { type: 'discard', card: '5c' }))).toBe(false);
    // going out with a final discard wins
    expect(s.phase).toBe('over');
    expect(s.winner).toBe(0);
    // result names the winner
    expect(rummy.result(s)).toEqual({ winners: [A], summary: 'Went out!' });
    // hands and points revealed at the end
    const v = rummy.view(s, B);
    expect(v.reveal).not.toBeNull();
    expect(v.points).toEqual([0, 23]);
    expect(errOf(act(s, B, { type: 'draw', from: 'stock' }))).toBe('The game is over');
  });

  it('melding all cards goes out', () => {
    const s = mk([['Ah', '2h'], ['Kc', 'Kd', '3s']], ['3h'], ['8h']);
    act(s, A, { type: 'draw', from: 'stock' });
    expect(isError(act(s, A, { type: 'meld', cards: ['Ah', '2h', '3h'] }))).toBe(false);
    expect(s.phase).toBe('over');
    expect(s.winner).toBe(0);
    expect(s.log[s.log.length - 1]).toMatchObject({ kind: 'out', by: 0 });
  });

  it('laying off the last card goes out', () => {
    const s = mk([['7d', '9c'], ['Kc']], ['9d'], ['8h']);
    s.melds = [
      { id: 1, kind: 'set', cards: ['7c', '7h', '7s'], by: 1 },
      { id: 2, kind: 'set', cards: ['9h', '9s', '9d'], by: 1 },
    ];
    act(s, A, { type: 'draw', from: 'stock' });
    // a set can't grow past four cards or mix ranks
    expect(errOf(act(s, A, { type: 'layoff', meld: 2, cards: ['9c', '7d'] }))).toBe('Those cards don’t fit that meld');
    expect(isError(act(s, A, { type: 'layoff', meld: 1, cards: ['7d'] }))).toBe(false);
    s.melds.push({ id: 3, kind: 'run', cards: ['6c', '7c', '8c'], by: 1 });
    expect(isError(act(s, A, { type: 'layoff', meld: 3, cards: ['9c'] }))).toBe(false);
    expect(s.hands[0]).toEqual(['9d']);
    expect(s.phase).toBe('play');
    s.melds.push({ id: 4, kind: 'run', cards: ['6d', '7d', '8d'], by: 1 });
    expect(isError(act(s, A, { type: 'layoff', meld: 4, cards: ['9d'] }))).toBe(false);
    expect(s.phase).toBe('over');
    expect(s.winner).toBe(0);
  });

  it('can discard the picked-up card when it is the last', () => {
    const s = mk([['9c'], ['Kc', 'Kd', '3s']], ['3h'], ['8h']);
    s.melds = [{ id: 1, kind: 'run', cards: ['6c', '7c', '8c'], by: 1 }];
    act(s, A, { type: 'draw', from: 'discard' });
    act(s, A, { type: 'layoff', meld: 1, cards: ['9c'] });
    expect(isError(act(s, A, { type: 'discard', card: '8h' }))).toBe(false);
    expect(s.winner).toBe(0);
  });
});

describe('stock exhausted', () => {
  it('game ends when nothing can be drawn; fewest points wins a blocked hand', () => {
    const s = mk([['Kc', '2d'], ['3s', '4d']], ['9h'], []);
    act(s, A, { type: 'draw', from: 'stock' });
    act(s, A, { type: 'discard', card: 'Kc' });
    expect(s.phase).toBe('over');
    expect(s.winner).toBe(1);
    expect(rummy.result(s)).toEqual({ winners: [B], summary: 'Stock ran out — fewest points left (7)' });
  });

  it('a tie on points is a draw when everyone ties, shared win otherwise', () => {
    const s = mk([['Kc', '2d'], ['Qs', '2c']], ['9h'], []);
    act(s, A, { type: 'draw', from: 'stock' });
    act(s, A, { type: 'discard', card: '9h' });
    expect(s.phase).toBe('over');
    expect(s.winner).toBeNull();
    expect(rummy.result(s)).toEqual({ winners: [], draw: true, summary: 'Stock ran out — everyone tied on points' });

    const t = mk([['Kc', '2d'], ['Qs', '2c'], ['Kd', 'Qd']], ['9h'], []);
    act(t, A, { type: 'draw', from: 'stock' });
    act(t, A, { type: 'discard', card: '9h' });
    expect(t.winner).toBeNull();
    expect(rummy.result(t)).toEqual({ winners: [A, B], summary: 'Stock ran out — fewest points left (12)' });
  });

  it('unwinnable hand ends after MAX_RESHUFFLES reshuffles and is scored on points', () => {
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
      if ((s.phase as string) === 'over') break;
      act(s, p, { type: 'discard', card: s.hands[s.turn][0] });
    }
    const r = rummy.result(s);
    expect(s.phase).toBe('over');
    expect(r).not.toBeNull();
    expect(s.reshuffles).toBe(MAX_RESHUFFLES);
    expect(r!.summary).toMatch(/Stock ran out/);
    // the log is capped
    expect(s.log.length).toBeLessThanOrEqual(40);
    expect(s.log[s.log.length - 1].seq).toBe(s.seq);
  });

  it('a stalemate with a single lowest hand still reports points, not "went out"', () => {
    const s = mk([['2c', '3c'], ['Kc', 'Kd']], ['9h'], []);
    act(s, A, { type: 'draw', from: 'stock' });
    act(s, A, { type: 'discard', card: '9h' });
    expect(s.winner).toBe(0);
    expect(rummy.result(s)?.summary).toBe('Stock ran out — fewest points left (5)');
  });

  it('result is null while the game is running', () => {
    expect(rummy.result(mk([['2c'], ['3c']], ['4c'], ['5c']))).toBeNull();
  });
});

describe('hidden info', () => {
  it('others’ hands and the stock never in view; stock draws private', () => {
    const s = rummy.setup({ players: [A, B, C], options: {}, random: rnd });
    const json = JSON.stringify(rummy.view(s, A));
    expect(s.hands[1].some((c) => json.includes(`"${c}"`))).toBe(false);
    expect(s.stock.some((c) => json.includes(`"${c}"`))).toBe(false);
    const spec = JSON.stringify(rummy.view(s, null));
    expect(s.hands.flat().some((c) => spec.includes(`"${c}"`))).toBe(false);
    expect(s.stock.some((c) => spec.includes(`"${c}"`))).toBe(false);
    act(s, A, { type: 'draw', from: 'stock' });
    // stock draw hidden from others
    const vB = rummy.view(s, B);
    const drawn = vB.log[vB.log.length - 1];
    expect(drawn.kind).toBe('draw');
    expect((drawn as { card: unknown }).card).toBeNull();
    // stock draw hidden from spectators
    const vS = rummy.view(s, null);
    expect((vS.log[vS.log.length - 1] as { card: unknown }).card).toBeNull();
    // stock draw visible to the drawer
    const vA = rummy.view(s, A);
    const mine = vA.log[vA.log.length - 1];
    expect(mine.kind).toBe('draw');
    expect((mine as { card: unknown }).card).toBe(s.hands[0][s.hands[0].length - 1]);
    // spectator has no hand
    expect(rummy.view(s, null).hand).toBeNull();
    expect(vA.hand).toEqual(s.hands[0]);
    expect(vA.handCounts).toEqual([8, 7, 7]);
    expect(vA.reveal).toBeNull();
    expect(vA.points).toBeNull();
    expect(vA.stockCount).toBe(s.stock.length);
    expect(vA.discardTop).toBe(s.discard[s.discard.length - 1]);
    expect(vA.discardCount).toBe(1);
  });

  it('discard draws are public; stock draws are revealed once the game is over', () => {
    const s = mk([['Ah', '2h'], ['Kc']], ['3h'], ['8h']);
    act(s, A, { type: 'draw', from: 'stock' });
    expect((rummy.view(s, B).log[0] as { card: unknown }).card).toBeNull();
    act(s, A, { type: 'meld', cards: ['Ah', '2h', '3h'] });
    expect((rummy.view(s, B).log[0] as { card: unknown }).card).toBe('3h');
    const t = mk([['Ah'], ['Kc']], ['3h'], ['8h']);
    act(t, A, { type: 'draw', from: 'discard' });
    expect((rummy.view(t, B).log[0] as { card: unknown }).card).toBe('8h');
    expect(rummy.view(t, B).discardTop).toBeNull();
    expect(rummy.view(t, B).tookDiscard).toBe('8h');
  });
});

describe('turn timer (option)', () => {
  it('timer: out of time → drew from the stock and discarded; never throws back the card just taken', () => {
    const T = withTurnTimer(rummy);
    const s = startTurnClock(T, mk([['2h', '5c', '9d'], ['3s', '4s', 'Kd']], ['Qh', 'Jc'], ['8s']), 30_000);
    const c = turnClockOf(s)!;
    T.tick!(s, c.deadline!, rnd);
    expect(s.turn).toBe(1);
    expect(s.phase).toBe('draw');
    expect(s.hands[0].length).toBe(3);
    expect(s.stock.length).toBe(1);
    const thrown = s.discard[s.discard.length - 1];
    // bob takes the discard
    expect(isError(T.action(s, B, { type: 'draw', from: 'discard' }, rnd))).toBe(false);
    expect(c.player).toBe(B);
    T.tick!(s, c.deadline!, rnd);
    expect(s.turn).toBe(0);
    expect(s.discard[s.discard.length - 1]).not.toBe(thrown);
    expect(s.hands[1]).toContain(thrown);
  });

  it('waiting: keyed by turn and phase, nobody once over', () => {
    const s = mk([['2h', '5c'], ['3s']], ['Qh'], ['8s']);
    expect(rummy.turnTimer!.waiting(s)).toEqual({ player: A, key: '0:draw' });
    act(s, A, { type: 'draw', from: 'stock' });
    expect(rummy.turnTimer!.waiting(s)).toEqual({ player: A, key: '0:play' });
    s.phase = 'over';
    expect(rummy.turnTimer!.waiting(s)).toBeNull();
  });

  it('timeout: draws from the discard pile when the stock is empty', () => {
    const s = mk([['2h', '5c'], ['3s']], [], ['8s']);
    const r = rummy.turnTimer!.timeout(s, A, () => 0);
    expect(isError(r)).toBe(false);
    expect(s.hands[0]).toContain('8s');
    expect(s.discard[s.discard.length - 1]).toBe('2h');
  });

  it('timeout: passes on draw errors', () => {
    const s = mk([['2h'], ['3s']], [], []);
    expect(rummy.turnTimer!.timeout(s, A, () => 0)).toEqual({ error: 'The discard pile is empty' });
  });

  it('timeout: a lone card that was just taken is still discarded (goes out)', () => {
    const s = mk([['9c'], ['Kc']], ['3h'], ['8h']);
    s.melds = [{ id: 1, kind: 'run', cards: ['6c', '7c', '8c'], by: 1 }];
    act(s, A, { type: 'draw', from: 'discard' });
    act(s, A, { type: 'layoff', meld: 1, cards: ['9c'] });
    const r = rummy.turnTimer!.timeout(s, A, () => 0.99999);
    expect(isError(r)).toBe(false);
    expect(s.phase).toBe('over');
    expect(s.winner).toBe(0);
  });
});
