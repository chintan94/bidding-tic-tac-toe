# AGENTS.md — Bid & Line (`bidding-tic-tac-toe`)

## Infrastructure preference (permanent)

- **Render-first**: Deploy and host this project (and all new experiments) on **Render**, not Vercel. Do not add `@vercel/blob`, `@vercel/analytics`, or other metered Vercel services.
- **Cost target**: $0 out-of-pocket using Render credits. Keep infrastructure lean: a single Render Web Service (`starter`) + 1 GB Persistent Disk (`/var/data`), defined in `render.yaml`.

## Architecture

```mermaid
flowchart LR
  Browser[Browser Client] <-- "WS /ws/rooms + HTTP /api/*" --> Server[server.mjs: Next.js + ws]
  Server <--> Hub[lib/room-hub.mjs\nIn-Memory Rooms + Locks + Presence]
  Server <--> SQLite[(lib/sqlite-store.mjs\nDATA_DIR/game.sqlite WAL)]
```

- `server.mjs`: Custom Node 24 HTTP + WebSocket (`ws`) server wrapping Next.js, serving `/health` and `/ws/rooms` with origin checks, 30s ping/pong heartbeats, and graceful `SIGTERM` WAL checkpoints.
- `lib/room-hub.mjs`: In-memory room cache, per-room serialized mutation locks, WebSocket fan-out, presence tracking, and 24-hour TTL sweeper.
- `lib/sqlite-store.mjs` & `lib/storage.ts`: Built-in `node:sqlite` (`DatabaseSync`, WAL mode) persisting rooms (for restart recovery), `move-queue/*`, `feedback/*`, and `stats/games.json` to `${DATA_DIR}/game.sqlite` (`.data/game.sqlite` locally, `/var/data/game.sqlite` on Render).
- `app/page.tsx`: Real-time WebSocket sync with visibility-aware exponential backoff reconnect; zero continuous polling.

## Development & verification

- Node 24 required (`node -v`).
- Run locally: `npm ci && npm run dev` (`http://localhost:3000`).
- Verification commands before merging/deploying:
  - `npm test` (SQLite persistence, WebSocket real-time push, concurrent locks, restart recovery, TTL expiry, auth/origin rejection)
  - `node --experimental-strip-types solver/tactics.test.mjs`
  - `npm run lint`
  - `npm run build`
