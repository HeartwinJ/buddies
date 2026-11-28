# Buddies

Little multiplayer games for friends. No accounts: create a room, share the link, pick a game, play.

## Develop

```bash
npm install
npm run dev        # server on :3000, Vite UI on http://localhost:5173
npm run typecheck
npm run test:unit        # Vitest: game rules + server (node) and React components (happy-dom)
npm run coverage         # same, with a coverage report in coverage/
npm run build
npm run test:integration # socket smoke test + jigsaw test against the built server
npm run e2e              # Playwright browser tests (desktop + phone) against the built server
npm test                 # unit + integration
```

Unit tests sit next to the code (`*.test.ts(x)`); browser tests live in `e2e/`. CI (GitHub Actions) runs typecheck + unit tests with coverage, build + integration tests, the Playwright suite, and a Docker build + container smoke test on every push to `main` and on pull requests.

## UI and theme

The look matches the WatchParty sibling project: dark-only, near-black layered surfaces, one copper accent. The shell (home, top bar, side panel, lobby, game bar, dialogs, toasts) uses [Mantine 9](https://mantine.dev) and Tabler icons. Design tokens are CSS variables in `client/src/theme/tokens.css` and are mapped onto Mantine in `client/src/theme/theme.ts`. Use the tokens instead of hard-coded colours. Game stylesheets can still use the older names (`--surface`, `--primary`, `--muted`, …), which alias the tokens. The shared `.btn`/`.card`/`.chip` classes and element styles sit in a `legacy` cascade layer below Mantine's, so they never restyle Mantine components. Use `confirmAction()` from `client/src/components/Confirm.tsx` instead of `window.confirm`.

## Deploy (Docker + Cloudflare Tunnel)

1. In Cloudflare Zero Trust create a tunnel, copy its token.
2. Add a public hostname for the tunnel pointing to `http://app:3000`.
3. `cp .env.example .env` and paste the token.
4. `docker compose up -d --build`

Jigsaw progress and images are stored in the `buddies-data` Docker volume (`./data` when running locally).

## Adding a game

1. `shared/games/<id>.ts` — implement `GameModule` (see `shared/games/types.ts`, `tictactoe.ts` as the reference).
2. Register it in `shared/games/registry.ts` (array order = lobby order).
3. Add its instructions to `client/src/games/howto.ts` (a test fails without them), and add a `shared/games/<id>.test.ts` rules test.
4. `client/src/games/<Name>.tsx` — React component receiving `GameProps`, styles in `client/src/games/<id>.css`; register in `client/src/games/index.ts`.
5. Optional: `fullBleed` / `LobbyExtras` statics on the component, an async prepare step in `server/src/hooks.ts`, `meta.persistent` for snapshot-to-disk.

See `PLAN.md` for the roadmap.
