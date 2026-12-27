# Multi-stage Dockerfile for local development, testing, and CI.
# Production deploys directly to Cloudflare Workers (free plan).

FROM node:22-bookworm-slim AS base
WORKDIR /app
# workerd (Cloudflare Workers runtime) requires system CA certificates
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json* ./

FROM base AS deps
RUN npm ci || npm install --no-audit --no-fund

FROM deps AS dev
COPY . .
EXPOSE 5173 8787
CMD ["sh", "-c", "if [ ! -f .dev.vars ]; then printf 'ENVIRONMENT=development\nAPP_URL=http://localhost:5173\nSTORAGE_BACKEND=kv\nREDIS_HOST=redis\nREDIS_PORT=6379\nREDIS_TLS=false\n' > .dev.vars; fi && npx wrangler d1 migrations apply procureflow-db --local --persist-to .wrangler/state && node scripts/seed-if-empty.mjs && npm run dev -- --host 0.0.0.0"]

FROM deps AS test
COPY . .
RUN npm run typecheck && npm run test

FROM deps AS build
COPY . .
RUN npm run build
