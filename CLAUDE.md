# Conventions for Claude Code

## Project

Factory Knowledge Assistant: agentic RAG over synthetic manufacturing docs + safe text-to-SQL
over a synthetic production DB. All data is synthetic — never add real company data.

## Rules

- TypeScript strict everywhere. No `any` (ESLint enforces it). Prefer small, typed functions.
- Validate all external input (env, HTTP bodies, LLM tool args) with zod.
- **Ask before adding any dependency** not already in a package.json.
- TypeScript is pinned to 6.x because typescript-eslint does not support TS 7 yet.
- API imports use `.js` extensions (NodeNext ESM).
- The LLM may only query `factory.v_*` views. Adding a view means: SQL in
  `db/init/004_factory_views.sql`, a GRANT in `005_readonly_role.sql`, and an entry in
  `apps/api/src/sql/schemaCatalog.ts` + guard allowlist.
- SQL migrations in `db/init/` must stay idempotent (`IF NOT EXISTS`, `CREATE OR REPLACE`).

## Commands

- `pnpm lint && pnpm format:check && pnpm typecheck && pnpm test` — must pass before a milestone is done.
- `docker compose up -d --build` — full stack; `pnpm db:migrate` re-applies SQL; `pnpm db:reset` wipes the DB volume.
