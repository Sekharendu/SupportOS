# Manual verification — Phase 1 scaffolding

This verifies the Definition of Done for Phase 1, Prompts 1–5 of 6.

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

### 6. Organization signup (Prompt 3)

Prerequisites:

- Postgres running (`docker compose up -d postgres`) with migrations applied (`pnpm db:migrate:up`).
- API running (`pnpm dev` on port 4000).
- Cloud Supabase project env vars set for the API process:
  ```
  export SUPABASE_URL=https://YOUR-PROJECT.supabase.co
  export SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
  export DATABASE_URL=postgres://supportos:supportos@localhost:5432/supportos
  ```
  (Use a `.env` file or your shell — do not commit the real service-role key.)

Create a new organization + owner:

```bash
curl -i -X POST localhost:4000/api/v1/organizations/signup \
  -H 'Content-Type: application/json' \
  -d '{"organization_name":"Acme","email":"owner@acme.com","password":"S3cret!xx"}'
```

Expected response: `HTTP/1.1 201 Created` and a JSON body:

```json
{ "organization_id": "<uuid>", "user_id": "<uuid>", "email": "owner@acme.com" }
```

Confirm the rows exist in the app DB:

```bash
docker compose exec postgres psql -U supportos -d supportos -c "SELECT id, name FROM organizations;"
docker compose exec postgres psql -U supportos -d supportos -c "SELECT id, email, role, organization_id FROM users;"
```

Expect one `organizations` row named `Acme` and one `users` row whose `role = owner` and whose `organization_id` matches the `organizations.id`. The `users.id` equals the Supabase auth user's UUID.

Confirm the auth user exists in the Supabase project (Supabase Studio → Authentication → Users, or via the admin API) with the same email and `id` matching `users.id`.

Duplicate email rejection — re-run the same curl:

```bash
curl -i -X POST localhost:4000/api/v1/organizations/signup \
  -H 'Content-Type: application/json' \
  -d '{"organization_name":"Acme2","email":"owner@acme.com","password":"S3cret!xx"}'
```

Expected: `HTTP/1.1 409 Conflict` and `{"error":"Email already registered"}`. No new `organizations` or `users` rows appear in psql.

### 7. API key auth + rate limiting (Prompt 4)

Prerequisites:

- Postgres and Redis running: `docker compose up -d postgres redis`
- Migrations applied: `pnpm db:migrate:up`
- API running: `pnpm dev` (port 4000)
- `.env` contains `API_KEY_PEPPER=<your-random-32-char-string>`

#### Step 1 — Sign up to obtain an API key

```bash
curl -i -X POST localhost:4000/api/v1/organizations/signup \
  -H 'Content-Type: application/json' \
  -d '{"organization_name":"Acme","email":"owner@acme.com","password":"S3cret!xx"}'
```

Expected `201` response (the `api_key` field appears **exactly once** — store it; it is never returned again):

```json
{
  "organization_id": "...",
  "user_id": "...",
  "email": "owner@acme.com",
  "api_key": "AbCdEfGhIjKlMnOpQrStUvWxYz1234567890-_abc"
}
```

#### Step 2 — Valid key → 200

```bash
curl -i -H 'X-API-Key: <your-api-key>' localhost:4000/api/v1/whoami
```

Expected `200`:

```json
{ "organization_id": "...", "name": "Acme", "rate_limit_per_min": 60 }
```

Rate-limit headers are present: `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`.

#### Step 3 — Invalid key → 401

```bash
curl -i -H 'X-API-Key: wrong-key' localhost:4000/api/v1/whoami
```

Expected `401`:

```json
{ "error": "Invalid API key" }
```

#### Step 4 — Missing header → 401

```bash
curl -i localhost:4000/api/v1/whoami
```

Expected `401`:

```json
{ "error": "Missing API key" }
```

#### Step 5 — Rate limit exceeded → 429

Repeatedly call the endpoint to exceed `rate_limit_per_min` (default 60):

```bash
for i in $(seq 1 65); do
  curl -s -o /dev/null -w "%{http_code}\n" \
    -H 'X-API-Key: <your-api-key>' \
    localhost:4000/api/v1/whoami
done
```

Expected: first ~60 lines print `200`, the remaining lines print `429`. The `429` response body:

```json
{ "error": "Rate limit exceeded", "retry_after": 30 }
```

And the `Retry-After` response header is set.

#### Step 6 — Regenerate API key

```bash
KEY=$(curl -s -X POST localhost:4000/api/v1/organizations/regenerate-key \
  -H 'X-API-Key: <your-old-key>' | jq -r .api_key)
echo "New key: $KEY"
```

Expected `201` with a new `api_key`. The old key immediately stops working:

```bash
curl -i -H 'X-API-Key: <your-old-key>' localhost:4000/api/v1/whoami
# → 401 Invalid API key
```

And the new key works:

```bash
curl -i -H "X-API-Key: $KEY" localhost:4000/api/v1/whoami
# → 200
```

### 8. End-to-end Phase 1 flow (Prompt 5)

Reproduces the full signup → key → authenticated request → rate-limit-exceeded flow by hand in one continuous sequence.

Prerequisites:

- Postgres + Redis running: `docker compose up -d postgres redis`
- Migrations applied: `pnpm db:migrate:up`
- API running: `pnpm dev` (port 4000)
- `.env` contains `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `API_KEY_PEPPER`

#### Step 1 — Sign up and capture the API key

```bash
RESP=$(curl -s -X POST localhost:4000/api/v1/organizations/signup \
  -H 'Content-Type: application/json' \
  -d '{"organization_name":"E2E Test","email":"e2e@test.com","password":"S3cret!xx"}')

API_KEY=$(echo $RESP | jq -r .api_key)
ORG_ID=$(echo $RESP | jq -r .organization_id)
USER_ID=$(echo $RESP | jq -r .user_id)

echo "Org: $ORG_ID"
echo "User: $USER_ID"
echo "API Key: $API_KEY"
```

Expected: the `api_key` is a 43-char string. Store it — it is never returned again.

#### Step 2 — Confirm DB state after signup

```bash
docker compose exec -T postgres psql -U supportos -d supportos -c \
  "SELECT id, name, api_key_hash, rate_limit_per_min FROM organizations;"
docker compose exec -T postgres psql -U supportos -d supportos -c \
  "SELECT id, email, role, organization_id FROM users;"
docker compose exec -T postgres psql -U supportos -d supportos -c \
  "SELECT COUNT(*) AS audit_logs FROM audit_logs;"
```

Expected: 1 org row (name=`E2E Test`, 64-char hex hash, `rate_limit_per_min=60`), 1 user row (role=`owner`, FK matches org), 0 audit logs.

#### Step 3 — Authenticated request → 200

```bash
curl -i -H "X-API-Key: $API_KEY" localhost:4000/api/v1/whoami
```

Expected `200` with `organization_id`, `name`, and rate-limit headers (`X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`).

#### Step 4 — Lower the rate limit for faster testing

```bash
docker compose exec -T postgres psql -U supportos -d supportos -c \
  "UPDATE organizations SET rate_limit_per_min = 3 WHERE id = '$ORG_ID';"
docker compose exec -T redis redis-cli -n 0 FLUSHDB
```

#### Step 5 — Exceed rate limit → 429

```bash
for i in $(seq 1 5); do
  CODE=$(curl -s -o /dev/null -w "%{http_code}" -H "X-API-Key: $API_KEY" localhost:4000/api/v1/whoami)
  echo "Call $i: $CODE"
done
```

Expected output:

```
Call 1: 200
Call 2: 200
Call 3: 200
Call 4: 429
Call 5: 429
```

Call 4 response body:

```json
{ "error": "Rate limit exceeded", "retry_after": 30 }
```

#### Step 6 — Final DB state check (no orphans, no audit logs)

```bash
docker compose exec -T postgres psql -U supportos -d supportos -c \
  "SELECT COUNT(*) AS orgs FROM organizations;
   SELECT COUNT(*) AS users FROM users;
   SELECT COUNT(*) AS audits FROM audit_logs;"
```

Expected: orgs=1, users=1, audits=0. No new rows, no orphaned data.

#### Step 7 — Clean up (optional)

Delete the test organization and its auth user manually, or via:

```bash
docker compose exec -T postgres psql -U supportos -d supportos -c \
  "DELETE FROM users WHERE organization_id = '$ORG_ID';
   DELETE FROM organizations WHERE id = '$ORG_ID';"
```

And delete the Supabase auth user from the Supabase dashboard (Authentication → Users).

### 9. Tear down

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
- [x] POST /api/v1/organizations/signup creates org + owner user atomically
- [x] Duplicate signups are rejected with a clear error
- [x] Transaction rollback verified under simulated failure
- [x] No orphaned auth users or DB rows after a failed signup attempt
- [x] Raw API key is returned exactly once and never persisted in plaintext
- [x] Auth middleware correctly resolves org from a valid key, rejects invalid ones
- [x] Basic rate-limit middleware enforces organizations.rate_limit_per_min using Redis
- [x] All tests run against test DB/Redis, not dev data
- [x] Full signup-to-rate-limited-request flow passes as one integration test
- [x] Manual script reproduces the same result by hand
- [x] No regressions in any Phase 1 component