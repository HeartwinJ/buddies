import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  AWAY_AFTER,
  AWAY_LIMIT_MS,
  TURN_TIMER_CHOICES,
  TURN_TIMER_KEY,
  startTurnClock,
  turnClockOf,
  turnClockTime,
  turnTimerMs,
  turnTimerOption,
  withTurnTimer,
} from './turntimer.ts';
import { GAMES } from './registry.ts';
import { isError, type GameModule } from './types.ts';

/** Small deterministic PRNG so runs are reproducible. */
function rng(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}
const random = rng(17);

let now = 1_000_000;
const realClock = turnClockTime.now;
beforeAll(() => {
  turnClockTime.now = () => now;
});
afterAll(() => {
  turnClockTime.now = realClock;
});

/** A tiny turn game: players alternate "go"; the module's own timer bumps `ticked` at `at`. */
interface S {
  players: string[];
  turn: number;
  moves: number;
  auto: number;
  at: number | null;
  ticked: number;
  over: boolean;
}
const base: GameModule<S, { type: 'go' }, Omit<S, 'at'>> = {
  meta: { id: 'toy', name: 'Toy', description: '', icon: '', minPlayers: 2, maxPlayers: 2, options: [{ key: 'x', label: 'X', type: 'select', choices: [{ value: 1, label: '1' }], default: 1 }] },
  setup: ({ players }) => ({ players, turn: 0, moves: 0, auto: 0, at: null, ticked: 0, over: false }),
  action(s, pid, a) {
    if (a?.type !== 'go' || s.players[s.turn] !== pid) return { error: 'Not your turn' };
    s.turn = 1 - s.turn;
    s.moves++;
    return { state: s };
  },
  view: ({ at: _a, ...v }) => v,
  result: (s) => (s.over ? { winners: [] } : null),
  nextTick: (s) => s.at,
  tick(s, t) {
    if (s.at == null || t < s.at) return { error: 'early' };
    s.at = null;
    s.ticked++;
    return { state: s };
  },
  turnTimer: {
    waiting: (s) => (s.over ? null : { player: s.players[s.turn], key: String(s.moves) }),
    timeout(s) {
      s.auto++;
      s.turn = 1 - s.turn;
      s.moves++;
      return { state: s };
    },
  },
};
const toy = withTurnTimer(base);
const A = 'a', B = 'b';
const mk = (secs: number) => toy.setup({ players: [A, B], options: { [TURN_TIMER_KEY]: secs }, random });

describe('option', () => {
  it('adds a "Turn timer" option, default Off', () => {
    expect(toy.meta.options!.some((o) => o.key === TURN_TIMER_KEY && o.default === 0)).toBe(true);
  });
  it('keeps the game’s own options first', () => {
    expect(toy.meta.options![0].key).toBe('x');
    expect(base.meta.options!.length).toBe(1);
  });
  it('adds the option to a game without options', () => {
    const bare = withTurnTimer({ ...base, meta: { ...base.meta, options: undefined } });
    expect(bare.meta.options!.map((o) => o.key)).toEqual([TURN_TIMER_KEY]);
  });
  it('turnTimerMs validates', () => {
    expect(turnTimerMs({ turnTimer: 60 })).toBe(60_000);
    expect(turnTimerMs({ turnTimer: '90' })).toBe(90_000);
    expect(turnTimerMs({ turnTimer: 7 })).toBe(0);
    expect(turnTimerMs({})).toBe(0);
    expect(turnTimerMs(undefined)).toBe(0);
  });
  it('option labels', () => {
    const o = turnTimerOption();
    expect(o.choices.map((c) => c.value)).toEqual(TURN_TIMER_CHOICES);
    expect(o.choices.map((c) => c.label)).toEqual(['Off', '30 seconds', '60 seconds', '90 seconds', '2 minutes']);
  });
  it('modules without a spec are returned unchanged', () => {
    expect(withTurnTimer(GAMES[0]) === GAMES[0] || !!GAMES[0].turnTimer).toBe(true);
    const { turnTimer: _t, ...plain } = base;
    const p = plain as GameModule<S>;
    expect(withTurnTimer(p)).toBe(p);
  });
  it('registry: exactly the games with a turnTimer spec have the option', () => {
    const timed = GAMES.filter((g) => g.meta.options?.some((o) => o.key === TURN_TIMER_KEY)).map((g) => g.meta.id).sort();
    expect(timed).toEqual(GAMES.filter((g) => g.turnTimer).map((g) => g.meta.id).sort());
    expect(timed).toEqual(expect.arrayContaining(['boomtown', 'gofish', 'ludo', 'memory', 'poker', 'president', 'rummy', 'snakes']));
  });
});

describe('off: nothing changes', () => {
  it('no clock in state or views; own timer still runs', () => {
    const s = mk(0);
    // off: no clock in state
    expect(turnClockOf(s)).toBeUndefined();
    // off: no clock in views
    expect('turnClock' in (toy.view(s, A) as object)).toBe(false);
    // off: no timer scheduled
    expect(toy.nextTick!(s)).toBeNull();
    s.at = now + 500;
    // off: the game’s own timer still runs
    expect(toy.nextTick!(s)).toBe(now + 500);
    const r = toy.tick!(s, now + 500, random);
    // off: own tick runs, no timeout
    expect(isError(r)).toBe(false);
    expect(s.ticked).toBe(1);
    expect(s.auto).toBe(0);
    // off: nothing left to do
    expect(toy.tick!(s, now + 600, random)).toEqual({ error: 'Nothing to do' });
    // off: actions pass straight through
    expect(isError(toy.action(s, A, { type: 'go' }, random))).toBe(false);
    expect(toy.action(s, A, { type: 'go' }, random)).toEqual({ error: 'Not your turn' });
    // off: connection hooks are harmless
    expect(toy.playerDisconnected!(s, A)).toEqual({ state: s });
    expect(toy.playerReconnected!(s, A)).toEqual({ state: s });
  });
});

describe('on', () => {
  it('clock lifecycle: deadlines, timeouts, strikes, away players', () => {
    now = 1_000_000;
    const s = mk(30);
    const c = turnClockOf(s)!;
    // on: first player gets 30 s
    expect(c.player).toBe(A);
    expect(c.deadline).toBe(now + 30_000);
    // view exposes turnClock
    const v = toy.view(s, B) as { turnClock?: { player: string; deadline: number } };
    expect(v.turnClock).toEqual({ player: A, deadline: now + 30_000, limit: 30_000, away: [], lapsed: null });
    // nextTick is the deadline
    expect(toy.nextTick!(s)).toBe(now + 30_000);
    // tick before the deadline does nothing
    expect(toy.tick!(s, now + 10_000, random)).toEqual({ error: 'Nothing to do' });

    now += 5_000;
    // a failed action leaves the clock alone
    expect(isError(toy.action(s, B, { type: 'go' }, random))).toBe(true);
    expect(c.deadline).toBe(now - 5_000 + 30_000);
    toy.action(s, A, { type: 'go' }, random);
    // a move restarts the clock for the next player
    expect(c.player).toBe(B);
    expect(c.deadline).toBe(now + 30_000);
    s.at = now + 1_000;
    // nextTick takes the earlier of game timer and turn clock
    expect(toy.nextTick!(s)).toBe(now + 1_000);
    s.at = now + 99_000;
    expect(toy.nextTick!(s)).toBe(now + 30_000);
    s.at = now + 1_000;
    const own = toy.tick!(s, now + 1_000, random);
    // own tick runs without touching the clock
    expect(s.ticked).toBe(1);
    expect(c.player).toBe(B);
    expect(c.deadline).toBe(now + 30_000);
    expect(own).toEqual({ state: s, events: undefined, skipView: false });

    const r = toy.tick!(s, now + 30_000, random);
    // timeout plays for B; A is up
    expect(isError(r)).toBe(false);
    expect(s.auto).toBe(1);
    expect(c.player).toBe(A);
    // strike and lapsed recorded
    expect(c.strikes[B]).toBe(1);
    expect(c.lapsed).toEqual({ player: B, n: 1 });
    // next clock starts from the timeout
    expect(c.deadline).toBe(now + 30_000 + 30_000);

    // B keeps timing out → away after AWAY_AFTER in a row, then short turns.
    for (let k = 0; k < AWAY_AFTER - 1; k++) {
      now = c.deadline!;
      toy.tick!(s, now, random); // A times out too
      now = c.deadline!;
      toy.tick!(s, now, random); // B
    }
    // B is away after AWAY_AFTER timeouts in a row
    expect(c.away).toContain(B);
    expect(c.strikes[B]).toBe(AWAY_AFTER);
    // A (2 strikes) still gets the full limit
    expect(c.player).toBe(A);
    expect(c.away).not.toContain(A);
    expect(c.limit).toBe(30_000);
    // A has strikes too
    expect(c.strikes[A]).toBe(AWAY_AFTER - 1);
    // views list away players and the last lapse
    expect((toy.view(s, null) as unknown as { turnClock: { away: string[]; lapsed: unknown } }).turnClock).toMatchObject({
      away: [B],
      lapsed: { player: B, n: 2 * AWAY_AFTER - 1 },
    });
    now += 1_000;
    toy.action(s, A, { type: 'go' }, random);
    // acting clears your strikes
    expect(c.strikes[A]).toBeUndefined();
    // away players get the short limit
    expect(c.player).toBe(B);
    expect(c.limit).toBe(AWAY_LIMIT_MS);
    expect(c.deadline).toBe(now + AWAY_LIMIT_MS);
    now = c.deadline!;
    toy.tick!(s, now, random);
    // B’s strikes keep counting; A gets the full limit
    expect(c.strikes[B]).toBe(AWAY_AFTER + 1);
    expect(c.away.filter((x) => x === B).length).toBe(1);
    expect(c.player).toBe(A);
    expect(c.limit).toBe(30_000);
    now += 1_000;
    toy.action(s, A, { type: 'go' }, random);
    now += 1_000;
    toy.action(s, B, { type: 'go' }, random);
    // acting clears away
    expect(c.away).not.toContain(B);
    expect(c.strikes[B]).toBeUndefined();
    now += 1_000;
    toy.action(s, A, { type: 'go' }, random);
    // B is back to the full limit
    expect(c.player).toBe(B);
    expect(c.limit).toBe(30_000);
  });

  it('a tick slightly early (within the slack) still times out', () => {
    now = 1_500_000;
    const s = mk(30);
    const d = turnClockOf(s)!.deadline!;
    expect(isError(toy.tick!(s, d - 40, random))).toBe(false);
    expect(s.auto).toBe(1);
    const s2 = mk(30);
    expect(isError(toy.tick!(s2, turnClockOf(s2)!.deadline! - 100, random))).toBe(true);
  });

  it('timer limits shorter than the away limit are kept for away players', () => {
    now = 1_700_000;
    const s = mk(30);
    startTurnClock(toy, s, 5_000, now);
    const c = turnClockOf(s)!;
    expect(c.deadline).toBe(now + 5_000);
    toy.playerDisconnected!(s, A);
    expect(c.deadline).toBe(now + 5_000);
    expect(c.limit).toBe(5_000);
  });
});

describe('disconnects', () => {
  it('disconnect shortens the clock; reconnect clears offline; offline turns start short', () => {
    now = 2_000_000;
    const s = mk(90);
    const c = turnClockOf(s)!;
    now += 1_000;
    toy.playerDisconnected!(s, A);
    // disconnecting on your turn shortens the clock
    expect(c.deadline).toBe(now + AWAY_LIMIT_MS);
    expect(c.limit).toBe(AWAY_LIMIT_MS);
    // a second disconnect notice changes nothing
    now += 500;
    toy.playerDisconnected!(s, A);
    expect(c.offline).toEqual([A]);
    expect(c.deadline).toBe(now - 500 + AWAY_LIMIT_MS);
    toy.action(s, A, { type: 'go' }, random); // e.g. a second tab still acting
    toy.playerReconnected!(s, A);
    // reconnect clears offline
    expect(c.offline.length).toBe(0);
    toy.playerDisconnected!(s, A);
    // disconnecting off-turn doesn't touch the current clock
    expect(c.player).toBe(B);
    expect(c.limit).toBe(90_000);
    now += 1_000;
    toy.action(s, B, { type: 'go' }, random);
    // an offline player’s turn starts short
    expect(c.player).toBe(A);
    expect(c.limit).toBe(AWAY_LIMIT_MS);
  });
});

describe('game over / failing timeouts', () => {
  it('no timeout once the game is over', () => {
    now = 3_000_000;
    const s = mk(30);
    s.over = true;
    const r = toy.tick!(s, now + 30_000, random);
    expect(isError(r)).toBe(true);
    expect(turnClockOf(s)!.deadline).toBeNull();
    expect(turnClockOf(s)!.player).toBeNull();
    expect(s.auto).toBe(0);
  });

  it('a failing timeout stops the clock instead of looping', () => {
    now = 3_000_000;
    const stuck = withTurnTimer({ ...base, turnTimer: { ...base.turnTimer!, timeout: () => ({ error: 'nope' }) } });
    const t = stuck.setup({ players: [A, B], options: { [TURN_TIMER_KEY]: 30 }, random });
    const r2 = stuck.tick!(t, now + 30_000, random);
    expect(isError(r2)).toBe(false);
    expect(r2).toMatchObject({ skipView: false });
    expect(turnClockOf(t)!.deadline).toBeNull();
    expect(stuck.nextTick!(t)).toBeNull();
  });

  it('a waiting spec returning null clears the clock', () => {
    now = 3_100_000;
    const idle = withTurnTimer({ ...base, turnTimer: { ...base.turnTimer!, waiting: () => null } });
    const s = idle.setup({ players: [A, B], options: { [TURN_TIMER_KEY]: 30 }, random });
    expect(turnClockOf(s)).toMatchObject({ player: null, key: null, deadline: null });
    expect(idle.nextTick!(s)).toBeNull();
  });
});

describe('hooks and events', () => {
  interface H extends S {
    seen: string[];
  }
  const hooked = withTurnTimer<H, { type: 'go' }, unknown>({
    ...(base as unknown as GameModule<H, { type: 'go' }, unknown>),
    setup: (ctx) => ({ ...(base.setup(ctx) as S), seen: [] }),
    tick(s, t) {
      if (s.at == null || t < s.at) return { error: 'early' };
      s.at = null;
      return { state: s, events: [{ to: 'all', data: 'inner' }], skipView: true };
    },
    turnTimer: {
      waiting: (s) => (s.over ? null : { player: s.players[s.turn], key: String(s.moves) }),
      timeout(s) {
        s.turn = 1 - s.turn;
        s.moves++;
        return { state: s, events: [{ to: 'all', data: 'timeout' }] };
      },
    },
    playerJoined(s, pid) {
      s.seen.push(`join:${pid}`);
      s.players = [pid, ...s.players.slice(1)];
      return { state: s };
    },
    playerLeft(s, pid) {
      s.seen.push(`left:${pid}`);
      if (pid === 'bad') return { error: 'no' };
      s.over = true;
      return { state: s };
    },
    playerDisconnected(s, pid) {
      s.seen.push(`dc:${pid}`);
      return { state: s };
    },
    playerReconnected(s, pid) {
      s.seen.push(`rc:${pid}`);
      return { state: s };
    },
  });

  it('wraps the game’s own hooks and refreshes the clock afterwards', () => {
    now = 4_000_000;
    const s = hooked.setup({ players: [A, B], options: { [TURN_TIMER_KEY]: 60 }, random });
    const c = turnClockOf(s)!;
    expect(c.player).toBe(A);
    now += 1_000;
    hooked.playerJoined!(s, 'z');
    // the awaited player changed → fresh clock for them
    expect(c.player).toBe('z');
    expect(c.deadline).toBe(now + 60_000);
    hooked.playerDisconnected!(s, B);
    hooked.playerReconnected!(s, B);
    expect(s.seen).toEqual(['join:z', 'dc:' + B, 'rc:' + B]);
    c.away.push(B);
    c.offline.push(B);
    // a failing hook passes its error through
    expect(hooked.playerLeft!(s, 'bad')).toEqual({ error: 'no' });
    hooked.playerLeft!(s, B);
    // leaving drops away/offline flags, and game over clears the clock
    expect(c.away).toEqual([]);
    expect(c.offline).toEqual([]);
    expect(c.player).toBeNull();
    expect(c.deadline).toBeNull();
  });

  it('combines events from the game’s tick and the timeout', () => {
    now = 5_000_000;
    const s = hooked.setup({ players: [A, B], options: { [TURN_TIMER_KEY]: 30 }, random });
    const d = turnClockOf(s)!.deadline!;
    s.at = d;
    const r = hooked.tick!(s, d, random);
    expect(r).toEqual({ state: s, events: [{ to: 'all', data: 'inner' }, { to: 'all', data: 'timeout' }], skipView: false });
  });

  it('a skipView-only inner tick keeps skipView', () => {
    now = 5_500_000;
    const s = hooked.setup({ players: [A, B], options: { [TURN_TIMER_KEY]: 30 }, random });
    s.at = now + 10;
    const r = hooked.tick!(s, now + 10, random);
    expect(r).toEqual({ state: s, events: [{ to: 'all', data: 'inner' }], skipView: true });
  });

  it('without the option, wrapped hooks still run (no clock)', () => {
    const s = hooked.setup({ players: [A, B], options: {}, random });
    expect(hooked.playerLeft!(s, A)).toEqual({ state: s });
    expect(s.over).toBe(true);
  });
});

describe('startTurnClock / view edge cases', () => {
  it('ignores modules without a spec and non-object states', () => {
    const { turnTimer: _t, ...plain } = base;
    const st = base.setup({ players: [A, B], options: {}, random });
    expect(startTurnClock(plain as GameModule<S>, st, 30_000)).toBe(st);
    expect(turnClockOf(st)).toBeUndefined();
    expect(startTurnClock(toy, null as unknown as S, 30_000)).toBeNull();
    expect(turnClockOf(null)).toBeUndefined();
    expect(turnClockOf(5)).toBeUndefined();
  });
  it('uses turnClockTime.now by default', () => {
    now = 6_000_000;
    const st = startTurnClock(toy, base.setup({ players: [A, B], options: {}, random }), 30_000);
    expect(turnClockOf(st)!.deadline).toBe(now + 30_000);
  });
  it('non-object views are passed through untouched', () => {
    const scalar = withTurnTimer<S, { type: 'go' }, unknown>({ ...(base as GameModule<S, { type: 'go' }, unknown>), view: () => 42 });
    const s = scalar.setup({ players: [A, B], options: { [TURN_TIMER_KEY]: 30 }, random });
    expect(scalar.view(s, A)).toBe(42);
  });
});

describe('every timed game keeps going when nobody ever moves', () => {
  for (const g of GAMES.filter((x) => x.turnTimer)) {
    it(`${g.meta.id}: idle players never stall the game`, () => {
      const r = rng(g.meta.id.length * 7919);
      const players = ['p1', 'p2', 'p3', 'p4'].slice(0, Math.max(3, g.meta.minPlayers));
      now = 5_000_000;
      const s = g.setup({ players, options: { [TURN_TIMER_KEY]: 30 }, random: r });
      let stalled = false;
      let ticks = 0;
      for (; ticks < 1500 && !g.result(s); ticks++) {
        const at = g.nextTick!(s);
        if (at == null) {
          stalled = true;
          break;
        }
        now = Math.max(now, at);
        g.tick!(s, now, r);
      }
      expect(stalled).toBe(false);
    });
  }
});
