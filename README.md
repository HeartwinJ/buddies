# Buddies

Little multiplayer games for friends. No accounts: create a room, share the link, pick a game, play.

## Develop

```bash
npm install
npm run dev        # server on :3000, Vite UI on http://localhost:5173
npm run typecheck
node scripts/smoke.mjs   # end-to-end test against a running server (:3000)
```

## Deploy (Docker + Cloudflare Tunnel)

1. In Cloudflare Zero Trust create a tunnel, copy its token.
2. Add a public hostname for the tunnel pointing to `http://app:3000`.
3. `cp .env.example .env` and paste the token.
4. `docker compose up -d --build`

Jigsaw progress is saved under `./data`.

## Adding a game

1. `shared/games/<id>.ts` — implement `GameModule` (see `shared/games/types.ts`, `tictactoe.ts` as the reference).
2. Register it in `shared/games/registry.ts`.
3. `client/src/games/<Name>.tsx` — React component receiving `GameProps`; register in `client/src/games/index.ts`.

See `PLAN.md` for the roadmap.
