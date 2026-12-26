# ProcureFlow AI

> AI-powered multi-tenant procure-to-pay platform with 3-way invoice matching, fraud detection, vendor risk scoring, and automated approvals — built to run on free tiers (Cloudflare Workers, D1, R2, Workers AI, Firebase Auth, Brevo, Telegram).

## Status
- **Stage 0 (Foundation)**: Complete — database schema, seed data, strict TypeScript shared contracts, auth/RBAC/tenant middleware, swappable services, design system, app shell, Docker stack, and CI workflow.
- **Stage 1 (Parallel Modules)**: Implementing via swarm agents A–E on isolated branches.
- **Stage 2 (Integration & Release)**: End-to-end verification, Cloudflare deployment, and `v1.0.0` release.

## Tech Stack
- **Frontend**: React 19, Vite, Tailwind CSS v4, Radix UI / shadcn-style components, TanStack Query, React Router, React Hook Form, Zod, Recharts, Framer Motion, lucide-react, cmdk, sonner
- **Backend**: Cloudflare Workers, Hono, Cron Triggers (1 Worker serves API + SPA)
- **Database**: Cloudflare D1 + Drizzle ORM (money stored as integer paise, displayed in INR `₹`)
- **Storage**: Cloudflare R2 behind a swappable `StorageService` interface
- **AI**: Cloudflare Workers AI (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`, `@cf/meta/llama-3.1-8b-instruct`, `@cf/meta/llama-3.2-11b-vision-instruct`)
- **Auth**: Firebase Authentication (Google Sign-In + Email OTP custom token) verified with `jose`
- **Channels**: Brevo free plan (300 emails/day), Telegram Bot API, Browser Web Speech API

## Quick Start (Local)
```bash
npm install
cp .env.example .env
cp .dev.vars.example .dev.vars
npm run db:generate
npm run db:migrate:local
npm run db:seed:local
npm run dev
```

## Quick Start (Docker)
```bash
docker compose up --build
```
Starts the Vite + Cloudflare Workers dev server with local D1, R2, and seeded Acme India demo data on `http://localhost:5173`.

## License
MIT © ProcureFlow AI Contributors
