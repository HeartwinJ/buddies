# Buddies — plan

A no-account multiplayer game hub for 2+ players.
Flow: **create room → pick game → start**. Share a link like `/r/K7QF`; friends type a nickname and they're in.

## Decisions

| Topic | Decision |
|---|---|
| Hosting | Own server, single Docker Compose stack: `app` + `cloudflared` tunnel |
| Stack | Node + TypeScript + Socket.IO (server), React + Vite + TypeScript (client) |
| Shared logic | `shared/` folder imported by both sides (relative imports, bundled) |
| Authority | Server owns all game state; clients send intents, server validates and broadcasts |
| Identity | Client keeps a random secret token + nickname in `localStorage`; public player id = hash of token |
| Storage | Rooms in memory; jigsaw puzzles snapshotted to `./data` so they survive restarts |
| Devices | Laptop first, phones must work |

## Architecture

```
Client ──socket──▶ RoomManager ──▶ Room { code, players, hostId, chat, game }
                                         │
                                         ▼
                               GameModule (plugin, shared/)
                               - id, name, minPlayers, maxPlayers, options
                               - setup(players, options) → state
                               - onAction(state, playerId, action) → state | error
                               - viewFor(state, playerId) → what that player may see
                               - result(state) → winner/draw | null
```

Room rules: host transfers when host leaves; disconnected players keep their seat for 60s (longer
during a game); empty rooms expire after 30 min (jigsaw rooms longer, and resumable from snapshot).

## Layout

```
shared/      protocol types, game interface, game logic
server/      rooms, sockets, game runner, image fetch/upload, snapshots
client/      React app: home, lobby, game components
Dockerfile   multi-stage: build client + bundle server → slim node image
docker-compose.yml   app + cloudflared (TUNNEL_TOKEN in .env)
```

## Games

**2-player (turn framework: turns, rematch, alternate starter, running room score)**
Tic-tac-toe · Four in a Row · Dots and Boxes · Reversi · Gomoku · Mancala · Sea Battle (hidden info) · Checkers

**Jigsaw (co-op, 1+ players)**
- Random stock image from Lorem Picsum (downloaded + served by our server) or **upload your own photo**
- Seeded procedural piece shapes (bezier tabs) so all clients generate identical pieces
- Canvas 2D, pre-rendered piece bitmaps; shared world, per-player pan/zoom camera
- Server-authoritative: grab lock per group (outlined in player colour), ~20 Hz drag updates with
  client interpolation, server-side snapping + group merging, live named cursors
- Options: piece count (24–1000), rotation, preview ghost, scatter / edges-aside helpers
- Snapshots to `./data` every 30s; timer, completion celebration, per-player stats
- Touch: 1 finger drag/pan, pinch zoom

## Milestones

Status (2026-11-21): milestones 1–5 done, plus CI, full-screen mode, game timers and the party games (Draw & Guess, Odd One Out, Quick Quiz).

1. **Skeleton + deploy** — rooms, lobby, nicknames, reconnect, chat, Docker + cloudflared
2. **Turn framework** — Tic-tac-toe, Four in a Row
3. **Jigsaw** — 3a single-player pieces/pan/zoom · 3b multiplayer locks/cursors/snapping · 3c Picsum + upload, options, persistence
4. **Remaining 2-player games** — Dots and Boxes, Reversi, Gomoku, Mancala, Sea Battle, Checkers
5. **Polish** — mobile pass, sounds, animations, light/dark theme
