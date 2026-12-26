# Multi-stage Dockerfile for local development, testing, and CI.
# Production deploys directly to Cloudflare Workers (free plan).

FROM node:22-bookworm-slim AS base
WORKDIR /app

COPY package.json package-lock.json* ./

FROM base AS deps
RUN npm ci || npm install --no-audit --no-fund

FROM deps AS dev
COPY . .
EXPOSE 5173 8787
CMD ["sh", "-c", "npx wrangler d1 migrations apply procureflow-db --local --persist-to .wrangler/state && npx tsx src/worker/db/seed-cli.ts /tmp/seed.sql && npx wrangler d1 execute procureflow-db --local --persist-to .wrangler/state --file=/tmp/seed.sql && npm run dev -- --host 0.0.0.0"]

FROM deps AS test
COPY . .
RUN npm run typecheck && npm run test

FROM deps AS build
COPY . .
RUN npm run build
