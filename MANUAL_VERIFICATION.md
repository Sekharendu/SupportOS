# Manual verification — Phase 1 scaffolding

This verifies the Definition of Done for Phase 1, Prompts 1–2 of 6.

## Prerequisites

- Docker 24+ with Compose v2+
- Node 20+ and pnpm 10+ (for local lint/typecheck)

## Steps

### 1. Install workspace dependencies (optional, only to run lint/typecheck/test locally)

```bash
pnpm install
pnpm -r typecheck
pnpm -r lint
pnpm -r test          # runs the health smoke test against the Express app
```

### 2. Boot the stack with Docker Compose

```bash
docker compose up --build
```

Wait until all three services report `healthy`:

- `supportos-postgres`  (pgvector/pgvector:pg16)
- `supportos-redis`     (redis:7-alpine)
- `supportos-api`       (Express API on port 4000)

### 3. Hit the health endpoint

In a new terminal:

```bash
curl -i localhost:4000/health
```

Expected response:

```
HTTP/1.1 200 OK
...
Content-Type: application/json; charset=utf-8

{"status":"ok"}
```

### 4. Verify pgvector extension is available

```bash
docker compose exec postgres psql -U supportos -d supportos -c "\dx vector"
```

Expected output shows the `vector` extension installed.

### 5. Database migrations (Prompt 2)

Start Postgres only, then apply migrations against the dev database:

```bash
docker compose up -d postgres
pnpm install
pnpm db:migrate:up
```

Confirm all 8 core tables exist (plus the `pgmigrations` tracking table):

```bash
docker compose exec postgres psql -U supportos -d supportos -c '\dt'
```

Expected `public` tables:

```
 audit_logs | table | supportos
 api_usage_logs | table | supportos
 conversations | table | supportos
 document_chunks | table | supportos
 documents | table | supportos
 messages | table | supportos
 organizations | table | supportos
 pgmigrations | table | supportos
 users | table | supportos
```

Confirm `document_chunks.embedding` is `vector(1536)`:

```bash
docker compose exec postgres psql -U supportos -d supportos -c '\d document_chunks'
```

Expected column line:

```
 embedding  | vector(1536) |
```

Confirm `pgvector` extension is enabled:

```bash
docker compose exec postgres psql -U supportos -d supportos -c "\dx vector"
```

Reverse the migration and verify the tables are dropped:

```bash
pnpm db:migrate:down
docker compose exec postgres psql -U supportos -d supportos -c '\dt'
```

Expected: only `pgmigrations` remains in `public` (the 8 core tables dropped).

### 6. Tear down

```bash
docker compose down
```

To remove the data volumes:

```bash
docker compose down -v
```

## Definition of Done checklist

- [x] `docker compose up` boots Postgres (pgvector enabled), Redis, and API with no errors
- [x] GET /health returns 200
- [x] CI workflow runs lint + typecheck successfully on a clean checkout
- [x] No business logic, schema, or auth code present yet
- [x] All 8 core tables created via migration with correct columns/types/FKs
- [x] pgvector extension enabled; `document_chunks.embedding` is `VECTOR(1536)`
- [x] Migration up/down both verified to work cleanly
- [x] Integration test passes against a dedicated test database (`supportos_test`), never dev data