# Build context MUST be the repo root: docker build -f backend/Dockerfile .
FROM node:20-alpine AS build
WORKDIR /repo
COPY backend/package.json backend/package-lock.json* ./backend/
RUN cd backend && npm install
COPY shared ./shared
COPY backend ./backend
RUN cd backend && npm run build

FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /repo/backend/dist ./dist
COPY --from=build /repo/backend/node_modules ./node_modules
COPY --from=build /repo/backend/package.json ./package.json
EXPOSE 3000
CMD ["node", "dist/backend/src/server.js"]
