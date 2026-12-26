import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { Context } from 'hono';

export function ok<T>(
  c: Context,
  data: T,
  status: ContentfulStatusCode = 200,
  meta?: { total?: number; page?: number; pageSize?: number; hasMore?: boolean },
) {
  return c.json({ ok: true as const, data, ...(meta ? { meta } : {}) }, status);
}

export function fail(
  c: Context,
  code: string,
  message: string,
  status: ContentfulStatusCode = 400,
  details?: unknown,
) {
  return c.json(
    {
      ok: false as const,
      error: { code, message, ...(details !== undefined ? { details } : {}) },
    },
    status,
  );
}

export function generateId(prefix: string): string {
  const random = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  return `${prefix}_${random}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}
