/**
 * "How to play" text for every game, shown from the lobby and the in-game ? button.
 * Keep it short and accurate to the rules in shared/games/<id>.ts. Every registered game must have an
 * entry (shared/games/howto.test.ts checks this).
 */
export interface HowTo {
  /** One sentence: how you win. */
  goal: string;
  /** How a turn / round works, in order. */
  steps: string[];
  /** Controls, scoring details, and what the lobby options do. */
  tips?: string[];
}

export const HOW_TO: Record<string, HowTo> = {
  jigsaw: {
    goal: 'Put the picture back together — everyone works on the same table at the same time.',
    steps: [
      'Drag a piece to move it. Drop it next to a neighbouring piece and they snap together.',
      'Joined pieces move as one group. Move groups into the dashed frame — they lock in place when they’re in the right spot.',
      'You can only hold one group at a time. A group someone else is holding is outlined in their colour.',
      'The puzzle is done when every piece is in the frame.',
    ],
    tips: [
      'Drag empty space to pan; scroll or pinch to zoom. Press Fit twice to switch between the whole table and the picture.',
      'With rotation on: right-click or press R to turn a piece; on touch, long-press or double-tap it.',
      'Preview shows the picture; Ghost shows it faintly inside the frame. Edges moves all border pieces to the left; Scatter spreads loose pieces out.',
      'Tap a name chip under the timer to jump to what that person is holding.',
      'Progress is saved — you can leave and come back to the same room link later.',
    ],
  },

  sudoku: {
    goal: 'Fill the grid so every row, column and 3×3 box holds the digits 1 to 9 once each.',
    steps: [
      'Pick a cell, then a digit. Grey digits were given and can’t be changed.',
      'Co-op: everyone fills in the same grid, notes included. Each player’s selected cell shows in their colour.',
      'Race: everyone gets the same puzzle on their own grid and sees only how far along the others are. Fastest time wins; the rest keep going for their places.',
      'The puzzle is done when every cell is filled and nothing clashes.',
    ],
    tips: [
      'Keys: arrows move, 1–9 fill in, Backspace clears, N switches to notes (or hold Shift for a note). On a phone, use the number pad.',
      'Notes are the small candidate digits. Placing a digit removes it from the notes around it.',
      'Checking: by default digits that repeat in a row, column or box turn red. With “Check against the solution” every wrong digit turns red and counts as a mistake, and right ones lock.',
      'A hint fills in your selected cell, or the easiest cell if that one is already right. In a race each hint, and each mistake when checking against the solution, adds 30 seconds.',
      'Difficulty sets how many digits are given and how much reasoning it takes. “Today’s puzzle” is the same for everyone all day.',
    ],
  },

  draw: {
    goal: 'Score the most points by guessing other people’s drawings quickly — and drawing well when it’s your turn.',
    steps: [
      'Players take turns to draw. The drawer picks one of three words (if they don’t pick in 15 seconds, one is picked for them).',
      'The drawer draws the word — no letters or numbers! Everyone else types guesses into the guess box.',
      'Wrong guesses show for everyone. A correct guess stays hidden: others just see that you got it.',
      'Letters of the word are revealed as hints as time runs down.',
      'The turn ends when everyone has guessed or time runs out, and the word is shown.',
    ],
    tips: [
      'Guessers: the faster you guess, the more points (100 down to 50), plus 10 for the first correct guess.',
      'Drawer: 25 points for every person who guesses your word.',
      '“Close!” means your guess is one letter off — only you can see that.',
      'Drawing tools: colours, eraser, brush sizes, Undo (or Ctrl+Z) and Clear.',
      'Options: drawing time, how many times everyone draws, and how hard the words are.',
    ],
  },

  oddoneout: {
    goal: 'Find the player who doesn’t know the secret word — or, if that’s you, blend in without getting caught.',
    steps: [
      'Everyone gets the same category and secret word — except one player, the Odd One Out, who only sees the category.',
      'Take turns giving a one-word clue about the word. Be specific enough to prove you know it, but vague enough not to give it away.',
      'Discuss who seems suspicious (in the chat, or out loud), then everyone votes. You can’t vote for yourself.',
      'The player with the most votes is accused. If it’s a tie, nobody is caught.',
      'If the Odd One Out is caught, they get one guess at the secret word — guessing it right steals the round.',
    ],
    tips: [
      'Scoring: Odd One Out not caught → +2 for them. Caught but guessed the word → +2 for them. Caught and wrong → +1 for everyone else, and +1 more if you voted for them.',
      'Odd One Out: listen to the clues to work out the word before it’s your turn.',
      'On phones your secret card stays hidden — tap it to peek, so nobody next to you can see.',
      'Option “decoy word”: the odd one gets a different word from the same category and doesn’t know they’re odd.',
      'Tap “I’m ready” to skip the rest of a timer once everyone is done.',
    ],
  },

  findmatch: {
    goal: 'Win the most rounds by being the fastest to spot the match.',
    steps: [
      'Each round there is a card in the middle, and you get a card of your own.',
      'Your card and the middle card have exactly one symbol in common — always exactly one.',
      'Find it and tap it (on either card). The first player to tap their match wins the round and a point.',
      'Everyone has a different card, so everyone is hunting for a different symbol.',
      'After a short look at who found what, the next round starts. Most points at the end wins.',
    ],
    tips: [
      'A wrong tap locks you out for a moment and counts as a miss, so don’t just tap at random.',
      'Symbols are turned and sized differently on every card — look for the shape, not the size.',
      'Options: number of rounds. Players who join mid-game get a card from the next round.',
    ],
  },

  quiz: {
    goal: 'Answer the most questions correctly, as fast as you can.',
    steps: [
      'Each question has a few answers to choose from and a countdown.',
      'Tap your answer — you get one try, so choose carefully.',
      'When everyone has answered (or time runs out), the right answer is shown with what everyone picked.',
      'The leaderboard updates after every question. Most points at the end wins.',
    ],
    tips: [
      'A correct answer is worth 500–1000 points: the faster you answer, the more you get. Wrong or no answer is 0.',
      'Streak bonus: from your 3rd correct answer in a row you get +100, +200, then +300 extra.',
      'Press Next to move on early; the host can skip straight away.',
      'Options: number of questions, time per question, category and difficulty. Playing solo works too.',
    ],
  },

  boomtown: {
    goal: 'Be the last tycoon standing — everyone else bankrupt — or, with a game-length limit, the richest player when it runs out.',
    steps: [
      'On your turn, roll the dice and move around the 40-space board. Doubles let you roll again, but three doubles in a row send you to the Lock-up.',
      'Land on an unowned street, transit stop or utility and you may buy it. If you don’t, it goes to a quick auction for everyone.',
      'Land on someone else’s property and you pay them rent. Collect $200 every time you pass Payday.',
      'Own a whole colour district to double its rent and to build: 1–4 houses, then a tower, built evenly across the district. Tap 🏠 Build, then the lit streets.',
      'Headlines spaces draw a card that mostly moves you around town; Town Hall letters are mostly about money. Council Rates costs $200, the Luxury Levy $100, and Busted! sends you to the Lock-up.',
      'In the Lock-up, pay $50, use an escape card, or try to roll doubles. After three failed tries you pay the fine and move.',
      'Short of cash? The spaces you can sell or mortgage light up: tap them to raise the money (no rent while mortgaged; buy it back at +10%). It’s paid as soon as you have enough. If you can’t raise it, you’re bankrupt and your assets go to whoever you owe.',
    ],
    tips: [
      'Tap any space on the board to see its rents and, if it’s yours, to build, sell or mortgage. Tap a player to light up everything they own.',
      'Each property shows its owner as an outlined chip with their initial; a dashed chip means it’s mortgaged.',
      'Transit stops: $25 / 50 / 100 / 200 rent for owning 1 / 2 / 3 / 4. Utilities: 4× the dice roll, or 10× with both.',
      'Trade at any time: offer properties, cash and escape cards to another player, or counter an offer you’ve been sent. Offers stay open until they’re accepted, declined or withdrawn, and everyone can see every open offer. Streets can only change hands when their district has no buildings.',
      'Options: starting cash, game length (until one is left, a number of rounds, or a time limit — the round in progress is finished first), auctions on or off, and whether the bank’s houses and towers run out (32 houses and 12 towers, the classic rule).',
      'If a player leaves, their property goes back to the bank and the game carries on.',
    ],
  },

  gofish: {
    goal: 'Collect the most books — sets of all four cards of one rank.',
    steps: [
      'Everyone gets 7 cards (5 with 4 or more players); the rest form the pond.',
      'On your turn, tap a card to choose its rank, pick a player, and ask them for that rank. You can only ask for a rank you already hold.',
      'If they have any, they must hand over all of them and you go again.',
      'If not — Go fish! You draw a card from the pond. If it’s the rank you asked for, you go again; otherwise the turn passes.',
      'Four of a kind is laid down as a book automatically. The game ends when all 13 books are made.',
    ],
    tips: [
      'If your hand runs out you draw a card on your turn; if the pond is empty too, you sit out.',
      'Everyone can see who asked whom for what — use it to work out who holds which ranks.',
      'Ties on books share the win.',
    ],
  },

  shortfuse: {
    goal: 'Fuse: don’t be holding it when it pops — last one with lives left wins. Deep Dive: score the most by finding rare answers.',
    steps: [
      'Every round has a category, like “Fruits” or “Countries in Africa”.',
      'Fuse: whoever holds the fuse types something in the category that nobody has said this round. A good answer passes it to the next player.',
      'The fuse burns for a hidden time — it gets twitchier as it goes. Whoever holds it when it pops loses a life, and a new category comes up.',
      'Deep Dive: everyone gets the same category and the clock. Type as many answers as you can; nobody sees yours until the round ends.',
    ],
    tips: [
      'Answers are checked against a list. Capitals, spaces, accents, plurals and small typos don’t matter, and common alternative names count.',
      'Every category hides one gem: a rare answer worth finding. In Fuse it wins a life back (up to your starting lives); in Deep Dive it’s worth 10.',
      'Deep Dive scoring: common +1, uncommon +2, rare +3, and +1 more for an answer nobody else found.',
      'Deep Dive: something real that isn’t on the list goes to a vote after the round. If most of the others accept it, it scores as uncommon.',
      'The host picks the mode, lives and fuse length (Fuse), or rounds and time per round (Deep Dive).',
    ],
  },

  codewords: {
    goal: 'Find all your team’s agents on the grid of words before the other team does — and never touch the assassin.',
    steps: [
      'Before the words come out, pick your team and who gives the clues for it; the host deals the words.',
      'Each clue-giver sees the secret key: which of the 25 words are their agents, the other team’s, bystanders, and the one assassin. The team that starts has 9 agents, the other 8.',
      'On your team’s turn your clue-giver says one word and a number: how many cards it points to. The clue can’t be a word on the board.',
      'The rest of the team guesses, one card at a time: tap to mark a card, tap again to turn it over. You get up to the number + 1 guesses (∞ = no limit), and can stop after the first.',
      'Your own agent: keep going. A bystander or the other team’s agent ends your turn. The assassin loses the game on the spot.',
    ],
    tips: [
      'Co-op mode (2+ players): two sides, each with its own key (9 agents and 3 assassins on each; 15 agents in all). One side clues from its key and the other side guesses, as long as they’re right. Find all 15 within 9 clues.',
      'In co-op a bystander is marked with the colour of the key it came from; it can still be an agent on the other side’s key.',
      'Teammates’ marks show as their initials on the cards, so you can talk it over before turning one.',
      'People who join mid-game go onto the smaller team; a rematch keeps the teams and passes the clue-giver role on.',
    ],
  },

  cornerstone: {
    goal: 'Get as many of your 21 pieces onto the board as you can: fewest squares left in hand wins.',
    steps: [
      'Every colour has the same 21 pieces: all the shapes made of 1 to 5 squares. Colours take turns placing one piece.',
      'A colour’s first piece must cover its start square (a corner of the big board).',
      'After that, each new piece must touch a piece of the same colour corner to corner — and never along a side. Other colours can touch it any way.',
      'A colour with no piece that fits is out. The game ends when nobody can place a piece.',
    ],
    tips: [
      'Pick a piece from your tray, then turn it (R, or right-click) and flip it (F) before placing. On a phone, tap the board to move the piece there, then tap Place.',
      'Faint dots mark the squares your colour can grow from. Pieces that don’t fit anywhere are dimmed.',
      'Scoring: −1 for each square still in hand. Placing all 21 pieces gives +15, or +20 if the last one was the single square.',
      'With 2 players the host picks two colours each on the big board, or one colour each on a small 14×14 board. With 3 players the 4th colour is played in turn by everyone (it scores for nobody) or left out.',
      'Block your rivals’ corners and keep your own paths open; play big pieces early.',
    ],
  },

  literature: {
    goal: 'Win five of the nine sets for your team.',
    steps: [
      'Two teams, sitting in alternate seats. The deck is 54 cards with both jokers, and all of it is dealt.',
      'There are nine sets of six: in each suit a low set (2–7) and a high set (9–A), plus the four 8s with the two jokers.',
      'On your turn, ask a player on the other team for one card. You must hold a card of its set, and you can’t ask for a card you hold.',
      'If they have it, it’s yours and you ask again. If not, it’s their turn.',
      'Or, on your turn, claim a set: say which of your team holds each of its six cards. Get them all right and your team wins the set. Get any wrong and the other team wins it — or, if the host picked “Null set”, nobody does.',
      'Either way the six cards leave the game, and the team that won the set picks who goes next (after a null set, the other team picks).',
    ],
    tips: [
      'Don’t tell anyone what you hold, not even your teammates: listen to the asks and remember who must have what.',
      'A player with no cards can’t ask, claim or be asked: the turn goes to a teammate. If a whole team runs out, the other team claims the rest.',
      'With null sets the teams can tie: more sets wins, and a tie is a draw.',
      'Best with 6 (3 a side) or 8 (4 a side). With an odd number one team has an extra player, and each team still gets 27 cards.',
    ],
  },

  rummy: {
    goal: 'Be the first to get rid of all your cards by laying them down in sets and runs.',
    steps: [
      'Each player gets 10 cards (2 players), 7 (3–4 players) or 6 (5–6 players). One card starts the discard pile.',
      'Start your turn by drawing: the top card of the stock, or the top card of the discard pile.',
      'Then you may lay down melds: a set is 3 or 4 cards of the same rank; a run is 3 or more cards in a row of the same suit (A-2-3 and Q-K-A both count, but K-A-2 doesn’t).',
      'You may also lay off cards onto any meld on the table, yours or anyone’s — select the cards, then tap the meld.',
      'End your turn by discarding one card. You can’t throw back the card you just took from the discard pile.',
      'Empty your hand — by melding everything, or with your last discard — to win.',
    ],
    tips: [
      'Select cards in your hand to see what you can do: Lay down meld lights up for a valid set or run, and melds you can add to glow.',
      'If the stock runs out, the discard pile (except its top card) is shuffled into a new stock — twice at most. The next time it runs out (or there’s nothing left to draw), the hand ends and the fewest points left wins.',
      'Points left in hand at the end: aces 1, number cards their value, J/Q/K 10.',
      'Use Sort by rank / suit to arrange your hand.',
    ],
  },

  president: {
    goal: 'Get rid of your cards first to become President — also known as “Asshole” or “Scum”.',
    steps: [
      'The whole deck is dealt. Cards rank 3 (lowest) up to K, A, and 2 (highest); suits don’t matter.',
      'The leader plays one card, a pair, three or four of a kind. Round the table, each player must play the same number of cards of a higher rank — or pass.',
      'Once you pass, you sit out the rest of that trick. When everyone else has passed, whoever played last wins the trick and leads the next one.',
      'Play until only one player has cards left. Finishing order gives the roles: President, Vice-President, Citizens, Vice-Scum and Scum.',
      'From round 2 the Scum hands their 2 best cards to the President, who gives back any 2; the Vice-Scum and Vice-President swap 1 the same way. The Scum leads.',
    ],
    tips: [
      'Points each round: the President gets one less than the number of players, down to 0 for the Scum. Most points after the last round wins.',
      'Round 1 is led by whoever holds the 3♣. With 3 players only the President and Scum swap, 1 card each.',
      'Tap cards of one rank to select them; cards you can’t beat the table with are dimmed.',
      'Option: number of rounds (1, 3 or 5).',
      'Option “2s clear the pile” (off by default): playing a 2 — or a set of 2s matching the count — ends the trick at once and you lead again.',
      'Option “Four of a kind is a bomb” (off by default): four of a kind can be played on anything, even as a reply to a single or a 2, and ends the trick at once; you lead again.',
    ],
  },

  poker: {
    goal: 'Win all the chips (Texas Hold’em — just for fun, no real money). Run out of chips and you’re out.',
    steps: [
      'Each hand, the two players after the dealer button post the small and big blinds. Everyone gets two private cards.',
      'Betting goes round the table: fold, check (if there’s nothing to call), call, bet or raise, or go all in.',
      'Then three shared cards are dealt (the flop) and there’s another round of betting; then a fourth card (the turn), betting; and a fifth (the river), betting.',
      'If everyone else folds, you win the pot. Otherwise it’s a showdown: the best five-card hand from your two cards plus the five on the table wins.',
      'At the showdown the last player to bet or raise on the river shows first (if nobody did, the first player left of the dealer). Going round, you only show if your hand beats or ties the best one shown so far in a pot you’re in — otherwise your cards are mucked automatically and nobody sees them.',
      'Hands, best first: straight flush, four of a kind, full house, flush, straight, three of a kind, two pair, pair, high card. A-2-3-4-5 counts as a straight.',
    ],
    tips: [
      'A raise must be at least as big as the last bet or raise in that round (at least the big blind).',
      'Going all in for less than the bet still lets you win what you matched: the extra goes in a side pot for the others.',
      'Split pots are shared evenly; an odd chip goes to the first winner left of the dealer.',
      'Two players: the dealer posts the small blind and acts first before the flop.',
      'When someone is knocked out, the big blind still moves on one player (dead-button rule): the dealer button can sit on an empty seat, and sometimes no small blind is posted. Nobody skips the big blind or pays it twice in a row.',
      'Options: starting chips, and how often the blinds double. Press Next hand to skip the pause between hands.',
    ],
  },

  fourinarow: {
    goal: 'Be the first to line up four of your discs in a row — across, down or diagonally.',
    steps: [
      'Take turns dropping one disc into a column. It falls to the lowest empty space.',
      'Block your opponent when they have three in a row.',
      'If the board fills up with no four in a row, it’s a draw.',
    ],
    tips: ['On a phone: tap a column once to preview, tap again to drop.'],
  },

  tictactoe: {
    goal: 'Get three of your marks in a row — across, down or diagonally.',
    steps: [
      'Take turns placing your ✕ or ◯ in an empty square.',
      'If all nine squares fill up with no line of three, it’s a draw.',
    ],
    tips: ['The starting player swaps every time you press Play again.'],
  },

  dots: {
    goal: 'Claim the most boxes.',
    steps: [
      'Take turns drawing one line between two neighbouring dots.',
      'If your line completes the fourth side of a box, the box is yours — and you take another turn.',
      'When every line is drawn, the player with the most boxes wins.',
    ],
    tips: [
      'Avoid drawing the third side of a box — your opponent will take it.',
      'A line is drawn as soon as you tap it, so aim carefully on a phone.',
      'Option: board size from 3×3 to 6×6 boxes.',
    ],
  },

  reversi: {
    goal: 'Have the most discs of your colour on the board when the game ends.',
    steps: [
      'Black moves first. On your turn, place a disc so that one or more straight lines of your opponent’s discs are trapped between your new disc and another of yours.',
      'All trapped discs flip to your colour — in every direction at once.',
      'You must flip at least one disc. If you can’t, your turn is skipped automatically.',
      'The game ends when neither player can move.',
    ],
    tips: [
      'The dots show where you can play.',
      'Corners can never be flipped back — they’re worth fighting for.',
    ],
  },

  gomoku: {
    goal: 'Be the first to get five (or more) stones in a row — across, down or diagonally.',
    steps: [
      'Take turns placing one stone on any empty point where the lines cross.',
      'Stones never move or get captured.',
      'If the board fills up with no five in a row, it’s a draw.',
    ],
    tips: [
      'Watch for an open row of three or four — block it before it’s too late.',
      'On a phone: tap a point once to preview, tap again to place.',
      'Option: 15×15 or a bigger 19×19 board.',
    ],
  },

  ludo: {
    goal: 'Be the first to get all your tokens round the board and into home, the triangle in the middle.',
    steps: [
      'On your turn, roll the die. You need a 6 to bring a token out of your yard onto your start square.',
      'Then pick one of your glowing tokens to move that many squares clockwise round the board. If only one move is possible it’s made for you.',
      'Land on an opponent’s token and it goes back to their yard — except on the safe squares (the coloured start squares and the stars).',
      'After a full lap, a token turns into your coloured home column. It needs the exact number to reach home.',
      'Rolling a 6, capturing a token or getting one home gives you another roll. Three 6s in a row ends your turn.',
    ],
    tips: [
      'Your yard is always at the bottom left. Hover or focus a token to see where it would land.',
      'Your own tokens can share a square; there are no blockades.',
      'Option: 4 tokens each (classic) or 2 for a quicker game.',
    ],
  },

  mancala: {
    goal: 'Collect the most seeds in your store (the big pit on your right).',
    steps: [
      'Your six pits are the bottom row. On your turn, pick one of your pits that has seeds.',
      'All its seeds are sown one by one into the next pits, going anticlockwise — including your own store but skipping your opponent’s.',
      'If your last seed lands in your own store, you take another turn.',
      'If your last seed lands in an empty pit on your side, you capture it plus all the seeds in the pit opposite.',
      'When one side is completely empty, the game ends and the other player keeps the seeds left on their side.',
    ],
    tips: ['Option: 3 to 6 seeds in each pit at the start.'],
  },

  seabattle: {
    goal: 'Sink all five of your opponent’s ships before they sink yours.',
    steps: [
      'Place your fleet: tap a ship, then tap the grid to put it down. Rotate with the button or the R key, or press Randomize. Press Ready when you’re happy.',
      'Once both players are ready, take turns firing one shot at a square in the enemy waters.',
      'A hit shows ✕, a miss shows a dot. When every square of a ship is hit, it sinks and is revealed.',
      'The first player to sink the whole enemy fleet wins.',
    ],
    tips: [
      'The fleet: one ship each of length 5, 4, 3, 3 and 2. Ships can touch but not overlap.',
      'Your opponent can never see your ships until the game is over.',
      'Option “extra shot on hit”: you keep firing as long as you hit.',
    ],
  },

  checkers: {
    goal: 'Capture all of your opponent’s pieces, or leave them with no legal move.',
    steps: [
      'Pieces move one square diagonally forward, on the dark squares only.',
      'Capture by jumping diagonally over an opponent’s piece into the empty square behind it. If you can keep jumping with the same piece, you must continue.',
      'Reach the far side of the board and your piece is crowned a king — kings move and capture backwards too. Being crowned ends your turn.',
      'Tap a piece to see where it can go, then tap the square to move.',
    ],
    tips: [
      'Forced captures (on by default): if you can capture, you must.',
      'Draw rule (on by default): 40 moves in a row with no capture and no ordinary piece moved is a draw.',
    ],
  },

  memory: {
    goal: 'Find the most matching pairs of cards.',
    steps: [
      'All cards start face down. On your turn, flip two cards — everyone sees them.',
      'If they match, the pair is yours and you go again.',
      'If they don’t match, they stay up for a moment, then flip back and the next player takes a turn.',
      'When every pair has been found, the player with the most pairs wins.',
    ],
    tips: [
      'Watch everyone’s turns, not just your own — every card that gets flipped is a clue.',
      'Next up after a miss? Tap a card straight away to skip the wait.',
      'Options: grid size (8 to 24 pairs) and the pictures on the cards.',
    ],
  },

  snakes: {
    goal: 'Be the first to reach square 100.',
    steps: [
      'Everyone starts off the board. On your turn, press Roll (or Space) — the die is rolled for you and your token moves that many squares.',
      'The board snakes back and forth: left to right along the bottom row, then right to left on the next, all the way up to 100.',
      'Land at the foot of a ladder and you climb to its top. Land on a snake’s head and you slide down to its tail.',
      'The first player to reach 100 wins.',
    ],
    tips: [
      'Option “Finish”: any roll that reaches 100 wins, or you need the exact number (too high and you stay put), or the exact number with the extra squares counted back down from 100.',
      'Option “Roll a 6”: rolling a six gives you another turn.',
      'Option “Board”: the classic layout, or a random one. A random board shows a short code — enter it as the board code next time to play the same layout again.',
      'If a player disconnects, their turns are rolled automatically so the game keeps going.',
    ],
  },

  mindmeld: {
    goal: 'Work together until everyone types the same word in the same round.',
    steps: [
      'Round 1: everyone secretly types any word at the same time. Nobody sees the words until everyone is in (or time runs out).',
      'All the words are revealed. If they are all the same word, you melded — you win together!',
      'If not, the next round everyone types a word that connects the words just revealed — the idea that sits between them.',
      'Keep going: the words should get closer each round until they meet.',
      'Every round that doesn’t meld costs one shared life. Run out and the game is lost.',
    ],
    tips: [
      'Case, spacing, punctuation and simple plurals don’t matter: “Ice Creams” matches “ice cream”.',
      'You can’t reuse a word that is already in your chain — find a new one.',
      'You can change your word until everyone has typed one; typing nothing in time counts as a miss.',
      'Option “Play”: everyone in one chain, or in pairs (4+ players; an odd one out makes a trio). Each pair runs its own chain, a pair that melds sits back and watches, and you win when every pair has melded. A missed round costs one life however many pairs missed.',
      'Options: lives (5, 8 or unlimited) and typing time. The host can end the game early with “Give up”.',
      'Late joiners join the chain from the next round.',
    ],
  },

  onascale: {
    goal: 'Score the most points by guessing where things sit between two extremes — and by giving clues others can read.',
    steps: [
      'Each turn one player is the clue-giver. They see a scale with two opposite ends (say Freezing ↔ Scorching) and a secret target from 1 to 10.',
      'The clue-giver types a short clue that should sit at that spot on the scale — e.g. a target of 8 on Freezing ↔ Scorching might be “a sauna”.',
      'Everyone else slides their guess to a number from 1 to 10 and locks it in at the same time. Guesses stay hidden until the reveal.',
      'The target is revealed. Exact guesses score 3, one off scores 2, two off scores 1.',
      'The clue-giver scores the guessers’ average, rounded. Most points after everyone has given their clues wins.',
    ],
    tips: [
      'No numbers in clues — describe, don’t count.',
      'You can change your guess until everyone has locked in or time runs out. No guess in time scores 0.',
      'Option “Clues each”: how many times everyone takes a turn as clue-giver. Clue and guess timers set how long each step lasts.',
      'Players who join mid-game guess from the next turn and get one clue turn of their own at the end.',
    ],
  },

  chess: {
    goal: 'Checkmate the other king: put it in check with no way out.',
    steps: [
      'White moves first. Click one of your pieces to see its moves (dots), then click a dot — or just drag the piece there.',
      'Pieces move in the usual ways; you can never leave your own king in check.',
      'Castling: move your king two squares towards a rook (neither may have moved, the squares between must be empty, and the king may not be in, pass through, or land in check).',
      'En passant: a pawn that just moved two squares past one of your pawns can be taken as if it had moved one — only on the very next move.',
      'A pawn reaching the far side is promoted: pick a queen, rook, bishop or knight.',
    ],
    tips: [
      'The game is drawn by stalemate (no legal move but not in check), the same position three times, 50 moves each without a capture or pawn move, or when neither side has enough pieces left to mate.',
      'Offer draw sends an offer your opponent can accept or decline; making a move also turns it down. Resign from the bar above the game.',
      'The board is turned around for whoever plays black. The move list (in algebraic notation) folds away under the board on phones.',
      'Option “Turn timer”: if time runs out, a random legal move is played for you.',
    ],
  },

  morris: {
    goal: 'Leave your opponent with only two pieces — or with no move to make.',
    steps: [
      'Placing: take turns putting one of your nine pieces on any empty point.',
      'Three of your pieces in a straight line along the board’s lines is a mill. Forming one lets you take one of your opponent’s pieces off the board.',
      'You can’t take a piece that’s part of a mill, unless every one of their pieces is in a mill.',
      'Moving: once everyone has placed all nine, take turns sliding a piece along a line to the next empty point. Moving out of a mill and back in counts as a new mill.',
      'Flying: when you’re down to three pieces, you may move a piece to any empty point.',
      'You lose when you have only two pieces left, or can’t move on your turn.',
    ],
    tips: [
      'Tap a point to place. To move, tap one of your pieces, then a highlighted point. After a mill, the pieces you can take glow red.',
      'Option “Fly with three pieces”: turn flying off for the strict sliding-only variant.',
      'Option “Draw after 50 turns without a mill”: ends long stalemates as a draw.',
      'Option “Turn timer”: if time runs out, a random legal move (and removal) is made for you.',
    ],
  },

  liarsdice: {
    goal: 'Be the last player with dice left in your cup.',
    steps: [
      'Everyone rolls five dice in secret — you only ever see your own until someone calls.',
      'Starting with the opener, each player raises the bid: “there are at least N dice showing this face on the whole table”.',
      'A raise means more dice, or the same number of a higher face. The picker only offers legal raises.',
      'Instead of raising you can call “Liar!” on the last bid. All cups are lifted and the matching dice counted.',
      'If the bid was true, the caller loses a die; if it was a bluff, the bidder does. The loser opens the next round with fresh dice.',
      'Lose your last die and you’re out. The last player with dice wins.',
    ],
    tips: [
      'Your own dice are a clue: count what you hold, and guess the rest — on average a sixth of the other dice show any face (a third when ones are wild).',
      'Option “Ones wild” (on by default): 1s count towards every face. You can’t open on ones; you can switch to ones by halving the number (rounded up), and switch back by bidding more than double.',
      'Option “Spot on”: instead of raising, claim the last bid is exactly right. Right, and you win back a lost die (up to five); wrong, and you lose one.',
      'Press “Next round” after the reveal to move on sooner — the round also starts by itself after a few seconds.',
      'With the turn timer on, a player who runs out of time makes the smallest raise, or calls “Liar!” if that raise looks unlikely.',
    ],
  },

  crazyeights: {
    goal: 'Be the first to get rid of every card in your hand.',
    steps: [
      'Everyone gets 7 cards (5 each with three or more players). One card is turned up to start the discard pile.',
      'On your turn, play a card that matches the top card’s suit or rank — tap a playable card to play it.',
      '8s are wild: play one on anything and name the suit the next player must follow.',
      'Can’t play (or don’t want to)? Draw from the stock. When the stock runs out, the discard pile is shuffled into a new one.',
      'The first player to play their last card wins the round.',
    ],
    tips: [
      'Option “Drawing”: “Draw until you can play” — keep drawing one card at a time until you can play; “Draw one” — draw a single card, then play or pass.',
      'Option “Game length”: one round, or play rounds until someone reaches 100 points. The round winner scores the cards left in everyone else’s hand: 8 = 50, K/Q/J/10 = 10, ace = 1, others their number.',
      'Hang on to your 8s — they get you out of trouble, but they cost 50 if you’re caught holding one.',
      'If every card is in someone’s hand and nobody can play, the round is blocked and the lowest hand wins it.',
      'With the turn timer on, a player who runs out of time plays a matching card (saving 8s for last) or draws.',
    ],
  },

  nightfall: {
    goal: 'Village: find and banish every Shade. Shades: thin the village until you match their numbers. Trickster: get yourself banished.',
    steps: [
      'Everyone gets a secret role card — tap it to peek. Shades learn who their fellow Shades are.',
      'Night: the Shades secretly agree on one player to take (a majority of the living Shades must pick the same person; they can whisper privately). The Stargazer reads one player to learn if they are a Shade. The Warden shields one player from the Shades.',
      'Day: the village learns who (if anyone) was taken. Discuss in the room chat until the timer runs out, or until every living player is ready.',
      'Vote: each living player votes to banish someone, or to spare everyone. The single most-voted player is banished; a tie (or "spare" winning) banishes nobody.',
      'The village wins when no Shades remain. The Shades win once they are as many as everyone else still alive.',
    ],
    tips: [
      'Role counts scale with the number of players: 1 Shade for 5–6 players, 2 for 7–9, 3 for 10–12. The lobby shows the exact line-up.',
      'Options: Stargazer, Warden and Trickster (6+ players) can each be turned on or off. The Warden can’t shield the same player two nights in a row; the Stargazer sees the Trickster as harmless.',
      '“Reveal roles of the fallen”: when on, a player’s role is shown when they are taken or banished.',
      'Night, discussion and vote timers are lobby options; the host can skip the role reveal, the discussion and the verdict.',
      'The fallen see nothing new — no peeking at night choices. Please don’t give hints in the chat!',
      'People who join mid-game watch until the next game.',
    ],
  },
  bingo: {
    goal: 'Be the first to complete the winning pattern on your card and call Bingo!',
    steps: [
      'Everyone gets their own unique 5×5 card: B 1–15, I 16–30, N 31–45, G 46–60, O 61–75, with a free star in the middle.',
      'Balls are drawn one at a time. The newest ball drops in at the top; the board shows every number called so far.',
      'Tap a number on your card to daub it once it has been called (tap again to un-daub).',
      'When your daubs complete the pattern, press BINGO! The server checks your card — a good claim wins.',
      'Anyone else who completes the pattern on the same ball has a few seconds to claim too, and shares the win.',
    ],
    tips: [
      'A false Bingo locks you out of calling for a few seconds — check your daubs first.',
      'Option “To win”: any full row, column or diagonal; the four corners; or the full house (every square).',
      'Option “Cards each”: play 1, 2 or 3 cards at once.',
      'Option “Caller”: balls are called automatically every 4, 6 or 8 seconds, or the host calls each ball with a button.',
      'Option “Auto-daub”: called numbers are daubed for you — you only need to shout Bingo.',
      'Late arrivals get a fresh card and can join straight in.',
    ],
  },

  fakeout: {
    goal: 'Score the most points by spotting the true answer — and fooling your friends with your fakes.',
    steps: [
      'Each round shows a surprising (but true!) fact with a word missing.',
      'Everyone secretly writes a fake answer that sounds believable. If it’s too close to the real answer you’ll be asked to try another.',
      'All the fakes and the real answer are shuffled together. Pick the one you think is true — you can’t pick your own.',
      'The reveal shows who picked what and who wrote each fake, saving the truth for last.',
    ],
    tips: [
      'Scoring: +2 for picking the truth, +1 for every player who picked your fake.',
      'If two people write the same fake, it shows once and both writers score from it.',
      'You can change your fake or your pick until everyone is done. Not writing in time means you just pick this round.',
      'Options: number of rounds, writing time and picking time. The host can cut a timer short.',
      'People who join mid-game play from the next round.',
    ],
  },

  tierclash: {
    goal: 'Score the most points by ranking things the way the rest of the group does.',
    steps: [
      'Each round shows a category with 8 items, like “Breakfast foods”.',
      'In secret, sort every item into a tier from S (the best) down to D (the worst). Tap an item, then tap a tier — or drag it on a computer.',
      'Press Lock in when you’re happy. The round ends when everyone has locked in or the timer runs out.',
      'The reveal shows the group’s average tier list and everyone’s own list side by side.',
    ],
    tips: [
      'Scoring, per item: 3 points if your tier matches the average of everyone else, 2 if you’re about one tier off, 1 if about two tiers off, 0 beyond that.',
      'Hottest take: the single item furthest from what everyone else thought (at least two tiers off) earns its owner a 🔥 badge. Badges are just for bragging.',
      'If time runs out, items you didn’t place count as B. If you placed nothing, you sit the round out.',
      'Options: number of rounds and ranking time. The host can end the timer early.',
      'People who join mid-game play from the next round.',
    ],
  },

  hearts: {
    goal: 'Take as few points as possible — the lowest score when someone reaches the target wins.',
    steps: [
      'Each hand starts with a pass: pick 3 cards to give away. The direction rotates left, right, across, then a hold hand with no pass (3 players: left, right, hold). Nobody sees the cards move until everyone has chosen.',
      'Whoever holds the 2♣ leads it. Going round, everyone plays one card — you must follow the suit led if you can.',
      'The highest card of the suit led takes the trick and leads the next one. Tap a card to pick it, then tap it again (or press Play).',
      'You can’t lead a heart until one has been played on an earlier trick (hearts are “broken”), unless you only have hearts left. No hearts or Q♠ on the very first trick unless you have nothing else.',
      'When the cards run out, each heart you took scores 1 point and the Q♠ scores 13.',
    ],
    tips: [
      'Shoot the moon: take every heart and the Q♠ (all 26 points) and you score 0 while everyone else gets 26.',
      'With 3 players the 2♦ is taken out so everyone gets 17 cards.',
      'Option “Play to”: the game ends when someone reaches 50 or 100 points.',
      'Turn timer (optional): when it runs out you pass your 3 highest cards, or play your lowest legal card.',
    ],
  },

  blackjack: {
    goal: 'Finish with the most chips — beat the dealer by getting closer to 21 without going over.',
    steps: [
      'Everyone starts with 1,000 chips (play chips only). Each hand starts with a betting round: tap the chips to build your bet and press Bet. Everyone bets at the same time; anyone who hasn’t bet when the timer runs out bets the minimum (10).',
      'You and the dealer get two cards; one of the dealer’s cards stays face down. Number cards count their value, J/Q/K count 10, an ace counts 1 or 11.',
      'In seat order, play your hand: Hit for another card, Stand to stop, Double to double your bet and take exactly one more card, or Split a pair into two hands (once per hand; split aces get one card each).',
      'Go over 21 and you bust — you lose your bet straight away. Then the dealer turns over the hidden card and draws until reaching 17 or more.',
      'Beat the dealer (or the dealer busts) and you win your bet back plus the same again. A tie is a push — you get your bet back. A blackjack (an ace and a ten-card as your first two cards) pays 3 to 2.',
    ],
    tips: [
      'If the dealer shows an ace or a ten-card, they check for blackjack first — if they have it, the hand ends at once.',
      'A broke player sits out the remaining hands. The game also ends early when everyone is broke.',
      'Option “Hands”: how many hands the game lasts (5, 10 or 20).',
      'Option “Decks in the shoe”: 1, 4 or 6 decks; the shoe is reshuffled when it runs low.',
      'Option “Dealer on soft 17”: whether the dealer stands or hits on a soft 17 (17 counting an ace as 11).',
      'Turn timer (optional): when it runs out on your turn, you stand.',
    ],
  },

  backgammon: {
    goal: 'Be the first to move all fifteen of your checkers into your home board and bear them off.',
    steps: [
      'To start, each player rolls one die — the higher die goes first and plays both numbers (ties roll again).',
      'On your turn press Roll. Each die moves one checker that many points, always towards your home board (bottom right). Doubles are played four times.',
      'Tap a checker to see where it can go, then tap a highlighted point. A point holding two or more of your opponent’s checkers is blocked.',
      'Land on a single opposing checker (a blot) to hit it: it goes to the bar and must re-enter in your home board before that player can move anything else.',
      'You must use both dice if you can. If only one can be played, you must play the larger one when possible.',
      'Once all your checkers are home, bear them off: a die takes off a checker from that point, and a higher die may take one from your highest point.',
      'Undo takes back moves until you press Done to end your turn.',
    ],
    tips: [
      'Winning while your opponent has borne off nothing is a gammon (2 points); if they still have a checker on the bar or in your home board it’s a backgammon (3 points).',
      'Keep your checkers in pairs to avoid being hit, and build a wall of blocked points in front of your opponent’s back checkers.',
      'The pip counts above the board show how far each side still has to go.',
      'Turn timer (optional): when time runs out, the dice are rolled and a random legal move is played for you.',
    ],
  },

  yacht: {
    goal: 'Score the most points by filling all thirteen boxes of your scorecard with the best dice you can.',
    steps: [
      'On your turn press Roll (or Space) to throw five dice. You get up to three rolls.',
      'Between rolls, tap dice to hold them — held dice stay put and the rest are thrown again.',
      'After any roll, tap a highlighted box in your column of the scorecard to score the dice there. Each box can only be used once, so sometimes you have to take a zero.',
      'Ones to Sixes score the total of that number. Three / Four of a kind score the total of all dice. Full house (three of one number and two of another) is 25, a small straight (four in a row) 30, a large straight (five in a row) 40, and five of a kind — a Yacht — is 50. Chance scores the total of any dice.',
      'After thirteen rounds every box is filled and the highest total wins.',
    ],
    tips: [
      'Score 63 or more in Ones to Sixes (three of each number) for a 35-point bonus — the row under Sixes tracks your progress.',
      'Keep Chance for a bad turn, and give up Ones or Yacht when you need to take a zero.',
      'Play solo to chase a high score, or with up to six players.',
      'Turn timer (optional): when time runs out, the dice are rolled if you haven’t, and the best open box is scored for you.',
    ],
  },

  letterdash: {
    goal: 'Score the most points by writing answers nobody else thought of.',
    steps: [
      'Each round draws a letter and shows eight categories, like “Something in a kitchen”.',
      'Write one answer per category that starts with the letter, before the clock runs out. Press Done when you’re finished — the round ends early once everyone is done.',
      'Then every answer is revealed, category by category. Tap 👎 on answers you don’t accept: if a majority of the other players vote against one, it’s thrown out.',
      'Every unique, valid answer scores 1 point. If two or more players wrote the same thing, those answers score nothing.',
      'After the last round, the highest total wins.',
    ],
    tips: [
      'A leading “the”, “a” or “an” is ignored for the letter check (“The Hague” counts for H and for T).',
      'Matching ignores capitals, punctuation, spaces and a simple plural — “Pancake” and “pancakes” cancel out.',
      'Options: time to write (60, 90 or 120 s), number of rounds, letters (skip Q, U, V, X, Y and Z, or use the whole alphabet) and an alliteration bonus — an answer whose words all start with the letter scores 2.',
      'Joining mid-game? You play from the next round.',
    ],
  },
  emojiriddle: {
    goal: 'Guess secret phrases from emoji clues — and write clues good enough that your friends guess yours.',
    steps: [
      'Players take turns as the describer. The describer gets a secret phrase (a saying, an everyday thing, a place, a job…) and its category is shown to everyone.',
      'The describer builds a clue by tapping emojis from the palette — no letters allowed. Everyone sees the clue change live.',
      'Everyone else types guesses. Capitals, punctuation, “a/an/the” and small typos don’t matter.',
      'The first correct guess scores 10, then 7, 5, 4 and 3 for everyone after. The describer scores 5 when the first player gets it and 2 more for each further correct guess.',
      'The turn ends when everyone has guessed or the time runs out. After everyone has described, the highest score wins.',
    ],
    tips: [
      'Hints: part-way through the turn the word lengths appear, and later the first letter of every word.',
      'Describers: use the ␣ gap (Symbols tab) to separate words, and “New phrase” once per turn if yours is too hard.',
      'If your guess is nearly right you’ll get a private “close!” note.',
      'Options: time per turn (60, 90 or 120 s), how many times everyone describes, and which kind of phrases to use.',
      'Joining mid-game? You play from the next turn.',
    ],
  },

  trails: {
    goal: 'Be the last rider still moving — win enough rounds to take the match.',
    steps: [
      'Everyone rides a light cycle that never stops and leaves a solid wall of light in their colour behind it.',
      'Turn left, right, up or down — but never straight back the way you came.',
      'Hit the arena edge or any trail (yours included) and you’re out for the round. Two riders driving into the same spot both go out.',
      'The last rider moving wins the round. A short countdown starts the next one, on a clean arena.',
    ],
    tips: [
      'Keyboard: arrow keys or WASD. Phone: swipe on the arena (keep your finger down and swipe again to turn again), or use the on-screen pad.',
      'Turns are queued, so a quick double tap makes a tight U-turn around a wall.',
      'During the countdown an arrow shows which way everyone is heading; your own rider is circled.',
      'Out of the round? You watch the rest of it. Joining a match that’s already going? You ride from the next round.',
      'Option “Rounds to win”: a single round, or first to 3 or 5. Option “Speed”: how fast the cycles move.',
    ],
  },

  blastzone: {
    goal: 'Be the last one standing in the arena — win enough rounds to take the match.',
    steps: [
      'Walk the grid between solid pillars and wooden crates. Drop a bomb where you stand; it goes off after about two seconds.',
      'The blast shoots out in a cross. It stops at pillars, breaks the first crate in each direction, and sets off any bomb it reaches — chain reactions!',
      'Anyone caught in the flames is out for the round, you included. You can step off your own bomb, but nobody can walk through a bomb.',
      'Broken crates sometimes leave a power-up: 💣 one more bomb at a time, 🔥 a longer blast, 👟 faster feet. Walk over it to collect it.',
      'The last player standing wins the round. If the time limit runs out, the arena walls close in from the edges until someone is left.',
    ],
    tips: [
      'Keyboard: arrow keys or WASD to move (hold to keep walking), Space, Enter or X to drop a bomb. Phone: the pad and the bomb button.',
      'Drop a bomb, then step around a corner — a pillar shields you from the blast.',
      'Flames burn up power-ups lying on the floor, so grab them quickly.',
      'Out of the round? You watch the rest of it. Joining a match that’s already going? You play from the next round.',
      'Option “Rounds to win”: a single round, or first to 3 or 5. Option “Arena closes in after”: how long a round runs before the walls start closing.',
    ],
  },
};
