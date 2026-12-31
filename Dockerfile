# Single deployable container: the Fastify backend serves the built
# frontend itself (see backend/src/app.ts's registerFrontend) rather than
# running a separate nginx container for it. One image, one Cloud Run
# service. Build context MUST be the repo root:
#   docker build -t fishbowl .

FROM node:20-alpine AS frontend-build
WORKDIR /repo
COPY frontend/package.json frontend/package-lock.json* ./frontend/
RUN cd frontend && npm install
COPY shared ./shared
COPY frontend ./frontend
RUN cd frontend && npm run build

FROM node:20-alpine AS backend-build
WORKDIR /repo
COPY backend/package.json backend/package-lock.json* ./backend/
RUN cd backend && npm install
COPY shared ./shared
COPY backend ./backend
RUN cd backend && npm run build

FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=backend-build /repo/backend/dist ./dist
COPY --from=backend-build /repo/backend/node_modules ./node_modules
COPY --from=backend-build /repo/backend/package.json ./package.json
# Migrations are plain .js, never compiled — src/db/migrate.ts resolves
# this path relative to the process's cwd (WORKDIR, here), so it has to
# land at ./migrations, a sibling of ./dist, not inside it.
COPY --from=backend-build /repo/backend/migrations ./migrations
# The backend serves this directly as static files (see
# backend/src/app.ts) — ./public is a fixed, documented path, not a
# default that happens to come from Fastify.
COPY --from=frontend-build /repo/frontend/dist ./public
EXPOSE 3000
CMD ["node", "dist/backend/src/server.js"]
