# Changelog

All notable changes to ProcureFlow AI will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - 2026-12-26
### Added
- Stage 0 foundation: project configuration, strict TypeScript setup, Docker local dev stack, GitHub Actions CI workflow.
- Full multi-tenant D1 database schema with Drizzle ORM, migrations, and deterministic demo seed generator (integer paise, INR).
- Shared types, Zod schemas, state machines, currency formatters, and API contracts.
- Worker middleware (Firebase ID token verification via `jose`, Email OTP custom token signing, RBAC, tenant isolation, rate limiting) and swappable services (Workers AI, Brevo email, Telegram Bot API, R2/memory storage).
- Enterprise SaaS design system (Indigo `#4F46E5`, Inter, light/dark mode), collapsible sidebar, `Ctrl+K` command palette, KPI cards, and app shell with placeholder routes for all modules.
