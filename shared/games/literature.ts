import type { GameModule, GameResult, PlayerId } from './types.ts';
import { JOKER_BLACK, JOKER_RED, SUITS, SUIT_SYMBOL, cardLabel, shuffle, type Card, type Suit } from './cards.ts';

/**
 * Literature (also called Fish or Canadian Fish) for 4–8 players in two teams. It's played best with 6 or 8.
 * Teammates sit in alternate seats: team 0 is seats 0, 2, 4…, team 1 is seats 1, 3, 5….
 *
 * The 54-card deck (with both jokers) splits into nine sets of six. Each suit has a low set (2–7) and a
 * high set (9–A). The ninth set is the four 8s and the two jokers. Every card is dealt. Each team gets 27
 * between its players, so with uneven teams the smaller team holds more cards each.
 *
 * On your turn, either:
 * - Ask a player on the other team who has cards for one card. You must hold a card of its set, and you
 *   can't ask for a card you hold. If they have it, it's yours and you ask again. If not, it's their turn.
 * - Claim a set by saying which teammate (or you) holds each of its six cards. Right, and your team gets it;
 *   any card wrong, and the other team gets it (or, with the host's "null set" option, nobody does). Either
 *   way the six cards leave the game, and the team that got the set (for a null set, the other team) picks
 *   which of its players (with cards) goes next.
 *
 * A player with no cards can't ask, claim or be asked: when the turn comes to them, they hand it to a
 * teammate with cards. If a whole team runs out, the other team claims what's left. When all nine sets are
 * claimed, the team with more sets wins (null sets count for nobody, so a tie is a draw).
 *
 * Hidden information: view() shows only your own hand. Asks, answers and claims are public. A claim also
 * shows where the six cards really were, since they're put down on the table.
 */

export type Team = 0 | 1;
export type SetId = `lo${Suit}` | `hi${Suit}` | 'eights';

export interface LitSet {
  id: SetId;
  name: string;
  short: string;
  cards: Card[];
}

const LOW = ['2', '3', '4', '5', '6', '7'];
const HIGH = ['9', 'T', 'J', 'Q', 'K', 'A'];

/** The nine sets, in display order. */
export const SETS: LitSet[] = [
  ...SUITS.flatMap((s) => [
    { id: `lo${s}` as SetId, name: `Low ${SUIT_SYMBOL[s]} (2–7)`, short: `Low ${SUIT_SYMBOL[s]}`, cards: LOW.map((r) => r + s) },
    { id: `hi${s}` as SetId, name: `High ${SUIT_SYMBOL[s]} (9–A)`, short: `High ${SUIT_SYMBOL[s]}`, cards: HIGH.map((r) => r + s) },
  ]),
  { id: 'eights', name: '8s & jokers', short: '8s & jokers', cards: [...SUITS.map((s) => '8' + s), JOKER_RED, JOKER_BLACK] },
];
export const SET_BY_ID = Object.fromEntries(SETS.map((x) => [x.id, x])) as Record<SetId, LitSet>;
const SET_OF: Record<Card, SetId> = Object.fromEntries(SETS.flatMap((x) => x.cards.map((c) => [c, x.id])));
export const setOf = (c: Card): SetId | undefined => SET_OF[c];
export const ALL_CARDS: Card[] = SETS.flatMap((x) => x.cards);
/** "5♥", "Red joker". */
export const litLabel = (c: Card) => cardLabel(c);
/** Sorted the way the sets are listed. */
export const sortLit = (cards: Card[]) => [...cards].sort((a, b) => ALL_CARDS.indexOf(a) - ALL_CARDS.indexOf(b));

export const teamOf = (seat: number): Team => (seat % 2) as Team;
export const TEAM_NAME = ['Team Gold', 'Team Teal'] as const;

/** A misclaimed set under the "null set" rule: out of the game, and nobody's. */
export const NULL_SET = 'null';
/** What a claimed set's slot holds: the team that got it, or NULL_SET. */
export type SetOwner = Team | typeof NULL_SET;
/** Host option: what a wrong claim does. 'other' = the other team gets the set; 'null' = nobody does. */
export type Misclaim = 'other' | 'null';

export type LiteratureLog =
  /** by asked from for `card`; got = they had it. */
  | { seq: number; kind: 'ask'; by: number; from: number; card: Card; got: boolean }
  /**
   * by claimed `set`, saying who held each card (`said`, seats). `where` is where each card really was.
   * `team` got the set (the claimer's team when ok, the other team when not), or null when a wrong claim
   * made it a null set.
   */
  | { seq: number; kind: 'claim'; by: number; set: SetId; said: Record<Card, number>; where: Record<Card, number>; ok: boolean; team: Team | null }
  /** The turn went to `to`: chosen by `by` (null when there was only one choice), after a claim or because the player had no cards. */
  | { seq: number; kind: 'next'; by: number | null; to: number; reason: 'claim' | 'empty' };

/** Whose decision it is: a normal turn, or a team picking who goes next. */
export type LitPhase = { kind: 'play' } | { kind: 'pick'; team: Team; reason: 'claim' | 'empty'; from: number };

export interface LiteratureState {
  players: PlayerId[];
  hands: Card[][];
  /** Per set (SETS order): the team that got it, NULL_SET, or null while it's still open. */
  claimed: (SetOwner | null)[];
  misclaim: Misclaim;
  turn: number;
  phase: LitPhase;
  log: LiteratureLog[];
  seq: number;
  over: boolean;
}

export type LiteratureAction =
  | { type: 'ask'; target: PlayerId; card: Card }
  | { type: 'claim'; set: SetId; holders: Record<Card, PlayerId> }
  | { type: 'next'; player: PlayerId };

export interface LiteratureView {
  players: PlayerId[];
  /** Team of each seat. */
  teams: Team[];
  /** Your hand, in set order; null for spectators. */
  hand: Card[] | null;
  handCounts: number[];
  claimed: (SetOwner | null)[];
  /** The room's misclaim rule. */
  misclaim: Misclaim;
  turn: number;
  phase: LitPhase;
  log: LiteratureLog[];
  seq: number;
  over: boolean;
}

const LOG_MAX = 60;
type NoSeq<T> = T extends unknown ? Omit<T, 'seq'> : never;

function push(s: LiteratureState, e: NoSeq<LiteratureLog>) {
  s.log.push({ ...(e as LiteratureLog), seq: ++s.seq });
  if (s.log.length > LOG_MAX) s.log.splice(0, s.log.length - LOG_MAX);
}

const seatsOf = (s: LiteratureState, t: Team) => s.players.map((_, i) => i).filter((i) => teamOf(i) === t);
const withCards = (s: LiteratureState, t: Team) => seatsOf(s, t).filter((i) => s.hands[i].length > 0);

/** Who can be picked to go next in a pick phase. */
export function pickChoices(s: { hands?: Card[][]; handCounts?: number[]; players: PlayerId[] }, team: Team): number[] {
  const count = (i: number) => (s.handCounts ? s.handCounts[i] : s.hands![i].length);
  return s.players.map((_, i) => i).filter((i) => teamOf(i) === team && count(i) > 0);
}

/**
 * Hand the decision to `team` (after a claim, or for a player with no cards). With one choice it's made at
 * once. A team with no cards passes to the other team.
 */
function handTo(s: LiteratureState, team: Team, reason: 'claim' | 'empty', from: number) {
  let t = team;
  if (!withCards(s, t).length) t = (1 - t) as Team;
  const choices = withCards(s, t);
  if (!choices.length) return; // nothing left: settle() ends the game
  if (choices.length === 1) {
    s.turn = choices[0];
    s.phase = { kind: 'play' };
    push(s, { kind: 'next', by: null, to: choices[0], reason });
    return;
  }
  s.phase = { kind: 'pick', team: t, reason, from };
}

/** After every move: end the game when every set is claimed; a turn holder with no cards hands the turn on. */
function settle(s: LiteratureState) {
  if (s.claimed.every((c) => c !== null)) {
    s.over = true;
    return;
  }
  if (s.phase.kind === 'play' && s.hands[s.turn].length === 0) handTo(s, teamOf(s.turn), 'empty', s.turn);
}

/** Who is being waited on in a pick phase: the player who had the turn, or the first of the team with cards. */
function picker(s: LiteratureState): number {
  if (s.phase.kind !== 'pick') return s.turn;
  const { team, from } = s.phase;
  if (teamOf(from) === team) return from;
  return withCards(s, team)[0] ?? seatsOf(s, team)[0];
}

function apply(s: LiteratureState, me: number, a: LiteratureAction): string | null {
  if (a?.type === 'next') {
    if (s.phase.kind !== 'pick') return 'Not now';
    if (teamOf(me) !== s.phase.team) return 'The other team picks';
    const to = s.players.indexOf(a.player);
    if (to < 0 || !pickChoices(s, s.phase.team).includes(to)) return 'Pick a teammate with cards';
    const reason = s.phase.reason;
    s.turn = to;
    s.phase = { kind: 'play' };
    push(s, { kind: 'next', by: me, to, reason });
    return null;
  }
  if (s.phase.kind !== 'play') return 'Waiting for a team to pick who goes next';
  if (me !== s.turn) return 'Not your turn';
  if (!s.hands[me].length) return 'You have no cards';

  if (a?.type === 'ask') {
    const from = s.players.indexOf(a.target);
    if (from < 0 || teamOf(from) === teamOf(me)) return 'Ask someone on the other team';
    if (!s.hands[from].length) return 'They have no cards';
    const set = typeof a.card === 'string' ? setOf(a.card) : undefined;
    if (!set) return 'Pick a card';
    if (s.hands[me].includes(a.card)) return 'You hold that card';
    if (!s.hands[me].some((c) => setOf(c) === set)) return 'You can only ask for a card from a set you hold';
    const got = s.hands[from].includes(a.card);
    push(s, { kind: 'ask', by: me, from, card: a.card, got });
    if (got) {
      s.hands[from] = s.hands[from].filter((c) => c !== a.card);
      s.hands[me].push(a.card);
    } else s.turn = from;
    return null;
  }

  if (a?.type === 'claim') {
    const k = SETS.findIndex((x) => x.id === a.set);
    if (k < 0) return 'Pick a set';
    if (s.claimed[k] !== null) return 'That set is already claimed';
    const set = SETS[k];
    const said: Record<Card, number> = {};
    for (const c of set.cards) {
      const who = s.players.indexOf(a.holders?.[c] as PlayerId);
      if (who < 0 || teamOf(who) !== teamOf(me)) return 'Say which of your team holds each card';
      said[c] = who;
    }
    const where: Record<Card, number> = {};
    for (const c of set.cards) where[c] = s.hands.findIndex((h) => h.includes(c));
    const ok = set.cards.every((c) => where[c] === said[c]);
    const other = (1 - teamOf(me)) as Team;
    const team: Team | null = ok ? teamOf(me) : s.misclaim === 'null' ? null : other;
    s.claimed[k] = team ?? NULL_SET;
    s.hands = s.hands.map((h) => h.filter((c) => !set.cards.includes(c)));
    push(s, { kind: 'claim', by: me, set: set.id, said, where, ok, team });
    handTo(s, team ?? other, 'claim', me);
    return null;
  }
  return 'Unknown action';
}

export const literature: GameModule<LiteratureState, LiteratureAction, LiteratureView> = {
  meta: {
    id: 'literature',
    name: 'Literature',
    description: 'Fish in teams: ask the other team for cards and claim sets of six.',
    icon: '📖',
    minPlayers: 4,
    maxPlayers: 8,
    options: [
      {
        key: 'misclaim',
        label: 'Misclaimed sets',
        type: 'select',
        choices: [
          { value: 'other', label: 'Go to the other team' },
          { value: 'null', label: 'Null set (nobody gets it)' },
        ],
        default: 'other',
      },
    ],
  },

  setup({ players, options, random }) {
    const deck = shuffle([...ALL_CARDS], random);
    const hands: Card[][] = players.map(() => []);
    // Each team gets 27 cards, dealt round its own players.
    for (const t of [0, 1] as Team[]) {
      const seats = players.map((_, i) => i).filter((i) => teamOf(i) === t);
      for (let k = 0; k < 27; k++) hands[seats[k % seats.length]].push(deck.pop()!);
    }
    return { players: [...players], hands, claimed: SETS.map(() => null), misclaim: options?.misclaim === 'null' ? 'null' : 'other', turn: 0, phase: { kind: 'play' }, log: [], seq: 0, over: false };
  },

  action(s, playerId, a) {
    if (s.over) return { error: 'The game is over' };
    const me = s.players.indexOf(playerId);
    if (me < 0) return { error: 'You are not playing' };
    const err = apply(s, me, a);
    if (err) return { error: err };
    settle(s);
    return { state: s };
  },

  view(s, playerId) {
    const me = playerId ? s.players.indexOf(playerId) : -1;
    return {
      players: s.players,
      teams: s.players.map((_, i) => teamOf(i)),
      hand: me >= 0 ? sortLit(s.hands[me]) : null,
      handCounts: s.hands.map((h) => h.length),
      claimed: s.claimed,
      misclaim: s.misclaim,
      turn: s.turn,
      phase: s.phase,
      log: s.log,
      seq: s.seq,
      over: s.over,
    };
  },

  result(s): GameResult | null {
    if (!s.over) return null;
    const sets = [0, 1].map((t) => s.claimed.filter((c) => c === t).length);
    const nulls = s.claimed.filter((c) => c === NULL_SET).length;
    const tail = nulls ? ` (${nulls} null)` : '';
    if (sets[0] === sets[1]) return { winners: [], draw: true, summary: `Tied ${sets[0]}–${sets[1]}${tail}` };
    const win: Team = sets[0] > sets[1] ? 0 : 1;
    return { winners: seatsOf(s, win).map((i) => s.players[i]), summary: `${TEAM_NAME[win]}: ${sets[win]} sets to ${sets[1 - win]}${tail}` };
  },

  // Optional turn timer: out of time → claim a set you hold all of, or else a random legal ask; with nobody to ask, claim the set you hold most
  // of (your cards to you, the rest spread over teammates); in a pick, the player waited on goes (or a teammate).
  turnTimer: {
    waiting: (s) => (s.over ? null : { player: s.players[picker(s)], key: String(s.seq) }),
    timeout(s, pid, random) {
      const me = s.players.indexOf(pid);
      const pick = <T,>(xs: T[]) => xs[Math.min(xs.length - 1, Math.floor(random() * xs.length))];
      if (s.phase.kind === 'pick') {
        const choices = pickChoices(s, s.phase.team);
        const to = choices.includes(me) ? me : pick(choices);
        return literature.action(s, pid, { type: 'next', player: s.players[to] }, random);
      }
      const targets = s.players.map((_, i) => i).filter((i) => teamOf(i) !== teamOf(me) && s.hands[i].length > 0);
      const mySets = [...new Set(s.hands[me].map((c) => setOf(c)!))];
      // A set you hold all of is a sure claim.
      const full = mySets.find((id) => SET_BY_ID[id].cards.every((c) => s.hands[me].includes(c)));
      if (full) return literature.action(s, pid, { type: 'claim', set: full, holders: Object.fromEntries(SET_BY_ID[full].cards.map((c) => [c, pid])) }, random);
      const asks = mySets.flatMap((id) => SET_BY_ID[id].cards.filter((c) => !s.hands[me].includes(c)));
      if (targets.length && asks.length) return literature.action(s, pid, { type: 'ask', target: s.players[pick(targets)], card: pick(asks) }, random);
      const mates = seatsOf(s, teamOf(me));
      const best = [...mySets].sort((x, y) => s.hands[me].filter((c) => setOf(c) === y).length - s.hands[me].filter((c) => setOf(c) === x).length)[0];
      if (!best) return { error: 'Nothing to do' };
      const others = mates.filter((i) => i !== me && s.hands[i].length > 0);
      const holders: Record<Card, PlayerId> = {};
      for (const c of SET_BY_ID[best].cards) holders[c] = s.players[s.hands[me].includes(c) || !others.length ? me : pick(others)];
      return literature.action(s, pid, { type: 'claim', set: best, holders }, random);
    },
  },
};
