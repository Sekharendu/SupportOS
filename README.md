# SupportOS

Multi-tenant AI customer support platform.

## Monorepo layout

```
apps/
  api/   Express + TypeScript backend (port 4000)
  web/   React + Vite + Tailwind frontend (dev port 3000)
packages/
  shared/   Shared types/utilities (reserved for later prompts)
```

## Quick start

### Local dev (web + api)

```bash
pnpm install
pnpm dev          # starts the API on :4000 (with tsx watch)
pnpm dev:web      # starts the Web Vite dev server on :3000
```

### Full stack via Docker Compose

```bash
docker compose up --build
curl localhost:4000/health   # -> {"status":"ok"}
```

See [`MANUAL_VERIFICATION.md`](./MANUAL_VERIFICATION.md) for the full verification checklist.

## Scripts (root)

| Script          | Description                                    |
| --------------- | ---------------------------------------------- |
| `pnpm lint`     | Lint all workspaces                            |
| `pnpm typecheck`| Typecheck all workspaces                       |
| `pnpm test`     | Run tests across workspaces (smoke test now)  |
| `pnpm dev`      | Start the API in watch mode                    |
| `pnpm dev:web`  | Start the Web dev server                       |
| `pnpm build`    | Build the API to `apps/api/dist`               |

## Stack

- Node 20, TypeScript (strict) for the API
- Express 4
- React 18 + Vite 5 + Tailwind 3
- Postgres 16 with pgvector
- Redis 7

## Status

Phase 1 scaffolding. No business logic, schema, auth, or integrations yet.