# syntax=docker/dockerfile:1.7

# ---- Builder ----
FROM node:20-bookworm-slim AS builder

RUN corepack enable && corepack prepare pnpm@10.33.0 --activate

WORKDIR /repo

ENV CI=true

# Copy workspace manifests first for better layer caching
COPY package.json pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY packages/shared/package.json packages/shared/

RUN pnpm install --frozen-lockfile=false

COPY apps/api ./apps/api
COPY packages/shared ./packages/shared

RUN pnpm --filter @supportos/api build

# ---- Runtime ----
FROM node:20-bookworm-slim AS runtime

ENV NODE_ENV=production

WORKDIR /app

RUN corepack enable && corepack prepare pnpm@10.33.0 --activate

COPY --from=builder /repo/package.json /repo/pnpm-workspace.yaml ./
COPY --from=builder /repo/apps/api/package.json ./apps/api/
COPY --from=builder /repo/packages/shared/package.json ./packages/shared/
COPY --from=builder /repo/apps/api/dist ./apps/api/dist
COPY --from=builder /repo/node_modules ./node_modules
COPY --from=builder /repo/apps/api/node_modules ./apps/api/node_modules
COPY --from=builder /repo/packages/shared/node_modules ./packages/shared/node_modules

EXPOSE 4000

CMD ["node", "apps/api/dist/server.js"]