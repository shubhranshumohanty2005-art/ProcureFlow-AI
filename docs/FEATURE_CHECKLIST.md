# ProcureFlow AI — Feature Audit Checklist (v1.0.1)

> Every status below reflects **actual verification performed during the v1.0.1 audit**.
> Live Chrome visual inspection could not run in this environment because Chrome remote debugging (`DevToolsActivePort`) was unavailable — visual UI layout checks across desktop/mobile viewports are noted honestly below.

Status legend:
- **working** — verified through real API execution, unit/SSR tests, and build
- **fixed** — bug or risk found during audit, fixed at root cause, and re-verified
- **partial** — works locally/with fallback, pending optional external service enablement
- **not tested** — requires external credentials/services not configured or live browser debugging

| # | Feature | Status | How it was tested | Notes |
|---|---|---|---|---|
| 1 | Multi-company accounts | working | Live API (`admin@acme.in` vs `ops@nimbus.in`) | Strictly isolated by server `orgId`: Acme=6 vendors, Nimbus=0 vendors |
| 2 | Role-based access (6 roles) | working | Live API across `admin`, `manager`, `finance`, `warehouse`, `employee`, `vendor` | Zero 5xx across core APIs; Employee blocked from `/org/audit-logs` (`403 FORBIDDEN`) |
| 3 | Onboarding & invites | fixed | Live API (`POST /api/org/invites`) + code audit | Fixed HTML escaping of org name and honest `emailSent`/`emailWarning` status when Gmail SMTP is unconfigured |
| 4 | Google login (Firebase) | not tested | Build verified + Firebase Web config added to `.env` | Live Google OAuth popup requires manual browser sign-in with Google provider enabled in Firebase Console & authorized domain `procureflow-ai.codesentinel-app.workers.dev` |
| 5 | Email OTP (6-digit) | working | Live Worker (`POST /api/auth/otp/request` → `200 { sent: true, expiresInSeconds: 300 }`) + `security.test.ts` | Verified **real Gmail SMTP send** from production Cloudflare Worker (`smtp.gmail.com:465` implicit TLS via `cloudflare:sockets`). Zero OTP/password leakage; global `400/day` cap active |
| 6 | Purchase requests | working | Live E2E (`verify-live-p2p.mjs`: `PR-2026-0001` `pending_approval`) + `procurement.test.ts` | Verified in isolated live production org; integer paise totals computed server-side |
| 7 | Approvals (anti-self-approval) | working | Live E2E (`verify-live-p2p.mjs`: self-approval `403 SELF_APPROVAL_FORBIDDEN`, manager `approved`) + `procurement.test.ts` | Verified across real ephemeral Firebase users in production |
| 8 | Budgets & approval rules | working | Live API (`GET /budgets`, `GET /rules`) + `procurement.test.ts` | Rule tier matching and utilization calculations verified |
| 9 | Email approval links | partial | Live API (`GET /email-approvals/:bad` → `404`) + code audit + `procurement.test.ts` | `previewUrl` removed; Gmail SMTP live delivery works. Real single-use email link click-through still needs manual inbox test |
| 10 | Vendor portal | working | Live API (`GET /sourcing/portal/overview` as `vendor@techcore.in`) | Strictly scoped to `tenant.vendorId` |
| 11 | Vendor scorecards | working | Live API (`GET /sourcing/vendors/vnd_techcore`) + `sourcing.test.ts` | Quality, delivery, price, and risk breakdown returned |
| 12 | Quotes | working | Live E2E (`verify-live-p2p.mjs`: created & selected `201`) + `sourcing.test.ts` | Verified end-to-end in live production |
| 13 | Purchase orders | working | Live E2E (`verify-live-p2p.mjs`: `PO-2026-0201` created & issued) + `sourcing.test.ts` | Split-order detection tested (crossing ₹2L within 7 days) |
| 14 | Delivery receipts (GRN) | working | Live E2E (`verify-live-p2p.mjs`: `GRN-2026-4376721` confirmed by warehouse) + `operations.test.ts` | Verified end-to-end in live production |
| 15 | Invoice upload & extraction | partial | Live E2E (`verify-file-persistence.mjs` **10/10** + `verify-live-p2p.mjs` `matched`/`exact_match`) | Persistent **Cloudflare KV** (`FILES_KV`, 5 MB max, MIME allowlist, D1 `file_objects`) verified across real Worker redeploy (`sha256Match=true`, unauth `401`, cross-org `404`). Note: in live P2P run, `POST /invoices/extract` returned `usedAi=false` (fell back cleanly to deterministic parser) — exact Workers AI inference response still marked partial |
| 16 | 3-way match | working | Live E2E (`verify-live-p2p.mjs`: `status=matched`, `matchStatus=exact_match`, `fraudScore=10`) + `operations.test.ts` | Verified end-to-end from PR to `approved_to_pay` (ready to pay) |
| 17 | Duplicate & fraud detection | working | Live API (`GET /operations/fraud-alerts`) + `operations.test.ts` | Duplicate invoice, bank change, split order, round-sum, and weekend checks verified |
| 18 | Vendor risk score | working | Live API (`POST /sourcing/vendors/vnd_bharatlog/recalculate-risk` → `risk=68`) + `sourcing.test.ts` | Deterministic 0–100 score from late deliveries, error rate, and bank change |
| 19 | Price anomaly alerts | working | Live API (`GET /sourcing/quotes`, `/operations/invoices`) + `sourcing.test.ts` + `operations.test.ts` | Flags quotes/invoices >15% above PO/historical baseline |
| 20 | Vendor recommendation | working | Live API (`GET /sourcing/quotes`) + `sourcing.test.ts` | Weighted 45% price / 30% quality / 25% delivery with reason strings |
| 21 | Spending dashboard | working | Live API (`GET /finance/dashboard` as `finance@acme.in`) | Real-time KPIs, trends, departments, categories, and audit activity |
| 22 | Spend chat | working | Live API (`POST /finance/spend-chat`) + `finance.test.ts` | Verified `safetyMode=parameterized_query_only` (SQL injection neutralized, never runs AI SQL) |
| 23 | Budget forecasting | working | Live API (`GET /finance/forecasting`) + `finance.test.ts` | Burn rate, projected spend, variance paise, risk status |
| 24 | Contract reminders | working | Live API (`GET /sourcing/contracts` + `POST /channels/cron/run-now` → 2 expiring notified) + `sourcing.test.ts` | 30-day expiry window verified via cron sweep |
| 25 | What-if simulator | working | Live API (`bulk_discount` → ₹69.2K net savings, `11.73%`) + `finance.test.ts` | Deterministic integer-paise math with disclaimer |
| 26 | Negotiation drafts | partial | Live API (`GET /sourcing/negotiations`) + code audit (`sendEmail` guard) | Drafts never auto-send; Gmail SMTP live delivery works, but full outbound negotiation email send was not manually triggered end-to-end |
| 27 | Early payment optimizer | working | Live API (`GET /finance/early-pay?hurdleRatePct=12` → 2 eligible) + `finance.test.ts` | Deterministic implied APR ranking |
| 28 | Cash flow calendar | working | Live API (`GET /finance/cash-flow`) + `finance.test.ts` | 90-day window covering due dates, cutoffs, and settled payouts |
| 29 | Inventory reorder | working | Live API (`GET /operations/inventory` + cron sweep → 3 reorder alerts) | Flags `currentStock <= reorderPoint` and creates draft PRs |
| 30 | Duplicate request detector | working | Live API (`GET /requests/check-duplicates?sku=MON-DEL-27`) + `procurement.test.ts` | Detected 2 active PRs + 12 spare units in Marketing (`BLR-HQ-M2`) |
| 31 | Returns & disputes | working | Live API (`GET /operations/disputes`) | 2 seeded cases with follow-up history and credit note tracking |
| 32 | Telegram alerts | not tested | Live API (`GET /telegram/status`, `POST /telegram/link-code`) + `channels.test.ts` + `security.test.ts` | Fixed prod guard (never logs message body without token). Live bot delivery/webhook requires `TELEGRAM_BOT_TOKEN` & `TELEGRAM_WEBHOOK_SECRET` |
| 33 | Text & voice requests | working | Live API (`POST /channels/quick-request/parse` → `requiresHumanConfirmation=true`) + `channels.test.ts` | Web Speech API with text fallback; never auto-submits. Mic UI needs manual browser check |
| 34 | Bottleneck analytics | working | Live API (`GET /procurement/analytics/bottlenecks`) + `procurement.test.ts` | Cycle time, aging buckets, and slowest queues computed |
| 35 | Carbon estimate | working | Live API (`GET /finance/carbon` → `disclaimer` present) + `finance.test.ts` | Clearly labelled rough spend-based proxy with editable factors |
| 36 | Audit log | working | Live API (`GET /org/audit-logs`: admin `200`, employee `403`) | Append-only history across state transitions |
| 37 | Settings | working | Live API (`GET /org/departments`, `GET /org/members`) | 5 departments, 6 members in Acme India |
| 38 | Landing page | working | Live HTTP (`200 text/html`, `og:title` present) + `LandingPage.test.tsx` (4/4 SSR tests) | All 11 sections, auth-aware CTAs, demo button hidden when `VITE_DEMO_MODE=false`. Full visual/mobile screenshot pending Chrome remote debugging |

## Features Still Partial or Not Tested
- **Partial:**
  - `#9 Email approval links` — Gmail SMTP delivery verified live, `previewUrl` removed, invalid token returns `404`; real single-use inbox link click-through still needs manual verification.
  - `#15 Invoice upload & extraction` — Persistent Cloudflare KV file upload/download verified `10/10` across a real redeploy; in the live P2P run `POST /invoices/extract` returned `usedAi=false` (fell back cleanly to the deterministic parser), so direct Workers AI extraction JSON conformance is still marked partial.
  - `#26 Negotiation drafts` — Never auto-sends; Gmail SMTP delivery works, full outbound negotiation email click-through not yet manually triggered.
- **Not tested:**
  - `#4 Google login (Firebase)` — Requires manual browser OAuth sign-in after enabling Google provider & authorized domain in Firebase Console.
  - `#32 Telegram alerts` — Requires `TELEGRAM_BOT_TOKEN` & `TELEGRAM_WEBHOOK_SECRET` Worker secrets.
- **Redis Cache (`v1.2.0`):** TLS-enforced Redis TCP client (`cloudflare:sockets`) & local `docker-compose.yml` `redis:7-alpine` service are fully built and unit-tested (`6/6`). **Redis caching is active locally only** (`cacheActiveLocallyOnly: true` in production) because Redis Cloud Free does not support TLS.

## Production Safety Checks Verified
- `DEMO_MODE=false` enforced on production Cloudflare Worker (`GET /api/auth/me` with `X-Demo-User` returns **`401 UNAUTHORIZED`**; `authMiddleware` now requires **both** `DEMO_MODE === 'true'` and `ENVIRONMENT !== 'production'`).
- Without `SMTP_USER` & `SMTP_PASS` in production, OTP requests return `503 EMAIL_NOT_CONFIGURED`, delete the unused OTP row, and **never log or leak passwords, OTP codes, or approval links**.
- Persistent file storage uses **Cloudflare KV** (`FILES_KV`, `STORAGE_BACKEND="kv"`) — live persistence across a real Worker redeploy verified `10/10` (`sha256Match=true`, unauth `401`, cross-org `404`). Temporary memory warning hides automatically when `ephemeralStorage: false`.
- **Redis caching** uses `cloudflare:sockets` with **TLS strictly required in production** (`cacheActiveLocallyOnly: true` until a TLS-enabled Redis host is configured); local `docker-compose.yml` runs `redis:7-alpine` (30 MB LRU).
