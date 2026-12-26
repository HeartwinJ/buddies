# Buddies

Little multiplayer games for friends, self-hosted. No sign-up needed: create a room, share the link, pick a game, play. [Accounts](#accounts) and [calls](#calls) with voice and video are optional, and off unless you turn them on. It works on laptops and phones.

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
| Mute people in the call, turn their camera off, or remove them from it | everyone | members only |
| Room settings: lock the room, limit chat to hosts, calls and guest listening on or off, unblock people, close the room | ✓ | ✓ |
| Add or remove co-hosts, hand the room to a new host | ✓ | |

- **Remove** lets the person rejoin with the link. **Remove and block** keeps them out until they're unblocked. A block follows the browser and, if they were signed in, their account. Someone who isn't signed in can get around it with another browser or by clearing this one's data.
- **Locking** keeps new people out. Those who were in the room when it was locked can still come back.
- A host who loses their connection keeps the role for 60 s. After that, or as soon as the host leaves, a co-host takes over, or else whoever has been in the room longest.
- The host can also take the role from, or block, a co-host who is no longer in the room (in Room settings).
- A chat mute also hides the person's joined, left and rename lines, so nicknames can't be used to write.
- **Closing** a room ends it for everyone and deletes its saved game.

## Accounts

Guests can do everything: create rooms, join and play. An account only adds a sign-in that is the same on all your devices, and lets a block follow the person. Being signed in doesn't show to other players (only the server's owner can see who has an account), except that only people with an account can talk and use cameras in [calls](#calls).

Accounts are off until you set `ADMIN_PASSWORD`. Then:

- **The owner** signs in as `ADMIN_USERNAME` with `ADMIN_PASSWORD` and gets an admin page at `/admin`. The password is only changed there, in the server's settings; a restart applies it and signs the owner out everywhere.
- **Everyone else** needs an invite: a link that makes one account and expires after 7 days (or 1–30, your choice). The owner can also open sign-up on the admin page, so that anyone who can reach the site can make an account without an invite, until it's closed again. It's closed by default, and closing it keeps the accounts that were made. There's no email.
- **From a room:** the owner also sees a button next to each guest in the People tab. It asks that person to create an account right there, without leaving the room or the game. The invite works for one day, and is listed with the others on the admin page.
- **Forgotten passwords:** the owner makes a reset link, which works once within 24 hours.
- Invite and reset links have their secret after a `#`. Browsers don't send that part, so it stays out of proxy logs.
- **The admin page** (`/admin`, for the owner only) has these sections:
  - **People:** accounts (online or last seen, rename, reset link, sign out everywhere, disable, delete), invites, and the switch that opens or closes sign-up.
  - **Rooms:** every open or saved room, who's in it and in its call, and whose camera is on. The owner can remove or block someone, end the call, or close the room without joining. All of these also cut the person's sound and video off at Cloudflare. People in the room see that an admin did it. An admin's block also covers other devices of the same account, but the room's other hosts can undo it. The page never shows any video, nor anything from inside a game or the chat: no hands, roles, words or drawings, so the owner can play too.
  - **Usage:** see [What is counted](#what-is-counted).
  - **Activity:** sign-ins, failed sign-ins, account changes and what was done to rooms, with IP addresses. A room is logged by its code, and a guest isn't named.
  - **Server:** version, memory, disk space, connections, and a button that checks the keys for [calls](#calls) with Cloudflare.
- Signing in or out in the middle of a game keeps your seat. Someone who is disabled, deleted or signed out by the owner stays in their room as a guest.

### What is counted

With accounts on, the server counts how much it's used, for the admin page. Without accounts it counts nothing. For every quarter of an hour, it stores:

- for each **account**: its id, the time it spent in rooms and in calls, and for each game the time played and how many were started and finished;
- the same for **all guests together**, in one sum;
- how many times each game was started and finished in all.

It never stores chat, nicknames, IP addresses, who won, or which room someone was in. There is no list of guests or of who played together, but the sums can hint at it: 30 minutes of guests' time in a quarter of an hour means at least two guests, and two accounts with the same game in the same quarter may have played each other. Time counts while a room is open in a browser, and once for each person, however many tabs or devices they use. Being seated in a running game counts as playing, and being in a call counts as a call whether you talk, use a camera or only listen; which of these isn't stored.

Usage older than `USAGE_DAYS` (365 by default, 0 for no age limit) is deleted. Deleting an account deletes its rows; only the amounts stay, added to the guests' sum. If the server crashes, the last minute or so isn't counted.

To count a game once per person, the server remembers which player and account ids it has counted, also of people who have left, until the game ends. For games that are saved to disk, that list is in the room's file; it's never sent to players.

Accounts, the hashes of passwords and links, the activity log and usage are in `accounts.db` in the data directory. Turning accounts off again (an empty `ADMIN_PASSWORD`) keeps that file.

Trouble with that file never stops a game. If it can't be read while the server is running, everyone counts as a guest until it can. If it can't be opened at startup, the server says why and stops; clear `ADMIN_PASSWORD` to run without accounts meanwhile.

## Calls

Rooms can have a call next to the game, for up to 15 people with up to 6 cameras. Calls are off until the server has [accounts](#accounts) and the keys of a [Cloudflare Realtime SFU](https://developers.cloudflare.com/realtime/sfu/) app. Without them there's no trace of calls, and everything else works the same.

- **People with an account** can talk, turn their camera on and see the others'. **Guests** can listen, unless a host turns that off, and never get any video. Signing in during a call lets you do the rest without leaving it.
- Nobody is in a call without joining it. Before you join, you can pick and test your microphone, and choose to join muted. There's a camera preview too.
- **M** mutes and unmutes. With **push to talk** on, hold **T** or the microphone button instead.
- **Your camera** is off until you turn it on (**V**, or the button), and off again after a reload, a longer drop or sleep. When all 6 places are taken, the button says so until one frees up. Your own picture is mirrored for you only.
- Cameras are in the side panel, or in a slim rail when that's collapsed; on phones, in a tray that opens below the call bar and pushes the game down. The lobby has a large grid. There's no video in full screen. Video never covers a game.
- **Hosts and co-hosts** can mute someone, mute everyone, turn someone's camera off, remove someone from the call, and turn calls or guest listening off in Room settings. They can't unmute anyone or turn a camera on. All of these cut the sound or the picture off at Cloudflare, so they don't depend on the other person's browser. The server's owner can also end the call from the [admin page](#accounts).
- After a reload or a short drop you're back in the call by yourself, as muted as before. Joining in a second tab moves the call there.
- Without a connection to the server for more than 20 seconds (or after the computer slept), you're out of the call and your microphone and camera are off. Join again when you want to.

To turn calls on:

1. In the Cloudflare dashboard, go to **Realtime → Serverless SFU**, create an app, and copy its App ID and App Secret.
2. Put them in `.env` as `CF_SFU_APP_ID` and `CF_SFU_APP_SECRET`, next to `ADMIN_PASSWORD`.
3. Optional: **Realtime → TURN Server**, create a key, and set its ID and secret as `CF_TURN_KEY_ID` and `CF_TURN_API_TOKEN`. This helps people on networks that block direct connections.
4. Check the keys with `npm run check:calls` (needs `npm install`, and `npx playwright install chromium` once). It reads `.env` itself, makes a short test call with a test tone and a test picture on your Cloudflare app (a few MB), and prints what worked. It never prints the keys.
5. Restart the server. It logs whether calls are on as it starts.

Stopping the server ends calls at Cloudflare first, which normally takes a moment and 6 seconds at most. If that isn't enough (someone was just connecting, or Cloudflare has trouble), browsers end the call themselves within 20 seconds.

Browsers only allow the microphone and camera over HTTPS or on `localhost`. The bundled Cloudflare Tunnel has HTTPS; a plain `http://` address on your LAN only lets people listen.

### What calls cost

Sound and video go through Cloudflare, which bills by the amount it sends to people beyond a free allowance: $0.05 per GB after the first 1,000 GB a month, at the time of writing ([pricing](https://developers.cloudflare.com/realtime/sfu/pricing/)). What people send to Cloudflare is free.

Every camera is sent in two qualities, 640×360 (at most 600 kbit/s) and 320×180 (at most 150 kbit/s), and people only get the ones on their screen, in the quality their tile needs. Hidden or scrolled-away tiles, a collapsed call section, full screen, a closed phone tray and tabs in the background get none. When someone's network is too slow, voices come first: their video goes down to the small quality. A large picture that arrives badly also becomes small by itself, and is tried again later.

With sound at no more than 32 kbit/s per person talking, the large quality at its limit, and the small one at 250 kbit/s. That's what a viewer has been measured to receive in the app: the picture itself stays under its limit, but the sender's browser adds padding, which Cloudflare passes on. It can also be less (about 160 in another test), so this is the careful estimate:

| | All in the small quality | All in the large quality |
|---|---|---|
| 2 people, both with a camera | 0.25 GB per hour | 0.57 GB per hour |
| 15 people, 6 cameras, everyone watching all of them | 9.5 GB per hour + sound | 22.7 GB per hour + sound |

Which one it is depends on the tile and the screen: next to a game it's mostly the small one, though on a very sharp screen one or two cameras there get the large one. Network overhead adds a little. Sound for 15 people is at most 3 GB per hour, if everyone has a microphone on and talks all the time.

These limits are kept by the browser that sends. Someone with an account who tampers with theirs could send more, and Cloudflare would pass it on at your cost, so invite people you trust, and think twice before leaving sign-up open to the internet. An older browser that can't make two qualities sends one, in between them (at most 300 kbit/s), to everyone. Guests can't send anything.

Names, room codes and accounts are never sent to Cloudflare. Calls aren't recorded.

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
- **Calls** (`server/src/calls/`): browsers send and receive sound and video through Cloudflare's SFU, but only our server talks to its API and holds the secret. The server decides who may publish and whose sound and video each person gets, and closes tracks when someone is muted, removed or gone. Video has connections of its own, so trouble there doesn't touch the voices. Clients never name a Cloudflare session or track. Calls live in memory; the room's call settings are saved with the room.
- **Usage** (`server/src/usage/`): every 5 seconds the server looks at who is in a room, a game or a call, and adds the time since the last look. So there are no sessions that a crash could leave open. It writes the sums to `accounts.db` once a minute; if that fails, games don't notice.
- **Roles** are one host plus any number of co-hosts, checked on the server (`shared/roles.ts`). See [Running a room](#running-a-room).
- **Rooms** live in memory. Disconnected players keep their seat for 60 s in the lobby and 5 min during a game. Empty rooms expire after 30 min. Long-running games such as Jigsaw are saved to disk, with the room's roles, blocks and settings, and survive restarts.
- **Jigsaw photos** come from [Picsum](https://picsum.photos). `server/src/jigsaw-photos.json` rates each one for blank areas and colour, so the more pieces a puzzle has, the more detailed the photos on offer. `node scripts/score-photos.mjs` (needs ImageMagick) rates them again.

```
shared/   protocol types, room roles, the GameModule interface and every game's rules (imported by both sides)
server/   Express + Socket.IO: rooms, sockets, accounts (SQLite), calls, image fetch/upload, snapshots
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
npm run check:calls      # check your Cloudflare keys for calls (makes a real, short call)
```

Only Docker Compose and `check:calls` read `.env` by themselves. To run the app itself with the values in it, load them into the shell first:

```bash
set -a; . ./.env; set +a
npm run dev              # or npm start
```

(A value with a `$`, a `#` or a space in it needs 'single quotes' in `.env`.) The tests never use `.env` or contact Cloudflare: calls are tested against a stand-in that follows its documented API and passes real sound and video between the test browsers.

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
| `USAGE_DAYS` | `365` | How long [usage](#what-is-counted) is kept (0 = no age limit) |
| `CF_SFU_APP_ID`, `CF_SFU_APP_SECRET` | empty | The Cloudflare Realtime SFU app for [calls](#calls). Without both, or without accounts, there are no calls |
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
3. `cp .env.example .env` and paste the token. For [accounts](#accounts), also set `ADMIN_PASSWORD`; for [calls](#calls), the Cloudflare keys too.
4. `docker compose up -d --build`

### Updating

**Back up the data first.** A new version may change `accounts.db`, and an older version refuses to start with the changed file, so without a copy you can't go back. With the app stopped, copy the whole data directory:

```sh
docker compose stop app
docker compose cp app:/app/data ./buddies-backup
git pull && docker compose up -d --build
```

The copy has password hashes and the secret that signs sessions in it, so keep it private. Git and Docker ignore that folder.

To go back, stop the app, put back `accounts.db` from the copy (delete any `accounts.db-wal` and `accounts.db-shm` next to the newer one, and copy those of the backup if it has them), and start the older version.

### Data

Jigsaw images, saved rooms and accounts are stored in the `buddies-data` Docker volume. To serve the app on your LAN without a tunnel, uncomment the `ports` block in `docker-compose.yml`. Or run the image on its own: `docker build -t buddies . && docker run -p 3000:3000 buddies`.

To refresh the screenshot above, run `URL=http://localhost:3000 node scripts/screens-readme.mjs` against a running server.

## License

[MIT](LICENSE)
