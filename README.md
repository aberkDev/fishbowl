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

Each component is independently buildable/testable. Requires Node 20+, Docker (for MongoDB /
Testcontainers), and a local MongoDB instance for `backend` (or let Testcontainers spin one up for
functional tests).

```sh
# backend
cd backend
cp .env.example .env   # fill in real values once they exist
npm install
npm run dev

# frontend (separate terminal)
cd frontend
cp .env.example .env.local
npm install
npm run dev
```

## Status

Foundation Phase scaffold — contract-first `NOT_IMPLEMENTED` stubs wired to self-hosted API docs
(`/docs` on the backend), OTEL instrumentation, a feature-flag seam, and Google OIDC host auth.
See `FOUNDATION-PLAN.md` section 11 for what's still pending before the walking skeleton is fully
provable in DEV/PROD (real Google OAuth client, real Grafana Cloud account, real deploy target).
