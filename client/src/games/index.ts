import type { GameComponent } from './types.ts';
import { Backgammon } from './Backgammon.tsx';
import { Bingo } from './Bingo.tsx';
import { Blackjack } from './Blackjack.tsx';
import { BlastZone } from './BlastZone.tsx';
import { Boomtown } from './Boomtown.tsx';
import { Checkers } from './Checkers.tsx';
import { Chess } from './Chess.tsx';
import { Codewords } from './Codewords.tsx';
import { Cornerstone } from './Cornerstone.tsx';
import { CrazyEights } from './CrazyEights.tsx';
import { Dots } from './Dots.tsx';
import { Draw } from './Draw.tsx';
import { EmojiRiddle } from './EmojiRiddle.tsx';
import { FakeOut } from './FakeOut.tsx';
import { FindMatch } from './FindMatch.tsx';
import { FourInARow } from './FourInARow.tsx';
import { GoFish } from './GoFish.tsx';
import { Literature } from './Literature.tsx';
import { Gomoku } from './Gomoku.tsx';
import { Hearts } from './Hearts.tsx';
import { Jigsaw } from './Jigsaw.tsx';
import { LetterDash } from './LetterDash.tsx';
import { LiarsDice } from './LiarsDice.tsx';
import { Ludo } from './Ludo.tsx';
import { Mancala } from './Mancala.tsx';
import { Memory } from './Memory.tsx';
import { MindMeld } from './MindMeld.tsx';
import { Morris } from './Morris.tsx';
import { Nightfall } from './Nightfall.tsx';
import { OddOneOut } from './OddOneOut.tsx';
import { OnAScale } from './OnAScale.tsx';
import { Poker } from './Poker.tsx';
import { President } from './President.tsx';
import { Quiz } from './Quiz.tsx';
import { Reversi } from './Reversi.tsx';
import { Rummy } from './Rummy.tsx';
import { SeaBattle } from './SeaBattle.tsx';
import { ShortFuse } from './ShortFuse.tsx';
import { Snakes } from './Snakes.tsx';
import { Sudoku } from './Sudoku.tsx';
import { TicTacToe } from './TicTacToe.tsx';
import { TierClash } from './TierClash.tsx';
import { Trails } from './Trails.tsx';
import { Yacht } from './Yacht.tsx';

/** Map of game id → React component. Add one line per game (keep alphabetical to ease merges). */
export const GAME_COMPONENTS: Record<string, GameComponent> = {
  backgammon: Backgammon,
  bingo: Bingo,
  blackjack: Blackjack,
  blastzone: BlastZone,
  boomtown: Boomtown,
  checkers: Checkers,
  chess: Chess,
  codewords: Codewords,
  cornerstone: Cornerstone,
  crazyeights: CrazyEights,
  dots: Dots,
  draw: Draw,
  emojiriddle: EmojiRiddle,
  fakeout: FakeOut,
  findmatch: FindMatch,
  fourinarow: FourInARow,
  gofish: GoFish,
  literature: Literature,
  gomoku: Gomoku,
  hearts: Hearts,
  jigsaw: Jigsaw,
  letterdash: LetterDash,
  liarsdice: LiarsDice,
  ludo: Ludo,
  mancala: Mancala,
  memory: Memory,
  mindmeld: MindMeld,
  morris: Morris,
  nightfall: Nightfall,
  oddoneout: OddOneOut,
  onascale: OnAScale,
  poker: Poker,
  president: President,
  quiz: Quiz,
  reversi: Reversi,
  rummy: Rummy,
  seabattle: SeaBattle,
  shortfuse: ShortFuse,
  snakes: Snakes,
  sudoku: Sudoku,
  tictactoe: TicTacToe,
  tierclash: TierClash,
  trails: Trails,
  yacht: Yacht,
};
