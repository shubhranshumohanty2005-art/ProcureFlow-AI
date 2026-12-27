# ProcureFlow AI — Feature Audit Checklist (v1.3.0)

> Every status below reflects **actual verification performed during the v1.3.0 cleanup & audit**.
> Live Chrome visual click-through across all screens could not run in this environment because no browser session was connected — interactive UI checks are noted honestly below.

Status legend:
- **working** — verified through real API execution, unit/integration/SSR tests, and build
- **fixed** — bug or risk found during audit, fixed at root cause, and re-verified
- **partial** — works locally/with fallback, pending optional external service enablement or live browser click-through
- **not tested** — requires external credentials/services not configured or live browser debugging

| # | Feature | Status | How it was tested | Notes |
|---|---|---|---|---|
| 1 | Multi-company accounts | working | Remote D1 (`acme-india`, `nimbus-retail`, `omm`) + live P2P (`verify-live-p2p.mjs`) + unit/integration tests | Strictly isolated by server `orgId`; cross-org IDOR guards verified across all 5 modules |
| 2 | Role-based access (6 roles) | working | Unit/integration tests (148/148) + live P2P + role-filtered sidebar & vendor route redirect | `vendor` blocked (`403`) on internal procurement, finance, org, and operations endpoints |
| 3 | Onboarding & invites | working | Live E2E (`verify-live-p2p.mjs` onboarded 5 roles via invites) + `auth.test.ts` + `org.test.ts` | Invite acceptance checks matching email, expiry, atomic claim, and `orgId` scoping for `departmentId`/`vendorId` |
| 4 | Google login (Firebase) | not tested | Build verified + Firebase Web config added to `.env` | Live Google OAuth popup requires manual browser sign-in with Google provider enabled in Firebase Console & authorized domain `procureflow-ai.codesentinel-app.workers.dev` |
| 5 | Email OTP (6-digit) | working | Live Worker (`POST /api/auth/otp/verify` → `200` + Firebase token exchange `200` + double-submit `409 OTP_ALREADY_USED`) + `auth.test.ts` + `security.test.ts` | Fixed corrupt `FIREBASE_PRIVATE_KEY` secret (caused `500`), stopped burning OTP before token signing, prevented fallback to older expired rows (`409 OTP_ALREADY_USED`), invalidated old codes on resend, and added 5m expiry countdown + 60s Resend button in `LoginPage.tsx` |
| 6 | Purchase requests | working | Live E2E (`verify-live-p2p.mjs`: `PR-2026-0001` `pending_approval`) + `procurement.test.ts` | Verified in isolated live production org; integer paise totals computed server-side |
| 7 | Approvals (anti-self-approval) | working | Live E2E (`verify-live-p2p.mjs`: self-approval `403 SELF_APPROVAL_FORBIDDEN`, manager `approved`) + `procurement.test.ts` | Verified across real ephemeral Firebase users in production |
| 8 | Budgets & approval rules | working | Live API (`GET /budgets`, `GET /rules`) + `procurement.test.ts` | Rule tier matching and utilization calculations verified |
| 9 | Email approval links | partial | Live API (`GET /email-approvals/:bad` → `404`) + code audit + `procurement.test.ts` | `previewUrl` removed; Gmail SMTP live delivery works. Real single-use email link click-through still needs manual inbox test |
| 10 | Vendor portal | working | Live API (`GET /sourcing/portal/overview` as `vendor@techcore.in`) | Strictly scoped to `tenant.vendorId` |
| 11 | Vendor scorecards | working | Live API (`GET /sourcing/vendors/vnd_techcore`) + `sourcing.test.ts` | Quality, delivery, price, and risk breakdown returned |
| 12 | Quotes | working | Live E2E (`verify-live-p2p.mjs`: created & selected `201`) + `sourcing.test.ts` | Verified end-to-end in live production |
| 13 | Purchase orders | working | Live E2E (`verify-live-p2p.mjs`: `PO-2026-0201` created & issued) + `sourcing.test.ts` | Split-order detection tested (crossing ₹2L within 7 days) |
| 14 | Delivery receipts (GRN) | working | Live E2E (`verify-live-p2p.mjs`: `GRN-2026-5956BD5` confirmed by warehouse) + `operations.test.ts` | Verified end-to-end in live production |
| 15 | Invoice upload & extraction | partial | Live E2E (`verify-file-persistence.mjs` **10/10** + live AI probe: **text `usedAi=true`**, **PDF `usedAi=true`** via `toMarkdown` + Llama 3.3 70B) + `ai.test.ts` + `operations.test.ts` | Persistent **Cloudflare KV** storage + Workers AI text & PDF extraction verified live (`INV-PDF-2026-901`, `₹7,080.00`, `overallConfidence=1`). **Image OCR (PNG/JPEG/WEBP)** is wired via `@cf/meta/llama-3.2-11b-vision-instruct` but blocked by Cloudflare error **`5016`** until Meta's Community License (`'agree'`) is accepted on the Cloudflare account |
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
| 38 | Landing page | working | Live HTTP (`200`, clean bundle `/assets/index-CECWQPHX.js`) + `LandingPage.test.tsx` (4/4 SSR tests) | Demo button, `VITE_DEMO_MODE`, `TechCore`, and fake IDs removed; uses generic illustrative copy. Full visual/mobile click-through pending live browser session |

## Features Still Partial or Not Tested
- **Partial:**
  - `#9 Email approval links` — Gmail SMTP delivery verified live, `previewUrl` removed, invalid token returns `404`; real single-use inbox link click-through still needs manual verification.
  - `#15 Invoice upload & extraction` — Text & PDF extraction verified **live with `usedAi=true`** (`@cf/meta/llama-3.3-70b-instruct-fp8-fast` + `env.AI.toMarkdown`); PNG/JPEG/WEBP image OCR returns Cloudflare error `5016` requiring one-time acceptance of Meta's `llama-3.2-11b-vision-instruct` Community License (`'agree'`) on the Cloudflare account.
  - `#26 Negotiation drafts` — Never auto-sends; Gmail SMTP delivery works, full outbound negotiation email click-through not yet manually triggered.
- **Not tested:**
  - `#4 Google login (Firebase)` — Requires manual browser OAuth sign-in after enabling Google provider & authorized domain in Firebase Console.
  - `#32 Telegram alerts` — Requires `TELEGRAM_BOT_TOKEN` & `TELEGRAM_WEBHOOK_SECRET` Worker secrets.
  - Interactive browser UI click-through across all screens (desktop/mobile viewports, theme toggle, modals, forms) — API, D1 persistence, RBAC, and SSR verified, but manual Chrome session still recommended.
- **Redis Cache (`v1.2.0`):** TLS-enforced Redis TCP client (`cloudflare:sockets`) & local `docker-compose.yml` `redis:7-alpine` service are fully built and unit-tested (`6/6`). **Redis caching is active locally only** (`cacheActiveLocallyOnly: true` in production) because Redis Cloud Free does not support TLS.

## Production Safety Checks Verified
- **Demo login & switcher completely removed** across client, server, env types, and config (0 matches in `src/` and production bundle `/assets/index-CECWQPHX.js`).
  - `GET /api/auth/me` with `X-Demo-User: admin@acme.in` returns **`401 UNAUTHORIZED`**.
  - `GET /api/auth/demo-users` returns **`404 NOT FOUND`**.
  - `POST /api/auth/otp/verify` never returns `demoBearerToken`; `GET /api/auth/me` never returns `isDemoAuth`; `/api/health` never exposes `demoMode`.
  - Top bar shows the signed-in user's real organization name & role (org switcher appears only when the user belongs to multiple orgs).
- **Existing real accounts verified intact in remote D1** (8 active memberships across `acme-india`, `nimbus-retail`, and `omm`, including `mohantyshubhranshu2005@gmail.com` as `admin` in `omm`).
- **Live end-to-end P2P flow (`scripts/verify-live-p2p.mjs`)** passed **12/12** against production `https://procureflow-ai.codesentinel-app.workers.dev` and cleaned up all 5 ephemeral Firebase Auth users and the temporary D1 org.
- **Hardcoded/fake data removed** across all 5 modules: `SAMPLE_PRESETS` (Invoices), `SAMPLE_CONTRACT_TEXT` (Contracts), `SAMPLE_PROMPTS` (Quick Request), synthetic `[0.76..1.0]` monthly spend weights (Finance), `TechCore`/`29AABCT1332L1Z5`/fake IDs (Landing), `Acme India` placeholders (Onboarding), and `0.7` fake confidence defaults (Schemas/Invoices).
- Persistent file storage uses **Cloudflare KV** (`FILES_KV`, `STORAGE_BACKEND="kv"`) — live persistence across a real Worker redeploy verified `10/10` (`sha256Match=true`, unauth `401`, cross-org `404`). Temporary memory warning hides automatically when `ephemeralStorage: false`.
- **Redis caching** uses `cloudflare:sockets` with **TLS strictly required in production** (`cacheActiveLocallyOnly: true` until a TLS-enabled Redis host is configured); local `docker-compose.yml` runs `redis:7-alpine` (30 MB LRU).
