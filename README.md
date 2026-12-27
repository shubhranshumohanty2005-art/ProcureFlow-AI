# ProcureFlow AI

> **Purchasing on autopilot, with control.**
> Multi-tenant procure-to-pay platform with AI invoice matching, deterministic fraud detection, vendor risk scoring, spend analytics, and role-based approvals — built to run on **free tiers**.

**Live Demo:** [https://procureflow-ai.codesentinel-app.workers.dev](https://procureflow-ai.codesentinel-app.workers.dev)
**Repository:** [https://github.com/shubhranshumohanty2005-art/ProcureFlow-AI](https://github.com/shubhranshumohanty2005-art/ProcureFlow-AI)

---

## Screenshot

> _Landing page preview (add captured screenshot at `docs/screenshots/landing-page.png` after enabling Chrome remote debugging or running locally):_
> Live interactive landing page & workspace available at [https://procureflow-ai.codesentinel-app.workers.dev](https://procureflow-ai.codesentinel-app.workers.dev).

---

## Key Features

### Platform & Governance
- **Multi-tenant organizations** with strict server-side `orgId` isolation and 6 RBAC roles (`admin`, `employee`, `manager`, `finance`, `warehouse`, `vendor`)
- **Authentication:** Firebase Google Sign-In + 6-digit single-use Email OTP (hashed in D1, 5-min expiry, 5 attempts, 60s cooldown, rate limited by email & IP, custom token sign-in)
- **Onboarding:** create a new organization or accept an expiring role-scoped invite
- **Budgets & approval rules:** tier-based routing, utilization thresholds, anti-self-approval guard
- **Vendor portal & scorecards:** quality, delivery, price, and bank-change verification controls
- **Immutable audit log** recording every state transition, approval, override, and financial event

### Risk & Intelligence
- **Split-screen invoice review** with AI extraction, per-field confidence flags, and human review
- **Deterministic 3-way match** (PO vs Goods Receipt vs Invoice) with line-level variance in ₹
- **Fraud detection:** duplicate invoices, unverified bank account changes, split orders crossing thresholds, round-sum & weekend flags
- **Vendor risk score (0–100):** late deliveries, invoice error rates, bank changes, price changes
- **Price anomaly alerts** on quotes and invoices
- **Smart vendor recommendation** scoring price (45%), quality (30%), and delivery time (25%) with clear reasons

### Finance & Planning
- **Spend chat with charts:** predefined **parameterized** Drizzle queries + Recharts — *never runs AI-generated SQL*
- **Budget forecasting** per department with burn rate & projected variance
- **What-if simulator** for vendor switches and bulk buying discounts
- **Early payment discount optimizer** ranking `2/10 Net 30` opportunities by implied APR
- **Cash flow calendar** covering paid items, scheduled payables, due dates, and early-pay cutoffs
- **Carbon estimate** by vendor & category (clearly labelled as a rough spend-based proxy, with editable emission factors)

### Operations & Channels
- **Contract tracker** with date/term extraction and 30-day expiry reminders
- **Negotiation assistant** drafting counter-offers for a human to review and send
- **Inventory reorder alerts** that create draft purchase requests
- **Duplicate request detector** checking open PRs/POs and spare stock in other departments
- **Returns & disputes tracker** with follow-up timelines until credit note is issued
- **Approval bottleneck analytics** (cycle times, aging buckets, slowest queues)
- **Email approvals** via expiring single-use links opening a confirmation page (POST-only decision)
- **Telegram bot integration** for linking, delivery/alert notifications, and inline approvals
- **Voice & text purchase requests** (browser Web Speech API + text fallback) that pre-fill the form for human confirmation

---

## Architecture & Safety

- **Frontend:** React 19, Vite, Tailwind CSS v4, Radix UI, TanStack Query, React Router, React Hook Form, Zod, Recharts, Framer Motion, lucide-react, cmdk, sonner
- **Backend:** Cloudflare Workers, Hono, Cron Triggers (`0 * * * *`, `0 4 * * *`) — single Worker serving API + SPA
- **Database:** Cloudflare D1 + Drizzle ORM (35 tables, money stored as **integer paise**, formatted in **INR ₹**)
- **Storage:** Swappable `StorageService` interface backed by **Cloudflare KV** (`FILES_KV` binding, 5 MB max/file, MIME/extension validation, private org+role access checks, D1 `file_objects` metadata, 900/day free-tier write guard, propagation retry) with in-memory fallback (`STORAGE_BACKEND=kv|memory`)
- **Cache:** **Redis TCP client** (`cloudflare:sockets`, **TLS strictly required in production**). **Redis caching is active locally only** via `docker-compose.yml` (`redis:7-alpine`, 30 MB LRU); Redis Cloud Free does not support TLS (paid-only), so production reads cleanly from D1 without sending credentials unencrypted. Never uses KV for caching and never caches OTPs, tokens, or permissions.
- **AI:** Cloudflare Workers AI (model IDs configurable via `wrangler.jsonc`)
- **Email & Alerts:** Gmail SMTP (`smtp.gmail.com:465` implicit TLS via `cloudflare:sockets`, 400/day global cap) + Telegram Bot API
- **AI Safety:** Untrusted document/user text is wrapped in `<document_data>` delimiters, treated strictly as data, and validated with Zod with deterministic fallbacks. Calculations, risk scores, fraud flags, and spend chat queries are 100% deterministic.
- **Production Auth Safety:** `DEMO_MODE` is strictly `"false"` in production `wrangler.jsonc`. Demo role switching is restricted to local development / Docker.

---

## Windows One-Click Launcher (`run.bat`)

Double-click **`run.bat`** (or run from Command Prompt):

```bat
run.bat          :: Local Node + Wrangler D1 dev server (auto-opens browser)
run.bat docker   :: Start using Docker Compose (local D1 & demo seed)
```

What `run.bat` does safely:
- Checks that Node.js and npm are installed (shows clear instructions if missing)
- Installs dependencies if `node_modules` is missing
- Creates `.env` and `.dev.vars` from the `.example` files **only if they do not exist** (never overwrites)
- Applies local D1 migrations (`--local --persist-to .wrangler/state`)
- Seeds demo data **only when the local database is empty**
- Works cleanly **without Redis** (automatically reads from local D1 when Redis is not running)
- Waits until `/api/health` is ready and opens `http://localhost:5173`
- Never touches the remote D1 database or deploys

## Local Development

```bash
npm install
cp .env.example .env
cp .dev.vars.example .dev.vars
# Add your Firebase Web config to .env

npm run db:migrate:local
npm run db:seed:local
npm run dev
```

Open [http://localhost:5173](http://localhost:5173).

## Docker (Local Dev, Tests & CI)

```bash
docker compose up --build
```

Production deploys directly to Cloudflare Workers (no paid container hosting required).

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start Vite + Cloudflare Workers local dev server |
| `npm run typecheck` | Strict TypeScript checks (client + worker) |
| `npm run lint` | ESLint (`--max-warnings 0`) |
| `npm run test` | Run Vitest unit & SSR component tests |
| `npm run build` | Build Worker bundle & SPA assets |
| `npm run deploy` | Build & deploy to Cloudflare Workers |

## Production Deployment (Cloudflare Free Tier)

1. `npx wrangler login`
2. Create D1 database: `npx wrangler d1 create procureflow-db` and paste `database_id` into `wrangler.jsonc`
3. Apply migrations (do **not** seed demo data into remote/production D1):
   ```bash
   npx wrangler d1 migrations apply procureflow-db --remote
   ```
   *(Demo seed data via `npm run db:seed:local` is strictly for local development and tests.)*
4. Configure `ADMIN_EMAIL` in `wrangler.jsonc` `vars` (or via `npx wrangler secret put ADMIN_EMAIL`) so **only** that verified email can create organizations or hold the `admin` role. All other users see *"Ask your admin for an invite"* and can join only with an invited non-admin role.
5. Set secrets via `npx wrangler secret put <KEY>`:
   - `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` (for Email OTP custom tokens)
   - `SMTP_USER`, `SMTP_PASS` (Gmail address + 16-character Google App Password for all emails — OTP, approval links, invites, reminders)
   - `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` (optional)
5. Deploy with `npm run build && npx wrangler deploy`
6. File storage is pre-bound to Cloudflare KV (`FILES_KV`, `STORAGE_BACKEND="kv"` — free tier, no R2 required).

## License

MIT © ProcureFlow AI Contributors
