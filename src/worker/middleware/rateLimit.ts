import { eq, sql } from 'drizzle-orm';
import { getDb, schema } from '../db/client.ts';

/**
 * D1-backed sliding/fixed-window rate limiter suitable for free Cloudflare Workers (no Redis/KV required).
 */
export async function checkRateLimit(
  d1: D1Database,
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<{ allowed: boolean; remaining: number; retryAfterSeconds: number }> {
  const db = getDb(d1);
  const nowSec = Math.floor(Date.now() / 1000);
  const existing = await db
    .select()
    .from(schema.rateLimits)
    .where(eq(schema.rateLimits.key, key))
    .get();

  if (!existing || existing.expiresAt <= nowSec) {
    const expiresAt = nowSec + windowSeconds;
    await db
      .insert(schema.rateLimits)
      .values({ key, count: 1, windowStart: nowSec, expiresAt })
      .onConflictDoUpdate({
        target: schema.rateLimits.key,
        set: { count: 1, windowStart: nowSec, expiresAt },
      });
    return { allowed: true, remaining: Math.max(limit - 1, 0), retryAfterSeconds: 0 };
  }

  if (existing.count >= limit) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(existing.expiresAt - nowSec, 1),
    };
  }

  await db
    .update(schema.rateLimits)
    .set({ count: sql`${schema.rateLimits.count} + 1` })
    .where(eq(schema.rateLimits.key, key));

  return {
    allowed: true,
    remaining: Math.max(limit - (existing.count + 1), 0),
    retryAfterSeconds: 0,
  };
}
