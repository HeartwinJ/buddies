import { describe, it, expect, beforeEach } from 'vitest';
import { startTurnClock, turnClockOf, withTurnTimer } from './turntimer.ts';
import { gofish, type GoFishState } from './gofish.ts';
import { isError, type ActionReturn } from './types.ts';
import { rankOf, RANKS } from './cards.ts';

let seed = 3;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
beforeEach(() => {
  seed = 3;
});
const A = 'alice', B = 'bob', C = 'carol';
const act = (s: GoFishState, p: string, a: unknown) => gofish.action(s, p, a as any, rnd);
const errOf = (r: ActionReturn<GoFishState>) => (isError(r) ? r.error : null);

/** A hand-built state: hands given, pond = the given cards (top = last). */
function mk(hands: string[][], pond: string[], players = [A, B, C].slice(0, hands.length)): GoFishState {
  return { players, hands: hands.map((h) => [...h]), pond: [...pond], books: players.map(() => []), turn: 0, log: [], seq: 0, over: false };
}

describe('setup', () => {
  it('all 52 cards accounted for; 2 players get 7 cards each', () => {
    const s = gofish.setup({ players: [A, B], options: {}, random: rnd });
    const total = s.hands.flat().length + s.pond.length + s.books.flat().length * 4;
    expect(total).toBe(52);
    expect(s.hands.every((h) => h.length <= 7)).toBe(true);
    expect(s.pond.length).toBe(38);
  });
  it('3 players get 7 cards each', () => {
    const s = gofish.setup({ players: [A, B, C], options: {}, random: rnd });
    expect(s.pond.length).toBe(52 - 21);
  });
  it('4 players get 5 cards each', () => {
    const s4 = gofish.setup({ players: [A, B, C, 'dan'], options: {}, random: rnd });
    expect(s4.pond.length).toBe(32);
  });
  it('player limits', () => {
    expect(gofish.meta.minPlayers).toBe(2);
    expect(gofish.meta.maxPlayers).toBe(6);
  });
  it('a dealt four of a kind is booked straight away', () => {
    // Find a seed whose deal gives someone a book, deterministically.
    let found: GoFishState | null = null;
    for (let k = 1; k < 2000 && !found; k++) {
      let sd = k;
      const r = () => ((sd = (sd * 1103515245 + 12345) % 2147483648) / 2147483648);
      const s = gofish.setup({ players: [A, B], options: {}, random: r });
      if (s.books.flat().length) found = s;
    }
    expect(found).not.toBeNull();
    const s = found!;
    expect(s.log.some((e) => e.kind === 'book')).toBe(true);
    for (const [i, books] of s.books.entries()) for (const r of books) expect(s.hands[i].some((c) => rankOf(c) === r)).toBe(false);
  });
});

describe('asking', () => {
  it('ask rules, handing over, going fishing and log privacy', () => {
    const s = mk([['7h', '7c', '2s'], ['7d', 'Kc'], ['Qs']], ['5c', '9d']);
    // out of turn rejected
    expect(errOf(act(s, B, { type: 'ask', target: A, rank: '7' }))).toBe('Not your turn');
    // cannot ask yourself
    expect(errOf(act(s, A, { type: 'ask', target: A, rank: '7' }))).toBe('Pick another player to ask');
    // must hold the rank you ask for
    expect(errOf(act(s, A, { type: 'ask', target: B, rank: 'K' }))).toBe('You can only ask for a rank you hold');
    // unknown target rejected
    expect(errOf(act(s, A, { type: 'ask', target: 'zed', rank: '7' }))).toBe('Pick another player to ask');
    // bad rank rejected
    expect(errOf(act(s, A, { type: 'ask', target: B, rank: 'X' }))).toBe('Pick a rank');
    expect(errOf(act(s, A, { type: 'steal' }))).toBe('Unknown action');
    expect(errOf(act(s, 'zed', { type: 'ask', target: B, rank: '7' }))).toBe('You are not playing');
    // valid ask
    expect(isError(act(s, A, { type: 'ask', target: B, rank: '7' }))).toBe(false);
    // all sevens handed over
    expect(s.hands[0].filter((c) => rankOf(c) === '7').length).toBe(3);
    expect(s.hands[1].join()).toBe('Kc');
    expect(s.log[0]).toEqual({ seq: 1, kind: 'ask', by: 0, from: 1, rank: '7', got: 1 });
    // successful ask → go again
    expect(s.turn).toBe(0);
    // ask carol for twos
    expect(isError(act(s, A, { type: 'ask', target: C, rank: '2' }))).toBe(false);
    // went fishing, turn passes
    expect(s.hands[0]).toContain('9d');
    expect(s.turn).toBe(1);
    // fish logged
    const last = s.log[s.log.length - 1];
    expect(last).toMatchObject({ kind: 'fish', card: '9d', lucky: false });
    const vB = gofish.view(s, B);
    const vA = gofish.view(s, A);
    // fished card hidden from others
    expect(vB.log[vB.log.length - 1]).toMatchObject({ kind: 'fish', card: null });
    expect(gofish.view(s, null).log[vB.log.length - 1]).toMatchObject({ kind: 'fish', card: null });
    // fished card shown to the fisher
    expect(vA.log[vA.log.length - 1]).toMatchObject({ kind: 'fish', card: '9d' });
  });

  it('cannot ask a player with no cards', () => {
    const s = mk([['7h', '2s'], ['7d'], []], ['5c']);
    expect(errOf(act(s, A, { type: 'ask', target: C, rank: '7' }))).toBe('They have no cards');
  });
});

describe('lucky fish and books', () => {
  it('lucky fish completes a book, goes again; card public; empty hand draws', () => {
    const s = mk([['7h', '7c', '7s'], ['Kc'], ['Qs']], ['5c', '7d']);
    act(s, A, { type: 'ask', target: B, rank: '7' });
    // lucky fish completes a book
    expect(s.books[0]).toEqual(['7']);
    // lucky fish → go again
    expect(s.turn).toBe(0);
    // lucky card shown to everyone
    const v = gofish.view(s, C);
    expect(v.log.some((e) => e.kind === 'fish' && e.lucky && e.card === '7d')).toBe(true);
    // A's hand is now empty → drew from the pond automatically.
    expect(s.hands[0].join()).toBe('5c');
    expect(s.pond.length).toBe(0);
    expect(s.log[s.log.length - 1]).toMatchObject({ kind: 'fish', by: 0, card: '5c', reason: 'empty' });
    // ...and that auto-drawn card is private
    expect(v.log[v.log.length - 1]).toMatchObject({ kind: 'fish', card: null });
  });

  it('cards received from another player complete a book', () => {
    const s = mk([['9h', '9c', '9s', '2c'], ['9d', 'Kc']], ['5c']);
    act(s, A, { type: 'ask', target: B, rank: '9' });
    expect(s.books[0]).toEqual(['9']);
    expect(s.hands[0]).toEqual(['2c']);
    expect(s.turn).toBe(0);
  });
});

describe('views never leak hands', () => {
  it('own hand shown (sorted); other hands, pond and spectator view hidden', () => {
    const s = gofish.setup({ players: [A, B, C], options: {}, random: rnd });
    const v = gofish.view(s, A);
    const json = JSON.stringify(v);
    expect(v.hand!.length).toBe(s.hands[0].length);
    expect(s.hands[1].some((c) => json.includes(`"${c}"`))).toBe(false);
    expect(s.hands[2].some((c) => json.includes(`"${c}"`))).toBe(false);
    expect(s.pond.some((c) => json.includes(`"${c}"`))).toBe(false);
    const spec = gofish.view(s, null);
    expect(spec.hand).toBeNull();
    expect(s.hands.flat().some((c) => JSON.stringify(spec).includes(`"${c}"`))).toBe(false);
    expect(v.handCounts).toEqual(s.hands.map((h) => h.length));
    expect(v.pondCount).toBe(s.pond.length);
    expect(gofish.view(s, 'stranger').hand).toBeNull();
  });
  it('own hand is sorted by rank', () => {
    const s = mk([['Kc', '2s', '7h'], ['3c']], []);
    expect(gofish.view(s, A).hand).toEqual(['2s', '7h', 'Kc']);
  });
});

describe('empty pond', () => {
  it('go fish passes the turn; B cannot ask for a rank they lack', () => {
    const s = mk([['7h', '2c'], ['Kc'], ['Qs']], []);
    act(s, A, { type: 'ask', target: B, rank: '7' });
    expect(s.turn).toBe(1);
    expect(s.log.some((e) => e.kind === 'fish' && e.empty)).toBe(true);
    expect(errOf(act(s, B, { type: 'ask', target: C, rank: 'Q' }))).toBe('You can only ask for a rank you hold');
  });

  it('an empty hand with a dry pond passes', () => {
    const s = mk([['7h', '2c'], ['7d'], ['Qs']], []);
    act(s, A, { type: 'ask', target: B, rank: '7' });
    // B now has nothing and the pond is empty → B passes, carol is up
    expect(s.hands[1]).toEqual([]);
    expect(s.turn).toBe(0);
    act(s, A, { type: 'ask', target: C, rank: '2' });
    expect(s.log.some((e) => e.kind === 'pass' && e.by === 1)).toBe(true);
    expect(s.turn).toBe(2);
  });

  it('a player nobody can ask draws and passes ("alone")', () => {
    const t = mk([['7h', '2c'], ['7d']], ['3s', '4s']);
    act(t, A, { type: 'ask', target: B, rank: '7' });
    // B is out of cards; A goes again but has nobody to ask → draws 4s and passes; B then draws 3s on their turn
    expect(t.log).toEqual([
      { seq: 1, kind: 'ask', by: 0, from: 1, rank: '7', got: 1 },
      { seq: 2, kind: 'fish', by: 0, card: '4s', lucky: false, reason: 'alone' },
      { seq: 3, kind: 'fish', by: 1, card: '3s', lucky: false, reason: 'empty' },
    ]);
    expect(t.log.find((e) => e.kind === 'fish' && e.reason === 'alone')).toMatchObject({ by: 0, card: '4s' });
    expect(t.log.find((e) => e.kind === 'fish' && e.reason === 'empty')).toMatchObject({ by: 1, card: '3s' });
    expect(t.hands).toEqual([['7h', '2c', '7d', '4s'], ['3s']]);
    expect(t.turn).toBe(1);
    expect(t.over).toBe(false);
    // the auto-draws are private to the drawer
    const vb = gofish.view(t, B);
    expect(vb.log.find((e) => e.kind === 'fish' && e.reason === 'alone')).toMatchObject({ card: null });
    expect(vb.log.find((e) => e.kind === 'fish' && e.reason === 'empty')).toMatchObject({ card: '3s' });
  });

  it('settle never hangs: the guard ends an impossible position', () => {
    const s = mk([['2c', '3c'], ['3d']], []);
    act(s, A, { type: 'ask', target: B, rank: '3' });
    // A has nobody to ask and the pond is dry; B has no cards: they pass back and forth until the guard trips
    expect(s.over).toBe(true);
    expect(s.log.length).toBe(40);
    expect(s.log.every((e) => e.kind === 'pass' && e.by === 1)).toBe(true);
    expect(s.seq).toBeGreaterThan(200);
  });
});

describe('end of game', () => {
  it('game ends when all books are made; most books wins; no moves after the end', () => {
    // 12 books made, last book split between A and B.
    const s = mk([['Ah', 'Ac'], ['As', 'Ad']], []);
    s.books = [RANKS.slice(0, 7), RANKS.slice(7, 12)];
    act(s, A, { type: 'ask', target: B, rank: 'A' });
    expect(s.over).toBe(true);
    expect(s.books[0].length).toBe(8);
    expect(gofish.result(s)).toEqual({ winners: [A], summary: '8 books' });
    expect(errOf(act(s, B, { type: 'ask', target: A, rank: 'A' }))).toBe('The game is over');
  });

  it('result summaries for ties and draws', () => {
    const s = mk([[], [], []], []);
    expect(gofish.result(s)).toBeNull();
    s.over = true;
    s.books = [RANKS.slice(0, 5), RANKS.slice(5, 10), RANKS.slice(10)];
    expect(gofish.result(s)).toEqual({ winners: [A, B], summary: 'Tied on 5 books' });
    s.books = [RANKS.slice(0, 4), RANKS.slice(4, 8), RANKS.slice(8, 12)];
    expect(gofish.result(s)).toEqual({ winners: [], draw: true, summary: 'Everyone made 4 books' });
  });

  it('log is capped at 40 entries with increasing seq', () => {
    const s = gofish.setup({ players: [A, B], options: {}, random: rnd });
    let steps = 0;
    while (!s.over && steps++ < 500) gofish.turnTimer!.timeout(s, s.players[s.turn], rnd);
    expect(s.log.length).toBeLessThanOrEqual(40);
    expect(s.log[s.log.length - 1].seq).toBe(s.seq);
    expect(s.seq).toBeGreaterThan(40);
  });
});

describe('random full games', () => {
  it('200 random games finish with 13 books', () => {
    const problems: string[] = [];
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
          problems.push(`random game ${g}: ${r.error}`);
          break;
        }
      }
      if (!s.over || s.books.flat().length !== 13) problems.push(`random game ${g} did not finish`);
      else if (new Set(s.books.flat()).size !== 13) problems.push(`random game ${g} books not unique`);
    }
    expect(problems).toEqual([]);
  });
});

describe('turn timer (option)', () => {
  it('timer: out of time → asked someone with cards for a rank she holds', () => {
    const T = withTurnTimer(gofish);
    const s = startTurnClock(T, mk([['7h', '2s'], ['7d', 'Kc'], []], ['5c', '9d']), 30_000);
    const c = turnClockOf(s)!;
    // timer: alice is on the clock
    expect(c.player).toBe(A);
    const r = T.tick!(s, c.deadline!, rnd);
    const ask = s.log.find((e) => e.kind === 'ask');
    expect(isError(r)).toBe(false);
    expect(ask).toMatchObject({ kind: 'ask', by: 0, from: 1 });
    expect(['7', '2']).toContain((ask as { rank: string }).rank);
  });

  it('waiting: keyed by seq, nobody once over', () => {
    const s = mk([['7h'], ['Kc']], []);
    expect(gofish.turnTimer!.waiting(s)).toEqual({ player: A, key: '0' });
    s.over = true;
    expect(gofish.turnTimer!.waiting(s)).toBeNull();
  });

  it('timeout: nothing to ask without targets or cards', () => {
    expect(gofish.turnTimer!.timeout(mk([['7h'], []], []), A, rnd)).toEqual({ error: 'Nothing to ask' });
    expect(gofish.turnTimer!.timeout(mk([[], ['7h']], []), A, rnd)).toEqual({ error: 'Nothing to ask' });
  });

  it('timeout: random() near 1 is clamped to the last option', () => {
    const s = mk([['7h', '2s'], ['7d'], ['2c']], []);
    gofish.turnTimer!.timeout(s, A, () => 0.9999999);
    expect(s.log[0]).toMatchObject({ kind: 'ask', from: 2, rank: '2', got: 1 });
  });
});
