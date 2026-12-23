# Buddies

Little multiplayer games for friends, self-hosted. No accounts and no sign-up: create a room, share the link, pick a game, play. It works on laptops and phones.

![A room lobby with four players, picking a game](docs/lobby.png)

## Games

44 games in five groups. The lobby can filter to the games that fit everyone in the room.

| Group | Games |
|---|---|
| **Party** | Jigsaw (co-op, your own photo or a random one) · Sudoku (co-op or race) · Draw & Guess · Short Fuse (name-it category game) · Codewords · Odd One Out · Quick Quiz · Find Match · Mind Meld · On a Scale · Letter Dash · Emoji Riddles · Fake Out · Tier Clash · Shade (hidden roles, 5–12) · Bingo |
| **Arcade** | Light Trails · Blast Zone |
| **Board & dice** | Ludo · Old Quarter (property trading) · Cornerstone · Snakes and Ladders · Yacht · Liar's Dice |
| **Cards** | Go Fish · 8s & jokers (Literature) · Rummy · President · Poker · Crazy Eights · Hearts · Blackjack · Memory |
| **Two-player classics** | Chess · Checkers · Backgammon · Four in a Row · Tic-tac-toe · Dots and Boxes · Reversi · Gomoku · Mancala · Nine Men's Morris · Sea Battle |

Every game has a built-in "How to play" sheet. Rooms keep a running score across rematches. Anyone who joins mid-game watches as a spectator.

## Running a room

Whoever creates a room is its host, and can make others co-hosts from the ⋯ menu next to their name in the People tab.

| | Host | Co-host |
|---|---|---|
| Pick, set up, start and end games, and use the host's controls inside them | ✓ | ✓ |
| Remove people, block them, or mute their chat | everyone | members only |
| Room settings: lock the room, limit chat to hosts, unblock people, close the room | ✓ | ✓ |
| Add or remove co-hosts, hand the room to a new host | ✓ | |

- **Remove** lets the person rejoin with the link. **Remove and block** keeps them out until they're unblocked. There are no accounts, so a block follows the browser: clearing its data or using another one gets around it.
- **Locking** keeps new people out. Those who were in the room when it was locked can still come back.
- A host who loses their connection keeps the role for 60 s. After that, or as soon as the host leaves, a co-host takes over, or else whoever has been in the room longest.
- The host can also take the role from, or block, a co-host who is no longer in the room (in Room settings).
- A chat mute also hides the person's joined, left and rename lines, so nicknames can't be used to write.
- **Closing** a room ends it for everyone and deletes its saved game.

## How it works

```
Client ──socket.io──▶ RoomManager ──▶ Room { code, players, host, chat, game }
                                              │
                                              ▼
                                   GameModule (shared/games/<id>.ts)
                                   setup · action · view · result
```

- **The server is authoritative.** Clients send intents. The server checks them against the game's rules module and sends each player only what they're allowed to see (`view`), so hidden hands and roles stay hidden.
- **Identity** is a random secret token plus a nickname in `localStorage`. A player's public id is a hash of their token. There are no accounts or passwords.
- **Roles** are one host plus any number of co-hosts, checked on the server (`shared/roles.ts`). See [Running a room](#running-a-room).
- **Rooms** live in memory. Disconnected players keep their seat for 60 s in the lobby and 5 min during a game. Empty rooms expire after 30 min. Long-running games such as Jigsaw are saved to disk, with the room's roles, blocks and settings, and survive restarts.

```
shared/   protocol types, room roles, the GameModule interface and every game's rules (imported by both sides)
server/   Express + Socket.IO: rooms, sockets, image fetch/upload, snapshots
client/   React 19 + Vite + Mantine: home, lobby, game components
e2e/      Playwright browser tests
scripts/  integration tests and screenshot helpers
```

## Develop

Requires Node 24.

```bash
npm install
npm run dev              # server on :3000, Vite UI on http://localhost:5173
npm run typecheck
npm run test:unit        # Vitest: game rules + server (node) and React components (happy-dom)
npm run coverage         # same, with a coverage report in coverage/ (fails below the thresholds)
npm run build
npm run test:integration # socket smoke test + jigsaw test against the built server
npm run e2e              # Playwright browser tests (desktop + phone) against the built server
npm test                 # unit + integration
```

Unit tests sit next to the code (`*.test.ts(x)`). Browser tests live in `e2e/`. CI (GitHub Actions) runs on every push to `main` and on every pull request. It runs the typecheck, the unit tests with coverage (minimum 98% of lines, statements and functions, and 96% of branches), the build and integration tests, the Playwright suite, and a Docker build with a container smoke test.

### Configuration

| Variable | Default | |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `DATA_DIR` | `./data` | Uploaded/downloaded images and room snapshots |
| `SNAPSHOT_MS` | `30000` | How often persistent rooms are saved |
| `IMAGE_MAX_AGE_MS` | 3 days | When unused jigsaw images are cleaned up |

## UI and theme

The app is dark-only: near-black layered surfaces with one copper accent. The shell (home, top bar, side panel, lobby, game bar, dialogs and toasts) uses [Mantine 9](https://mantine.dev) and Tabler icons.

- Design tokens are CSS variables in `client/src/theme/tokens.css`, mapped onto Mantine in `client/src/theme/theme.ts`. Use the tokens instead of hard-coded colours.
- Game stylesheets can still use the older names (`--surface`, `--primary`, `--muted`, …), which alias the tokens.
- The shared `.btn`/`.card`/`.chip` classes and element styles sit in a `legacy` cascade layer below Mantine's, so they never restyle Mantine components.
- Use `confirmAction()` from `client/src/components/Confirm.tsx` instead of `window.confirm`.

## Adding a game

1. `shared/games/<id>.ts`: implement `GameModule` (see `shared/games/types.ts`, and `tictactoe.ts` as the reference).
2. Register it in `shared/games/registry.ts` under a group (array order = lobby order).
3. Add its instructions to `client/src/games/howto.ts` (a test fails without them), and add a `shared/games/<id>.test.ts` rules test.
4. `client/src/games/<Name>.tsx`: a React component receiving `GameProps`, with styles in `client/src/games/<id>.css`. Register it in `client/src/games/index.ts`. Bigger games get their own folder (see `codewords/` or `lounge/<game>/`).
5. Optional: `fullBleed` / `LobbyExtras` statics on the component, an async prepare step in `server/src/hooks.ts`, or `meta.persistent` to save the game to disk.
6. Add a component test. Coverage must stay above the CI thresholds.

## Deploy (Docker + Cloudflare Tunnel)

`docker-compose.yml` runs the app plus a `cloudflared` tunnel, so you don't need to open any ports.

1. In Cloudflare Zero Trust, create a tunnel and copy its token.
2. Add a public hostname for the tunnel pointing to `http://app:3000`.
3. `cp .env.example .env` and paste the token.
4. `docker compose up -d --build`

Jigsaw images and saved rooms are stored in the `buddies-data` Docker volume. To serve the app on your LAN without a tunnel, uncomment the `ports` block in `docker-compose.yml`. Or run the image on its own: `docker build -t buddies . && docker run -p 3000:3000 buddies`.

To refresh the screenshot above, run `URL=http://localhost:3000 node scripts/screens-readme.mjs` against a running server.

## License

[MIT](LICENSE)
