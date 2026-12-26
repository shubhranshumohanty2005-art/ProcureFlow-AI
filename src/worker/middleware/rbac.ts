import { createMiddleware } from 'hono/factory';
import type { Role } from '@shared/constants.ts';
import type { AppEnv } from '../env.ts';
import { fail } from '../lib/http.ts';

/**
 * Ensures the caller belongs to an active organization tenant.
 * Prevents cross-tenant data leakage because all handlers scope queries by `tenant.orgId`.
 */
export const requireTenant = createMiddleware<AppEnv>(async (c, next) => {
  const user = c.get('user');
  if (!user) {
    return fail(c, 'UNAUTHORIZED', 'Authentication required', 401);
  }
  const tenant = c.get('tenant');
  if (!tenant) {
    return fail(c, 'NO_ORGANIZATION', 'Create or join an organization to continue', 403);
  }
  await next();
});

/**
 * Enforces allowed roles on the server.
 */
export function requireRoles(...allowed: Role[]) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const tenant = c.get('tenant');
    if (!tenant) {
      return fail(c, 'NO_ORGANIZATION', 'Organization context required', 403);
    }
    if (!allowed.includes(tenant.role)) {
      return fail(
        c,
        'FORBIDDEN',
        `Requires one of roles: ${allowed.join(', ')}`,
        403,
      );
    }
    await next();
  });
}
