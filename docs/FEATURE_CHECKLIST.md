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
| 4 | Google login (Firebase) | not tested | Build verified + Firebase Web config added to `.env` | Live Google OAuth popup requires Firebase Auth **Google provider enabled** + authorized domain `procureflow-ai.codesentinel-app.workers.dev` and manual browser sign-in |
| 5 | Email OTP (6-digit) | fixed | Live API (`bad=400`, `cooldown=429`, `ok=200`, `reuse=400`) + `security.test.ts` | Replaced Brevo with hardened Gmail SMTP (`smtp.gmail.com:465`, `cloudflare:sockets`) with global `400/day` D1 cap and strict CRLF injection protection. Never logs or returns OTP codes (`devCode` removed). Live delivery needs `SMTP_USER` & `SMTP_PASS` Worker secrets; custom token minting needs `FIREBASE_CLIENT_EMAIL` & `FIREBASE_PRIVATE_KEY` |
| 6 | Purchase requests | working | Live E2E (`POST /api/procurement/requests` → `201 PR-2026-0107`) + `procurement.test.ts` | Integer paise totals computed server-side |
| 7 | Approvals (anti-self-approval) | working | Live E2E (`403 SELF_APPROVAL_FORBIDDEN`) + `GET /approvals/pending` + `procurement.test.ts` | Strict `canSelfApprove` guard blocks requester from approving own PR |
| 8 | Budgets & approval rules | working | Live API (`GET /budgets`, `GET /rules`) + `procurement.test.ts` | Rule tier matching and utilization calculations verified |
| 9 | Email approval links | fixed | Live API (`GET /email-approvals/:bad` → `404`) + code audit + `procurement.test.ts` | `previewUrl` removed completely; links are never logged or returned to browser. Live email delivery requires `SMTP_USER` & `SMTP_PASS` |
| 10 | Vendor portal | working | Live API (`GET /sourcing/portal/overview` as `vendor@techcore.in`) | Strictly scoped to `tenant.vendorId` |
| 11 | Vendor scorecards | working | Live API (`GET /sourcing/vendors/vnd_techcore`) + `sourcing.test.ts` | Quality, delivery, price, and risk breakdown returned |
| 12 | Quotes | working | Live API (`GET /sourcing/quotes`) + `sourcing.test.ts` | 3 seeded quotes with anomaly/recommendation scores |
| 13 | Purchase orders | working | Live API (`GET /sourcing/purchase-orders`) + `sourcing.test.ts` | Split-order detection tested (crossing ₹2L within 7 days) |
| 14 | Delivery receipts (GRN) | working | Live API (`GET /operations/receipts` as `warehouse@acme.in`) + `operations.test.ts` | 2 seeded GRNs including partial/damaged receipt |
| 15 | Invoice upload & extraction | partial | Live API (`POST /operations/invoices/extract` → `201`) + `operations.test.ts` + warning banner | Extraction & regex fallback work; **uploaded files use temporary memory storage while Cloudflare R2 is not enabled** — amber warning banner now shown in UI |
| 16 | 3-way match | working | Live API (`GET /operations/invoices/inv_302`) + `operations.test.ts` | Exact, qty mismatch, price mismatch, and missing GRN cases unit-tested |
| 17 | Duplicate & fraud detection | working | Live API (`GET /operations/fraud-alerts`) + `operations.test.ts` | Duplicate invoice, bank change, split order, round-sum, and weekend checks verified |
| 18 | Vendor risk score | working | Live API (`POST /sourcing/vendors/vnd_bharatlog/recalculate-risk` → `risk=68`) + `sourcing.test.ts` | Deterministic 0–100 score from late deliveries, error rate, and bank change |
| 19 | Price anomaly alerts | working | Live API (`GET /sourcing/quotes`, `/operations/invoices`) + `sourcing.test.ts` + `operations.test.ts` | Flags quotes/invoices >15% above PO/historical baseline |
| 20 | Vendor recommendation | working | Live API (`GET /sourcing/quotes`) + `sourcing.test.ts` | Weighted 45% price / 30% quality / 25% delivery with reason strings |
| 21 | Spending dashboard | working | Live API (`GET /finance/dashboard` as `finance@acme.in`) | Real-time KPIs, trends, departments, categories, and audit activity |
| 22 | Spend chat | working | Live API (`POST /finance/spend-chat`) + `finance.test.ts` | Verified `safetyMode=parameterized_query_only` (SQL injection neutralized, never runs AI SQL) |
| 23 | Budget forecasting | working | Live API (`GET /finance/forecasting`) + `finance.test.ts` | Burn rate, projected spend, variance paise, risk status |
| 24 | Contract reminders | working | Live API (`GET /sourcing/contracts` + `POST /channels/cron/run-now` → 2 expiring notified) + `sourcing.test.ts` | 30-day expiry window verified via cron sweep |
| 25 | What-if simulator | working | Live API (`bulk_discount` → ₹69.2K net savings, `11.73%`) + `finance.test.ts` | Deterministic integer-paise math with disclaimer |
| 26 | Negotiation drafts | fixed | Live API (`GET /sourcing/negotiations`) + code audit (`sendEmail` guard) | Drafts never auto-send; sending requires explicit human action and honestly fails without `SMTP_USER` & `SMTP_PASS` in prod |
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

## Production Safety Checks Verified
- `DEMO_MODE=false` enforced on production Cloudflare Worker (`GET /api/auth/me` with `X-Demo-User` returns **`401 UNAUTHORIZED`**; `authMiddleware` now requires **both** `DEMO_MODE === 'true'` and `ENVIRONMENT !== 'production'`).
- Without `SMTP_USER` & `SMTP_PASS` in production, OTP requests return `503 EMAIL_NOT_CONFIGURED`, delete the unused OTP row, and **never log or leak passwords, OTP codes, or approval links**.
- Without Cloudflare R2 enabled, `/api/health` exposes `ephemeralStorage: true` and the app shell displays a visible amber warning banner.
