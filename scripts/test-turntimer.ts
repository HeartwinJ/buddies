// Unit tests for the shared turn timer wrapper (shared/games/turntimer.ts). Run: npx tsx scripts/test-turntimer.ts
import { AWAY_AFTER, AWAY_LIMIT_MS, TURN_TIMER_KEY, turnClockOf, turnClockTime, turnTimerMs, withTurnTimer } from '../shared/games/turntimer.ts';
import { GAMES } from '../shared/games/registry.ts';
import { isError, type GameModule } from '../shared/games/types.ts';

let failed = 0;
const ok = (c: unknown, m: string) => {
  if (c) console.log('ok -', m);
  else {
    failed++;
    console.error('FAIL -', m);
  }
};

let now = 1_000_000;
turnClockTime.now = () => now;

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
const mk = (secs: number) => toy.setup({ players: [A, B], options: { [TURN_TIMER_KEY]: secs }, random: Math.random });

// ---- option ----
ok(toy.meta.options!.some((o) => o.key === TURN_TIMER_KEY && o.default === 0), 'adds a "Turn timer" option, default Off');
ok(toy.meta.options![0].key === 'x', 'keeps the game’s own options first');
ok(turnTimerMs({ turnTimer: 60 }) === 60_000 && turnTimerMs({ turnTimer: 7 }) === 0 && turnTimerMs({}) === 0, 'turnTimerMs validates');
ok(withTurnTimer(GAMES[0]) === GAMES[0] || !!GAMES[0].turnTimer, 'modules without a spec are returned unchanged');
const timed = GAMES.filter((g) => g.meta.options?.some((o) => o.key === TURN_TIMER_KEY)).map((g) => g.meta.id).sort();
ok(
  JSON.stringify(timed) === JSON.stringify(['boomtown', 'gofish', 'ludo', 'memory', 'poker', 'president', 'rummy', 'snakes']),
  `registry: the eight turn-based games have the option (${timed.join(', ')})`,
);

// ---- off: nothing changes ----
{
  const s = mk(0);
  ok(!turnClockOf(s), 'off: no clock in state');
  ok(!('turnClock' in (toy.view(s, A) as object)), 'off: no clock in views');
  ok(toy.nextTick!(s) === null, 'off: no timer scheduled');
  s.at = now + 500;
  ok(toy.nextTick!(s) === now + 500, 'off: the game’s own timer still runs');
  const r = toy.tick!(s, now + 500, Math.random);
  ok(!isError(r) && s.ticked === 1 && s.auto === 0, 'off: own tick runs, no timeout');
}

// ---- on ----
{
  now = 1_000_000;
  const s = mk(30);
  const c = turnClockOf(s)!;
  ok(c.player === A && c.deadline === now + 30_000, 'on: first player gets 30 s');
  const v = toy.view(s, B) as { turnClock?: { player: string; deadline: number } };
  ok(v.turnClock?.player === A && v.turnClock.deadline === now + 30_000, 'view exposes turnClock');
  ok(toy.nextTick!(s) === now + 30_000, 'nextTick is the deadline');
  ok(isError(toy.tick!(s, now + 10_000, Math.random)), 'tick before the deadline does nothing');

  now += 5_000;
  toy.action(s, A, { type: 'go' }, Math.random);
  ok(c.player === B && c.deadline === now + 30_000, 'a move restarts the clock for the next player');
  s.at = now + 1_000;
  ok(toy.nextTick!(s) === now + 1_000, 'nextTick takes the earlier of game timer and turn clock');
  toy.tick!(s, now + 1_000, Math.random);
  ok(s.ticked === 1 && c.player === B && c.deadline === now + 30_000, 'own tick runs without touching the clock');

  const r = toy.tick!(s, now + 30_000, Math.random);
  ok(!isError(r) && s.auto === 1 && c.player === A, 'timeout plays for B; A is up');
  ok(c.strikes[B] === 1 && c.lapsed?.player === B && c.lapsed.n === 1, 'strike and lapsed recorded');
  ok(c.deadline === now + 30_000 + 30_000, 'next clock starts from the timeout');

  // B keeps timing out → away after AWAY_AFTER in a row, then short turns.
  for (let k = 0; k < AWAY_AFTER - 1; k++) {
    now = c.deadline!;
    toy.tick!(s, now, Math.random); // A times out too
    now = c.deadline!;
    toy.tick!(s, now, Math.random); // B
  }
  ok(c.away.includes(B) && c.strikes[B] === AWAY_AFTER, `B is away after ${AWAY_AFTER} timeouts in a row`);
  ok(c.player === A && !c.away.includes(A) && c.limit === 30_000, 'A (2 strikes) still gets the full limit');
  ok(c.player === A && c.limit === 30_000, 'A is up');
  ok(c.strikes[A] === AWAY_AFTER - 1, 'A has strikes too');
  now += 1_000;
  toy.action(s, A, { type: 'go' }, Math.random);
  ok(!c.strikes[A], 'acting clears your strikes');
  ok(c.player === B && c.limit === AWAY_LIMIT_MS && c.deadline === now + AWAY_LIMIT_MS, 'away players get the short limit');
  now = c.deadline!;
  toy.tick!(s, now, Math.random);
  ok(c.strikes[B] === AWAY_AFTER + 1 && c.player === A && c.limit === 30_000, 'B’s strikes keep counting; A gets the full limit');
  now += 1_000;
  toy.action(s, A, { type: 'go' }, Math.random);
  now += 1_000;
  toy.action(s, B, { type: 'go' }, Math.random);
  ok(!c.away.includes(B) && !c.strikes[B], 'acting clears away');
  now += 1_000;
  toy.action(s, A, { type: 'go' }, Math.random);
  ok(c.player === B && c.limit === 30_000, 'B is back to the full limit');
}

// ---- disconnects ----
{
  now = 2_000_000;
  const s = mk(90);
  const c = turnClockOf(s)!;
  now += 1_000;
  toy.playerDisconnected!(s, A);
  ok(c.deadline === now + AWAY_LIMIT_MS, 'disconnecting on your turn shortens the clock');
  toy.action(s, A, { type: 'go' }, Math.random); // e.g. a second tab still acting
  toy.playerReconnected!(s, A);
  ok(c.offline.length === 0, 'reconnect clears offline');
  toy.playerDisconnected!(s, A);
  now += 1_000;
  toy.action(s, B, { type: 'go' }, Math.random);
  ok(c.player === A && c.limit === AWAY_LIMIT_MS, 'an offline player’s turn starts short');
}

// ---- game over / failing timeouts ----
{
  now = 3_000_000;
  const s = mk(30);
  s.over = true;
  const r = toy.tick!(s, now + 30_000, Math.random);
  ok(isError(r) && turnClockOf(s)!.deadline === null && s.auto === 0, 'no timeout once the game is over');

  const stuck = withTurnTimer({ ...base, turnTimer: { ...base.turnTimer!, timeout: () => ({ error: 'nope' }) } });
  const t = stuck.setup({ players: [A, B], options: { [TURN_TIMER_KEY]: 30 }, random: Math.random });
  const r2 = stuck.tick!(t, now + 30_000, Math.random);
  ok(!isError(r2) && turnClockOf(t)!.deadline === null && stuck.nextTick!(t) === null, 'a failing timeout stops the clock instead of looping');
}

// ---- every timed game keeps going when nobody ever moves ----
for (const g of GAMES.filter((x) => x.turnTimer)) {
  const players = ['p1', 'p2', 'p3', 'p4'].slice(0, Math.max(3, g.meta.minPlayers));
  now = 5_000_000;
  const s = g.setup({ players, options: { [TURN_TIMER_KEY]: 30 }, random: Math.random });
  let stalled = false;
  let ticks = 0;
  for (; ticks < 1500 && !g.result(s); ticks++) {
    const at = g.nextTick!(s);
    if (at == null) {
      stalled = true;
      break;
    }
    now = Math.max(now, at);
    g.tick!(s, now, Math.random);
  }
  ok(!stalled, `${g.meta.id}: idle players never stall the game (${ticks} ticks${g.result(s) ? ', finished' : ''})`);
}

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log('\nall turn timer tests passed');
