# Build context: repo root (see docker-compose.yml)
FROM node:22-alpine
RUN corepack enable && corepack prepare pnpm@10.34.9 --activate
WORKDIR /repo

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter @fka/web...

COPY apps/web apps/web
RUN pnpm --filter @fka/web build

# `vite preview` serves the static build and proxies /api to the api service.
WORKDIR /repo/apps/web
EXPOSE 5173
CMD ["pnpm", "preview"]
