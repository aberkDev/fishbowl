# Foundation Plan — fishbowl

Status: **Deployed.** Live on Cloud Run (single environment, no DEV/QA/PROD chain — see section 2 and
section 11) at every push to `main` that passes CI. The Google OAuth client and Grafana Cloud account
are still outstanding and need the user directly — see section 11.

## 1. Goal, audience, platform

- **What:** A web service that hosts interactive party games. The first game, *Fishbowl*, has mobile players submit three prompts each; two teams then alternate a clue-giver through the shared prompt pool across three rounds with different rules each round — Round 1 Taboo-style (describe, forbidden words disallowed implicitly by "don't say the word"), Round 2 Charades (act out, no talking), Round 3 One-word-only clues. The same pool of prompts is reused across all three rounds. A TV shows the shared/host view; each player interacts from their own phone.
- **Who:** One extended family, playing together in one room at a New Year's Eve party. Real-time, same-room, multi-device. Not a general-public product — optimize for "works great for one night," not for scale or churn.
- **Platform:** Web app. React + TypeScript frontend (single app, two roles via routing: `/host` for the TV, `/play` for each phone). TypeScript backend (Fastify). MongoDB persistence.
- **Naming:** Repo/project stays "fishbowl" for now. It's the first game in what might become a multi-game platform later, so avoid baking "fishbowl" deeply into anything meant to be shared/platform-level — but no multi-game plugin architecture is being built now. Build this one game plainly.

## 2. Components

| Component | Choice |
|---|---|
| Frontend | React + TypeScript, Vite, two routes (`/host`, `/play`) in one app |
| Styling | CSS Modules (no extra dependency, scoped per component) — my call, low-stakes/reversible; flag if you want something else (Tailwind, styled-components, etc.) |
| Frontend state management | Zustand — lightweight global store, straightforward to wire WebSocket push-updates into without Redux boilerplate — my call, same caveat as above |
| Backend | TypeScript + Node.js, **Fastify** |
| Persistence | **MongoDB** |
| Realtime transport | Self-hosted **WebSocket** (via Fastify's `ws`/websocket plugin), broadcasting live game state/actions to all clients in a room |
| REST vs. realtime split | REST: create room, submit prompts, fetch results/history. WebSocket: broadcast live state, relay in-turn actions (correct/skip/buzz) |
| Integration platforms | None — confirmed no external integrations needed (no SMS/email/payments/etc.) |
| Repo layout | Single monorepo, one top-level dir per component: `frontend/`, `backend/`, each independently buildable/testable |
| Deployable unit | **Single container** (repo-root `Dockerfile`) — the Fastify backend serves the built frontend's static files directly (see `backend/src/app.ts`'s `registerFrontend`), rather than running a separate nginx container for it. Revisited after the initial two-container scaffold; chosen for simplicity at this project's scale (one Cloud Run service, no CORS/cross-origin-WS config to get right). `frontend/` and `backend/` remain independently *buildable/testable* in CI — only the deployable artifact is combined. Local dev is unaffected: Vite's dev server still runs separately for fast reload. |
| CI/CD pipeline | **Single workflow** (`.github/workflows/ci-cd.yml`) — backend and frontend each get their own lint/test/coverage job, feeding one combined build-and-deploy pipeline for the single container above. Every test run publishes a readable, per-test-case listing (name + pass/fail) to the GitHub Actions job summary and Checks tab via JUnit output, not just a pass/fail count. Deploys to **one Cloud Run environment** (`fishbowl`, `us-central1`) on every push to `main` — the user deliberately chose this over a DEV→QA→PROD chain, since this is a one-night personal project with one real audience. GCP auth is keyless (Workload Identity Federation); the app's own runtime identity (`fishbowl-runtime`) is a separate, minimal service account that can only read its own `MONGODB_URI` secret. |

## 3. Test strategy

| Tier | Frontend | Backend |
|---|---|---|
| Unit | Vitest | Vitest (same runner across the monorepo, not Jest) |
| Functional | React Testing Library + MSW (REST) + `vitest-websocket-mock`/`mock-socket` (WebSocket) + jest-axe (accessibility) | Fastify `inject()` for HTTP routes against real local MongoDB via Testcontainers; real `ws` client against a live Fastify instance for socket broadcast/relay behavior |
| Full integration | Playwright, driving real browsers through `/host` and `/play` simultaneously (e.g. two browser contexts) against DEV, post-merge only | (same suite covers both ends of the journey) |

## 4. Interface spec

- **API type:** REST for all non-realtime endpoints (room/player/prompt/results) — CRUD-shaped, resource-oriented, the obvious fit per the REST-vs-gRPC rule.
- **REST docs:** `@fastify/swagger` + `@fastify/swagger-ui`, self-hosted, auto-generated from the JSON Schemas already attached to each Fastify route. Every endpoint starts as `NOT_IMPLEMENTED`.
- **WebSocket contract:** no OpenAPI/gRPC-reflection equivalent exists for this. Documented as a shared TypeScript discriminated-union message-type file (single source of truth, imported by both `frontend/` and `backend/`) plus a short hand-written markdown doc describing each message and when it fires. (Considered AsyncAPI; skipped as too heavy for this scope.)

## 5. Data model

**Notation: ERD** (the entity layer is relational/CRUD-shaped; not multi-service, not ontology-heavy).

Entities:
- **Room** — join-code, status (lobby/active/complete), pointers to current round/turn.
- **Team** (exactly 2 per Room) and **Player** (display name; belongs to one Team and one Room).
- **Prompt** (text, authored by a Player, belongs to a Room) — the same pool is reused across all 3 rounds, so "used/guessed" status is tracked per-round, not globally.
- **Round** (ordinal 1-3; type: Taboo / Charades / One-word) and **Turn** (belongs to a Round and a Team, one clue-giver Player, start/end time).
- An **append-only event log** (RoomCreated, PlayerJoined, RoundStarted, TurnStarted, PromptGuessed, PromptSkipped, TurnEnded, RoundEnded, GameEnded) as the source of truth; "current state" (scores, whose turn, remaining prompts this round) is a projection computed from it.

**Why the event log:** it solves reconnect resilience (a dropped phone can rejoin mid-turn and see exactly where things stood) and enables a post-game recap (fastest round, who guessed the most, etc.) — both a natural fit for this game. This was proposed during the interview and not explicitly corrected after two "let's continue" prompts; **flagging again here for a final look** — if a post-game recap and exact-state reconnect aren't actually wanted, this simplifies to a single mutable game-state document and the event log goes away. Please confirm or correct.

## 6. Persistence

**MongoDB** (chosen in Phase 1, confirmed against the model above): Room/Team/Player/Round/Turn as mutable documents; events as a separate append-only collection, written additive-only (append, never mutate).

## 7. Observability

OTEL traces/metrics/logs from every component to a Collector, shared resource attributes (`service.name`, `service.namespace`, `service.version`, `deployment.environment`, `cloud.provider`/`platform`), OTel semantic conventions, RED-method metrics as the floor. **Backend: Grafana Cloud free tier.**

## 8. Security & authorization

- **Host** (room creator/admin, presumably the user) authenticates via OIDC + PKCE using **Google as the IdP directly** ("Sign in with Google" — Google issues and signs the ID token; the backend validates it itself against Google's published JWKS, no intermediary IdP-as-a-service layer).
- **Players** join anonymously via room code + display name only — no token, no account. They are not security-sensitive identities for a single-night family game.
- Token exchange (on-behalf-of) and client-credentials conventions are noted as the standard for any future service-to-service or no-user-job needs, but aren't exercised yet since there's only one backend and no background jobs today.
- The backend validates tokens itself on host-only endpoints rather than trusting a perimeter gateway.

## 9. Feature flags

The user asked to skip feature flagging entirely; per the fixed convention, the *mechanism* existing isn't optional (only the vendor is) — so rather than a SaaS vendor (LaunchDarkly, Unleash, etc.), this gets the lightest possible version: a small internal flags module backed by a local config file / environment variables, behind a one-function interface (`isEnabled(flagName, context)`) that the Hello World response is gated on. No external service, no account to create, trivially swappable for a real vendor later if this ever needs to scale beyond one party. Flagging this explicitly since it overrides a literal "skip" — say so if you'd rather have no gating mechanism at all, but that would be a deviation from the methodology's non-negotiables.

## 10. Work management

**GitHub Issues + a GitHub Project board**, in the same repo. Every PR links to the issue it implements, starting with the walking-skeleton PR.

## 11. Status

Plan confirmed. Phase 4 scaffolding is done and verified locally (real `npm install`/build/lint/test
runs, a real server boot smoke test, real D2 compiles) — see `C:\Users\andyb\Documents\workspace\fishbowl`
for the monorepo, committed to a local git repo (branch `main`). Resolved during scaffolding:

- **Data model (section 5): final.** Event-log design kept as built (append-only `events` collection
  + projections) — confirmed, not revisiting.
- **Deploy target: Cloud Run on GCP** — confirmed, wired into `.github/workflows/ci-cd.yml`.
- **CSS Modules / Zustand** (section 2) — no objection raised; in active use, builds and tests pass.
- **Single container, single CI/CD workflow** (section 2) — collapsed from the original two-container
  (backend + nginx-serving-frontend) / three-workflow scaffold at the user's request, once the project
  was past Hello World scale. Verified by actually building and running the combined image against a
  real Mongo container and curling `/hello`, `/`, `/host`, `/play`, a static asset, and `/docs` — not
  just reviewed. Caught and fixed a real latent bug doing this: `shared/` had no `package.json` of its
  own, so TypeScript's module-type detection fell back to the repo root's (CommonJS-default)
  `package.json`, compiling `shared/contracts/wsMessages.ts` as CJS while the backend's own code
  compiled as ESM — Node's loader only surfaces this mismatch at real runtime (`node dist/...`), not in
  dev (`tsx`) or in tests (vitest's own transform), which is exactly why it went unnoticed until this
  container was actually run end to end. Fixed with `shared/package.json` (`{"type": "module"}`).

**Resolved since:**

- **GitHub remote** — created (`github.com/aberkDev/fishbowl`, public), authenticated via `gh auth
  login`, all commits pushed.
- **Google Cloud project** — `fishbowl-519321` created by the user. Artifact Registry repo `fishbowl`
  (region `us-central1`), a `github-actions-deployer` service account authenticating keylessly via
  Workload Identity Federation (scoped to only this GitHub repo), and a minimal `fishbowl-runtime`
  service account (just `roles/secretmanager.secretAccessor` on its own secret) are all live.
- **Production MongoDB** — the user is reusing an existing Atlas cluster from another project, under
  its own `fishbowl` database name (kept distinct from that other project's database on purpose).
  The connection string lives only in GCP Secret Manager as `MONGODB_URI`; it was never typed into
  this chat, a GitHub secret, or committed anywhere.
- **Deployment, single environment** — the user deliberately chose one Cloud Run service (`fishbowl`),
  not a DEV→QA→PROD chain: this is a one-night personal project with one real audience, not a product
  needing staged promotion. `.github/workflows/ci-cd.yml`'s `deploy` job deploys straight to it on
  every push to `main`, gated only by the `backend-test`/`frontend-test`/`push-image` jobs passing.

Still genuinely blocked on the user's own accounts/credentials (cannot be done by the agent):

- **Google Cloud OAuth client** for "Sign in with Google" — needs the user's Google account access
  in Google Cloud Console. `GOOGLE_OAUTH_CLIENT_ID` / `VITE_GOOGLE_CLIENT_ID` stay `PLACEHOLDER_...`
  in both `.env.example` files, and the deployed service runs with the `auth-disabled` feature flag
  on (host auth uses its stub identity) until this exists.
- **Grafana Cloud free-tier account** for observability — needs the user's signup.
  `OTEL_EXPORTER_OTLP_ENDPOINT` points at `localhost` until this exists; the deployed service isn't
  exporting telemetry anywhere real yet.

Everything else — REST/WebSocket contract, self-hosted Swagger docs, host-auth gating (proven to
return 401 without a token), the feature-flag seam (proven to gate `/hello`'s response), all three
test tiers (unit, functional incl. real Testcontainers Mongo and a real `ws` client, plus the
CI-wired coverage gate and a JUnit test-case report published per run), the single combined
`Dockerfile`, and the D2 diagrams — is built and proven at Hello World scale and beyond. What's left
before Phase 5 can be *fully* proven in DEV/PROD is exactly the three items above, plus actually
running the CI/CD pipeline's deploy stages once a container registry and Cloud Run project exist.
