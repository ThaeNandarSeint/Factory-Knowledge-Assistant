# Build context: repo root (see docker-compose.yml)
FROM node:22-alpine
RUN corepack enable && corepack prepare pnpm@10.34.9 --activate
WORKDIR /repo

# Install deps first for layer caching.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile --filter @fka/api...

COPY apps/api apps/api
RUN pnpm --filter @fka/api build

# Dev deps (tsx) stay installed so `docker compose exec api pnpm ingest ...` works.
WORKDIR /repo/apps/api
ENV NODE_ENV=production
EXPOSE 3000
CMD ["node", "dist/server.js"]
