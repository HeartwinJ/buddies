import { describe, it, expect } from 'vitest';
import { onascale as G, clock, closeness, cleanText, CLUE_MAX, REVEAL_MS, type ScaleState } from './onascale.ts';
import { SPECTRA } from './onascale-spectra.ts';
import { isError, type ActionReturn } from './types.ts';

let seed = 11;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;

let T = 5_000_000;
clock.now = () => T;

const P = ['ann', 'ben', 'cat', 'dan', 'eve'];
const HOST = { hostId: 'ann' };
const mk = (o: Record<string, string | number> = {}, players = P.slice(0, 3), previous?: unknown) =>
  G.setup({ players, options: { laps: 1, clueSecs: 60, guessSecs: 30, ...o }, random: rnd, previous });
const act = (s: ScaleState, p: string, a: unknown, ctx: { hostId: string } | undefined = HOST) => G.action(s, p, a as never, rnd, ctx);
const errOf = (r: ActionReturn<ScaleState>) => (isError(r) ? r.error : null);
const good = (r: ActionReturn<ScaleState>) => expect(errOf(r)).toBeNull();
const bad = (r: ActionReturn<ScaleState>, msg?: string | RegExp) => {
  expect(isError(r)).toBe(true);
  if (msg) expect(errOf(r)).toMatch(msg);
};
const fire = (s: ScaleState) => {
  const at = G.nextTick!(s);
  if (at == null) throw new Error('no timer');
  T = Math.max(T, at);
  const r = G.tick!(s, T, rnd);
  if (isError(r)) throw new Error(r.error);
};

describe('content', () => {
  it('has 80+ distinct spectrums', () => {
    expect(SPECTRA.length).toBeGreaterThanOrEqual(80);
    expect(new Set(SPECTRA.map(([a, b]) => `${a}|${b}`)).size).toBe(SPECTRA.length);
    for (const [a, b] of SPECTRA) expect(a && b && a !== b).toBeTruthy();
  });
  it('scores by closeness', () => {
    expect([5, 4, 6, 3, 7, 2, 8].map((g) => closeness(g, 5))).toEqual([3, 2, 2, 1, 1, 0, 0]);
    expect(cleanText('  a   b ')).toBe('a b');
  });
});

describe('setup', () => {
  it('queues every player as clue-giver laps times and starts the first turn', () => {
    const s = mk({ laps: 2 });
    expect(s.turn).toBe(1);
    expect(s.t.giver).toBe('ann');
    expect(s.queue).toEqual(['ben', 'cat', 'ann', 'ben', 'cat']);
    expect(s.t.guessers).toEqual(['ben', 'cat']);
    expect(s.t.target).toBeGreaterThanOrEqual(1);
    expect(s.t.target).toBeLessThanOrEqual(10);
    expect(s.phase).toBe('clue');
    expect(s.deadline).toBe(T + 60_000);
    expect(G.view(s, 'ann').totalTurns).toBe(6);
  });
  it('falls back on bad options', () => {
    const s = mk({ laps: 9, clueSecs: 1, guessSecs: 2 });
    expect(s.queue).toHaveLength(5);
    expect(s.clueMs).toBe(60_000);
    expect(s.guessMs).toBe(30_000);
  });
  it('avoids the previous game’s spectrums on a rematch', () => {
    const used = SPECTRA.map((_, i) => i).filter((i) => i !== 7);
    const s = mk({}, P.slice(0, 3), { usedSpectra: [...used.slice(0, SPECTRA.length - 4)] });
    expect(used.slice(0, SPECTRA.length - 4)).not.toContain(s.t.spectrum);
    // Too few fresh ones left: start over.
    const s2 = mk({}, P.slice(0, 3), { usedSpectra: used });
    expect(s2.usedSpectra).toEqual([s2.t.spectrum]);
  });
});

describe('a turn', () => {
  it('clue → guesses → reveal with scores', () => {
    const s = mk();
    s.t.target = 7;
    bad(act(s, 'ben', { type: 'clue', text: 'hi' }), /not giving/);
    bad(act(s, 'ben', { type: 'guess', value: 3 }), /Not guessing/);
    bad(act(s, 'ann', { type: 'clue', text: '  ' }), /Type a clue/);
    bad(act(s, 'ann', { type: 'clue', text: 'x'.repeat(CLUE_MAX + 1) }), /short/);
    bad(act(s, 'ann', { type: 'clue', text: 'about 7' }), /numbers/);
    good(act(s, 'ann', { type: 'clue', text: '  a warm   bath ' }));
    expect(s.t.clue).toBe('a warm bath');
    expect(s.phase).toBe('guess');
    bad(act(s, 'ann', { type: 'clue', text: 'again' }), /Not the clue/);
    bad(act(s, 'ann', { type: 'guess', value: 5 }), /sit tight/);
    bad(act(s, 'zed', { type: 'guess', value: 5 }), /not guessing/);
    bad(act(s, 'ben', { type: 'guess', value: 0 }), /1 to 10/);
    bad(act(s, 'ben', { type: 'guess', value: 11 }), /1 to 10/);
    bad(act(s, 'ben', { type: 'guess', value: 4.5 }), /1 to 10/);
    bad(act(s, 'ben', { type: 'guess', value: 'x' }), /1 to 10/);
    good(act(s, 'ben', { type: 'guess', value: 3 }));
    good(act(s, 'ben', { type: 'guess', value: 7 }));
    expect(s.phase).toBe('guess');
    good(act(s, 'cat', { type: 'guess', value: 9 }));
    expect(s.phase).toBe('reveal');
    expect(s.t.points).toEqual({ ben: 3, cat: 1, ann: 2 });
    expect(s.scores).toEqual({ ann: 2, ben: 3, cat: 1 });
    expect(s.history[0]).toMatchObject({ turn: 1, giver: 'ann', target: 7, clue: 'a warm bath', outcome: 'scored' });
    expect(s.deadline).toBe(T + REVEAL_MS);
    bad(act(s, 'ben', { type: 'bogus' }), /Unknown/);
  });

  it('giver timing out skips the turn; guess timeout scores whoever guessed', () => {
    const s = mk();
    fire(s);
    expect(s.phase).toBe('reveal');
    expect(s.t.outcome).toBe('noclue');
    expect(s.t.points).toEqual({});
    fire(s);
    expect(s.t.giver).toBe('ben');
    s.t.target = 2;
    good(act(s, 'ben', { type: 'clue', text: 'ice' }));
    good(act(s, 'ann', { type: 'guess', value: 2 }));
    fire(s);
    expect(s.t.points).toEqual({ ann: 3, cat: 0, ben: 3 });
    bad(G.tick!(s, T, rnd), /Not yet/);
  });

  it('ready and host skip', () => {
    const s = mk();
    bad(act(s, 'ann', { type: 'ready' }), /Nothing/);
    bad(act(s, 'ann', { type: 'skip' }), /Can’t skip/);
    fire(s);
    bad(act(s, 'ben', { type: 'skip' }), /host/);
    bad(act(s, 'zed', { type: 'ready' }), /not in/);
    good(act(s, 'ann', { type: 'ready' }));
    good(act(s, 'ann', { type: 'ready' }));
    expect(s.ready).toEqual([]);
    for (const p of ['ann', 'ben']) good(act(s, p, { type: 'ready', ready: true }));
    expect(s.phase).toBe('reveal');
    good(act(s, 'cat', { type: 'ready', ready: true }));
    expect(s.turn).toBe(2);
    fire(s);
    good(act(s, 'ann', { type: 'skip' }));
    expect(s.turn).toBe(3);
  });
});

describe('game end', () => {
  const playTurn = (s: ScaleState, guess: (p: string) => number) => {
    good(act(s, s.t.giver, { type: 'clue', text: 'clue' }));
    for (const p of s.t.guessers) good(act(s, p, { type: 'guess', value: guess(p) }));
    fire(s);
  };
  it('ends after everyone gave their clues; highest total wins', () => {
    const s = mk();
    for (let i = 0; i < 3; i++) playTurn(s, (p) => (p === 'cat' ? s.t.target : ((s.t.target + 4) % 10) + 1));
    expect(s.phase).toBe('over');
    expect(G.nextTick!(s)).toBeNull();
    const r = G.result(s)!;
    expect(r.winners).toEqual(['cat']);
    expect(r.summary).toMatch(/^Top score: \d+ points$/);
    bad(act(s, 'ann', { type: 'ready' }), /over/);
    bad(G.tick!(s, T, rnd), /No timer/);
  });
  it('ties are shared or a draw', () => {
    const s = mk();
    for (let i = 0; i < 3; i++) playTurn(s, () => 1);
    s.scores = { ann: 2, ben: 2, cat: 2 };
    expect(G.result(s)).toMatchObject({ draw: true, winners: [] });
    s.scores = { ann: 2, ben: 2, cat: 1 };
    expect(G.result(s)).toMatchObject({ winners: ['ann', 'ben'], summary: 'Shared top score: 2 points' });
    expect(G.result(mk())).toBeNull();
  });
});

describe('hidden info', () => {
  it('hides the target from guessers and guesses until the reveal', () => {
    const s = mk();
    s.t.target = 4;
    expect(G.view(s, 'ann').target).toBe(4);
    expect(G.view(s, 'ann').role).toBe('giver');
    expect(G.view(s, 'ben').target).toBeNull();
    expect(G.view(s, 'ben').role).toBe('guesser');
    expect(G.view(s, null).target).toBeNull();
    expect(G.view(s, null).role).toBe('spectator');
    good(act(s, 'ann', { type: 'clue', text: 'chilly' }));
    good(act(s, 'ben', { type: 'guess', value: 9 }));
    const vc = G.view(s, 'cat');
    expect(vc.guesses).toBeNull();
    expect(vc.guessed).toEqual(['ben']);
    expect(vc.myGuess).toBeNull();
    expect(G.view(s, 'ben').myGuess).toBe(9);
    good(act(s, 'cat', { type: 'guess', value: 4 }));
    const after = G.view(s, 'cat');
    expect(after.target).toBe(4);
    expect(after.guesses).toEqual({ ben: 9, cat: 4 });
    expect(after.points).toEqual({ ben: 0, cat: 3, ann: 2 });
  });
});

describe('joining and leaving', () => {
  it('late joiners guess from the next turn and get one clue turn', () => {
    const s = mk();
    good(G.playerJoined!(s, 'dan') as ActionReturn<ScaleState>);
    good(G.playerJoined!(s, 'dan') as ActionReturn<ScaleState>);
    expect(G.view(s, 'dan').role).toBe('waiting');
    expect(G.view(s, 'dan').totalTurns).toBe(4);
    fire(s);
    fire(s);
    expect(s.t.guessers).toContain('dan');
    expect(s.queue).toEqual(['cat', 'dan']);
  });

  it('the giver leaving ends the turn without points', () => {
    const s = mk({}, P.slice(0, 4));
    good(act(s, 'ann', { type: 'clue', text: 'hm' }));
    good(act(s, 'ben', { type: 'guess', value: 2 }));
    good(G.playerLeft!(s, 'ann') as ActionReturn<ScaleState>);
    expect(s.phase).toBe('reveal');
    expect(s.t.outcome).toBe('left');
    expect(s.t.points).toEqual({});
  });

  it('a guesser leaving no longer blocks the reveal; their queue turn is dropped', () => {
    const s = mk({}, P.slice(0, 4));
    good(act(s, 'ann', { type: 'clue', text: 'hm' }));
    good(act(s, 'ben', { type: 'guess', value: 2 }));
    good(act(s, 'cat', { type: 'guess', value: 2 }));
    good(G.playerLeft!(s, 'dan') as ActionReturn<ScaleState>);
    expect(s.phase).toBe('reveal');
    expect(s.queue).toEqual(['ben', 'cat']);
  });

  it('everyone else leaving during the clue phase ends the turn; too few ends the game', () => {
    const s = mk();
    G.playerJoined!(s, 'dan');
    good(G.playerLeft!(s, 'ben') as ActionReturn<ScaleState>);
    good(G.playerLeft!(s, 'cat') as ActionReturn<ScaleState>);
    expect(s.phase).toBe('reveal');
    fire(s);
    expect(s.t.giver).toBe('dan');
    expect(s.t.guessers).toEqual(['ann']);
    good(G.playerLeft!(s, 'dan') as ActionReturn<ScaleState>);
    expect(s.phase).toBe('over');
    expect(s.endedEarly).toBe(true);
    expect(G.result(s)!.summary).toMatch(/too few/);
    good(G.playerLeft!(s, 'ann') as ActionReturn<ScaleState>);
    expect(G.result(s)).toMatchObject({ draw: true, summary: 'Everyone left' });
  });

  it('a leaver during the reveal lets the ready players move on', () => {
    const s = mk({}, P.slice(0, 4));
    fire(s);
    good(act(s, 'ann', { type: 'ready', ready: true }));
    good(act(s, 'ben', { type: 'ready', ready: true }));
    good(act(s, 'cat', { type: 'ready', ready: true }));
    good(G.playerLeft!(s, 'dan') as ActionReturn<ScaleState>);
    expect(s.deadline).toBe(T);
    fire(s);
    expect(s.turn).toBe(2);
    good(G.playerLeft!(s, 'zed') as ActionReturn<ScaleState>);
  });

  it('the game ends early if a turn cannot start', () => {
    const s = mk();
    good(G.playerLeft!(s, 'ben') as ActionReturn<ScaleState>);
    expect(s.phase).toBe('clue');
    s.players = ['cat'];
    s.phase = 'reveal';
    s.deadline = T;
    fire(s);
    expect(s.phase).toBe('over');
    expect(s.endedEarly).toBe(true);
  });
});

describe('spectrum pool', () => {
  it('starts over once every spectrum has been used', () => {
    const s = mk();
    s.usedSpectra = SPECTRA.map((_, i) => i);
    while (s.turn === 1) fire(s);
    expect(s.turn).toBe(2);
    expect(s.usedSpectra).toEqual([s.t.spectrum]);
  });
});
