# Changelog

All notable changes to ProcureFlow AI will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
