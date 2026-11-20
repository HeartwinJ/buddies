# Buddies

Little multiplayer games for friends. No accounts: create a room, share the link, pick a game, play.

## Develop

```bash
npm install
npm run dev        # server on :3000, Vite UI on http://localhost:5173
npm run typecheck
npm test                               # everything below (after npm run build)
node scripts/smoke.mjs                 # end-to-end room/game test against a running server (:3000)
node scripts/test-jigsaw.mjs           # jigsaw end-to-end test (starts its own server on :3101)
npx tsx scripts/test-<game>.ts         # rules tests: fourinarow gomoku dots reversi mancala seabattle checkers
```

CI (GitHub Actions) runs typecheck, build, `npm test` and a Docker build + container smoke test on every push to `main` and on pull requests.

## Deploy (Docker + Cloudflare Tunnel)

1. In Cloudflare Zero Trust create a tunnel, copy its token.
2. Add a public hostname for the tunnel pointing to `http://app:3000`.
3. `cp .env.example .env` and paste the token.
4. `docker compose up -d --build`

Jigsaw progress and images are stored in the `buddies-data` Docker volume (`./data` when running locally).

## Adding a game

1. `shared/games/<id>.ts` — implement `GameModule` (see `shared/games/types.ts`, `tictactoe.ts` as the reference).
2. Register it in `shared/games/registry.ts` (array order = lobby order).
3. Add its instructions to `client/src/games/howto.ts` (a test fails without them).
4. `client/src/games/<Name>.tsx` — React component receiving `GameProps`, styles in `client/src/games/<id>.css`; register in `client/src/games/index.ts`.
5. Optional: `fullBleed` / `LobbyExtras` statics on the component, an async prepare step in `server/src/hooks.ts`, `meta.persistent` for snapshot-to-disk.

See `PLAN.md` for the roadmap.
