# Changelog

All notable changes to ProcureFlow AI will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.3.0] - 2026-12-27
### Fixed
- **Docker local startup (`Dockerfile`):** Installed `ca-certificates` on `node:22-bookworm-slim` (required by `workerd` runtime) and switched container startup to create local `.dev.vars` when missing and use idempotent `scripts/seed-if-empty.mjs`.
- **Offline/Docker Vite dev (`vite.config.ts`):** Disabled `@cloudflare/vite-plugin` top-level `remoteBindings` by default (`CF_REMOTE_BINDINGS === 'true'` opt-in) so `docker compose up` and fresh clones start cleanly without requiring Cloudflare OAuth or `CLOUDFLARE_API_TOKEN`.
- **Health diagnostic (`src/worker/services/email.ts`, `src/worker/index.ts`):** Added value-free `emailConfigReason` enum on `/api/health`.

### Verified
- **Real Gmail SMTP OTP** sent from production Cloudflare Worker (`smtp.gmail.com:465`, implicit TLS via `cloudflare:sockets` → `200 { sent: true }`).
- **Cloudflare KV persistent file storage** (`scripts/verify-file-persistence.mjs`: **10/10 passed**) across a real Worker redeploy (`sha256Match=true`, unauth `401`, cross-org `404`, full cleanup).
- **Live end-to-end P2P flow** (`scripts/verify-live-p2p.mjs`: **12/12 passed**) from PR → anti-self-approval (`403`) → manager approval → quote → PO → GRN → invoice extraction & 3-way match (`exact_match`) → `approved_to_pay`, with full cleanup.
- **Docker Compose (`redis:7-alpine` + `app`)** verified booting healthy on `http://localhost:5173/api/health` in 12s; fresh-clone `run.bat` migration & idempotent seed verified without Redis.

## [1.2.0] - 2026-12-27
### Added
- **TLS-enforced Redis TCP cache client** (`src/worker/services/redis-cache.ts`) over `cloudflare:sockets` (RESP2, strict timeouts, clean `QUIT` + socket close, password redaction).
- Caches `dashboard` (60s), `forecasting` (90s), `analytics/bottlenecks` (90s), and vendor scorecards (60s) with org+role-scoped keys (`pf:v1:{orgId}:{role}:{userId|shared}:{resource}`); strictly forbids caching OTPs, tokens, or permissions; invalidates automatically on create, update, and approval mutations (including public email approvals).
- Transparent D1 fallback when Redis is unconfigured, times out, fails, or is blocked by the TLS guard.
- Added local `redis:7-alpine` (30 MB LRU) service to `docker-compose.yml` (`REDIS_TLS=false` allowed **only** for local dev container hosts).
- Added unit tests in `src/worker/services/redis-cache.test.ts` covering TLS enforcement, key isolation, forbidden resources, RESP2 encoding, cache hit/miss/invalidation, socket cleanup, and D1 fallback.

### Security
- **Production TLS required:** `ENVIRONMENT=production` strictly refuses plaintext Redis connections (`tls_required_in_production`). **Redis caching is active locally only** unless a TLS-enabled Redis endpoint is configured — credentials are never sent to Redis Cloud Free unencrypted.

## [1.1.0] - 2026-12-27
### Added
- **Cloudflare KV persistent file storage** (`FILES_KV` binding, `STORAGE_BACKEND="kv"`, zero R2):
  - Added `file_objects` D1 metadata table and `migrations/0001_add_file_objects.sql`.
  - Added private file API at `/api/files` (`POST /upload`, `GET /`, `GET /:id`, `DELETE /:id`) enforcing 5 MB max upload size, strict MIME/extension allowlist (blocking SVG/HTML/JS/executables), strict tenant `orgId` and role-based access checks on every download, and `X-Content-Type-Options: nosniff`.
  - Added free-tier daily KV write limit guard (`KV_DAILY_WRITE_LIMIT=900` in D1) and propagation delay retry (`getWithMetadata` backoff) with clear error codes.
  - Added unit tests in `src/worker/modules/files/files.test.ts` covering size/MIME validation, tenant isolation, role access, daily write limit errors, and propagation retry.

### Security
- Removed R2 configuration.
- Held off enabling **Redis Cloud Free** caching because official Redis Cloud docs confirm TLS is **not available** on the free plan (paid-only); awaiting explicit confirmation before sending credentials over unencrypted TCP.

## [1.0.2] - 2026-12-26
### Changed
- Replaced Brevo HTTP API completely with **Gmail SMTP** (`smtp.gmail.com:465`, implicit TLS via `cloudflare:sockets`) for all transactional emails (OTP, approval links, invites, reminders, negotiations).
- Reads `SMTP_USER` and `SMTP_PASS` from Worker secrets and uses `SMTP_USER` as the sender address.
- Enforced a global daily send cap (`SMTP_DAILY_LIMIT`, default `400/day`) in D1 safely below Gmail's `500/day` free personal limit while preserving per-email and per-IP OTP rate limits.
- Removed all Brevo code, environment variables, documentation references, and tests.

### Security
- Added strict CR/LF/NUL rejection on email addresses, names, and subjects to prevent header and SMTP command injection, plus RFC 5321 dot-stuffing and Base64 MIME body encoding.
- Redacted `SMTP_PASS` from all returned SMTP error strings; never logs or returns passwords, OTP codes, or approval links to the browser (removed `devCode` and `previewUrl` returns completely).

## [1.0.1] - 2026-12-26
### Added
- Windows one-click launcher `run.bat` (supports local dev & `run.bat docker`) with `scripts/seed-if-empty.mjs`, auto-copying missing `.env`/`.dev.vars` safely, local D1 migrations, seed-only-if-empty guard, and browser launch on health check.
- Full 38-item audit table in `docs/FEATURE_CHECKLIST.md`.
- Production safety regression test suite (`src/worker/services/security.test.ts`, total 78/78 passing).
- Visible amber UI warning banner in `AppLayout` when ephemeral in-memory storage is active (Cloudflare R2 not enabled).
- Safe operational metadata flags (`storageBackend`, `ephemeralStorage`, `emailConfigured`, `telegramConfigured`) on `/api/health`.

### Fixed
- **Email OTP & Brevo safety:** In production without `BREVO_API_KEY`, `sendEmail` never logs message contents or returns `sent: true`, `/api/auth/otp/request` deletes the unused OTP row and returns `503 EMAIL_NOT_CONFIGURED`, and dev console logs redact OTP codes and links.
- **Email approval link exposure:** `previewUrl` is now strictly withheld outside local non-production dev mode.
- **Telegram safety:** `sendTelegramMessage` never logs message bodies or returns `sent: true` in production without `TELEGRAM_BOT_TOKEN`.
- **Demo auth bypass hardening:** `X-Demo-User`, `demo:*` tokens, `/demo-users`, `devCode`, and `demoBearerToken` now require both `DEMO_MODE === 'true'` and `ENVIRONMENT !== 'production'`.
- **Invite email HTML escaping & honest status:** Escaped org name/role in invite emails and surfaced `emailSent`/`emailWarning` honestly.

## [1.0.0] - 2026-12-26
### Added
- **Multi-tenant SaaS foundation**: strict D1 schema (35 tables, integer paise INR), Firebase Google Sign-In + Email OTP custom token auth, RBAC (`admin`, `employee`, `manager`, `finance`, `warehouse`, `vendor`), onboarding, org switcher, and immutable audit log.
- **Core Procure-to-Pay workflow (Agent A–C)**:
  - Purchase requests, duplicate request detector (open POs & cross-team spare stock), multi-step approval rules, anti-self-approval guard, department budgets, bottleneck analytics, and POST-only single-use expiring email approvals.
  - Vendors & deterministic risk scorecards, bank-change fraud tracking, vendor portal, quotes with price anomaly alerts & smart recommendations, AI negotiation drafts for human review, purchase orders with split-order flagging, and contract tracker with date extraction.
  - Goods receipts (GRN), inventory reorder alerts generating draft PRs, split-screen invoice review with AI extraction & confidence chips, deterministic 3-way match, fraud alert center, and returns/disputes tracker with follow-ups to credit note.
- **Finance & Intelligence (Agent D)**: spending dashboard, spend chat with predefined parameterized queries & Recharts (no AI SQL), department forecasting, what-if simulator, early payment discount optimizer (implied APR), cash flow calendar, and rough carbon estimate with editable emission factors.
- **Channels & Landing (Agent E)**: Telegram bot integration & webhook approvals, in-app notifications, voice & text purchase requests (Web Speech API + fallback), automated cron sweeps, and public marketing landing page with lazy-loaded sections and Open Graph tags.
- **Infra & DevOps**: Docker local dev stack, GitHub Actions CI workflow, strict TypeScript + ESLint + Vitest suite (74/74 passing), and production Cloudflare Workers deployment (`DEMO_MODE=false` enforced in production).

## [0.1.0] - 2026-12-26
### Added
- Stage 0 foundation: project configuration, schema, seed data, shared contracts, worker middleware/services, design system, and app shell.
