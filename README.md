# Buddies

Little multiplayer games for friends, self-hosted. No sign-up needed: create a room, share the link, pick a game, play. [Accounts](#accounts) and [voice calls](#voice-calls) are optional, and off unless you turn them on. It works on laptops and phones.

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
| Mute people in the call, or remove them from it | everyone | members only |
| Room settings: lock the room, limit chat to hosts, calls and guest listening on or off, unblock people, close the room | ✓ | ✓ |
| Add or remove co-hosts, hand the room to a new host | ✓ | |

- **Remove** lets the person rejoin with the link. **Remove and block** keeps them out until they're unblocked. A block follows the browser and, if they were signed in, their account. Someone who isn't signed in can get around it with another browser or by clearing this one's data.
- **Locking** keeps new people out. Those who were in the room when it was locked can still come back.
- A host who loses their connection keeps the role for 60 s. After that, or as soon as the host leaves, a co-host takes over, or else whoever has been in the room longest.
- The host can also take the role from, or block, a co-host who is no longer in the room (in Room settings).
- A chat mute also hides the person's joined, left and rename lines, so nicknames can't be used to write.
- **Closing** a room ends it for everyone and deletes its saved game.

## Accounts

Guests can do everything: create rooms, join and play. An account only adds a sign-in that is the same on all your devices, and lets a block follow the person. Being signed in doesn't show to other players, except that only people with an account can talk in [calls](#voice-calls).

Accounts are off until you set `ADMIN_PASSWORD`. Then:

- **The owner** signs in as `ADMIN_USERNAME` with `ADMIN_PASSWORD` and gets an admin page at `/admin`. The password is only changed there, in the server's settings; a restart applies it and signs the owner out everywhere.
- **Everyone else** needs an invite: a link that makes one account and expires after 7 days (or 1–30, your choice). There's no open sign-up and no email.
- **Forgotten passwords:** the owner makes a reset link, which works once within 24 hours.
- Invite and reset links have their secret after a `#`. Browsers don't send that part, so it stays out of proxy logs.
- **The admin page** lists people (online or last seen, rename, reset link, sign out everywhere, disable, delete) and invites, and has an activity log of sign-ins, failed sign-ins and account changes, with IP addresses.
- Signing in or out in the middle of a game keeps your seat. Someone who is disabled, deleted or signed out by the owner stays in their room as a guest.

Accounts, the hashes of passwords and links, and the activity log are in `accounts.db` in the data directory. Turning accounts off again (an empty `ADMIN_PASSWORD`) keeps that file.

Trouble with that file never stops a game. If it can't be read while the server is running, everyone counts as a guest until it can. If it can't be opened at startup, the server says why and stops; clear `ADMIN_PASSWORD` to run without accounts meanwhile.

## Voice calls

Rooms can have a voice call next to the game, for up to 15 people. Calls are off until the server has [accounts](#accounts) and the keys of a [Cloudflare Realtime SFU](https://developers.cloudflare.com/realtime/sfu/) app. Without them there's no trace of calls, and everything else works the same.

- **People with an account** can talk. **Guests** can listen, unless a host turns that off. Signing in during a call lets you talk without leaving it.
- Nobody is in a call without joining it. Before you join, you can pick and test your microphone, and choose to join muted.
- **M** mutes and unmutes. With **push to talk** on, hold **T** or the microphone button instead.
- **Hosts and co-hosts** can mute someone, mute everyone, remove someone from the call, and turn calls or guest listening off in Room settings. They can't unmute anyone. Muting and removing cut the sound off at Cloudflare, so they don't depend on the other person's browser.
- After a reload or a short drop you're back in the call by yourself, as muted as before. Joining in a second tab moves the call there.
- Without a connection to the server for more than 20 seconds (or after the computer slept), you're out of the call and your microphone is off. Join again when you want to.

To turn calls on:

1. In the Cloudflare dashboard, go to **Realtime → Serverless SFU**, create an app, and copy its App ID and App Secret.
2. Put them in `.env` as `CF_SFU_APP_ID` and `CF_SFU_APP_SECRET`, next to `ADMIN_PASSWORD`.
3. Optional: **Realtime → TURN Server**, create a key, and set its ID and secret as `CF_TURN_KEY_ID` and `CF_TURN_API_TOKEN`. This helps people on networks that block direct connections.
4. Check the keys with `npm run check:calls` (needs `npm install`, and `npx playwright install chromium` once). It reads `.env` itself, makes a short test call with a test tone on your Cloudflare app, and prints what worked. It never prints the keys.
5. Restart the server. It logs whether calls are on as it starts.

Stopping the server ends calls at Cloudflare first, which normally takes a moment and 6 seconds at most. If that isn't enough (someone was just connecting, or Cloudflare has trouble), browsers end the call themselves within 20 seconds.

Browsers only allow the microphone over HTTPS or on `localhost`. The bundled Cloudflare Tunnel has HTTPS; a plain `http://` address on your LAN only lets people listen.

The sound goes through Cloudflare, which bills by the amount sent to listeners beyond its free allowance ([pricing](https://developers.cloudflare.com/realtime/sfu/pricing/)). Names, room codes and accounts are never sent there. Calls aren't recorded.

## How it works

```
Client ──socket.io──▶ RoomManager ──▶ Room { code, players, host, chat, game }
                                              │
                                              ▼
                                   GameModule (shared/games/<id>.ts)
                                   setup · action · view · result
```

- **The server is authoritative.** Clients send intents. The server checks them against the game's rules module and sends each player only what they're allowed to see (`view`), so hidden hands and roles stay hidden.
- **Identity** is a random secret token plus a nickname in `localStorage`. A player's public id is a hash of their token. An account, if someone has one, sits beside that: it belongs to the session cookie and the socket, never to the seat, and other players aren't told about it. `Accounts.accountOf(socket)` in `server/src/accounts/` says which enabled account a live connection is signed in to.
- **Voice calls** (`server/src/calls/`): browsers send and receive sound through Cloudflare's SFU, but only our server talks to its API and holds the secret. The server decides who may publish and whose sound each person gets, and closes tracks when someone is muted, removed or gone. Clients never name a Cloudflare session or track. Calls live in memory; the room's call settings are saved with the room.
- **Roles** are one host plus any number of co-hosts, checked on the server (`shared/roles.ts`). See [Running a room](#running-a-room).
- **Rooms** live in memory. Disconnected players keep their seat for 60 s in the lobby and 5 min during a game. Empty rooms expire after 30 min. Long-running games such as Jigsaw are saved to disk, with the room's roles, blocks and settings, and survive restarts.

```
shared/   protocol types, room roles, the GameModule interface and every game's rules (imported by both sides)
server/   Express + Socket.IO: rooms, sockets, accounts (SQLite), voice calls, image fetch/upload, snapshots
client/   React 19 + Vite + Mantine: home, lobby, game components
e2e/      Playwright browser tests, and a stand-in for Cloudflare's SFU (e2e/sfu/)
scripts/  integration tests, the check for call keys, and screenshot helpers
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
npm run check:calls      # check your Cloudflare keys for voice calls (makes a real, short call)
```

Only Docker Compose and `check:calls` read `.env` by themselves. To run the app itself with the values in it, load them into the shell first:

```bash
set -a; . ./.env; set +a
npm run dev              # or npm start
```

(A value with a `$`, a `#` or a space in it needs 'single quotes' in `.env`.) The tests never use `.env` or contact Cloudflare: calls are tested against a stand-in that follows its documented API and passes real sound between the test browsers.

Unit tests sit next to the code (`*.test.ts(x)`). Browser tests live in `e2e/`. CI (GitHub Actions) runs on every push to `main` and on every pull request. It runs the typecheck, the unit tests with coverage (minimum 98% of lines, statements and functions, and 96% of branches), the build and integration tests, the Playwright suite, and a Docker build with a container smoke test.

### Configuration

| Variable | Default | |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `DATA_DIR` | `./data` | Uploaded/downloaded images, room snapshots and accounts |
| `SNAPSHOT_MS` | `30000` | How often persistent rooms are saved |
| `IMAGE_MAX_AGE_MS` | 3 days | When unused jigsaw images are cleaned up |
| `ADMIN_PASSWORD` | empty | The owner's password. Empty turns accounts and the admin page off |
| `ADMIN_USERNAME` | `admin` | The owner's username |
| `SESSION_SECRET` | made for you | Signs session cookies (16+ characters, better `openssl rand -hex 32`). If empty, a random one is kept in `DATA_DIR/session-secret`, readable only by the server's user. Changing it signs everyone out |
| `ACTIVITY_DAYS` | `365` | How long the activity log is kept (0 = no age limit). Either way it holds the newest 2,000 entries of each kind, so sign-ins can't push out admin actions |
| `CF_SFU_APP_ID`, `CF_SFU_APP_SECRET` | empty | The Cloudflare Realtime SFU app for [voice calls](#voice-calls). Without both, or without accounts, there are no calls |
| `CF_TURN_KEY_ID`, `CF_TURN_API_TOKEN` | empty | A Cloudflare TURN key, so calls also work on networks that block direct connections |
| `TRUST_PROXY` | none | Which proxies may say who the visitor is (`X-Forwarded-For`, `X-Forwarded-Proto`): a number of hops, or addresses as in [Express](https://expressjs.com/en/guide/behind-proxies.html). `docker-compose.yml` sets `uniquelocal` for cloudflared |

Behind a proxy without `TRUST_PROXY`, everyone seems to have the proxy's address, so they share the limits on sign-ins and uploads. The proxy must pass on the `Host` header it was asked for (cloudflared does), or sign-in is refused as coming from another site.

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
3. `cp .env.example .env` and paste the token. For [accounts](#accounts), also set `ADMIN_PASSWORD`; for [voice calls](#voice-calls), the Cloudflare keys too.
4. `docker compose up -d --build`

Jigsaw images, saved rooms and accounts are stored in the `buddies-data` Docker volume. To serve the app on your LAN without a tunnel, uncomment the `ports` block in `docker-compose.yml`. Or run the image on its own: `docker build -t buddies . && docker run -p 3000:3000 buddies`.

To refresh the screenshot above, run `URL=http://localhost:3000 node scripts/screens-readme.mjs` against a running server.

## License

[MIT](LICENSE)
