# fishbowl

A web service hosting interactive party games for in-person play. The first game, *Fishbowl*,
has mobile players submit prompts, then two teams alternate a clue-giver through three rounds
(Taboo, Charades, One-word) while a TV shows the shared game state.

See [`FOUNDATION-PLAN.md`](./FOUNDATION-PLAN.md) for the full design decisions behind this build.

## Layout

- `frontend/` — React + TypeScript (Vite). Routes: `/host` (TV display) and `/play` (player phone).
- `backend/` — TypeScript + Fastify. REST for setup/results, WebSocket for live play.
- `shared/contracts/` — the WebSocket message contract, imported by both components.
- `docs/` — D2 data-model and architecture diagrams.

## Running locally

Each component is independently buildable/testable/deployable — the root `package.json` only
orchestrates local dev convenience, it isn't a build dependency for either one.

### Everything at once (recommended)

Requires Node 20+ and Docker (for the local MongoDB container — note it binds host port **27018**,
not the default 27017, to avoid clashing with any other project's Mongo on this machine).

```sh
npm run install:all   # one-time: installs backend/ and frontend/ deps
npm run dev            # starts Mongo (docker compose), backend, and frontend together
npm run dev:down       # stops the Mongo container when you're done
```

`npm run dev` brings up Mongo, waits for it to accept connections, then runs the backend and
frontend dev servers together (backend on :3000, frontend on :5173), each logged with its own
color-coded prefix. Ctrl+C stops both dev servers; the Mongo container keeps running until you run
`npm run dev:down` (so restarting `npm run dev` is fast — no need to recreate the database).

### One component at a time

```sh
# backend
cd backend
cp .env.example .env   # fill in real values once they exist; defaults point at :27018 Mongo
npm install
npm run dev

# frontend (separate terminal)
cd frontend
cp .env.example .env.local
npm install
npm run dev
```

### Playing from other devices on the same network

Both dev servers bind to all network interfaces, not just `localhost` — a phone on the same Wi-Fi
as the host machine can open `http://<host machine's LAN IP>:5173/host` or `/play` directly, no
tunneling needed. Find that IP with `ipconfig` (Windows) or `ifconfig`/`ip addr` (macOS/Linux);
Vite's own startup log also prints a "Network:" URL alongside the usual "Local:" one. The frontend
picks up whichever hostname the page itself was loaded from to reach the backend's API/WebSocket
(see `frontend/src/lib/backendUrl.ts`), so this works without any extra configuration — just make
sure the host machine's firewall allows inbound connections on ports 5173 and 3000 from the local
network. The host screen's join QR code (shown once a room's open) already encodes whichever
address loaded it, so scanning it works the same way whether that's `localhost` or a LAN IP.

## Status

Foundation Phase scaffold — contract-first `NOT_IMPLEMENTED` stubs wired to self-hosted API docs
(`/docs` on the backend), OTEL instrumentation, a feature-flag seam, and Google OIDC host auth.
See `FOUNDATION-PLAN.md` section 11 for what's still pending before the walking skeleton is fully
provable in DEV/PROD (real Google OAuth client, real Grafana Cloud account, real deploy target).
